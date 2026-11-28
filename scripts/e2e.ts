/**
 * End-to-end run of the whole product through the HTTP API, the way a frontend would drive it.
 *   npm run e2e                 # boots a throwaway local validator with care_pool, seeds it, runs the flow
 *   E2E_RPC=devnet npm run e2e  # runs against the devnet deployment in .env.local (spends a little devnet SOL)
 * Flow: enrol (invite + Care Key) -> sign policy (relayed) -> on-device rules flag -> agent run (quotes,
 * ranking, reservation) -> she approves with one signature (pay + encrypted share) -> clinic key release ->
 * Merkle receipt proof -> auto-pay under policy -> decline releases the hold -> audit agent pauses a clinic on a duplicate ->
 * treasury runway alert + sponsor-signed top-up -> receipts (JSON/CSV) + notifications -> agent ops-budget receipts.
 */
import { spawn, type ChildProcess } from "child_process";
import { existsSync, rmSync, mkdtempSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import nacl from "tweetnacl";
import { Transaction, Connection } from "@solana/web3.js";
import { signApproval, receiptCommitment, randomSalt, receiptLeaf, encryptForClinic, summarize, CONSENT_AGENT, CONSENT_SHARE, toUnits, type ShareScope, type SignedQuote } from "../sdk";

const devnet = process.env.E2E_RPC === "devnet";
const PORT = Number(process.env.E2E_PORT ?? 8788);
const BASE = `http://localhost:${PORT}`;
let step = 0;
const ok = (msg: string, extra?: unknown) => console.log(`  ✔ ${++step}. ${msg}${extra !== undefined ? `  ${typeof extra === "string" ? extra : JSON.stringify(extra)}` : ""}`);
function assert(c: unknown, msg: string): asserts c { if (!c) throw new Error(`ASSERT: ${msg}`); }
async function api(method: string, path: string, body?: unknown) {
  const r = await fetch(BASE + path, { method, headers: { "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  const j: any = await r.json();
  if (!r.ok) throw new Error(`${method} ${path} -> ${r.status}: ${JSON.stringify(j).slice(0, 600)}`);
  return j;
}
const post = (p: string, b: unknown) => api("POST", p, b);
const get = (p: string) => api("GET", p);

async function bootValidator(): Promise<{ proc: ChildProcess; ledger: string }> {
  const ledger = mkdtempSync(join(tmpdir(), "fallon-e2e-"));
  const { Keypair } = await import("@solana/web3.js");
  const { readFileSync } = await import("fs");
  const pid = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(readFileSync("keys/care_pool-keypair.json", "utf8")))).publicKey.toBase58();
  assert(existsSync("target/deploy/care_pool.so"), "run anchor build first");
  const proc = spawn("solana-test-validator", ["--reset", "--quiet", "--ledger", ledger, "--rpc-port", "8999", "--faucet-port", "9991", "--gossip-port", "8402", "--dynamic-port-range", "8410-8440", "--bpf-program", pid, "target/deploy/care_pool.so"], { stdio: "ignore" });
  const conn = new Connection("http://127.0.0.1:8999", "confirmed");
  for (let i = 0; i < 60; i++) { try { await conn.getSlot(); return { proc, ledger }; } catch { await new Promise((r) => setTimeout(r, 1000)); } }
  throw new Error("validator did not start");
}

async function main() {
  let validator: Awaited<ReturnType<typeof bootValidator>> | null = null;
  if (!devnet) {
    process.env.ENV_FILE = ".env.e2e";
    rmSync(".env.e2e", { force: true });
    process.env.SOLANA_RPC = "http://127.0.0.1:8999";
    process.env.SOLANA_CLUSTER = "localnet";
    validator = await bootValidator();
    console.log("local validator up on :8999");
  }
  const { runSeed } = await import("./seed");
  await runSeed({ log: (s) => console.log(`  seed: ${s}`) });
  process.env.QUIET = "1";
  process.env.FALLON_LOW_BALANCE_USD ??= "6000"; // force the treasury alert path in the e2e
  const { startServer } = await import("./dev-server");
  const srv = await startServer(PORT);
  try {
    await flow();
    console.log(`\nE2E PASSED (${step} steps) on ${devnet ? "devnet" : "local validator"}`);
  } finally {
    srv.close();
    if (validator) { validator.proc.kill("SIGINT"); rmSync(validator.ledger, { recursive: true, force: true }); }
  }
}

async function flow() {
  const cfg = await get("/api/config");
  assert(cfg.programId && cfg.sponsor, "config");
  ok("config", { cluster: cfg.cluster, programId: cfg.programId, store: cfg.store, llm: cfg.llm, custody: cfg.custody });
  const clinics = await get("/api/clinics");
  assert(clinics.filter((c: any) => c.registered && c.active).length >= 2, "registered clinics");
  ok("clinic directory joined with on-chain registry", clinics.map((c: any) => c.directoryId));

  // 1. her device makes a Care Key; the intermediary's invite enrols it (relayer pays rent)
  const care = nacl.sign.keyPair();
  const { PublicKey } = await import("@solana/web3.js");
  const careKey = new PublicKey(care.publicKey).toBase58();
  const red = await post("/api/enroll/redeem", { code: cfg.demo.inviteExample, careKey });
  const enrollment = red.enrollment;
  ok("enrolled Care Key via invite", enrollment);
  await expectErr(post("/api/enroll/redeem", { code: "CARE-1-000000", careKey }), "invalid invite");
  ok("bad invite code rejected");

  // 2. she signs her policy with the Care Key; server only adds the fee-payer signature
  const relay = async (body: any) => {
    const { transaction } = await post("/api/relay/build", body);
    const tx = Transaction.from(Buffer.from(transaction, "base64"));
    const sig = nacl.sign.detached(tx.serializeMessage(), care.secretKey);
    tx.addSignature(new PublicKey(care.publicKey), Buffer.from(sig));
    return post("/api/relay/submit", { transaction: tx.serialize({ requireAllSignatures: false }).toString("base64") });
  };
  await relay({ kind: "set_policy", careKey, policy: { policyNonce: 1, perVisitCap: toUnits(30).toString(), periodCap: toUnits(80).toString(), autoPayThreshold: toUnits(10).toString(), maxVisitsPerPeriod: 4, consentBits: CONSENT_AGENT | CONSENT_SHARE } });
  const e0 = await get(`/api/enrollment/${enrollment}`);
  assert(e0.status === "active", "policy active");
  ok("policy signed by her Care Key and relayed (she holds no SOL)", { perVisitCap: e0.perVisitCap, autoPayThreshold: e0.autoPayThreshold });

  // 3. on-device rules engine flags a check-up; only the derived flag leaves the device
  const day = (n: number) => new Date(Date.now() - n * 86400000).toISOString().slice(0, 10);
  const summary = summarize([{ start: day(160), end: day(155) }, { start: day(112), end: day(107) }, { start: day(66), end: day(60) }, { start: day(20), end: day(15) }], []);
  const flag = summary.flags[0];
  assert(flag, `rules engine should flag long cycles: ${JSON.stringify(summary.cycleLengths)}`);
  ok("rules engine flag (on device)", { code: flag.code, cycles: summary.cycleLengths });

  const reserved0 = Number((await get("/api/sponsor")).custody.reservedUsd); // other live holds (e.g. an earlier run) may exist
  // 4. Care Navigator: quotes -> verify -> price check -> rank -> reserve funds -> approval card
  const run = await post("/api/agent/run", { enrollment, flag: { ruleId: flag.code, label: flag.label, severity: "routine" } });
  assert(run.decision === "needs_approval", `first payment must ask her: ${JSON.stringify(run.decisionReasons)}`);
  assert(run.candidates.length >= 2, "2-3 signed quotes ranked");
  assert(run.reservation?.address, "funds reserved before the approval card");
  const chosen: SignedQuote = run.chosen.quote;
  ok("agent ranked signed quotes and reserved the amount", { shortlist: run.candidates.map((c: any) => `${c.clinic.directoryId}:$${c.priceUsd}:${c.score}`), steps: run.steps.map((s: any) => s.tool) });
  let sp = await get("/api/sponsor");
  assert(Math.abs(Number(sp.custody.reservedUsd) - reserved0 - Number(run.chosen.priceUsd)) < 1e-6, "sponsor sees reserved amount");
  ok("sponsor dashboard shows the hold", sp.custody);
  assert(run.shopping && run.shopping.quotes >= 2, "quote shopping");
  ok("quote shopping vs median", { chosenUsd: run.shopping.chosenUsd, medianUsd: run.shopping.medianUsd, savingsVsMedianUsd: run.shopping.savingsVsMedianUsd, priceGuard: run.shopping.priceGuard });
  assert(sp.agentPolicy?.allowlist?.length >= 2, "agent policy on chain");
  ok("policy wallet (on-chain AgentPolicy)", { perVisitCap: sp.agentPolicy.perVisitCap, dailyCap: sp.agentPolicy.dailyCap, autoPayMax: sp.agentPolicy.autoPayMax, allowlist: sp.agentPolicy.allowlist.length });

  // 5. she approves once: payment + scoped encrypted share bound by the same signature
  const scope: ShareScope = { fields: ["cycleLengths", "flags"], clinic: chosen.clinic, expiresAt: Math.floor(Date.now() / 1000) + 7 * 86400 };
  const approval = signApproval(care.secretKey, chosen, scope, Math.floor(Date.now() / 1000) + 900);
  const salt = randomSalt();
  const commitment = receiptCommitment(salt, careKey, chosen.nonce);
  const enc = encryptForClinic({ cycleLengths: summary.cycleLengths, flags: summary.flags.map((f) => f.code), periodLengths: summary.periodLengths }, run.chosen.clinic.boxPub);
  const paid = await post("/api/agent/approve", { quote: chosen, approval, receiptCommitment: commitment.toString("hex"), shortlistHashes: run.shortlistHashes, runId: run.runId, share: { scope, ...enc } });
  ok("approved with one Care-Key signature; clinic paid on chain", paid.explorer);
  sp = await get("/api/sponsor");
  assert(Math.abs(Number(sp.custody.reservedUsd) - reserved0) < 1e-6, "hold consumed by payment");
  ok("reservation consumed", { reservedUsd: sp.custody.reservedUsd, paidUsd: sp.totals.paidUsd, feesUsd: sp.totals.feesUsd });

  // 6. clinic gets the key only after the on-chain payment with that exact share scope
  const rel = await post("/api/share/release", { shareId: paid.shareId });
  assert(rel.summary && !("periodLengths" in rel.summary) && rel.summary.cycleLengths, "only scoped fields decrypted");
  ok("clinic key released after payment; only scoped fields readable", Object.keys(rel.summary));

  // 7. she proves this one receipt without revealing others
  const v = await post("/api/verify", { commitment: commitment.toString("hex"), clinic: chosen.clinic, amount: chosen.amount, service: chosen.service, slotStart: chosen.slotStart, shareScopeHash: approval.shareScopeHash });
  assert(v.found && v.valid, `merkle proof: ${JSON.stringify(v)}`);
  ok("Merkle receipt proof verifies against on-chain root", { index: v.index, root: v.onchainRoot.slice(0, 16) + "…" });

  // 8. follow-up under her auto-pay threshold: agent pays without asking
  const auto = await post("/api/agent/run", { enrollment, flag: { ruleId: "follow_up", label: "follow-up visit", severity: "routine" }, autoExecute: true });
  assert(auto.decision === "auto_pay" && auto.paid?.signature, `auto-pay: ${auto.decision} ${JSON.stringify(auto.decisionReasons)}`);
  ok("auto-pay within her threshold (reserve+pay atomically)", auto.paid.explorer);

  // 9. a run she declines releases the hold
  const run3 = await post("/api/agent/run", { enrollment, flag: { ruleId: flag.code, label: flag.label, severity: "routine" }, service: "diagnostics" });
  if (run3.decision === "needs_approval") {
    const d = await post("/api/agent/decline", { enrollment, nonce: run3.chosen.quote.nonce });
    assert(d.released, "declined hold released");
    ok("she declined; reservation released", d.explorer);
  } else ok("diagnostics run", { decision: run3.decision, reasons: run3.decisionReasons });

  // 10. emergency never pays
  const em = await post("/api/agent/run", { enrollment, flag: { ruleId: "emergency", severity: "emergency" } });
  assert(em.decision === "blocked", "emergency blocked");
  ok("emergency flag: agent refuses to transact and points to urgent care");

  // 11. a second consultation at the same clinic within 24h -> audit agent flags a duplicate and pauses the clinic (no money moves)
  const dupRun = await post("/api/agent/run", { enrollment, flag: { ruleId: flag.code, label: flag.label, severity: "routine" }, autoExecute: true });
  assert(dupRun.paid?.signature, `second consultation auto-paid: ${dupRun.decision} ${JSON.stringify(dupRun.decisionReasons)}`);
  const audit = await post("/api/audit/run", {});
  const dupFinding = audit.findings.find((f: any) => f.kind === "duplicate");
  assert(dupFinding && audit.actions.length >= 1, `audit duplicate + pause: ${JSON.stringify(audit.findings)}`);
  ok("audit agent: duplicate flagged, pause_clinic called", { findings: audit.findings.map((f: any) => f.kind), action: audit.actions[0].explorer });
  const paused = (await get("/api/clinics")).find((c: any) => c.address === dupFinding.clinic);
  assert(paused && !paused.active, "clinic paused on chain");
  await post("/api/sponsor/clinic", { clinic: dupFinding.clinic, active: true });
  ok("sponsor reviewed and re-activated the clinic (only the sponsor can)");

  // 12. treasury agent: runway + low-balance alert + a top-up draft the sponsor signs
  const t = await get("/api/sponsor/treasury");
  assert(t.alerts.length >= 1 && t.topUpDraft?.transaction, `treasury alert + draft: ${JSON.stringify({ alerts: t.alerts, draft: !!t.topUpDraft })}`);
  ok("treasury agent", { availableUsd: t.availableUsd, burnPerDayUsd: t.burnPerDayUsd, runwayDays: t.runwayDays, alerts: t.alerts.map((a: any) => a.kind), draftTopUpUsd: t.topUpDraft.amountUsd });
  const top = await post("/api/demo/treasury/sign-topup", {});
  ok("sponsor signed the top-up draft (demo key); funds committed to care", top.explorer);

  // 13. receipts (JSON + CSV export) and notifications
  const rec = await get("/api/sponsor/receipts");
  assert(rec.count >= 3 && rec.receipts.every((x: any) => !("enrollment" in x)), "receipts without identity");
  ok("sponsor receipts", { count: rec.count, first: { amount: rec.receipts[0].amount, fee: rec.receipts[0].fee, leafIndex: rec.receipts[0].leafIndex, ts: rec.receipts[0].ts } });
  const csv = await (await fetch(BASE + "/api/sponsor/receipts?format=csv")).text();
  assert(csv.split("\n").length >= rec.count + 1 && csv.startsWith("ts_iso,signature"), "csv export");
  ok("CSV export for audit", csv.split("\n")[0]);
  const notes = (await get("/api/sponsor/notifications")).notifications;
  const kinds = [...new Set(notes.map((x: any) => x.kind))];
  for (const k of ["payment", "quote_reserved", "reservation_released", "clinic_paused", "audit_flag", "pool_funded", "low_balance"]) assert(kinds.includes(k), `notification kind ${k} in ${kinds}`);
  ok("sponsor notifications", kinds);
  const dg = await get("/api/sponsor/digest");
  ok("email digest (stub, not sent)", dg.subject);

  // 14. agent paid for its own tools from the ops budget (never the care pool)
  const opsS = await get("/api/agent/ops");
  assert(opsS.enabled && opsS.receipts.length >= 1, "ops receipts");
  ok("agent ops budget micro-payments (devnet test-USDC, not x402)", { wallet: opsS.wallet, spentTodayUsd: opsS.spentTodayUsd, last: opsS.receipts[0].explorer });

  // 15. partner invites in the human format (single-use, revocable), demo card code, legacy format still works
  const inv = (await post("/api/partner/invites", { count: 2, prefix: "RVB", label: "e2e" })).invites;
  assert(/^RVB-[A-Z0-9]{4}-\d{2}$/.test(inv[0].code), `human invite format ${inv[0].code}`);
  const ck2 = new PublicKey(nacl.sign.keyPair().publicKey).toBase58();
  const red2 = await post("/api/enroll/redeem", { code: ` ${inv[0].code.toLowerCase()} `, careKey: ck2 });
  await expectErr(post("/api/enroll/redeem", { code: inv[0].code, careKey: new PublicKey(nacl.sign.keyPair().publicKey).toBase58() }), "already used");
  await post(`/api/partner/invites/${inv[1].code}/revoke`, {});
  await expectErr(post("/api/enroll/redeem", { code: inv[1].code, careKey: new PublicKey(nacl.sign.keyPair().publicKey).toBase58() }), "revoked");
  await expectErr(post("/api/enroll/redeem", { code: "RVB-AAAA-11", careKey: new PublicKey(nacl.sign.keyPair().publicKey).toBase58() }), "invalid invite");
  const demoCard = await post("/api/enroll/redeem", { code: "RVB-7K3Q-22", careKey: new PublicKey(nacl.sign.keyPair().publicKey).toBase58() });
  assert(demoCard.enrollment, "demo card code");
  ok("human invite codes: redeem (case/space-insensitive), single use, revoke, checksum, demo card", { code: inv[0].code, enrollment: red2.enrollment });
  const cohort = await get("/api/partner/cohort");
  assert(cohort.kThreshold === 5 && cohort.invites.redeemed === "<5", "cohort k-gated");
  ok("partner cohort stats are k-gated", { invites: cohort.invites, enrolments: cohort.enrolments, visitsPaid: cohort.visitsPaid });

  // 16. her own receipts and active shares
  const mine = await get(`/api/enrollment/${enrollment}/receipts`);
  assert(mine.receipts.length >= 2 && mine.receipts.every((x: any) => x.service), "her receipts");
  const shares = await get(`/api/enrollment/${enrollment}/shares`);
  assert(shares.shares.some((x: any) => x.released && x.fields.length), "her shares");
  ok("her receipts and data shares", { receipts: mine.receipts.length, shares: shares.shares.map((x: any) => ({ fields: x.fields, active: x.active })) });

  // 17. sponsor receipts/exports never show the care category per row; only k>=5 aggregates
  assert(rec.receipts.every((x: any) => !("service" in x)) && !csv.split("\n")[0].includes("service"), "no per-row category");
  ok("care category only in aggregates of 5+", rec.categories);
  const imp = await get(`/api/sponsor/impact?from=${new Date(Date.now() - 86400e3).toISOString()}&to=${new Date(Date.now() + 60e3).toISOString()}`);
  const impEmpty = await get(`/api/sponsor/impact?from=2020-01-01&to=2020-02-01`);
  assert(impEmpty.visitsPaid === "<5" && impEmpty.paidUsd === null, "impact period filter");
  ok("impact report with period filter (k-gated)", { last24h: { visitsPaid: imp.visitsPaid, paidUsd: imp.paidUsd }, jan2020: impEmpty.visitsPaid });

  // 18. sponsor setup with "visits per member per quarter" (agent-enforced)
  await post("/api/sponsor/setup", { programName: "Demo Campus Health Fund", intermediaryName: "Campus Health Office", contactEmail: "fund@campus.example", visitsPerMemberPerQuarter: 1 });
  const capped = await post("/api/agent/run", { enrollment, flag: { ruleId: "follow_up", label: "follow-up visit", severity: "routine" } });
  assert(capped.decision === "blocked" && capped.decisionReasons.some((r: string) => r.includes("quarterly visit limit")), `quarter rule: ${capped.decision} ${capped.decisionReasons}`);
  await post("/api/sponsor/setup", { visitsPerMemberPerQuarter: null });
  ok("sponsor rule: visits per member per quarter blocks the agent", capped.decisionReasons.find((r: string) => r.includes("quarterly")));

  // 19. clinic self-registration -> quote rules -> sponsor approval (on-chain register + allowlist) -> agent uses it
  const reg = await post("/api/clinic/register", { name: "Sunrise Family Clinic", city: "Minna", country: "NG", services: ["consultation", "follow_up"], listPrices: { consultation: [6, 12] }, contactEmail: "desk@sunrise.example" });
  await post(`/api/clinic/${reg.id}/rules`, { prices: { consultation: 7 }, autoQuote: true, slotLeadHours: 4 });
  const appr = await post("/api/sponsor/clinic/approve", { id: reg.id });
  assert(appr.clinic && appr.allowlist.added, `approve: ${JSON.stringify(appr)}`);
  const run4 = await post("/api/agent/run", { enrollment, flag: { ruleId: "long_cycles", label: "check-up", severity: "routine" }, service: "consultation" });
  const sun = run4.candidates.find((c: any) => c.clinic.directoryId === reg.id);
  assert(sun && sun.priceUsd === 7, `new clinic quoted with its rules: ${JSON.stringify(run4.candidates.map((c: any) => [c.clinic.directoryId, c.priceUsd]))}`);
  if (run4.chosen?.quote && run4.reservation) await post("/api/agent/decline", { enrollment, nonce: run4.chosen.quote.nonce });
  ok("clinic onboarding: register, quote rules, sponsor approval, agent quotes it", { clinic: appr.clinic, register: appr.register, quotedUsd: sun.priceUsd, decision: run4.decision });

  // 20. role lookup at sign-in
  const roles = await Promise.all([get("/api/me?email=desk@sunrise.example"), get("/api/me?email=fund@campus.example"), get(`/api/me?wallet=${cfg.intermediary}`), get("/api/me?email=someone@example.com")]);
  assert(roles.map((r: any) => r.primary).join() === "clinic,sponsor,partner,member", `roles ${roles.map((r: any) => r.primary)}`);
  ok("role lookup at sign-in", roles.map((r: any) => r.primary));
  void receiptLeaf;
}
async function expectErr(p: Promise<unknown>, text: string) {
  try { await p; } catch (e: any) { assert(String(e.message).toLowerCase().includes(text.toLowerCase()), `expected "${text}" in ${e.message}`); return; }
  throw new Error(`expected error containing "${text}"`);
}

main().then(() => process.exit(0), (e) => { console.error("\nE2E FAILED:", e); process.exit(1); });
