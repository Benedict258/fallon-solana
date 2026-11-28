/** Sponsor console (SP-xx): money facts only, k-gated, live notifications, Top up and Pause only. No withdraw anywhere. */
import { lazy, Suspense, useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { NavLink, Route, Routes, Link } from "react-router-dom";
import { motion, AnimatePresence } from "framer-motion";
import { toast } from "sonner";
import { ShieldCheck, Pause, Play, Plus, Download, ExternalLink, Radio, KeyRound, Lock, AlertTriangle } from "lucide-react";
import { Wordmark } from "@/components/fallon/shared";
import { Btn, DemoBadge, ErrorNote, Sheet, Spinner, errMsg } from "@/components/app/kit";
import { get, post, presenterKey, pools } from "@/lib/api";
import { Wallets, ConnectButton, useSigner } from "./wallet";
import MyPool, { PAUSE_LINE } from "./MyPool";
import { usd, kGate, when, short, clinicName, isSimulated } from "@/lib/format";
import { subscribeNotifications, realtimeConfigured, type LiveNotification, type LiveStatus } from "@/lib/realtime";

export function useSponsor() {
  const [sp, setSp] = useState<any>(null);
  const [err, setErr] = useState<string | null>(null);
  const load = useCallback(() => get("/api/sponsor").then((d) => { setSp(d); setErr(null); }).catch((e) => setErr(errMsg(e))), []);
  useEffect(() => { load(); const t = setInterval(load, 20000); return () => clearInterval(t); }, [load]);
  return { sp, err, load };
}

export function useLiveNotifications(sponsor?: string, onAny?: () => void) {
  const [items, setItems] = useState<(LiveNotification & { fresh?: boolean })[]>([]);
  const [status, setStatus] = useState<LiveStatus>("connecting");
  const poll = useCallback(() => get("/api/sponsor/notifications").then((d) => setItems((cur) => { const fresh = new Set(cur.map((x) => x.id)); return d.notifications.map((n: any) => ({ ...n, fresh: cur.length > 0 && !fresh.has(n.id) })); })).catch(() => undefined), []);
  useEffect(() => { poll(); }, [poll]);
  useEffect(() => {
    if (!sponsor) return;
    const off = subscribeNotifications(sponsor, (n) => { setItems((cur) => (cur.some((x) => x.id === n.id) ? cur : [{ ...n, fresh: true }, ...cur])); onAny?.(); }, setStatus);
    return off;
  }, [sponsor]);
  useEffect(() => { if (status !== "unavailable") return; const t = setInterval(poll, 8000); return () => clearInterval(t); }, [status, poll]);
  return { items, status, poll };
}

export function LiveFeed({ items, status, limit = 8 }: { items: (LiveNotification & { fresh?: boolean })[]; status: LiveStatus; limit?: number }) {
  return (
    <div className="card">
      <div className="between" style={{ marginBottom: 6 }}>
        <h3>Live notifications</h3>
        <span className="row tiny muted"><span className={`live-dot ${status === "live" ? "" : "off"}`} />{status === "live" ? "Live" : status === "connecting" ? "Connecting…" : realtimeConfigured ? "Polling" : "Polling"}</span>
      </div>
      <AnimatePresence initial={false}>
        {items.slice(0, limit).map((n) => (
          <motion.div key={n.id} layout initial={{ opacity: 0, y: -8 }} animate={{ opacity: 1, y: 0 }} className={`note-item ${n.fresh ? "fresh" : ""}`}>
            <div className="between"><strong className="small" style={{ fontWeight: 500, color: n.severity === "warning" || n.severity === "critical" ? "var(--destructive)" : "var(--ink)" }}>{n.title}</strong><span className="tiny muted">{when(n.ts)}</span></div>
            <p className="tiny muted">{n.body}</p>
          </motion.div>
        ))}
      </AnimatePresence>
      {items.length === 0 && <p className="small muted">No notifications yet.</p>}
    </div>
  );
}

function PresenterKeyButton() {
  const [open, setOpen] = useState(false);
  const [v, setV] = useState("");
  const has = !!presenterKey.get();
  return (
    <>
      <button className="chip" onClick={() => setOpen(true)} title="Presenter key for admin demo actions" aria-label="Presenter key"><KeyRound size={14} /><span className="hide-sm">{has ? "Presenter key set" : "Presenter key"}</span></button>
      <Sheet open={open} onClose={() => setOpen(false)} title="Presenter key">
        <p className="small muted">Only needed to pause or resume the pool during a live demo. It stays in this browser tab and is sent only to this site. It is never part of the app.</p>
        <input type="password" autoComplete="off" className="code-input" style={{ fontSize: 16, letterSpacing: 0, textTransform: "none", marginTop: 12 }} value={v} onChange={(e) => setV(e.target.value)} placeholder="Paste presenter key" />
        <div className="row" style={{ marginTop: 14 }}>
          <Btn onClick={() => { presenterKey.set(v.trim()); setV(""); setOpen(false); toast.success("Presenter key saved for this tab"); }} disabled={!v.trim()}>Save for this tab</Btn>
          {has && <Btn kind="outline" onClick={() => { presenterKey.set(""); setOpen(false); }}>Forget</Btn>}
        </div>
      </Sheet>
    </>
  );
}

function Shell({ children }: { children: ReactNode }) {
  return (
    <div className="app-bg">
      <header className="app-top sp-head">
        <Wordmark />
        <nav className="sp-nav row" aria-label="Sponsor" style={{ gap: 2 }}>
          <NavLink end to="/sponsor">Overview</NavLink><NavLink to="/sponsor/receipts">Receipts</NavLink><NavLink to="/sponsor/clinics">Clinics</NavLink><NavLink to="/sponsor/impact">Impact</NavLink><NavLink to="/sponsor/pool">My pool</NavLink><NavLink to="/sponsor/pollar">Pollar</NavLink>
        </nav>
        <div className="row"><DemoBadge>Devnet</DemoBadge><ConnectButton />{!pools.sponsor.get() && <PresenterKeyButton />}</div>
      </header>
      <PoolBar />
      <main className="app-wide">{children}</main>
    </div>
  );
}

/** Which pool the console shows: the shared demo pool, or a pool you opened with your wallet. */
function PoolBar() {
  const [list, setList] = useState<any>(null);
  const cur = pools.sponsor.get();
  useEffect(() => { get("/api/pools", { pool: null }).then(setList).catch(() => undefined); }, []);
  const choose = (v: string) => { pools.sponsor.set(v === "demo" ? null : v); location.reload(); };
  if (!list) return null;
  return (
    <div className="app-wide row small" style={{ gap: 8, paddingTop: 8, paddingBottom: 0, flexWrap: "wrap" }}>
      <span className="muted">Viewing pool:</span>
      <select aria-label="Pool" data-testid="pool-select" value={cur ?? "demo"} onChange={(e) => choose(e.target.value)} style={{ padding: "4px 8px", borderRadius: 8, border: "1px solid var(--line, #ddd)", background: "transparent" }}>
        <option value="demo">Shared demo pool (Meridia)</option>
        {list.pools.map((p: any) => <option key={p.pool} value={p.pool}>{p.name}{p.focus ? ` · ${p.focus.slice(0, 40)}` : ""}</option>)}
      </select>
    </div>
  );
}

const Stat = ({ l, v, hint }: { l: string; v: ReactNode; hint?: string }) => <div className="stat"><div className="l">{l}</div><div className="v">{v}</div>{hint && <div className="tiny muted">{hint}</div>}</div>;

function Dashboard() {
  const { sp, err, load } = useSponsor();
  const { items, status } = useLiveNotifications(sp?.address, load);
  const [cats, setCats] = useState<any[]>([]);
  const [top, setTop] = useState(false);
  const [amt, setAmt] = useState(25);
  const [busy, setBusy] = useState<string | null>(null);
  const [aerr, setAerr] = useState<string | null>(null);
  useEffect(() => { get("/api/sponsor/categories").then((d) => setCats(d.categories ?? [])).catch(() => undefined); }, [items.length]);
  const topUp = async () => {
    setBusy("top"); setAerr(null);
    try { await post("/api/demo/topup", { amountUsd: amt }); toast.success(`Pool topped up by ${usd(amt, 0)}`); setTop(false); load(); } catch (e) { setAerr(errMsg(e)); } finally { setBusy(null); }
  };
  const w = useSigner();
  const own = !!pools.sponsor.get();
  const [custom, setCustom] = useState("250");
  const walletTopUp = async () => {
    const a = Number(custom);
    setBusy("wtop"); setAerr(null);
    try { const r = await w.run("/api/pools/build-fund", { funder: w.address, amountUsd: a }); toast.success(`Pool topped up by ${usd(a)} from your wallet`, { description: r.signatures?.[0]?.slice(0, 16) + "…" }); setTop(false); load(); } catch (e) { setAerr(errMsg(e)); } finally { setBusy(null); }
  };
  // Pause is shown only to the pool owner: your connected wallet for your own pool, the presenter key for the demo pool.
  const isOwner = own ? !!(w.address && sp?.authority === w.address) : !!presenterKey.get();
  const pause = async () => {
    setBusy("pause");
    try {
      if (own) await w.run("/api/pools/build-pause", { authority: w.address, paused: !sp.paused });
      else await post("/api/sponsor/pause", { paused: !sp.paused }, { admin: true });
      toast.success(sp.paused ? "Pool resumed" : "Pool paused. No new payments until you resume."); load();
    } catch (e) { toast.error(errMsg(e)); } finally { setBusy(null); }
  };
  if (!sp) return <Shell>{err ? <ErrorNote error={err} /> : <div className="row muted"><Spinner /> Loading pool…</div>}</Shell>;
  const c = sp.custody ?? {};
  return (
    <Shell>
      <div className="between" style={{ flexWrap: "wrap", marginBottom: 18 }}>
        <div><p className="eyebrow">Sponsor · {sp.name}</p><h1 className="screen-title">{own ? sp.name : "Meridia Women's Health Benefit"}</h1><p className="screen-sub">Program-owned pool on Solana devnet, paid in USDC test tokens. Money facts only: no names, no reasons for visits.</p></div>
        <div className="row">
          <Btn onClick={() => setTop(true)}><Plus size={16} /> Top up</Btn>
          {isOwner && <span title={PAUSE_LINE}><Btn kind="outline" busy={busy === "pause"} onClick={pause}>{sp.paused ? <><Play size={16} /> Resume</> : <><Pause size={16} /> Pause</>}</Btn></span>}
        </div>
      </div>
      {isOwner && <p className="tiny muted" style={{ marginTop: -10, marginBottom: 14, textAlign: "right" }}>Pause: {PAUSE_LINE}</p>}
      {sp.paused && <div className="card row" style={{ marginBottom: 14, background: "var(--warning-tint)", borderColor: "var(--warning)" }}><AlertTriangle size={18} /> Paused. No new payments will be made until you resume.</div>}
      <div className="grid-4">
        <Stat l="Available for care" v={usd(c.availableUsd ?? sp.totals?.budgetAvailableUsd, 0)} />
        <Stat l="Held for booked visits" v={usd(c.reservedUsd ?? 0)} hint="Returns to available if declined or expired" />
        <Stat l="Paid to clinics" v={usd(sp.totals?.paidUsd)} hint={`Fees ${usd(sp.totals?.feesUsd)} · capped at 5%`} />
        <Stat l="Visits paid" v={kGate(sp.totals?.payments)} hint={`${kGate(sp.activeEnrollments)} active members`} />
      </div>
      <p className="tiny muted row" style={{ margin: "10px 0 20px" }}><Lock size={13} /> {c.note ?? "Funds are committed to care and cannot be withdrawn."} There is no withdraw button.</p>
      <div className="grid-2">
        <div className="stack">
          <LiveFeed items={items} status={status} />
          <RecentReceipts n={items.length} />
        </div>
        <div className="stack">
          <div className="card stack" style={{ gap: 12 }}>
            <h3>Care budgets</h3>
            {cats.map((k) => { const pct = k.budgetUsd ? Math.min(100, ((k.spentUsd + k.heldUsd) / k.budgetUsd) * 100) : 0; return (
              <div key={k.category}><div className="between small"><span>{k.label}</span><span className="muted">{usd(k.remainingUsd, 0)} left of {usd(k.budgetUsd, 0)}</span></div><div className="budget-bar" style={{ marginTop: 6 }}><span style={{ width: `${pct}%` }} /></div></div>); })}
          </div>
          <div className="card stack" style={{ gap: 8 }}>
            <h3>Agent limits</h3>
            <div className="between small"><span className="muted">Per visit</span><span>{usd(Number(sp.agentPolicy?.perVisitCap ?? sp.maxPerVisit) / 1e6, 0)}</span></div>
            <div className="between small"><span className="muted">Per day</span><span>{sp.agentPolicy?.dailyCap ? usd(Number(sp.agentPolicy.dailyCap) / 1e6, 0) : "—"}</span></div>
            <div className="between small"><span className="muted">Pays without asking up to</span><span>{sp.agentPolicy?.autoPayMax ? usd(Number(sp.agentPolicy.autoPayMax) / 1e6, 0) : "—"}</span></div>
            <p className="tiny muted">Enforced by the on-chain program. The AI explains; it never moves money.</p>
          </div>
        </div>
      </div>
      <Sheet open={top} onClose={() => !busy && setTop(false)} title="Top up the pool">
        <p className="small muted">Adds devnet test-USDC to the program-owned vault. Once in, funds can only pay clinics for care.</p>
        <h3 style={{ marginTop: 14 }}>From your wallet, any amount</h3>
        {w.address ? (
          <div className="row" style={{ margin: "10px 0", gap: 8 }}>
            <input aria-label="Top-up amount" className="code-input" style={{ width: 140, fontSize: 16, letterSpacing: 0 }} inputMode="decimal" value={custom} onChange={(e) => setCustom(e.target.value.replace(/[^0-9.]/g, ""))} />
            <Btn busy={busy === "wtop"} disabled={!(Number(custom) > 0)} onClick={walletTopUp}>Top up {Number(custom) > 0 ? usd(Number(custom)) : ""}</Btn>
          </div>
        ) : <div className="row" style={{ margin: "10px 0" }}><ConnectButton /><span className="tiny muted">Need test-USDC? <Link to="/sponsor/pool">Get test funds</Link></span></div>}
        <ErrorNote error={aerr} />
        {!own && (<>
          <h3 style={{ marginTop: 14 }}>Shared demo top-up</h3>
          <p className="tiny muted">Server-funded so judges can try it without a wallet; capped at {usd(100, 0)} per click.</p>
          <div className="row" style={{ margin: "10px 0", gap: 8 }}>{[10, 25, 50, 100].map((a) => <button key={a} className="chip" aria-pressed={amt === a} onClick={() => setAmt(a)}>{usd(a, 0)}</button>)}</div>
          <div className="row"><Btn kind="outline" busy={busy === "top"} onClick={topUp}>Demo top-up {usd(amt, 0)}</Btn><DemoBadge>Devnet demo</DemoBadge></div>
        </>)}
        <p className="small muted" style={{ marginTop: 14 }}>No Solana wallet? <Link to="/sponsor/pollar">Sign in with Pollar (email or Google) and give</Link>.</p>
      </Sheet>
    </Shell>
  );
}

export function VerifyInline({ sig }: { sig: string }) {
  const [r, setR] = useState<any>(null);
  const [busy, setBusy] = useState(false);
  const go = () => { setBusy(true); get(`/api/receipts/${sig}/verify`).then(setR).catch((e) => setR({ error: errMsg(e) })).finally(() => setBusy(false)); };
  if (r?.valid) return <span className="receipt-status"><ShieldCheck size={14} /> Verified</span>;
  if (r) return <span className="pill pill-warn">{r.error ?? (r.found ? "Not valid" : "Not indexed yet")}</span>;
  return <button className="chip" onClick={go} disabled={busy}>{busy ? <Spinner size={12} /> : <ShieldCheck size={14} />} Verify</button>;
}

function RecentReceipts({ n }: { n: number }) {
  const [rs, setRs] = useState<any[]>([]);
  useEffect(() => { get("/api/sponsor/receipts").then((d) => setRs(d.receipts ?? [])).catch(() => undefined); }, [n]);
  return (
    <div className="card">
      <div className="between"><h3>Latest receipts</h3><Link className="small" to="/sponsor/receipts">All receipts</Link></div>
      <ReceiptTable rows={rs.slice(0, 5)} />
    </div>
  );
}

function ReceiptTable({ rows }: { rows: any[] }) {
  return (
    <div style={{ overflowX: "auto" }}>
      <table className="table">
        <thead><tr><th>When</th><th>Clinic</th><th>Amount</th><th>Fee</th><th>Proof</th></tr></thead>
        <tbody>{rows.map((r) => (
          <tr key={r.signature}>
            <td className="small">{when(r.ts)}</td>
            <td className="small">{clinicName(r.clinicName)} {isSimulated(r.clinicName) && <DemoBadge>sim</DemoBadge>}</td>
            <td>{usd(Number(r.amount) / 1e6)}</td>
            <td className="small muted">{usd(Number(r.fee) / 1e6)}</td>
            <td><div className="row" style={{ gap: 6 }}><VerifyInline sig={r.signature} /><a className="tiny muted row" href={r.explorer} target="_blank" rel="noreferrer" title="Open in Solana Explorer">{short(r.signature)} <ExternalLink size={12} /></a></div></td>
          </tr>))}
        </tbody>
      </table>
      {rows.length === 0 && <p className="small muted">No receipts yet.</p>}
    </div>
  );
}

function Receipts() {
  const [d, setD] = useState<any>(null);
  useEffect(() => { get("/api/sponsor/receipts").then(setD).catch(() => undefined); }, []);
  return (
    <Shell>
      <div className="between" style={{ flexWrap: "wrap", marginBottom: 16 }}>
        <div><p className="eyebrow">Receipts</p><h1 className="screen-title">Every payment, provable</h1><p className="screen-sub">Each receipt is a leaf in an on-chain Merkle root. Anyone can verify it. It shows money facts only.</p></div>
        <a className="fallon-button fallon-outline" href="/api/sponsor/receipts?format=csv"><Download size={16} /> Export CSV</a>
      </div>
      {d && <div className="grid-4" style={{ marginBottom: 16 }}><Stat l="Receipts" v={d.count} /><Stat l="Paid" v={usd(d.totals?.amountUsd)} /><Stat l="Fees" v={usd(d.totals?.feeUsd)} /><Stat l="Public check" v={<Link to="/verify" className="small">Verify page</Link>} /></div>}
      <div className="card">{d ? <ReceiptTable rows={d.receipts} /> : <Spinner />}</div>
    </Shell>
  );
}

function Clinics() {
  const { sp } = useSponsor();
  const { items } = useLiveNotifications(sp?.address);
  const [dir, setDir] = useState<any[]>([]);
  const [rep, setRep] = useState<any>({});
  useEffect(() => { get("/api/clinics").then(setDir).catch(() => undefined); get("/api/clinics/reputation").then((d) => setRep(d.reputation ?? {})).catch(() => undefined); }, []);
  const reroutes = items.filter((n) => ["clinic_paused", "low_rating", "price_spike", "audit_flag"].includes(n.kind));
  const onChain = useMemo(() => new Map((sp?.clinics ?? []).map((c: any) => [c.name, c])), [sp]);
  return (
    <Shell>
      <p className="eyebrow">Clinics</p><h1 className="screen-title">Clinic reputation</h1>
      <p className="screen-sub" style={{ marginBottom: 16 }}>Ratings come only from paid visits and show after 5. A watchdog pauses clinics that overcharge or get poor ratings, and Care Navigator reroutes to the next best one.</p>
      <div className="grid-2">
        <div className="card">
          <table className="table"><thead><tr><th>Clinic</th><th>Status</th><th>Rating</th><th>Ratings</th></tr></thead>
            <tbody>{dir.map((c) => { const oc: any = onChain.get(c.name); const r = oc ? rep[oc.address] : undefined; return (
              <tr key={c.directoryId}><td className="small">{clinicName(c.name)} {isSimulated(c.name) && <DemoBadge>sim</DemoBadge>}<div className="tiny muted">{c.city}</div></td>
                <td>{oc ? (oc.active ? <span className="pill pill-ok">Active</span> : <span className="pill pill-err">Paused</span>) : <span className="pill">Not onboarded</span>}</td>
                <td className="small">{r?.avg != null ? `${r.avg} / 5` : "Shown after 5"}</td><td className="small muted">{r ? kGate(r.count) : "0"}</td></tr>); })}
            </tbody></table>
        </div>
        <div className="card"><h3>Reroutes and watchdog</h3>
          {reroutes.length === 0 ? <p className="small muted" style={{ marginTop: 6 }}>No clinic has been paused or rerouted.</p> : reroutes.map((n) => <div key={n.id} className="note-item"><strong className="small" style={{ fontWeight: 500 }}>{n.title}</strong><p className="tiny muted">{n.body}</p></div>)}
        </div>
      </div>
    </Shell>
  );
}

function Impact() {
  const [d, setD] = useState<any>(null);
  useEffect(() => { get("/api/sponsor/impact").then(setD).catch(() => undefined); }, []);
  return (
    <Shell>
      <p className="eyebrow">Impact</p><h1 className="screen-title">What your pool did</h1>
      <p className="screen-sub" style={{ marginBottom: 16 }}>Any number below 5 is shown as “Fewer than 5”, so nobody can be singled out.</p>
      {!d ? <Spinner /> : (
        <>
          <div className="grid-4">
            <Stat l="Visits paid" v={kGate(d.visitsPaid)} /><Stat l="Paid to clinics" v={usd(d.paidUsd)} /><Stat l="Approved by her" v={kGate(d.approvedByHer)} /><Stat l="Patterns caught early" v={kGate(d.redFlagsCaughtEarly)} />
            <Stat l="Clinics used" v={kGate(d.clinicsUsed)} /><Stat l="Average rating" v={d.averageRating ?? "Fewer than 5"} /><Stat l="Follow-up rate" v={d.followUpRatePct != null ? `${d.followUpRatePct}%` : "—"} /><Stat l="Saved by comparing quotes" v={d.quoteShoppingSavingsUsd != null ? usd(d.quoteShoppingSavingsUsd) : "Fewer than 5"} />
          </div>
          <div className="card" style={{ marginTop: 16 }}><h3>By care category</h3>
            <table className="table"><thead><tr><th>Category</th><th>Visits</th><th>Spent</th></tr></thead><tbody>
              {(d.spendPerCareCategory ?? []).map((c: any) => <tr key={c.category}><td className="small">{c.label}</td><td>{kGate(c.visits)}</td><td>{c.spentUsd != null ? usd(c.spentUsd) : "Fewer than 5"}</td></tr>)}
            </tbody></table>
          </div>
        </>
      )}
    </Shell>
  );
}

const PollarGive = lazy(() => import("./PollarGive"));
export default function Sponsor() {
  return <Wallets><Routes><Route index element={<Dashboard />} /><Route path="pool" element={<Shell><MyPool /></Shell>} /><Route path="receipts" element={<Receipts />} /><Route path="clinics" element={<Clinics />} /><Route path="impact" element={<Impact />} /><Route path="pollar" element={<Shell><Suspense fallback={<Spinner />}><PollarGive /></Suspense></Shell>} /></Routes></Wallets>;
}
