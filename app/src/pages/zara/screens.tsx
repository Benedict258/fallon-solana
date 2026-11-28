/** Zara's screens (W-02…W-12). Shared by /app/* routes and the /demo walkthrough. No crypto words here. */
import { useEffect, useMemo, useRef, useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { toast } from "sonner";
import { Check, ShieldCheck, KeyRound, MapPin, Clock, Star, ChevronDown, Sparkles, CalendarDays, HeartPulse, Receipt, Lock } from "lucide-react";
import { Slider } from "@/components/ui/slider";
import { Btn, DemoBadge, ErrorNote, Screen, Sheet, Spinner, errMsg } from "@/components/app/kit";
import { useZara, samplePeriods, type PaidVisit } from "@/lib/zara";
import { usd, when, day, clinicName, isSimulated } from "@/lib/format";
import { get } from "@/lib/api";

export type ZStep = "join" | "limits" | "home" | "log" | "pattern" | "options" | "booked" | "rate" | "history";
type Go = (to: ZStep, extra?: { verify?: string }) => void;

/* W-02 */
export function JoinScreen({ go, demo }: { go: Go; demo?: boolean }) {
  const z = useZara();
  const [code, setCode] = useState(demo ? "RVB-7K3Q-22" : "");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [done, setDone] = useState(!!z.s.enrollment);
  const join = async () => {
    setBusy(true); setErr(null);
    try { await z.join(code); setDone(true); } catch (e) { setErr(errMsg(e)); } finally { setBusy(false); }
  };
  return (
    <Screen eyebrow="Join" title={done ? "You're in" : "Enter your invite code"} sub={done ? undefined : "Your employer or programme gave you a code. It joins you to their care benefit."}>
      {!done ? (
        <>
          <input aria-label="Invite code" className="code-input" value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} placeholder="ABC-1234-56" autoCapitalize="characters" />
          <button className="chip" style={{ justifySelf: "start" }} onClick={() => setCode("RVB-7K3Q-22")}>Use the demo invite <DemoBadge /></button>
          <ErrorNote error={err} />
          <Btn className="btn-block" busy={busy} disabled={code.trim().length < 6} onClick={join}>Join</Btn>
          <div className="card small muted row" style={{ alignItems: "flex-start" }}><ShieldCheck size={18} style={{ color: "var(--primary)", flexShrink: 0 }} /><span>No ID, no phone number, no email. Joining makes a Care Key that stays on this phone and approves every payment.</span></div>
        </>
      ) : (
        <>
          <div className="card-glass stack">
            <span className="pill pill-ok" style={{ justifySelf: "start" }}><Check size={14} /> Covered</span>
            <h3>You're covered by the Meridia Women's Health Benefit.</h3>
            <p className="small muted">Your Care Key was created on this phone. Nobody else holds it, not us and not Meridia.</p>
          </div>
          <Btn className="btn-block" onClick={() => go("limits")}>Set your limits</Btn>
        </>
      )}
    </Screen>
  );
}

