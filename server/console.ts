/**
 * Console endpoints for the partner (intermediary), clinic and sponsor UIs, plus role lookup.
 * Small records live in the store's console docs (memory locally, Supabase `console_docs` when configured).
 * Nothing here moves pool money; on-chain writes are clinic registration (sponsor-signed, demo key)
 * and agent-policy allowlist updates.
 */
import { CATEGORY_IDS, PROBATION, categoryBudgets, verifyLicence } from "./care";
import { createHmac, randomBytes } from "crypto";
import { Keypair, PublicKey } from "@solana/web3.js";
import { sha256 } from "@noble/hashes/sha256";
import { SERVICES, fromUnits, serviceMask, toUnits } from "../sdk";
import { chain, explorer } from "./env";
import { getStore } from "./store";
import { sendIxs } from "./ops";
import { K_MIN, serviceAggregates, syncSponsor } from "./indexer";

const bad = (m: string, status = 400) => Object.assign(new Error(m), { status });
const now = () => Math.floor(Date.now() / 1000);
const kGate = (n: number) => (n >= K_MIN ? n : `<${K_MIN}`);

// ───────── invites (human format RVB-7K3Q-22; legacy CARE-<n>-<hex>) ─────────
export interface Invite {
  code: string; prefix: string; label?: string; status: "issued" | "redeemed" | "revoked";
  createdAt: number; redeemedAt?: number; revokedAt?: number; reusable?: boolean;
  /** Pool (sponsor PDA) the code enrols into; absent = the shared demo pool. */ sponsor?: string; uses?: number;
}
const ALPHA = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // no 0/O/1/I
const secret = () => process.env.FALLON_INVITE_SECRET ?? "fallon-demo-invites";
const pick = (n: number) => [...randomBytes(n)].map((b) => ALPHA[b % ALPHA.length]).join("");
const check2 = (prefix: string, body: string) => {
  const h = createHmac("sha256", secret()).update(`${prefix}-${body}`).digest();
  return String((h.readUInt16BE(0) % 90) + 10); // two digits
};
export const HUMAN_INVITE = /^([A-Z]{3})-([A-Z0-9]{4})-(\d{2})$/;
export function normaliseInvite(code: string) { return code.trim().toUpperCase().replace(/\s+/g, ""); }
/** Demo codes printed on scenario cards (reusable; each Care Key still enrols once on-chain). */
export const demoInvites = () => (process.env.FALLON_DEMO_INVITES ?? "RVB-7K3Q-22").split(",").map(normaliseInvite).filter(Boolean);

