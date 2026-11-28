/** Pluggable persistence for agent runs and consented data shares (Supabase in production). */
export interface RunRecord {
  id: string;
  enrollment: string;
  createdAt: number;
  state: "planned" | "awaiting_approval" | "paid" | "blocked" | "failed";
  flag: unknown;
  shortlist: unknown[];
  chosen: unknown | null;
  decision: string;
  decisionDigest: string;
  txSig?: string;
  error?: string;
  steps: { tool: string; ms: number; ok: boolean; note?: string }[];
  careCategory?: string;
  amount?: string;
  clinicAddress?: string;
  slotStart?: number;
  savingsVsMedianUsd?: number;
  reservationExpiresAt?: number;
}
export interface ShareRecord {
  id: string;
  runId?: string;
  enrollment: string;
  clinic: string; // clinic PDA
  directoryId: string;
  shareScopeHash: string;
  scope: { fields: string[]; clinic: string; expiresAt: number };
  ciphertext: string; // base64, encrypted on her device
  nonce: string; // base64
  wrappedKey: string; // base64, sealed to the clinic's box key
  ephemeralPub: string; // base64
  txSig?: string;
  released: boolean;
  revoked: boolean;
  createdAt: number;
}
/** Sponsor-facing receipt: money facts only. No health data, no Care Key / enrollment identity. */
export interface SponsorReceipt {
  signature: string;
  sponsor: string;
  clinic: string;
  clinicName?: string;
  service: string;
  amount: string; // base units (6 dp)
  fee: string;
  net: string;
  feeBps: number;
  userApproved: boolean;
  leaf: string;
  leafIndex: number;
  receiptsRoot: string;
  decisionDigest: string;
  ts: number; // unix seconds (event ts)
  explorer: string;
}
export type NotificationKind =
  | "pool_funded" | "quote_reserved" | "reservation_released" | "payment" | "clinic_paused" | "pool_paused" | "agent_policy_set"
  | "low_balance" | "runway" | "audit_flag" | "ops_spend";
export interface SponsorNotification {
  id: string; // deterministic: "<signature>:<eventIndex>" or "<kind>:<dedupeKey>"
  sponsor: string;
  kind: NotificationKind;
  severity: "info" | "warning" | "critical";
  title: string;
  body: string;
  data?: Record<string, unknown>;
  signature?: string;
  ts: number;
  read?: boolean;
}
/** Agent ops-budget micro-payment (tool use). Paid from the ops wallet, never the care pool. */
export interface OpsReceipt {
  id: string;
  tool: string;
  units: number;
  amount: string;
  signature: string;
  explorer: string;
  memo: string;
  ts: number;
}
export interface Store {
  putReceipt(r: SponsorReceipt): Promise<void>;
  listReceipts(sponsor: string): Promise<SponsorReceipt[]>;
  putNotification(n: SponsorNotification): Promise<boolean>; // false if it already existed
  listNotifications(sponsor: string, limit?: number): Promise<SponsorNotification[]>;
  putOpsReceipt(r: OpsReceipt): Promise<void>;
  listOpsReceipts(limit?: number): Promise<OpsReceipt[]>;
  getCursor(key: string): Promise<string | null>;
  /** Bulk writes used by the indexer; return how many notifications were new. */
  putReceipts(rs: SponsorReceipt[]): Promise<void>;
  putNotifications(ns: SponsorNotification[]): Promise<number>;
  setCursor(key: string, value: string): Promise<void>;
  name: string;
  putRun(r: RunRecord): Promise<void>;
  getRun(id: string): Promise<RunRecord | null>;
  listRuns(limit?: number): Promise<RunRecord[]>;
  putShare(s: ShareRecord): Promise<void>;
  getShare(id: string): Promise<ShareRecord | null>;
  listShares(f: { clinic?: string; enrollment?: string }): Promise<ShareRecord[]>;
  /** Small console records (invites, clinic applications, quote rules, sponsor profile, roles). */
  putDoc<T>(kind: DocKind, id: string, value: T): Promise<void>;
  getDoc<T>(kind: DocKind, id: string): Promise<T | null>;
  listDocs<T>(kind: DocKind): Promise<T[]>;
}
export type DocKind = "invite" | "clinic_application" | "clinic_rules" | "sponsor_profile" | "role" | "rating";
