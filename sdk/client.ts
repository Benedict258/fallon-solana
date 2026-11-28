/**
 * Typed client for the care_pool program. Instruction builders return TransactionInstructions
 * (no wallet needed) so any frontend or backend can compose, sign and send them.
 */
import { AnchorProvider, BN, Program, EventParser, BorshCoder } from "@anchor-lang/core";
import { Connection, PublicKey, SYSVAR_INSTRUCTIONS_PUBKEY, TransactionInstruction, Keypair, AccountMeta } from "@solana/web3.js";
import { TOKEN_PROGRAM_ID } from "@solana/spl-token";
import { Buffer } from "buffer";
import idl from "./idl/care_pool.json";
import type { CarePool } from "./idl/care_pool_types";
import { fromName32, name32, SERVICES, STATUS, FUNDING_DELEGATION } from "./constants";
import * as P from "./pda";
import { quoteEd25519Ix, approvalEd25519Ix, SignedQuote, SignedApproval, ZERO_HASH } from "./quote";
import { SUBSCRIPTIONS_PROGRAM_ID, subscriptionAuthorityPda, recurringDelegationPda, eventAuthorityPda, readRecurringDelegation } from "./subscriptions";
import { quarterId, CARE_CATEGORY_BY_INDEX } from "./maternal";

export const SPONSOR_DELEGATION_NONCE = 0n;

export interface SponsorView {
  address: string; authority: string; intermediary: string; name: string;
  allowedServices: number; maxPerVisit: string; maxPerPeriod: string; maxVisitsPerPeriod: number; periodSecs: number;
  feeBps: number; fundingMode: "vault" | "delegation"; paused: boolean;
  /** Vault funds held by live per-visit reservations. */
  reserved: string;
  /** Pool available balance = vault balance - reserved: what new visits can use. (Funds are committed to care; there is no withdrawal.) */
  available: string;
  totalFunded: string; totalPaid: string; totalFees: string; payments: number;
  enrolled: number; activeEnrollments: number; clinics: number;
  byService: { service: string; count: number; amount: string }[];
  leafCount: number; receiptsRoot: string;
  vault: string; pool: string;
  /** Spendable budget: vault balance (vault mode) or delegation budget left this period (delegation mode). */
  budget: { mode: "vault" | "delegation"; available: string; perPeriod?: string; pulledInPeriod?: string; delegation?: string; delegationActive?: boolean; sponsorBalance?: string };
}
export interface EnrollmentView {
  address: string; sponsor: string; careKey: string; intermediary: string;
  enrolledAt: number; expiresAt: number; status: "pending" | "active" | "revoked"; consentBits: number;
  perVisitCap: string; periodCap: string; autoPayThreshold: string; maxVisitsPerPeriod: number;
  periodStart: number; spentInPeriod: string; periodRemaining: string; visitsInPeriod: number; visitsLeft: number;
  totalSpent: string; payments: number; nextNonce: string; policyNonce: string;
}
export interface ClinicView {
  address: string; sponsor: string; quoteKey: string; payout: string; payeeAta: string; name: string;
  services: number; serviceNames: string[]; active: boolean; verifiedUntil: number; verificationRef: string;
}
export interface PaymentReceiptEvent {
  signature: string; slot: number; blockTime: number | null;
  sponsor: string; enrollment: string; clinic: string; nonce: string; amount: string; fee: string;
  service: string; slotStart: number; shareScopeHash: string; decisionDigest: string; userApproved: boolean;
  leaf: string; leafIndex: number; receiptsRoot: string;
}

const hex = (a: number[] | Uint8Array) => Buffer.from(a).toString("hex");
const s = (b: BN | bigint | number | string) => b.toString();
const bn = (x: bigint | number | string) => new BN(x.toString());
const h32 = (x: string | Uint8Array) => [...(typeof x === "string" ? Buffer.from(x, "hex") : Buffer.from(x))];

