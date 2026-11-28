/**
 * N3: consent-bound data handoff. Her device encrypts a short summary with a fresh key K, then
 * seals K to the chosen clinic's X25519 box key. The server stores only ciphertext and releases
 * the sealed key to that clinic after the payment carrying the same share_scope_hash confirms.
 */
import nacl from "tweetnacl";
import { Buffer } from "buffer";

const b64 = (u: Uint8Array) => Buffer.from(u).toString("base64");
const unb64 = (s: string) => new Uint8Array(Buffer.from(s, "base64"));

export interface EncryptedShare { ciphertext: string; nonce: string; wrappedKey: string; ephemeralPub: string }

export function encryptForClinic(summary: unknown, clinicBoxPub: string): EncryptedShare {
  const k = nacl.randomBytes(32);
  const nonce = nacl.randomBytes(24);
  const ct = nacl.secretbox(Buffer.from(JSON.stringify(summary)), nonce, k);
  const eph = nacl.box.keyPair();
  const n2 = nacl.randomBytes(24);
  const sealed = nacl.box(k, n2, unb64(clinicBoxPub), eph.secretKey);
  return { ciphertext: b64(ct), nonce: b64(nonce), wrappedKey: b64(Buffer.concat([Buffer.from(n2), Buffer.from(sealed)])), ephemeralPub: b64(eph.publicKey) };
}

export function decryptAsClinic(s: EncryptedShare, clinicBoxSecret: Uint8Array): unknown {
  const w = unb64(s.wrappedKey);
  const k = nacl.box.open(w.slice(24), w.slice(0, 24), unb64(s.ephemeralPub), clinicBoxSecret);
  if (!k) throw new Error("cannot unwrap key");
  const pt = nacl.secretbox.open(unb64(s.ciphertext), unb64(s.nonce), k);
  if (!pt) throw new Error("cannot decrypt");
  return JSON.parse(Buffer.from(pt).toString("utf8"));
}

/** Local-first storage helper: encrypt her logs at rest with a key derived from her Care Key. */
export function sealLocal(data: unknown, careKeySecret: Uint8Array): string {
  const key = nacl.hash(Buffer.concat([Buffer.from(careKeySecret.slice(0, 32)), Buffer.from("fallon-local-v1")])).slice(0, 32);
  const nonce = nacl.randomBytes(24);
  return b64(Buffer.concat([Buffer.from(nonce), Buffer.from(nacl.secretbox(Buffer.from(JSON.stringify(data)), nonce, key))]));
}
export function openLocal<T = unknown>(blob: string, careKeySecret: Uint8Array): T | null {
  const key = nacl.hash(Buffer.concat([Buffer.from(careKeySecret.slice(0, 32)), Buffer.from("fallon-local-v1")])).slice(0, 32);
  const raw = unb64(blob);
  const pt = nacl.secretbox.open(raw.slice(24), raw.slice(0, 24), key);
  return pt ? (JSON.parse(Buffer.from(pt).toString("utf8")) as T) : null;
}
