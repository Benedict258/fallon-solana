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
export interface Store {
  name: string;
  putRun(r: RunRecord): Promise<void>;
  getRun(id: string): Promise<RunRecord | null>;
  putShare(s: ShareRecord): Promise<void>;
  getShare(id: string): Promise<ShareRecord | null>;
  listShares(f: { clinic?: string; enrollment?: string }): Promise<ShareRecord[]>;
}
