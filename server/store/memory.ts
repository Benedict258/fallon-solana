import type { RunRecord, ShareRecord, Store } from "./types";

/** Per-process store (local dev / tests). Not shared across serverless instances. */
export class MemoryStore implements Store {
  name = "memory";
  private runs = new Map<string, RunRecord>();
  private shares = new Map<string, ShareRecord>();
  async putRun(r: RunRecord) { this.runs.set(r.id, r); }
  async getRun(id: string) { return this.runs.get(id) ?? null; }
  async putShare(s: ShareRecord) { this.shares.set(s.id, s); }
  async getShare(id: string) { return this.shares.get(id) ?? null; }
  async listShares(f: { clinic?: string; enrollment?: string }) {
    return [...this.shares.values()].filter((s) => (!f.clinic || s.clinic === f.clinic) && (!f.enrollment || s.enrollment === f.enrollment));
  }
}
