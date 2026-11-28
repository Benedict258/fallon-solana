/**
 * Minimal functional UI to exercise every flow. Deliberately unstyled: the product frontend is
 * being redesigned separately and should reuse src/api.ts + the SDK, not this markup.
 */
import { useEffect, useState } from "react";
import nacl from "tweetnacl";
import { Transaction, PublicKey } from "@solana/web3.js";
import { PollarProvider, usePollar, addressForChain } from "@pollar/react";
import "@pollar/react/styles.css";
import { signApproval, receiptCommitment, randomSalt, type SignedQuote, type ShareScope } from "../../sdk/quote";
import { encryptForClinic } from "../../sdk/share";
import { summarize, type PeriodEntry } from "../../sdk/rules";
import { get, post , setAdminToken, hasAdminToken } from "./api";
import { loadCareKey, newCareKey, forgetCareKey } from "./carekey";
import { subscribeNotifications, realtimeConfigured, type LiveNotification, type LiveStatus } from "./realtime";

const POLLAR_KEY = import.meta.env.VITE_POLLAR_API_KEY as string | undefined;
const pre = (x: unknown) => <pre style={{ background: "#f4f4f4", padding: 8, overflow: "auto", maxHeight: 360, fontSize: 12 }}>{JSON.stringify(x, null, 2)}</pre>;
const usd = (base: string | number) => (Number(base) / 1e6).toFixed(2);

export function App() {
  const inner = <Shell />;
  return POLLAR_KEY ? <PollarProvider client={{ apiKey: POLLAR_KEY }}>{inner}</PollarProvider> : inner;
}

function PollarBar() {
  if (!POLLAR_KEY) return <span style={{ color: "#a00" }}>Pollar login off (VITE_POLLAR_API_KEY not set)</span>;
  return <PollarLogin />;
}
function PollarLogin() {
  const { isAuthenticated, wallets, openLoginModal, logout } = usePollar();
  const sol = isAuthenticated ? addressForChain(wallets as any, "SOLANA" as any) : null;
  return isAuthenticated
    ? <span>Pollar: signed in · Solana wallet <code>{String(sol ?? "provisioning…")}</code> <button onClick={() => logout()}>Sign out</button></span>
    : <button onClick={() => openLoginModal()}>Sign in with Pollar (email / Google)</button>;
}

function Shell() {
  const [tab, setTab] = useState<"her" | "clinic" | "sponsor">("her");
  const [cfg, setCfg] = useState<any>(null);
  useEffect(() => { get("/api/config").then(setCfg).catch((e) => setCfg({ error: String(e) })); }, []);
  return (
    <div style={{ fontFamily: "system-ui, sans-serif", maxWidth: 1100, margin: "0 auto", padding: 16 }}>
      <h2>Fallon · sponsored care wallet (functional demo UI)</h2>
      <div style={{ marginBottom: 8 }}><PollarBar /></div>
      <div style={{ fontSize: 12, color: "#555" }}>{cfg && !cfg.error ? <>cluster {cfg.cluster} · program <code>{cfg.programId}</code> · store {cfg.store} · {cfg.custody}</> : String(cfg?.error ?? "loading…")}</div>
      <nav style={{ display: "flex", gap: 8, margin: "12px 0" }}>
        {(["her", "clinic", "sponsor"] as const).map((t) => <button key={t} onClick={() => setTab(t)} style={{ fontWeight: tab === t ? 700 : 400 }}>{t === "her" ? "Beneficiary" : t === "clinic" ? "Clinic" : "Sponsor"}</button>)}
      </nav>
      {tab === "her" && <Her cfg={cfg} />}
      {tab === "clinic" && <Clinic />}
      {tab === "sponsor" && <Sponsor />}
      <p style={{ fontSize: 11, color: "#777" }}>Not a diagnosis. Demo clinics are simulated; devnet test-USDC has no value.</p>
    </div>
  );
}

