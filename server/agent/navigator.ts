/**
 * Care Navigator: turns a consented, rule-based flag into a paid, verified clinic visit.
 * Tools are fixed functions (spec §2.2). There is no LLM in the money path: destinations come
 * from the on-chain registry, amounts from clinic-signed quotes, decisions from code.
 */
import { categoryForRun, categoryStatus, categoryBlocker, probationBlockers, publicReputation } from "../care";
import { quarterBlocker } from "../console";
import { PublicKey, Transaction, ComputeBudgetProgram } from "@solana/web3.js";
import nacl from "tweetnacl";
import {
  SERVICES, fromUnits, verifyQuote, quoteHash, decisionDigest, receiptCommitment, randomSalt, verifyApproval,
  type SignedQuote, type SignedApproval, type EnrollmentView, type SponsorView, CONSENT_AGENT,
  CARE_CATEGORY_INDEX,
} from "../../sdk";
import { chain, explorer } from "../env";
import { sendIxs } from "../ops";
import { payForTool } from "./opsbudget";
import { directoryWithChain, quoteProvider } from "../clinics";
import { rank, haversineKm, priceCheck, RANKING_VERSION, WEIGHTS } from "./ranker";
import { GroqExplainer, TemplateExplainer, DISCLAIMER, type Explainer } from "./llm";
import { getStore, type RunRecord } from "../store";

export interface FlagSummary { ruleId: string; label?: string; evidenceCounts?: Record<string, number>; severity?: "routine" | "soon" | "emergency"; createdAt?: number }
export interface RunInput {
  enrollment: string;
  flag: FlagSummary;
  service?: string;
  location?: { lat: number; lng: number };
  preferences?: { maxDistanceKm?: number; language?: string; womanClinician?: boolean };
  /** Sponsor-fundable care category; derived from the flag rule when omitted. */
  careCategory?: string;
  /** If true and policy allows auto-pay, the agent pays without asking. */
  autoExecute?: boolean;
}

const RULE_TO_SERVICE: Record<string, string> = {
  long_cycles: "consultation", short_cycles: "consultation", long_period: "consultation",
  no_period_90d: "consultation", intermenstrual_bleeding: "consultation", follow_up: "follow_up", diagnostics: "diagnostics",
};
const DEFAULT_LOCATION = { lat: 9.6139, lng: 6.5569 }; // demo pilot city; the design is country-agnostic

function explainer(): Explainer {
  const { env } = chain();
  return env.groqKey ? new GroqExplainer(env.groqKey) : new TemplateExplainer();
}

class Trace {
  steps: RunRecord["steps"] = [];
  async run<T>(tool: string, f: () => Promise<T>, note?: (r: T) => string): Promise<T> {
    const t = Date.now();
    try {
      const r = await f();
      this.steps.push({ tool, ms: Date.now() - t, ok: true, note: note?.(r) });
      return r;
    } catch (e: any) {
      this.steps.push({ tool, ms: Date.now() - t, ok: false, note: String(e?.message ?? e).slice(0, 300) });
      throw e;
    }
  }
}

/** Tool 1: read_policy. */
export async function readPolicy(enrollment: string) {
  const { client } = chain();
  const e = await client.fetchEnrollment(new PublicKey(enrollment));
  if (!e) throw new Error("enrollment not found");
  const s = (await client.fetchSponsor(new PublicKey(e.sponsor)))!;
  const agentPolicy = await client.fetchAgentPolicy(new PublicKey(e.sponsor));
  return { enrollment: e, sponsor: s, agentPolicy };
}
export type AgentPolicyView = Awaited<ReturnType<typeof readPolicy>>["agentPolicy"];

/** Sponsor's on-chain AgentPolicy (policy wallet), mirrored off-chain so the agent never builds a tx the program would reject. */
export function agentPolicyBlockers(p: AgentPolicyView, amount: bigint, service: number, clinic: string): string[] {
  if (!p) return ["sponsor has not set an agent policy"];
  const r: string[] = [];
  if (amount > BigInt(p.perVisitCap)) r.push(`above the sponsor's agent per-visit cap ${fromUnits(p.perVisitCap)}`);
  if (BigInt(p.spentToday) + amount > BigInt(p.dailyCap)) r.push(`would exceed the sponsor's agent daily cap ${fromUnits(p.dailyCap)}`);
  if (!(p.categories & (1 << service))) r.push(`care category ${SERVICES[service]} not allowed for the agent`);
  if (p.allowlist.length && !p.allowlist.includes(clinic)) r.push("clinic not on the sponsor's allowlist");
  return r;
}

