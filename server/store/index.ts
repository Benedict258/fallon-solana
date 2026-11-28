import { serverEnv } from "../env";
import { MemoryStore } from "./memory";
import { SupabaseStore } from "./supabase";
import type { Store } from "./types";
export type { Store, RunRecord, ShareRecord, SponsorReceipt, SponsorNotification, NotificationKind, OpsReceipt, DocKind } from "./types";

/**
 * Supabase when configured AND the schema is applied (checked via the fallon_schema_version view);
 * otherwise the in-memory store. Re-checks every 60s, so applying supabase/schema.sql switches
 * persistence over without a redeploy. Any Supabase error on a call falls back to memory for that call.
 */
const SCHEMA_VERSION = 3;
class HybridStore {
  private ready = false;
  private checkedAt = 0;
  private checking: Promise<boolean> | null = null;
  constructor(private sb: SupabaseStore, private mem: MemoryStore) {}
  get name() { return this.ready ? "supabase" : "memory (supabase schema not applied yet)"; }
  async isReady() {
    if (this.ready || Date.now() - this.checkedAt < 60_000) return this.ready;
    this.checking ??= this.sb.schemaVersion().then((v) => (this.ready = v >= SCHEMA_VERSION)).catch(() => false).finally(() => { this.checkedAt = Date.now(); this.checking = null; });
    return this.checking;
  }
  status() { return { backend: this.ready ? "supabase" : "memory", supabaseConfigured: true, schemaApplied: this.ready, lastCheck: this.checkedAt || null }; }
}
let store: Store | null = null;
let hybrid: HybridStore | null = null;
export function getStore(): Store {
  if (store) return store;
  const e = serverEnv();
  if (!(e.supabaseUrl && e.supabaseServiceKey)) return (store = new MemoryStore());
  const sb = new SupabaseStore(e.supabaseUrl, e.supabaseServiceKey), mem = new MemoryStore();
  const h = (hybrid = new HybridStore(sb, mem));
  store = new Proxy({} as Store, {
    get(_t, prop: string) {
      if (prop === "name") return h.name;
      const memFn = (mem as any)[prop];
      if (typeof memFn !== "function") return (mem as any)[prop];
      return async (...args: unknown[]) => {
        if (await h.isReady()) {
          try { return await (sb as any)[prop](...args); }
          catch (err: any) { console.warn(`[store] supabase ${prop} failed, using memory: ${String(err?.message ?? err).slice(0, 160)}`); }
        }
        return memFn.apply(mem, args);
      };
    },
  });
  return store;
}
export async function storeStatus() {
  const s = getStore();
  if (!hybrid) return { backend: s.name, supabaseConfigured: false, schemaApplied: false };
  await hybrid.isReady();
  return hybrid.status();
}
