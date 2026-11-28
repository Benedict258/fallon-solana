/** Thin typed client for the Fallon HTTP API (see README "API"). The redesigned frontend can reuse this as-is. */
export async function api<T = any>(method: "GET" | "POST", path: string, body?: unknown): Promise<T> {
  const r = await fetch(path, { method, headers: { "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
  const ct = r.headers.get("content-type") ?? "";
  const j: any = ct.includes("json") ? await r.json() : await r.text();
  if (!r.ok) throw new Error(typeof j === "string" ? j : j.error ?? r.statusText);
  return j as T;
}
export const get = <T = any>(p: string) => api<T>("GET", p);
export const post = <T = any>(p: string, b: unknown = {}) => api<T>("POST", p, b);
