/**
 * Sponsor-owned pools (multi-user). Anyone with a Solana wallet (Phantom, Solflare, ...) can open
 * their own care pool: the server only BUILDS unsigned transactions; the sponsor's wallet signs them
 * and the server relays them after checking they are fully signed and only touch care_pool.
 * The server never holds a user sponsor's key, so it cannot top up, pause or reconfigure their pool.
 *
 * What the server does hold for every pool: the shared agent key (reserve/pay within the sponsor's
 * on-chain AgentPolicy) and the intermediary key (enrols a member who presents a valid invite code).
 * The sponsor sets both when the pool is created; they are visible on-chain.
 *
 * Devnet only: a faucet mints test-USDC (no value) and drips a little devnet SOL for rent/fees.
 */
import { ComputeBudgetProgram, Keypair, PublicKey, SystemProgram, Transaction, TransactionInstruction } from "@solana/web3.js";
import { sha256 } from "@noble/hashes/sha256";
import nacl from "tweetnacl";
import bs58 from "bs58";
import { ata, FUNDING_VAULT, fromUnits, serviceMask, toUnits, CARE_CATEGORY_BY_INDEX } from "../sdk";
import { chain, explorer, poolCtx } from "./env";
import { getStore } from "./store";
import { sendIxs } from "./ops";
import { createInvites, type Invite } from "./console";
import seed from "../data/clinics.seed.json";

const bad = (m: string, status = 400) => Object.assign(new Error(m), { status });
const now = () => Math.floor(Date.now() / 1000);
const MAX_TX = 1232;
export const POOL_RULES = { faucetMaxUsd: 10_000, solDrip: 0.05, solDripBelow: 0.03, maxTopUpUsd: 1_000_000 };

export interface PoolProfile {
  programName: string; contactName?: string; contactEmail?: string; focus?: string; country?: string;
  adminWallet: string; owner: "wallet"; createdAt: number; updatedAt: number; createTxs?: string[]; hidden?: boolean;
}

function walletKey(v: unknown, what = "wallet") {
  try { const k = new PublicKey(String(v ?? "")); if (!PublicKey.isOnCurve(k.toBytes())) throw 0; return k; } catch { throw bad(`${what} must be a Solana wallet address`); }
}
const clean = (v: unknown, max: number) => String(v ?? "").replace(/[\u0000-\u001f]/g, " ").trim().slice(0, max);

/** Pack instructions into as few legacy transactions as fit (fee payer = the sponsor wallet). */
async function pack(ixs: TransactionInstruction[], feePayer: PublicKey) {
  const { conn } = chain();
  const { blockhash } = await conn.getLatestBlockhash("confirmed");
  const out: Transaction[] = [];
  let cur = new Transaction();
  const size = (t: Transaction) => { t.feePayer = feePayer; t.recentBlockhash = blockhash; try { return t.serialize({ requireAllSignatures: false, verifySignatures: false }).length; } catch { return MAX_TX + 1; } };
  for (const ix of ixs) {
    const trial = new Transaction().add(...cur.instructions, ix);
    if (cur.instructions.length && size(trial) > MAX_TX) { out.push(cur); cur = new Transaction().add(ix); } else cur = trial;
  }
  if (cur.instructions.length) out.push(cur);
  return out.map((t) => { t.feePayer = feePayer; t.recentBlockhash = blockhash; return t.serialize({ requireAllSignatures: false, verifySignatures: false }).toString("base64"); });
}