export class CarePoolClient {
  readonly program: Program<CarePool>;
  readonly programId: PublicKey;
  constructor(readonly connection: Connection, programId?: PublicKey) {
    const dummy = { publicKey: Keypair.generate().publicKey, signTransaction: async (t: any) => t, signAllTransactions: async (t: any) => t };
    const provider = new AnchorProvider(connection, dummy as any, { commitment: "confirmed" });
    const i = programId ? { ...(idl as any), address: programId.toBase58() } : idl;
    this.program = new Program<CarePool>(i as any, provider);
    this.programId = this.program.programId;
  }

  get mint() { return P.mintPda(this.programId); }
  get config() { return P.configPda(this.programId); }
  sponsorOf(authority: PublicKey) { return P.sponsorPda(authority, this.programId); }
  vaultOf(sponsor: PublicKey) { return P.vaultPda(sponsor, this.programId); }
  poolOf(sponsor: PublicKey) { return P.poolPda(sponsor, this.programId); }
  enrollmentOf(sponsor: PublicKey, careKey: PublicKey) { return P.enrollmentPda(sponsor, careKey, this.programId); }
  clinicOf(sponsor: PublicKey, quoteKey: PublicKey) { return P.clinicPda(sponsor, quoteKey, this.programId); }
  agentPolicyOf(sponsor: PublicKey) { return P.agentPolicyPda(sponsor, this.programId); }
  reservationOf(enrollment: PublicKey, nonce: bigint | string | number) { return P.reservationPda(enrollment, nonce, this.programId); }
  /** The sponsor's recurring delegation to our pool PDA (delegation mode). */
  delegationOf(sponsorAuthority: PublicKey) {
    const sa = subscriptionAuthorityPda(sponsorAuthority, this.mint);
    return recurringDelegationPda(sa, sponsorAuthority, this.poolOf(this.sponsorOf(sponsorAuthority)), SPONSOR_DELEGATION_NONCE);
  }

