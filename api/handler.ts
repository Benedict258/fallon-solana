/** Vercel serverless entry: every /api/* request goes through the same framework-agnostic router. */
import type { VercelRequest, VercelResponse } from "@vercel/node";
import { handle } from "../server/routes";
import { corsHeaders } from "../server/cors";

export const config = { maxDuration: 60 };

export default async function handler(req: VercelRequest, res: VercelResponse) {
  for (const [k, v] of Object.entries(corsHeaders(req.headers.origin as string | undefined))) res.setHeader(k, v);
  if (req.method === "OPTIONS") { res.status(204).end(); return; } // preflight: no guard, no rate-limit hit
  const url = new URL(req.url ?? "/", "http://x");
  const out = await handle({ method: req.method ?? "GET", path: url.pathname, query: Object.fromEntries(url.searchParams), body: req.body ?? {}, headers: req.headers as Record<string, string> });
  const j: any = out.json;
  if (j && typeof j === "object" && "__raw" in j) { res.status(out.status).setHeader("content-type", j.contentType); res.setHeader("content-disposition", `attachment; filename="${j.filename}"`); res.send(j.__raw); return; }
  if (j?.retryAfterSec) res.setHeader("Retry-After", String(j.retryAfterSec));
  res.status(out.status).setHeader("content-type", "application/json");
  res.send(JSON.stringify(out.json, (_k, v) => (typeof v === "bigint" ? v.toString() : v)));
}