/** Unsigned transactions that open a pool for `authority`: sponsor + vault, the directory clinics, agent policy and care limits. */
export async function buildCreatePool(b: any) {
  const authority = walletKey(b?.authority, "authority");
  const name = clean(b?.name, 32);
  if (name.length < 3) throw bad("organisation name must be 3–32 characters (it is stored on-chain)");
  const { env, client } = chain();
  const sponsor = client.sponsorOf(authority);
  if (await client.fetchSponsor(sponsor)) throw bad("this wallet already has a pool", 409);
  const sol = (await chain().conn.getBalance(authority)) / 1e9;
  if (sol < 0.02) throw bad("your wallet needs a little devnet SOL for rent; use Get test funds first", 402);
  const services = serviceMask("consultation", "diagnostics", "follow_up", "supplies");
  const ixs: TransactionInstruction[] = [
    await client.createSponsor(authority, {
      name, intermediary: env.intermediary.publicKey, fundingMode: FUNDING_VAULT,
      policy: { allowedServices: services, maxPerVisit: toUnits(40), maxPerPeriod: toUnits(120), maxVisitsPerPeriod: 4, periodSecs: 30 * 86400, feeBps: Number(process.env.FALLON_FEE_BPS ?? 200) },
    }),
  ];
  const dir = (seed as any).clinics as { id: string; name: string; services: string[] }[];
  const clinics: PublicKey[] = [];
  for (const c of dir) {
    const qk = env.clinicKeys[c.id];
    if (!qk) continue;
    const payout = Keypair.fromSeed(sha256(Buffer.concat([Buffer.from(qk.secretKey.slice(0, 32)), Buffer.from("payout")]))).publicKey;
    ixs.push(await client.registerClinic(authority, { quoteKey: qk.publicKey, payout, name: c.name.slice(0, 32), services: serviceMask(...(c.services as any)), verifiedUntil: now() + 365 * 86400, verificationRef: sha256(Buffer.from(`pool-review:${c.id}`)) }));
    clinics.push(client.clinicOf(sponsor, qk.publicKey));
  }
  ixs.push(await client.setAgentPolicy(authority, { perVisitCap: toUnits(40), dailyCap: toUnits(300), autoPayMax: toUnits(10), categories: services, allowlist: clinics }));
  const budgets = CARE_CATEGORY_BY_INDEX.map((c) => toUnits(Number((seed as any).categoryBudgetsUsd?.[c] ?? 0))) as [bigint, bigint, bigint];
  ixs.push(await client.setCareLimits(authority, 0, budgets));
  const transactions = await pack(ixs, authority);
  // Profile is stored now (pending) and confirmed when the transactions land.
  const profile: PoolProfile = { programName: name, contactName: clean(b?.contactName, 80) || undefined, contactEmail: clean(b?.contactEmail, 120) || undefined, focus: clean(b?.focus, 200) || undefined, country: clean(b?.country, 60) || undefined, adminWallet: authority.toBase58(), owner: "wallet", createdAt: now(), updatedAt: now() };
  await getStore().putDoc("sponsor_profile", `pending:${sponsor.toBase58()}`, profile);
  return { pool: sponsor.toBase58(), vault: client.vaultOf(sponsor).toBase58(), transactions, clinics: clinics.map(String), note: "Sign all transactions in your wallet. They create your pool, register the directory clinics, and set the agent's limits. Nothing moves money." };
}

/** Relay wallet-signed transactions: fully signed, care_pool (and compute budget) instructions only. */
export async function submitSigned(b64s: unknown) {
  const { conn, client } = chain();
  const list = Array.isArray(b64s) ? b64s.map(String) : [];
  if (!list.length || list.length > 6) throw bad("transactions: 1–6 signed transactions");
  const sigs: string[] = [];
  for (const b64 of list) {
    const tx = Transaction.from(Buffer.from(b64, "base64"));
    if (!tx.instructions.every((i) => i.programId.equals(client.programId) || i.programId.equals(ComputeBudgetProgram.programId))) throw bad("only care_pool instructions can be relayed");
    if (!tx.verifySignatures()) throw bad("transaction is not fully signed");
    const sig = await conn.sendRawTransaction(tx.serialize());
    const bh = await conn.getLatestBlockhash("confirmed");
    const c = await conn.confirmTransaction({ signature: sig, ...bh }, "confirmed");
    if (c.value.err) throw Object.assign(new Error(`transaction failed on-chain: ${JSON.stringify(c.value.err)}`), { status: 409, extra: { signature: sig, done: sigs } });
    sigs.push(sig);
  }
  client.invalidateClinics();
  return { signatures: sigs, explorer: sigs.map((s) => explorer(s)) };
}