  // ───────── instruction builders ─────────
  initialize(admin: PublicKey, agent: PublicKey, feeTreasury: PublicKey) {
    return this.program.methods.initialize(agent, feeTreasury).accountsPartial({ admin, config: this.config, mint: this.mint }).instruction();
  }
  setAgent(admin: PublicKey, agent: PublicKey, feeTreasury: PublicKey) {
    return this.program.methods.setAgent(agent, feeTreasury).accountsPartial({ admin, config: this.config }).instruction();
  }
  mintTestUsdc(payer: PublicKey, recipient: PublicKey, amount: bigint) {
    return this.program.methods.mintTestUsdc(bn(amount)).accountsPartial({ payer, recipient, config: this.config, mint: this.mint, recipientAta: P.ata(recipient, this.mint) }).instruction();
  }
  private policyArg(p: SponsorPolicyInput) {
    return { allowedServices: p.allowedServices, maxPerVisit: bn(p.maxPerVisit), maxPerPeriod: bn(p.maxPerPeriod), maxVisitsPerPeriod: p.maxVisitsPerPeriod, periodSecs: bn(p.periodSecs), feeBps: p.feeBps };
  }
  createSponsor(authority: PublicKey, o: { name: string; intermediary: PublicKey; fundingMode: number; policy: SponsorPolicyInput }) {
    const sponsor = this.sponsorOf(authority);
    return this.program.methods.createSponsor(name32(o.name), o.intermediary, o.fundingMode, this.policyArg(o.policy))
      .accountsPartial({ authority, config: this.config, mint: this.mint, sponsor, vault: this.vaultOf(sponsor) }).instruction();
  }
  updateSponsor(authority: PublicKey, o: { intermediary: PublicKey; fundingMode: number; policy: SponsorPolicyInput }) {
    return this.program.methods.updateSponsor(o.intermediary, o.fundingMode, this.policyArg(o.policy)).accountsPartial({ authority, sponsor: this.sponsorOf(authority) }).instruction();
  }
  setPaused(authority: PublicKey, paused: boolean) {
    return this.program.methods.setPaused(paused).accountsPartial({ authority, sponsor: this.sponsorOf(authority) }).instruction();
  }
  fund(funder: PublicKey, sponsor: PublicKey, amount: bigint) {
    return this.program.methods.fund(bn(amount)).accountsPartial({ funder, funderAta: P.ata(funder, this.mint), sponsor, vault: this.vaultOf(sponsor) }).instruction();
  }
  /** Policy wallet: sponsor sets the agent's on-chain limits (per-visit cap, daily cap, auto-pay max, categories, clinic allowlist). */
  setAgentPolicy(authority: PublicKey, p: AgentPolicyInput) {
    const sponsor = this.sponsorOf(authority);
    return this.program.methods.setAgentPolicy(bn(p.perVisitCap), bn(p.dailyCap), bn(p.autoPayMax), p.categories, p.allowlist ?? [])
      .accountsPartial({ authority, sponsor, agentPolicy: this.agentPolicyOf(sponsor) }).instruction();
  }
  /** Care limits on the policy wallet (visits per member per quarter, per-category budgets). Grows a v1 policy account in place. */
  setCareLimits(authority: PublicKey, maxVisitsPerQuarter: number, categoryBudget: [bigint, bigint, bigint]) {
    const sponsor = this.sponsorOf(authority);
    return this.program.methods.setCareLimits(maxVisitsPerQuarter, categoryBudget.map(bn) as any)
      .accountsPartial({ authority, sponsor, agentPolicy: this.agentPolicyOf(sponsor) }).instruction();
  }
  quarterVisitsOf(enrollment: PublicKey, quarter = quarterId()) { return P.quarterVisitsPda(enrollment, quarter, this.programId); }
  /** Paid visits this member has made in the given calendar quarter (on-chain counter). */
  async fetchQuarterVisits(enrollment: PublicKey, quarter = quarterId()) {
    const a = await this.program.account.quarterVisits.fetchNullable(this.quarterVisitsOf(enrollment, quarter));
    return a ? a.count : 0;
  }
  private async exists(k: PublicKey) { return !!(await this.connection.getAccountInfo(k)); }
  async fetchAgentPolicy(sponsor: PublicKey) {
    const a = await this.program.account.agentPolicy.fetchNullable(this.agentPolicyOf(sponsor));
    if (!a) return null;
    const dayRolled = Date.now() / 1000 >= a.dayStart.toNumber() + 86400;
    return {
      address: this.agentPolicyOf(sponsor).toBase58(), perVisitCap: s(a.perVisitCap), dailyCap: s(a.dailyCap), autoPayMax: s(a.autoPayMax),
      categories: a.categories, categoryNames: SERVICES.filter((_, i) => a.categories & (1 << i)),
      allowlist: a.allowlist.slice(0, a.allowlistLen).map((k: PublicKey) => k.toBase58()), spentToday: dayRolled ? "0" : s(a.spentToday), dayStart: a.dayStart.toNumber(),
      maxVisitsPerQuarter: a.maxVisitsPerQuarter ?? 0,
      categoryBudgets: Object.fromEntries(CARE_CATEGORY_BY_INDEX.map((c, i) => [c, { budget: s(a.categoryBudget?.[i] ?? 0), spent: s(a.categorySpent?.[i] ?? 0), reserved: s(a.categoryReserved?.[i] ?? 0) }])),
      categoriesEnforced: (a.categoryBudget ?? []).some((b: any) => !b.isZero()),
    };
  }
  /** Audit agent (config.agent) or sponsor authority pauses a clinic. Moves no money. */
  pauseClinic(signer: PublicKey, sponsor: PublicKey, clinic: PublicKey, reason: number) {
    return this.program.methods.pauseClinic(reason).accountsPartial({ signer, config: this.config, sponsor, clinic }).instruction();
  }
  /** Agent accepts a signed quote and holds its amount in the vault (before the approval card). Returns [ed25519 ix, reserve ix]. */
  async reserveQuote(agent: PublicKey, q: SignedQuote): Promise<TransactionInstruction[]> {
    const enrollment = new PublicKey(q.enrollment), sponsor = new PublicKey(q.sponsor);
    const ix = await this.program.methods
      .reserveQuote({ nonce: bn(q.nonce), amount: bn(q.amount), service: q.service, slotStart: bn(q.slotStart), quoteExpiresAt: bn(q.expiresAt), careCategory: q.careCategory ?? 0 })
      .accountsPartial({ agent, config: this.config, mint: this.mint, sponsor, vault: this.vaultOf(sponsor), enrollment, clinic: new PublicKey(q.clinic), reservation: this.reservationOf(enrollment, q.nonce), agentPolicy: this.agentPolicyOf(sponsor), instructions: SYSVAR_INSTRUCTIONS_PUBKEY,
        quarterVisits: (await this.exists(this.quarterVisitsOf(enrollment))) ? this.quarterVisitsOf(enrollment) : null })
      .instruction();
    return [quoteEd25519Ix(q), ix];
  }
  /** Release a reservation: anyone after expiry; the agent (she declined) or her Care Key before. Rent returns to the agent. */
  async releaseReservation(releaser: PublicKey, sponsor: PublicKey, enrollment: PublicKey, nonce: bigint | string | number) {
    const cfg = await this.program.account.config.fetch(this.config);
    const ap = this.agentPolicyOf(sponsor);
    return this.program.methods.releaseReservation()
      .accountsPartial({ releaser, config: this.config, sponsor, enrollment, reservation: this.reservationOf(enrollment, nonce), rentReceiver: cfg.agent, agentPolicy: (await this.exists(ap)) ? ap : null })
      .instruction();
  }
  async fetchReservation(enrollment: PublicKey, nonce: bigint | string | number) {
    const addr = this.reservationOf(enrollment, nonce);
    const r = await this.program.account.reservation.fetchNullable(addr);
    return r && { address: addr.toBase58(), sponsor: r.sponsor.toBase58(), enrollment: r.enrollment.toBase58(), clinic: r.clinic.toBase58(), nonce: s(r.nonce), amount: s(r.amount), quoteHash: hex(r.quoteHash), expiresAt: r.expiresAt.toNumber(), careCategory: r.careCategory };
  }
  registerClinic(authority: PublicKey, o: { quoteKey: PublicKey; payout: PublicKey; name: string; services: number; verifiedUntil: number; verificationRef: Uint8Array }) {
    const sponsor = this.sponsorOf(authority);
    return this.program.methods.registerClinic(o.quoteKey, name32(o.name), o.services, bn(o.verifiedUntil), [...o.verificationRef])
      .accountsPartial({ authority, config: this.config, mint: this.mint, sponsor, clinic: this.clinicOf(sponsor, o.quoteKey), payout: o.payout, payeeAta: P.ata(o.payout, this.mint) })
      .instruction();
  }
  setClinicActive(authority: PublicKey, clinic: PublicKey, active: boolean) {
    return this.program.methods.setClinicActive(active).accountsPartial({ authority, sponsor: this.sponsorOf(authority), clinic }).instruction();
  }
  /** Intermediary co-signs; `payer` (relayer) pays rent and fees. */
  enroll(payer: PublicKey, intermediary: PublicKey, sponsor: PublicKey, careKey: PublicKey, expiresAt: number) {
    return this.program.methods.enroll(careKey, bn(expiresAt)).accountsPartial({ payer, intermediary, sponsor, enrollment: this.enrollmentOf(sponsor, careKey) }).instruction();
  }
  /** Her Care Key co-signs (no SOL needed; a relayer is fee payer). */
  setPolicy(careKey: PublicKey, sponsor: PublicKey, p: CarePolicyInput) {
    return this.program.methods
      .setPolicy({ policyNonce: bn(p.policyNonce), perVisitCap: bn(p.perVisitCap), periodCap: bn(p.periodCap), autoPayThreshold: bn(p.autoPayThreshold), maxVisitsPerPeriod: p.maxVisitsPerPeriod, consentBits: p.consentBits })
      .accountsPartial({ careKey, sponsor, enrollment: this.enrollmentOf(sponsor, careKey) })
      .instruction();
  }
  revokeEnrollment(signer: PublicKey, sponsor: PublicKey, enrollment: PublicKey) {
    return this.program.methods.revokeEnrollment().accountsPartial({ signer, sponsor, enrollment }).instruction();
  }

