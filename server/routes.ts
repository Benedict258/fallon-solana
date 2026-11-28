/**
 * Fallon HTTP API (framework-agnostic). Mounted by api/[...path].ts on Vercel and by
 * scripts/dev-server.ts locally. See README "API" for the contract.
 */
import { PublicKey } from "@solana/web3.js";
import nacl from "tweetnacl";
import { fromUnits, toUnits, shareScopeHash, decryptAsClinic, receiptLeaf, proofOf, verifyProof, type SignedQuote, type SignedApproval, type ShareScope } from "../sdk";
import { chain, explorer } from "./env";
import { directoryWithChain, clinicBoxKey, quoteProvider } from "./clinics";
import { firecrawlExtract } from "./clinics/firecrawl";
import { runNavigator, payWithApproval, readPolicy, releaseReservation } from "./agent/navigator";
import { GroqExplainer, DISCLAIMER } from "./agent/llm";
import { getStore, type ShareRecord } from "./store";
import * as ops from "./ops";

export interface Req { method: string; path: string; query: Record<string, string>; body: any }
export interface Res { status: number; json: unknown }
type Handler = (r: Req, params: Record<string, string>) => Promise<unknown>;

const routes: [string, string, Handler][] = [];
const on = (method: string, pattern: string, h: Handler) => routes.push([method, pattern, h]);
const bad = (msg: string, status = 400) => Object.assign(new Error(msg), { status });
const K_MIN = 5; // aggregates below this count are hidden on the sponsor dashboard

// ───────── config & health ─────────
on("GET", "/api/config", async () => {
  const { env, client, sponsor } = chain();
  const cfg = await client.fetchConfig();
  return {
    cluster: env.cluster, rpc: env.rpc, programId: client.programId.toBase58(), mint: client.mint.toBase58(),
    agent: env.agent.publicKey.toBase58(), feeTreasury: cfg?.feeTreasury ?? null, sponsor: sponsor.toBase58(), sponsorAuthority: env.sponsorAuthority.publicKey.toBase58(),
    intermediary: env.intermediary.publicKey.toBase58(), store: getStore().name, allowanceModule: env.allowanceEnabled, llm: env.groqKey ? "groq" : "template", firecrawl: !!env.firecrawlKey,
    pollarPublishableKey: env.pollarPublishableKey ?? null, demo: { inviteExample: ops.inviteCode(1) },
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
  return firecrawlExtract(String(r.body?.url ?? ""), env.firecrawlKey, r.body?.fxToUsd ?? {});
});

// ───────── sponsor dashboard (k-gated aggregates; no identities) ─────────
on("GET", "/api/sponsor", async () => {
  const { client, sponsor } = chain();
  const s = await client.fetchSponsor(sponsor);
  if (!s) throw bad("sponsor not initialised", 404);
  const receipts = await client.listPaymentReceipts({ sponsor: s.address });
  const clinics = await client.listClinics(sponsor);
  const gate = (n: number) => (n >= K_MIN ? n : `<${K_MIN}`);
  return {
    ...s,
    byService: s.byService.map((x) => ({ service: x.service, count: gate(x.count), amountUsd: x.count >= K_MIN ? fromUnits(x.amount) : null })),
    kThreshold: K_MIN,
    totals: { paidUsd: fromUnits(s.totalPaid), feesUsd: fromUnits(s.totalFees), payments: s.payments, budgetAvailableUsd: fromUnits(s.budget.available) },
    custody: s.fundingMode === "vault" ? {
      mode: "vault", vaultUsd: fromUnits(s.budget.available), reservedUsd: fromUnits(s.reserved), withdrawableUsd: fromUnits(s.unreserved),
      note: "Program-owned vault. Unreserved funds are withdrawable any time; amounts reserved for visits being approved or paid are not.",
    } : { mode: "delegation (optional allowance module, roadmap)" },
    clinics: clinics.map((c) => ({ address: c.address, name: c.name, active: c.active, services: c.serviceNames, verifiedUntil: c.verifiedUntil })),
    receipts: receipts.map((x) => ({ explorer: explorer(x.signature), clinic: x.clinic, amountUsd: fromUnits(x.amount), feeUsd: fromUnits(x.fee), service: x.service, leaf: x.leaf, leafIndex: x.leafIndex, decisionDigest: x.decisionDigest, userApproved: x.userApproved, blockTime: x.blockTime })),
  };
});
on("POST", "/api/sponsor/clinic", async (r) => ops.setClinicActive(String(r.body?.clinic), !!r.body?.active));
on("POST", "/api/sponsor/pause", async (r) => ops.setPaused(!!r.body?.paused));
on("POST", "/api/sponsor/delegation", async (r) => (r.body?.action === "revoke" ? ops.revokeDelegation() : ops.grantDelegation()));
on("POST", "/api/sponsor/withdraw", async (r) => ops.withdrawUnreserved(toUnits(Number(r.body?.amountUsd ?? 0))));
on("POST", "/api/sponsor/deposit", async (r) => ops.deposit(toUnits(Number(r.body?.amountUsd ?? 0))));
on("POST", "/api/demo/heal", async () => ops.demoHeal());
on("POST", "/api/demo/carekey", async () => ops.newDemoCareKey()); // convenience for scripts; browsers generate their own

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
export async function handle(req: Req): Promise<Res> {
  for (const [m, pat, h] of routes) {
    if (m !== req.method) continue;
    const params = match(pat, req.path);
    if (!params) continue;
    try {
      return { status: 200, json: await h(req, params) };
    } catch (e: any) {
      return { status: e?.status ?? 500, json: { error: String(e?.message ?? e), logs: e?.logs } };
    }
  }
  return { status: 404, json: { error: "not found" } };
}
export const routeList = () => routes.map(([m, p]) => `${m} ${p}`);
