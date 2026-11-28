/**
 * Pollar sponsor path (devnet). A sponsor signs in with Pollar (email or Google) and gets a
 * Pollar-managed Solana wallet. Pollar-managed Solana wallets can only send SOL/SPL transfers
 * (`sendPayment`), not arbitrary program instructions, so a gift takes two on-chain steps:
 *
 *   1. The sponsor's Pollar wallet sends test-USDC to the Fallon intake address (signed by Pollar,
 *      network fee sponsored by the Fallon Pollar app's gas wallet).
 *   2. `settle(sig)` reads that transfer from devnet, checks mint, destination and amount, and
 *      forwards exactly that amount into the program-owned pool with `care_pool.fund`, with a memo
 *      that names the Pollar transaction. Each Pollar transaction can be settled once.
 *
 * The intake is the demo sponsor authority (server-held, devnet). Once in the vault, money can only
 * leave as a clinic payment: there is no withdraw instruction.
 */
import { PublicKey, TransactionInstruction } from "@solana/web3.js";
import { ata, fromUnits, toUnits } from "../sdk";
import { chain, explorer, serverEnv } from "./env";
import { getStore } from "./store";
import { sendIxs } from "./ops";

const MEMO_PROGRAM = new PublicKey("MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr");
export const POLLAR_RULES = { faucetUsd: 25, maxGiftUsd: 100, minGiftUsd: 1, maxAgeSec: 24 * 3600 };
const bad = (msg: string, status = 400) => Object.assign(new Error(msg), { status });

/** Only a publishable key may reach the browser. Anything else (e.g. a PAT) is dropped. */
export function publishableKey(): string | null {
  const k = serverEnv().pollarPublishableKey;
  return k && /^pub_(testnet|mainnet)_/.test(k) ? k : null;
}

export function pollarInfo() {
  const { env, client } = chain();
  return {
    enabled: !!publishableKey(), publishableKey: publishableKey(), network: "Solana devnet (Pollar test mode)",
    intake: env.sponsorAuthority.publicKey.toBase58(), mint: client.mint.toBase58(), decimals: 6, ...POLLAR_RULES,
    note: "Pollar wallet -> Fallon intake -> care_pool.fund. Devnet test-USDC only; no fiat ramp.",
  };
}

function wallet(v: unknown) {
  try { const k = new PublicKey(String(v ?? "")); if (!PublicKey.isOnCurve(k.toBytes())) throw 0; return k; } catch { throw bad("wallet must be a Solana wallet address"); }
}

async function tokenUnits(owner: PublicKey) {
  const { conn, client } = chain();
  const b = await conn.getTokenAccountBalance(ata(owner, client.mint), "confirmed").catch(() => null);
  return BigInt(b?.value.amount ?? "0");
}

export async function walletStatus(addr: unknown) {
  const w = wallet(addr);
  const { conn } = chain();
  const [units, lamports] = await Promise.all([tokenUnits(w), conn.getBalance(w, "confirmed")]);
  return { wallet: w.toBase58(), testUsdc: Number(fromUnits(units)), sol: lamports / 1e9 };
}

/** Devnet faucet: tops the Pollar wallet up to `faucetUsd` test-USDC (no value; program-PDA mint). */
export async function faucet(addr: unknown) {
  const w = wallet(addr);
  const { env, client } = chain();
  if (w.equals(env.sponsorAuthority.publicKey)) throw bad("not for the intake wallet");
  const have = await tokenUnits(w);
  const target = toUnits(POLLAR_RULES.faucetUsd);
  if (have >= target) return { skipped: true, reason: `wallet already holds ${fromUnits(have)} test-USDC`, ...(await walletStatus(w.toBase58())) };
  const sig = await sendIxs([await client.mintTestUsdc(env.agent.publicKey, w, target - have)], []);
  return { signature: sig, explorer: explorer(sig), minted: Number(fromUnits(target - have)), ...(await walletStatus(w.toBase58())) };
}

type Seen = { state: "pending" | "done"; fundSig?: string; amount?: string; from?: string; ts: number };
const key = (sig: string) => `pollar_gift:${sig}`;

