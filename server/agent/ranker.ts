/** Deterministic quote ranking (spec §2.4). Lower score is better. Weights are shown in the UI. */
export const RANKING_VERSION = "fallon-rank-v1:price0.5,distance0.3,wait0.2";
export const WEIGHTS = { price: 0.5, distance: 0.3, wait: 0.2 };

export interface Rankable { id: string; price: number; distanceKm: number; waitHours: number; slotStart: number }
export interface Ranked<T> { item: T; score: number; factors: { price: number; distance: number; wait: number } }

const norm = (v: number, min: number, max: number) => (max === min ? 0 : (v - min) / (max - min));

export function rank<T extends Rankable>(items: T[]): Ranked<T>[] {
  if (!items.length) return [];
  const mm = (k: keyof Rankable) => [Math.min(...items.map((i) => i[k] as number)), Math.max(...items.map((i) => i[k] as number))];
  const [pmin, pmax] = mm("price"), [dmin, dmax] = mm("distanceKm"), [wmin, wmax] = mm("waitHours");
  return items
    .map((item) => {
      const factors = { price: norm(item.price, pmin, pmax), distance: norm(item.distanceKm, dmin, dmax), wait: norm(item.waitHours, wmin, wmax) };
      const score = WEIGHTS.price * factors.price + WEIGHTS.distance * factors.distance + WEIGHTS.wait * factors.wait;
      return { item, score: Math.round(score * 1000) / 1000, factors };
    })
    .sort((a, b) => a.score - b.score || a.item.slotStart - b.item.slotStart || a.item.id.localeCompare(b.item.id));
}

export function haversineKm(a: { lat: number; lng: number }, b: { lat: number; lng: number }) {
  const R = 6371, toR = (x: number) => (x * Math.PI) / 180;
  const dLat = toR(b.lat - a.lat), dLng = toR(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toR(a.lat)) * Math.cos(toR(b.lat)) * Math.sin(dLng / 2) ** 2;
  return Math.round(2 * R * Math.asin(Math.sqrt(h)) * 10) / 10;
}

/** Firecrawl price guard: flag (never reject) quotes more than 2x the clinic's public median. */
export function priceCheck(priceUsd: number, range?: [number, number]): { status: "ok" | "high" | "unknown"; median?: number } {
  if (!range) return { status: "unknown" };
  const median = (range[0] + range[1]) / 2;
  return { status: priceUsd > 2 * median ? "high" : "ok", median };
}
