import { Connection, Keypair, SystemProgram, Transaction, sendAndConfirmTransaction, PublicKey } from "@solana/web3.js";
import bs58 from "bs58";
import { readEnvFile } from "/workspace/fallon-solana/scripts/lib/envfile";
const env = readEnvFile("/workspace/fallon-solana/.env.local");
const conn = new Connection("https://api.devnet.solana.com", "confirmed");
const to = new PublicKey("CHU2XkUHNDVNeQDUWAkLvsW9SGYLJCycLqNiW2pi5rZq");
(async () => {
  for (const k of ["FALLON_AGENT_KEY", "FALLON_SPONSOR_KEY"]) {
    const kp = Keypair.fromSecretKey(bs58.decode(env[k]));
    const bal = await conn.getBalance(kp.publicKey);
    const lamports = bal - 5000;
    if (lamports <= 0) continue;
    const sig = await sendAndConfirmTransaction(conn, new Transaction().add(SystemProgram.transfer({ fromPubkey: kp.publicKey, toPubkey: to, lamports })), [kp]);
    console.log(k, bal / 1e9, "->", sig);
  }
})();
