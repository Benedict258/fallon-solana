/**
 * Audit agent (deterministic). Reconciles on-chain payment receipts against the agent's visit
 * records, flags duplicates and price spikes, and auto-calls `pause_clinic` (moves no money; only
 * the sponsor can re-activate) on a confirmed rule hit. Every finding becomes a sponsor notification.
 */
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
};
const REASON = { price_spike: 1, duplicate: 2 } as const;
const median = (xs: number[]) => { const s = [...xs].sort((a, b) => a - b); const m = s.length >> 1; return s.length ? (s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2) : 0; };

export async function runAudit() {
  await syncSponsor({ force: true }).catch(() => undefined);
  const { client, sponsor, env } = chain();
  // Internal view (includes pseudonymous enrolment for duplicate detection; never exposed to the sponsor).
  const events = (await client.listPaymentReceipts({ sponsor: sponsor.toBase58(), limit: 500 })).sort((a, b) => a.leafIndex - b.leafIndex);
  const dir = await directoryWithChain();
  const listMax = (clinic: string, service: string) => (dir.find((d) => d.clinic === clinic)?.entry.listPrices[service] as [number, number] | undefined)?.[1];
  const findings: { kind: "duplicate" | "price_spike" | "unreconciled"; signature: string; clinic: string; detail: string; paused?: string | null }[] = [];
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
  const actions: unknown[] = [];
  for (const f of findings) {
    const fresh = await notify({ id: `audit:${f.kind}:${f.signature}`, kind: "audit_flag", severity: f.kind === "unreconciled" ? "info" : "critical", title: `Audit: ${f.kind.replace("_", " ")}`, body: `${f.detail}. Payment ${explorer(f.signature)}`, data: { ...f } });
    if (!fresh || !AUDIT_RULES.autoPause || f.kind === "unreconciled") continue;
    const c = await client.fetchClinic(new PublicKey(f.clinic));
    if (!c?.active) continue;
    const sig = await sendIxs([await client.pauseClinic(env.agent.publicKey, sponsor, new PublicKey(f.clinic), REASON[f.kind])], []);
    f.paused = sig;
    actions.push({ pauseClinic: f.clinic, reason: f.kind, signature: sig, explorer: explorer(sig) });
  }
  if (actions.length) await syncSponsor({ force: true }).catch(() => undefined); // index the ClinicPaused events -> notifications
  return { rules: AUDIT_RULES, receiptsChecked: events.length, reconciled, findings, actions, decidedBy: "deterministic rules (server/agent/audit.ts); no LLM" };
}
