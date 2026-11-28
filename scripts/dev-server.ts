/** Local API server: mounts server/routes.ts on http://localhost:$PORT (default 8787). Vite proxies /api here. */
import { createServer, type Server } from "http";
import { loadEnv } from "./lib/envfile";
import { corsHeaders } from "../server/cors";

export async function startServer(port = Number(process.env.PORT ?? 8787)): Promise<Server> {
  loadEnv();
  const { handle, routeList } = await import("../server/routes");
  const srv = createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", "http://x");
    for (const [k, v] of Object.entries(corsHeaders(req.headers.origin))) res.setHeader(k, v);
    if (req.method === "OPTIONS") { res.writeHead(204).end(); return; }
    let raw = "";
    for await (const ch of req) raw += ch;
    let body: unknown = {};
    try { body = raw ? JSON.parse(raw) : {}; } catch { res.writeHead(400, { "content-type": "application/json" }).end('{"error":"invalid json"}'); return; }
    const out = await handle({ method: req.method ?? "GET", path: url.pathname, query: Object.fromEntries(url.searchParams), body, headers: req.headers as Record<string, string> });
    const j: any = out.json;
    if (j && typeof j === "object" && "__raw" in j) { res.writeHead(out.status, { "content-type": j.contentType, "content-disposition": `attachment; filename="${j.filename}"` }).end(j.__raw); return; }
    res.writeHead(out.status, { "content-type": "application/json" }).end(JSON.stringify(out.json, (_k, v) => (typeof v === "bigint" ? v.toString() : v)));
  });
  await new Promise<void>((r) => srv.listen(port, r));
  if (!process.env.QUIET) console.log(`Fallon API on http://localhost:${port}\n  ${routeList().join("\n  ")}`);
  return srv;
}
if (process.argv[1]?.endsWith("dev-server.ts")) startServer();