export function policyBlockers(e: EnrollmentView, s: SponsorView, amount?: bigint): string[] {
  const r: string[] = [];
  if (e.status !== "active") r.push(e.status === "revoked" ? "enrolment revoked" : "she has not signed her policy yet");
  if (!(e.consentBits & CONSENT_AGENT)) r.push("she has switched agent payments off");
  if (s.paused) r.push("sponsor has paused the pool");
  if (e.visitsLeft <= 0) r.push("visit limit for this period reached");
  if (Date.now() / 1000 > e.expiresAt) r.push("enrolment expired");
  if (amount != null) {
    if (amount > BigInt(e.perVisitCap)) r.push("price above her per-visit cap");
    if (amount > BigInt(e.periodRemaining)) r.push("price above her remaining cap this period");
    if (amount > BigInt(s.available)) r.push("sponsor pool short: not enough available funds");
  }
  return r;
}

/** Tool 7: simulate_payment. Builds the exact pay_clinic tx and runs simulateTransaction. */
export async function buildPayTx(o: { quote: SignedQuote; approval?: SignedApproval | null; digest: Buffer; commitment: Buffer; sponsor: SponsorView; reserved?: boolean }) {
  const { env, conn, client } = chain();
  const ixs = await client.payClinic({
    agent: env.agent.publicKey, sponsor: o.sponsor, quote: o.quote, approval: o.approval ?? null, reserved: o.reserved,
    decisionDigest: o.digest, receiptCommitment: o.commitment, feeTreasury: env.feeTreasury, sponsorAuthority: new PublicKey(o.sponsor.authority),
  });
  const tx = new Transaction().add(ComputeBudgetProgram.setComputeUnitLimit({ units: 250_000 }), ...ixs);
  tx.feePayer = env.agent.publicKey;
  tx.recentBlockhash = (await conn.getLatestBlockhash("confirmed")).blockhash;
  tx.sign(env.agent);
  return tx;
}
export async function simulate(tx: Transaction) {
  const { conn } = chain();
  const sim = await conn.simulateTransaction(tx);
  const logs = sim.value.logs ?? [];
  const errLine = logs.find((l) => l.includes("Error Message:")) ?? logs.find((l) => /failed/.test(l));
  return { ok: !sim.value.err, error: sim.value.err ? (errLine?.split("Error Message:")[1]?.trim() ?? JSON.stringify(sim.value.err)) : null, unitsConsumed: sim.value.unitsConsumed, logs: logs.slice(-8) };
}
/** Tool 9: submit_payment. */
export async function submit(tx: Transaction) {
  const { conn } = chain();
  const sig = await conn.sendRawTransaction(tx.serialize(), { skipPreflight: false });
  const bh = await conn.getLatestBlockhash("confirmed");
  const conf = await conn.confirmTransaction({ signature: sig, ...bh }, "confirmed");
  if (conf.value.err) throw new Error(`payment failed: ${JSON.stringify(conf.value.err)}`);
  return sig;
}

