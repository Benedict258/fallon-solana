import { serverEnv } from "../env";
import { MemoryStore } from "./memory";
import { SupabaseStore } from "./supabase";
import type { Store } from "./types";
export type { Store, RunRecord, ShareRecord, SponsorReceipt, SponsorNotification, NotificationKind, OpsReceipt } from "./types";

let store: Store | null = null;
export function getStore(): Store {
  if (store) return store;
  const e = serverEnv();
  store = e.supabaseUrl && e.supabaseServiceKey ? new SupabaseStore(e.supabaseUrl, e.supabaseServiceKey) : new MemoryStore();
  return store;
}
