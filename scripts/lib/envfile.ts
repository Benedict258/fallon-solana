/** Tiny .env reader/writer (no dependency). Scripts and the local dev server load ENV_FILE (default .env.local). */
import { existsSync, readFileSync, writeFileSync } from "fs";
import { resolve } from "path";

export const envPath = () => resolve(process.cwd(), process.env.ENV_FILE ?? ".env.local");
export function readEnvFile(path = envPath()): Record<string, string> {
  if (!existsSync(path)) return {};
  const out: Record<string, string> = {};
  for (const line of readFileSync(path, "utf8").split("\n")) {
    const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/.exec(line);
    if (!m) continue;
    let v = m[2];
    if ((v.startsWith("'") && v.endsWith("'")) || (v.startsWith('"') && v.endsWith('"'))) v = v.slice(1, -1);
    out[m[1]] = v;
  }
  return out;
}
/** Loads the file into process.env without overriding variables already set in the shell. */
export function loadEnv(path = envPath()) {
  for (const [k, v] of Object.entries(readEnvFile(path))) if (process.env[k] === undefined) process.env[k] = v;
}
export function upsertEnv(vars: Record<string, string>, path = envPath()) {
  const cur = existsSync(path) ? readFileSync(path, "utf8").split("\n") : [];
  const seen = new Set<string>();
  const next = cur.map((l) => {
    const m = /^\s*([A-Z0-9_]+)\s*=/.exec(l);
    if (m && m[1] in vars) { seen.add(m[1]); return `${m[1]}='${vars[m[1]]}'`; }
    return l;
  });
  for (const [k, v] of Object.entries(vars)) if (!seen.has(k)) next.push(`${k}='${v}'`);
  writeFileSync(path, next.join("\n").replace(/^\n+/, "") + "\n", { mode: 0o600 });
}
