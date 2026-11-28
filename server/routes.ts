/**
 * Fallon HTTP API (framework-agnostic). Mounted by api/[...path].ts on Vercel and by
 * scripts/dev-server.ts locally. See README "API" for the contract.
 */
import * as C from "./console";
import * as Care from "./care";
import { maternalFlags } from "../sdk";
import { guard, guardStatus, RULES } from "./guard";
import { sweepExpiredReservations } from "./agent/sweeper";
import { publicReceipt, serviceAggregates } from "./indexer";
import { PublicKey } from "@solana/web3.js";
import nacl from "tweetnacl";
import { fromUnits, toUnits, shareScopeHash, decryptAsClinic, receiptLeaf, proofOf, verifyProof, type SignedQuote, type SignedApproval, type ShareScope } from "../sdk";
import { chain, explorer, poolCtx } from "./env";
import { directoryWithChain, clinicBoxKey, quoteProvider } from "./clinics";
import { firecrawlExtract } from "./clinics/firecrawl";
import { runNavigator, payWithApproval, readPolicy, releaseReservation } from "./agent/navigator";
import { GroqExplainer, DISCLAIMER } from "./agent/llm";
import { getStore, storeStatus, type ShareRecord } from "./store";
import { syncSponsor, receiptsCsv, digest } from "./indexer";
import { treasury } from "./agent/treasury";
import { runAudit } from "./agent/audit";
import { opsStatus, payForTool } from "./agent/opsbudget";
import * as ops from "./ops";
import * as pollar from "./pollar";
import * as pools from "./pools";

export interface Req { method: string; path: string; query: Record<string, string>; body: any; headers?: Record<string, string | undefined> }
export interface Res { status: number; json: unknown }
type Handler = (r: Req, params: Record<string, string>) => Promise<unknown>;

const routes: [string, string, Handler][] = [];
const on = (method: string, pattern: string, h: Handler) => routes.push([method, pattern, h]);
const bad = (msg: string, status = 400) => Object.assign(new Error(msg), { status });
const K_MIN = 5; // aggregates below this count are hidden on the sponsor dashboard

// ───────── config & health ─────────
on("GET", "/api/config", async () => {
  const { env, client, sponsor } = chain();
  const [cfg, st] = await Promise.all([client.fetchConfig(), storeStatus()]);
  return {
    cluster: env.cluster, rpc: /api\.devnet\.solana\.com|localhost|127\.0\.0\.1/.test(env.rpc) ? env.rpc : `${new URL(env.rpc).host} (dedicated RPC; key hidden)`, programId: client.programId.toBase58(), mint: client.mint.toBase58(),
    agent: env.agent.publicKey.toBase58(), feeTreasury: cfg?.feeTreasury ?? null, sponsor: sponsor.toBase58(), sponsorAuthority: env.sponsorAuthority.publicKey.toBase58(),
    intermediary: env.intermediary.publicKey.toBase58(), store: st.backend === "supabase" ? "supabase" : getStore().name, custody: "program-owned vault; no withdrawal (funds committed to care)", llm: env.groqKey ? "groq" : "template", firecrawl: !!env.firecrawlKey,
    pollarPublishableKey: pollar.publishableKey(), demo: { inviteExample: ops.inviteCode(1) },
  };
});
on("GET", "/api/health", async () => {
  const { conn, env } = chain();
  return { ok: true, slot: await conn.getSlot(), agentSol: (await conn.getBalance(env.agent.publicKey)) / 1e9 };
});

