/** Vercel serverless entry: every /api/* request goes through the same framework-agnostic router. */
import type { VercelRequest, VercelResponse } from "@vercel/node";
import { handle } from "../server/routes";

export const config = { maxDuration: 60 };

export default async function handler(req: VercelRequest, res: VercelResponse) {
  const url = new URL(req.url ?? "/", "http://x");
  const out = await handle({ method: req.method ?? "GET", path: url.pathname, query: Object.fromEntries(url.searchParams), body: req.body ?? {} });
  res.status(out.status).setHeader("content-type", "application/json");
  res.send(JSON.stringify(out.json, (_k, v) => (typeof v === "bigint" ? v.toString() : v)));
}