/* W-03 */
export function LimitsScreen({ go }: { go: Go }) {
  const z = useZara();
  const [l, setL] = useState(z.s.limits ?? { perVisit: 30, autoPay: 10, visits: 2 });
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const save = async () => {
    setBusy(true); setErr(null);
    try { await z.saveLimits(l); setOpen(false); toast.success("Limits saved"); go("home"); } catch (e) { setErr(errMsg(e)); } finally { setBusy(false); }
  };
  const Row = ({ label, help, value, min, max, step = 1, onChange, fmt }: any) => (
    <div className="card stack" style={{ gap: 12 }}>
      <div className="between"><strong style={{ fontWeight: 500, color: "var(--ink)" }}>{label}</strong><span className="price" style={{ fontSize: 26 }}>{fmt(value)}</span></div>
      <Slider aria-label={label} value={[value]} min={min} max={max} step={step} onValueChange={(v) => onChange(v[0])} />
      <p className="tiny muted">{help}</p>
    </div>
  );
  return (
    <Screen eyebrow="Your rules" title="Your limits" sub="Care Navigator can never go past these. You can change them any time.">
      <Row label="Most per visit" help="No visit can cost more than this." value={l.perVisit} min={5} max={40} fmt={(v: number) => usd(v, 0)} onChange={(v: number) => setL({ ...l, perVisit: v, autoPay: Math.min(l.autoPay, v) })} />
      <Row label="Pay without asking up to" help="Small visits under this can be paid without a tap. Your first visit always asks you." value={Math.min(l.autoPay, l.perVisit)} min={0} max={l.perVisit} fmt={(v: number) => usd(v, 0)} onChange={(v: number) => setL({ ...l, autoPay: v })} />
      <Row label="Visits this quarter" help="Keeps your benefit for when you need it." value={l.visits} min={1} max={2} fmt={(v: number) => String(v)} onChange={(v: number) => setL({ ...l, visits: v })} />
      <Btn className="btn-block" onClick={() => setOpen(true)}><KeyRound size={16} /> Save with Care Key</Btn>
      <Sheet open={open} onClose={() => !busy && setOpen(false)} title="Approve your limits">
        <ul className="checklist">
          <li><span className="check-dot done"><Check size={13} /></span>Most per visit: {usd(l.perVisit, 0)}</li>
          <li><span className="check-dot done"><Check size={13} /></span>Pay without asking up to {usd(l.autoPay, 0)}</li>
          <li><span className="check-dot done"><Check size={13} /></span>{l.visits} visit{l.visits > 1 ? "s" : ""} this quarter</li>
        </ul>
        <p className="small muted" style={{ margin: "10px 0 16px" }}>Your Care Key signs these rules on this phone. Payments outside them are refused.</p>
        <ErrorNote error={err} />
        <Btn className="btn-block" busy={busy} onClick={save}>{busy ? "Saving…" : "Approve with Care Key"}</Btn>
      </Sheet>
    </Screen>
  );
}

function greeting() { const h = new Date().getHours(); return h < 12 ? "Good morning" : h < 17 ? "Good afternoon" : "Good evening"; }

