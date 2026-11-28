/**
 * Clinic simulator (clearly simulated). Each demo clinic holds its own Ed25519 quote key and
 * answers quote requests with a signed price + slot. In production this is an HTTP endpoint run
 * by (or for) the clinic; the agent only ever sees signed quotes.
 */
import { Keypair } from "@solana/web3.js";
import { signQuote, toUnits, type SignedQuote } from "../../sdk";
import type { DirectoryEntry, QuoteProvider, QuoteRequest } from "./types";

export class SimulatedClinicQuotes implements QuoteProvider {
  name = "clinic-simulator";
  constructor(private keys: Record<string, Keypair>, private directory: () => Promise<DirectoryEntry[]>, private latencyMs = 150) {}
  async requestQuote(r: QuoteRequest): Promise<SignedQuote | null> {
    const key = this.keys[r.directoryId];
    const entry = (await this.directory()).find((d) => d.id === r.directoryId);
    if (!key || !entry || !entry.services.includes(r.serviceName)) return null;
    await new Promise((res) => setTimeout(res, this.latencyMs + Math.random() * 200));
    const base = entry.basePrice?.[r.serviceName] ?? entry.listPrices[r.serviceName]?.[0];
    if (!base) return null;
    const now = Math.floor(Date.now() / 1000);
    const slotStart = Math.ceil((now + (entry.slotLeadHours ?? 24) * 3600) / 1800) * 1800;
    const q = signQuote(key.secretKey, {
      programId: r.programId, sponsor: r.sponsor, enrollment: r.enrollment, nonce: r.nonce, clinic: r.clinic,
      payeeAta: r.payeeAta, mint: r.mint, amount: toUnits(base).toString(), service: r.service, slotStart, expiresAt: now + 15 * 60,
    });
    return { ...q, meta: { clinicName: entry.name, languages: entry.languages } };
  }
}