/** Verify a Pollar-signed transfer to the intake and forward it into the pool, once. */
export async function settle(sigIn: unknown) {
  const sig = String(sigIn ?? "").trim();
  if (!/^[1-9A-HJ-NP-Za-km-z]{80,90}$/.test(sig)) throw bad("signature must be a Solana transaction signature");
  const store = getStore();
  const prev = await store.getCursor(key(sig));
  if (prev) {
    const p = JSON.parse(prev) as Seen;
    if (p.state === "done") return { alreadySettled: true, pollarSignature: sig, pollarExplorer: explorer(sig), fundSignature: p.fundSig, fundExplorer: p.fundSig ? explorer(p.fundSig) : null, amountUsd: Number(fromUnits(BigInt(p.amount ?? "0"))), from: p.from };
    if (Date.now() / 1000 - p.ts < 120) throw bad("this Pollar transaction is being settled; try again in a minute", 409);
  }
  const { conn, env, client, sponsor } = chain();
  const intake = env.sponsorAuthority.publicKey;
  const intakeAta = ata(intake, client.mint).toBase58();
  const mint = client.mint.toBase58();
  let tx = null;
  for (let i = 0; i < 8 && !tx; i++) {
    tx = await conn.getParsedTransaction(sig, { maxSupportedTransactionVersion: 0, commitment: "confirmed" });
    if (!tx) await new Promise((r) => setTimeout(r, 1500));
  }
  if (!tx) throw bad("transaction not found on devnet yet; try again in a few seconds", 404);
  if (tx.meta?.err) throw bad("that transaction failed on-chain");
  if (tx.blockTime && Date.now() / 1000 - tx.blockTime > POLLAR_RULES.maxAgeSec) throw bad("transaction is older than 24 hours");
  const t = tx;
  const keys = t.transaction.message.accountKeys.map((k) => k.pubkey.toBase58());
  const bal = (arr: NonNullable<typeof t.meta>["preTokenBalances"], i: number) => BigInt(arr?.find((b) => b.accountIndex === i && b.mint === mint)?.uiTokenAmount.amount ?? "0");
  const iIntake = keys.indexOf(intakeAta);
  if (iIntake < 0) throw bad("transaction does not pay the Fallon intake");
  const received = bal(tx.meta!.postTokenBalances, iIntake) - bal(tx.meta!.preTokenBalances, iIntake);
  if (received <= 0n) throw bad("no test-USDC reached the Fallon intake in that transaction");
  // the sender: the token account (our mint) whose owner lost exactly what the intake received
  const sender = (tx.meta!.preTokenBalances ?? []).find((b) => b.mint === mint && b.accountIndex !== iIntake && bal(tx!.meta!.preTokenBalances, b.accountIndex) - bal(tx!.meta!.postTokenBalances, b.accountIndex) === received);
  const from = sender?.owner;
  if (!from || from === intake.toBase58()) throw bad("could not identify the sending wallet");
  if (received < toUnits(POLLAR_RULES.minGiftUsd) || received > toUnits(POLLAR_RULES.maxGiftUsd)) throw bad(`gift must be ${POLLAR_RULES.minGiftUsd}–${POLLAR_RULES.maxGiftUsd} test-USDC`);
  await store.setCursor(key(sig), JSON.stringify({ state: "pending", ts: Math.floor(Date.now() / 1000) } satisfies Seen));
  const memo = new TransactionInstruction({ programId: MEMO_PROGRAM, keys: [], data: Buffer.from(`fallon:pollar:${sig}`) });
  let fundSig: string;
  try {
    fundSig = await sendIxs([await client.fund(intake, sponsor, received), memo], [env.sponsorAuthority]);
  } catch (e) {
    await store.setCursor(key(sig), JSON.stringify({ state: "pending", ts: 0 } satisfies Seen)); // allow a retry
    throw e;
  }
  await store.setCursor(key(sig), JSON.stringify({ state: "done", fundSig, amount: received.toString(), from, ts: Math.floor(Date.now() / 1000) } satisfies Seen));
  return {
    pollarSignature: sig, pollarExplorer: explorer(sig), fundSignature: fundSig, fundExplorer: explorer(fundSig),
    amountUsd: Number(fromUnits(received)), from, intake: intake.toBase58(),
    note: "Forwarded into the program-owned care pool. Funds are committed to care: there is no withdrawal.",
  };
}
