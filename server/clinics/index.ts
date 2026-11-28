import nacl from "tweetnacl";
import { sha256 } from "@noble/hashes/sha256";
import { Keypair, PublicKey } from "@solana/web3.js";
import { chain } from "../env";
import { SeededClinicSource } from "./seeded";
import { SimulatedClinicQuotes } from "./simulator";
import type { ClinicSource, DirectoryEntry, QuoteProvider } from "./types";
export * from "./types";

/** Simulated clinics' X25519 box keys, derived from their quote keys (simulator only). */
export function clinicBoxKey(quoteKey: Keypair) {
  return nacl.box.keyPair.fromSecretKey(sha256(Buffer.concat([Buffer.from(quoteKey.secretKey.slice(0, 32)), Buffer.from("fallon-box-v1")])));
}

let source: ClinicSource | null = null;
let quotes: QuoteProvider | null = null;
export function clinicSource(): ClinicSource {
  return (source ??= new SeededClinicSource());
}
export function quoteProvider(): QuoteProvider {
  const { env } = chain();
  return (quotes ??= new SimulatedClinicQuotes(env.clinicKeys, () => clinicSource().list()));
}

/** Directory joined with the on-chain registry: only registered clinics are ever usable. */
export async function directoryWithChain() {
  const { env, client, sponsor } = chain();
  const dir = await clinicSource().list();
  const onchain = await client.listClinics(sponsor);
  const out: { entry: DirectoryEntry; quoteKey: PublicKey; clinic: string; onchain: (typeof onchain)[number] | null; boxPub: string | null }[] = [];
  for (const entry of dir) {
    const kp = env.clinicKeys[entry.id];
    if (!kp) continue;
    const clinic = client.clinicOf(sponsor, kp.publicKey).toBase58();
    out.push({ entry, quoteKey: kp.publicKey, clinic, onchain: onchain.find((c) => c.address === clinic) ?? null, boxPub: Buffer.from(clinicBoxKey(kp).publicKey).toString("base64") });
  }
  return out;
}
