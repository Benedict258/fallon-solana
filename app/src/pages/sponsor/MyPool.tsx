/** "My pool": connect a Solana wallet, get devnet test funds, open your own care pool, share its invite code,
 * top up any amount from your wallet, and (owner only) pause. The wallet signs everything; Fallon builds and relays. */
import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { toast } from "sonner";
import { Copy, ExternalLink, Pause, Play, Plus, Droplets, Ticket } from "lucide-react";
import { Btn, DemoBadge, ErrorNote, Spinner, errMsg } from "@/components/app/kit";
import { get, post, pools } from "@/lib/api";
import { usd } from "@/lib/format";
import { ConnectButton, useSigner } from "./wallet";

const tx = (s: string) => `https://explorer.solana.com/tx/${s}?cluster=devnet`;
const TxLink = ({ s, label }: { s: string; label: string }) => <a className="small row" style={{ gap: 4 }} href={tx(s)} target="_blank" rel="noreferrer" data-testid="tx-link">{label} <ExternalLink size={12} /> <code className="tiny">{s.slice(0, 10)}…</code></a>;
export const PAUSE_LINE = "Stops new payments from your pool; funds stay in the pool and nobody can withdraw.";

export default function MyPool() {
  const w = useSigner();
  const [bal, setBal] = useState<{ sol: number; testUsdc: number } | null>(null);
  const [mine, setMine] = useState<any>(null);
  const [sp, setSp] = useState<any>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [sigs, setSigs] = useState<{ label: string; s: string }[]>([]);
  const [invites, setInvites] = useState<any[] | null>(null);
  const [form, setForm] = useState({ name: "", contactName: "", contactEmail: "", focus: "", country: "" });
  const [faucetAmt, setFaucetAmt] = useState("1000");
  const [topAmt, setTopAmt] = useState("250");
  const addr = w.address;

  const refresh = useCallback(async () => {
    if (!addr) { setBal(null); setMine(null); setSp(null); return; }
    const [b, m] = await Promise.all([get(`/api/wallet/${addr}`), get(`/api/pools/of/${addr}`)]);
    setBal(b); setMine(m);
    if (m.pool) setSp(await get("/api/sponsor", { pool: m.pool }).catch(() => null));
  }, [addr]);
  useEffect(() => { refresh().catch((e) => setErr(errMsg(e))); setInvites(null); setSigs([]); }, [refresh]);
  const act = async (k: string, f: () => Promise<void>) => { setBusy(k); setErr(null); try { await f(); } catch (e) { setErr(errMsg(e)); } finally { setBusy(null); } };
  const log = (label: string, list: string[]) => setSigs((cur) => [...list.map((s, i) => ({ label: list.length > 1 ? `${label} ${i + 1}/${list.length}` : label, s })), ...cur]);

  const faucet = () => act("faucet", async () => {
    const r = await post("/api/wallet/faucet", { wallet: addr, amountUsd: Number(faucetAmt) || 0 }, { pool: null });
    if (r.signature) log("Faucet", [r.signature]);
    toast.success(`Wallet now holds ${r.testUsdc} test-USDC${r.solSent ? ` and got ${r.solSent} devnet SOL for fees` : ""}`);
    await refresh();
  });
  const create = () => act("create", async () => {
    const b = await post("/api/pools/build-create", { authority: addr, ...form }, { pool: null });
    const signed = await w.signAll(b.transactions);
    const r = await post("/api/pools/submit-create", { authority: addr, transactions: signed }, { pool: null });
    log("Create pool", r.signatures);
    setInvites([{ code: r.invite, status: "issued", uses: 0 }]);
    pools.sponsor.set(r.pool);
    toast.success("Your pool is live on devnet");
    await refresh();
  });
  const topUp = () => act("top", async () => {
    const amt = Number(topAmt);
    const r = await w.run("/api/pools/build-fund", { funder: addr, amountUsd: amt }, mine.pool);
    log(`Top up ${usd(amt)}`, r.signatures);
    toast.success(`Added ${usd(amt)} to your pool`);
    await refresh();
  });
  const pause = () => act("pause", async () => {
    const r = await w.run("/api/pools/build-pause", { authority: addr, paused: !sp?.paused }, mine.pool);
    log(sp?.paused ? "Resume" : "Pause", r.signatures);
    await refresh();
  });
  const showInvites = (fresh: boolean) => act("inv", async () => {
    const proof = await w.ownerProof(fresh ? "new_invite" : "list_invites");
    const r = await post(fresh ? "/api/pools/invites/new" : "/api/pools/invites", proof, { pool: null });
    setInvites(r.invites);
  });
  const copy = (c: string) => { navigator.clipboard?.writeText(c); toast.success("Invite code copied"); };
  const isOwner = !!(sp && addr && sp.authority === addr);

  return (
    <div className="stack" style={{ gap: 16 }}>
      <div className="between" style={{ flexWrap: "wrap", gap: 12 }}>
        <div><p className="eyebrow">Your own pool</p><h1 className="screen-title">Open and run a care pool</h1>
          <p className="screen-sub">Connect a Solana wallet (Phantom, Solflare or another Solana wallet) set to devnet. Your wallet signs; Fallon only builds and relays the transactions. Test-USDC has no value.</p></div>
        <div className="row"><ConnectButton /><DemoBadge>Devnet</DemoBadge></div>
      </div>
      <ErrorNote error={err} />
      {!addr ? <div className="card"><p className="small muted">Connect a wallet to start. No wallet? <Link to="/sponsor/pollar">Give with Pollar</Link> using email or Google instead.</p></div> : (
        <>
          <div className="card stack" style={{ gap: 10 }}>
            <div className="between"><h3>1 · Test funds</h3><span className="small muted" data-testid="wallet-balance">{bal ? `${bal.testUsdc.toLocaleString()} test-USDC · ${bal.sol.toFixed(3)} SOL` : <Spinner />}</span></div>
            <p className="small muted">Mints devnet test-USDC to your wallet and, if it is low, sends a little devnet SOL for fees and account rent.</p>
            <div className="row" style={{ gap: 8 }}><input aria-label="Faucet amount" className="code-input" style={{ width: 140, fontSize: 16, letterSpacing: 0 }} inputMode="decimal" value={faucetAmt} onChange={(e) => setFaucetAmt(e.target.value.replace(/[^0-9.]/g, ""))} />
              <Btn busy={busy === "faucet"} onClick={faucet}><Droplets size={16} /> Get test funds</Btn></div>
          </div>
          {mine && !mine.pool && (
            <div className="card stack" style={{ gap: 10 }} data-testid="create-pool">
              <h3>2 · Your organisation</h3>
              <p className="small muted">The name is stored on-chain with your pool. Contact details stay off-chain in Fallon's store and are not shown publicly.</p>
              {([["name", "Organisation name (on-chain, 3–32 characters)"], ["contactName", "Contact person"], ["contactEmail", "Contact email"], ["focus", "Focus (for example: menstrual health for university students)"], ["country", "Country"]] as const).map(([k, l]) => (
                <label key={k} className="stack small" style={{ gap: 4 }}>{l}<input name={k} className="code-input" style={{ fontSize: 15, letterSpacing: 0, textTransform: "none" }} maxLength={k === "name" ? 32 : 200} value={(form as any)[k]} onChange={(e) => setForm({ ...form, [k]: e.target.value })} /></label>))}
              <Btn busy={busy === "create"} disabled={form.name.trim().length < 3 || (bal?.sol ?? 0) < 0.02} onClick={create}>Create my pool</Btn>
              <p className="tiny muted">Your wallet signs two transactions: create the pool and its vault, register the directory clinics, and set the agent's limits. Needs about 0.02 devnet SOL.</p>
            </div>
          )}
          {mine?.pool && sp && (
            <>
              <div className="card stack" style={{ gap: 8 }} data-testid="my-pool">
                <div className="between" style={{ flexWrap: "wrap" }}><h3>{sp.name}</h3>{sp.paused ? <span className="pill pill-err">Paused</span> : <span className="pill pill-ok">Active</span>}</div>
                <div className="between small"><span className="muted">Available for care</span><strong data-testid="pool-available">{usd(Number(sp.custody?.availableUsd ?? sp.totals?.budgetAvailableUsd ?? 0))}</strong></div>
                <div className="between small"><span className="muted">Pool address</span><a href={`https://explorer.solana.com/address/${mine.pool}?cluster=devnet`} target="_blank" rel="noreferrer"><code className="tiny">{mine.pool.slice(0, 6)}…{mine.pool.slice(-6)}</code></a></div>
                <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
                  <Link className="chip" to="/sponsor" onClick={() => pools.sponsor.set(mine.pool)}>Open in the sponsor console</Link>
                </div>
              </div>
              <div className="card stack" style={{ gap: 10 }}>
                <h3>Top up from your wallet</h3>
                <p className="small muted">Any amount your wallet holds. Once in the pool, test-USDC can only pay verified clinics for care.</p>
                <div className="row" style={{ gap: 8 }}><input aria-label="Top-up amount" name="topup" className="code-input" style={{ width: 140, fontSize: 16, letterSpacing: 0 }} inputMode="decimal" value={topAmt} onChange={(e) => setTopAmt(e.target.value.replace(/[^0-9.]/g, ""))} />
                  <Btn busy={busy === "top"} disabled={!(Number(topAmt) > 0)} onClick={topUp}><Plus size={16} /> Top up {Number(topAmt) > 0 ? usd(Number(topAmt)) : ""}</Btn></div>
              </div>
              <div className="card stack" style={{ gap: 10 }}>
                <h3><Ticket size={16} /> Invite members</h3>
                <p className="small muted">Members join your pool with this code on the Fallon app. Each person gets their own Care Key; the code can be shared with your group.</p>
                {invites ? invites.map((i) => <div key={i.code} className="between"><code data-testid="invite-code" style={{ fontSize: 18 }}>{i.code}</code><span className="row tiny muted" style={{ gap: 8 }}>{i.uses ?? 0} joined <button className="chip" onClick={() => copy(i.code)}><Copy size={13} /> Copy</button></span></div>)
                  : <Btn kind="outline" busy={busy === "inv"} onClick={() => showInvites(false)}>Show my invite codes (sign a message)</Btn>}
                {invites && <Btn kind="outline" busy={busy === "inv"} onClick={() => showInvites(true)}>New invite code</Btn>}
              </div>
              {isOwner && (
                <div className="card stack" style={{ gap: 8 }}>
                  <h3>{sp.paused ? "Resume payments" : "Pause payments"}</h3>
                  <p className="small muted">{PAUSE_LINE}</p>
                  <div><Btn kind="outline" busy={busy === "pause"} onClick={pause}>{sp.paused ? <><Play size={16} /> Resume</> : <><Pause size={16} /> Pause</>}</Btn></div>
                </div>
              )}
            </>
          )}
          {sigs.length > 0 && <div className="card stack" style={{ gap: 6 }}><h3>Transactions</h3>{sigs.map((x) => <TxLink key={x.s} s={x.s} label={x.label} />)}</div>}
        </>
      )}
    </div>
  );
}
