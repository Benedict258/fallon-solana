/**
 * Idempotent seed for any cluster (local validator or devnet).
 *   ENV_FILE=.env.local SOLANA_RPC=http://127.0.0.1:8899 npm run seed
 * - creates any missing demo keys in ENV_FILE (agent/relayer, sponsor authority, intermediary, clinic quote keys)
 * - funds the agent and sponsor with SOL (airdrop on local; transfer from SEED_FUNDER keypair on devnet)
 * - initialize (config + test-USDC mint) if needed, fee-treasury token account
 * - creates the demo sponsor in VAULT mode (default custody), mints + funds the pool
 * - registers every directory clinic (data/clinics.seed.json) with its payee token account
 * Demo keys are hackathon-only; production uses Pollar wallets for sponsor/clinic and a KMS for the agent.
 */
import { Keypair, PublicKey, LAMPORTS_PER_SOL, SystemProgram, Transaction, Connection, TransactionInstruction, sendAndConfirmTransaction } from "@solana/web3.js";
import { sha256 } from "@noble/hashes/sha256";
import bs58 from "bs58";
import { readFileSync } from "fs";
import { homedir } from "os";
import { loadEnv, readEnvFile, upsertEnv, envPath } from "./lib/envfile";
import { CarePoolClient, FUNDING_VAULT, FUNDING_DELEGATION, serviceMask, toUnits, fromUnits, ata } from "../sdk";
import seed from "../data/clinics.seed.json";

const b58 = (k: Keypair) => bs58.encode(k.secretKey);
const programIdFromKeypair = () => Keypair.fromSecretKey(Uint8Array.from(JSON.parse(readFileSync("keys/care_pool-keypair.json", "utf8")))).publicKey.toBase58();

