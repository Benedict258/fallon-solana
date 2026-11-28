/**
 * Event indexer -> sponsor receipts + notifications.
 * Sources (any of): a Helius webhook (POST /api/webhooks/helius), a Supabase cron, or lazily on GET.
 * Every on-chain event becomes at most one notification (id = "<signature>:<n>"), so re-syncing is idempotent.
 * Receipts carry money facts only: no health data and no Care Key / enrollment identity.
 */
import { PublicKey } from "@solana/web3.js";
import { fromUnits, SERVICES } from "../sdk";
import { chain, explorer } from "./env";
import { getStore, type SponsorNotification, type SponsorReceipt } from "./store";

const RELEASE_REASON = ["paid", "expired", "declined (agent)", "declined (her Care Key)"];
const PAUSE_REASON = ["manual", "price spike", "duplicate charge", "unreconciled receipt"];
const hex = (b: any) => Buffer.from(b).toString("hex");
const n = (x: any) => (typeof x === "bigint" ? x.toString() : x?.toString?.() ?? String(x));

let lastSync = 0;
export async function syncSponsor(o: { force?: boolean } = {}) {
  if (!o.force && Date.now() - lastSync < 4000) return { synced: false };
  lastSync = Date.now();
  const { client, sponsor } = chain();
  const store = getStore();
  const s = await client.fetchSponsor(sponsor);
  if (!s) return { synced: false };
  const clinics = new Map((await client.listClinics(sponsor)).map((c) => [c.address, c.name]));
  const txs = await client.listEvents(sponsor, 300);
  let newNotes = 0, receipts = 0;
  for (const tx of txs) {
    let i = 0;
    for (const ev of tx.events) {
      const d = ev.data, id = `${tx.signature}:${i++}`;
      const ts = Number(n(d.ts ?? tx.blockTime ?? Math.floor(Date.now() / 1000)));
      const base = { id, sponsor: sponsor.toBase58(), signature: tx.signature, ts };
      let note: SponsorNotification | null = null;
      switch (ev.name) {
        case "paymentReceipt": {
          const r: SponsorReceipt = {
            signature: tx.signature, sponsor: n(d.sponsor), clinic: n(d.clinic), clinicName: clinics.get(n(d.clinic)), service: SERVICES[d.service] ?? String(d.service),
            amount: n(d.amount), fee: n(d.fee), net: (BigInt(n(d.amount)) - BigInt(n(d.fee))).toString(), feeBps: s.feeBps, userApproved: d.userApproved,
            leaf: hex(d.leaf), leafIndex: d.leafIndex, receiptsRoot: hex(d.receiptsRoot), decisionDigest: hex(d.decisionDigest), ts, explorer: explorer(tx.signature),
          };
          await store.putReceipt(r); receipts++;
          note = { ...base, kind: "payment", severity: "info", title: `Paid ${fromUnits(r.amount)} USDC to ${r.clinicName ?? r.clinic.slice(0, 6)}`, body: `${r.service}; clinic received ${fromUnits(r.net)}, fee ${fromUnits(r.fee)}; ${r.userApproved ? "approved by her Care Key" : "auto-paid within policy"}; receipt leaf #${r.leafIndex}.`, data: { amount: r.amount, fee: r.fee, clinic: r.clinic, service: r.service, leafIndex: r.leafIndex } };
          break;
        }
        case "quoteReserved":
          note = { ...base, kind: "quote_reserved", severity: "info", title: `Reserved ${fromUnits(n(d.amount))} USDC for a visit`, body: `Held until ${new Date(Number(n(d.expiresAt)) * 1000).toISOString()} at ${clinics.get(n(d.clinic)) ?? n(d.clinic).slice(0, 6)}. Total reserved ${fromUnits(n(d.reservedTotal))}.`, data: { amount: n(d.amount), clinic: n(d.clinic), expiresAt: Number(n(d.expiresAt)) } };
          break;
        case "reservationReleased":
          if (d.reason === 0) break; // the payment notification covers it
          note = { ...base, kind: "reservation_released", severity: "info", title: `Hold of ${fromUnits(n(d.amount))} USDC returned to the pool`, body: `Reason: ${RELEASE_REASON[d.reason] ?? d.reason}. Funds stay in the care pool and are available for other visits.`, data: { amount: n(d.amount), reason: RELEASE_REASON[d.reason] } };
          break;
        case "poolFunded":
          note = { ...base, kind: "pool_funded", severity: "info", title: `Pool topped up by ${fromUnits(n(d.amount))} USDC`, body: `Total funded ${fromUnits(n(d.totalFunded))}. Funds are committed to care.`, data: { amount: n(d.amount), funder: n(d.funder) } };
          break;
        case "clinicPaused":
          note = { ...base, kind: "clinic_paused", severity: "warning", title: `Clinic paused${d.byAgent ? " by the audit agent" : ""}`, body: `${clinics.get(n(d.clinic)) ?? n(d.clinic)}: ${PAUSE_REASON[d.reason] ?? d.reason}. No money moved. Re-activate from the sponsor console after review.`, data: { clinic: n(d.clinic), reason: PAUSE_REASON[d.reason] } };
          break;
        case "poolPaused":
          note = { ...base, kind: "pool_paused", severity: d.paused ? "warning" : "info", title: d.paused ? "Pool paused" : "Pool resumed", body: d.paused ? "No new reservations or payments; already-reserved visits can still settle until they expire." : "New reservations and payments allowed again." };
          break;
        case "agentPolicySet":
          note = { ...base, kind: "agent_policy_set", severity: "info", title: "Agent policy updated", body: `Per visit ${fromUnits(n(d.perVisitCap))}, daily ${fromUnits(n(d.dailyCap))}, auto-pay up to ${fromUnits(n(d.autoPayMax))}, ${d.allowlistLen} allowlisted clinics.` };
          break;
      }
      if (note && (await store.putNotification(note))) newNotes++;
    }
  }
  return { synced: true, transactions: txs.length, receipts, newNotifications: newNotes };
}

