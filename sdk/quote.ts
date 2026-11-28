/**
 * Canonical signed messages (must match programs/care_pool/src/sig.rs byte for byte).
 *
 *  Quote    (clinic signs):    "FALLON-QUOTE-V1"   | program | sponsor | enrollment | nonce u64 | clinic | payee_ata | mint | amount u64 | service u8 | slot_start i64 | expires_at i64
 *  Approval (Care Key signs):  "FALLON-APPROVE-V1" | sha256(quote msg) | share_scope_hash | valid_until i64
 *
 * Signers sign sha256(message) (32 bytes) to keep the transaction small; pay_clinic rebuilds the
 * message from its own accounts/args, hashes it, and finds the signature in Ed25519SigVerify
 * instructions in the same transaction.
 * Amount and destination therefore never come from the agent or an LLM.
 */
import { Ed25519Program, PublicKey, TransactionInstruction } from "@solana/web3.js";
import nacl from "tweetnacl";
import { sha256 } from "@noble/hashes/sha256";
import { Buffer } from "buffer";

export interface QuoteFields {
  programId: string;
  sponsor: string;
  enrollment: string;
  nonce: string; // u64
  clinic: string; // clinic PDA
  payeeAta: string;
  mint: string;
  amount: string; // base units (6 decimals)
  service: number;
  slotStart: number; // unix seconds: paying the quote books this slot
  expiresAt: number;
}
export interface SignedQuote extends QuoteFields {
  signer: string; // clinic quote key
  signature: string; // hex
  /** Unsigned display extras from the clinic. */
  meta?: { clinicName?: string; distanceKm?: number; languages?: string[] };
  /** Sponsor care category index (0 menstrual, 1 maternal/postnatal, 2 contraception); set by the agent, checked on chain against category budgets. Not part of the clinic's signature. */
  careCategory?: number;
}
export interface ShareScope {
  /** Which fields of her health summary this clinic may read. */
  fields: string[];
  clinic: string;
  expiresAt: number;
}
export interface SignedApproval {
  quoteHash: string; // hex
  shareScopeHash: string; // hex (all zero = no sharing)
  validUntil: number;
  signer: string; // her Care Key
  signature: string; // hex
}

const ZERO32 = "00".repeat(32);
const le64 = (v: bigint | number | string, signed = false) => {
  const b = Buffer.alloc(8);
  signed ? b.writeBigInt64LE(BigInt(v)) : b.writeBigUInt64LE(BigInt(v));
  return b;
};
const pk = (s: string) => new PublicKey(s).toBuffer();

export function quoteMessage(q: QuoteFields): Buffer {
  return Buffer.concat([
    Buffer.from("FALLON-QUOTE-V1"),
    pk(q.programId), pk(q.sponsor), pk(q.enrollment), le64(q.nonce),
    pk(q.clinic), pk(q.payeeAta), pk(q.mint), le64(q.amount),
    Buffer.from([q.service]), le64(q.slotStart, true), le64(q.expiresAt, true),
  ]);
}
export const quoteDigest = (q: QuoteFields) => Buffer.from(sha256(quoteMessage(q)));
export const quoteHash = (q: QuoteFields) => quoteDigest(q).toString("hex");
export const approvalDigest = (qh: string, sh: string, validUntil: number) => Buffer.from(sha256(approvalMessage(qh, sh, validUntil)));

export function approvalMessage(quoteHashHex: string, shareScopeHashHex: string, validUntil: number): Buffer {
  return Buffer.concat([Buffer.from("FALLON-APPROVE-V1"), Buffer.from(quoteHashHex, "hex"), Buffer.from(shareScopeHashHex, "hex"), le64(validUntil, true)]);
}

/** Canonical JSON (sorted keys) -> sha256 hex. */
export function shareScopeHash(scope: ShareScope | null): string {
  if (!scope) return ZERO32;
  const canon = JSON.stringify({ clinic: scope.clinic, expiresAt: scope.expiresAt, fields: [...scope.fields].sort() });
  return Buffer.from(sha256(Buffer.from(canon))).toString("hex");
}

export function signQuote(clinicSecret: Uint8Array, q: QuoteFields): SignedQuote {
  const kp = nacl.sign.keyPair.fromSecretKey(clinicSecret);
  const sig = nacl.sign.detached(quoteDigest(q), clinicSecret);
  return { ...q, signer: new PublicKey(kp.publicKey).toBase58(), signature: Buffer.from(sig).toString("hex") };
}
export function verifyQuote(q: SignedQuote, expectedSigner?: string): boolean {
  if (expectedSigner && expectedSigner !== q.signer) return false;
  return nacl.sign.detached.verify(quoteDigest(q), Buffer.from(q.signature, "hex"), new PublicKey(q.signer).toBytes());
}

/** Her Care Key signs: "pay this exact quote and share exactly this scope". */
export function signApproval(careKeySecret: Uint8Array, q: QuoteFields, scope: ShareScope | null, validUntil: number): SignedApproval {
  const kp = nacl.sign.keyPair.fromSecretKey(careKeySecret);
  const qh = quoteHash(q);
  const sh = shareScopeHash(scope);
  const sig = nacl.sign.detached(approvalDigest(qh, sh, validUntil), careKeySecret);
  return { quoteHash: qh, shareScopeHash: sh, validUntil, signer: new PublicKey(kp.publicKey).toBase58(), signature: Buffer.from(sig).toString("hex") };
}
export function verifyApproval(a: SignedApproval): boolean {
  return nacl.sign.detached.verify(approvalDigest(a.quoteHash, a.shareScopeHash, a.validUntil), Buffer.from(a.signature, "hex"), new PublicKey(a.signer).toBytes());
}

export function quoteEd25519Ix(q: SignedQuote): TransactionInstruction {
  return Ed25519Program.createInstructionWithPublicKey({ publicKey: new PublicKey(q.signer).toBytes(), message: quoteDigest(q), signature: Buffer.from(q.signature, "hex") });
}
export function approvalEd25519Ix(a: SignedApproval): TransactionInstruction {
  return Ed25519Program.createInstructionWithPublicKey({ publicKey: new PublicKey(a.signer).toBytes(), message: approvalDigest(a.quoteHash, a.shareScopeHash, a.validUntil), signature: Buffer.from(a.signature, "hex") });
}

/** sha256(salt || care_key || nonce). She keeps the salt; only she can open the receipt. */
export function receiptCommitment(salt: Uint8Array, careKey: string, nonce: string | bigint): Buffer {
  return Buffer.from(sha256(Buffer.concat([Buffer.from(salt), pk(careKey), le64(nonce)])));
}

/** Decision digest: H(ranking_version | shortlist quote hashes | chosen quote hash). */
export function decisionDigest(rankingVersion: string, shortlistQuoteHashes: string[], chosenQuoteHash: string): Buffer {
  return Buffer.from(sha256(Buffer.concat([Buffer.from(rankingVersion), ...shortlistQuoteHashes.map((h) => Buffer.from(h, "hex")), Buffer.from(chosenQuoteHash, "hex")])));
}

export const ZERO_HASH = ZERO32;
export const randomSalt = () => nacl.randomBytes(32);
