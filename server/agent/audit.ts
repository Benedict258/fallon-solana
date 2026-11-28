/**
 * Audit agent (deterministic). Reconciles on-chain payment receipts against the agent's visit
 * records, flags duplicates and price spikes, and auto-calls `pause_clinic` (moves no money; only
 * the sponsor can re-activate) on a confirmed rule hit. Every finding becomes a sponsor notification.
 */
import { reputation } from "../care";
import { releaseForClinic } from "./sweeper";
import { PublicKey } from "@solana/web3.js";
import { fromUnits } from "../../sdk";
import { chain, explorer } from "../env";
import { sendIxs } from "../ops";
import { getStore } from "../store";
import { notify, syncSponsor } from "../indexer";
import { directoryWithChain } from "../clinics";

export const AUDIT_RULES = {
  duplicateWindowSecs: 24 * 3600, // same woman (pseudonymous enrolment), clinic and service within 24h
  spikeVsMedian: 2.0, // > 2x the median of this clinic+service (needs >= 3 prior receipts)
  spikeVsListMax: 1.5, // > 1.5x the clinic's public list-price max (Firecrawl / directory)
  autoPause: process.env.FALLON_AUDIT_AUTOPAUSE !== "0",
  minRating: Number(process.env.FALLON_AUDIT_MIN_RATING ?? 2.5), // pause when the average is below this...
  minRatings: Number(process.env.FALLON_AUDIT_MIN_RATINGS ?? 5), // ...over at least this many ratings (k-anonymity: keep >= 5 outside tests)
  newMemberSpike: Number(process.env.FALLON_AUDIT_NEW_MEMBER_SPIKE ?? 5), // first-time members at one clinic in 24h
  newMemberSpikeVsBaseline: 3, // and more than 3x the clinic's average daily new members over the prior 7 days
};
const REASON = { price_spike: 1, duplicate: 2, low_rating: 3 } as const;
type Kind = "duplicate" | "price_spike" | "unreconciled" | "low_rating" | "new_member_spike";
const median = (xs: number[]) => { const s = [...xs].sort((a, b) => a - b); const m = s.length >> 1; return s.length ? (s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2) : 0; };

