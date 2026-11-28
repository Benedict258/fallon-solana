/**
 * Care layer (off-chain, deterministic): sponsor-funded care categories with per-category budgets,
 * clinic probation and licence verification (SIMULATED), visit ratings and clinic reputation,
 * impact metrics and quarterly export, and public receipt verification. Nothing here moves money;
 * the agent consults these rules before it reserves or pays, and the program's own checks still apply.
 */
import nacl from "tweetnacl";
import bs58 from "bs58";
import { PublicKey } from "@solana/web3.js";
import { CARE_CATEGORIES, careCategoryForRule, fromUnits, isRedFlagRule, proofOf, verifyProof, type CareCategory } from "../sdk";
import { chain, explorer } from "./env";
import { getStore, type RunRecord } from "./store";
import { K_MIN, serviceAggregates, syncSponsor } from "./indexer";
import { getSponsorProfile } from "./console";
import type { DirectoryEntry } from "./clinics/types";
import seed from "../data/clinics.seed.json";

const now = () => Math.floor(Date.now() / 1000);
const bad = (m: string, status = 400) => Object.assign(new Error(m), { status });
const kGate = (n: number) => (n >= K_MIN ? n : `<${K_MIN}`);
const envNum = (k: string, d: number) => { const v = Number(process.env[k]); return Number.isFinite(v) && v > 0 ? v : d; };
const median = (xs: number[]) => { if (!xs.length) return null; const s = [...xs].sort((a, b) => a - b); const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };

// ───────── care categories and budgets ─────────
export const CATEGORY_IDS = Object.keys(CARE_CATEGORIES) as CareCategory[];
export function isCategory(x: unknown): x is CareCategory { return typeof x === "string" && (CATEGORY_IDS as string[]).includes(x); }
const SEED_BUDGETS: Record<string, number> = (seed as any).categoryBudgetsUsd ?? {};

/** Sponsor's per-category budgets (USD). Profile overrides env, env overrides the seeded demo budgets. */
export async function categoryBudgets(): Promise<Record<CareCategory, number>> {
  const p: any = await getSponsorProfile();
  const env = process.env.FALLON_CATEGORY_BUDGETS ? JSON.parse(process.env.FALLON_CATEGORY_BUDGETS) : null;
  const src = p?.categoryBudgetsUsd ?? env ?? SEED_BUDGETS;
  return Object.fromEntries(CATEGORY_IDS.map((c) => [c, Number(src?.[c] ?? 0)])) as Record<CareCategory, number>;
}
/** Spent (paid) and held (awaiting approval, unexpired) per category, from visit records. */
export async function categoryLedger() {
  const runs = await getStore().listRuns(5000);
  const out = Object.fromEntries(CATEGORY_IDS.map((c) => [c, { spentUsd: 0, heldUsd: 0, visits: 0 }])) as Record<CareCategory, { spentUsd: number; heldUsd: number; visits: number }>;
  for (const r of runs) {
    if (!isCategory(r.careCategory) || !r.amount) continue;
    const usd = Number(fromUnits(r.amount));
    if (r.state === "paid") { out[r.careCategory].spentUsd += usd; out[r.careCategory].visits++; }
    else if (r.state === "awaiting_approval" && (r.reservationExpiresAt ?? 0) > now()) out[r.careCategory].heldUsd += usd;
  }
  return out;
}
/** On-chain category budgets (AgentPolicy) are the source of truth once the sponsor has set them; off-chain profile budgets otherwise. */
export async function categoryStatus() {
  const { client, sponsor } = chain();
  const [budgets, ledger, ap] = await Promise.all([categoryBudgets(), categoryLedger(), client.fetchAgentPolicy(sponsor).catch(() => null) as Promise<any>]);
  const onchain = !!ap?.categoriesEnforced;
  return CATEGORY_IDS.map((c) => {
    const oc = onchain ? ap.categoryBudgets[c] : null;
    const budgetUsd = oc ? Number(fromUnits(oc.budget)) : budgets[c];
    const spentUsd = oc ? Number(fromUnits(oc.spent)) : ledger[c].spentUsd;
    const heldUsd = oc ? Number(fromUnits(oc.reserved)) : ledger[c].heldUsd;
    return { category: c, label: CARE_CATEGORIES[c].label, budgetUsd, spentUsd, heldUsd, remainingUsd: Math.max(0, budgetUsd - spentUsd - heldUsd), funded: budgetUsd > 0, source: onchain ? "on-chain" : "off-chain" };
  });
}
/** Agent check: the visit's category must be funded and have room for this amount. */
export async function categoryBlocker(category: CareCategory, amountUsd: number, excludeRunHeld = 0): Promise<string | null> {
  const st = (await categoryStatus()).find((x) => x.category === category)!;
  if (!st.funded) return `the sponsor does not fund ${st.label.toLowerCase()}`;
  if (st.remainingUsd + excludeRunHeld < amountUsd) return `${st.label} budget has ${st.remainingUsd.toFixed(2)} USDC left (needs ${amountUsd})`;
  return null;
}
export const categoryForRun = (ruleId: string, explicit?: string): CareCategory => (isCategory(explicit) ? explicit : careCategoryForRule(ruleId));