export async function runSeed(opts: { log?: (s: string) => void } = {}) {
  const log = opts.log ?? console.log;
  loadEnv();
  const file = readEnvFile();
  const add: Record<string, string> = {};
  const want = (k: string, make: () => string) => { if (!process.env[k]) { add[k] = make(); process.env[k] = add[k]; } };
  want("SOLANA_RPC", () => "http://127.0.0.1:8899");
  want("SOLANA_CLUSTER", () => (process.env.SOLANA_RPC!.includes("devnet") ? "devnet" : "localnet"));
  want("FALLON_PROGRAM_ID", programIdFromKeypair);
  want("FALLON_AGENT_KEY", () => b58(Keypair.generate()));
  want("FALLON_SPONSOR_KEY", () => b58(Keypair.generate()));
  want("FALLON_INTERMEDIARY_KEY", () => b58(Keypair.generate()));
  want("FALLON_INVITE_SECRET", () => Buffer.from(sha256(Keypair.generate().secretKey)).toString("hex").slice(0, 32));
  const clinics = (seed as any).clinics as { id: string; name: string; services: string[] }[];
  const ck: Record<string, string> = process.env.FALLON_CLINIC_KEYS ? JSON.parse(process.env.FALLON_CLINIC_KEYS) : {};
  let changed = false;
  for (const c of clinics) if (!ck[c.id]) { ck[c.id] = b58(Keypair.generate()); changed = true; }
  if (changed) { add.FALLON_CLINIC_KEYS = JSON.stringify(ck); process.env.FALLON_CLINIC_KEYS = add.FALLON_CLINIC_KEYS; }
  if (Object.keys(add).length) { upsertEnv(add); log(`wrote ${Object.keys(add).join(", ")} to ${envPath()}`); }
  void file;

  const key = (k: string) => Keypair.fromSecretKey(bs58.decode(process.env[k]!));
  const agent = key("FALLON_AGENT_KEY"), sponsorAuth = key("FALLON_SPONSOR_KEY"), intermediary = key("FALLON_INTERMEDIARY_KEY");
  const feeTreasury = new PublicKey(process.env.FALLON_FEE_TREASURY ?? agent.publicKey);
  const conn = new Connection(process.env.SOLANA_RPC!, "confirmed");
  const client = new CarePoolClient(conn, new PublicKey(process.env.FALLON_PROGRAM_ID!));
  const local = /127\.0\.0\.1|localhost/.test(process.env.SOLANA_RPC!);
  log(`cluster=${process.env.SOLANA_CLUSTER} program=${client.programId.toBase58()} agent=${agent.publicKey.toBase58()}`);
  if (!(await conn.getAccountInfo(client.programId))) throw new Error(`program ${client.programId.toBase58()} is not deployed on ${process.env.SOLANA_RPC}`);

  const send = async (ixs: TransactionInstruction[], signers: Keypair[]) =>
    sendAndConfirmTransaction(conn, new Transaction().add(...ixs), signers, { commitment: "confirmed" });

  // SOL for the relayer (pays her fees + rent) and the sponsor (pays its own account rent)
  const need: [PublicKey, number][] = [[agent.publicKey, Number(process.env.SEED_AGENT_SOL ?? (local ? 20 : 0.1))], [sponsorAuth.publicKey, Number(process.env.SEED_SPONSOR_SOL ?? (local ? 5 : 0.045))]];
  for (const [pk, sol] of need) {
    const bal = (await conn.getBalance(pk)) / LAMPORTS_PER_SOL;
    if (bal >= sol * 0.5) continue;
    if (local) {
      const sig = await conn.requestAirdrop(pk, sol * LAMPORTS_PER_SOL);
      await conn.confirmTransaction({ signature: sig, ...(await conn.getLatestBlockhash()) }, "confirmed");
    } else {
      const funder = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(readFileSync(process.env.SEED_FUNDER ?? `${homedir()}/.config/solana/id.json`, "utf8"))));
      await send([SystemProgram.transfer({ fromPubkey: funder.publicKey, toPubkey: pk, lamports: Math.round((sol - bal) * LAMPORTS_PER_SOL) })], [funder]);
    }
    log(`funded ${pk.toBase58()} with SOL`);
  }

  if (!(await client.fetchConfig())) {
    await send([await client.initialize(agent.publicKey, agent.publicKey, feeTreasury)], [agent]);
    log("initialized config + test-USDC mint");
  }
  if (!(await conn.getAccountInfo(ata(feeTreasury, client.mint)))) await send([await client.mintTestUsdc(agent.publicKey, feeTreasury, 1n)], [agent]);

  const sponsor = client.sponsorOf(sponsorAuth.publicKey);
  const mode = process.env.FALLON_FUNDING_MODE === "delegation" ? FUNDING_DELEGATION : FUNDING_VAULT;
  const policy = {
    allowedServices: serviceMask("consultation", "diagnostics", "follow_up", "supplies"),
    maxPerVisit: toUnits(40), maxPerPeriod: toUnits(120), maxVisitsPerPeriod: 4, periodSecs: 30 * 86400,
    feeBps: Number(process.env.FALLON_FEE_BPS ?? 200),
  };
  if (!(await client.fetchSponsor(sponsor))) {
    await send([await client.createSponsor(sponsorAuth.publicKey, { name: process.env.FALLON_SPONSOR_NAME ?? "Demo Campus Health Fund", intermediary: intermediary.publicKey, fundingMode: mode, policy })], [sponsorAuth]);
    log(`created sponsor ${sponsor.toBase58()} (${mode === FUNDING_VAULT ? "vault" : "delegation"} mode)`);
  }
  const s = (await client.fetchSponsor(sponsor))!;
  if (s.fundingMode === "vault" && BigInt(s.budget.available) < toUnits(1000)) {
    await send([await client.mintTestUsdc(agent.publicKey, sponsorAuth.publicKey, toUnits(5000)), await client.fund(sponsorAuth.publicKey, sponsor, toUnits(5000))], [agent, sponsorAuth]);
    log("funded pool vault with 5000 test USDC");
  }

  const payouts: Record<string, string> = process.env.FALLON_CLINIC_PAYOUTS ? JSON.parse(process.env.FALLON_CLINIC_PAYOUTS) : {};
  const registered = await client.listClinics(sponsor, { fresh: true });
  for (const c of clinics) {
    const qk = Keypair.fromSecretKey(bs58.decode(ck[c.id]));
    const addr = client.clinicOf(sponsor, qk.publicKey).toBase58();
    if (registered.some((r) => r.address === addr)) continue;
    // payout wallet: a Pollar-managed wallet address in production (FALLON_CLINIC_PAYOUTS), else a derived demo wallet
    const payout = payouts[c.id] ? new PublicKey(payouts[c.id]) : Keypair.fromSeed(sha256(Buffer.concat([Buffer.from(qk.secretKey.slice(0, 32)), Buffer.from("payout")]))).publicKey;
    const ref = sha256(Buffer.from(`seed-review:${c.id}`));
    await send([await client.registerClinic(sponsorAuth.publicKey, { quoteKey: qk.publicKey, payout, name: c.name.slice(0, 32), services: serviceMask(...(c.services as any)), verifiedUntil: Math.floor(Date.now() / 1000) + 365 * 86400, verificationRef: ref })], [sponsorAuth]);
    log(`registered ${c.id} -> ${addr}`);
  }
  // v1 -> v2 policy wallet: an AgentPolicy written before the care limits is grown in place by set_care_limits.
  const { CARE_CATEGORY_BY_INDEX } = await import("../sdk");
  const seedBudgets = () => CARE_CATEGORY_BY_INDEX.map((c) => toUnits(Number((seed as any).categoryBudgetsUsd?.[c] ?? 0))) as [bigint, bigint, bigint];
  const seedVpq = Number(process.env.FALLON_VISITS_PER_QUARTER ?? 0);
  const apInfo = await conn.getAccountInfo(client.agentPolicyOf(sponsor));
  if (apInfo && apInfo.data.length < 413) {
    await send([await client.setCareLimits(sponsorAuth.publicKey, seedVpq, seedBudgets())], [sponsorAuth]);
    log("agent policy migrated to v2 (care limits on chain)");
  }
  // Policy wallet: the sponsor's on-chain limits for the agent key (allowlist = the registered clinics).
  if (!(await client.fetchAgentPolicy(sponsor)) || process.env.SEED_RESET_AGENT_POLICY) {
    const allow = (await client.listClinics(sponsor, { fresh: true })).slice(0, 8).map((c) => new PublicKey(c.address));
    await send([await client.setAgentPolicy(sponsorAuth.publicKey, {
      perVisitCap: toUnits(Number(process.env.FALLON_AGENT_PER_VISIT_USD ?? 40)), dailyCap: toUnits(Number(process.env.FALLON_AGENT_DAILY_USD ?? 300)),
      autoPayMax: toUnits(Number(process.env.FALLON_AGENT_AUTOPAY_MAX_USD ?? 10)), categories: serviceMask("consultation", "diagnostics", "follow_up", "supplies"), allowlist: allow,
    })], [sponsorAuth]);
    log(`agent policy set (allowlist: ${allow.length} clinics)`);
  }
  if (!(await client.fetchAgentPolicy(sponsor))!.categoriesEnforced) {
    await send([await client.setCareLimits(sponsorAuth.publicKey, seedVpq, seedBudgets())], [sponsorAuth]);
    log("care limits set on chain (category budgets from the seed, visits/quarter " + (seedVpq || "off") + ")");
  }
  // Agent ops budget: a SEPARATE wallet that pays for tools (never the care pool).
  if (!process.env.FALLON_OPS_KEY) { const k = Keypair.generate(); upsertEnv({ FALLON_OPS_KEY: b58(k) }); process.env.FALLON_OPS_KEY = b58(k); }
  if (!process.env.FALLON_TOOL_PROVIDER) { const k = Keypair.generate(); upsertEnv({ FALLON_TOOL_PROVIDER: k.publicKey.toBase58() }); process.env.FALLON_TOOL_PROVIDER = k.publicKey.toBase58(); }
  const ops = key("FALLON_OPS_KEY");
  const toolProvider = new PublicKey(process.env.FALLON_TOOL_PROVIDER!);
  let opsBal = 0n;
  try { opsBal = BigInt((await conn.getTokenAccountBalance(ata(ops.publicKey, client.mint))).value.amount); } catch { /* none */ }
  if (opsBal < toUnits(2)) { await send([await client.mintTestUsdc(agent.publicKey, ops.publicKey, toUnits(5))], [agent]); log("ops budget wallet funded with 5 test USDC (separate from the care pool)"); }
  if (!(await conn.getAccountInfo(ata(toolProvider, client.mint)))) await send([await client.mintTestUsdc(agent.publicKey, toolProvider, 1n)], [agent]);
  const fin = (await client.fetchSponsor(sponsor))!;
  log(`ready: sponsor=${sponsor.toBase58()} budget=${fromUnits(fin.budget.available)} USDC clinics=${(await client.listClinics(sponsor, { fresh: true })).length}`);
  return { sponsor: sponsor.toBase58(), programId: client.programId.toBase58() };
}

if (process.argv[1]?.endsWith("seed.ts")) runSeed().catch((e) => { console.error(e); process.exit(1); });
