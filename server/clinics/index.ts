import nacl from "tweetnacl";
import { sha256 } from "@noble/hashes/sha256";
import { Keypair, PublicKey } from "@solana/web3.js";
import { chain } from "../env";
import { SeededClinicSource } from "./seeded";
import { getStore } from "../store";
import { SimulatedClinicQuotes } from "./simulator";
import type { ClinicSource, DirectoryEntry, QuoteProvider } from "./types";
export * from "./types";

/** Simulated clinics' X25519 box keys, derived from their quote keys (simulator only). */
export function clinicBoxKey(quoteKey: Keypair) {
  return nacl.box.keyPair.fromSecretKey(sha256(Buffer.concat([Buffer.from(quoteKey.secretKey.slice(0, 32)), Buffer.from("fallon-box-v1")])));
}

let source: ClinicSource | null = null;
let quotes: QuoteProvider | null = null;
/** Seeded directory + clinics approved through the console, with each clinic's own quote rules applied. */
class ConsoleAwareSource implements ClinicSource {
  name = "seeded+console";
  private seeded = new SeededClinicSource();
  async list(): Promise<DirectoryEntry[]> {
    const { env } = chain();
    const store = getStore();
    const apps = (await store.listDocs<any>("clinic_application").catch(() => [])).filter((a) => a.status === "approved");
    const extra: DirectoryEntry[] = apps.map((a) => {
      if (!env.clinicKeys[a.id]) env.clinicKeys[a.id] = Keypair.fromSecretKey(Buffer.from(a.quoteSecret, "base64")); // simulated clinic key (demo)
      return { id: a.id, name: a.name, city: a.city, country: a.country, lat: a.lat ?? DEFAULT_LAT, lng: a.lng ?? DEFAULT_LNG, languages: a.languages, services: a.services, listPrices: a.listPrices ?? {}, source: "seeded" as const, sourceUrl: a.sourceUrl, careCategories: a.careCategories ?? ["menstrual_health"], licence: a.licence, approvedAt: a.approvedAt };
    });
    const all = [...(await this.seeded.list()), ...extra];
    const out: DirectoryEntry[] = [];
    for (const e of all) {
      const rules = await store.getDoc<any>("clinic_rules", e.id).catch(() => null);
      if (rules?.autoQuote === false) continue; // clinic paused auto-quoting
      out.push(rules ? { ...e, basePrice: { ...(e.basePrice ?? {}), ...rules.prices }, slotLeadHours: rules.slotLeadHours ?? e.slotLeadHours } : e);
    }
    return out;
  }
}
// Demo location (the seeded clinics' city) for console-registered clinics without coordinates.
const DEFAULT_LAT = 9.6139, DEFAULT_LNG = 6.5569;
export function clinicSource(): ClinicSource {
  return (source ??= new ConsoleAwareSource());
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