// ───────── clinic verification (SIMULATED) and probation ─────────
export interface Licence { number: string; issuer: string; country: string; expires: string }
/** Simulated registry check: format and expiry only. Production: query the national licensing register / SAS attestation. */
export function verifyLicence(l: Partial<Licence> | undefined): { ok: boolean; reasons: string[]; method: string } {
  const reasons: string[] = [];
  if (!l?.number || !/^[A-Z0-9][A-Z0-9\-\/]{3,39}$/i.test(l.number)) reasons.push("licence number missing or malformed");
  if (!l?.issuer || l.issuer.length < 3) reasons.push("licence issuer missing");
  if (!l?.country || !/^[A-Z]{2}$/i.test(l.country)) reasons.push("licence country must be a 2-letter code");
  if (!l?.expires || Number.isNaN(Date.parse(l.expires)) || Date.parse(l.expires) < Date.now()) reasons.push("licence expired or expiry missing");
  return { ok: reasons.length === 0, reasons, method: "SIMULATED registry check (format + expiry only)" };
}
export const PROBATION = () => ({ days: envNum("FALLON_PROBATION_DAYS", 30), visits: envNum("FALLON_PROBATION_VISITS", 10), perVisitUsd: envNum("FALLON_PROBATION_PER_VISIT_USD", 15), dailyUsd: envNum("FALLON_PROBATION_DAILY_USD", 40) });
export async function probationOf(entry: DirectoryEntry, clinicAddress: string) {
  if (!entry.approvedAt) return { onProbation: false as const };
  const p = PROBATION();
  const paid = (await getStore().listReceipts(chain().sponsor.toBase58())).filter((r) => r.clinic === clinicAddress);
  const until = entry.approvedAt + p.days * 86400;
  const onProbation = now() < until || paid.length < p.visits;
  const today = paid.filter((r) => r.ts > now() - 86400).reduce((a, r) => a + Number(fromUnits(r.amount)), 0);
  return { onProbation, until, paidVisits: paid.length, paidLast24hUsd: today, limits: p };
}
/** Lower caps for clinics on probation; auto-pay is off (her per-visit Care Key approval is required). */
export async function probationBlockers(entry: DirectoryEntry, clinicAddress: string, amountUsd: number) {
  const p = await probationOf(entry, clinicAddress);
  if (!p.onProbation) return { blockers: [] as string[], noAutoPay: false, probation: p };
  const b: string[] = [];
  if (amountUsd > p.limits!.perVisitUsd) b.push(`clinic on probation: per-visit cap ${p.limits!.perVisitUsd} USDC`);
  if (p.paidLast24hUsd! + amountUsd > p.limits!.dailyUsd) b.push(`clinic on probation: daily cap ${p.limits!.dailyUsd} USDC`);
  return { blockers: b, noAutoPay: true, probation: p };
}

