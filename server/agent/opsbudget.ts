/**
 * Agent ops budget: the agent pays for its own tools (Firecrawl scrapes, clinic verification) from a
 * SEPARATE wallet (FALLON_OPS_KEY) holding devnet test-USDC. Each call is a real on-chain SPL transfer
 * to a tool-provider wallet with a memo receipt. The care pool vault is never a source.
 * HONEST LABEL: this is not x402. The tool vendors here do not accept Solana devnet payments; the
 * provider wallet (FALLON_TOOL_PROVIDER) is ours and stands in for the vendor. The real API calls
 * (e.g. Firecrawl) are still paid by our normal API key.
 */
import { PublicKey, TransactionInstruction, Keypair } from "@solana/web3.js";
import { createTransferCheckedInstruction } from "@solana/spl-token";
import bs58 from "bs58";
import nacl from "tweetnacl";
import { ata, fromUnits, toUnits } from "../../sdk";
import { chain, explorer } from "../env";
import { sendIxs } from "../ops";
import { getStore } from "../store";

const MEMO_PROGRAM = new PublicKey("MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr");
export const TOOL_PRICES_USD: Record<string, number> = { firecrawl_scrape: 0.01, clinic_verification: 0.002, price_guard: 0.001 };
const DAILY_CAP_USD = Number(process.env.FALLON_OPS_DAILY_CAP_USD ?? 1);

function opsKey(): Keypair | null {
  const k = process.env.FALLON_OPS_KEY;
  return k ? Keypair.fromSecretKey(bs58.decode(k.trim())) : null;
}

export async function opsStatus() {
  const { conn, client, sponsor } = chain();
  const kp = opsKey();
  if (!kp || !process.env.FALLON_TOOL_PROVIDER) return { enabled: false, note: "FALLON_OPS_KEY / FALLON_TOOL_PROVIDER not set" };
  let balance = "0";
  try { balance = (await conn.getTokenAccountBalance(ata(kp.publicKey, client.mint))).value.amount; } catch { /* none */ }
  const today = Math.floor(Date.now() / 1000) - 86400;
  const recent = await getStore().listOpsReceipts(200);
  const spentToday = recent.filter((r) => r.ts > today).reduce((a, r) => a + Number(fromUnits(r.amount)), 0);
  return {
    enabled: true, wallet: kp.publicKey.toBase58(), toolProvider: process.env.FALLON_TOOL_PROVIDER, balanceUsd: fromUnits(balance), spentTodayUsd: Number(spentToday.toFixed(6)), dailyCapUsd: DAILY_CAP_USD,
    prices: TOOL_PRICES_USD, carePoolVault: client.vaultOf(sponsor).toBase58(), separation: "ops wallet != care pool vault; the vault can only be debited by pay_clinic to registered clinics",
    receipts: recent.slice(0, 50), label: "devnet test-USDC micro-payments to a tool-provider wallet we control (stand-in for the vendor); not x402",
  };
}

/** Pay for one tool call (units = e.g. number of clinics verified). Returns null if the budget is off/exhausted (tool still runs on the API key). */
export async function payForTool(tool: keyof typeof TOOL_PRICES_USD | string, units = 1, ref = "") {
  const kp = opsKey();
  const provider = process.env.FALLON_TOOL_PROVIDER;
  if (!kp || !provider) return null;
  const { env, client, sponsor } = chain();
  const amountUsd = Math.round((TOOL_PRICES_USD[tool] ?? 0.001) * units * 1e6) / 1e6;
  const recent = await getStore().listOpsReceipts(500);
  const spentToday = recent.filter((r) => r.ts > Date.now() / 1000 - 86400).reduce((a, r) => a + Number(fromUnits(r.amount)), 0);
  if (spentToday + amountUsd > DAILY_CAP_USD) return { skipped: true, reason: `ops daily cap ${DAILY_CAP_USD} USDC reached` };
  const src = ata(kp.publicKey, client.mint);
  if (src.equals(client.vaultOf(sponsor))) throw new Error("refusing: ops source must never be the care pool");
  const id = Buffer.from(nacl.randomBytes(6)).toString("hex");
  const memo = `fallon-ops:${tool}:x${units}:${id}${ref ? `:${ref.slice(0, 40)}` : ""}`;
  const ixs: TransactionInstruction[] = [
    createTransferCheckedInstruction(src, client.mint, ata(new PublicKey(provider), client.mint), kp.publicKey, toUnits(amountUsd), 6),
    new TransactionInstruction({ programId: MEMO_PROGRAM, keys: [{ pubkey: kp.publicKey, isSigner: true, isWritable: false }], data: Buffer.from(memo) }),
  ];
  const sig = await sendIxs(ixs, [kp]); // agent pays the SOL fee; USDC comes only from the ops wallet
  const r = { id, tool, units, amount: toUnits(amountUsd).toString(), signature: sig, explorer: explorer(sig), memo, ts: Math.floor(Date.now() / 1000) };
  await getStore().putOpsReceipt(r);
  void env;
  return r;
}
