/**
 * Guarded write flow against a deployed API (default: production). Sends the admin token from
 * .env.local (never printed). Exercises: invite (console_docs), enrolment + relayed policy,
 * agent run (runs), approval + payment + encrypted share (approvals, runs), rating (console_docs),
 * receipts/notifications sync (sponsor_receipts, sponsor_notifications, cursors), agent ops budget (ops_receipts).
 *   npx tsx scripts/prod-smoke.ts [baseUrl]
 */
import { readFileSync } from "fs";
import nacl from "tweetnacl";
import { PublicKey, Transaction } from "@solana/web3.js";
import { signApproval, receiptCommitment, randomSalt, encryptForClinic, summarize, CONSENT_AGENT, CONSENT_SHARE, toUnits, type ShareScope, type SignedQuote } from "../sdk";

const BASE = process.argv[2] ?? "https://fallon-solana.vercel.app";
const ADMIN = /^FALLON_DEMO_ADMIN_TOKEN=(.*)$/m.exec(readFileSync(".env.local", "utf8"))?.[1]?.trim().replace(/^['"]|['"]$/g, "");
let step = 0;
const ok = (m: string, x?: unknown) => console.log(`  ✔ ${++step}. ${m}${x !== undefined ? "  " + JSON.stringify(x) : ""}`);
async function api(method: string, path: string, body?: unknown) {
  const r = await fetch(BASE + path, { method, headers: { "content-type": "application/json", ...(ADMIN ? { "x-fallon-admin-token": ADMIN } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const j: any = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`${method} ${path} -> ${r.status} ${j.error ?? ""} ${j.code ?? ""}`);
  return j;
}
const get = (p: string) => api("GET", p), post = (p: string, b: unknown) => api("POST", p, b ?? {});

(async () => {
  const store = await get("/api/store");
  ok("store", store);
  const inv = (await post("/api/partner/invites", { count: 1, prefix: "SMK", label: "prod-smoke" })).invites[0];
  ok("partner invite issued", { code: inv.code });
  const care = nacl.sign.keyPair();
  const careKey = new PublicKey(care.publicKey).toBase58();
  const red = await post("/api/enroll/redeem", { code: inv.code, careKey });
  const enrollment = red.enrollment;
  ok("enrolled via invite", enrollment);
  const { transaction } = await post("/api/relay/build", { kind: "set_policy", careKey, policy: { policyNonce: 1, perVisitCap: toUnits(30).toString(), periodCap: toUnits(80).toString(), autoPayThreshold: toUnits(10).toString(), maxVisitsPerPeriod: 4, consentBits: CONSENT_AGENT | CONSENT_SHARE } });
  const tx = Transaction.from(Buffer.from(transaction, "base64"));
  tx.addSignature(new PublicKey(care.publicKey), Buffer.from(nacl.sign.detached(tx.serializeMessage(), care.secretKey)));
  await post("/api/relay/submit", { transaction: tx.serialize({ requireAllSignatures: false }).toString("base64") });
  ok("policy signed by her Care Key and relayed");
  const day = (n: number) => new Date(Date.now() - n * 86400000).toISOString().slice(0, 10);
  const summary = summarize([{ start: day(160), end: day(155) }, { start: day(112), end: day(107) }, { start: day(66), end: day(60) }, { start: day(20), end: day(15) }], []);
  const flag = summary.flags[0];
  const run = await post("/api/agent/run", { enrollment, flag: { ruleId: flag.code, label: flag.label, severity: "routine" } });
  ok("agent run", { decision: run.decision, runId: run.runId, chosen: run.chosen?.clinic?.directoryId, reserved: !!run.reservation });
  if (run.decision !== "needs_approval") throw new Error("expected needs_approval: " + run.decisionReasons);
  const chosen: SignedQuote = run.chosen.quote;
  const scope: ShareScope = { fields: ["cycleLengths", "flags"], clinic: chosen.clinic, expiresAt: Math.floor(Date.now() / 1000) + 7 * 86400 };
  const approval = signApproval(care.secretKey, chosen, scope, Math.floor(Date.now() / 1000) + 900);
  const commitment = receiptCommitment(randomSalt(), careKey, chosen.nonce);
  const enc = encryptForClinic({ cycleLengths: summary.cycleLengths, flags: summary.flags.map((f) => f.code), periodLengths: summary.periodLengths }, run.chosen.clinic.boxPub);
  const paid = await post("/api/agent/approve", { quote: chosen, approval, receiptCommitment: commitment.toString("hex"), shortlistHashes: run.shortlistHashes, runId: run.runId, share: { scope, ...enc } });
  ok("approved and paid on chain", paid.explorer);
  const msg = Buffer.from(`fallon-rating-v1:${paid.signature}:5:`);
  await post("/api/ratings", { signature: paid.signature, careKey, rating: 5, tags: [], careKeySignature: Buffer.from(nacl.sign.detached(msg, care.secretKey)).toString("base64") });
  ok("rating stored (no identity)");
  const rec = await get("/api/sponsor/receipts");
  const notes = await get("/api/sponsor/notifications");
  ok("receipts + notifications synced", { receipts: rec.receipts?.length, notifications: notes.notifications?.length });
  const ops = await get("/api/agent/ops").catch((e) => ({ error: String(e.message) }));
  ok("agent ops budget", { enabled: (ops as any).enabled, receipts: (ops as any).receipts?.length });
  console.log(JSON.stringify({ enrollment, runId: run.runId, paid: paid.signature }));
})().catch((e) => { console.error("SMOKE FAILED:", e.message); process.exit(1); });
