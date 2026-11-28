import { PublicKey } from "@solana/web3.js";
import idl from "./idl/care_pool.json";

export const PROGRAM_ID = new PublicKey((idl as { address: string }).address);
export const USDC_DECIMALS = 6;
export const SEEDS = {
  config: "config",
  mint: "mint",
  sponsor: "sponsor",
  vault: "vault",
  enrollment: "enrollment",
  clinic: "clinic",
  pool: "pool",
  reservation: "res",
  agentPolicy: "agent_policy",
  visits: "visits",
} as const;

/** Coarse service classes. The sponsor only ever sees these four buckets. */
export const SERVICES = ["consultation", "diagnostics", "follow_up", "supplies"] as const;
export type ServiceName = (typeof SERVICES)[number];
export const serviceIndex = (s: ServiceName): number => SERVICES.indexOf(s);
export const serviceMask = (...s: ServiceName[]): number => s.reduce((m, x) => m | (1 << serviceIndex(x)), 0);

export const MAX_QUOTE_TTL_SECS = 3600;
export const MAX_FEE_BPS = 500;
export const FUNDING_VAULT = 0;
export const FUNDING_DELEGATION = 1;
export const CONSENT_AGENT = 1;
export const CONSENT_SHARE = 2;
export const STATUS = ["pending", "active", "revoked"] as const;

export const toUnits = (usd: number): bigint => BigInt(Math.round(usd * 10 ** USDC_DECIMALS));
export const fromUnits = (u: bigint | number | string): number => Number(BigInt(u.toString())) / 10 ** USDC_DECIMALS;

export function name32(s: string): number[] {
  const b = Buffer.alloc(32);
  Buffer.from(s, "utf8").copy(b, 0, 0, 32);
  return [...b];
}
export function fromName32(a: number[] | Uint8Array): string {
  return Buffer.from(a).toString("utf8").replace(/\0+$/, "");
}