export async function runAudit() {
  await syncSponsor({ force: true }).catch(() => undefined);
  const { client, sponsor, env } = chain();
  // Internal view (includes pseudonymous enrolment for duplicate detection; never exposed to the sponsor).
  const events = (await client.listPaymentReceipts({ sponsor: sponsor.toBase58(), limit: 500 })).sort((a, b) => a.leafIndex - b.leafIndex);
  const dir = await directoryWithChain();
  const listMax = (clinic: string, service: string) => (dir.find((d) => d.clinic === clinic)?.entry.listPrices[service] as [number, number] | undefined)?.[1];
  const findings: { kind: Kind; signature: string; clinic: string; detail: string; paused?: string | null }[] = [];
  const store = getStore();
  let reconciled = 0;
  for (let i = 0; i < events.length; i++) {
    const e = events[i];
    const amt = Number(fromUnits(e.amount));
    const ts = e.blockTime ?? 0;
    const dup = events.slice(0, i).find((p) => p.enrollment === e.enrollment && p.clinic === e.clinic && p.service === e.service && Math.abs((p.blockTime ?? 0) - ts) <= AUDIT_RULES.duplicateWindowSecs);
    if (dup) findings.push({ kind: "duplicate", signature: e.signature, clinic: e.clinic, detail: `same pseudonymous enrolment, clinic and care category as ${dup.signature.slice(0, 8)}… within 24h` });
    const prior = events.slice(0, i).filter((p) => p.clinic === e.clinic && p.service === e.service).map((p) => Number(fromUnits(p.amount)));
    const med = prior.length >= 3 ? median(prior) : null;
    const lmax = listMax(e.clinic, e.service);
    if ((med && amt > med * AUDIT_RULES.spikeVsMedian) || (lmax && amt > lmax * AUDIT_RULES.spikeVsListMax))
      findings.push({ kind: "price_spike", signature: e.signature, clinic: e.clinic, detail: `${amt} USDC vs ${med ? `median ${med}` : ""}${med && lmax ? ", " : ""}${lmax ? `public list max ${lmax}` : ""}` });
  }
  // Reconcile receipts <-> visit records (agent runs). With the memory store this only sees this
  // instance's runs, so unmatched receipts are reported as info, never acted on.
  const runs = await store.listRuns(1000);
  const bySig = new Map(runs.filter((r) => r.txSig).map((r) => [r.txSig!, r]));
  for (const e of events) {
    const r = bySig.get(e.signature);
    if (r && r.decisionDigest !== e.decisionDigest) findings.push({ kind: "unreconciled", signature: e.signature, clinic: e.clinic, detail: `decision digest on chain differs from the visit record ${r.id}` });
    else if (r) reconciled++;
    else findings.push({ kind: "unreconciled", signature: e.signature, clinic: e.clinic, detail: `no visit record in ${store.name} store for this payment` });
  }
  const onchain = new Set(events.map((e) => e.signature));
  for (const r of runs) if (r.state === "paid" && r.txSig && !onchain.has(r.txSig)) findings.push({ kind: "unreconciled", signature: r.txSig, clinic: "", detail: `visit ${r.id} marked paid but no on-chain receipt found` });
  // Reputation: low average rating (k >= 5 ratings) -> pause and reroute.
  const rep = await reputation().catch(() => ({} as Awaited<ReturnType<typeof reputation>>));
  for (const [clinic, r] of Object.entries(rep))
    if (r.rawCount >= AUDIT_RULES.minRatings && (r.rawAvg ?? 5) < AUDIT_RULES.minRating)
      findings.push({ kind: "low_rating", signature: `rating:${clinic}:${r.rawCount}`, clinic, detail: `average rating ${r.rawAvg!.toFixed(2)} over ${r.rawCount} visits (threshold ${AUDIT_RULES.minRating})` });
  // Sudden spike in first-time members at one clinic (possible invite farming / ghost patients). Flag only.
  const firstAt = new Map<string, { clinic: string; ts: number }>();
  for (const e of events) { const k = `${e.enrollment}|${e.clinic}`; if (!firstAt.has(k)) firstAt.set(k, { clinic: e.clinic, ts: e.blockTime ?? 0 }); }
  const nowS = Math.floor(Date.now() / 1000);
  const byClinic = new Map<string, number[]>();
  for (const v of firstAt.values()) byClinic.set(v.clinic, [...(byClinic.get(v.clinic) ?? []), v.ts]);
  for (const [clinic, ts] of byClinic) {
    const last24 = ts.filter((t) => t > nowS - 86400).length;
    const prior7 = ts.filter((t) => t <= nowS - 86400 && t > nowS - 8 * 86400).length / 7;
    if (last24 >= AUDIT_RULES.newMemberSpike && last24 > AUDIT_RULES.newMemberSpikeVsBaseline * prior7)
      findings.push({ kind: "new_member_spike", signature: `newmembers:${clinic}:${new Date().toISOString().slice(0, 10)}`, clinic, detail: `${last24} first-time members paid at this clinic in 24h vs ${prior7.toFixed(1)}/day before` });
  }
  const actions: unknown[] = [];
  for (const f of findings) {
    const isPay = !f.signature.includes(":");
    const fresh = await notify({ id: `audit:${f.kind}:${f.signature}`, kind: "audit_flag", severity: f.kind === "unreconciled" ? "info" : f.kind === "new_member_spike" ? "warning" : "critical", title: `Audit: ${f.kind.replace(/_/g, " ")}`, body: `${f.detail}.${isPay ? ` Payment ${explorer(f.signature)}` : ""}${f.kind === "new_member_spike" ? " Flagged for review; the clinic stays active." : ""}`, data: { ...f } });
    if (!fresh || !AUDIT_RULES.autoPause || f.kind === "unreconciled" || f.kind === "new_member_spike") continue;
    const c = await client.fetchClinic(new PublicKey(f.clinic));
    if (!c?.active) continue;
    const sig = await sendIxs([await client.pauseClinic(env.agent.publicKey, sponsor, new PublicKey(f.clinic), REASON[f.kind])], []);
    f.paused = sig;
    // Reroute: holds at the paused clinic go back to the pool's available balance (never to the sponsor).
    const released = await releaseForClinic(f.clinic).catch((e) => [{ error: String(e?.message ?? e).slice(0, 120) }]);
    await notify({ id: `reroute:${f.clinic}:${sig}`, kind: "audit_flag", severity: "warning", title: "Visits rerouted", body: `The audit agent paused a clinic (${f.kind.replace(/_/g, " ")}: ${f.detail}). New visits go to other approved clinics. ${Array.isArray(released) ? released.length : 0} pending hold(s) returned to the pool. Funds stay in the pool; nothing is refunded or withdrawn.`, data: { clinic: f.clinic, reason: f.kind, released } });
    actions.push({ pauseClinic: f.clinic, reason: f.kind, signature: sig, explorer: explorer(sig), releasedHolds: released });
  }
  if (actions.length) await syncSponsor({ force: true }).catch(() => undefined); // index the ClinicPaused events -> notifications
  return { rules: AUDIT_RULES, receiptsChecked: events.length, reconciled, findings, actions, decidedBy: "deterministic rules (server/agent/audit.ts); no LLM" };
}
