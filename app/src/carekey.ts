/** Her Care Key: an Ed25519 key generated and kept on this device. Demo: localStorage; production: OS keystore / passkey-wrapped. */
import nacl from "tweetnacl";
import { PublicKey } from "@solana/web3.js";
const K = "fallon.carekey.v1";
export function loadCareKey() {
  const raw = localStorage.getItem(K);
  if (!raw) return null;
  const sk = Uint8Array.from(JSON.parse(raw));
  return { secretKey: sk, publicKey: new PublicKey(sk.slice(32)).toBase58() };
}
export function newCareKey() {
  const kp = nacl.sign.keyPair();
  localStorage.setItem(K, JSON.stringify(Array.from(kp.secretKey)));
  return loadCareKey()!;
}
export function forgetCareKey() { localStorage.removeItem(K); localStorage.removeItem("fallon.enrollment"); }
