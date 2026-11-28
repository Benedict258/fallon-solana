/** Thin typed client for the Fallon HTTP API (see README "API"). The redesigned frontend can reuse this as-is. */
export async function api<T = any>(method: "GET" | "POST", path: string, body?: unknown): Promise<T> {
  const headers: Record<string, string> = { "content-type": "application/json" };
  const admin = localStorage.getItem("fallon.adminToken");
  if (admin && method === "POST") headers["x-fallon-admin-token"] = admin; // demo admin actions only
  const r = await fetch(path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const ct = r.headers.get("content-type") ?? "";
  const j: any = ct.includes("json") ? await r.json() : await r.text();
  if (!r.ok) throw Object.assign(new Error(typeof j === "string" ? j : j.error ?? r.statusText), { status: r.status, code: j?.code, retryAfterSec: j?.retryAfterSec });
  return j as T;
}
export const get = <T = any>(p: string) => api<T>("GET", p);
export const post = <T = any>(p: string, b: unknown = {}) => api<T>("POST", p, b);
export const setAdminToken = (t: string) => (t ? localStorage.setItem("fallon.adminToken", t) : localStorage.removeItem("fallon.adminToken"));
export const hasAdminToken = () => !!localStorage.getItem("fallon.adminToken");
