/**
 * Give with Pollar (sponsor, devnet). Sign in with Pollar (email or Google) -> a Pollar-managed
 * Solana wallet -> the wallet signs a test-USDC transfer to the Fallon intake (Pollar sponsors the
 * fee) -> the server verifies it on devnet and forwards it into the program-owned pool with
 * care_pool.fund. Pollar-managed Solana wallets can only sign transfers, not custom program
 * instructions, hence the two steps. The publishable key comes from /api/pollar at runtime, and
 * only a `pub_` key is ever used. No fiat ramp is offered or implied.
 */
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { toast } from "sonner";
import { ExternalLink, Wallet, Droplets, HeartHandshake, CheckCircle2 } from "lucide-react";
import { Btn, DemoBadge, ErrorNote, Spinner, errMsg } from "@/components/app/kit";
import { get, post } from "@/lib/api";
import { usd } from "@/lib/format";

type Info = { enabled: boolean; publishableKey: string | null; intake: string; mint: string; decimals: number; faucetUsd: number; maxGiftUsd: number; minGiftUsd: number };

export default function PollarGive() {
  const [info, setInfo] = useState<Info | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [tree, setTree] = useState<ReactNode>(null);
  useEffect(() => { get<Info>("/api/pollar").then(setInfo).catch((e) => setErr(errMsg(e))); }, []);
  useEffect(() => {
    const key = info?.publishableKey ?? "";
    if (!info || !key.startsWith("pub_")) return;
    let cancelled = false;
    // The Pollar app is shared with another project on this account, so brand the modal as Fallon client-side.
    const cfg = fetch("https://sdk.api.pollar.xyz/v3/applications/config", { headers: { "x-pollar-api-key": key } })
      .then((r) => r.json()).then((j) => j?.content ? { ...j.content, application: { ...j.content.application, name: "Fallon" }, styles: { ...j.content.styles, accentColor: "#6E1F3A", buttonColor: "#6E1F3A", modalTitle: "Fallon" } } : undefined)
      .catch(() => undefined);
    Promise.all([import("@pollar/react"), import("./PollarInner"), cfg])
      .then(([mod, inner, appConfig]) => {
        if (cancelled) return;
        setTree(<mod.PollarProvider client={{ apiKey: key }} appConfig={appConfig as any}><inner.PollarInner info={info} /></mod.PollarProvider>);
      })
      .catch((e) => !cancelled && setErr(`Pollar SDK failed to load: ${errMsg(e)}`));
    return () => { cancelled = true; };
  }, [info]);
  return (
    <div className="stack" style={{ gap: 16, maxWidth: 720 }}>
      <div>
        <p className="eyebrow">Sponsor · Pollar</p>
        <h1 className="screen-title">Give with Pollar</h1>
        <p className="screen-sub">Sign in with your email or Google. Pollar gives you a Solana wallet, so you don't need Phantom or seed phrases. Your Pollar wallet signs the gift, and Fallon moves it into the care pool on Solana devnet.</p>
      </div>
      <div className="card stack" style={{ gap: 6 }}>
        <h3>How it works</h3>
        <ol className="small muted" style={{ paddingLeft: 18, margin: 0 }}>
          <li>Sign in with Pollar. A Pollar-managed Solana wallet is created for you (test mode = devnet).</li>
          <li>Get devnet test-USDC from the Fallon faucet (no value).</li>
          <li>Your Pollar wallet signs a test-USDC transfer to the Fallon intake. Pollar pays the network fee.</li>
          <li>Fallon checks that transfer on-chain and forwards the same amount into the program-owned pool with <span className="font-mono">care_pool.fund</span>. Once in, it can only pay clinics: there is no withdraw.</li>
        </ol>
        <p className="tiny muted">Devnet test-USDC only. Fallon does not offer a cash on-ramp or off-ramp through Pollar.</p>
      </div>
      <ErrorNote error={err} />
      {!info && !err && <div className="row muted"><Spinner /> Loading…</div>}
      {info && !info.enabled && <div className="card small muted">Pollar is not configured on this deployment (no publishable key).</div>}
      {info?.enabled && (tree ?? <div className="row muted"><Spinner /> Loading Pollar…</div>)}
      <p className="tiny muted"><Link to="/sponsor">Back to the sponsor console</Link></p>
    </div>
  );
}

export type { Info };
export function useWalletStatus(addr?: string) {
  const [st, setSt] = useState<{ testUsdc: number; sol: number } | null>(null);
  const load = useCallback(() => { if (addr) get(`/api/pollar/wallet/${addr}`).then(setSt).catch(() => undefined); }, [addr]);
  useEffect(() => { load(); }, [load]);
  return { st, load };
}

export const Step = ({ n, title, done, children, icon }: { n: number; title: string; done?: boolean; children?: ReactNode; icon: ReactNode }) => (
  <div className="card stack" style={{ gap: 10, opacity: 1 }}>
    <div className="row" style={{ gap: 10 }}>{done ? <CheckCircle2 size={20} color="var(--primary)" /> : icon}<h3 style={{ margin: 0 }}>{n}. {title}</h3></div>
    {children}
  </div>
);
export const Tx = ({ label, sig, href }: { label: string; sig: string; href: string }) => (
  <a className="tiny row" href={href} target="_blank" rel="noreferrer" style={{ gap: 6, wordBreak: "break-all" }}><ExternalLink size={13} />{label}: <span className="font-mono">{sig.slice(0, 10)}…{sig.slice(-6)}</span></a>
);
export { Wallet, Droplets, HeartHandshake, toast, post, usd, Btn, DemoBadge, ErrorNote, Spinner, errMsg };
