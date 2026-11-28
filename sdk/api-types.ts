/** Shapes of the Fallon HTTP API (see README "API"). Shared by the server and any frontend. */
import type { SignedQuote } from "./quote";
import type { ClinicView, EnrollmentView, PaymentReceiptEvent, SponsorView } from "./client";
import type { CycleSummary } from "./rules";

export interface AppConfig {
  cluster: string;
  rpc: string;
  programId: string;
  mint: string;
  agent: string;
  sponsor: string;
  enroller: string;
  pollarPublishableKey?: string;
}

export interface ClinicListing {
  clinic: string; // on-chain clinic PDA
  name: string;
  city: string;
  country: string;
  distanceKm: number;
  languages: string[];
  services: string[];
  /** Indicative list prices (USD) as extracted from the directory source. Display only. */
  listPrices: Partial<Record<string, number>>;
  sourceUrl?: string;
  source: "firecrawl" | "seeded";
  onchain: ClinicView;
}

export interface RankedQuote {
  quote: SignedQuote;
  clinic: ClinicListing;
  score: number;
  reasons: string[];
}

export interface PlanRequest { enrollment: string; summary: CycleSummary; service?: string; aiConsent?: boolean }
export interface PlanResponse {
  checkup: { warranted: boolean; reason: string };
  service: string;
  candidates: RankedQuote[];
  chosen: RankedQuote | null;
  decision: "auto_pay" | "needs_approval" | "blocked";
  decisionReasons: string[];
  enrollment: EnrollmentView;
  explanation: string;
  whatTheAiSaw: Record<string, unknown> | null;
  disclaimer: string;
}

export interface PayRequest { enrollment: string; quote: SignedQuote; trustClinic?: boolean }
export type PayResponse =
  | { mode: "paid"; signature: string; receipt: string; commitmentSalt: string; explorer: string }
  | { mode: "needs_signature"; transaction: string; receipt: string; commitmentSalt: string; reason: string };

export type { SignedQuote, ClinicView, EnrollmentView, PaymentReceiptEvent, SponsorView, CycleSummary };
