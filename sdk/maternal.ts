/**
 * Deterministic, conservative maternal and postnatal red-flag rules (on device). Based on widely
 * published warning signs (WHO postnatal care recommendations; AWHONN "POST-BIRTH" warning signs;
 * ACOG patient guidance). They only decide what to suggest: urgent care now, or a clinician visit.
 * This is NOT a diagnosis and never replaces a clinician. When in doubt the rules escalate.
 */
export type MaternalStage = "pregnant" | "postpartum" | "breastfeeding";
export interface MaternalCheckIn {
  stage: MaternalStage;
  /** weeks pregnant, or weeks since birth for postpartum/breastfeeding */
  weeks?: number;
  symptoms: MaternalSymptom[];
  temperatureC?: number;
  today?: string;
}
export type MaternalSymptom =
  | "heavy_bleeding" | "seizure" | "chest_pain" | "breathing_difficulty" | "thoughts_of_self_harm" | "fainting"
  | "severe_headache" | "vision_changes" | "swelling_face_hands" | "reduced_fetal_movement" | "fluid_leak" | "severe_abdominal_pain"
  | "calf_pain_swelling" | "fever" | "foul_discharge" | "wound_redness" | "breast_redness_pain" | "painful_urination"
  | "low_mood_2_weeks" | "feeding_difficulty" | "contraception_question" | "postnatal_check_due";

export interface MaternalFlag {
  code: string;
  severity: "emergency" | "soon" | "routine";
  careCategory: "maternal_postnatal" | "contraception";
  service: "consultation" | "diagnostics" | "follow_up";
  label: string;
  advice: string;
}

const SEE = "This is not a diagnosis. Please see a clinician";
const URGENT = "Go to the nearest emergency service or call your local emergency number now. Do not wait for an appointment.";

/** Emergency signs: the agent never books or pays for these; it points to urgent care. */
const EMERGENCY: Partial<Record<MaternalSymptom, string>> = {
  heavy_bleeding: "Heavy bleeding (soaking a pad in an hour or passing large clots)",
  seizure: "Seizure",
  chest_pain: "Chest pain",
  breathing_difficulty: "Trouble breathing",
  thoughts_of_self_harm: "Thoughts of hurting yourself or your baby",
  fainting: "Fainting or collapse",
};

