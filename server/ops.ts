/** Relayer, enrolment, sponsor-admin (demo) and auto top-up operations. */
import { PublicKey, Transaction, TransactionInstruction, Keypair, ComputeBudgetProgram } from "@solana/web3.js";
import nacl from "tweetnacl";
import { createHmac } from "crypto";
import {
  toUnits, fromUnits, FUNDING_DELEGATION, initSubscriptionAuthorityIx, createRecurringDelegationIx, readSubscriptionAuthorityInitId,
  subscriptionAuthorityPda, revokeDelegationIx, type CarePolicyInput, CONSENT_AGENT, CONSENT_SHARE, ata,
} from "../sdk";
import { chain, explorer } from "./env";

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
export async function redeemInvite(code: string, careKey: string) {
  if (!checkInvite(code)) throw Object.assign(new Error("invalid invite code"), { status: 400 });
  const { env, client, sponsor } = chain();
  const ck = new PublicKey(careKey);
  const enrollment = client.enrollmentOf(sponsor, ck);
  const existing = await client.fetchEnrollment(enrollment);
  if (existing) return { enrollment: enrollment.toBase58(), already: true };
  const ix = await client.enroll(env.agent.publicKey, env.intermediary.publicKey, sponsor, ck, Math.floor(Date.now() / 1000) + 180 * 86400);
  const sig = await sendIxs([ix], [env.intermediary]);
  return { enrollment: enrollment.toBase58(), signature: sig, explorer: explorer(sig) };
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
  const allowed = ["set_policy", "revoke_enrollment"].map((n) => Buffer.from((client.program.idl as any).instructions.find((i: any) => i.name === n).discriminator));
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
const DELEGATION_PER_PERIOD = toUnits(1000);
const PERIOD = 30 * 86400;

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

const allowanceGate = () => {
  if (!chain().env.allowanceEnabled) throw Object.assign(new Error("allowance module disabled (set FALLON_ENABLE_ALLOWANCE=1)"), { status: 501 });
};
export async function grantDelegation(amountPerPeriod = DELEGATION_PER_PERIOD) {
  allowanceGate();
  const { env, conn, client } = chain();
  const auth = env.sponsorAuthority.publicKey;
  const sa = subscriptionAuthorityPda(auth, client.mint);
  const ixs: TransactionInstruction[] = [];
  if (!(await conn.getAccountInfo(sa))) {
    await sendIxs([await client.mintTestUsdc(env.agent.publicKey, auth, toUnits(1)), initSubscriptionAuthorityIx(auth, client.mint, env.agent.publicKey)], [env.sponsorAuthority]);
  }
  const initId = (await readSubscriptionAuthorityInitId(conn, sa))!;
  const delegation = client.delegationOf(auth);
  if (await conn.getAccountInfo(delegation)) ixs.push(revokeDelegationIx(auth, delegation));
  ixs.push(createRecurringDelegationIx({ delegator: auth, mint: client.mint, delegatee: client.poolOf(client.sponsorOf(auth)), payer: env.agent.publicKey, nonce: 0n, amountPerPeriod, periodLengthS: BigInt(PERIOD), expiryTs: BigInt(Math.floor(Date.now() / 1000) + 365 * 86400), saInitId: initId }));
  const sig = await sendIxs(ixs, [env.sponsorAuthority]);
  return { delegation: delegation.toBase58(), amountPerPeriod: fromUnits(amountPerPeriod), signature: sig, explorer: explorer(sig) };
}
export async function revokeDelegation() {
  allowanceGate();
  const { env, client } = chain();
  const sig = await sendIxs([revokeDelegationIx(env.sponsorAuthority.publicKey, client.delegationOf(env.sponsorAuthority.publicKey))], [env.sponsorAuthority]);
  return { signature: sig, explorer: explorer(sig) };
}
/** Vault custody: the sponsor takes back unspent, unreserved funds at any time. */
export async function withdrawUnreserved(amount: bigint) {
  const { env, client, sponsor } = chain();
  const s = await client.fetchSponsor(sponsor);
  if (!s) throw Object.assign(new Error("sponsor not initialised"), { status: 404 });
  if (amount <= 0n || amount > BigInt(s.unreserved)) throw Object.assign(new Error(`amount must be between 0 and the unreserved balance (${fromUnits(s.unreserved)} USDC)`), { status: 400 });
  const sig = await sendIxs([await client.withdrawUnreserved(env.sponsorAuthority.publicKey, amount)], [env.sponsorAuthority]);
  return { signature: sig, explorer: explorer(sig) };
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
  if (s.fundingMode === "delegation" && env.allowanceEnabled && (!s.budget.delegationActive || BigInt(s.budget.available) < toUnits(100))) out.delegation = await grantDelegation();
  out.funds = await ensureSponsorFunds();
  return out;
}

export function newDemoCareKey() {
  const kp = nacl.sign.keyPair();
  return { publicKey: new PublicKey(kp.publicKey).toBase58(), secretKey: Buffer.from(kp.secretKey).toString("hex") };
}

/** Demo sponsor deposit (mints devnet test-USDC to the sponsor first; real deployments deposit real USDC). */
export async function deposit(amount: bigint) {
  const { env, client, sponsor } = chain();
  if (amount <= 0n) throw Object.assign(new Error("amountUsd must be > 0"), { status: 400 });
  const auth = env.sponsorAuthority;
  const sig = await sendIxs([await client.mintTestUsdc(env.agent.publicKey, auth.publicKey, amount), await client.fund(auth.publicKey, sponsor, amount)], [auth]);
  return { signature: sig, explorer: explorer(sig) };
}
