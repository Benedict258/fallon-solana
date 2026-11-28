/** Solana wallet connect for sponsors (Phantom, Solflare and any Wallet Standard wallet). Devnet only.
 * Wallets only SIGN here: the Fallon API builds each transaction and relays the signed bytes, so no RPC key ships to the browser. */
import { useMemo, type ReactNode } from "react";
import { ConnectionProvider, WalletProvider, useWallet } from "@solana/wallet-adapter-react";
import { WalletModalProvider, WalletMultiButton } from "@solana/wallet-adapter-react-ui";
import { PhantomWalletAdapter } from "@solana/wallet-adapter-phantom";
import { SolflareWalletAdapter } from "@solana/wallet-adapter-solflare";
import { Transaction } from "@solana/web3.js";
import { Buffer } from "buffer";
import bs58 from "bs58";
import "@solana/wallet-adapter-react-ui/styles.css";
import { post } from "@/lib/api";

export function Wallets({ children }: { children: ReactNode }) {
  const wallets = useMemo(() => [new PhantomWalletAdapter(), new SolflareWalletAdapter()], []);
  return (
    <ConnectionProvider endpoint="https://api.devnet.solana.com">
      <WalletProvider wallets={wallets} autoConnect>
        <WalletModalProvider>{children}</WalletModalProvider>
      </WalletProvider>
    </ConnectionProvider>
  );
}
export const ConnectButton = () => <WalletMultiButton style={{ height: 36, fontSize: 14, borderRadius: 999, background: "#6E1F3A" }} />;

/** Sign server-built transactions with the connected wallet and return base64 signed bytes. */
export function useSigner() {
  const w = useWallet();
  const signAll = async (b64s: string[]) => {
    if (!w.publicKey) throw new Error("Connect a wallet first.");
    const txs = b64s.map((b) => Transaction.from(Buffer.from(b, "base64")));
    const signed = w.signAllTransactions ? await w.signAllTransactions(txs) : await Promise.all(txs.map((t) => w.signTransaction!(t)));
    return signed.map((t) => t.serialize().toString("base64"));
  };
  const ownerProof = async (action: string) => {
    if (!w.publicKey || !w.signMessage) throw new Error("This wallet cannot sign messages.");
    const message = `Fallon pool owner\naction:${action}\nwallet:${w.publicKey.toBase58()}\nts:${Math.floor(Date.now() / 1000)}`;
    const sig = await w.signMessage(new TextEncoder().encode(message));
    return { authority: w.publicKey.toBase58(), message, signature: bs58.encode(sig) };
  };
  /** Build → sign → relay for one-transaction actions (top up, pause). */
  const run = async (path: string, body: any, pool?: string | null) => {
    const b = await post(path, body, pool !== undefined ? { pool } : undefined);
    const [signed] = await signAll([b.transaction]);
    return post("/api/pools/submit", { transactions: [signed] });
  };
  return { ...w, address: w.publicKey?.toBase58() ?? null, signAll, ownerProof, run };
}