  /**
   * Returns [ed25519(quote), (ed25519(approval)), pay_clinic]. Without an approval the program
   * only accepts the payment if her policy allows auto-pay for this amount.
   */
  async payClinic(o: {
    agent: PublicKey; sponsor: SponsorView; quote: SignedQuote; approval?: SignedApproval | null;
    /** true when reserve_quote was called for this quote earlier (approval path). */
    reserved?: boolean;
    decisionDigest?: Uint8Array; receiptCommitment: Uint8Array; feeTreasury: PublicKey; sponsorAuthority: PublicKey;
    /** Override the calendar quarter (tests only; the program rejects anything but the current one). */
    quarterId?: number;
  }): Promise<TransactionInstruction[]> {
    const q = o.quote;
    const sponsor = new PublicKey(o.sponsor.address);
    const ix = await this.program.methods
      .payClinic({
        nonce: bn(q.nonce), amount: bn(q.amount), service: q.service, slotStart: bn(q.slotStart), quoteExpiresAt: bn(q.expiresAt),
        shareScopeHash: h32(o.approval?.shareScopeHash ?? ZERO_HASH),
        approvalValidUntil: bn(o.approval?.validUntil ?? 0),
        decisionDigest: h32(o.decisionDigest ?? new Uint8Array(32)),
        receiptCommitment: h32(o.receiptCommitment),
        careCategory: q.careCategory ?? 0,
        quarterId: o.quarterId ?? quarterId(),
      })
      .accountsPartial({
        agent: o.agent, config: this.config, mint: this.mint, sponsor, vault: this.vaultOf(sponsor), agentPolicy: this.agentPolicyOf(sponsor),
        enrollment: new PublicKey(q.enrollment), clinic: new PublicKey(q.clinic), clinicAta: new PublicKey(q.payeeAta),
        feeAta: P.ata(o.feeTreasury, this.mint), reservation: o.reserved ? this.reservationOf(new PublicKey(q.enrollment), q.nonce) : null,
        quarterVisits: this.quarterVisitsOf(new PublicKey(q.enrollment), o.quarterId ?? quarterId()),
        instructions: SYSVAR_INSTRUCTIONS_PUBKEY, tokenProgram: TOKEN_PROGRAM_ID,
      })
      .instruction();
    return [quoteEd25519Ix(q), ...(o.approval ? [approvalEd25519Ix(o.approval)] : []), ix];
  }