// ───────── beneficiary: enrolment & policy (Care Key, relayed) ─────────
on("POST", "/api/enroll/redeem", async (r) => ops.redeemInvite(String(r.body?.code ?? ""), String(r.body?.careKey ?? "")));
on("POST", "/api/relay/build", async (r) => {
  const b = r.body ?? {};
  if (b.kind === "set_policy") {
    const p = b.policy ?? {};
    return { transaction: await ops.buildRelayTx({ kind: "set_policy", careKey: b.careKey, policy: { policyNonce: BigInt(p.policyNonce), perVisitCap: BigInt(p.perVisitCap), periodCap: BigInt(p.periodCap), autoPayThreshold: BigInt(p.autoPayThreshold), maxVisitsPerPeriod: Number(p.maxVisitsPerPeriod), consentBits: Number(p.consentBits) } }) };
  }
  if (b.kind === "revoke") return { transaction: await ops.buildRelayTx({ kind: "revoke", careKey: b.careKey }) };
  throw bad("kind must be set_policy or revoke");
});
on("POST", "/api/relay/submit", async (r) => ops.submitRelayTx(String(r.body?.transaction ?? "")));
on("GET", "/api/enrollment/:address", async (_r, p) => {
  const { client } = chain();
  const e = await client.fetchEnrollment(new PublicKey(p.address));
  if (!e) throw bad("not found", 404);
  return e;
});

// ───────── insights (AI phrasing only; derived numbers only; consent required) ─────────
on("POST", "/api/insights", async (r) => {
  const s = r.body?.summary;
  if (!s) throw bad("summary required");
  const whatTheAiSees = {
    cycleLengths: (s.cycleLengths ?? []).slice(-6), periodLengths: (s.periodLengths ?? []).slice(-6), avgCycle: s.avgCycle ?? null,
    daysSinceLastPeriod: s.daysSinceLastPeriod ?? null, flags: (s.flags ?? []).map((f: any) => ({ code: f.code, label: f.label })), selectedSymptoms: (s.selectedSymptoms ?? []).slice(0, 12),
  };
  const { env } = chain();
  if (!r.body?.consent || !env.groqKey) {
    return { text: null, by: "none", whatTheAiSees: null, note: r.body?.consent ? "no LLM configured" : "AI phrasing is off until you consent; rule-based flags still work on your device", disclaimer: DISCLAIMER };
  }
  const text = await new GroqExplainer(env.groqKey).write(
    "You write short, kind, educational notes for a menstrual-health tracker. Use ONLY the numbers given. Explain patterns in plain language, note uncertainty, suggest what to track next and questions to ask a clinician. Never diagnose, never name a likely condition, never give treatment or contraception advice. If flags exist, say a check-up may be worth it. 120 words max. End with 'Not a diagnosis.'",
    JSON.stringify(whatTheAiSees),
  );
  return { text, by: "groq:openai/gpt-oss-20b", whatTheAiSees, disclaimer: DISCLAIMER };
});

// ───────── Care Navigator ─────────
on("POST", "/api/agent/run", async (r) => {
  if (!r.body?.enrollment || !r.body?.flag) throw bad("enrollment and flag required");
  return runNavigator(r.body);
});
on("POST", "/api/agent/approve", async (r) => {
  const b = r.body ?? {};
  const quote = b.quote as SignedQuote, approval = b.approval as SignedApproval;
  if (!quote || !approval || !b.receiptCommitment) throw bad("quote, approval and receiptCommitment required");
  // N3: if she attached an encrypted share, its scope must hash to what she signed.
  let share: ShareRecord | null = null;
  if (b.share) {
    const scope = b.share.scope as ShareScope;
    if (shareScopeHash(scope) !== approval.shareScopeHash) throw bad("share scope does not match the signed approval");
    if (scope.clinic !== quote.clinic) throw bad("share scope names a different clinic");
    const dir = (await directoryWithChain()).find((d) => d.clinic === quote.clinic);
    share = {
      id: Buffer.from(nacl.randomBytes(8)).toString("hex"), runId: b.runId, enrollment: quote.enrollment, clinic: quote.clinic, directoryId: dir?.entry.id ?? "",
      shareScopeHash: approval.shareScopeHash, scope, ciphertext: b.share.ciphertext, nonce: b.share.nonce, wrappedKey: b.share.wrappedKey, ephemeralPub: b.share.ephemeralPub,
      released: false, revoked: false, createdAt: Date.now(),
    };
  }
  const paid = await payWithApproval({ quote, approval, receiptCommitment: b.receiptCommitment, shortlistHashes: b.shortlistHashes, runId: b.runId });
  if (share) { share.txSig = paid.signature; await getStore().putShare(share); }
  return { ...paid, shareId: share?.id ?? null };
});
on("POST", "/api/agent/decline", async (r) => {
  if (!r.body?.enrollment || r.body?.nonce == null) throw bad("enrollment and nonce required");
  return releaseReservation(String(r.body.enrollment), String(r.body.nonce));
});
on("GET", "/api/agent/run/:id", async (_r, p) => (await getStore().getRun(p.id)) ?? Promise.reject(bad("not found (runs persist only with Supabase configured)", 404)));