export function humanInviteValid(code: string) {
  const m = HUMAN_INVITE.exec(code);
  return !!m && check2(m[1], m[2]) === m[3];
}
/** Returns null when the code may be redeemed, else the reason. */
export async function inviteProblem(raw: string, legacyCheck: (c: string) => boolean): Promise<string | null> {
  const code = normaliseInvite(raw);
  if (demoInvites().includes(code)) return null;
  if (/^CARE-/.test(code)) return legacyCheck(code) ? null : "invalid invite code";
  if (!HUMAN_INVITE.test(code)) return "invalid invite code format (expected e.g. RVB-7K3Q-22)";
  const rec = await getStore().getDoc<Invite>("invite", code);
  if (rec?.status === "revoked") return "this invite was revoked";
  if (rec?.status === "redeemed") return "this invite was already used";
  return humanInviteValid(code) ? null : "invalid invite code";
}
export async function markInviteRedeemed(raw: string) {
  const code = normaliseInvite(raw);
  if (!HUMAN_INVITE.test(code) || demoInvites().includes(code)) return;
  const s = getStore();
  const rec = (await s.getDoc<Invite>("invite", code)) ?? { code, prefix: code.slice(0, 3), status: "issued" as const, createdAt: now() };
  if (rec.reusable) { await s.putDoc("invite", code, { ...rec, uses: (rec.uses ?? 0) + 1, redeemedAt: now() }); return; }
  await s.putDoc("invite", code, { ...rec, status: "redeemed", redeemedAt: now() });
}
export async function createInvites(b: { count?: number; prefix?: string; label?: string; sponsor?: string; reusable?: boolean }) {
  const count = Math.max(1, Math.min(200, Number(b.count ?? 1)));
  const prefix = (String(b.prefix ?? "RVB").toUpperCase().replace(/[^A-Z]/g, "") + "XXX").slice(0, 3);
  const out: Invite[] = [];
  for (let i = 0; i < count; i++) {
    const body = pick(4);
    const code = `${prefix}-${body}-${check2(prefix, body)}`;
    const inv: Invite = { code, prefix, label: b.label ? String(b.label).slice(0, 60) : undefined, status: "issued", createdAt: now(), ...(b.sponsor ? { sponsor: b.sponsor } : {}), ...(b.reusable ? { reusable: true, uses: 0 } : {}) };
    await getStore().putDoc("invite", code, inv);
    out.push(inv);
  }
  return { invites: out, note: "Codes carry a 2-digit HMAC check. They hold no identity; hand them out in person." };
}
export async function listInvites() {
  const all = (await getStore().listDocs<Invite>("invite")).filter((x) => !x.sponsor).sort((a, b) => b.createdAt - a.createdAt); // demo-pool codes only
  const count = (s: Invite["status"]) => all.filter((x) => x.status === s).length;
  return { invites: all, counts: { issued: count("issued"), redeemed: count("redeemed"), revoked: count("revoked") }, demoCodes: demoInvites() };
}
export async function revokeInvite(raw: string) {
  const code = normaliseInvite(raw);
  const rec = await getStore().getDoc<Invite>("invite", code);
  if (!rec || rec.sponsor) throw bad("unknown invite", 404);
  if (rec.status === "redeemed") throw bad("already redeemed; revoke the enrolment instead (her Care Key) or pause the pool", 409);
  await getStore().putDoc("invite", code, { ...rec, status: "revoked", revokedAt: now() });
  return { code, status: "revoked" };
}
/** k-gated cohort totals for the partner. No per-person rows. */
export async function cohortStats() {
  const inv = await listInvites();
  await syncSponsor().catch(() => undefined);
  const receipts = await getStore().listReceipts(chain().sponsor.toBase58());
  const { client, sponsor } = chain();
  const s = await client.fetchSponsor(sponsor);
  return {
    kThreshold: K_MIN,
    invites: { issued: kGate(inv.counts.issued + inv.counts.redeemed + inv.counts.revoked), redeemed: kGate(inv.counts.redeemed), revoked: kGate(inv.counts.revoked) },
    enrolments: s ? { total: kGate(s.enrolled), active: kGate(s.activeEnrollments) } : null,
    visitsPaid: kGate(receipts.length),
    paidUsd: receipts.length >= K_MIN ? receipts.reduce((a, r) => a + Number(fromUnits(r.amount)), 0) : null,
    categories: serviceAggregates(receipts),
    note: `Counts below ${K_MIN} are shown as <${K_MIN}. No names, Care Keys or per-person rows.`,
  };
}