/** Submit the create-pool transactions, then confirm the profile and issue the pool's first invite code. */
export async function submitCreatePool(b: any) {
  const { client } = chain();
  const authority = walletKey(b?.authority, "authority");
  const sponsor = client.sponsorOf(authority);
  const res = await submitSigned(b?.transactions);
  const s = await client.fetchSponsor(sponsor);
  if (!s) throw bad("pool account not found after submit", 409);
  const store = getStore();
  const pending = await store.getDoc<PoolProfile>("sponsor_profile", `pending:${sponsor.toBase58()}`);
  const profile: PoolProfile = { ...(pending ?? { programName: s.name, adminWallet: authority.toBase58(), owner: "wallet" as const, createdAt: now() }), updatedAt: now(), createTxs: res.signatures };
  await store.putDoc("sponsor_profile", sponsor.toBase58(), profile);
  const prefix = (profile.programName.toUpperCase().replace(/[^A-Z]/g, "") + "FAL").slice(0, 3);
  const inv = await createInvites({ count: 1, prefix, label: `${profile.programName} members`, sponsor: sponsor.toBase58(), reusable: true });
  return { pool: sponsor.toBase58(), ...res, invite: inv.invites[0].code, profile: publicProfile(sponsor.toBase58(), profile) };
}

const publicProfile = (pool: string, p: PoolProfile) => ({ pool, name: p.programName, focus: p.focus ?? null, country: p.country ?? null, owner: p.adminWallet, createdAt: p.createdAt });

export async function listPools() {
  const { demoSponsor } = chain();
  const all = await getStore().listDocs<PoolProfile & { id?: string }>("sponsor_profile");
  // Only pools whose create transactions landed; test pools can be delisted (hidden) without touching the chain.
  const pools = all.filter((p) => p.owner === "wallet" && p.adminWallet && p.createTxs?.length && !p.hidden).map((p) => {
    const pool = chain().client.sponsorOf(new PublicKey(p.adminWallet)).toBase58();
    return publicProfile(pool, p);
  });
  const uniq = [...new Map(pools.map((p) => [p.pool, p])).values()].sort((a, b) => b.createdAt - a.createdAt);
  return { demoPool: demoSponsor.toBase58(), pools: uniq };
}

export async function poolOf(owner: unknown) {
  const w = walletKey(owner, "owner");
  const { client } = chain();
  const pool = client.sponsorOf(w);
  const s = await client.fetchSponsor(pool);
  const p = await getStore().getDoc<PoolProfile>("sponsor_profile", pool.toBase58());
  return { owner: w.toBase58(), pool: s ? pool.toBase58() : null, exists: !!s, profile: p ? publicProfile(pool.toBase58(), p) : null, paused: s?.paused ?? null };
}

/** Owner proves control by signing a short message with the wallet (no transaction, no fee). */
export function verifyOwner(b: any, action: string) {
  const authority = walletKey(b?.authority, "authority");
  const msg = String(b?.message ?? "");
  const m = /^Fallon pool owner\naction:([a-z_]+)\nwallet:([1-9A-HJ-NP-Za-km-z]+)\nts:(\d+)$/.exec(msg);
  if (!m || m[1] !== action || m[2] !== authority.toBase58()) throw bad("bad owner message");
  if (Math.abs(now() - Number(m[3])) > 300) throw bad("owner message expired; sign again");
  const sig = bs58.decode(String(b?.signature ?? ""));
  if (!nacl.sign.detached.verify(new TextEncoder().encode(msg), sig, authority.toBytes())) throw bad("signature does not match the wallet", 401);
  return authority;
}

export async function ownerInvites(b: any, create: boolean) {
  const authority = verifyOwner(b, create ? "new_invite" : "list_invites");
  const { client } = chain();
  const pool = client.sponsorOf(authority).toBase58();
  if (!(await client.fetchSponsor(new PublicKey(pool)))) throw bad("no pool for this wallet", 404);
  if (create) {
    const p = await getStore().getDoc<PoolProfile>("sponsor_profile", pool);
    const prefix = ((p?.programName ?? "FAL").toUpperCase().replace(/[^A-Z]/g, "") + "FAL").slice(0, 3);
    await createInvites({ count: 1, prefix, label: `${p?.programName ?? "Pool"} members`, sponsor: pool, reusable: true });
  }
  const invites = (await getStore().listDocs<Invite>("invite")).filter((i) => i.sponsor === pool).sort((a, b) => b.createdAt - a.createdAt)
    .map((i) => ({ code: i.code, status: i.status, uses: i.uses ?? 0, createdAt: i.createdAt }));
  return { pool, invites };
}