  // ───────── readers ─────────
  async fetchConfig() {
    const c = await this.program.account.config.fetchNullable(this.config);
    return c && { admin: c.admin.toBase58(), agent: c.agent.toBase58(), mint: c.mint.toBase58(), feeTreasury: c.feeTreasury.toBase58() };
  }
  async fetchSponsor(sponsor: PublicKey): Promise<SponsorView | null> {
    const a = await this.program.account.sponsor.fetchNullable(sponsor);
    if (!a) return null;
    const vault = this.vaultOf(sponsor);
    const mode = a.fundingMode === FUNDING_DELEGATION ? "delegation" : "vault";
    let budget: SponsorView["budget"];
    const bal = async (k: PublicKey) => { try { return (await this.connection.getTokenAccountBalance(k)).value.amount; } catch { return "0"; } };
    if (mode === "vault") {
      budget = { mode, available: await bal(vault) };
    } else {
      const delegation = this.delegationOf(a.authority);
      const d = await readRecurringDelegation(this.connection, delegation);
      const sponsorBalance = await bal(P.ata(a.authority, this.mint));
      const left = d ? BigInt(d.budgetLeft) : 0n;
      const avail = left < BigInt(sponsorBalance) ? left : BigInt(sponsorBalance);
      budget = { mode, available: avail.toString(), perPeriod: d?.amountPerPeriod, pulledInPeriod: d?.pulledInPeriod, delegation: delegation.toBase58(), delegationActive: !!d, sponsorBalance };
    }
    return {
      address: sponsor.toBase58(), authority: a.authority.toBase58(), intermediary: a.intermediary.toBase58(), name: fromName32(a.name),
      allowedServices: a.allowedServices, maxPerVisit: s(a.maxPerVisit), maxPerPeriod: s(a.maxPerPeriod), maxVisitsPerPeriod: a.maxVisitsPerPeriod, periodSecs: a.periodSecs.toNumber(),
      feeBps: a.feeBps, fundingMode: mode, paused: a.paused,
      reserved: s(a.reserved),
      available: (() => { const v = BigInt(budget.available) - BigInt(s(a.reserved)); return (mode === "vault" ? (v > 0n ? v : 0n) : BigInt(budget.available)).toString(); })(),
      totalFunded: s(a.totalFunded), totalPaid: s(a.totalPaid), totalFees: s(a.totalFees), payments: a.payments.toNumber(),
      enrolled: a.enrolled, activeEnrollments: a.activeEnrollments, clinics: a.clinics,
      byService: SERVICES.map((n, i) => ({ service: n, count: a.serviceCount[i], amount: s(a.serviceAmount[i]) })),
      leafCount: a.leafCount, receiptsRoot: hex(a.receiptsRoot), vault: vault.toBase58(), pool: this.poolOf(sponsor).toBase58(), budget,
    };
  }
  async fetchEnrollment(enrollment: PublicKey): Promise<EnrollmentView | null> {
    const e = await this.program.account.enrollment.fetchNullable(enrollment);
    if (!e) return null;
    const sp = await this.program.account.sponsor.fetch(e.sponsor);
    const now = Math.floor(Date.now() / 1000);
    const rolled = now >= e.periodStart.toNumber() + sp.periodSecs.toNumber();
    const spent = rolled ? 0n : BigInt(s(e.spentInPeriod));
    const visits = rolled ? 0 : e.visitsInPeriod;
    return {
      address: enrollment.toBase58(), sponsor: e.sponsor.toBase58(), careKey: e.careKey.toBase58(), intermediary: e.intermediary.toBase58(),
      enrolledAt: e.enrolledAt.toNumber(), expiresAt: e.expiresAt.toNumber(), status: STATUS[e.status] ?? "pending", consentBits: e.consentBits,
      perVisitCap: s(e.perVisitCap), periodCap: s(e.periodCap), autoPayThreshold: s(e.autoPayThreshold), maxVisitsPerPeriod: e.maxVisitsPerPeriod,
      periodStart: e.periodStart.toNumber(), spentInPeriod: spent.toString(), periodRemaining: (BigInt(s(e.periodCap)) - spent).toString(),
      visitsInPeriod: visits, visitsLeft: Math.max(0, e.maxVisitsPerPeriod - visits),
      totalSpent: s(e.totalSpent), payments: e.payments, nextNonce: s(e.nextNonce), policyNonce: s(e.policyNonce),
    };
  }
  private clinicView(address: PublicKey, c: any): ClinicView {
    return {
      address: address.toBase58(), sponsor: c.sponsor.toBase58(), quoteKey: c.quoteKey.toBase58(), payout: c.payout.toBase58(), payeeAta: c.payeeAta.toBase58(),
      name: fromName32(c.name), services: c.services, serviceNames: SERVICES.filter((_, i) => c.services & (1 << i)),
      active: c.active, verifiedUntil: c.verifiedUntil.toNumber(), verificationRef: hex(c.verificationRef),
    };
  }
  async fetchClinic(clinic: PublicKey): Promise<ClinicView | null> {
    const c = await this.program.account.clinic.fetchNullable(clinic);
    return c ? this.clinicView(clinic, c) : null;
  }
  /** Known clinic PDAs (from the server's directory). Used when getProgramAccounts is rate-limited. */
  clinicHints: PublicKey[] = [];
  /** Drop cached clinic lists (call after register/pause/activate). */
  invalidateClinics() { this.clinicsCache.clear(); }
  private clinicsCache = new Map<string, { at: number; rows: ClinicView[] }>();
  async listClinics(sponsor: PublicKey, o: { fresh?: boolean } = {}): Promise<ClinicView[]> {
    const key = sponsor.toBase58();
    const hit = this.clinicsCache.get(key);
    if (!o.fresh && hit && Date.now() - hit.at < 15_000) return hit.rows;
    let rows: ClinicView[];
    try {
      const all = await withRetry(() => this.program.account.clinic.all([{ memcmp: { offset: 8, bytes: key } }]), 2);
      rows = all.map((x) => this.clinicView(x.publicKey, x.account));
    } catch (e) {
      // Public RPCs throttle getProgramAccounts hard; fall back to the known PDAs via getMultipleAccounts.
      if (!this.clinicHints.length) throw e;
      const accts = await withRetry(() => this.program.account.clinic.fetchMultiple(this.clinicHints), 3);
      rows = accts.flatMap((a, i) => (a && (a as any).sponsor.toBase58() === key ? [this.clinicView(this.clinicHints[i], a)] : []));
    }
    this.clinicsCache.set(key, { at: Date.now(), rows });
    return rows;
  }