export function maternalFlags(c: MaternalCheckIn): { flags: MaternalFlag[]; emergency: boolean; disclaimer: string } {
  const s = new Set(c.symptoms);
  const flags: MaternalFlag[] = [];
  const add = (f: MaternalFlag) => flags.push(f);
  const pregnant = c.stage === "pregnant";
  const fever = s.has("fever") || (c.temperatureC !== undefined && c.temperatureC >= 38);

  for (const [k, label] of Object.entries(EMERGENCY)) if (s.has(k as MaternalSymptom))
    add({ code: `maternal_emergency_${k}`, severity: "emergency", careCategory: "maternal_postnatal", service: "consultation", label, advice: URGENT });
  // Pre-eclampsia warning signs (pregnancy or up to 6 weeks after birth): escalate as emergency.
  if ((pregnant || (c.weeks ?? 0) <= 6) && (s.has("severe_headache") || s.has("vision_changes")))
    add({ code: "maternal_preeclampsia_signs", severity: "emergency", careCategory: "maternal_postnatal", service: "consultation", label: "Severe headache or vision changes", advice: URGENT });
  if (pregnant && (s.has("reduced_fetal_movement") || s.has("fluid_leak") || s.has("severe_abdominal_pain")))
    add({ code: "maternal_pregnancy_urgent", severity: "emergency", careCategory: "maternal_postnatal", service: "consultation", label: "Baby moving less, fluid leaking or severe belly pain", advice: URGENT });
  if (s.has("calf_pain_swelling"))
    add({ code: "maternal_clot_signs", severity: "emergency", careCategory: "maternal_postnatal", service: "consultation", label: "Painful, swollen calf", advice: URGENT });
  // Infection signs: same-day/soon clinician visit (fever with pregnancy escalates).
  if (fever && pregnant)
    add({ code: "maternal_fever_pregnancy", severity: "emergency", careCategory: "maternal_postnatal", service: "consultation", label: "Fever in pregnancy", advice: URGENT });
  else if (fever || s.has("foul_discharge") || s.has("wound_redness"))
    add({ code: "maternal_infection_signs", severity: "soon", careCategory: "maternal_postnatal", service: "consultation", label: "Possible infection signs (fever, bad-smelling discharge or a red wound)", advice: `${SEE} today or tomorrow.` });
  if (s.has("breast_redness_pain"))
    add({ code: "maternal_breast_pain", severity: "soon", careCategory: "maternal_postnatal", service: "consultation", label: "Red, painful breast", advice: `${SEE} soon, especially with fever.` });
  if (s.has("swelling_face_hands"))
    add({ code: "maternal_swelling", severity: "soon", careCategory: "maternal_postnatal", service: "diagnostics", label: "Swelling of face or hands", advice: `${SEE} soon to check blood pressure.` });
  if (s.has("painful_urination"))
    add({ code: "maternal_urinary", severity: "soon", careCategory: "maternal_postnatal", service: "consultation", label: "Pain when passing urine", advice: `${SEE} soon.` });
  if (s.has("low_mood_2_weeks"))
    add({ code: "maternal_low_mood", severity: "soon", careCategory: "maternal_postnatal", service: "consultation", label: "Low mood for 2 weeks or more", advice: `${SEE} soon. You deserve support; this is common and treatable.` });
  if (s.has("feeding_difficulty"))
    add({ code: "maternal_feeding_support", severity: "routine", careCategory: "maternal_postnatal", service: "consultation", label: "Breastfeeding difficulty", advice: `${SEE} or a trained feeding counsellor.` });
  if (s.has("postnatal_check_due") || (c.stage !== "pregnant" && c.weeks !== undefined && c.weeks >= 6 && c.weeks <= 8))
    add({ code: "maternal_postnatal_check", severity: "routine", careCategory: "maternal_postnatal", service: "follow_up", label: "Postnatal check (around 6 weeks)", advice: `${SEE} for your routine postnatal check.` });
  if (s.has("contraception_question"))
    add({ code: "contraception_counselling", severity: "routine", careCategory: "contraception", service: "consultation", label: "Contraception options", advice: `${SEE} to talk through options that suit you${c.stage === "breastfeeding" ? " while breastfeeding" : ""}.` });

  const emergency = flags.some((f) => f.severity === "emergency");
  return { flags: emergency ? flags.filter((f) => f.severity === "emergency") : flags, emergency, disclaimer: `${SEE}. If you feel very unwell, seek urgent care.` };
}

/** Rule id -> care category (cycle rules are menstrual health; maternal rules carry their own). */
export function careCategoryForRule(ruleId: string): CareCategory {
  if (ruleId.startsWith("maternal_")) return "maternal_postnatal";
  if (ruleId.startsWith("contraception")) return "contraception";
  return "menstrual_health";
}
export const CARE_CATEGORIES = {
  menstrual_health: { label: "Menstrual health" },
  maternal_postnatal: { label: "Maternal and postnatal care (incl. nursing mothers)" },
  contraception: { label: "Contraception" },
} as const;
export type CareCategory = keyof typeof CARE_CATEGORIES;
/** On-chain index of each care category (AgentPolicy.category_budget[i]). */
export const CARE_CATEGORY_INDEX: Record<CareCategory, number> = { menstrual_health: 0, maternal_postnatal: 1, contraception: 2 };
export const CARE_CATEGORY_BY_INDEX = Object.keys(CARE_CATEGORY_INDEX) as CareCategory[];
/** Calendar quarter id (UTC) = year * 4 + quarter (0..3); matches the program's quarter_id(). */
export const quarterId = (unixSec: number = Math.floor(Date.now() / 1000)) => { const d = new Date(unixSec * 1000); return d.getUTCFullYear() * 4 + Math.floor(d.getUTCMonth() / 3); };
/** Red flags that count as "caught early" in impact metrics (non-emergency warning signs acted on). */
export const isRedFlagRule = (ruleId: string) => /^(maternal_(?!postnatal_check|feeding_support)|intermenstrual_bleeding|no_period_90d|long_period)/.test(ruleId);
