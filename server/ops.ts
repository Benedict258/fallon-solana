/** Relayer, enrolment, sponsor-admin (demo) and auto top-up operations. */
import { PublicKey, Transaction, TransactionInstruction, Keypair, ComputeBudgetProgram } from "@solana/web3.js";
import nacl from "tweetnacl";
import { createHmac } from "crypto";
import {
  toUnits, fromUnits, type CarePolicyInput, type AgentPolicyInput, CONSENT_AGENT, CONSENT_SHARE, ata,
} from "../sdk";
import { chain, explorer, poolCtx } from "./env";
import { getStore } from "./store";

export async function sendIxs(ixs: TransactionInstruction[], signers: Keypair[]) {
  const { conn, env } = chain();
  const tx = new Transaction().add(...ixs);
  tx.feePayer = env.agent.publicKey;
  const bh = await conn.getLatestBlockhash("confirmed");
  tx.recentBlockhash = bh.blockhash;
  tx.sign(env.agent, ...signers.filter((s) => !s.publicKey.equals(env.agent.publicKey)));
  const sig = await conn.sendRawTransaction(tx.serialize());
  const c = await conn.confirmTransaction({ signature: sig, ...bh }, "confirmed");
  if (c.value.err) throw new Error(`tx failed ${JSON.stringify(c.value.err)}`);
  chain().client.invalidateClinics(); // clinic registry may have changed
  return sig;
}

// ───────── invite codes (demo: HMAC codes the intermediary hands out in person) ─────────
const inviteSecret = () => (process.env.FALLON_INVITE_SECRET ?? "fallon-demo-invites");
export function inviteCode(n: number) {
  return `CARE-${n}-${createHmac("sha256", inviteSecret()).update(String(n)).digest("hex").slice(0, 6).toUpperCase()}`;
}
export function checkInvite(code: string) {
  const m = /^CARE-(\d+)-([0-9A-F]{6})$/.exec(code.trim().toUpperCase());
  return !!m && inviteCode(Number(m[1])) === code.trim().toUpperCase();
}

/** Intermediary vouches for the presented Care Key; the agent relays and pays rent (she needs no SOL). */
export async function redeemInvite(code: string, careKey: string): Promise<{ enrollment: string; pool: string; already?: boolean; signature?: string; explorer?: string }> {
  const { inviteProblem, markInviteRedeemed, normaliseInvite } = await import("./console");
  const problem = await inviteProblem(code, checkInvite);
  if (problem) throw Object.assign(new Error(problem), { status: 400 });
  // A code issued by a sponsor's own pool enrols into THAT pool (the code decides, not the caller).
  // Codes without a pool (demo/partner codes) always enrol into the shared demo pool, whatever pool header was sent.
  const rec = await getStore().getDoc<{ sponsor?: string }>("invite", normaliseInvite(code));
  const target = rec?.sponsor ? new PublicKey(rec.sponsor) : chain().demoSponsor;
  if (!chain().sponsor.equals(target)) return poolCtx.run({ sponsor: target }, () => redeemInvite(code, careKey));
  const { env, client, sponsor } = chain();
  const ck = new PublicKey(careKey);
  const enrollment = client.enrollmentOf(sponsor, ck);
  const existing = await client.fetchEnrollment(enrollment);
  if (existing) return { enrollment: enrollment.toBase58(), already: true, pool: sponsor.toBase58() };
  const ix = await client.enroll(env.agent.publicKey, env.intermediary.publicKey, sponsor, ck, Math.floor(Date.now() / 1000) + 180 * 86400);
  const sig = await sendIxs([ix], [env.intermediary]);
  await markInviteRedeemed(code);
  return { enrollment: enrollment.toBase58(), signature: sig, explorer: explorer(sig), pool: sponsor.toBase58() };
}

/**
 * Relay for her Care-Key-signed actions. Step 1 (build): server returns an unsigned tx with the
 * agent as fee payer. Step 2 (submit): she signs with her Care Key in the browser; the server checks
 * the tx contains exactly one allowed care_pool instruction for her enrolment, adds the fee-payer
 * signature and sends it. The relayer cannot change what she signed.
 */