  /** Decodes PaymentReceipt events from the program's recent transactions (the chain is the index). */
  /** Max time one event scan may spend fetching transactions (serverless functions time out). */
  scanBudgetMs = 20_000;
  private eventCache = new Map<string, { slot: number; blockTime: number | null; events: { name: string; data: any }[] }>();
  /** All care_pool events in transactions touching `address` (newest first). Cached by signature. */
  /** Parsed program events for txs touching `address`, newest first. `until` stops at an already-synced signature. The result's `complete` is true when every signature was parsed. */
  async listEvents(address: PublicKey, limit = 200, o: { until?: string } = {}) {
    const parser = new EventParser(this.programId, new BorshCoder(this.program.idl as any));
    const sigs = (await withRetry(() => this.connection.getSignaturesForAddress(address, { limit, ...(o.until ? { until: o.until } : {}) }, "confirmed"), 4)).filter((x) => !x.err);
    const todo = sigs.filter((x) => !this.eventCache.has(x.signature));
    const deadline = Date.now() + this.scanBudgetMs;
    for (let i = 0; i < todo.length && Date.now() < deadline; i += 4) {
      await Promise.all(todo.slice(i, i + 4).map(async ({ signature }) => {
        for (let attempt = 0; attempt <= 4 && Date.now() < deadline; attempt++) {
          try {
            const tx = await this.connection.getTransaction(signature, { commitment: "confirmed", maxSupportedTransactionVersion: 0 });
            if (tx) this.eventCache.set(signature, { slot: tx.slot, blockTime: tx.blockTime ?? null, events: tx.meta?.logMessages ? [...parser.parseLogs(tx.meta.logMessages)].map((e) => ({ name: e.name, data: e.data })) : [] });
            return;
          } catch { await new Promise((r) => setTimeout(r, 400 * 2 ** attempt)); }
        }
        // throttled: skip for now; the next scan picks it up (partial results beat a 500)
      }));
    }
    const out = sigs.filter((x) => this.eventCache.has(x.signature)).map((x) => ({ signature: x.signature, ...this.eventCache.get(x.signature)! }));
    return Object.assign(out, { complete: out.length === sigs.length, newest: sigs[0]?.signature as string | undefined });
  }

