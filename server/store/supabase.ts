import { createClient, SupabaseClient } from "@supabase/supabase-js";
import type { DocKind, RunRecord, ShareRecord, Store, SponsorReceipt, SponsorNotification, OpsReceipt } from "./types";

/** Supabase-backed store. Schema: supabase/schema.sql. Uses the service-role key server-side only. */
export class SupabaseStore implements Store {
  name = "supabase";
  private db: SupabaseClient;
  constructor(url: string, serviceKey: string) {
    this.db = createClient(url, serviceKey, { auth: { persistSession: false } });
  }
  async schemaVersion() {
    const { data, error } = await this.db.from("fallon_schema_version").select("version").maybeSingle();
    if (error) throw error;
    return Number((data as any)?.version ?? 0);
  }
  async putReceipt(r: SponsorReceipt) {
    const { error } = await this.db.from("sponsor_receipts").upsert({ signature: r.signature, sponsor: r.sponsor, clinic: r.clinic, service: r.service, amount: r.amount, fee: r.fee, leaf_index: r.leafIndex, ts: new Date(r.ts * 1000).toISOString(), record: r });
    if (error) throw error;
  }
  async listReceipts(sponsor: string) {
    const { data } = await this.db.from("sponsor_receipts").select("record").eq("sponsor", sponsor).order("leaf_index", { ascending: false });
    return (data ?? []).map((d: any) => d.record as SponsorReceipt);
  }
  /** Inserting here is what Supabase Realtime pushes to the sponsor dashboard (publication on sponsor_notifications). */
  async putNotification(n: SponsorNotification) {
    const { error, data } = await this.db.from("sponsor_notifications").upsert({ id: n.id, sponsor: n.sponsor, kind: n.kind, severity: n.severity, title: n.title, body: n.body, data: n.data ?? {}, signature: n.signature ?? null, ts: new Date(n.ts * 1000).toISOString() }, { onConflict: "id", ignoreDuplicates: true }).select("id");
    if (error) throw error;
    return (data ?? []).length > 0;
  }
  async putReceipts(rs: SponsorReceipt[]) {
    if (!rs.length) return;
    const { error } = await this.db.from("sponsor_receipts").upsert(rs.map((r) => ({ signature: r.signature, sponsor: r.sponsor, clinic: r.clinic, service: r.service, amount: r.amount, fee: r.fee, leaf_index: r.leafIndex, ts: new Date(r.ts * 1000).toISOString(), record: r })));
    if (error) throw error;
  }
  async putNotifications(ns: SponsorNotification[]) {
    if (!ns.length) return 0;
    const uniq = [...new Map(ns.map((n) => [n.id, n])).values()];
    const { error, data } = await this.db.from("sponsor_notifications").upsert(uniq.map((n) => ({ id: n.id, sponsor: n.sponsor, kind: n.kind, severity: n.severity, title: n.title, body: n.body, data: n.data ?? {}, signature: n.signature ?? null, ts: new Date(n.ts * 1000).toISOString() })), { onConflict: "id", ignoreDuplicates: true }).select("id");
    if (error) throw error;
    return (data ?? []).length;
  }
  async listNotifications(sponsor: string, limit = 100) {
    const { data } = await this.db.from("sponsor_notifications").select("*").eq("sponsor", sponsor).order("ts", { ascending: false }).limit(limit);
    return (data ?? []).map((d: any) => ({ id: d.id, sponsor: d.sponsor, kind: d.kind, severity: d.severity, title: d.title, body: d.body, data: d.data, signature: d.signature ?? undefined, ts: Math.floor(new Date(d.ts).getTime() / 1000), read: d.read }));
  }
  async putOpsReceipt(r: OpsReceipt) {
    const { error } = await this.db.from("ops_receipts").upsert({ id: r.id, tool: r.tool, amount: r.amount, signature: r.signature, ts: new Date(r.ts * 1000).toISOString(), record: r });
    if (error) throw error;
  }
  async listOpsReceipts(limit = 100) {
    const { data } = await this.db.from("ops_receipts").select("record").order("ts", { ascending: false }).limit(limit);
    return (data ?? []).map((d: any) => d.record as OpsReceipt);
  }
  async getCursor(k: string) {
    const { data } = await this.db.from("cursors").select("value").eq("key", k).maybeSingle();
    return (data?.value as string) ?? null;
  }
  async setCursor(k: string, v: string) { await this.db.from("cursors").upsert({ key: k, value: v }); }
  async putRun(r: RunRecord) {
    const { error } = await this.db.from("runs").upsert({ id: r.id, enrollment: r.enrollment, state: r.state, record: r, tx_sig: r.txSig ?? null, decision_digest: r.decisionDigest });
    if (error) throw error;
  }
  async getRun(id: string) {
    const { data } = await this.db.from("runs").select("record").eq("id", id).maybeSingle();
    return (data?.record as RunRecord) ?? null;
  }
  async listRuns(limit = 500) {
    const { data } = await this.db.from("runs").select("record").order("created_at", { ascending: false }).limit(limit);
    return (data ?? []).map((d: any) => d.record as RunRecord);
  }
  async putShare(s: ShareRecord) {
    const { error } = await this.db.from("approvals").upsert({ id: s.id, enrollment: s.enrollment, clinic: s.clinic, share_scope_hash: s.shareScopeHash, record: s, released: s.released, revoked: s.revoked, expires_at: new Date(s.scope.expiresAt * 1000).toISOString() });
    if (error) throw error;
  }
  async getShare(id: string) {
    const { data } = await this.db.from("approvals").select("record").eq("id", id).maybeSingle();
    return (data?.record as ShareRecord) ?? null;
  }
  async listShares(f: { clinic?: string; enrollment?: string }) {
    let q = this.db.from("approvals").select("record");
    if (f.clinic) q = q.eq("clinic", f.clinic);
    if (f.enrollment) q = q.eq("enrollment", f.enrollment);
    const { data } = await q;
    return (data ?? []).map((d: any) => d.record as ShareRecord);
  }
  async putDoc<T>(kind: DocKind, id: string, value: T) {
    const { error } = await this.db.from("console_docs").upsert({ kind, id, data: value, updated_at: new Date().toISOString() });
    if (error) throw error;
  }
  async getDoc<T>(kind: DocKind, id: string) {
    const { data } = await this.db.from("console_docs").select("data").eq("kind", kind).eq("id", id).maybeSingle();
    return (data?.data as T) ?? null;
  }
  async listDocs<T>(kind: DocKind) {
    const { data } = await this.db.from("console_docs").select("data").eq("kind", kind);
    return (data ?? []).map((d: any) => d.data as T);
  }
}
