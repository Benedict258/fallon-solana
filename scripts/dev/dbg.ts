import { Connection, Keypair, PublicKey } from "@solana/web3.js";
import { CarePoolClient } from "../../sdk";
import idl from "../../sdk/idl/care_pool.json";
(async () => {
  const c = new CarePoolClient(new Connection("http://127.0.0.1:1"));
  const k = () => Keypair.generate().publicKey.toBase58();
  const sv: any = { address: k(), fundingMode: "vault" };
  const q: any = { nonce: "0", amount: "1", service: 0, slotStart: 1, expiresAt: 2, enrollment: k(), clinic: k(), payeeAta: k(), signer: k(), signature: "00".repeat(64), programId: c.programId.toBase58(), sponsor: sv.address, mint: k() };
  const ixs = await c.payClinic({ agent: Keypair.generate().publicKey, sponsor: sv, quote: q, receiptCommitment: new Uint8Array(32), feeTreasury: Keypair.generate().publicKey, sponsorAuthority: Keypair.generate().publicKey });
  const ix = ixs[ixs.length - 1];
  const names = (idl as any).instructions.find((i: any) => i.name === "pay_clinic").accounts.map((a: any) => a.name);
  ix.keys.forEach((m, i) => console.log(i, names[i], m.pubkey.toBase58().slice(0, 8), m.isSigner, m.isWritable));
  console.log("config", c.config.toBase58().slice(0,8), "data len", ix.data.length);
})();
