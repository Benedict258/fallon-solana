/**
 * Deterministic, on-device cycle rules. These decide whether a check-up is worth suggesting.
 * No LLM is involved in this decision. Thresholds follow common clinical guidance on abnormal
 * uterine bleeding and amenorrhoea (ACOG patient FAQs). This is NOT a diagnosis.
 */
export interface PeriodEntry { start: string; end?: string } // ISO dates (YYYY-MM-DD)
export interface SymptomEntry { date: string; symptoms: string[]; bleeding?: "none" | "spotting" | "light" | "medium" | "heavy" }
export interface CycleContext { pregnantOrBreastfeeding?: boolean; today?: string }

export type FlagCode =
  | "short_cycles"
  | "long_cycles"
  | "long_period"
  | "no_period_90d"
  | "intermenstrual_bleeding"
  | "emergency";

export interface Flag { code: FlagCode; label: string; evidence: string; suggestedService: "consultation" | "lab_test" | "imaging" }

export interface CycleSummary {
  /** Derived numbers only. This, not the raw log, is all an AI ever sees (and only with consent). */
  cycleLengths: number[];
  periodLengths: number[];
  avgCycle: number | null;
  nextPeriodEstimate: string | null;
  nextPeriodWindowDays: number | null;
  fertileWindowEstimate: { from: string; to: string } | null;
  daysSinceLastPeriod: number | null;
  selectedSymptoms: string[];
  flags: Flag[];
  emergency: boolean;
}

const DAY = 86_400_000;
const d = (s: string) => new Date(s + "T00:00:00Z").getTime();
const iso = (t: number) => new Date(t).toISOString().slice(0, 10);
const EMERGENCY = ["fainting", "soaking_pad_hourly", "severe_sudden_pain", "pregnancy_with_bleeding_and_pain"];

export function summarize(periods: PeriodEntry[], symptoms: SymptomEntry[] = [], ctx: CycleContext = {}): CycleSummary {
  const today = d(ctx.today ?? iso(Date.now()));
  const ps = [...periods].sort((a, b) => d(a.start) - d(b.start));
  const cycleLengths: number[] = [];
  for (let i = 1; i < ps.length; i++) cycleLengths.push(Math.round((d(ps[i].start) - d(ps[i - 1].start)) / DAY));
  const periodLengths = ps.filter((p) => p.end).map((p) => Math.round((d(p.end!) - d(p.start)) / DAY) + 1);
  const recent = cycleLengths.slice(-6);
  const avg = recent.length ? Math.round(recent.reduce((a, b) => a + b, 0) / recent.length) : null;
  const spread = recent.length > 1 ? Math.max(...recent) - Math.min(...recent) : null;
  const last = ps.length ? d(ps[ps.length - 1].start) : null;
  const next = last != null && avg ? last + avg * DAY : null;
  const flags: Flag[] = [];

  const short = cycleLengths.filter((c) => c < 21);
  const long = cycleLengths.filter((c) => c > 35);
  if (short.length >= 2) flags.push({ code: "short_cycles", label: "Cycles shorter than 21 days", evidence: `${short.length} of ${cycleLengths.length} cycles: ${short.join(", ")} days`, suggestedService: "consultation" });
  if (long.length >= 2) flags.push({ code: "long_cycles", label: "Cycles longer than 35 days", evidence: `${long.length} of ${cycleLengths.length} cycles: ${long.join(", ")} days`, suggestedService: "consultation" });
  const longP = periodLengths.filter((p) => p > 7);
  if (longP.length >= 1) flags.push({ code: "long_period", label: "Bleeding longer than 7 days", evidence: `period lengths: ${longP.join(", ")} days`, suggestedService: "consultation" });
  const since = last != null ? Math.round((today - last) / DAY) : null;
  if (since != null && since > 90 && !ctx.pregnantOrBreastfeeding) flags.push({ code: "no_period_90d", label: "No period for over 3 months", evidence: `${since} days since last period start`, suggestedService: "consultation" });
  const inPeriod = (t: number) => ps.some((p) => t >= d(p.start) && t <= d(p.end ?? iso(d(p.start) + 7 * DAY)));
  const between = symptoms.filter((s) => s.bleeding && s.bleeding !== "none" && !inPeriod(d(s.date)));
  if (between.length >= 2) flags.push({ code: "intermenstrual_bleeding", label: "Bleeding between periods", evidence: `${between.length} days logged`, suggestedService: "consultation" });
  const emergency = symptoms.some((s) => s.symptoms.some((x) => EMERGENCY.includes(x)));
  if (emergency) flags.unshift({ code: "emergency", label: "Possible emergency symptoms", evidence: "seek urgent in-person care now", suggestedService: "consultation" });

  const selectedSymptoms = [...new Set(symptoms.flatMap((s) => s.symptoms))].filter((x) => !EMERGENCY.includes(x)).slice(0, 12);
  return {
    cycleLengths,
    periodLengths,
    avgCycle: avg,
    nextPeriodEstimate: next ? iso(next) : null,
    nextPeriodWindowDays: spread != null ? Math.max(2, Math.ceil(spread / 2)) : null,
    // Rough calendar estimate only (ovulation ~14 days before next period). Not contraception.
    fertileWindowEstimate: next ? { from: iso(next - 19 * DAY), to: iso(next - 13 * DAY) } : null,
    daysSinceLastPeriod: since,
    selectedSymptoms,
    flags,
    emergency,
  };
}

/** Is a payment-eligible check-up warranted? Emergencies never route to payments. */
export function checkupWarranted(s: CycleSummary): { warranted: boolean; reason: string } {
  if (s.emergency) return { warranted: false, reason: "emergency: seek urgent in-person care; the agent will not run a payment flow" };
  const f = s.flags.filter((x) => x.code !== "emergency");
  return f.length ? { warranted: true, reason: f.map((x) => x.label).join("; ") } : { warranted: false, reason: "no pattern that meets check-up thresholds" };
}
