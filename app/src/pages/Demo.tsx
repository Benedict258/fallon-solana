/** /demo: guided Zara walkthrough for a <3-minute video. Real API, real Care Key, real devnet payment. */
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { motion, AnimatePresence } from "framer-motion";
import { Check, RotateCcw, ShieldCheck, ArrowRight, Lock } from "lucide-react";
import { Wordmark } from "@/components/fallon/shared";
import { Btn, DemoBadge, Screen } from "@/components/app/kit";
import { ZaraProvider, useZara } from "@/lib/zara";
import { BookedScreen, HistoryScreen, HomeScreen, JoinScreen, LimitsScreen, LogScreen, OptionsScreen, PatternScreen, RateScreen, type ZStep } from "./zara/screens";
import { LiveFeed, VerifyInline, useLiveNotifications, useSponsor } from "./sponsor/Sponsor";
import { usd, when, clinicName } from "@/lib/format";
import { get } from "@/lib/api";

const STEPS = [
  { k: "intro", label: "Meet Zara", cap: "Meet Zara.", say: ["Her employer, Meridia, funds a women's health pool.", "Everything here is live: real API, real Care Key signatures, real payments on Solana devnet. No health data goes on-chain."] },
  { k: "join", label: "Join", cap: "She joins with an invite.", say: ["A Care Key is made on her phone. Only she holds it.", "The invite enrols her in the sponsor's pool."] },
  { k: "limits", label: "Limits", cap: "She sets her own limits.", say: ["Most per visit, what can be paid without asking, visits per quarter.", "Her Care Key signs them. The program enforces them on-chain."] },
  { k: "home", label: "Home", cap: "Her log stays on her phone.", say: ["Fixed rules read her cycle log on the device.", "Three long cycles in a row: a pattern is noticed."] },
  { k: "pattern", label: "Pattern", cap: "A pattern, not a diagnosis.", say: ["Decided by rules, not AI.", "Nothing is shared unless she approves a visit."] },
  { k: "options", label: "Care options", cap: "Care Navigator shops for her.", say: ["It asks clinics for signed quotes and ranks price, distance and wait.", "It explains why. She approves with her Care Key; the AI never moves money."] },
  { k: "booked", label: "Paid", cap: "Booked and paid.", say: ["The program pays the clinic from the pool within her limits and the sponsor's.", "Her summary is sealed for that clinic only, and expires."] },
  { k: "rate", label: "Rate", cap: "She rates the visit.", say: ["Only paid visits can rate, once, signed by her Care Key.", "Stored without her name or key. Shown after 5 ratings."] },
  { k: "sponsor", label: "Sponsor sees it", cap: "The sponsor sees a receipt, not her.", say: ["A live notification and a receipt anyone can verify.", "Money facts only. No name, no reason for the visit."] },
] as const;
const IDX: Record<ZStep, number> = { join: 1, limits: 2, home: 3, log: 3, pattern: 4, options: 5, booked: 6, rate: 7, history: 8 };

function SponsorPanel({ big }: { big: boolean }) {
  const { sp, load } = useSponsor();
  const { items, status } = useLiveNotifications(sp?.address, load);
  const z = useZara();
  const v = z.s.visits[0];
  const [rep, setRep] = useState<any>(null);
  useEffect(() => { if (big) get("/api/clinics/reputation").then(setRep).catch(() => undefined); }, [big]);
  return (
    <div className="stack">
      {big && v && (
        <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} className="card-glass stack" style={{ gap: 8 }}>
          <div className="between"><p className="eyebrow">Sponsor console · latest receipt</p><DemoBadge>Devnet · Demo</DemoBadge></div>
          <div className="between"><span className="price">{usd(v.priceUsd)}</span><VerifyInline sig={v.signature} /></div>
          <p className="small muted">Paid to {clinicName(v.clinicName)} · {when(v.paidAt)}. No name. No reason for the visit.</p>
          {rep && <p className="tiny muted">Clinic ratings: shown after {rep.kThreshold}. Below that the sponsor sees “Fewer than 5”.</p>}
          <div className="row"><Link className="small" to={`/verify?sig=${v.signature}`} target="_blank">Public verify page</Link><Link className="small" to="/sponsor" target="_blank">Open sponsor console</Link></div>
        </motion.div>
      )}
      {sp && <div className="grid-4" style={{ gridTemplateColumns: "repeat(2,minmax(0,1fr))" }}>
        <div className="stat"><div className="l">Pool available</div><div className="v" style={{ fontSize: 24 }}>{usd(sp.custody?.availableUsd, 0)}</div></div>
        <div className="stat"><div className="l">Paid to clinics</div><div className="v" style={{ fontSize: 24 }}>{usd(sp.totals?.paidUsd)}</div></div>
      </div>}
      <LiveFeed items={items} status={status} limit={big ? 6 : 4} />
    </div>
  );
}