/** The full agent run: tools 1-7 (+8/9 when auto-pay applies), 10 off the money path. */
export async function runNavigator(input: RunInput) {
  const trace = new Trace();
  const { env } = chain();
  const runId = Buffer.from(nacl.randomBytes(8)).toString("hex");
  if (input.flag.severity === "emergency" || input.flag.ruleId === "emergency") {
    return { runId, decision: "blocked" as const, decisionReasons: ["emergency symptoms: seek urgent in-person care now; the agent does not run payments for emergencies"], candidates: [], chosen: null, steps: trace.steps, disclaimer: DISCLAIMER };
  }
  const serviceName = input.service ?? RULE_TO_SERVICE[input.flag.ruleId] ?? (input.flag.ruleId.endsWith("postnatal_check") ? "follow_up" : "consultation");
  const careCategory = categoryForRun(input.flag.ruleId, input.careCategory);
  const service = SERVICES.indexOf(serviceName as any);
  if (service < 0) throw new Error("unknown service");

  const { enrollment, sponsor, agentPolicy } = await trace.run("read_policy", () => readPolicy(input.enrollment), (r) => `status=${r.enrollment.status} next_nonce=${r.enrollment.nextNonce} budget=${fromUnits(r.sponsor.budget.available)}`);
  const pre = policyBlockers(enrollment, sponsor);
  const qb = await quarterBlocker(enrollment.address).catch(() => null); // sponsor rule: visits per member per quarter (agent-enforced)
  if (qb) pre.push(qb);
  const catStatus = (await categoryStatus()).find((x) => x.category === careCategory)!;
  if (!catStatus.funded) pre.push(`the sponsor does not fund ${catStatus.label.toLowerCase()}`);
  const loc = input.location ?? DEFAULT_LOCATION;
  const maxKm = input.preferences?.maxDistanceKm ?? 25;

  const clinics = await trace.run("list_clinics", async () => {
    const all = await directoryWithChain();
    return all.filter((c) => c.onchain?.active && c.onchain.verifiedUntil > Date.now() / 1000 && c.onchain.serviceNames.includes(serviceName) && c.entry.services.includes(serviceName))
      .filter((c) => haversineKm(loc, c.entry) <= maxKm)
      .filter((c) => !input.preferences?.language || c.entry.languages.includes(input.preferences.language))
      .filter((c) => !input.preferences?.womanClinician || c.entry.womanClinician)
      .filter((c) => !agentPolicy?.allowlist.length || agentPolicy.allowlist.includes(c.clinic))
      .filter((c) => (c.entry.careCategories ?? ["menstrual_health"]).includes(careCategory))
      .slice(0, 8);
  }, (r) => `${r.length} registered, active clinics offer ${serviceName} (${careCategory}) within ${maxKm} km`);

  // Agent pays for its own tools from the separate ops budget (never the care pool). Non-blocking for care.
  const toolPayment = payForTool("clinic_verification", Math.max(1, clinics.length), `run`).catch((e) => ({ error: String(e?.message ?? e).slice(0, 120) }));
  const quotes = await trace.run("request_quotes", async () => {
    const res = await Promise.all(clinics.map((c) =>
      Promise.race([
        quoteProvider().requestQuote({ directoryId: c.entry.id, clinic: c.clinic, payeeAta: c.onchain!.payeeAta, sponsor: sponsor.address, enrollment: enrollment.address, nonce: enrollment.nextNonce, service, serviceName, mint: chain().client.mint.toBase58(), programId: chain().client.programId.toBase58() }),
        new Promise<null>((r) => setTimeout(() => r(null), 2000)),
      ]).then((q) => (q ? { q, c } : null))));
    return res.filter(Boolean) as { q: SignedQuote; c: (typeof clinics)[number] }[];
  }, (r) => `${r.length}/${clinics.length} signed quotes in time`);

  const verified = await trace.run("verify_quote", async () => quotes.filter(({ q, c }) =>
    verifyQuote(q, c.onchain!.quoteKey) && q.nonce === enrollment.nextNonce && q.payeeAta === c.onchain!.payeeAta && q.expiresAt > Date.now() / 1000 && q.enrollment === enrollment.address),
    (r) => `${r.length} valid (signature, nonce, payee, expiry)`);

  const checked = await trace.run("price_check", async () => verified.map((v) => ({ ...v, price: priceCheck(fromUnits(v.q.amount), v.c.entry.listPrices[serviceName] as [number, number] | undefined) })),
    (r) => r.map((x) => `${x.c.entry.id}:${x.price.status}`).join(", "));

  const ranked = await trace.run("rank_quotes", async () => rank(checked.map((x) => ({
    id: x.c.entry.id, price: fromUnits(x.q.amount), distanceKm: haversineKm(loc, x.c.entry), waitHours: Math.max(0, Math.round((x.q.slotStart - Date.now() / 1000) / 360) / 10), slotStart: x.q.slotStart, x,
  }))), (r) => r.map((x) => `${x.item.id}=${x.score}`).join(" "));

  const candidates = ranked.map((r) => ({
    quote: { ...r.item.x.q, careCategory: CARE_CATEGORY_INDEX[careCategory] } as SignedQuote, quoteHash: quoteHash(r.item.x.q),
    clinic: { directoryId: r.item.id, name: r.item.x.c.entry.name, city: r.item.x.c.entry.city, country: r.item.x.c.entry.country, languages: r.item.x.c.entry.languages, womanClinician: !!r.item.x.c.entry.womanClinician, listPrices: r.item.x.c.entry.listPrices, source: r.item.x.c.entry.source, address: r.item.x.c.clinic, boxPub: r.item.x.c.boxPub },
    priceUsd: r.item.price, distanceKm: r.item.distanceKm, waitHours: r.item.waitHours, slotStart: r.item.slotStart,
    priceCheck: r.item.x.price, score: r.score, factors: r.factors,
  }));
  // Probation (new clinics: lower caps, no auto-pay) and the category budget, precomputed for the sync checks below.
  const dirById = new Map(clinics.map((c) => [c.entry.id, c]));
  const probation = new Map(await Promise.all(candidates.map(async (c) => [c.clinic.directoryId, await probationBlockers(dirById.get(c.clinic.directoryId)!.entry, c.clinic.address, Number(c.priceUsd))] as const)));
  const rep = await publicReputation().catch(() => ({} as Record<string, any>));
  for (const c of candidates as any[]) { c.reputation = rep[c.clinic.address] ?? null; c.probation = probation.get(c.clinic.directoryId)?.probation.onProbation ?? false; }
  // Quote shopping: the best-ranked quote that also passes every policy (hers, the sponsor's agent policy, pool balance).
  const blockersFor = (c: (typeof candidates)[number]) => [
    ...(catStatus.funded && catStatus.remainingUsd < Number(c.priceUsd) ? [`${catStatus.label} budget has ${catStatus.remainingUsd.toFixed(2)} USDC left`] : []),
    ...(probation.get(c.clinic.directoryId)?.blockers ?? []),
    ...policyBlockers(enrollment, sponsor, BigInt(c.quote.amount)).filter((r) => !pre.includes(r)),
    ...agentPolicyBlockers(agentPolicy, BigInt(c.quote.amount), service, c.clinic.address),
  ];
  const skipped = candidates.map((c) => ({ clinic: c.clinic.directoryId, priceUsd: c.priceUsd, blockers: blockersFor(c) })).filter((x) => x.blockers.length);
  const chosen = candidates.find((c) => blockersFor(c).length === 0) ?? candidates[0] ?? null;
  const prices = candidates.map((c) => Number(c.priceUsd));
  const sortedP = [...prices].sort((a, b) => a - b);
  const medianUsd = sortedP.length ? (sortedP.length % 2 ? sortedP[sortedP.length >> 1] : (sortedP[sortedP.length / 2 - 1] + sortedP[sortedP.length / 2]) / 2) : null;
  const shopping = chosen && medianUsd !== null ? {
    quotes: candidates.length, minUsd: sortedP[0], medianUsd, maxUsd: sortedP[sortedP.length - 1], chosenUsd: Number(chosen.priceUsd),
    savingsVsMedianUsd: Number((medianUsd - Number(chosen.priceUsd)).toFixed(6)), savingsVsMedianPct: medianUsd ? Number((((medianUsd - Number(chosen.priceUsd)) / medianUsd) * 100).toFixed(1)) : 0,
    priceGuard: candidates.map((c) => ({ clinic: c.clinic.directoryId, status: c.priceCheck.status })), skipped,
  } : null;
  if (shopping) trace.steps.push({ tool: "quote_shopping", ms: 0, ok: true, note: `chose ${chosen!.clinic.directoryId} at ${shopping.chosenUsd} vs median ${shopping.medianUsd} (saves ${shopping.savingsVsMedianUsd}, ${shopping.savingsVsMedianPct}%)${skipped.length ? `; skipped ${skipped.map((x) => x.clinic).join(",")}` : ""}` });
  const shortlistHashes = candidates.map((c) => c.quoteHash);
  const digest = chosen ? decisionDigest(RANKING_VERSION, shortlistHashes, chosen.quoteHash) : Buffer.alloc(32);

  // Decision: code, not LLM.
  let decision: "auto_pay" | "needs_approval" | "blocked" = "blocked";
  const reasons: string[] = [...pre];
  if (!chosen) reasons.push("no verified quote from a registered clinic");
  if (chosen) reasons.push(...blockersFor(chosen));
  let simulation: Awaited<ReturnType<typeof simulate>> | null = null;
  let salt: Uint8Array | null = null;
  let tx: Transaction | null = null;
  if (chosen && reasons.length === 0) {
    const amount = BigInt(chosen.quote.amount);
    const limit = BigInt(enrollment.autoPayThreshold) < BigInt(agentPolicy!.autoPayMax) ? BigInt(enrollment.autoPayThreshold) : BigInt(agentPolicy!.autoPayMax);
    const onProbation = probation.get(chosen.clinic.directoryId)?.noAutoPay ?? false;
    const auto = enrollment.payments > 0 && amount <= limit && !onProbation;
    decision = auto ? "auto_pay" : "needs_approval";
    reasons.push(auto ? `amount ${fromUnits(amount)} is at or below the auto-pay limit ${fromUnits(limit)} (min of her threshold and the sponsor's auto-pay max)` : enrollment.payments === 0 ? "first payment always asks her" : onProbation ? "new clinic on probation: every payment needs her Care Key approval" : `amount ${fromUnits(amount)} is above the auto-pay limit ${fromUnits(limit)}; her approval card`);
    if (auto) {
      salt = randomSalt();
      tx = await buildPayTx({ quote: chosen.quote, digest, commitment: receiptCommitment(salt, enrollment.careKey, chosen.quote.nonce), sponsor });
      simulation = await trace.run("simulate_payment", () => simulate(tx!), (r) => (r.ok ? `ok (${r.unitsConsumed} CU)` : `fails: ${r.error}`));
      if (!simulation.ok) { decision = "blocked"; reasons.push(`simulation failed: ${simulation.error}`); }
    }
  }

  // Approval path: hold the amount in the vault BEFORE the card is shown, so an approved visit
  // cannot bounce and other visits cannot use the same funds meanwhile (spec §1A / §2.5 rule 6).
  let reservation: { signature: string; explorer: string; address: string; expiresAt: number } | null = null;
  if (decision === "needs_approval" && chosen && sponsor.fundingMode === "vault") {
    try {
      reservation = await trace.run("reserve_quote", () => reserveQuote(chosen.quote), (r) => `held ${fromUnits(chosen.quote.amount)} until ${new Date(r.expiresAt * 1000).toISOString()}`);
    } catch (e: any) {
      decision = "blocked";
      reasons.push(`could not reserve funds: ${String(e?.message ?? e).slice(0, 160)}`);
    }
  }

  let paid: { signature: string; explorer: string; receiptSalt: string } | null = null;
  if (decision === "auto_pay" && input.autoExecute && tx && salt) {
    const sig = await trace.run("submit_payment", () => submit(tx!), (s) => s);
    paid = { signature: sig, explorer: explorer(sig), receiptSalt: Buffer.from(salt).toString("hex") };
  }

  const explanation = await trace.run("explain", () => explain({ flag: input.flag, serviceName, chosen, decision, reasons, shopping }), () => explainer().name);

  const record: RunRecord = {
    id: runId, enrollment: enrollment.address, createdAt: Date.now(), state: paid ? "paid" : decision === "needs_approval" ? "awaiting_approval" : decision === "blocked" ? "blocked" : "planned",
    flag: input.flag, shortlist: candidates.map((c) => ({ clinic: c.clinic.directoryId, quoteHash: c.quoteHash, score: c.score })), chosen: chosen && { clinic: chosen.clinic.directoryId, quoteHash: chosen.quoteHash },
    decision, decisionDigest: digest.toString("hex"), txSig: paid?.signature, steps: trace.steps,
    careCategory, amount: chosen?.quote.amount, clinicAddress: chosen?.clinic.address, slotStart: chosen?.slotStart,
    savingsVsMedianUsd: shopping?.savingsVsMedianUsd, reservationExpiresAt: reservation?.expiresAt,
  };
  await getStore().putRun(record).catch(() => undefined);

  return {
    runId, service: serviceName, careCategory, categoryBudget: catStatus, rankingVersion: RANKING_VERSION, weights: WEIGHTS,
    policy: {
      status: enrollment.status, perVisitCap: enrollment.perVisitCap, periodCap: enrollment.periodCap, spentInPeriod: enrollment.spentInPeriod,
      periodRemaining: enrollment.periodRemaining, autoPayThreshold: enrollment.autoPayThreshold, visitsLeft: enrollment.visitsLeft, nextNonce: enrollment.nextNonce,
      sponsorBudgetLeft: sponsor.budget.available, feeBps: sponsor.feeBps,
    },
    candidates, chosen, shortlistHashes, decisionDigest: digest.toString("hex"), decision, decisionReasons: reasons, simulation, paid, reservation, shopping,
    agentPolicy, opsPayment: await toolPayment,
    explanation, disclaimer: DISCLAIMER, steps: trace.steps, env: { cluster: env.cluster },
  };
}

