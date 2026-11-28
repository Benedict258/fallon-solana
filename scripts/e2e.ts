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
  if (devnet && !process.env.FALLON_LOW_BALANCE_USD) {
    // the long-lived devnet pool holds more than the local one: set the alert line just above what is available
    const { chain } = await import("../server/env");
    const { client, sponsor } = chain();
    const avail = Number((await client.fetchSponsor(sponsor))!.budget.available) / 1e6;
    process.env.FALLON_LOW_BALANCE_USD = String(Math.ceil(avail + 1000));
  }
  process.env.FALLON_LOW_BALANCE_USD ??= "6000"; // force the treasury alert path in the e2e
  process.env.FALLON_AUDIT_MIN_RATINGS ??= "1"; // test only: production keeps 5 (k-anonymity)
  process.env.FALLON_AUDIT_NEW_MEMBER_SPIKE ??= "1"; // test only: trigger the new-member spike flag
  process.env.FALLON_GUARD ??= "off"; // rate limits are tested separately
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
  assert(capped.decision === "blocked" && capped.decisionReasons.some((r: string) => r.includes("quarterly visit limit") && r.includes("on-chain")), `quarter rule: ${capped.decision} ${capped.decisionReasons}`);
  await post("/api/sponsor/setup", { visitsPerMemberPerQuarter: null });
  ok("sponsor rule: visits per member per quarter blocks the agent", capped.decisionReasons.find((r: string) => r.includes("quarterly")));

  // 19. clinic self-registration -> quote rules -> sponsor approval (on-chain register + allowlist) -> agent uses it
  const noLic = await post("/api/clinic/register", { name: "Unlicensed Clinic", services: ["consultation"] });
  await expectErr(post("/api/sponsor/clinic/approve", { id: noLic.id }), "licence check failed");
  const reg = await post("/api/clinic/register", { name: "Sunrise Family Clinic", city: "Minna", country: "NG", services: ["consultation", "follow_up"], listPrices: { consultation: [6, 12] }, contactEmail: "desk@sunrise.example", careCategories: ["menstrual_health", "maternal_postnatal"], licence: { number: "NG-MDCN-DEMO-0099", issuer: "Demo licensing body (simulated)", country: "NG", expires: "2028-06-30" } });
  await post(`/api/clinic/${reg.id}/rules`, { prices: { consultation: 7 }, autoQuote: true, slotLeadHours: 4 });
  const appr = await post("/api/sponsor/clinic/approve", { id: reg.id });
  assert(appr.clinic && appr.allowlist.added && appr.verification.ok, `approve: ${JSON.stringify(appr)}`);
  const run4 = await post("/api/agent/run", { enrollment, flag: { ruleId: "long_cycles", label: "check-up", severity: "routine" }, service: "consultation" });
  const sun = run4.candidates.find((c: any) => c.clinic.directoryId === reg.id);
  assert(sun && sun.priceUsd === 7 && sun.probation === true, `new clinic quoted with its rules: ${JSON.stringify(run4.candidates.map((c: any) => [c.clinic.directoryId, c.priceUsd, c.probation]))}`);
  assert(run4.chosen.clinic.directoryId === reg.id && run4.decision === "needs_approval" && run4.decisionReasons.some((r: string) => r.includes("probation")), `probation forces her approval: ${run4.decision} ${run4.decisionReasons}`);
  if (run4.chosen?.quote && run4.reservation) await post("/api/agent/decline", { enrollment, nonce: run4.chosen.quote.nonce });
  ok("clinic onboarding: licence check (simulated), quote rules, approval, probation (no auto-pay)", { clinic: appr.clinic, register: appr.register, quotedUsd: sun.priceUsd, decision: run4.decision });

  // 20. role lookup at sign-in
  const roles = await Promise.all([get("/api/me?email=desk@sunrise.example"), get("/api/me?email=fund@campus.example"), get(`/api/me?wallet=${cfg.intermediary}`), get("/api/me?email=someone@example.com")]);
  assert(roles.map((r: any) => r.primary).join() === "clinic,sponsor,partner,member", `roles ${roles.map((r: any) => r.primary)}`);
  ok("role lookup at sign-in", roles.map((r: any) => r.primary));

  // 21. maternal red-flag rules (deterministic, conservative) and care categories
  const mEm = await post("/api/maternal/check", { stage: "postpartum", weeks: 2, symptoms: ["heavy_bleeding"] });
  assert(mEm.emergency && mEm.flags[0].advice.includes("emergency"), "maternal emergency");
  const mPe = await post("/api/maternal/check", { stage: "postpartum", weeks: 3, symptoms: ["severe_headache"] });
  assert(mPe.emergency, "pre-eclampsia signs escalate");
  const mInf = await post("/api/maternal/check", { stage: "postpartum", weeks: 2, symptoms: ["foul_discharge"], temperatureC: 38.4 });
  assert(!mInf.emergency && mInf.flags[0].severity === "soon" && mInf.flags[0].advice.startsWith("This is not a diagnosis. Please see a clinician"), "infection -> see a clinician");
  const mCon = await post("/api/maternal/check", { stage: "breastfeeding", weeks: 10, symptoms: ["contraception_question"] });
  assert(mCon.flags[0].careCategory === "contraception", "contraception category");
  const emRun = await post("/api/agent/run", { enrollment, flag: { ruleId: mEm.flags[0].code, severity: "emergency" } });
  assert(emRun.decision === "blocked" && !emRun.reservation, "maternal emergency never pays");
  ok("maternal red-flag rules: emergency -> urgent care, infection -> see a clinician, contraception routed", { emergency: mEm.flags.map((f: any) => f.code), soon: mInf.flags.map((f: any) => f.code) });

  const cats = (await get("/api/sponsor/categories")).categories;
  assert(cats.length === 3 && cats.every((c: any) => c.funded && c.source === "on-chain"), `three funded on-chain categories: ${JSON.stringify(cats)}`);
  const mRun = await post("/api/agent/run", { enrollment, flag: { ruleId: mInf.flags[0].code, label: mInf.flags[0].label, severity: "soon" }, service: "consultation" });
  assert(mRun.careCategory === "maternal_postnatal" && mRun.candidates.length && mRun.candidates.every((c: any) => ["demo-clinic-a", "demo-clinic-c", reg.id].includes(c.clinic.directoryId)), `maternal run only uses maternal clinics: ${mRun.candidates.map((c: any) => c.clinic.directoryId)}`);
  if (mRun.reservation) await post("/api/agent/decline", { enrollment, nonce: mRun.chosen.quote.nonce });
  await post("/api/sponsor/setup", { categoryBudgetsUsd: { menstrual_health: 2000, maternal_postnatal: 2000, contraception: 0 } });
  const cRun = await post("/api/agent/run", { enrollment, flag: { ruleId: "contraception_counselling", severity: "routine" } });
  assert(cRun.decision === "blocked" && cRun.decisionReasons.some((r: string) => r.includes("does not fund contraception")), `unfunded category: ${cRun.decisionReasons}`);
  // exhaust menstrual health: the program refuses budgets below spent + held, so set it to exactly that
  const men = (await get("/api/sponsor/categories")).categories.find((c: any) => c.category === "menstrual_health");
  const menFloor = Math.max(0.01, Math.round((men.spentUsd + men.heldUsd) * 1e6) / 1e6);
  await post("/api/sponsor/setup", { categoryBudgetsUsd: { menstrual_health: menFloor, maternal_postnatal: 2000, contraception: 1000 } });
  const bRun = await post("/api/agent/run", { enrollment, flag: { ruleId: "long_cycles", severity: "routine" }, service: "consultation" });
  assert(bRun.decision === "blocked" && bRun.decisionReasons.some((r: string) => r.includes("budget has")), `category budget: ${bRun.decisionReasons}`);
  await post("/api/sponsor/setup", { categoryBudgetsUsd: { menstrual_health: 2000, maternal_postnatal: 2000, contraception: 1000 } });
  ok("sponsor-chosen categories: maternal visits only at maternal clinics; unfunded and exhausted budgets block", cats.map((c: any) => `${c.category}:${c.budgetUsd}`));

  // 22. ratings: one per paid visit, signed by her Care Key; low rating -> audit pauses + reroutes
  const msg = (sig: string, rating: number, tags: string[]) => Buffer.from(`fallon-rating-v1:${sig}:${rating}:${[...tags].sort().join(",")}`);
  const rSig = (rating: number, tags: string[]) => Buffer.from(nacl.sign.detached(msg(paid.signature, rating, tags), care.secretKey)).toString("base64");
  await expectErr(post("/api/ratings", { signature: paid.signature, careKey, rating: 1, tags: ["rude"], careKeySignature: rSig(5, []) }), "signed by her Care Key");
  const rated = await post("/api/ratings", { signature: paid.signature, careKey, rating: 1, tags: ["rude", "long_wait"], careKeySignature: rSig(1, ["rude", "long_wait"]) });
  await expectErr(post("/api/ratings", { signature: paid.signature, careKey, rating: 1, tags: ["rude", "long_wait"], careKeySignature: rSig(1, ["rude", "long_wait"]) }), "already rated");
  const repu = await get("/api/clinics/reputation");
  assert(repu.reputation[rated.clinic].avg === null && repu.reputation[rated.clinic].count === "<5", "reputation k-gated");
  ok("rating: one per visit, Care-Key signed, stored without identity; public average hidden under 5", { clinic: rated.clinic });
  const audit2 = await post("/api/audit/run", {});
  const low = audit2.actions.find((a: any) => a.reason === "low_rating");
  assert(low && low.pauseClinic === rated.clinic, `low rating pause: ${JSON.stringify(audit2.actions)}`);
  assert(audit2.findings.some((f: any) => f.kind === "new_member_spike"), "new member spike flag");
  const rr = await post("/api/agent/run", { enrollment, flag: { ruleId: "long_cycles", severity: "routine" }, service: "consultation" });
  assert(rr.candidates.every((c: any) => c.clinic.address !== rated.clinic) && rr.chosen, `rerouted: ${rr.candidates.map((c: any) => c.clinic.directoryId)}`);
  if (rr.reservation) await post("/api/agent/decline", { enrollment, nonce: rr.chosen.quote.nonce });
  const notes2 = (await get("/api/sponsor/notifications")).notifications;
  assert(notes2.some((n: any) => n.title === "Visits rerouted" && n.body.includes("nothing is refunded or withdrawn")), "reroute notification");
  await post("/api/sponsor/clinic", { clinic: rated.clinic, active: true });
  ok("audit: low rating paused the clinic, new visits rerouted, sponsor notified (funds stay in pool); new-member spike flagged", { paused: low.explorer, reroutedTo: rr.chosen.clinic.directoryId });

  // 23. impact metrics, quarterly export, public receipt verify link
  const im = await get("/api/sponsor/impact");
  for (const k of ["visitsPaid", "redFlagsCaughtEarly", "medianHoursCheckInToVisit", "followUpRatePct", "averageRating", "quoteShoppingSavingsUsd", "spendPerCareCategory", "receiptVerify"]) assert(k in im, `impact metric ${k}`);
  assert(im.averageRating === null && (im.visitsPaid === "<5" || Number(im.visitsPaid) >= 5), `impact k-gated: ${im.visitsPaid}`); // devnet pool has history: shown only at 5+
  const qcsv = await (await fetch(BASE + "/api/sponsor/impact/quarterly?format=csv")).text();
  assert(qcsv.startsWith("metric,value") && qcsv.includes("red_flags_caught_early"), "quarterly csv");
  const vr = await get(`/api/receipts/${paid.signature}/verify`);
  assert(vr.found && vr.valid, `public verify: ${JSON.stringify(vr)}`);
  ok("impact metrics (k-gated), quarterly CSV export, public receipt verify link", { verify: im.receiptVerify.link, quarter: qcsv.split("\n")[2] });
  void receiptLeaf;
}
async function expectErr(p: Promise<unknown>, text: string) {
  try { await p; } catch (e: any) { assert(String(e.message).toLowerCase().includes(text.toLowerCase()), `expected "${text}" in ${e.message}`); return; }
  throw new Error(`expected error containing "${text}"`);
}

main().then(() => process.exit(0), (e) => { console.error("\nE2E FAILED:", e); process.exit(1); });
