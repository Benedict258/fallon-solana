/**
 * Clinic-signed quotes. The clinic signs a fixed 105-byte message with its Ed25519 key;
 * `pay_clinic` checks (via the Ed25519 precompile) that exactly this message was signed by the
 * clinic's registered key. Amount and destination therefore never come from the agent or an LLM.
 */
import { Ed25519Program, PublicKey, TransactionInstruction } from "@solana/web3.js";
import nacl from "tweetnacl";
import { sha256 } from "@noble/hashes/sha256";
import { Buffer } from "buffer";

export const QUOTE_PREFIX = Buffer.from("FALLONQ1");

export interface SignedQuote {
  clinic: string; // clinic PDA
  enrollment: string;
  quoteId: string; // hex, 16 bytes
  amount: string; // base units (6 decimals), as string
  service: number;
  expiresAt: number; // unix seconds
  signer: string; // clinic signing key
  signature: string; // hex, 64 bytes
  /** Off-chain extras the clinic attaches (not signed; display only). */
  meta?: { earliestSlot?: string; distanceKm?: number; clinicName?: string };
}

export function quoteMessage(q: Pick<SignedQuote, "clinic" | "enrollment" | "quoteId" | "amount" | "service" | "expiresAt">): Buffer {
  const m = Buffer.alloc(105);
  QUOTE_PREFIX.copy(m, 0);
  new PublicKey(q.enrollment).toBuffer().copy(m, 8);
  new PublicKey(q.clinic).toBuffer().copy(m, 40);
  const id = Buffer.from(q.quoteId, "hex");
  if (id.length !== 16) throw new Error("quoteId must be 16 bytes hex");
  id.copy(m, 72);
  m.writeBigUInt64LE(BigInt(q.amount), 88);
  m.writeUInt8(q.service, 96);
  m.writeBigInt64LE(BigInt(q.expiresAt), 97);
  return m;
}

export function newQuoteId(): string {
  return Buffer.from(nacl.randomBytes(16)).toString("hex");
}

export function signQuote(
  clinicSigningSecret: Uint8Array,
  q: Omit<SignedQuote, "signature" | "signer" | "quoteId"> & { quoteId?: string },
): SignedQuote {
  const kp = nacl.sign.keyPair.fromSecretKey(clinicSigningSecret);
  const full = { ...q, quoteId: q.quoteId ?? newQuoteId() };
  const sig = nacl.sign.detached(quoteMessage(full), clinicSigningSecret);
  return { ...full, signer: new PublicKey(kp.publicKey).toBase58(), signature: Buffer.from(sig).toString("hex") };
}

export function verifyQuote(q: SignedQuote, expectedSigner?: PublicKey): boolean {
  if (expectedSigner && expectedSigner.toBase58() !== q.signer) return false;
  return nacl.sign.detached.verify(quoteMessage(q), Buffer.from(q.signature, "hex"), new PublicKey(q.signer).toBytes());
}

/** Must be placed immediately before the pay_clinic instruction. */
export function quoteEd25519Ix(q: SignedQuote): TransactionInstruction {
  return Ed25519Program.createInstructionWithPublicKey({
    publicKey: new PublicKey(q.signer).toBytes(),
    message: quoteMessage(q),
    signature: Buffer.from(q.signature, "hex"),
  });
}

/** Salted receipt commitment: sha256(salt || enrollment || quoteId || service). Only the salt holder can open it. */
export function receiptCommitment(salt: Uint8Array, q: SignedQuote): { commitment: number[]; salt: string } {
  const h = sha256(Buffer.concat([Buffer.from(salt), new PublicKey(q.enrollment).toBuffer(), Buffer.from(q.quoteId, "hex"), Buffer.from([q.service])]));
  return { commitment: [...h], salt: Buffer.from(salt).toString("hex") };
}