/** Tool 10: explain. Gets structured facts only; never health logs. */
async function explain(o: { flag: FlagSummary; serviceName: string; chosen: any; decision: string; reasons: string[]; shopping?: any }) {
  const facts = {
    flag: { rule: o.flag.ruleId, label: o.flag.label, counts: o.flag.evidenceCounts },
    service: o.serviceName,
    chosen: o.chosen && { clinic: o.chosen.clinic.name, priceUsd: o.chosen.priceUsd, distanceKm: o.chosen.distanceKm, slot: new Date(o.chosen.slotStart * 1000).toISOString() },
    decision: o.decision, reasons: o.reasons,
    savings: o.shopping && { quotesCompared: o.shopping.quotes, medianUsd: o.shopping.medianUsd, savedVsMedianUsd: o.shopping.savingsVsMedianUsd },
  };
  const text = await explainer().write(
    "You are Care Navigator's explanation writer for a reproductive-health app. Write 3 short sentences explaining, in plain warm language, why a check-up was suggested and what the agent did, then a 3-item consultation prep checklist as bullet points. Never diagnose, never name a condition as likely, never give treatment advice, never change prices or clinics. End with: 'Not a diagnosis.'",
    JSON.stringify(facts),
  );
  return {
    text: text ?? `Your logs matched a check-up rule (${o.flag.label ?? o.flag.ruleId}). ${o.chosen ? `Care Navigator compared signed quotes and picked ${o.chosen.clinic.name} at $${o.chosen.priceUsd}.` : "No verified quote was available."} Decision: ${o.decision.replace("_", " ")}.\n- Bring your cycle dates\n- Note any symptoms and how long they lasted\n- Write down questions for the clinician\nNot a diagnosis.`,
    by: text ? explainer().name : "template",
    whatTheModelSaw: text ? facts : null,
  };
}