// ───────── clinics: self-registration, approval, quote rules ─────────
export interface ClinicApplication {
  id: string; name: string; city: string; country: string; lat?: number; lng?: number; languages: string[]; services: string[];
  listPrices: Record<string, [number, number]>; payoutWallet?: string; contactEmail?: string; sourceUrl?: string;
  status: "pending" | "approved" | "rejected"; createdAt: number; approvedAt?: number;
  /** Demo: the server generates and holds the clinic's quote key (simulated clinic). Production: the clinic holds it. */
  quoteSecret?: string; quoteKey?: string; clinic?: string; registerTx?: string;
  careCategories: string[];
  licence?: { number: string; issuer: string; country: string; expires: string };
  verification?: { ok: boolean; reasons: string[]; method: string; at: number };
}
const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 32);
export async function registerClinicApplication(b: any) {
  const name = String(b?.name ?? "").trim();
  if (!name) throw bad("name required");
  const services = (Array.isArray(b?.services) ? b.services : []).map(String).filter((x: string) => (SERVICES as readonly string[]).includes(x));
  if (!services.length) throw bad(`services must include at least one of ${SERVICES.join(", ")}`);
  if (b?.payoutWallet) try { new PublicKey(b.payoutWallet); } catch { throw bad("payoutWallet is not a Solana address"); }
  const id = `${slug(name)}-${randomBytes(2).toString("hex")}`;
  const kp = Keypair.generate();
  const app: ClinicApplication = {
    id, name: name.slice(0, 32), city: String(b?.city ?? ""), country: String(b?.country ?? ""), lat: num(b?.lat), lng: num(b?.lng),
    languages: (b?.languages ?? ["en"]).map(String), services, listPrices: b?.listPrices ?? {}, payoutWallet: b?.payoutWallet, contactEmail: b?.contactEmail, sourceUrl: b?.sourceUrl,
    careCategories: (Array.isArray(b?.careCategories) && b.careCategories.length ? b.careCategories : ["menstrual_health"]).map(String).filter((c: string) => CATEGORY_IDS.includes(c as any)),
    licence: b?.licence ? { number: String(b.licence.number ?? ""), issuer: String(b.licence.issuer ?? ""), country: String(b.licence.country ?? "").toUpperCase(), expires: String(b.licence.expires ?? "") } : undefined,
    status: "pending", createdAt: now(), quoteSecret: Buffer.from(kp.secretKey).toString("base64"), quoteKey: kp.publicKey.toBase58(),
  };
  await getStore().putDoc("clinic_application", id, app);
  if (b?.contactEmail || b?.wallet) await setRole({ email: b?.contactEmail, wallet: b?.wallet ?? b?.payoutWallet, role: "clinic", org: id });
  return { id, status: app.status, quoteKey: app.quoteKey, note: "Pending sponsor approval. Demo: quotes are signed by a server-held key for this clinic (simulated)." };
}
const num = (v: any) => (v === undefined || v === null || v === "" ? undefined : Number(v));
export async function listClinicApplications() {
  return (await getStore().listDocs<ClinicApplication>("clinic_application")).map(({ quoteSecret: _s, ...rest }) => rest);
}
/** Sponsor approves: register on-chain (sponsor-signed, demo key), attest (simulated), add to the agent allowlist if room. */
export async function approveClinic(b: any) {
  const id = String(b?.id ?? "");
  const app = await getStore().getDoc<ClinicApplication>("clinic_application", id);
  if (!app) throw bad("unknown clinic application", 404);
  if (app.status === "approved") return { id, already: true, clinic: app.clinic };
  const verification = { ...verifyLicence(app.licence), at: now() };
  if (!verification.ok) {
    await getStore().putDoc("clinic_application", id, { ...app, verification });
    throw Object.assign(new Error(`licence check failed: ${verification.reasons.join("; ")}`), { status: 422, extra: { code: "licence_check_failed", verification } });
  }
  const { env, client, sponsor } = chain();
  const qk = Keypair.fromSecretKey(Buffer.from(app.quoteSecret!, "base64"));
  const payout = app.payoutWallet ? new PublicKey(app.payoutWallet) : Keypair.fromSeed(sha256(Buffer.concat([Buffer.from(qk.secretKey.slice(0, 32)), Buffer.from("payout")]))).publicKey;
  const clinic = client.clinicOf(sponsor, qk.publicKey);
  const verificationRef = sha256(Buffer.from(`sponsor-review:${id}:${b?.reviewNote ?? ""}`));
  const sig = await sendIxs([await client.registerClinic(env.sponsorAuthority.publicKey, {
    quoteKey: qk.publicKey, payout, name: app.name, services: serviceMask(...(app.services as any)),
    verifiedUntil: now() + Number(b?.verifiedDays ?? 365) * 86400, verificationRef,
  })], [env.sponsorAuthority]);
  client.clinicHints.push(clinic);
  const done: ClinicApplication = { ...app, status: "approved", approvedAt: now(), clinic: clinic.toBase58(), registerTx: sig, verification };
  await getStore().putDoc("clinic_application", id, done);
  let allowlist: { added: boolean; signature?: string; note?: string } = { added: false };
  const p = await client.fetchAgentPolicy(sponsor);
  if (p && b?.addToAllowlist !== false) {
    const cur = p.allowlist as string[];
    if (cur.length >= 8) allowlist = { added: false, note: "allowlist full (8); remove a clinic first" };
    else {
      const s2 = await sendIxs([await client.setAgentPolicy(env.sponsorAuthority.publicKey, {
        perVisitCap: BigInt(p.perVisitCap), dailyCap: BigInt(p.dailyCap), autoPayMax: BigInt(p.autoPayMax), categories: p.categories,
        allowlist: [...cur, clinic.toBase58()].map((x) => new PublicKey(x)),
      })], [env.sponsorAuthority]);
      allowlist = { added: true, signature: s2 };
    }
  }
  return { id, clinic: clinic.toBase58(), register: explorer(sig), allowlist, verification, probation: { ...PROBATION(), note: "New clinics start on probation: lower caps and no auto-pay (her Care Key approves every visit) until both the period and the visit count are met." }, attestation: "simulated (verified_until + verification_ref on the clinic account)" };
}
export interface ClinicRules { clinicId: string; prices: Record<string, number>; autoQuote: boolean; slotLeadHours?: number; maxPerDay?: number; updatedAt: number }
export async function setClinicRules(clinicId: string, b: any) {
  const prices: Record<string, number> = {};
  for (const [k, v] of Object.entries(b?.prices ?? {})) {
    if (!(SERVICES as readonly string[]).includes(k)) throw bad(`unknown service ${k}`);
    const n = Number(v); if (!(n > 0 && n < 10_000)) throw bad(`bad price for ${k}`);
    prices[k] = n;
  }
  const r: ClinicRules = { clinicId, prices, autoQuote: b?.autoQuote !== false, slotLeadHours: num(b?.slotLeadHours), maxPerDay: num(b?.maxPerDay), updatedAt: now() };
  await getStore().putDoc("clinic_rules", clinicId, r);
  return { rules: r, note: "Quotes are signed with these prices when autoQuote is on. The price guard still checks them against the public list." };
}
export const getClinicRules = (clinicId: string) => getStore().getDoc<ClinicRules>("clinic_rules", clinicId);