function Her({ cfg }: { cfg: any }) {
  const [ck, setCk] = useState(loadCareKey());
  const [enrollment, setEnrollment] = useState<string | null>(localStorage.getItem("fallon.enrollment"));
  const [invite, setInvite] = useState("");
  const [state, setState] = useState<any>(null);
  const [periods, setPeriods] = useState<string>(() => {
    const d = (n: number) => new Date(Date.now() - n * 864e5).toISOString().slice(0, 10);
    return [d(160), d(112), d(66), d(20)].join("\n");
  });
  const [run, setRun] = useState<any>(null);
  const [out, setOut] = useState<any>(null);
  const [busy, setBusy] = useState(false);
  const act = async (f: () => Promise<any>) => { setBusy(true); try { setOut(await f()); } catch (e: any) { setOut({ error: e.message }); } finally { setBusy(false); } };
  useEffect(() => { if (cfg?.demo?.inviteExample) setInvite(cfg.demo.inviteExample); }, [cfg]);
  const refresh = async () => enrollment && setState(await get(`/api/enrollment/${enrollment}`).catch(() => null));
  useEffect(() => { refresh(); }, [enrollment]);

  const relay = async (body: any) => {
    const { transaction } = await post("/api/relay/build", body);
    const tx = Transaction.from(Buffer.from(transaction, "base64"));
    tx.addSignature(new PublicKey(ck!.publicKey), Buffer.from(nacl.sign.detached(tx.serializeMessage(), ck!.secretKey)));
    return post("/api/relay/submit", { transaction: tx.serialize({ requireAllSignatures: false }).toString("base64") });
  };
  const summary = summarize(periods.split(/\s+/).filter(Boolean).map((s) => ({ start: s } as PeriodEntry)), []);

  return (
    <div>
      <h3>1 · Care Key (on this device)</h3>
      {ck ? <p>Care Key <code>{ck.publicKey}</code> <button onClick={() => { forgetCareKey(); setCk(null); setEnrollment(null); }}>forget</button></p> : <button onClick={() => setCk(newCareKey())}>Create Care Key</button>}
      {ck && !enrollment && <p>Invite code <input value={invite} onChange={(e) => setInvite(e.target.value)} /> <button disabled={busy} onClick={() => act(async () => { const r = await post("/api/enroll/redeem", { code: invite, careKey: ck.publicKey }); localStorage.setItem("fallon.enrollment", r.enrollment); setEnrollment(r.enrollment); return r; })}>Enrol</button></p>}
      {enrollment && <>
        <p>Enrolment <code>{enrollment}</code> · status <b>{state?.status ?? "?"}</b> · spent {state ? usd(state.spentInPeriod) : "-"} / {state ? usd(state.periodCap) : "-"} USDC · auto-pay ≤ {state ? usd(state.autoPayThreshold) : "-"}</p>
        <button disabled={busy} onClick={() => act(async () => { const r = await relay({ kind: "set_policy", careKey: ck!.publicKey, policy: { policyNonce: Number(state?.policyNonce ?? 0) + 1, perVisitCap: "30000000", periodCap: "80000000", autoPayThreshold: "10000000", maxVisitsPerPeriod: 4, consentBits: 3 } }); await refresh(); return r; })}>Sign my policy (caps $30/visit, $80/period, auto-pay ≤ $10)</button>{" "}
        <button disabled={busy} onClick={() => act(async () => { const r = await relay({ kind: "revoke", careKey: ck!.publicKey }); await refresh(); return r; })}>Revoke enrolment</button>
        <h3>2 · Log periods (stays on device)</h3>
        <textarea rows={5} cols={20} value={periods} onChange={(e) => setPeriods(e.target.value)} />
        <div>cycles {JSON.stringify(summary.cycleLengths)} · flags {summary.flags.map((f) => f.code).join(", ") || "none"}</div>
        <h3>3 · Care Navigator</h3>
        <button disabled={busy || !summary.flags.length} onClick={() => act(async () => { const r = await post("/api/agent/run", { enrollment, flag: { ruleId: summary.flags[0].code, label: summary.flags[0].label, severity: "routine" }, autoExecute: true }); setRun(r); await refresh(); return r; })}>Find care for my flag</button>{" "}
        <button disabled={busy} onClick={() => act(async () => { const r = await post("/api/agent/run", { enrollment, flag: { ruleId: "follow_up", label: "follow-up" }, autoExecute: true }); setRun(r); await refresh(); return r; })}>Follow-up visit</button>
        {run?.decision === "needs_approval" && run.chosen && <div style={{ border: "2px solid #333", padding: 8, margin: "8px 0" }}>
          <b>Approval card</b>: {run.chosen.clinic.name} · ${run.chosen.priceUsd} · {new Date(run.chosen.slotStart * 1000).toLocaleString()} · saves ${run.shopping?.savingsVsMedianUsd ?? 0} vs median · funds reserved until {run.reservation ? new Date(run.reservation.expiresAt * 1000).toLocaleTimeString() : "-"}
          <div>Share with this clinic after payment: cycle lengths + flags (encrypted; key released only after payment confirms)</div>
          <button disabled={busy} onClick={() => act(async () => {
            const q: SignedQuote = run.chosen.quote;
            const scope: ShareScope = { fields: ["cycleLengths", "flags"], clinic: q.clinic, expiresAt: Math.floor(Date.now() / 1000) + 7 * 86400 };
            const approval = signApproval(ck!.secretKey, q, scope, Math.floor(Date.now() / 1000) + 900);
            const salt = randomSalt();
            const commitment = receiptCommitment(salt, ck!.publicKey, q.nonce);
            localStorage.setItem(`fallon.receipt.${q.nonce}`, JSON.stringify({ salt: Buffer.from(salt).toString("hex"), quote: q, shareScopeHash: approval.shareScopeHash }));
            const enc = encryptForClinic({ cycleLengths: summary.cycleLengths, flags: summary.flags.map((f) => f.code) }, run.chosen.clinic.boxPub);
            const r = await post("/api/agent/approve", { quote: q, approval, receiptCommitment: commitment.toString("hex"), shortlistHashes: run.shortlistHashes, runId: run.runId, share: { scope, ...enc } });
            localStorage.setItem("fallon.lastShare", r.shareId ?? ""); setRun(null); await refresh(); return r;
          })}>Approve with my Care Key (one signature: pay + share)</button>{" "}
          <button disabled={busy} onClick={() => act(async () => { const r = await post("/api/agent/decline", { enrollment, nonce: run.chosen.quote.nonce }); setRun(null); return r; })}>Decline</button>
        </div>}
        {run && pre({ decision: run.decision, reasons: run.decisionReasons, shopping: run.shopping, steps: run.steps, explanation: run.explanation?.text, paid: run.paid?.explorer })}
      </>}
      {out && pre(out)}
    </div>
  );
}