export async function notify(n: Omit<SponsorNotification, "sponsor" | "ts"> & { ts?: number }) {
  const { sponsor } = chain();
  return getStore().putNotification({ ...n, sponsor: sponsor.toBase58(), ts: n.ts ?? Math.floor(Date.now() / 1000) });
}

export function receiptsCsv(rows: SponsorReceipt[]) {
  const cols = ["ts_iso", "signature", "clinic", "clinic_name", "service", "amount_usdc", "fee_usdc", "net_usdc", "fee_bps", "user_approved", "leaf_index", "leaf", "receipts_root", "decision_digest", "explorer"];
  const esc = (v: unknown) => { const t = String(v ?? ""); return /[",\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t; };
  return [cols.join(","), ...rows.map((r) => [new Date(r.ts * 1000).toISOString(), r.signature, r.clinic, r.clinicName, r.service, fromUnits(r.amount), fromUnits(r.fee), fromUnits(r.net), r.feeBps, r.userApproved, r.leafIndex, r.leaf, r.receiptsRoot, r.decisionDigest, r.explorer].map(esc).join(","))].join("\n");
}

/** Email digest STUB: builds the message; sending is not wired (no mail provider configured). */
export async function digest() {
  const { sponsor } = chain();
  const notes = (await getStore().listNotifications(sponsor.toBase58(), 50)).filter((x) => x.ts > Date.now() / 1000 - 86400);
  const text = notes.length ? notes.map((x) => `- [${x.severity}] ${x.title}: ${x.body}`).join("\n") : "No activity in the last 24 hours.";
  return { sent: false, stub: true, to: process.env.FALLON_SPONSOR_EMAIL ?? "(sponsor email not configured)", subject: `Fallon care pool: ${notes.length} updates in the last 24h`, text, note: "Email sending is a stub in this version; plug a mail provider in server/indexer.ts digest()." };
}
void PublicKey;
