import { PublicKey } from "@solana/web3.js";
import { getAssociatedTokenAddressSync } from "@solana/spl-token";
import { PROGRAM_ID, SEEDS } from "./constants";

const pda = (seeds: (Buffer | Uint8Array)[], programId = PROGRAM_ID) => PublicKey.findProgramAddressSync(seeds, programId)[0];
const s = (x: string) => Buffer.from(x);

export const configPda = (p = PROGRAM_ID) => pda([s(SEEDS.config)], p);
export const mintPda = (p = PROGRAM_ID) => pda([s(SEEDS.mint)], p);
export const sponsorPda = (authority: PublicKey, p = PROGRAM_ID) => pda([s(SEEDS.sponsor), authority.toBuffer()], p);
export const vaultPda = (sponsor: PublicKey, p = PROGRAM_ID) => pda([s(SEEDS.vault), sponsor.toBuffer()], p);
export const poolPda = (sponsor: PublicKey, p = PROGRAM_ID) => pda([s(SEEDS.pool), sponsor.toBuffer()], p);
export const enrollmentPda = (sponsor: PublicKey, careKey: PublicKey, p = PROGRAM_ID) =>
  pda([s(SEEDS.enrollment), sponsor.toBuffer(), careKey.toBuffer()], p);
export const clinicPda = (sponsor: PublicKey, quoteKey: PublicKey, p = PROGRAM_ID) =>
  pda([s(SEEDS.clinic), sponsor.toBuffer(), quoteKey.toBuffer()], p);
export const reservationPda = (enrollment: PublicKey, nonce: bigint | string | number, p = PROGRAM_ID) => {
  const n = Buffer.alloc(8); n.writeBigUInt64LE(BigInt(nonce));
  return pda([s(SEEDS.reservation), enrollment.toBuffer(), n], p);
};
export const quarterVisitsPda = (enrollment: PublicKey, quarter: number, p = PROGRAM_ID) => {
  const q = Buffer.alloc(4); q.writeUInt32LE(quarter);
  return pda([s(SEEDS.visits), enrollment.toBuffer(), q], p);
};
export const agentPolicyPda = (sponsor: PublicKey, p = PROGRAM_ID) => pda([s(SEEDS.agentPolicy), sponsor.toBuffer()], p);
export const ata = (owner: PublicKey, mint: PublicKey) => getAssociatedTokenAddressSync(mint, owner, true);