function Clinic() {
  const [list, setList] = useState<any[]>([]);
  const [sel, setSel] = useState<string>("");
  const [data, setData] = useState<any>(null);
  const [out, setOut] = useState<any>(null);
  const [url, setUrl] = useState("https://www.microafiahealthcare.co.ke/imaging-services");
  useEffect(() => { get("/api/clinics").then((l) => { setList(l); setSel(l[0]?.directoryId ?? ""); }); }, []);
  useEffect(() => { if (sel) get(`/api/clinic/${sel}`).then(setData).catch((e) => setData({ error: e.message })); }, [sel]);
  return (
    <div>
      <select value={sel} onChange={(e) => setSel(e.target.value)}>{list.map((c) => <option key={c.directoryId} value={c.directoryId}>{c.name} {c.active ? "" : "(paused)"}</option>)}</select>
      {data && <>
        <p>Payout balance {usd(data.payoutBalance ?? 0)} USDC · {data.bookings?.length ?? 0} paid bookings</p>
        <h4>Shared data (released only after on-chain payment)</h4>
        {(data.shares ?? []).map((s: any) => <div key={s.id}>{s.id} · fields {s.scope.fields.join(", ")} · {s.released ? "released" : "locked"} <button onClick={async () => setOut(await post("/api/share/release", { shareId: s.id }).catch((e) => ({ error: e.message })))}>Release key</button></div>)}
        {pre(data.bookings)}
      </>}
      <h4>Directory import (Firecrawl, public price pages)</h4>
      <input size={70} value={url} onChange={(e) => setUrl(e.target.value)} /> <button onClick={async () => setOut(await post("/api/ingest/firecrawl", { url, fxToUsd: { KES: 0.0077, KSH: 0.0077, NGN: 0.00065, GHS: 0.065 } }).catch((e) => ({ error: e.message })))}>Extract</button>
      {out && pre(out)}
    </div>
  );
}