// ───────── ratings and reputation ─────────
export const RATING_TAGS = ["respectful", "on_time", "clean", "explained_clearly", "private", "long_wait", "rude", "asked_extra_payment", "refused_service", "unclean"] as const;
export interface Rating { signature: string; clinic: string; rating: number; tags: string[]; ts: number }
export const ratingMessage = (signature: string, rating: number, tags: string[]) => `fallon-rating-v1:${signature}:${rating}:${[...tags].sort().join(",")}`;
/** One rating per paid visit, signed by her Care Key; we store no enrolment or key with it. */
export async function submitRating(b: any) {
  const signature = String(b?.signature ?? ""), careKey = String(b?.careKey ?? "");
  const rating = Number(b?.rating);
  const tags: string[] = Array.isArray(b?.tags) ? b.tags.map(String) : [];
  if (!Number.isInteger(rating) || rating < 1 || rating > 5) throw bad("rating must be 1-5");
  if (tags.length > 5 || tags.some((t) => !(RATING_TAGS as readonly string[]).includes(t))) throw bad(`tags must be from: ${RATING_TAGS.join(", ")}`);
  let pk: PublicKey; try { pk = new PublicKey(careKey); } catch { throw bad("careKey is not a public key"); }
  const sig = Buffer.from(String(b?.careKeySignature ?? ""), "base64");
  if (sig.length !== 64 || !nacl.sign.detached.verify(Buffer.from(ratingMessage(signature, rating, tags)), sig, pk.toBytes())) throw bad("rating must be signed by her Care Key", 403);
  const store = getStore();
  if (await store.getDoc<Rating>("rating", signature)) throw bad("this visit was already rated", 409);
  const { client, sponsor } = chain();
  const enrollment = client.enrollmentOf(sponsor, pk).toBase58();
  const ev = (await client.listPaymentReceipts({ enrollment, limit: 100 })).find((e) => e.signature === signature);
  if (!ev) throw bad("no paid visit with this receipt for this Care Key", 404);
  const r: Rating = { signature, clinic: ev.clinic, rating, tags, ts: now() };
  await store.putDoc("rating", signature, r);
  return { saved: true, clinic: ev.clinic, note: "Stored without your enrolment or key. Clinic averages are shown only after 5 ratings." };
}
export async function reputation(): Promise<Record<string, { count: number | string; avg: number | null; tags: Record<string, number> | null; rawCount: number; rawAvg: number | null }>> {
  const all = await getStore().listDocs<Rating>("rating");
  const by = new Map<string, Rating[]>();
  for (const r of all) by.set(r.clinic, [...(by.get(r.clinic) ?? []), r]);
  const out: Record<string, any> = {};
  for (const [clinic, rs] of by) {
    const avg = rs.reduce((a, r) => a + r.rating, 0) / rs.length;
    const tags: Record<string, number> = {};
    for (const r of rs) for (const t of r.tags) tags[t] = (tags[t] ?? 0) + 1;
    const shown = rs.length >= K_MIN;
    out[clinic] = { count: kGate(rs.length), avg: shown ? Math.round(avg * 100) / 100 : null, tags: shown ? tags : null, rawCount: rs.length, rawAvg: avg };
  }
  return out;
}
export const publicReputation = async () => Object.fromEntries(Object.entries(await reputation()).map(([k, v]) => [k, { count: v.count, avg: v.avg, tags: v.tags }]));

