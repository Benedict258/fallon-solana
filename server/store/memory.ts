import type { DocKind, RunRecord, ShareRecord, Store, SponsorReceipt, SponsorNotification, OpsReceipt } from "./types";

/** Per-process store (local dev / tests). Not shared across serverless instances. */
export class MemoryStore implements Store {
  name = "memory";
  private runs = new Map<string, RunRecord>();
  private shares = new Map<string, ShareRecord>();
  private receipts = new Map<string, SponsorReceipt>();
  private notes = new Map<string, SponsorNotification>();
  private ops = new Map<string, OpsReceipt>();
  private cursors = new Map<string, string>();
  async putReceipt(r: SponsorReceipt) { this.receipts.set(r.signature, r); }
  async listReceipts(sponsor: string) { return [...this.receipts.values()].filter((r) => r.sponsor === sponsor).sort((a, b) => b.leafIndex - a.leafIndex); }
  async putNotification(n: SponsorNotification) { if (this.notes.has(n.id)) return false; this.notes.set(n.id, n); return true; }
  async listNotifications(sponsor: string, limit = 100) { return [...this.notes.values()].filter((n) => n.sponsor === sponsor).sort((a, b) => b.ts - a.ts).slice(0, limit); }
  async putOpsReceipt(r: OpsReceipt) { this.ops.set(r.id, r); }
  async listOpsReceipts(limit = 100) { return [...this.ops.values()].sort((a, b) => b.ts - a.ts).slice(0, limit); }
  async putReceipts(rs: SponsorReceipt[]) { for (const r of rs) await this.putReceipt(r); }
  async putNotifications(ns: SponsorNotification[]) { let n = 0; for (const x of ns) if (await this.putNotification(x)) n++; return n; }
  async getCursor(k: string) { return this.cursors.get(k) ?? null; }
  async setCursor(k: string, v: string) { this.cursors.set(k, v); }
  async putRun(r: RunRecord) { this.runs.set(r.id, r); }
  async getRun(id: string) { return this.runs.get(id) ?? null; }
  async listRuns(limit = 500) { return [...this.runs.values()].sort((a, b) => b.createdAt - a.createdAt).slice(0, limit); }
  async putShare(s: ShareRecord) { this.shares.set(s.id, s); }
  async getShare(id: string) { return this.shares.get(id) ?? null; }
  async listShares(f: { clinic?: string; enrollment?: string }) {
    return [...this.shares.values()].filter((s) => (!f.clinic || s.clinic === f.clinic) && (!f.enrollment || s.enrollment === f.enrollment));
  }
  private docs = new Map<string, unknown>();
  async putDoc<T>(kind: DocKind, id: string, value: T) { this.docs.set(`${kind}:${id}`, value); }
  async getDoc<T>(kind: DocKind, id: string) { return (this.docs.get(`${kind}:${id}`) as T) ?? null; }
  async listDocs<T>(kind: DocKind) { return [...this.docs].filter(([k]) => k.startsWith(`${kind}:`)).map(([, v]) => v as T); }
}
