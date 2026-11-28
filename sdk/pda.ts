import { PublicKey } from "@solana/web3.js";
import { getAssociatedTokenAddressSync } from "@solana/spl-token";
import { PROGRAM_ID, SEEDS } from "./constants";

const pda = (seeds: (Buffer | Uint8Array)[], programId = PROGRAM_ID) => PublicKey.findProgramAddressSync(seeds, programId)[0];
const s = (x: string) => Buffer.from(x);

export const configPda = (p = PROGRAM_ID) => pda([s(SEEDS.config)], p);
export const mintPda = (p = PROGRAM_ID) => pda([s(SEEDS.mint)], p);
export const sponsorPda = (authority: PublicKey, p = PROGRAM_ID) => pda([s(SEEDS.sponsor), authority.toBuffer()], p);
export const vaultPda = (sponsor: PublicKey, p = PROGRAM_ID) => pda([s(SEEDS.vault), sponsor.toBuffer()], p);
export const enrollmentPda = (sponsor: PublicKey, beneficiary: PublicKey, p = PROGRAM_ID) =>
  pda([s(SEEDS.enrollment), sponsor.toBuffer(), beneficiary.toBuffer()], p);
export const clinicPda = (sponsor: PublicKey, signingKey: PublicKey, p = PROGRAM_ID) =>
  pda([s(SEEDS.clinic), sponsor.toBuffer(), signingKey.toBuffer()], p);
export const trustPda = (enrollment: PublicKey, clinic: PublicKey, p = PROGRAM_ID) =>
  pda([s(SEEDS.trust), enrollment.toBuffer(), clinic.toBuffer()], p);
export const receiptPda = (clinic: PublicKey, quoteId: Uint8Array, p = PROGRAM_ID) =>
  pda([s(SEEDS.receipt), clinic.toBuffer(), Buffer.from(quoteId)], p);
export const ata = (owner: PublicKey, mint: PublicKey) => getAssociatedTokenAddressSync(mint, owner, true);