// ───────── clinics ─────────
on("GET", "/api/clinics", async () => {
  const d = await directoryWithChain();
  return d.map((x) => ({ directoryId: x.entry.id, ...x.entry, address: x.clinic, quoteKey: x.quoteKey.toBase58(), boxPub: x.boxPub, registered: !!x.onchain, active: !!x.onchain?.active, onchain: x.onchain }));
});
on("POST", "/api/clinic/:id/quote", async (r, p) => {
  const d = (await directoryWithChain()).find((x) => x.entry.id === p.id);
  if (!d?.onchain) throw bad("clinic not registered", 404);
  const { enrollment, sponsor } = await readPolicy(String(r.body?.enrollment ?? ""));
  const serviceName = String(r.body?.service ?? "consultation");
  const { client } = chain();
  const q = await quoteProvider().requestQuote({ directoryId: p.id, clinic: d.clinic, payeeAta: d.onchain.payeeAta, sponsor: sponsor.address, enrollment: enrollment.address, nonce: enrollment.nextNonce, service: ["consultation", "diagnostics", "follow_up", "supplies"].indexOf(serviceName), serviceName, mint: client.mint.toBase58(), programId: client.programId.toBase58() });
  if (!q) throw bad("clinic does not offer this service", 404);
  return q;
});
on("GET", "/api/clinic/:id", async (_r, p) => {
  const d = (await directoryWithChain()).find((x) => x.entry.id === p.id);
  if (!d) throw bad("unknown clinic", 404);
  const { client, conn } = chain();
  const receipts = d.onchain ? await client.listPaymentReceipts({ clinic: d.clinic }) : [];
  let balance = "0";
  if (d.onchain) try { balance = (await conn.getTokenAccountBalance(new PublicKey(d.onchain.payeeAta))).value.amount; } catch { /* none */ }
  const shares = await getStore().listShares({ clinic: d.clinic });
  return {
    directory: d.entry, address: d.clinic, onchain: d.onchain, payoutBalance: balance,
    bookings: receipts.map((x) => ({ signature: x.signature, explorer: explorer(x.signature), amount: x.amount, fee: x.fee, service: x.service, slotStart: x.slotStart, userApproved: x.userApproved, shareScopeHash: x.shareScopeHash })),
    shares: shares.map((s) => ({ id: s.id, txSig: s.txSig, scope: s.scope, released: s.released, revoked: s.revoked })),
  };
});
/** N3 key release: only after the payment with this exact share scope is confirmed on chain. */
on("POST", "/api/share/release", async (r) => {
  const s = await getStore().getShare(String(r.body?.shareId ?? ""));
  if (!s) throw bad("share not found", 404);
  if (s.revoked) throw bad("she revoked this share", 403);
  if (s.scope.expiresAt < Date.now() / 1000) throw bad("share expired", 403);
  if (!s.txSig) throw bad("no payment yet", 403);
  const { client, env } = chain();
  const ev = (await client.listPaymentReceipts({ clinic: s.clinic, limit: 100 })).find((e) => e.signature === s.txSig);
  if (!ev) throw bad("payment not confirmed on chain yet", 409);
  if (ev.shareScopeHash !== s.shareScopeHash) throw bad("on-chain share scope does not match", 403);
  s.released = true;
  await getStore().putShare(s);
  // Clinic side (simulated): unwrap with the clinic's box key and read only the scoped fields.
  const kp = env.clinicKeys[s.directoryId];
  const summary = kp ? (decryptAsClinic(s, clinicBoxKey(kp).secretKey) as Record<string, unknown>) : null;
  const scoped = summary ? Object.fromEntries(Object.entries(summary).filter(([k]) => s.scope.fields.includes(k))) : null;
  return { released: true, payment: explorer(s.txSig), scope: s.scope, summary: scoped, note: "Decrypted by the (simulated) clinic. The server only ever held ciphertext and a key sealed to the clinic." };
});
on("POST", "/api/share/revoke", async (r) => {
  const s = await getStore().getShare(String(r.body?.shareId ?? ""));
  if (!s) throw bad("share not found", 404);
  s.revoked = true;
  await getStore().putShare(s);
  return { revoked: true, note: "Stops further key release. A clinic that already decrypted cannot un-read it." };
});
on("POST", "/api/ingest/firecrawl", async (r) => {
  const { env } = chain();
  if (!env.firecrawlKey) throw bad("FIRECRAWL_API_KEY not configured", 501);
  const opsPayment = await payForTool("firecrawl_scrape", 1, String(r.body?.url ?? "").replace(/^https?:\/\//, "")).catch((e) => ({ error: String(e?.message ?? e) }));
  const out = await firecrawlExtract(String(r.body?.url ?? ""), env.firecrawlKey, r.body?.fxToUsd ?? {});
  return { ...out, opsPayment };
});

// ───────── sponsor dashboard (k-gated aggregates; no identities) ─────────
on("GET", "/api/sponsor", async () => {
  const { client, sponsor } = chain();
  const s = await client.fetchSponsor(sponsor);
  if (!s) throw bad("sponsor not initialised", 404);
  await syncSponsor().catch(() => undefined);
  const receipts = await getStore().listReceipts(sponsor.toBase58());
  const clinics = await client.listClinics(sponsor);
  const gate = (n: number) => (n >= K_MIN ? n : `<${K_MIN}`);
  return {
    ...s,
    byService: s.byService.map((x) => ({ service: x.service, count: gate(x.count), amountUsd: x.count >= K_MIN ? fromUnits(x.amount) : null })),
    kThreshold: K_MIN,
    totals: { paidUsd: fromUnits(s.totalPaid), feesUsd: fromUnits(s.totalFees), payments: s.payments, budgetAvailableUsd: fromUnits(s.budget.available) },
    custody: s.fundingMode === "vault" ? {
      mode: "vault", vaultUsd: fromUnits(s.budget.available), reservedUsd: fromUnits(s.reserved), availableUsd: fromUnits(s.available),
      note: "Program-owned vault. Funds are committed to care and cannot be withdrawn; reserved amounts are held per visit and return to available on expiry or decline.",
    } : { mode: "unsupported" },
    agentPolicy: await client.fetchAgentPolicy(sponsor),
    clinics: clinics.map((c) => ({ address: c.address, name: c.name, active: c.active, services: c.serviceNames, verifiedUntil: c.verifiedUntil })),
    receipts: receipts.map((x) => ({ explorer: x.explorer, clinic: x.clinic, clinicName: x.clinicName, amountUsd: fromUnits(x.amount), feeUsd: fromUnits(x.fee), leaf: x.leaf, leafIndex: x.leafIndex, decisionDigest: x.decisionDigest, userApproved: x.userApproved, ts: x.ts })),
  };
});
on("POST", "/api/sponsor/clinic", async (r) => ops.setClinicActive(String(r.body?.clinic), !!r.body?.active));
on("POST", "/api/sponsor/pause", async (r) => ops.setPaused(!!r.body?.paused));
// ───────── Pollar sponsor path (devnet): Pollar wallet -> intake -> care_pool.fund ─────────
on("GET", "/api/pollar", async () => pollar.pollarInfo());
on("GET", "/api/pollar/wallet/:addr", async (_r, p) => pollar.walletStatus(p.addr));
on("POST", "/api/pollar/faucet", async (r) => pollar.faucet(r.body?.wallet));
on("POST", "/api/pollar/settle", async (r) => pollar.settle(r.body?.signature));
// Sponsor-owned pools: the wallet signs, the server builds and relays (see server/pools.ts).
on("GET", "/api/pools", async () => pools.listPools());
on("GET", "/api/pools/of/:owner", async (_r, p) => pools.poolOf(p.owner));
on("GET", "/api/wallet/:addr", async (_r, p) => pools.walletBalances(p.addr));
on("POST", "/api/wallet/faucet", async (r) => pools.walletFaucet(r.body ?? {}));
on("POST", "/api/pools/build-create", async (r) => pools.buildCreatePool(r.body ?? {}));
on("POST", "/api/pools/submit-create", async (r) => pools.submitCreatePool(r.body ?? {}));
on("POST", "/api/pools/build-fund", async (r) => pools.buildFund(r.body ?? {}));
on("POST", "/api/pools/build-pause", async (r) => pools.buildPause(r.body ?? {}));
on("POST", "/api/pools/submit", async (r) => pools.submitSigned(r.body?.transactions));
on("POST", "/api/pools/invites", async (r) => pools.ownerInvites(r.body ?? {}, false));
on("POST", "/api/pools/invites/new", async (r) => pools.ownerInvites(r.body ?? {}, true));
on("POST", "/api/demo/topup", async (r) => {
  const usd = Number(r.body?.amountUsd ?? 25);
  if (!(usd >= 1 && usd <= 100)) throw bad("amountUsd must be 1–100 for the public demo top-up");
  return { ...(await ops.deposit(toUnits(usd))), demo: true, note: "Demo top-up with devnet test-USDC. Funds are committed to care: nothing can be withdrawn." };
});
on("POST", "/api/sponsor/deposit", async (r) => ops.deposit(toUnits(Number(r.body?.amountUsd ?? 0))));
on("POST", "/api/demo/heal", async () => ops.demoHeal());
on("POST", "/api/demo/carekey", async () => ops.newDemoCareKey()); // convenience for scripts; browsers generate their own

// ───────── receipts, notifications, treasury, audit, ops budget ─────────
on("GET", "/api/sponsor/receipts", async (r) => {
  await syncSponsor().catch(() => undefined);
  const rows = await getStore().listReceipts(chain().sponsor.toBase58());
  if (r.query.format === "csv") return { __raw: receiptsCsv(rows), contentType: "text/csv", filename: "fallon-receipts.csv" };
  return { count: rows.length, totals: { amountUsd: rows.reduce((a, x) => a + Number(fromUnits(x.amount)), 0), feeUsd: rows.reduce((a, x) => a + Number(fromUnits(x.fee)), 0) }, receipts: rows.map(publicReceipt), categories: serviceAggregates(rows), note: "Money facts only: no health data, no Care Key or enrolment identity. Care categories appear only in aggregates of 5 or more." };
});
on("GET", "/api/sponsor/notifications", async (r) => {
  await syncSponsor({ force: true }).catch(() => undefined);
  await treasury({ notify: true }).catch(() => undefined); // low-balance / runway alerts
  return { notifications: await getStore().listNotifications(chain().sponsor.toBase58(), Number(r.query.limit ?? 100)), realtime: getStore().name === "supabase" ? "subscribe to sponsor_notifications via Supabase Realtime" : "polling (Supabase not configured)" };
});
on("GET", "/api/sponsor/digest", async () => digest());
on("GET", "/api/sponsor/treasury", async () => treasury({ notify: true }));
on("POST", "/api/sponsor/treasury/submit", async (r) => ops.submitSponsorSigned(String(r.body?.transaction ?? "")));
on("POST", "/api/demo/treasury/sign-topup", async () => {
  const t = await treasury({ notify: false });
  if (!t.topUpDraft) return { skipped: true, reason: "no top-up recommended" };
  const { env, client } = chain();
  await ops.sendIxs([await client.mintTestUsdc(env.agent.publicKey, env.sponsorAuthority.publicKey, toUnits(t.topUpDraft.amountUsd))], []); // devnet: give the demo sponsor test-USDC
  return { ...(await ops.signTopUpDraftAsDemoSponsor(t.topUpDraft.transaction)), amountUsd: t.topUpDraft.amountUsd, note: "DEMO: server holds the demo sponsor key. Real sponsors sign the draft in their own wallet." };
});
on("POST", "/api/sponsor/agent-policy", async (r) => ops.setAgentPolicy(r.body ?? {}));
on("POST", "/api/sponsor/care-limits", async (r) => ops.setCareLimits(r.body ?? {}));
on("GET", "/api/agent/ops", async () => opsStatus());
on("POST", "/api/audit/run", async () => runAudit());
/** Helius (or any) webhook: authenticated by a shared secret header; triggers indexing + audit. */
on("POST", "/api/webhooks/helius", async (r) => {
  const secret = process.env.FALLON_WEBHOOK_SECRET;
  if (!secret || r.headers?.authorization !== secret) throw bad("unauthorized", 401);
  const sync = await syncSponsor({ force: true });
  const audit = await runAudit();
  return { sync, audit: { findings: audit.findings.length, actions: audit.actions } };
});
/** Vercel cron (vercel.json): index events, treasury alerts, audit. */
// ───────── console: partner, clinic onboarding, sponsor setup, impact, her views, role lookup ─────────
on("GET", "/api/guard", async () => guardStatus());
on("GET", "/api/store", async () => storeStatus());
on("GET", "/api/me", async (r) => C.me({ email: r.query.email, wallet: r.query.wallet }));
on("POST", "/api/partner/invites", async (r) => C.createInvites({ count: r.body?.count, prefix: r.body?.prefix, label: r.body?.label })); // demo pool only; own-pool codes come from /api/pools (owner-signed)
on("GET", "/api/partner/invites", async () => C.listInvites());
on("POST", "/api/partner/invites/:code/revoke", async (_r, p) => C.revokeInvite(p.code));
on("GET", "/api/partner/cohort", async () => C.cohortStats());
on("POST", "/api/clinic/register", async (r) => C.registerClinicApplication(r.body));
on("GET", "/api/clinic-applications", async () => ({ applications: await C.listClinicApplications() }));
on("POST", "/api/clinic/:id/rules", async (r, p) => C.setClinicRules(p.id, r.body));
on("GET", "/api/clinic/:id/rules", async (_r, p) => ({ rules: await C.getClinicRules(p.id) }));
on("POST", "/api/sponsor/setup", async (r) => C.sponsorSetup(r.body, ops));
on("GET", "/api/sponsor/profile", async () => ({ profile: await C.getSponsorProfile() }));
on("POST", "/api/sponsor/clinic/approve", async (r) => C.approveClinic(r.body));
on("GET", "/api/sponsor/impact", async (r) => Care.impact({ from: r.query.from, to: r.query.to }));
on("GET", "/api/sponsor/impact/quarterly", async (r) => Care.quarterly({ year: r.query.year, quarter: r.query.quarter, format: r.query.format }));
on("GET", "/api/sponsor/categories", async () => ({ categories: await Care.categoryStatus(), note: "Sponsor-funded care categories. The agent only pays from a category with budget left. Budgets are an off-chain ledger over the single on-chain pool." }));
on("GET", "/api/receipts/:signature/verify", async (_r, p) => Care.verifyReceiptBySignature(p.signature));
on("POST", "/api/ratings", async (r) => Care.submitRating(r.body));
on("GET", "/api/clinics/reputation", async () => ({ reputation: await Care.publicReputation(), tags: Care.RATING_TAGS, kThreshold: 5 }));
on("POST", "/api/maternal/check", async (r) => maternalFlags(r.body ?? { stage: "postpartum", symptoms: [] }));
on("GET", "/api/enrollment/:address/receipts", async (_r, p) => C.herReceipts(new PublicKey(p.address).toBase58()));
on("GET", "/api/enrollment/:address/shares", async (_r, p) => C.herShares(new PublicKey(p.address).toBase58()));

on("POST", "/api/reservations/sweep", async () => sweepExpiredReservations());

on("GET", "/api/cron/tick", async (r) => {
  const secret = process.env.CRON_SECRET;
  if (secret && r.headers?.authorization !== `Bearer ${secret}`) throw bad("unauthorized", 401);
  const sweep = await sweepExpiredReservations().catch((e) => ({ error: String(e?.message ?? e) }));
  return { sweep, sync: await syncSponsor({ force: true }), treasury: await treasury({ notify: true }).then((t) => ({ runwayDays: t.runwayDays, alerts: t.alerts.length })), audit: await runAudit().then((a) => ({ findings: a.findings.length, actions: a.actions })) };
});

// ───────── verify a receipt (N4) ─────────
on("POST", "/api/verify", async (r) => {
  const b = r.body ?? {};
  const { client, sponsor } = chain();
  const leaf = b.leaf ?? receiptLeaf({ commitment: Buffer.from(b.commitment, "hex"), clinic: b.clinic, amount: b.amount, service: Number(b.service), slotStart: Number(b.slotStart), shareScopeHash: b.shareScopeHash }).toString("hex");
  const events = (await client.listPaymentReceipts({ sponsor: sponsor.toBase58(), limit: 1000 })).sort((a, b2) => a.leafIndex - b2.leafIndex);
  const s = (await client.fetchSponsor(sponsor))!;
  const leaves = events.map((e) => Buffer.from(e.leaf, "hex"));
  const index = events.findIndex((e) => e.leaf === leaf);
  if (index < 0) return { found: false, leaf, onchainRoot: s.receiptsRoot, indexedLeaves: leaves.length, leafCount: s.leafCount };
  const proof = proofOf(leaves, index);
  return { found: true, leaf, index, proof, onchainRoot: s.receiptsRoot, valid: verifyProof(leaf, index, proof, s.receiptsRoot), complete: leaves.length === s.leafCount };
});

// ───────── router ─────────
function match(pattern: string, path: string): Record<string, string> | null {
  const a = pattern.split("/"), b = path.replace(/\/+$/, "").split("/");
  if (a.length !== b.length) return null;
  const p: Record<string, string> = {};
  for (let i = 0; i < a.length; i++) {
    if (a[i].startsWith(":")) p[a[i].slice(1)] = decodeURIComponent(b[i]);
    else if (a[i] !== b[i]) return null;
  }
  return p;
}
/** Never leak the RPC URL (it can carry an API key) in error messages. */
function redact(m: string) {
  const rpc = process.env.SOLANA_RPC;
  let out = rpc ? m.split(rpc).join("<rpc>") : m;
  return out.replace(/([?&](api[-_]?key|token)=)[^&\s"']+/gi, "$1<hidden>");
}
/** Which care pool a request is about: header x-fallon-pool or ?pool= (a sponsor PDA). Absent = the demo pool. */
function poolFrom(req: Req): PublicKey | null {
  const raw = String(req.headers?.["x-fallon-pool"] ?? req.query?.pool ?? "").trim();
  if (!raw) return null;
  try { return new PublicKey(raw); } catch { throw bad("invalid pool address"); }
}
export async function handle(req: Req): Promise<Res> {
  for (const [m, pat, h] of routes) {
    if (m !== req.method) continue;
    const params = match(pat, req.path);
    if (!params) continue;
    try {
      await guard(m, pat, req.headers);
      const pool = poolFrom(req);
      if (pool && (RULES[`${m} ${pat}`]?.admin || pat === "/api/demo/topup") && !pool.equals(chain().demoSponsor)) throw bad("this action is only for the shared demo pool; your own pool is managed from your wallet", 403);
      const json = pool ? await poolCtx.run({ sponsor: pool }, () => h(req, params)) : await h(req, params);
      return { status: 200, json };
    } catch (e: any) {
      return { status: e?.status ?? 500, json: { error: redact(String(e?.message ?? e)), ...(e?.extra ?? {}), logs: e?.logs } };
    }
  }
  return { status: 404, json: { error: "not found" } };
}
export const routeList = () => routes.map(([m, p]) => `${m} ${p}`);