/** Tool: reserve_quote. Sends [ed25519(quote), reserve_quote] from the agent. Idempotent per (enrollment, nonce, quote). */
export async function reserveQuote(q: SignedQuote) {
  const { env, client } = chain();
  const enr = new PublicKey(q.enrollment);
  const existing = await client.fetchReservation(enr, q.nonce);
  if (existing && existing.quoteHash === quoteHash(q)) return { signature: "", explorer: "", address: existing.address, expiresAt: existing.expiresAt };
  if (existing) await releaseReservation(q.enrollment, q.nonce); // stale hold from an earlier quote with the same nonce
  const sig = await sendIxs(await client.reserveQuote(env.agent.publicKey, q), []);
  return { signature: sig, explorer: explorer(sig), address: client.reservationOf(enr, q.nonce).toBase58(), expiresAt: q.expiresAt };
}
/** She declined (or the card timed out): the agent frees the hold. After expiry anyone can. */
export async function releaseReservation(enrollment: string, nonce: string) {
  const { env, client } = chain();
  const enr = new PublicKey(enrollment);
  const e = await client.fetchEnrollment(enr);
  if (!e) throw new Error("enrollment not found");
  if (!(await client.fetchReservation(enr, nonce))) return { released: false, note: "no live reservation" };
  const sig = await sendIxs([await client.releaseReservation(env.agent.publicKey, new PublicKey(e.sponsor), enr, nonce)], []);
  return { released: true, signature: sig, explorer: explorer(sig) };
}

