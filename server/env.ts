/** Server-side configuration. Secrets come only from process env; never from VITE_ vars. */
import { Keypair, PublicKey, Connection } from "@solana/web3.js";
import bs58 from "bs58";
import { CarePoolClient } from "../sdk";

export function parseKey(v: string | undefined, name: string): Keypair {
  if (!v) throw new Error(`missing env ${name}`);
  const t = v.trim();
  return Keypair.fromSecretKey(t.startsWith("[") ? Uint8Array.from(JSON.parse(t)) : bs58.decode(t));
}
const opt = (v?: string) => (v && v.trim() ? v.trim() : undefined);

export interface ServerEnv {
  cluster: string;
  rpc: string;
  programId?: PublicKey;
  agent: Keypair;
  sponsorAuthority: Keypair;
  intermediary: Keypair;
  feeTreasury: PublicKey;
  clinicKeys: Record<string, Keypair>; // clinic directory id -> quote key
  groqKey?: string;
  firecrawlKey?: string;
  supabaseUrl?: string;
  supabaseServiceKey?: string;
  pollarPublishableKey?: string;
  /** Optional module: sponsor budget via Solana Subscriptions allowance (off by default; vault is the default custody). */
  allowanceEnabled: boolean;
}

let cached: ServerEnv | null = null;
export function serverEnv(): ServerEnv {
  if (cached) return cached;
  const e = process.env;
  const clinicKeys: Record<string, Keypair> = {};
  const raw = opt(e.FALLON_CLINIC_KEYS);
  if (raw) for (const [id, sk] of Object.entries(JSON.parse(raw) as Record<string, string>)) clinicKeys[id] = parseKey(sk, `FALLON_CLINIC_KEYS.${id}`);
  cached = {
    cluster: opt(e.SOLANA_CLUSTER) ?? "devnet",
    rpc: opt(e.SOLANA_RPC) ?? "https://api.devnet.solana.com",
    programId: opt(e.FALLON_PROGRAM_ID) ? new PublicKey(e.FALLON_PROGRAM_ID!) : undefined,
    agent: parseKey(e.FALLON_AGENT_KEY, "FALLON_AGENT_KEY"),
    sponsorAuthority: parseKey(e.FALLON_SPONSOR_KEY, "FALLON_SPONSOR_KEY"),
    intermediary: parseKey(e.FALLON_INTERMEDIARY_KEY, "FALLON_INTERMEDIARY_KEY"),
    feeTreasury: new PublicKey(e.FALLON_FEE_TREASURY ?? parseKey(e.FALLON_AGENT_KEY, "x").publicKey),
    clinicKeys,
    groqKey: opt(e.GROQ_API_KEY),
    firecrawlKey: opt(e.FIRECRAWL_API_KEY),
    supabaseUrl: opt(e.SUPABASE_URL),
    supabaseServiceKey: opt(e.SUPABASE_SERVICE_ROLE_KEY),
    pollarPublishableKey: opt(e.POLLAR_PUBLISHABLE_KEY) ?? opt(e.VITE_POLLAR_API_KEY),
    allowanceEnabled: e.FALLON_ENABLE_ALLOWANCE === "1" || e.FALLON_ENABLE_ALLOWANCE === "true",
  };
  return cached;
}

let conn: Connection | null = null;
let client: CarePoolClient | null = null;
export function chain() {
  const env = serverEnv();
  conn ??= new Connection(env.rpc, "confirmed");
  client ??= new CarePoolClient(conn, env.programId);
  return { env, conn, client, sponsor: client.sponsorOf(env.sponsorAuthority.publicKey) };
}
export const explorer = (sigOrAddr: string, kind: "tx" | "address" = "tx") =>
  `https://explorer.solana.com/${kind}/${sigOrAddr}?cluster=${serverEnv().cluster}`;
