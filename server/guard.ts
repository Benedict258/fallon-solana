/**
 * Demo guard for the public deployment: per-IP rate limits on every write/spend route, global daily
 * caps on enrolments and agent runs, a SOL floor on spend routes, and an admin token for admin-ish
 * routes. Counters are in-process (per serverless instance); good enough to stop casual abuse of a
 * devnet demo, not a security boundary. Read-only routes are never guarded.
 */
import { timingSafeEqual } from "crypto";
import { chain } from "./env";
import { isCrossOrigin } from "./cors";

type Rule = { cls: string; perIpPerHour: number; dailyCapEnv?: string; dailyCapDefault?: number; spends?: boolean; admin?: boolean };
const num = (k: string, d: number) => { const v = Number(process.env[k]); return Number.isFinite(v) && v > 0 ? v : d; };

/** "METHOD /pattern" -> rule. Anything not listed is unguarded (reads, secret-protected cron/webhook). */
export const RULES: Record<string, Rule> = {
  // beneficiary + agent (spend agent SOL / pool funds)
  "POST /api/enroll/redeem": { cls: "enrol", perIpPerHour: 10, dailyCapEnv: "FALLON_DAILY_ENROL_CAP", dailyCapDefault: 150, spends: true },
  "POST /api/agent/run": { cls: "agent_run", perIpPerHour: 20, dailyCapEnv: "FALLON_DAILY_AGENT_RUN_CAP", dailyCapDefault: 400, spends: true },
  "POST /api/agent/approve": { cls: "spend", perIpPerHour: 30, spends: true },
  "POST /api/agent/decline": { cls: "spend", perIpPerHour: 30, spends: true },
  "POST /api/relay/submit": { cls: "spend", perIpPerHour: 30, spends: true },
  "POST /api/relay/build": { cls: "write", perIpPerHour: 60 },
  "POST /api/share/release": { cls: "spend", perIpPerHour: 30 },
  "POST /api/share/revoke": { cls: "write", perIpPerHour: 30 },
  "POST /api/reservations/sweep": { cls: "sweep", perIpPerHour: 6, spends: true },
  "POST /api/audit/run": { cls: "audit", perIpPerHour: 6, spends: true },
  "POST /api/ingest/firecrawl": { cls: "firecrawl", perIpPerHour: 5, spends: true },
  "POST /api/insights": { cls: "llm", perIpPerHour: 30 },
  "POST /api/ratings": { cls: "rating", perIpPerHour: 20 },
  "POST /api/maternal/check": { cls: "write", perIpPerHour: 60 },
  "POST /api/clinic/:id/quote": { cls: "write", perIpPerHour: 60 },
  "POST /api/demo/carekey": { cls: "write", perIpPerHour: 30 },
  "POST /api/sponsor/treasury/submit": { cls: "spend", perIpPerHour: 10, spends: true },
  // console writes
  "POST /api/partner/invites": { cls: "invites", perIpPerHour: 10 },
  "POST /api/partner/invites/:code/revoke": { cls: "invites", perIpPerHour: 20 },
  "POST /api/clinic/register": { cls: "clinic_register", perIpPerHour: 3 },
  "POST /api/clinic/:id/rules": { cls: "write", perIpPerHour: 20 },
  // admin-ish (header x-fallon-admin-token)
  "POST /api/sponsor/clinic/approve": { cls: "admin", perIpPerHour: 10, spends: true, admin: true },
  "POST /api/sponsor/setup": { cls: "admin", perIpPerHour: 10, spends: true, admin: true },
  "POST /api/sponsor/pause": { cls: "admin", perIpPerHour: 10, spends: true, admin: true },
  "POST /api/sponsor/clinic": { cls: "admin", perIpPerHour: 10, spends: true, admin: true },
  "POST /api/sponsor/deposit": { cls: "admin", perIpPerHour: 10, spends: true, admin: true },
  "POST /api/sponsor/agent-policy": { cls: "admin", perIpPerHour: 10, spends: true, admin: true },
  "POST /api/sponsor/care-limits": { cls: "admin", perIpPerHour: 10, spends: true, admin: true },
  // Public demo top-up (no admin token): small, capped, rate-limited; adds test-USDC to the pool (funds committed to care).
  "POST /api/demo/topup": { cls: "demo_topup", perIpPerHour: 6, dailyCapEnv: "FALLON_DAILY_DEMO_TOPUP_CAP", dailyCapDefault: 40, spends: true },
  // Pollar sponsor path: devnet faucet into a Pollar wallet, and settling a Pollar-signed gift into the pool.
  "POST /api/pollar/faucet": { cls: "pollar_faucet", perIpPerHour: 6, dailyCapEnv: "FALLON_DAILY_POLLAR_FAUCET_CAP", dailyCapDefault: 60, spends: true },
  "POST /api/pollar/settle": { cls: "pollar_settle", perIpPerHour: 20, spends: true },
  // Sponsor-owned pools: devnet faucet (test-USDC + a small SOL drip) and wallet-signed relays.
  "POST /api/wallet/faucet": { cls: "wallet_faucet", perIpPerHour: 8, dailyCapEnv: "FALLON_DAILY_WALLET_FAUCET_CAP", dailyCapDefault: 80, spends: true },
  "POST /api/pools/build-create": { cls: "pool_build", perIpPerHour: 20 },
  "POST /api/pools/build-fund": { cls: "pool_build", perIpPerHour: 60 },
  "POST /api/pools/build-pause": { cls: "pool_build", perIpPerHour: 30 },
  "POST /api/pools/submit-create": { cls: "pool_submit", perIpPerHour: 10 },
  "POST /api/pools/submit": { cls: "pool_submit", perIpPerHour: 60 },
  "POST /api/pools/invites": { cls: "pool_invites", perIpPerHour: 30 },
  "POST /api/pools/invites/new": { cls: "pool_invites", perIpPerHour: 10 },
  "POST /api/demo/treasury/sign-topup": { cls: "admin", perIpPerHour: 10, spends: true, admin: true },
  "POST /api/demo/heal": { cls: "admin", perIpPerHour: 10, spends: true, admin: true },
};