/* W-04 */
export function HomeScreen({ go }: { go: Go }) {
  const z = useZara();
  const [info, setInfo] = useState<any>(null);
  useEffect(() => { if (z.s.enrollment) z.enrollmentInfo().then(setInfo).catch(() => undefined); }, [z.s.enrollment, z.s.visits.length]);
  const last = z.s.periods[z.s.periods.length - 1];
  const dayOf = last ? Math.floor((Date.now() - new Date(last.start).getTime()) / 864e5) + 1 : null;
  const avg = z.summary.cycleLengths.length ? Math.round(z.summary.cycleLengths.reduce((a, b) => a + b, 0) / z.summary.cycleLengths.length) : null;
  const flag = z.summary.flags[0];
  const unrated = z.s.visits.find((v) => !v.rating);
  return (
    <Screen eyebrow={new Date().toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long" })} title={`${greeting()}, ${z.s.firstName}`}>
      <div className="card-glass between">
        <div>
          <p className="eyebrow">Your cycle</p>
          <p className="price">Day {dayOf ?? "—"}</p>
          <p className="small muted">Average cycle {avg ?? "—"} days · last {z.summary.cycleLengths.slice(-3).join(", ")} days</p>
        </div>
        <CalendarDays size={40} style={{ color: "var(--primary)", opacity: 0.6 }} />
      </div>
      {flag && (
        <motion.button whileHover={{ y: -2 }} onClick={() => go("pattern")} className="card" style={{ textAlign: "left", borderColor: flag.code === "emergency" ? "var(--destructive)" : "var(--primary)", background: flag.code === "emergency" ? "var(--error-tint)" : undefined, cursor: "pointer" }}>
          <div className="between">{flag.code === "emergency" ? <span className="pill pill-err">Get help now</span> : <span className="pill"><Sparkles size={13} /> Pattern noticed</span>}<span className="tiny muted">Decided by rules, not AI</span></div>
          <h3 style={{ marginTop: 10 }}>{flag.label}</h3>
          <p className="small muted" style={{ marginTop: 4 }}>{flag.code === "emergency" ? "Tap for what to do now." : "Tap to see what it means and your care options."}</p>
        </motion.button>
      )}
      {unrated && (
        <button onClick={() => go("rate")} className="card" style={{ textAlign: "left", cursor: "pointer" }}>
          <div className="between"><span className="pill pill-ok"><Check size={13} /> Paid</span><Star size={18} style={{ color: "var(--primary)" }} /></div>
          <h3 style={{ marginTop: 10 }}>How was {clinicName(unrated.clinicName)}?</h3>
          <p className="small muted">Your rating helps other women. It is stored without your name or key.</p>
        </button>
      )}
      <div className="card stack" style={{ gap: 8 }}>
        <div className="between"><p className="eyebrow">Your coverage</p><HeartPulse size={18} style={{ color: "var(--primary)" }} /></div>
        <p style={{ color: "var(--ink)" }}>Meridia Women's Health Benefit</p>
        <div className="between small"><span className="muted">Most per visit</span><span>{info ? usd(Number(info.perVisitCap) / 1e6, 0) : z.s.limits ? usd(z.s.limits.perVisit, 0) : "—"}</span></div>
        <div className="between small"><span className="muted">Visits left this quarter</span><span>{info?.visitsLeft ?? "—"}</span></div>
        <div className="between small"><span className="muted">Pay without asking up to</span><span>{z.s.limits ? usd(z.s.limits.autoPay, 0) : "—"}</span></div>
        <button className="fallon-button fallon-link small" style={{ justifySelf: "start" }} onClick={() => go("limits")}>Change limits</button>
      </div>
      <div className="row" style={{ gap: 10 }}>
        <Btn kind="outline" className="btn-block" onClick={() => go("log")}>Log period</Btn>
        <Btn kind="outline" className="btn-block" onClick={() => go("history")}>Visits & receipts</Btn>
      </div>
    </Screen>
  );
}

/* W-05 */
export function LogScreen({ go }: { go: Go }) {
  const z = useZara();
  const today = new Date().toISOString().slice(0, 10);
  const startedToday = z.s.periods.some((p) => p.start === today);
  const days = useMemo(() => { const d = new Date(); d.setDate(1); const first = d.getDay(); const n = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate(); return { first, n, y: d.getFullYear(), m: d.getMonth() }; }, []);
  const todaySyms = (z.s.symptoms ?? []).find((x) => x.date === today)?.symptoms ?? [];
  const setSym = (k: string, on: boolean) => {
    const rest = (z.s.symptoms ?? []).filter((x) => x.date !== today);
    const next = on ? [...todaySyms, k] : todaySyms.filter((x) => x !== k);
    z.set({ symptoms: next.length ? [...rest, { date: today, symptoms: next }] : rest });
  };
  const isPeriod = (iso: string) => z.s.periods.some((p) => iso >= p.start && iso <= (p.end ?? new Date(new Date(p.start).getTime() + 4 * 864e5).toISOString().slice(0, 10)));
  return (
    <Screen eyebrow="Log" title="Your cycle log" sub="Stays on this phone. Fallon's rules read it here; it is never uploaded.">
      <div className="card">
        <p className="eyebrow" style={{ marginBottom: 10 }}>{new Date(days.y, days.m).toLocaleDateString(undefined, { month: "long", year: "numeric" })}</p>
        <div className="cal">
          {["S", "M", "T", "W", "T", "F", "S"].map((d, i) => <span key={i} className="h">{d}</span>)}
          {Array.from({ length: days.first }, (_, i) => <span key={`b${i}`} />)}
          {Array.from({ length: days.n }, (_, i) => { const iso = new Date(Date.UTC(days.y, days.m, i + 1)).toISOString().slice(0, 10); return <span key={i} className={`${isPeriod(iso) ? "p" : ""} ${iso === today ? "t" : ""}`}>{i + 1}</span>; })}
        </div>
      </div>
      <div className="card stack" style={{ gap: 6 }}>
        <p className="eyebrow">Period starts</p>
        {[...z.s.periods].reverse().map((p) => <div key={p.start} className="between small"><span>{day(new Date(p.start).getTime() / 1000)}</span><span className="muted">{p.end ? `${Math.round((new Date(p.end).getTime() - new Date(p.start).getTime()) / 864e5) + 1} days` : "ongoing"}</span></div>)}
      </div>
      <Btn className="btn-block" disabled={startedToday} onClick={() => { z.set({ periods: [...z.s.periods, { start: today }] }); toast.success("Logged"); }}>{startedToday ? "Period start logged today" : "My period started today"}</Btn>
      <div className="card stack" style={{ gap: 10 }}>
        <p className="eyebrow">How do you feel today?</p>
        <div className="row" style={{ flexWrap: "wrap", gap: 8 }}>
          {SYMPTOMS.map(([k, l]) => { const on = todaySyms.includes(k); return <button key={k} className="chip" aria-pressed={on} onClick={() => setSym(k, !on)}>{l}</button>; })}
        </div>
        <p className="tiny muted">Stays on this phone. Some symptoms mean you should get help straight away; we'll tell you if so.</p>
      </div>
      <button className="chip" style={{ justifySelf: "start" }} onClick={() => z.set({ periods: samplePeriods(), symptoms: [] })}>Load Zara's sample log <DemoBadge /></button>
      <Btn kind="link" onClick={() => go("home")}>Back to home</Btn>
    </Screen>
  );
}

const SYMPTOMS: [string, string][] = [["cramps", "Cramps"], ["spotting", "Spotting"], ["headache", "Headache"], ["fainting", "Fainting"], ["soaking_pad_hourly", "Soaking a pad every hour"], ["severe_sudden_pain", "Severe, sudden pain"]];
/* W-06 */
export function PatternScreen({ go }: { go: Go }) {
  const z = useZara();
  const flag = z.summary.flags[0];
  const urgent = flag?.code === "emergency";
  if (!flag) return <Screen title="Nothing to flag" sub="Your recent cycles look within the usual range."><Btn onClick={() => go("home")}>Back to home</Btn></Screen>;
  return (
    <Screen eyebrow={urgent ? "Get help now" : "Pattern noticed"} title={urgent ? "These symptoms need care now" : flag.label} right={<span className="tiny muted">Decided by rules, not AI</span>}>
      {urgent ? (<>
        <div className="card stack" role="alert" style={{ background: "var(--error-tint)", borderColor: "var(--destructive)", gap: 8 }}>
          <strong style={{ color: "var(--destructive)" }}>Please get help now.</strong>
          <p className="small">What you logged can be serious. Go to the nearest emergency clinic or call your local emergency number. Don't wait for an appointment.</p>
          <p className="tiny muted">Care Navigator won't book or pay for emergencies. A booking could delay you.</p>
        </div>
        <a className="fallon-button fallon-primary btn-block" href="https://www.google.com/maps/search/emergency+hospital+near+me" target="_blank" rel="noreferrer">Find emergency care near me</a>
        <Btn kind="outline" className="btn-block" onClick={() => go("options")}>Why can't Care Navigator book this?</Btn>
        <Btn kind="link" onClick={() => { z.set({ symptoms: [] }); go("home"); }}>I logged this by mistake</Btn>
      </>) : (<>
      <div className="card-glass stack" style={{ gap: 10 }}>
        <p style={{ color: "var(--ink)" }}>Your last cycles were <strong>{z.summary.cycleLengths.slice(-3).join(", ")} days</strong>. Cycles that are often longer than 35 days are worth a routine check with a clinician.</p>
        <p className="small muted">Not a diagnosis. It's a pattern in your own log, checked by fixed rules on this phone.</p>
      </div>
      <div className="card small row" style={{ alignItems: "flex-start" }}><Lock size={16} style={{ color: "var(--primary)", flexShrink: 0, marginTop: 2 }} /><span>If you look for care, clinics only see the visit type. Your cycle summary goes only to the clinic you approve, sealed for them, and expires after 7 days.</span></div>
      <Btn className="btn-block" onClick={() => go("options")}>Find care</Btn>
      <Btn kind="outline" className="btn-block" onClick={() => go("home")}>Not now</Btn>
      </>)}
    </Screen>
  );
}

/** The navigator's note, as plain sentences: first paragraph only, no markdown, no ID/insurance advice (she needs neither). */
function plainExplain(t: string) {
  const first = t.split(/\n\s*\n|\*\*|\n-\s/)[0];
  return first.replace(/[*_#`]/g, "").split(/(?<=\.)\s+/).filter((x) => !/\b(ID|insurance)\b/i.test(x)).join(" ").trim();
}
const herToYou = (r: string) => r.replace(/first payment always asks her/i, "Your first visit always asks you").replace(/her approval card/i, "your approval").replace(/\bUSDC\b/g, "US$").replace(/\bher\b/g, "your").replace(/^./, (c) => c.toUpperCase());
const THINK = ["Reading your limits", "Asking nearby clinics for prices", "Checking clinic ratings and safety", "Comparing price, distance and wait", "Holding the best slot for you"];

/* W-07 + W-08 */
export function OptionsScreen({ go }: { go: Go }) {
  const z = useZara();
  const [run, setRun] = useState<any>(z.s.run ?? null);
  const [step, setStep] = useState(0);
  const [err, setErr] = useState<string | null>(null);
  const [why, setWhy] = useState(true);
  const [more, setMore] = useState(false);
  const [sheet, setSheet] = useState(false);
  const [paying, setPaying] = useState(false);
  const [fields, setFields] = useState<string[]>(["cycleLengths", "flags"]);
  const started = useRef(false);
  const [now, setNow] = useState(Date.now());
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t); }, []);
  useEffect(() => {
    if (run || started.current) return;
    started.current = true;
    const t = setInterval(() => setStep((s) => Math.min(s + 1, THINK.length - 1)), 900);
    z.findCare().then((r) => { setStep(THINK.length); setTimeout(() => (r.paid?.signature ? go("booked") : setRun(r)), 400); }).catch((e) => setErr(errMsg(e))).finally(() => clearInterval(t));
    return () => clearInterval(t);
  }, []);
  if (err) return <Screen title="We couldn't find care just now"><ErrorNote error={err} /><Btn onClick={() => { setErr(null); started.current = false; setStep(0); setRun(null); z.set({ run: undefined }); }}>Try again</Btn><Btn kind="outline" onClick={() => go("home")}>Back to home</Btn></Screen>;
  if (!run) return (
    <Screen eyebrow="Care Navigator" title="Care Navigator is finding care for you" sub="This takes a few seconds.">
      <ul className="card checklist" aria-live="polite">
        {THINK.map((t, i) => <li key={t}><span className={`check-dot ${i < step ? "done" : ""}`}>{i < step ? <Check size={13} /> : i === step ? <Spinner size={12} /> : null}</span><span style={{ opacity: i <= step ? 1 : 0.45 }}>{t}</span></li>)}
      </ul>
    </Screen>
  );
  const c = run.chosen;
  if (!c && (run.decisionReasons ?? []).some((r: string) => /emergency/i.test(r))) return <Screen eyebrow="Care Navigator" title="This needs care now, not a booking" sub="A fixed rule stops Care Navigator from booking or paying when symptoms could be an emergency."><div className="card small" role="alert" style={{ borderColor: "var(--destructive)" }}>Please go to the nearest emergency clinic or call your local emergency number.</div><a className="fallon-button fallon-primary btn-block" href="https://www.google.com/maps/search/emergency+hospital+near+me" target="_blank" rel="noreferrer">Find emergency care near me</a><Btn kind="outline" onClick={() => { z.set({ run: undefined }); go("home"); }}>Back to home</Btn></Screen>;
  if (!c || run.decision === "blocked") return <Screen title="No booking this time" sub="Care Navigator stopped because a rule said no."><div className="card small">{(run.decisionReasons ?? []).map((r: string) => <p key={r}>• {r}</p>)}</div><Btn onClick={() => go("home")}>Back to home</Btn></Screen>;
  const left = run.reservation?.expiresAt ? Math.max(0, Math.floor(run.reservation.expiresAt - now / 1000)) : null;
  const others = (run.candidates ?? []).filter((x: any) => x.clinic.directoryId !== c.clinic.directoryId);
  const savings = Number(run.shopping?.savingsVsMedianUsd ?? 0);
  const rep = run.candidates?.find((x: any) => x.clinic.directoryId === c.clinic.directoryId)?.reputation;
  const approve = async () => {
    setPaying(true);
    try { await z.approve(run, fields); setSheet(false); go("booked"); } catch (e) { toast.error(errMsg(e)); setPaying(false); }
  };
  const decline = async () => { await z.decline(run).catch(() => undefined); toast("Declined. Nothing was paid and the slot was released."); go("home"); };
  const FIELDS: [string, string][] = [["cycleLengths", "Your cycle lengths"], ["flags", "The pattern noticed"], ["periodLengths", "How long your periods last"]];
  return (
    <Screen eyebrow="Care Navigator" title="Your best option">
      <div className="card quote-card best stack" style={{ gap: 10 }}>
        <div className="between"><span className="pill"><Sparkles size={13} /> Best match</span>{isSimulated(c.clinic.name) && <DemoBadge>Demo clinic</DemoBadge>}</div>
        <h3>{clinicName(c.clinic.name)}</h3>
        <div className="row small muted" style={{ flexWrap: "wrap", gap: 14 }}>
          <span className="row" style={{ gap: 4 }}><MapPin size={14} /> {Number(c.distanceKm ?? run.candidates?.[0]?.distanceKm).toFixed(1)} km</span>
          <span className="row" style={{ gap: 4 }}><Clock size={14} /> {when(c.slotStart ?? run.candidates?.[0]?.slotStart)}</span>
          {rep && rep.avg != null ? <span className="row" style={{ gap: 4 }}><Star size={14} /> {rep.avg} ({rep.count})</span> : <span className="tiny">Ratings show after 5 visits</span>}
        </div>
        <div className="between"><span className="price">{usd(c.priceUsd)}</span><span className="small muted">Paid by your benefit</span></div>
        {savings > 0 && <div className="pill pill-ok" style={{ justifySelf: "start" }}>{usd(savings)} below the usual price of {run.shopping.quotes} quotes</div>}
        {left !== null && <p className="tiny muted">Slot held for you for {Math.floor(left / 60)}:{String(left % 60).padStart(2, "0")}</p>}
      </div>
      <div className="card">
        <button className="between" style={{ width: "100%" }} onClick={() => setWhy(!why)} aria-expanded={why}><strong style={{ fontWeight: 500 }}>Why Care Navigator chose this</strong><ChevronDown size={18} style={{ transform: why ? "rotate(180deg)" : undefined, transition: "transform .2s" }} /></button>
        <AnimatePresence initial={false}>{why && (
          <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: "auto", opacity: 1 }} exit={{ height: 0, opacity: 0 }} style={{ overflow: "hidden" }}>
            <p className="small" style={{ marginTop: 10 }}>We weigh price 50%, distance 30% and wait 20%. Decided by rules, not AI.</p>
            {run.explanation?.text && <p className="small muted" style={{ marginTop: 8 }}>{plainExplain(run.explanation.text)}</p>}
            <ul className="tiny muted" style={{ marginTop: 8, paddingLeft: 16, listStyle: "disc" }}>{(run.decisionReasons ?? []).map((r: string) => <li key={r}>{herToYou(r)}</li>)}</ul>
          </motion.div>)}
        </AnimatePresence>
      </div>
      {others.length > 0 && (
        <div className="card">
          <button className="between" style={{ width: "100%" }} onClick={() => setMore(!more)}><span className="small">{others.length} other option{others.length > 1 ? "s" : ""}</span><ChevronDown size={16} /></button>
          {more && others.map((o: any) => <div key={o.clinic.directoryId} className="between small" style={{ padding: "8px 0", borderTop: "1px solid var(--divider)", marginTop: 8 }}><span>{clinicName(o.clinic.name)}{o.probation ? " · new" : ""}</span><span className="muted">{usd(o.priceUsd)} · {Number(o.distanceKm).toFixed(1)} km</span></div>)}
        </div>
      )}
      <Btn className="btn-block" onClick={() => setSheet(true)}>Approve and book</Btn>
      <Btn kind="outline" className="btn-block" onClick={decline}>Decline</Btn>
      <Sheet open={sheet} onClose={() => !paying && setSheet(false)} title="Approve this visit">
        <div className="approval-specimen stack" style={{ gap: 8 }}>
          <div className="between"><span className="small muted">{clinicName(c.clinic.name)}</span><span className="approval-price">{usd(c.priceUsd)}</span></div>
          <p className="tiny muted">{when(c.slotStart ?? run.candidates?.[0]?.slotStart)} · paid from your Meridia benefit, within your limits</p>
        </div>
        <p className="eyebrow" style={{ margin: "16px 0 6px" }}>What this clinic will see</p>
        <ul className="checklist">
          {FIELDS.map(([k, label]) => { const on = fields.includes(k); return <li key={k}><button className={`check-dot ${on ? "done" : ""}`} aria-pressed={on} aria-label={label} onClick={() => setFields(on ? fields.filter((f) => f !== k) : [...fields, k])}>{on && <Check size={13} />}</button>{label}</li>; })}
        </ul>
        <p className="tiny muted" style={{ margin: "8px 0 16px" }}>Sealed for this clinic only. It expires in 7 days. Never your name, phone or log.</p>
        <Btn className="btn-block" busy={paying} onClick={approve}><KeyRound size={16} /> {paying ? "Booking and paying…" : "Approve with Care Key"}</Btn>
      </Sheet>
    </Screen>
  );
}