export async function buildRelayTx(action: { kind: "set_policy"; careKey: string; policy: CarePolicyInput } | { kind: "revoke"; careKey: string }) {
  const { env, conn, client, sponsor } = chain();
  const ck = new PublicKey(action.careKey);
  const ix = action.kind === "set_policy"
    ? await client.setPolicy(ck, sponsor, action.policy)
    : await client.revokeEnrollment(ck, sponsor, client.enrollmentOf(sponsor, ck));
  const tx = new Transaction().add(ix);
  tx.feePayer = env.agent.publicKey;
  tx.recentBlockhash = (await conn.getLatestBlockhash("confirmed")).blockhash;
  return tx.serialize({ requireAllSignatures: false, verifySignatures: false }).toString("base64");
}
export async function submitRelayTx(b64: string) {
  const { env, conn, client } = chain();
  const tx = Transaction.from(Buffer.from(b64, "base64"));
  if (!tx.feePayer?.equals(env.agent.publicKey)) throw Object.assign(new Error("fee payer must be the relayer"), { status: 400 });
  const ixs = tx.instructions.filter((i) => !i.programId.equals(ComputeBudgetProgram.programId));
  if (ixs.length !== 1 || !ixs[0].programId.equals(client.programId)) throw Object.assign(new Error("only one care_pool instruction may be relayed"), { status: 400 });
  const norm = (n: string) => n.replace(/_/g, "").toLowerCase();
  const allowed = ["set_policy", "revoke_enrollment"].map((n) => Buffer.from((client.program.idl as any).instructions.find((i: any) => norm(i.name) === norm(n)).discriminator));
  if (!allowed.some((d) => ixs[0].data.subarray(0, 8).equals(d))) throw Object.assign(new Error("instruction not relayable"), { status: 400 });
  // the agent must not be asked to sign as anything but fee payer
  if (ixs[0].keys.some((k) => k.isSigner && k.pubkey.equals(env.agent.publicKey))) throw Object.assign(new Error("relayer cannot co-sign instructions"), { status: 400 });
  tx.partialSign(env.agent);
  if (!tx.verifySignatures()) throw Object.assign(new Error("missing Care Key signature"), { status: 400 });
  const sig = await conn.sendRawTransaction(tx.serialize());
  const bh = await conn.getLatestBlockhash("confirmed");
  const c = await conn.confirmTransaction({ signature: sig, ...bh }, "confirmed");
  if (c.value.err) throw Object.assign(new Error(`tx failed ${JSON.stringify(c.value.err)}`), { status: 409 });
  return { signature: sig, explorer: explorer(sig) };
}

export const DEFAULT_POLICY = (nonce: number): CarePolicyInput => ({
  policyNonce: nonce, perVisitCap: toUnits(30), periodCap: toUnits(80), autoPayThreshold: toUnits(10), maxVisitsPerPeriod: 4, consentBits: CONSENT_AGENT | CONSENT_SHARE,
});

// ───────── sponsor admin (the demo sponsor's key is server-held; label as demo) ─────────

export async function ensureSponsorFunds() {
  const { env, conn, client, sponsor } = chain();
  const s = await client.fetchSponsor(sponsor);
  if (!s) return { topped: false };
  const auth = env.sponsorAuthority.publicKey;
  let bal = 0n;
  try { bal = BigInt((await conn.getTokenAccountBalance(ata(auth, client.mint))).value.amount); } catch { /* no ata yet */ }
  const ixs: TransactionInstruction[] = [];
  if (bal < toUnits(500)) ixs.push(await client.mintTestUsdc(env.agent.publicKey, auth, toUnits(2000)));
  if (s.fundingMode === "vault" && BigInt(s.budget.available) < toUnits(500)) {
    if (!ixs.length) ixs.push(await client.mintTestUsdc(env.agent.publicKey, auth, toUnits(2000)));
    ixs.push(await client.fund(auth, sponsor, toUnits(2000)));
  }
  if (!ixs.length) return { topped: false };
  const sig = await sendIxs(ixs, [env.sponsorAuthority]);
  return { topped: true, signature: sig };
}

export async function setClinicActive(clinic: string, active: boolean) {
  const { env, client } = chain();
  const sig = await sendIxs([await client.setClinicActive(env.sponsorAuthority.publicKey, new PublicKey(clinic), active)], [env.sponsorAuthority]);
  return { signature: sig, explorer: explorer(sig) };
}
export async function setPaused(paused: boolean) {
  const { env, client } = chain();
  const sig = await sendIxs([await client.setPaused(env.sponsorAuthority.publicKey, paused)], [env.sponsorAuthority]);
  return { signature: sig, explorer: explorer(sig) };
}

/** Demo safety net: restore clinics, unpause, re-grant budget if revoked/exhausted, top up funds. */
export async function demoHeal() {
  const { env, client, sponsor } = chain();
  const out: Record<string, unknown> = {};
  const s = await client.fetchSponsor(sponsor);
  if (!s) throw new Error("demo sponsor not initialised; run npm run seed");
  if (s.paused) out.unpause = await setPaused(false);
  for (const c of await client.listClinics(sponsor)) if (!c.active) out[`restore_${c.address}`] = await setClinicActive(c.address, true);
  out.funds = await ensureSponsorFunds();
  return out;
}

