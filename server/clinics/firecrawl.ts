/**
 * Firecrawl directory builder + price guard input.
 * POST https://api.firecrawl.dev/v2/scrape with a JSON-schema format returns structured clinic data.
 * Scraped text is UNTRUSTED: the schema constrains it, numbers are validated, and it can never set a
 * payment destination (destinations come only from the on-chain registry + clinic-signed quotes).
 */
import type { DirectoryEntry } from "./types";

export const CLINIC_SCHEMA = {
  type: "object",
  properties: {
    name: { type: "string" },
    address: { type: "string" },
    city: { type: "string" },
    country: { type: "string" },
    phone: { type: "string" },
    services: {
      type: "array",
      items: {
        type: "object",
        properties: {
          name: { type: "string" },
          class: { type: "string", enum: ["consultation", "diagnostics", "follow_up", "supplies", "other"] },
          price_amount: { type: "number" },
          currency: { type: "string" },
        },
        required: ["name"],
      },
    },
    opening_hours: { type: "string" },
    languages: { type: "array", items: { type: "string" } },
    licence_claim_text: { type: "string" },
  },
  required: ["name"],
};

const PROMPT =
  "Extract this health facility's name, address, city, country, phone, languages, opening hours, any licence/registration claim text, and the list of services with prices. Map each service to a class: consultation (doctor/gynaecology visit), diagnostics (lab tests, ultrasound, scans), follow_up (review visit), supplies (medication, menstrual products) or other. Only include prices that appear on the page.";

export interface FirecrawlCandidate {
  sourceUrl: string;
  extracted: any;
  normalized: Omit<DirectoryEntry, "id" | "lat" | "lng"> & { currencyNote: string };
  warnings: string[];
}

export async function firecrawlExtract(url: string, apiKey: string, fxToUsd: Record<string, number> = {}): Promise<FirecrawlCandidate> {
  if (!/^https?:\/\//.test(url)) throw new Error("url must be http(s)");
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 45_000);
  const res = await fetch("https://api.firecrawl.dev/v2/scrape", {
    method: "POST",
    headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
    body: JSON.stringify({ url, onlyMainContent: true, formats: [{ type: "json", schema: CLINIC_SCHEMA, prompt: PROMPT }] }),
    signal: ctrl.signal,
  }).finally(() => clearTimeout(t));
  const body: any = await res.json().catch(() => ({}));
  if (!res.ok || body?.success === false) throw new Error(`firecrawl ${res.status}: ${body?.error ?? "scrape failed"}`);
  const j = body?.data?.json ?? {};
  const warnings: string[] = [];
  const listPrices: Record<string, [number, number]> = {};
  const services = new Set<string>();
  for (const s of Array.isArray(j.services) ? j.services : []) {
    const cls = ["consultation", "diagnostics", "follow_up", "supplies"].includes(s?.class) ? s.class : null;
    if (!cls) continue;
    services.add(cls);
    const amt = Number(s.price_amount);
    if (!Number.isFinite(amt) || amt <= 0 || amt > 10_000_000) continue;
    const cur = String(s.currency ?? "USD").toUpperCase();
    const rate = cur === "USD" ? 1 : fxToUsd[cur];
    if (!rate) { warnings.push(`price in ${cur} not converted (no rate supplied)`); continue; }
    const usd = Math.round(amt * rate * 100) / 100;
    const cur2 = listPrices[cls];
    listPrices[cls] = cur2 ? [Math.min(cur2[0], usd), Math.max(cur2[1], usd)] : [usd, usd];
  }
  if (!j.licence_claim_text) warnings.push("no licence claim found on page; verification must be done by the sponsor/issuer");
  return {
    sourceUrl: url,
    extracted: j,
    normalized: {
      name: String(j.name ?? "unknown").slice(0, 80),
      city: String(j.city ?? ""),
      country: String(j.country ?? ""),
      languages: Array.isArray(j.languages) ? j.languages.map(String).slice(0, 8) : [],
      services: [...services],
      listPrices,
      source: "firecrawl",
      sourceUrl: url,
      currencyNote: "prices converted to USD with caller-supplied rates; display and price-guard only",
    },
    warnings,
  };
}