function Sponsor() {
  const [s, setS] = useState<any>(null);
  const [view, setView] = useState<any>(null);
  const load = async () => setS(await get("/api/sponsor").catch((e) => ({ error: e.message })));
  useEffect(() => { load(); }, []);
  const show = async (p: Promise<any>) => { setView(await p.catch((e) => ({ error: e.message }))); load(); };
  return (
    <div>
      {s && !s.error && <>
        <p><b>{s.name}</b> · vault {s.custody?.vaultUsd} · reserved {s.custody?.reservedUsd} · <b>available {s.custody?.availableUsd} USDC</b> · paid {s.totals.paidUsd} · fees {s.totals.feesUsd} · {s.paused ? "PAUSED" : "active"}</p>
        <p style={{ fontSize: 12 }}>{s.custody?.note}</p>
        <p>Agent policy: per visit {usd(s.agentPolicy?.perVisitCap ?? 0)} · daily {usd(s.agentPolicy?.dailyCap ?? 0)} (spent today {usd(s.agentPolicy?.spentToday ?? 0)}) · auto-pay ≤ {usd(s.agentPolicy?.autoPayMax ?? 0)} · categories {s.agentPolicy?.categoryNames?.join(", ")} · allowlist {s.agentPolicy?.allowlist?.length}</p>
      </>}
      <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
        <button onClick={() => show(get("/api/sponsor/notifications"))}>Notifications</button>
        <button onClick={() => show(get("/api/sponsor/receipts"))}>Receipts</button>
        <a href="/api/sponsor/receipts?format=csv"><button>Export CSV</button></a>
        <button onClick={() => show(get("/api/sponsor/treasury"))}>Treasury agent</button>
        <button onClick={() => show(post("/api/demo/treasury/sign-topup"))}>Sign top-up draft (demo key)</button>
        <button onClick={() => show(post("/api/audit/run"))}>Run audit agent</button>
        <button onClick={() => show(get("/api/agent/ops"))}>Agent ops budget</button>
        <button onClick={() => { const t = prompt("Demo admin token (stored in this browser only; empty to clear)") ?? ""; setAdminToken(t.trim()); alert(t.trim() ? "Admin token set" : "Admin token cleared"); }}>{hasAdminToken() ? "Admin: on" : "Admin token"}</button>
        <button onClick={() => show(post("/api/sponsor/deposit", { amountUsd: 500 }))}>Deposit 500 test-USDC</button>
        <button onClick={() => show(post("/api/sponsor/pause", { paused: !s?.paused }))}>{s?.paused ? "Resume" : "Pause"} pool</button>
        <button onClick={() => show(get("/api/sponsor/digest"))}>Email digest (stub)</button>
      </div>
      {s?.address && <LiveNotifications sponsor={s.address} onChange={load} />}
      <h4>Clinics</h4>
      {(s?.clinics ?? []).map((c: any) => <div key={c.address}>{c.name} · {c.services.join(", ")} · {c.active ? "active" : "paused"} <button onClick={() => show(post("/api/sponsor/clinic", { clinic: c.address, active: !c.active }))}>{c.active ? "pause" : "re-activate"}</button></div>)}
      <p style={{ fontSize: 12 }}>Aggregates under k={s?.kThreshold} are hidden. No identities or health data are shown to sponsors.</p>
      {view && pre(view)}
    </div>
  );
}

/** Live feed: Supabase Realtime INSERTs on sponsor_notifications; polls the API every 20 s if Realtime is unavailable. */
const POLL_MS = 20_000;
function LiveNotifications({ sponsor, onChange }: { sponsor: string; onChange: () => void }) {
  const [items, setItems] = useState<LiveNotification[]>([]);
  const [status, setStatus] = useState<LiveStatus>("connecting");
  const [fresh, setFresh] = useState<Set<string>>(new Set());
  const merge = (list: LiveNotification[], mark = false) => setItems((prev) => {
    const seen = new Set(prev.map((x) => x.id));
    const add = list.filter((x) => !seen.has(x.id));
    if (mark && add.length) setFresh((f) => new Set([...f, ...add.map((x) => x.id)]));
    return [...add, ...prev].sort((a, b) => b.ts - a.ts).slice(0, 50);
  });
  const fetchAll = (mark = false) => get("/api/sponsor/notifications").then((r) => merge(r.notifications ?? [], mark)).catch(() => {});
  useEffect(() => { fetchAll(); }, [sponsor]);
  useEffect(() => subscribeNotifications(sponsor, (n) => { merge([n], true); onChange(); }, setStatus), [sponsor]);
  useEffect(() => {
    if (status !== "unavailable") return;
    const t = setInterval(() => fetchAll(true), POLL_MS);
    return () => clearInterval(t);
  }, [status, sponsor]);
  const label = status === "live" ? "● live (Supabase Realtime)" : status === "connecting" ? "connecting…" : `polling every ${POLL_MS / 1000}s${realtimeConfigured ? " (Realtime unavailable)" : " (Realtime not configured)"}`;
  return (
    <div data-testid="live-notifications" style={{ border: "1px solid #ddd", padding: 8, margin: "8px 0" }}>
      <b>Notifications</b> <span data-testid="live-status" style={{ fontSize: 12, color: status === "live" ? "#070" : "#a60" }}>{label}</span>
      <button style={{ marginLeft: 8 }} onClick={() => fetchAll(true)}>Refresh</button>
      <div style={{ maxHeight: 220, overflow: "auto", fontSize: 13 }}>
        {items.length === 0 && <div style={{ color: "#888" }}>No notifications yet.</div>}
        {items.map((n) => (
          <div key={n.id} style={{ padding: "3px 0", borderBottom: "1px solid #f0f0f0", background: fresh.has(n.id) ? "#fffbe0" : undefined }}>
            <span style={{ color: n.severity === "warning" ? "#a60" : n.severity === "critical" ? "#a00" : "#333" }}>{n.title}</span>
            <span style={{ color: "#888", fontSize: 11 }}> · {new Date(n.ts * 1000).toLocaleString()}</span>
            <div style={{ color: "#555", fontSize: 12 }}>{n.body}</div>
          </div>
        ))}
      </div>
    </div>
  );
}