function Inner() {
  const z = useZara();
  const [step, setStep] = useState(z.s.enrollment ? (z.s.visits.length ? 8 : z.s.limitsSaved ? 3 : 2) : 0);
  const go = (to: ZStep, extra?: { verify?: string }) => { if (extra?.verify) window.open(`/verify?sig=${extra.verify}`, "_blank"); else setStep(IDX[to]); };
  const s = STEPS[step];
  const restart = () => { z.reset(); setStep(0); };
  const phone = () => {
    switch (s.k) {
      case "intro": return <Screen eyebrow="Fallon" title="Care, paid privately." sub="A sponsored care wallet for women. Watch Zara go from a pattern in her cycle to a paid clinic visit."><div className="card-glass small"><Lock size={16} style={{ color: "var(--primary)" }} /> Your health log stays on your phone. Nothing is shared unless you approve a visit.</div><Btn className="btn-block" onClick={() => setStep(1)}>Start <ArrowRight size={16} /></Btn></Screen>;
      case "join": return <JoinScreen go={go} demo />;
      case "limits": return <LimitsScreen go={go} />;
      case "home": return <HomeScreen go={go} />;
      case "pattern": return <PatternScreen go={go} />;
      case "options": return <OptionsScreen go={go} />;
      case "booked": return <BookedScreen go={go} />;
      case "rate": return <RateScreen go={go} />;
      default: return <HistoryScreen go={go} />;
    }
  };
  const reachable = (i: number) => i === 0 || (i <= 1) || (i <= 4 && !!z.s.limitsSaved) || (i === 2 && !!z.s.enrollment) || (i === 5 && !!z.s.limitsSaved) || (i >= 6 && z.s.visits.length > 0);
  void LogScreen;
  return (
    <div className="app-bg">
      <header className="app-top">
        <div className="row" style={{ gap: 14 }}><Wordmark /><span className="small muted hide-sm">Guided demo</span></div>
        <div className="row"><DemoBadge>Devnet · Demo</DemoBadge><button className="chip" onClick={restart}><RotateCcw size={14} /> Restart</button></div>
      </header>
      <main className="app-wide" style={{ paddingTop: 18 }}>
        <div className="stepbar" role="list" aria-label="Demo steps" style={{ marginBottom: 20 }}>
          {STEPS.map((x, i) => <button key={x.k} role="listitem" aria-current={i === step ? "step" : undefined} className={i === step ? "on" : i < step ? "done" : ""} disabled={!reachable(i)} onClick={() => setStep(i)}>{i < step ? <Check size={12} /> : <span>{i + 1}</span>}{x.label}</button>)}
        </div>
        <div className="demo-layout">
          <div className="phone" data-testid="phone"><div className="phone-scroll">{phone()}</div></div>
          <div className="stack" style={{ gap: 18 }}>
            <AnimatePresence mode="wait">
              <motion.div key={s.k} initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -6 }} transition={{ duration: 0.3 }} className="stack" style={{ gap: 10 }}>
                <p className="eyebrow">Step {step + 1} of {STEPS.length}</p>
                <h2 className="caption">{s.cap}</h2>
                <ul className="stack" style={{ gap: 6 }}>{s.say.map((t) => <li key={t} className="row small" style={{ alignItems: "flex-start" }}><ShieldCheck size={16} style={{ color: "var(--primary)", flexShrink: 0, marginTop: 2 }} />{t}</li>)}</ul>
                {step === 8 && <div className="row"><Btn kind="outline" onClick={restart}><RotateCcw size={14} /> Run it again</Btn><Link className="fallon-button fallon-link" to="/">Back to Fallon</Link></div>}
              </motion.div>
            </AnimatePresence>
            <SponsorPanel big={step === 8} />
          </div>
        </div>
      </main>
    </div>
  );
}
export default function Demo() { useEffect(() => { document.title = "Guided demo · Fallon"; }, []); return <ZaraProvider ns="demo"><Inner /></ZaraProvider>; }
