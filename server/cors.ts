/**
 * CORS for the public API, so separately hosted frontends (Lovable, Claude Design, Vercel previews,
 * localhost) can call it from the browser. Admin stays same-origin: x-fallon-admin-token is never in
 * Access-Control-Allow-Headers, and the guard rejects admin routes from a foreign Origin (see guard.ts).
 */
const ALLOWED: RegExp[] = [
  /^https:\/\/[a-z0-9-]+(\.[a-z0-9-]+)*\.lovable\.app$/i,
  /^https:\/\/[a-z0-9-]+(\.[a-z0-9-]+)*\.lovableproject\.com$/i,
  /^https:\/\/[a-z0-9-]+(\.[a-z0-9-]+)*\.vercel\.app$/i, // includes fallon-solana.vercel.app
  /^http:\/\/(localhost|127\.0\.0\.1)(:\d{1,5})?$/i,
];
export const SELF_ORIGINS = ["https://fallon-solana.vercel.app"];
export function originAllowed(origin: string | undefined) {
  return !!origin && (SELF_ORIGINS.includes(origin) || ALLOWED.some((r) => r.test(origin)));
}
/** True when the request carries an Origin that is not this deployment (Host header or the production domain). */
export function isCrossOrigin(headers: Record<string, string | string[] | undefined>) {
  const origin = String(headers.origin ?? "");
  if (!origin) return false; // non-browser clients (curl, server-to-server)
  const host = String(headers["x-forwarded-host"] ?? headers.host ?? "");
  try { const o = new URL(origin); return !(o.host === host || SELF_ORIGINS.includes(o.origin)); } catch { return true; }
}
/** Headers to add to every /api response (empty for disallowed or absent origins). */
export function corsHeaders(origin: string | undefined): Record<string, string> {
  const base = { Vary: "Origin" };
  if (!originAllowed(origin)) return base;
  return {
    ...base,
    "Access-Control-Allow-Origin": origin!,
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Authorization, X-Fallon-Pool",
    "Access-Control-Expose-Headers": "Content-Disposition, Retry-After",
    "Access-Control-Max-Age": "600",
  };
}
