/**
 * Live sponsor notifications. Uses ONLY the public Supabase URL + publishable key (VITE_*); the
 * server's secret key never reaches the browser. Rows are written by the server (indexer, audit,
 * treasury); Supabase Realtime pushes each INSERT on public.sponsor_notifications. If Realtime is not
 * configured or the channel fails, the caller falls back to polling the API.
 */
import { createClient, type SupabaseClient } from "@supabase/supabase-js";

const URL = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const KEY = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY as string | undefined;
let sb: SupabaseClient | null = null;
export const realtimeConfigured = !!(URL && KEY);
function client() {
  if (!realtimeConfigured) return null;
  sb ??= createClient(URL!, KEY!, { auth: { persistSession: false, autoRefreshToken: false } });
  return sb;
}

export interface LiveNotification { id: string; sponsor: string; kind: string; severity: string; title: string; body: string; data?: unknown; signature?: string; ts: number }
export type LiveStatus = "connecting" | "live" | "unavailable";
const fromRow = (r: any): LiveNotification => ({ id: r.id, sponsor: r.sponsor, kind: r.kind, severity: r.severity, title: r.title, body: r.body, data: r.data, signature: r.signature ?? undefined, ts: Math.floor(new Date(r.ts).getTime() / 1000) });

/** Subscribe to new notifications for one sponsor. Returns an unsubscribe function. */
export function subscribeNotifications(sponsor: string, onInsert: (n: LiveNotification) => void, onStatus: (s: LiveStatus) => void): () => void {
  const c = client();
  if (!c) { onStatus("unavailable"); return () => {}; }
  onStatus("connecting");
  const ch = c.channel(`sponsor-notifications-${sponsor}`)
    .on("postgres_changes", { event: "INSERT", schema: "public", table: "sponsor_notifications", filter: `sponsor=eq.${sponsor}` }, (p) => onInsert(fromRow(p.new)))
    .subscribe((status) => {
      if (status === "SUBSCRIBED") onStatus("live");
      else if (status === "CHANNEL_ERROR" || status === "TIMED_OUT" || status === "CLOSED") onStatus("unavailable");
    });
  return () => { c.removeChannel(ch); };
}