const hits = new Map<string, number[]>(); // `${cls}|${ip}` -> timestamps (ms)
const daily = new Map<string, { day: string; n: number }>();
let bal: { at: number; agent: number; funder: number } | null = null;

const err = (status: number, code: string, message: string, extra: Record<string, unknown> = {}) =>
  Object.assign(new Error(message), { status, extra: { code, ...extra } });

export function clientIp(h: Record<string, string | undefined> = {}) {
  return (h["x-real-ip"] ?? h["x-forwarded-for"]?.split(",")[0] ?? "local").trim();
}
function adminOk(h: Record<string, string | undefined> = {}) {
  const want = process.env.FALLON_DEMO_ADMIN_TOKEN;
  if (!want) return !process.env.VERCEL; // unset: open locally, closed on Vercel
  const got = h["x-fallon-admin-token"] ?? "";
  const a = Buffer.from(got), b = Buffer.from(want);
  return a.length === b.length && timingSafeEqual(a, b);
}
async function balances() {
  if (bal && Date.now() - bal.at < 20_000) return bal;
  const { conn, env } = chain();
  const [agent, funder] = await Promise.all([conn.getBalance(env.agent.publicKey), conn.getBalance(env.sponsorAuthority.publicKey)]);
  return (bal = { at: Date.now(), agent: agent / 1e9, funder: funder / 1e9 });
}
export const floors = () => ({ agentSol: num("FALLON_SOL_FLOOR_AGENT", 0.02), funderSol: num("FALLON_SOL_FLOOR_FUNDER", 0.005) });

/** Throws a friendly 403/429/503 error, or returns when the request may proceed. */
export async function guard(method: string, pattern: string, headers: Record<string, string | undefined> = {}) {
  if (process.env.FALLON_GUARD === "off") return;
  const rule = RULES[`${method} ${pattern}`];
  if (!rule) return;
  if (rule.admin && isCrossOrigin(headers))
    throw err(403, "admin_same_origin_only", "Sponsor-admin actions are only accepted from the Fallon console itself, not from other sites.", { route: pattern });
  if (rule.admin && !adminOk(headers))
    throw err(403, "admin_only", "This is a sponsor-admin action and is locked on the public demo. Send the demo admin token in the x-fallon-admin-token header.", { route: pattern });
  const ip = clientIp(headers);
  const now = Date.now();
  const key = `${rule.cls}|${ip}`;
  const recent = (hits.get(key) ?? []).filter((t) => now - t < 3600_000);
  if (recent.length >= rule.perIpPerHour) {
    const retryAfterSec = Math.ceil((recent[0] + 3600_000 - now) / 1000);
    throw err(429, "rate_limited", `Slow down: this demo allows ${rule.perIpPerHour} ${rule.cls.replace("_", " ")} requests per hour from one address. Try again in about ${Math.ceil(retryAfterSec / 60)} min.`, { limit: rule.perIpPerHour, window: "1h", retryAfterSec });
  }
  if (rule.dailyCapEnv) {
    const day = new Date().toISOString().slice(0, 10);
    const cap = num(rule.dailyCapEnv, rule.dailyCapDefault!);
    const d = daily.get(rule.cls);
    const n = d?.day === day ? d.n : 0;
    if (n >= cap) throw err(429, "daily_cap", `The demo has reached today's limit of ${cap} ${rule.cls === "enrol" ? "enrolments" : rule.cls === "demo_topup" ? "demo top-ups" : "agent runs"}. It resets at 00:00 UTC.`, { limit: cap, window: "1d (UTC)" });
    daily.set(rule.cls, { day, n: n + 1 });
  }
  if (rule.spends) {
    const f = floors();
    const b = await balances().catch(() => null);
    if (b && (b.agent < f.agentSol || b.funder < f.funderSol))
      throw err(503, "sol_floor", "The demo wallets are low on devnet SOL, so actions that spend are paused. Reading pages still works.", { floors: f, balances: { agentSol: +b.agent.toFixed(4), funderSol: +b.funder.toFixed(4) } });
  }
  recent.push(now);
  hits.set(key, recent);
}
export function guardStatus() {
  return { adminTokenConfigured: !!process.env.FALLON_DEMO_ADMIN_TOKEN, floors: floors(), dailyCaps: { enrol: num("FALLON_DAILY_ENROL_CAP", 150), agentRuns: num("FALLON_DAILY_AGENT_RUN_CAP", 400) }, scope: "per serverless instance", guarded: Object.keys(RULES) };
}
