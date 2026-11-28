import type { SignedQuote } from "../../sdk";

export interface DirectoryEntry {
  id: string;
  name: string;
  city: string;
  country: string;
  lat: number;
  lng: number;
  languages: string[];
  services: string[];
  /** Public price range per service (USD), as extracted from the clinic's own pages. Display + price guard only. */
  listPrices: Partial<Record<string, [number, number]>>;
  basePrice?: Partial<Record<string, number>>;
  slotLeadHours?: number;
  womanClinician?: boolean;
  source: "seeded" | "firecrawl";
  /** Sponsor-fundable care categories this clinic serves (menstrual_health, maternal_postnatal, contraception). */
  careCategories?: string[];
  /** Licence on file (SIMULATED verification in this demo). */
  licence?: { number: string; issuer: string; country: string; expires: string };
  /** Console-approved clinics: unix time of approval (probation starts here). Seeded clinics are established. */
  approvedAt?: number;
  sourceUrl?: string;
}

/** Pluggable: where the agent's clinic directory comes from (seeded JSON, Firecrawl, Supabase...). */
export interface ClinicSource {
  name: string;
  list(): Promise<DirectoryEntry[]>;
}

export interface QuoteRequest {
  directoryId: string;
  clinic: string; // on-chain clinic PDA
  payeeAta: string;
  sponsor: string;
  enrollment: string;
  nonce: string;
  service: number;
  serviceName: string;
  mint: string;
  programId: string;
}

/** Pluggable: how the agent obtains clinic-signed quotes (simulator now; clinic HTTP endpoints later). */
export interface QuoteProvider {
  name: string;
  requestQuote(r: QuoteRequest): Promise<SignedQuote | null>;
}