/** Approval path: her Care-Key signature over this exact quote + share scope; agent submits. */
export async function payWithApproval(o: { quote: SignedQuote; approval: SignedApproval; receiptCommitment: string; shortlistHashes?: string[]; runId?: string }) {
  const { enrollment, sponsor } = await readPolicy(o.quote.enrollment);
  const { client } = chain();
  const clinic = await client.fetchClinic(new PublicKey(o.quote.clinic));
  if (!clinic) throw new Error("clinic not registered");
  if (!verifyQuote(o.quote, clinic.quoteKey)) throw new Error("quote signature invalid for this clinic");
  if (o.approval.signer !== enrollment.careKey) throw new Error("approval not signed by her Care Key");
  if (o.approval.quoteHash !== quoteHash(o.quote) || !verifyApproval(o.approval)) throw new Error("approval does not match this quote");
  const held0 = await client.fetchReservation(new PublicKey(o.quote.enrollment), o.quote.nonce);
  // a live reservation for this exact quote already covers the amount (and settles even if paused)
  const { agentPolicy } = await readPolicy(o.quote.enrollment);
  const apb = agentPolicyBlockers(agentPolicy, BigInt(o.quote.amount), o.quote.service, o.quote.clinic);
  if (apb.length) throw Object.assign(new Error(apb.join("; ")), { status: 409 });
  const blockers = policyBlockers(enrollment, held0?.quoteHash === quoteHash(o.quote) ? { ...sponsor, paused: false, available: (BigInt(sponsor.available) + BigInt(held0.amount)).toString() } : sponsor, BigInt(o.quote.amount));
  const qb = await quarterBlocker(o.quote.enrollment).catch(() => null);
  if (qb) blockers.push(qb);
  const run = o.runId ? await getStore().getRun(o.runId).catch(() => null) : null;
  const cat = categoryForRun(String((run?.flag as any)?.ruleId ?? ""), run?.careCategory);
  const ownHold = run?.state === "awaiting_approval" && run.amount ? Number(fromUnits(run.amount)) : 0;
  const cb = await categoryBlocker(cat, Number(fromUnits(o.quote.amount)), ownHold);
  if (cb) blockers.push(cb);
  const entry = (await directoryWithChain()).find((d) => d.clinic === o.quote.clinic)?.entry;
  if (entry) blockers.push(...(await probationBlockers(entry, o.quote.clinic, Number(fromUnits(o.quote.amount)))).blockers);
  if (blockers.length) throw Object.assign(new Error(blockers.join("; ")), { status: 409 });
  const chosenHash = quoteHash(o.quote);
  const digest = decisionDigest(RANKING_VERSION, o.shortlistHashes?.length ? o.shortlistHashes : [chosenHash], chosenHash);
  const held = await client.fetchReservation(new PublicKey(o.quote.enrollment), o.quote.nonce);
  const reserved = !!held && held.quoteHash === chosenHash;
  o.quote.careCategory = reserved ? held!.careCategory : CARE_CATEGORY_INDEX[cat]; // on-chain category budget
  const tx = await buildPayTx({ quote: o.quote, approval: o.approval, digest, commitment: Buffer.from(o.receiptCommitment, "hex"), sponsor, reserved });
  const sim = await simulate(tx);
  if (!sim.ok) throw Object.assign(new Error(`simulation failed: ${sim.error}`), { status: 409, logs: sim.logs });
  const sig = await submit(tx);
  if (o.runId) {
    const r = await getStore().getRun(o.runId).catch(() => null);
    if (r) await getStore().putRun({ ...r, state: "paid", txSig: sig, amount: o.quote.amount, clinicAddress: o.quote.clinic, slotStart: o.quote.slotStart }).catch(() => undefined);
  }
  return { signature: sig, explorer: explorer(sig), decisionDigest: digest.toString("hex"), unitsConsumed: sim.unitsConsumed };
}
