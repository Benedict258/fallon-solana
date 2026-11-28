/** Renders only under PollarProvider, in the browser. */
import "@pollar/react/styles.css";
import { useState } from "react";
import { usePollar } from "@pollar/react";
import { Step, Tx, useWalletStatus, Wallet, Droplets, HeartHandshake, toast, post, usd, Btn, DemoBadge, ErrorNote, errMsg, type Info } from "./PollarGive";

export function PollarInner({ info }: { info: Info }) {
  const p = usePollar();
  const sol = p.wallets.find((w) => String(w.chain ?? "").toUpperCase() === "SOLANA") ?? (p.wallet && !String(p.wallet.address).startsWith("G") ? p.wallet : null);
  const addr = sol?.address;
  const { st, load } = useWalletStatus(addr);
  const [amt, setAmt] = useState(10);
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [faucetSig, setFaucetSig] = useState<{ sig: string; href: string } | null>(null);
  const [done, setDone] = useState<any>(null);

  const createWallet = async () => {
    setBusy("wallet"); setErr(null);
    try { await p.createWallet(); toast.success("Pollar Solana wallet ready"); } catch (e) { setErr(errMsg(e)); } finally { setBusy(null); }
  };
  const faucet = async () => {
    setBusy("faucet"); setErr(null);
    try { const r: any = await post("/api/pollar/faucet", { wallet: addr }); if (r.signature) setFaucetSig({ sig: r.signature, href: r.explorer }); toast.success(r.skipped ? "Wallet already has test-USDC" : `Added ${r.minted} test-USDC to your Pollar wallet`); load(); }
    catch (e) { setErr(errMsg(e)); } finally { setBusy(null); }
  };
  const give = async () => {
    setBusy("give"); setErr(null);
    try {
      const units = String(Math.round(amt * 10 ** info.decimals));
      const out = await p.sendPayment({ chain: "SOLANA", destination: info.intake, amount: units, mint: info.mint });
      if (out.status !== "success" && out.status !== "pending") throw new Error(out.status === "error" ? (out.message ?? out.details ?? out.code ?? "Pollar could not send the payment") : "Waiting for another device to approve");
      toast("Pollar signed the gift. Moving it into the care pool…");
      const r = await post("/api/pollar/settle", { signature: out.hash });
      setDone(r); toast.success(`Pool topped up by ${usd(r.amountUsd, 0)} from your Pollar wallet`); load();
    } catch (e) { setErr(errMsg(e)); } finally { setBusy(null); }
  };

  return (
    <div className="stack" style={{ gap: 12 }} data-testid="pollar-give">
      <Step n={1} title="Sign in with Pollar" done={p.isAuthenticated && !!addr} icon={<Wallet size={20} />}>
        {p.isAuthenticated ? (
          <>
            <p className="tiny muted" style={{ wordBreak: "break-all" }} data-testid="pollar-address">{addr ? <>Pollar Solana wallet <span className="font-mono">{addr}</span></> : "Signed in. Your Solana wallet isn't ready yet."}</p>
            {!addr && <Btn busy={busy === "wallet"} onClick={createWallet}>Create my Solana wallet</Btn>}
            {addr && <p className="tiny muted">Balance: {st ? `${st.testUsdc} test-USDC` : "…"}</p>}
            <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
              <Btn kind="outline" onClick={() => p.openWalletBalanceModal()}>Open Pollar wallet</Btn>
              <Btn kind="link" onClick={() => { p.logout(); setDone(null); }}>Sign out</Btn>
            </div>
            <ErrorNote error={!addr ? err : null} />
          </>
        ) : (
          <div className="row"><Btn onClick={() => p.openLoginModal()}>Sign in with Pollar</Btn><span className="tiny muted">Email or Google</span></div>
        )}
      </Step>
      {addr && (
        <Step n={2} title="Get devnet test-USDC" done={(st?.testUsdc ?? 0) >= amt} icon={<Droplets size={20} />}>
          <p className="small muted">Fallon's faucet tops your Pollar wallet up to {info.faucetUsd} test-USDC. It has no value.</p>
          <div className="row"><Btn kind="outline" busy={busy === "faucet"} onClick={faucet}>Get test-USDC</Btn><DemoBadge>Devnet faucet</DemoBadge></div>
          {faucetSig && <Tx label="Faucet transaction" sig={faucetSig.sig} href={faucetSig.href} />}
        </Step>
      )}
      {addr && (
        <Step n={3} title="Give to the care pool" done={!!done} icon={<HeartHandshake size={20} />}>
          <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>{[5, 10, 25].map((a) => <button key={a} className="chip" aria-pressed={amt === a} onClick={() => setAmt(a)}>{usd(a, 0)}</button>)}</div>
          <p className="tiny muted">Pollar shows a confirmation. Your Pollar wallet signs the transfer; Pollar pays the fee.</p>
          <ErrorNote error={err} />
          <div className="row"><Btn busy={busy === "give"} disabled={(st?.testUsdc ?? 0) < amt} onClick={give}>Sign with Pollar and give {usd(amt, 0)}</Btn></div>
          {done && (
            <div className="stack" style={{ gap: 4 }} data-testid="pollar-done">
              <p className="small">Gift of {usd(done.amountUsd, 0)} is in the care pool. It can only pay clinics for care.</p>
              <Tx label="Signed by your Pollar wallet" sig={done.pollarSignature} href={done.pollarExplorer} />
              <Tx label="care_pool.fund into the pool" sig={done.fundSignature} href={done.fundExplorer} />
            </div>
          )}
        </Step>
      )}
    </div>
  );
}
