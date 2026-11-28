/**
 * Minimal web3.js builders for the Solana Foundation Subscriptions program (recurring delegation),
 * used for Fallon's non-custodial sponsor budget (N2). Layouts from the program's Codama IDL.
 */
import { PublicKey, SystemProgram, TransactionInstruction, Connection } from "@solana/web3.js";
import { TOKEN_PROGRAM_ID } from "@solana/spl-token";
import { Buffer } from "buffer";
import { ata } from "./pda";

export const SUBSCRIPTIONS_PROGRAM_ID = new PublicKey("De1egAFMkMWZSN5rYXRj9CAdheBamobVNubTsi9avR44");
const P = SUBSCRIPTIONS_PROGRAM_ID;

export const subscriptionAuthorityPda = (user: PublicKey, mint: PublicKey) =>
  PublicKey.findProgramAddressSync([Buffer.from("SubscriptionAuthority"), user.toBuffer(), mint.toBuffer()], P)[0];
export const recurringDelegationPda = (sa: PublicKey, delegator: PublicKey, delegatee: PublicKey, nonce: bigint) => {
  const n = Buffer.alloc(8); n.writeBigUInt64LE(nonce);
  return PublicKey.findProgramAddressSync([Buffer.from("delegation"), sa.toBuffer(), delegator.toBuffer(), delegatee.toBuffer(), n], P)[0];
};
export const eventAuthorityPda = () => PublicKey.findProgramAddressSync([Buffer.from("event_authority")], P)[0];

/** Creates the owner's SubscriptionAuthority and approves it as delegate of the owner's ATA. */
export function initSubscriptionAuthorityIx(owner: PublicKey, mint: PublicKey, payer: PublicKey): TransactionInstruction {
  return new TransactionInstruction({
    programId: P,
    keys: [
      { pubkey: owner, isSigner: true, isWritable: true },
      { pubkey: subscriptionAuthorityPda(owner, mint), isSigner: false, isWritable: true },
      { pubkey: mint, isSigner: false, isWritable: false },
      { pubkey: ata(owner, mint), isSigner: false, isWritable: true },
      { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
      { pubkey: TOKEN_PROGRAM_ID, isSigner: false, isWritable: false },
      { pubkey: payer, isSigner: true, isWritable: true },
    ],
    data: Buffer.from([0]),
  });
}

export async function readSubscriptionAuthorityInitId(conn: Connection, sa: PublicKey): Promise<bigint | null> {
  const a = await conn.getAccountInfo(sa, "confirmed");
  if (!a) return null;
  return a.data.readBigInt64LE(1 + 32 + 32 + 32 + 1);
}

export function createRecurringDelegationIx(o: {
  delegator: PublicKey; mint: PublicKey; delegatee: PublicKey; payer: PublicKey; nonce: bigint;
  amountPerPeriod: bigint; periodLengthS: bigint; startTs?: bigint; expiryTs: bigint; saInitId: bigint;
}): TransactionInstruction {
  const sa = subscriptionAuthorityPda(o.delegator, o.mint);
  const d = Buffer.alloc(1 + 8 * 6);
  d.writeUInt8(2, 0);
  d.writeBigUInt64LE(o.nonce, 1);
  d.writeBigUInt64LE(o.amountPerPeriod, 9);
  d.writeBigUInt64LE(o.periodLengthS, 17);
  d.writeBigInt64LE(o.startTs ?? 0n, 25);
  d.writeBigInt64LE(o.expiryTs, 33);
  d.writeBigInt64LE(o.saInitId, 41);
  return new TransactionInstruction({
    programId: P,
    keys: [
      { pubkey: o.delegator, isSigner: true, isWritable: true },
      { pubkey: sa, isSigner: false, isWritable: false },
      { pubkey: recurringDelegationPda(sa, o.delegator, o.delegatee, o.nonce), isSigner: false, isWritable: true },
      { pubkey: o.delegatee, isSigner: false, isWritable: false },
      { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
      { pubkey: o.payer, isSigner: true, isWritable: true },
    ],
    data: d,
  });
}

/** Sponsor kills the budget: closes the delegation account (rent back to the sponsor). */
export function revokeDelegationIx(authority: PublicKey, delegation: PublicKey): TransactionInstruction {
  return new TransactionInstruction({
    programId: P,
    keys: [
      { pubkey: authority, isSigner: true, isWritable: true },
      { pubkey: delegation, isSigner: false, isWritable: true },
    ],
    data: Buffer.from([3]),
  });
}

/** Decodes a RecurringDelegation account (packed layout; header is 107 bytes). */
export async function readRecurringDelegation(conn: Connection, delegation: PublicKey) {
  const a = await conn.getAccountInfo(delegation, "confirmed");
  if (!a) return null;
  const d = Buffer.from(a.data);
  const o = 107 + 64;
  const periodStart = Number(d.readBigInt64LE(o));
  const periodLengthS = Number(d.readBigUInt64LE(o + 8));
  const expiryTs = Number(d.readBigInt64LE(o + 16));
  const amountPerPeriod = d.readBigUInt64LE(o + 24);
  let pulled = d.readBigUInt64LE(o + 32);
  const now = Math.floor(Date.now() / 1000);
  if (periodLengthS > 0 && now >= periodStart + periodLengthS) pulled = 0n;
  return {
    delegator: new PublicKey(d.subarray(3, 35)).toBase58(),
    delegatee: new PublicKey(d.subarray(35, 67)).toBase58(),
    periodStart, periodLengthS, expiryTs,
    amountPerPeriod: amountPerPeriod.toString(),
    pulledInPeriod: pulled.toString(),
    budgetLeft: (amountPerPeriod - pulled).toString(),
  };
}