  /** Confirmed transactions never change, so parsed receipts (or "no receipt") are cached by signature. */
  private receiptCache = new Map<string, PaymentReceiptEvent[]>();
  async listPaymentReceipts(f: { sponsor?: string; clinic?: string; enrollment?: string; limit?: number } = {}): Promise<PaymentReceiptEvent[]> {
    const parser = new EventParser(this.programId, new BorshCoder(this.program.idl as any));
    // Scan the narrowest address: every pay_clinic writes the sponsor and reads the clinic/enrollment.
    const scan = new PublicKey(f.enrollment ?? f.clinic ?? f.sponsor ?? this.programId);
    const sigs = (await this.connection.getSignaturesForAddress(scan, { limit: f.limit ?? 200 }, "confirmed")).filter((x) => !x.err);
    const todo = sigs.filter((x) => !this.receiptCache.has(x.signature));
    const fetchOne = async (sig: string) => {
      for (let attempt = 0; ; attempt++) {
        try { return await this.connection.getTransaction(sig, { commitment: "confirmed", maxSupportedTransactionVersion: 0 }); }
        catch (e) { if (attempt >= 4) throw e; await new Promise((r) => setTimeout(r, 400 * 2 ** attempt)); }
      }
    };
    for (let i = 0; i < todo.length; i += 4) {
      await Promise.all(todo.slice(i, i + 4).map(async ({ signature }) => {
        const tx = await fetchOne(signature);
        const evs: PaymentReceiptEvent[] = [];
        if (tx?.meta?.logMessages) for (const ev of parser.parseLogs(tx.meta.logMessages)) {
          if (ev.name !== "paymentReceipt" && ev.name !== "PaymentReceipt") continue;
          const d: any = ev.data;
          evs.push({
            signature, slot: tx.slot, blockTime: tx.blockTime ?? null,
            sponsor: d.sponsor.toBase58(), enrollment: d.enrollment.toBase58(), clinic: d.clinic.toBase58(), nonce: s(d.nonce),
            amount: s(d.amount), fee: s(d.fee), service: SERVICES[d.service] ?? String(d.service), slotStart: Number(s(d.slotStart)),
            shareScopeHash: hex(d.shareScopeHash), decisionDigest: hex(d.decisionDigest), userApproved: d.userApproved,
            leaf: hex(d.leaf), leafIndex: d.leafIndex, receiptsRoot: hex(d.receiptsRoot),
          });
        }
        if (tx) this.receiptCache.set(signature, evs);
      }));
    }
    const out = sigs.flatMap((x) => this.receiptCache.get(x.signature) ?? []).filter((r) =>
      (!f.sponsor || r.sponsor === f.sponsor) && (!f.clinic || r.clinic === f.clinic) && (!f.enrollment || r.enrollment === f.enrollment));
    return out.sort((a, b) => b.leafIndex - a.leafIndex);
  }
}

export interface AgentPolicyInput { perVisitCap: bigint; dailyCap: bigint; autoPayMax: bigint; categories: number; allowlist?: PublicKey[] }
export interface SponsorPolicyInput { allowedServices: number; maxPerVisit: bigint; maxPerPeriod: bigint; maxVisitsPerPeriod: number; periodSecs: number; feeBps: number }
export interface CarePolicyInput { policyNonce: bigint | number; perVisitCap: bigint; periodCap: bigint; autoPayThreshold: bigint; maxVisitsPerPeriod: number; consentBits: number }

async function withRetry<T>(f: () => Promise<T>, tries = 3): Promise<T> {
  for (let i = 0; ; i++) {
    try { return await f(); } catch (e) { if (i + 1 >= tries) throw e; await new Promise((r) => setTimeout(r, 500 * 2 ** i)); }
  }
}