export function newDemoCareKey() {
  const kp = nacl.sign.keyPair();
  return { publicKey: new PublicKey(kp.publicKey).toBase58(), secretKey: Buffer.from(kp.secretKey).toString("hex") };
}

/** Sponsor deposit / top-up. Funds are committed to care: there is no withdrawal. Demo (mints devnet test-USDC to the sponsor first; real deployments deposit real USDC). */
export async function deposit(amount: bigint) {
  const { env, client, sponsor } = chain();
  if (amount <= 0n) throw Object.assign(new Error("amountUsd must be > 0"), { status: 400 });
  const auth = env.sponsorAuthority;
  const sig = await sendIxs([await client.mintTestUsdc(env.agent.publicKey, auth.publicKey, amount), await client.fund(auth.publicKey, sponsor, amount)], [auth]);
  return { signature: sig, explorer: explorer(sig) };
}

/** Demo sponsor sets the on-chain AgentPolicy (policy wallet). In production the sponsor signs this with its own wallet. */
export async function setAgentPolicy(p: { perVisitUsd: number; dailyUsd: number; autoPayMaxUsd: number; categories: string[]; allowlist?: string[] }) {
  const { env, client, sponsor } = chain();
  const { serviceMask } = await import("../sdk");
  const allow = p.allowlist ?? (await client.listClinics(sponsor, { fresh: true })).slice(0, 8).map((c) => c.address);
  const input: AgentPolicyInput = { perVisitCap: toUnits(p.perVisitUsd), dailyCap: toUnits(p.dailyUsd), autoPayMax: toUnits(p.autoPayMaxUsd), categories: serviceMask(...(p.categories as any)), allowlist: allow.map((a) => new PublicKey(a)) };
  const sig = await sendIxs([await client.setAgentPolicy(env.sponsorAuthority.publicKey, input)], [env.sponsorAuthority]);
  return { signature: sig, explorer: explorer(sig), agentPolicy: await client.fetchAgentPolicy(sponsor) };
}
/**
 * Care limits on the on-chain policy wallet: visits per member per quarter (0 = off) and per-category
 * budgets (USD). Grows a v1 AgentPolicy in place on first use. Enforced by reserve_quote / pay_clinic.
 */
export async function setCareLimits(p: { visitsPerMemberPerQuarter?: number | null; categoryBudgetsUsd?: Record<string, number> }) {
  const { env, client, sponsor } = chain();
  const { CARE_CATEGORY_BY_INDEX } = await import("../sdk");
  const budgets = CARE_CATEGORY_BY_INDEX.map((c) => toUnits(Math.max(0, Number(p.categoryBudgetsUsd?.[c] ?? 0)))) as [bigint, bigint, bigint];
  const sig = await sendIxs([await client.setCareLimits(env.sponsorAuthority.publicKey, Number(p.visitsPerMemberPerQuarter ?? 0), budgets)], [env.sponsorAuthority]);
  return { signature: sig, explorer: explorer(sig), agentPolicy: await client.fetchAgentPolicy(sponsor) };
}
/** Submit a sponsor-signed transaction (e.g. the treasury agent's top-up draft after the sponsor wallet signed it). */
export async function submitSponsorSigned(b64: string) {
  const { conn, client } = chain();
  const tx = Transaction.from(Buffer.from(b64, "base64"));
  if (!tx.instructions.every((i) => i.programId.equals(client.programId) || i.programId.equals(ComputeBudgetProgram.programId))) throw Object.assign(new Error("only care_pool instructions"), { status: 400 });
  if (!tx.verifySignatures()) throw Object.assign(new Error("transaction is not fully signed"), { status: 400 });
  const sig = await conn.sendRawTransaction(tx.serialize());
  const bh = await conn.getLatestBlockhash("confirmed");
  await conn.confirmTransaction({ signature: sig, ...bh }, "confirmed");
  return { signature: sig, explorer: explorer(sig) };
}
/** Demo only: the server holds the demo sponsor key, so it can sign the treasury draft for the sponsor. */
export async function signTopUpDraftAsDemoSponsor(b64: string) {
  const { env } = chain();
  const tx = Transaction.from(Buffer.from(b64, "base64"));
  tx.recentBlockhash = (await chain().conn.getLatestBlockhash("confirmed")).blockhash;
  // devnet: the demo sponsor first needs test-USDC in its wallet
  const amount = tx.instructions.length ? undefined : undefined;
  void amount;
  tx.partialSign(env.sponsorAuthority);
  return submitSponsorSigned(tx.serialize().toString("base64"));
}