/** Devnet faucet for a connected wallet: test-USDC (no value) and, if low, a small SOL drip for rent/fees. */
export async function walletFaucet(b: any) {
  const w = walletKey(b?.wallet);
  const usd = Math.max(0, Math.min(POOL_RULES.faucetMaxUsd, Number(b?.amountUsd ?? 100)));
  const { env, conn, client } = chain();
  if (w.equals(env.agent.publicKey) || w.equals(env.sponsorAuthority.publicKey)) throw bad("not for server wallets");
  const ixs: TransactionInstruction[] = [];
  const lamports = await conn.getBalance(w);
  let solSent = 0;
  // Keep a reserve on the agent (it pays every relay fee); below it, point people to the public devnet faucet.
  if (lamports / 1e9 < POOL_RULES.solDripBelow && (await conn.getBalance(env.agent.publicKey)) / 1e9 < 0.3) throw bad("Fallon's devnet SOL drip is empty right now. Get free devnet SOL at https://faucet.solana.com, then try again.", 503);
  if (lamports / 1e9 < POOL_RULES.solDripBelow) { solSent = POOL_RULES.solDrip; ixs.push(SystemProgram.transfer({ fromPubkey: env.agent.publicKey, toPubkey: w, lamports: Math.round(solSent * 1e9) })); }
  if (usd > 0) ixs.push(await client.mintTestUsdc(env.agent.publicKey, w, toUnits(usd)));
  if (!ixs.length) return { skipped: true };
  const sig = await sendIxs(ixs, []);
  const bal = await conn.getTokenAccountBalance(ata(w, client.mint), "confirmed").catch(() => null);
  return { signature: sig, explorer: explorer(sig), mintedUsd: usd, solSent, testUsdc: Number(bal?.value.uiAmount ?? 0), sol: (await conn.getBalance(w)) / 1e9 };
}

export async function walletBalances(addr: unknown) {
  const w = walletKey(addr);
  const { conn, client } = chain();
  const [bal, lamports] = await Promise.all([conn.getTokenAccountBalance(ata(w, client.mint), "confirmed").catch(() => null), conn.getBalance(w)]);
  return { wallet: w.toBase58(), testUsdc: Number(bal?.value.uiAmount ?? 0), sol: lamports / 1e9 };
}

/** Unsigned top-up of the CURRENT pool (x-fallon-pool) from the funder's wallet. Any amount the wallet holds. */
export async function buildFund(b: any) {
  const funder = walletKey(b?.funder, "funder");
  const usd = Number(b?.amountUsd);
  if (!(usd > 0 && usd <= POOL_RULES.maxTopUpUsd)) throw bad("amount must be more than 0");
  const { client, sponsor, conn } = chain();
  if (!(await client.fetchSponsor(sponsor))) throw bad("pool not found", 404);
  const bal = await conn.getTokenAccountBalance(ata(funder, client.mint), "confirmed").catch(() => null);
  if (BigInt(bal?.value.amount ?? "0") < toUnits(usd)) throw bad(`your wallet holds ${bal?.value.uiAmount ?? 0} test-USDC; get more with the faucet first`, 402);
  const [transaction] = await pack([await client.fund(funder, sponsor, toUnits(usd))], funder);
  return { transaction, pool: sponsor.toBase58(), amountUsd: usd, note: "Moves test-USDC from your wallet into the program-owned pool. Nothing can be withdrawn." };
}

/** Unsigned pause/resume; only the pool owner's wallet can sign it (enforced on-chain). */
export async function buildPause(b: any) {
  const authority = walletKey(b?.authority, "authority");
  const { client, sponsor } = chain();
  if (!client.sponsorOf(authority).equals(sponsor)) throw bad("only the pool owner can pause this pool", 403);
  const [transaction] = await pack([await client.setPaused(authority, !!b?.paused)], authority);
  return { transaction, paused: !!b?.paused };
}

export async function withPool<T>(pool: string, f: () => Promise<T>) { return poolCtx.run({ sponsor: new PublicKey(pool) }, f); }
export { fromUnits };
