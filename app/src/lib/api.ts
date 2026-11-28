/** Typed client for the same-origin Fallon API. The presenter key (demo admin token) is typed in at
 * runtime by the presenter, kept in this tab's sessionStorage only, and sent only on sponsor-admin calls. */
export class ApiError extends Error { status = 0; code?: string; retryAfterSec?: number; reasons?: string[] }
const PK = "fallon.presenterKey";
export const presenterKey = { get: () => sessionStorage.getItem(PK), set: (v: string) => (v ? sessionStorage.setItem(PK, v) : sessionStorage.removeItem(PK)) };
/** Which care pool calls are about. Members: the pool their invite code enrolled them in. Sponsors: the pool
 * they chose to view (their own wallet's pool, or the shared demo pool). Unset = the demo pool. */
const store = (k: string) => ({ get: () => localStorage.getItem(k), set: (v: string | null) => (v ? localStorage.setItem(k, v) : localStorage.removeItem(k)) });
export const pools = { member: store("fallon.pool.member"), sponsor: store("fallon.pool.sponsor") };
export function activePool() {
  const p = location.pathname;
  return p.startsWith("/sponsor") ? pools.sponsor.get() : p.startsWith("/app") ? pools.member.get() : null;
}
export async function api<T = any>(method: "GET" | "POST", path: string, body?: unknown, o: { admin?: boolean; pool?: string | null } = {}): Promise<T> {
  const headers: Record<string, string> = { "content-type": "application/json" };
  const pool = o.pool !== undefined ? o.pool : activePool();
  if (pool) headers["x-fallon-pool"] = pool;
  const k = presenterKey.get();
  if (o.admin && k) headers["x-fallon-admin-token"] = k;
  const r = await fetch(path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const ct = r.headers.get("content-type") ?? "";
  const j: any = ct.includes("json") ? await r.json() : await r.text();
  if (!r.ok) {
    const e = new ApiError(friendly(r.status, j));
    Object.assign(e, { status: r.status, code: j?.code, retryAfterSec: j?.retryAfterSec });
    throw e;
  }
  return j as T;
}
function friendly(status: number, j: any) {
  if (status === 429 || status === 503) return j?.error ?? "The demo is busy. Please try again in a minute.";
  return typeof j === "string" ? j : j?.error ?? "Something went wrong.";
}
export const get = <T = any>(p: string, o?: { pool?: string | null }) => api<T>("GET", p, undefined, o);
export const post = <T = any>(p: string, b: unknown = {}, o?: { admin?: boolean; pool?: string | null }) => api<T>("POST", p, b, o);