// ───────── sponsor first-time setup / profile (incl. visits per member per quarter) ─────────
export interface SponsorProfile {
  programName: string; intermediaryName?: string; contactEmail?: string; adminWallet?: string;
  visitsPerMemberPerQuarter?: number | null; categoryBudgetsUsd?: Record<string, number>; createdAt: number; updatedAt: number;
}
export async function getSponsorProfile() { return getStore().getDoc<SponsorProfile>("sponsor_profile", chain().sponsor.toBase58()); }
export async function sponsorSetup(b: any, ops: { deposit(a: bigint): Promise<any>; setAgentPolicy(p: any): Promise<any>; setCareLimits(p: any): Promise<any> }) {
  const { client, sponsor, env } = chain();
  const s = await client.fetchSponsor(sponsor);
  const prev = await getSponsorProfile();
  const vpq = b?.visitsPerMemberPerQuarter === null ? null : num(b?.visitsPerMemberPerQuarter) ?? prev?.visitsPerMemberPerQuarter ?? null;
  if (vpq !== null && vpq !== undefined && !(Number.isInteger(vpq) && vpq >= 1 && vpq <= 50)) throw bad("visitsPerMemberPerQuarter must be 1–50 or null");
  const profile: SponsorProfile = {
    programName: String(b?.programName ?? prev?.programName ?? "Care programme").slice(0, 80), intermediaryName: b?.intermediaryName ?? prev?.intermediaryName,
    contactEmail: b?.contactEmail ?? prev?.contactEmail, adminWallet: b?.adminWallet ?? prev?.adminWallet, visitsPerMemberPerQuarter: vpq ?? null,
    categoryBudgetsUsd: b?.categoryBudgetsUsd ? Object.fromEntries(Object.entries(b.categoryBudgetsUsd).filter(([k]) => CATEGORY_IDS.includes(k as any)).map(([k, v]) => [k, Math.max(0, Number(v) || 0)])) : prev?.categoryBudgetsUsd,
    createdAt: prev?.createdAt ?? now(), updatedAt: now(),
  };
  await getStore().putDoc("sponsor_profile", sponsor.toBase58(), profile);
  if (profile.contactEmail || profile.adminWallet) await setRole({ email: profile.contactEmail, wallet: profile.adminWallet, role: "sponsor", org: sponsor.toBase58() });
  const actions: Record<string, unknown> = {};
  // Care limits go on chain first (this also migrates a v1 policy account before set_agent_policy reads it).
  if (b?.visitsPerMemberPerQuarter !== undefined || b?.categoryBudgetsUsd) actions.careLimits = await ops.setCareLimits({ visitsPerMemberPerQuarter: profile.visitsPerMemberPerQuarter, categoryBudgetsUsd: profile.categoryBudgetsUsd ?? (await categoryBudgets()) });
  if (b?.agentPolicy) actions.agentPolicy = await ops.setAgentPolicy(b.agentPolicy);
  if (Number(b?.fundUsd) > 0) actions.funded = await ops.deposit(toUnits(Number(b.fundUsd)));
  return {
    sponsor: sponsor.toBase58(), onchain: s ? "exists" : "missing (run npm run seed)", profile, actions,
    intermediary: env.intermediary.publicKey.toBase58(),
    note: "Demo: one sponsor per deployment, created on-chain by the seed script with the server-held demo key. visitsPerMemberPerQuarter and categoryBudgetsUsd are written to the on-chain AgentPolicy (set_care_limits) and enforced by the program on every reservation and payment; the agent pre-checks them to give friendly reasons.",
  };
}
/** Paid visits for one enrolment in the current calendar quarter (UTC), from on-chain receipts. */
/** Paid visits for one enrolment in the current calendar quarter (UTC): the on-chain QuarterVisits counter. */
export async function visitsThisQuarter(enrollment: string) {
  return chain().client.fetchQuarterVisits(new PublicKey(enrollment));
}
/** The sponsor's quarterly limit: on-chain AgentPolicy first, then the profile (pre-upgrade sponsors). */
export async function quarterLimit(): Promise<{ limit: number | null; source: "on-chain" | "off-chain" }> {
  const { client, sponsor } = chain();
  const ap: any = await client.fetchAgentPolicy(sponsor).catch(() => null);
  if (ap?.maxVisitsPerQuarter) return { limit: ap.maxVisitsPerQuarter, source: "on-chain" };
  const p = await getSponsorProfile();
  return { limit: p?.visitsPerMemberPerQuarter ?? null, source: "off-chain" };
}
export async function quarterBlocker(enrollment: string): Promise<string | null> {
  const { limit, source } = await quarterLimit();
  if (!limit) return null;
  const n = await visitsThisQuarter(enrollment);
  return n >= limit ? `quarterly visit limit reached (${n}/${limit} this quarter, sponsor rule, ${source})` : null;
}

