import { createClient, SupabaseClient } from "@supabase/supabase-js";
import type { RunRecord, ShareRecord, Store } from "./types";

/** Supabase-backed store. Schema: supabase/schema.sql. Uses the service-role key server-side only. */
export class SupabaseStore implements Store {
  name = "supabase";
  private db: SupabaseClient;
  constructor(url: string, serviceKey: string) {
    this.db = createClient(url, serviceKey, { auth: { persistSession: false } });
  }
  async putRun(r: RunRecord) {
    const { error } = await this.db.from("runs").upsert({ id: r.id, enrollment: r.enrollment, state: r.state, record: r, tx_sig: r.txSig ?? null, decision_digest: r.decisionDigest });
    if (error) throw error;
  }
  async getRun(id: string) {
    const { data } = await this.db.from("runs").select("record").eq("id", id).maybeSingle();
    return (data?.record as RunRecord) ?? null;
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
}
