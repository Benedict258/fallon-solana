import { useEffect, useState } from "react";
import { useSearchParams, Link } from "react-router-dom";
import { ShieldCheck, ShieldAlert, ExternalLink } from "lucide-react";
import { Wordmark } from "@/components/fallon/shared";
import { Btn, DemoBadge, ErrorNote, Screen, errMsg } from "@/components/app/kit";
import { get } from "@/lib/api";
import { usd, when, short } from "@/lib/format";

export default function Verify() {
  const [q, setQ] = useSearchParams();
  const [sig, setSig] = useState(q.get("sig") ?? "");
  const [r, setR] = useState<any>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const check = async (s = sig) => {
    if (!s.trim()) return;
    setBusy(true); setErr(null); setR(null); setQ({ sig: s.trim() }, { replace: true });
    try { setR(await get(`/api/receipts/${s.trim()}/verify`)); } catch (e) { setErr(errMsg(e)); } finally { setBusy(false); }
  };
  useEffect(() => { document.title = "Verify a receipt · Fallon"; if (q.get("sig")) check(q.get("sig")!); }, []);
  return (
    <div className="app-bg">
      <header className="app-top"><Wordmark /><DemoBadge>Devnet · Demo</DemoBadge></header>
      <main className="app-col" style={{ maxWidth: 640 }}>
        <Screen eyebrow="Public check" title="Verify a receipt" sub="Paste a payment reference. We check it against the on-chain receipts root. It shows money facts only, never who or why.">
          <input aria-label="Payment reference" className="code-input" style={{ fontSize: 14, letterSpacing: 0, textTransform: "none", height: 52 }} value={sig} onChange={(e) => setSig(e.target.value)} placeholder="Payment reference (transaction signature)" />
          <Btn className="btn-block" busy={busy} onClick={() => check()}>Verify</Btn>
          <ErrorNote error={err} />
          {r && (
            <div className="card-glass stack" style={{ gap: 8 }}>
              {r.valid ? <span className="receipt-status" style={{ justifySelf: "start" }}><ShieldCheck size={16} /> Verified receipt</span> : <span className="pill pill-warn" style={{ justifySelf: "start" }}><ShieldAlert size={14} /> {r.found ? "Proof does not match" : "Not found yet. New receipts can take a minute."}</span>}
              {r.found && <>
                <div className="between small"><span className="muted">Amount</span><span>{usd(r.amountUsd)} (fee {usd(r.feeUsd)})</span></div>
                <div className="between small"><span className="muted">When</span><span>{when(r.ts)}</span></div>
                <div className="between small"><span className="muted">Paid to clinic</span><span>{short(r.clinic, 6)}</span></div>
                <div className="between small"><span className="muted">Receipt leaf #{r.index}</span><span className="tiny">{short(r.leaf, 8)}</span></div>
                <div className="between small"><span className="muted">On-chain root</span><span className="tiny">{short(r.onchainRoot ?? "", 8)}</span></div>
                <a className="small row" href={r.explorer} target="_blank" rel="noreferrer">Open on Solana Explorer <ExternalLink size={13} /></a>
                <p className="tiny muted">{r.note}</p>
              </>}
            </div>
          )}
          <Link to="/" className="small">Back to Fallon</Link>
        </Screen>
      </main>
    </div>
  );
}