// ───────── her receipts and active shares ─────────
export async function herReceipts(enrollment: string) {
  const ev = await chain().client.listPaymentReceipts({ enrollment, limit: 100 });
  return { receipts: ev.map((e) => ({ signature: e.signature, explorer: explorer(e.signature), ts: e.blockTime, clinic: e.clinic, service: e.service, amountUsd: fromUnits(e.amount), feeUsd: fromUnits(e.fee), userApproved: e.userApproved, leaf: e.leaf, leafIndex: e.leafIndex, receiptsRoot: e.receiptsRoot })),
    note: "Read from on-chain events for this enrolment address (public chain data; no health data)." };
}
export async function herShares(enrollment: string) {
  const all = await getStore().listShares({ enrollment });
  const t = now();
  return { shares: all.map((s) => ({ id: s.id, clinic: s.clinic, directoryId: s.directoryId, fields: s.scope.fields, expiresAt: s.scope.expiresAt, released: s.released, revoked: s.revoked, active: !s.revoked && s.scope.expiresAt > t, txSig: s.txSig, createdAt: s.createdAt })) };
}

// ───────── role lookup at sign-in ─────────
export interface RoleRecord { key: string; role: "member" | "sponsor" | "clinic" | "partner"; org?: string }
const roleKey = (k: { email?: string; wallet?: string }) => (k.email ? `email:${k.email.trim().toLowerCase()}` : k.wallet ? `wallet:${k.wallet}` : "");
export async function setRole(r: { email?: string; wallet?: string; role: RoleRecord["role"]; org?: string }) {
  for (const k of [roleKey({ email: r.email }), roleKey({ wallet: r.wallet })].filter(Boolean)) await getStore().putDoc<RoleRecord>("role", k, { key: k, role: r.role, org: r.org });
}
export async function me(q: { email?: string; wallet?: string }) {
  const { env, sponsor } = chain();
  const roles: RoleRecord[] = [];
  const envMap: Record<string, string> = JSON.parse(process.env.FALLON_ROLE_MAP ?? "{}"); // {"email or wallet": "sponsor|clinic|partner"}
  for (const k of [q.email?.trim().toLowerCase(), q.wallet].filter(Boolean) as string[]) if (envMap[k]) roles.push({ key: k, role: envMap[k] as any });
  for (const k of [roleKey({ email: q.email }), roleKey({ wallet: q.wallet })].filter(Boolean)) { const r = await getStore().getDoc<RoleRecord>("role", k); if (r) roles.push(r); }
  if (q.wallet === env.sponsorAuthority.publicKey.toBase58()) roles.push({ key: `wallet:${q.wallet}`, role: "sponsor", org: sponsor.toBase58() });
  if (q.wallet === env.intermediary.publicKey.toBase58()) roles.push({ key: `wallet:${q.wallet}`, role: "partner", org: sponsor.toBase58() });
  const uniq = [...new Map(roles.map((r) => [r.role, r])).values()];
  return { roles: uniq.length ? uniq : [{ key: roleKey(q) || "anonymous", role: "member" as const }], primary: (uniq[0]?.role ?? "member"),
    note: "Role lookup for UI routing only. Members are anonymous: her Care Key, not her login, is what the program knows. Demo: no auth on console endpoints." };
}