// ───────── impact (k-gated) + quarterly export ─────────
export async function impact(q: { from?: string; to?: string; baseUrl?: string }) {
  await syncSponsor().catch(() => undefined);
  const toTs = (v?: string) => (v ? Math.floor(new Date(v).getTime() / 1000) : undefined);
  const from = toTs(q.from) ?? 0, to = toTs(q.to) ?? now() + 1;
  if (Number.isNaN(from) || Number.isNaN(to)) throw bad("from/to must be ISO dates");
  const receipts = (await getStore().listReceipts(chain().sponsor.toBase58())).filter((r) => r.ts >= from && r.ts < to);
  const runs = (await getStore().listRuns(5000)).filter((r) => r.createdAt / 1000 >= from && r.createdAt / 1000 < to);
  const paidRuns = runs.filter((r) => r.state === "paid");
  const ratings = (await getStore().listDocs<Rating>("rating")).filter((r) => r.ts >= from && r.ts < to);
  const n = receipts.length, big = n >= K_MIN;
  const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);
  const ruleOf = (r: RunRecord) => String((r.flag as any)?.ruleId ?? "");
  const redFlags = paidRuns.filter((r) => isRedFlagRule(ruleOf(r)));
  const emergencies = runs.filter((r) => (r.flag as any)?.severity === "emergency");
  const leadHours = paidRuns.filter((r) => r.slotStart).map((r) => (r.slotStart! - r.createdAt / 1000) / 3600);
  const followUps = receipts.filter((r) => r.service === "follow_up").length;
  const savings = paidRuns.map((r) => r.savingsVsMedianUsd).filter((x): x is number => typeof x === "number");
  const catSpend = CATEGORY_IDS.map((c) => { const rs = paidRuns.filter((r) => r.careCategory === c); return { category: c, label: CARE_CATEGORIES[c].label, visits: kGate(rs.length), spentUsd: rs.length >= K_MIN ? sum(rs.map((r) => Number(fromUnits(r.amount ?? "0")))) : null }; });
  const base = (q.baseUrl ?? process.env.FALLON_PUBLIC_URL ?? "https://fallon-solana.vercel.app").replace(/\/$/, "");
  return {
    period: { from: new Date(from * 1000).toISOString(), to: new Date(Math.min(to, now()) * 1000).toISOString() }, kThreshold: K_MIN,
    visitsPaid: kGate(n),
    paidUsd: big ? sum(receipts.map((r) => Number(fromUnits(r.amount)))) : null,
    feesUsd: big ? sum(receipts.map((r) => Number(fromUnits(r.fee)))) : null,
    redFlagsCaughtEarly: kGate(redFlags.length),
    emergencyRedirects: kGate(emergencies.length),
    medianHoursCheckInToVisit: leadHours.length >= K_MIN ? Math.round(median(leadHours)! * 10) / 10 : null,
    followUpRatePct: big ? Math.round((followUps / n) * 1000) / 10 : null,
    averageRating: ratings.length >= K_MIN ? Math.round((sum(ratings.map((r) => r.rating)) / ratings.length) * 100) / 100 : null,
    ratings: kGate(ratings.length),
    quoteShoppingSavingsUsd: savings.length >= K_MIN ? Math.round(sum(savings) * 100) / 100 : null,
    spendPerCareCategory: catSpend,
    spendPerService: serviceAggregates(receipts),
    approvedByHer: kGate(receipts.filter((r) => r.userApproved).length),
    clinicsUsed: kGate(new Set(receipts.map((r) => r.clinic)).size),
    receiptVerify: { link: `${base}/api/receipts/{signature}/verify`, example: receipts[0] ? `${base}/api/receipts/${receipts[0].signature}/verify` : null, note: "Anyone can check a receipt against the on-chain Merkle root." },
    note: `All values are hidden when fewer than ${K_MIN} events. Time to visit runs from the agent check-in to the booked slot. Savings and categories come from this server's visit records.`,
  };
}
export async function quarterly(q: { year?: string; quarter?: string; format?: string }) {
  const d = new Date();
  const year = Number(q.year ?? d.getUTCFullYear()), quarter = Number(q.quarter ?? Math.floor(d.getUTCMonth() / 3) + 1);
  if (!(quarter >= 1 && quarter <= 4)) throw bad("quarter must be 1-4");
  const from = new Date(Date.UTC(year, (quarter - 1) * 3, 1)).toISOString(), to = new Date(Date.UTC(year, quarter * 3, 1)).toISOString();
  const r: any = await impact({ from, to });
  const p: any = await getSponsorProfile();
  const report = { programme: p?.programName ?? "Care programme", quarter: `${year}-Q${quarter}`, ...r, categories: await categoryStatus() };
  if (q.format !== "csv") return report;
  const rows: [string, unknown][] = [
    ["programme", report.programme], ["quarter", report.quarter], ["period_from", r.period.from], ["period_to", r.period.to],
    ["visits_paid", r.visitsPaid], ["paid_usd", r.paidUsd], ["fees_usd", r.feesUsd], ["red_flags_caught_early", r.redFlagsCaughtEarly], ["emergency_redirects", r.emergencyRedirects],
    ["median_hours_checkin_to_visit", r.medianHoursCheckInToVisit], ["follow_up_rate_pct", r.followUpRatePct], ["average_rating", r.averageRating], ["ratings", r.ratings],
    ["quote_shopping_savings_usd", r.quoteShoppingSavingsUsd],
    ...r.spendPerCareCategory.map((c: any) => [`spend_${c.category}_usd`, c.spentUsd] as [string, unknown]),
    ...r.spendPerCareCategory.map((c: any) => [`visits_${c.category}`, c.visits] as [string, unknown]),
    ["receipt_verify_link", r.receiptVerify.link], ["k_threshold", K_MIN],
  ];
  const esc = (v: unknown) => { const t = v === null || v === undefined ? "hidden" : String(v); return /[",\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t; };
  return { __raw: ["metric,value", ...rows.map(([k, v]) => `${k},${esc(v)}`)].join("\n"), contentType: "text/csv", filename: `fallon-impact-${year}-Q${quarter}.csv` };
}

// ───────── public receipt verification by signature ─────────
export async function verifyReceiptBySignature(signature: string) {
  try { bs58.decode(signature); } catch { throw bad("not a transaction signature"); }
  const { client, sponsor } = chain();
  const events = (await client.listPaymentReceipts({ sponsor: sponsor.toBase58(), limit: 1000 })).sort((a, b) => a.leafIndex - b.leafIndex);
  const s = (await client.fetchSponsor(sponsor))!;
  const index = events.findIndex((e) => e.signature === signature);
  if (index < 0) return { found: false, signature, onchainRoot: s.receiptsRoot };
  const e = events[index];
  const leaves = events.map((x) => Buffer.from(x.leaf, "hex"));
  const proof = proofOf(leaves, index);
  return {
    found: true, signature, explorer: explorer(signature), clinic: e.clinic, amountUsd: fromUnits(e.amount), feeUsd: fromUnits(e.fee), ts: e.blockTime,
    leaf: e.leaf, index, proof, onchainRoot: s.receiptsRoot, valid: verifyProof(e.leaf, index, proof, s.receiptsRoot), complete: leaves.length === s.leafCount,
    note: "Money facts only. The leaf commits to her receipt without revealing who she is or why she visited.",
  };
}