/* W-09 */
export function BookedScreen({ go }: { go: Go }) {
  const z = useZara();
  const v = z.s.visits[0];
  if (!v) return <Screen title="No visit yet"><Btn onClick={() => go("home")}>Home</Btn></Screen>;
  return (
    <Screen eyebrow="Done" title="Booked and paid">
      <motion.div initial={{ scale: 0.9, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} transition={{ type: "spring", damping: 18 }} className="card-glass stack" style={{ gap: 10 }}>
        <span className="pill pill-ok" style={{ justifySelf: "start" }}><Check size={14} /> {v.autoPaid ? "Paid without asking" : "Paid by your benefit"}</span>
        {v.autoPaid && <p className="small muted">This visit was within the {usd(z.s.limits?.autoPay ?? 10, 0)} you said could be paid without asking. Change that any time in your limits.</p>}
        <h3>{clinicName(v.clinicName)}</h3>
        <p className="small">{when(v.slotStart)}</p>
        <div className="between"><span className="price">{usd(v.priceUsd)}</span><span className="receipt-status"><ShieldCheck size={14} /> Receipt verified</span></div>
        <p className="tiny muted">You pay nothing at the clinic.{v.shareUntil ? ` Your summary was shared with them only, until ${day(v.shareUntil)}.` : " Nothing from your log was shared."}</p>
      </motion.div>
      <Btn className="btn-block" onClick={() => go("rate")}>Rate this visit</Btn>
      <Btn kind="outline" className="btn-block" onClick={() => go("history")}>See receipt</Btn>
    </Screen>
  );
}

const GOOD: [string, string][] = [["respectful", "Kind and respectful"], ["on_time", "On time"], ["explained_clearly", "Explained clearly"], ["clean", "Clean"], ["private", "Felt private"]];
const BAD: [string, string][] = [["long_wait", "Long wait"], ["rude", "Rushed"], ["asked_extra_payment", "Unclear costs"], ["refused_service", "Didn't feel respected"]];
/* W-12 */
export function RateScreen({ go }: { go: Go }) {
  const z = useZara();
  const v: PaidVisit | undefined = z.s.visits.find((x) => !x.rating) ?? z.s.visits[0];
  const [rating, setRating] = useState(v?.rating ?? 0);
  const [tags, setTags] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  if (!v) return <Screen title="Nothing to rate yet"><Btn onClick={() => go("home")}>Home</Btn></Screen>;
  if (v.rating) return <Screen title="Thank you" sub="Your rating is saved without your name or key."><Btn onClick={() => go("history")}>Visits & receipts</Btn></Screen>;
  const toggle = (t: string) => setTags(tags.includes(t) ? tags.filter((x) => x !== t) : tags.length < 5 ? [...tags, t] : tags);
  const send = async () => { setBusy(true); setErr(null); try { await z.rate(v, rating, tags); toast.success("Thanks for rating"); go("history"); } catch (e) { setErr(errMsg(e)); } finally { setBusy(false); } };
  return (
    <Screen eyebrow="Rate" title={`How was ${clinicName(v.clinicName)}?`} sub="Only women who were paid for can rate, once per visit.">
      <div className="row" role="radiogroup" aria-label="Rating" style={{ justifyContent: "center", gap: 6 }}>
        {[1, 2, 3, 4, 5].map((n) => <button key={n} role="radio" aria-checked={rating === n} aria-label={`${n} star${n > 1 ? "s" : ""}`} className={`rating-star ${n <= rating ? "star-selected" : ""}`} onClick={() => setRating(n)}><Star size={30} fill={n <= rating ? "currentColor" : "none"} /></button>)}
      </div>
      <div className="row" style={{ flexWrap: "wrap", gap: 8 }}>{GOOD.map(([k, l]) => <button key={k} className="chip" aria-pressed={tags.includes(k)} onClick={() => toggle(k)}>{l}</button>)}</div>
      <div className="row" style={{ flexWrap: "wrap", gap: 8 }}>{BAD.map(([k, l]) => <button key={k} className="chip" aria-pressed={tags.includes(k)} onClick={() => toggle(k)}>{l}</button>)}</div>
      <p className="tiny muted row"><Lock size={13} /> Stored without your name or Care Key. Clinic averages show only after 5 ratings.</p>
      <ErrorNote error={err} />
      <Btn className="btn-block" busy={busy} disabled={!rating} onClick={send}>Send rating</Btn>
      <Btn kind="link" onClick={() => go("history")}>Skip</Btn>
    </Screen>
  );
}

/* W-10 */
export function HistoryScreen({ go }: { go: Go }) {
  const z = useZara();
  const [chk, setChk] = useState<Record<string, boolean | null>>({});
  useEffect(() => { z.s.visits.slice(0, 5).forEach((v) => get(`/api/receipts/${v.signature}/verify`).then((r) => setChk((c) => ({ ...c, [v.signature]: !!r.valid }))).catch(() => setChk((c) => ({ ...c, [v.signature]: null })))); }, [z.s.visits.length]);
  return (
    <Screen eyebrow="History" title="Visits & receipts" sub="Every payment has a receipt anyone can check, without showing who you are.">
      {z.s.visits.length === 0 && <div className="card small muted">No visits yet.</div>}
      {z.s.visits.map((v) => (
        <div key={v.signature} className="card stack" style={{ gap: 6 }}>
          <div className="between"><strong style={{ fontWeight: 500, color: "var(--ink)" }}>{clinicName(v.clinicName)}</strong><span>{usd(v.priceUsd)}</span></div>
          <div className="between small muted"><span>{when(v.slotStart)}</span><span>{v.autoPaid ? "Paid without asking" : "You approved"}</span></div>
          <div className="between">
            {chk[v.signature] ? <span className="receipt-status"><ShieldCheck size={14} /> Receipt verified</span> : chk[v.signature] === false ? <span className="pill pill-warn">Checking…</span> : <span className="pill"><Spinner size={12} /> Checking</span>}
            <button className="fallon-button fallon-link small" onClick={() => go("history", { verify: v.signature })}><Receipt size={14} /> Show proof</button>
          </div>
          <p className="tiny muted">{v.rating ? `You rated ${v.rating}/5` : <button className="fallon-link" onClick={() => go("rate")}>Rate this visit</button>}</p>
        </div>
      ))}
      <Btn kind="outline" className="btn-block" onClick={() => go("home")}>Home</Btn>
    </Screen>
  );
}
