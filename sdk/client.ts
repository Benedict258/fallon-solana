/**
 * Typed client for the care_pool program. Instruction builders return TransactionInstructions
 * (no wallet needed) so any frontend/backend can compose, sign and send them however it likes.
 */
import { AnchorProvider, BN, Program } from "@anchor-lang/core";
import { Connection, PublicKey, SYSVAR_INSTRUCTIONS_PUBKEY, TransactionInstruction, Keypair } from "@solana/web3.js";
import { TOKEN_PROGRAM_ID, ASSOCIATED_TOKEN_PROGRAM_ID } from "@solana/spl-token";
import idl from "./idl/care_pool.json";
import type { CarePool } from "./idl/care_pool_types";
import { fromName32, name32, SERVICES } from "./constants";
import * as P from "./pda";
import { quoteEd25519Ix, SignedQuote } from "./quote";

export interface SponsorView {
  address: string;
  authority: string;
  enroller: string;
  name: string;
  allowedServices: number;
  maxPerPayment: string;
  maxPerPeriod: string;
  periodSecs: number;
  paused: boolean;
  totalFunded: string;
  totalPaid: string;
  payments: number;
  enrolled: number;
  activeEnrollments: number;
  clinics: number;
  byService: { service: string; count: number; amount: string }[];
  receiptChain: string;
  vault: string;
  vaultBalance?: string;
}
export interface EnrollmentView {
  address: string;
  sponsor: string;
  beneficiary: string;
  enrolledBy: string;
  enrolledAt: number;
  expiresAt: number;
  accepted: boolean;
  agentEnabled: boolean;
  revoked: boolean;
  perPaymentCap: string;
  periodCap: string;
  autoApproveMax: string;
  periodStart: number;
  periodSpent: string;
  periodRemaining: string;
  totalSpent: string;
  payments: number;
}
export interface ClinicView {
  address: string;
  sponsor: string;
  signingKey: string;
  payout: string;
  name: string;
  services: number;
  serviceNames: string[];
  active: boolean;
  verifiedUntil: number;
  verificationRef: string;
}
export interface ReceiptView {
  address: string;
  sponsor: string;
  clinic: string;
  quoteId: string;
  amount: string;
  service: string;
  paidAt: number;
  commitment: string;
  userApproved: boolean;
}

const hex = (a: number[] | Uint8Array) => Buffer.from(a).toString("hex");
const s = (b: BN | bigint | number | string) => b.toString();
const bn = (x: bigint | number | string) => new BN(x.toString());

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
  enrollmentOf(sponsor: PublicKey, beneficiary: PublicKey) { return P.enrollmentPda(sponsor, beneficiary, this.programId); }
  clinicOf(sponsor: PublicKey, signingKey: PublicKey) { return P.clinicPda(sponsor, signingKey, this.programId); }
  trustOf(enrollment: PublicKey, clinic: PublicKey) { return P.trustPda(enrollment, clinic, this.programId); }

  // ───────── instruction builders ─────────
  initialize(admin: PublicKey, agent: PublicKey) {
    return this.program.methods.initialize(agent).accountsPartial({ admin, config: this.config, mint: this.mint }).instruction();
  }
  setAgent(admin: PublicKey, agent: PublicKey) {
    return this.program.methods.setAgent(agent).accountsPartial({ admin, config: this.config }).instruction();
  }
  mintTestUsdc(payer: PublicKey, recipient: PublicKey, amount: bigint) {
    return this.program.methods.mintTestUsdc(bn(amount)).accountsPartial({ payer, recipient, config: this.config, mint: this.mint, recipientAta: P.ata(recipient, this.mint) }).instruction();
  }
  createSponsor(authority: PublicKey, p: { name: string; enroller: PublicKey; allowedServices: number; maxPerPayment: bigint; maxPerPeriod: bigint; periodSecs: number }) {
    const sponsor = this.sponsorOf(authority);
    return this.program.methods
      .createSponsor(name32(p.name), p.enroller, p.allowedServices, bn(p.maxPerPayment), bn(p.maxPerPeriod), bn(p.periodSecs))
      .accountsPartial({ authority, config: this.config, mint: this.mint, sponsor, vault: this.vaultOf(sponsor) })
      .instruction();
  }
  updatePolicy(authority: PublicKey, p: { enroller: PublicKey; allowedServices: number; maxPerPayment: bigint; maxPerPeriod: bigint; periodSecs: number }) {
    return this.program.methods
      .updatePolicy(p.enroller, p.allowedServices, bn(p.maxPerPayment), bn(p.maxPerPeriod), bn(p.periodSecs))
      .accountsPartial({ authority, sponsor: this.sponsorOf(authority) })
      .instruction();
  }
  setPaused(authority: PublicKey, paused: boolean) {
    return this.program.methods.setPaused(paused).accountsPartial({ authority, sponsor: this.sponsorOf(authority) }).instruction();
  }
  fund(funder: PublicKey, sponsor: PublicKey, amount: bigint) {
    return this.program.methods.fund(bn(amount)).accountsPartial({ funder, funderAta: P.ata(funder, this.mint), sponsor, vault: this.vaultOf(sponsor) }).instruction();
  }
  withdraw(authority: PublicKey, amount: bigint) {
    const sponsor = this.sponsorOf(authority);
    return this.program.methods.withdraw(bn(amount)).accountsPartial({ authority, sponsor, vault: this.vaultOf(sponsor), authorityAta: P.ata(authority, this.mint) }).instruction();
  }
  registerClinic(authority: PublicKey, p: { signingKey: PublicKey; payout: PublicKey; name: string; services: number; verifiedUntil: number; verificationRef: Uint8Array }) {
    const sponsor = this.sponsorOf(authority);
    return this.program.methods
      .registerClinic(p.signingKey, p.payout, name32(p.name), p.services, bn(p.verifiedUntil), [...p.verificationRef])
      .accountsPartial({ authority, sponsor, clinic: this.clinicOf(sponsor, p.signingKey) })
      .instruction();
  }
  setClinicActive(authority: PublicKey, clinic: PublicKey, active: boolean) {
    return this.program.methods.setClinicActive(active).accountsPartial({ authority, sponsor: this.sponsorOf(authority), clinic }).instruction();
  }
  enroll(enroller: PublicKey, sponsor: PublicKey, beneficiary: PublicKey, expiresAt: number) {
    return this.program.methods.enroll(beneficiary, bn(expiresAt)).accountsPartial({ enroller, sponsor, enrollment: this.enrollmentOf(sponsor, beneficiary) }).instruction();
  }
  acceptEnrollment(beneficiary: PublicKey, sponsor: PublicKey, caps: { perPaymentCap: bigint; periodCap: bigint; autoApproveMax: bigint }) {
    return this.program.methods
      .acceptEnrollment(bn(caps.perPaymentCap), bn(caps.periodCap), bn(caps.autoApproveMax))
      .accountsPartial({ beneficiary, sponsor, enrollment: this.enrollmentOf(sponsor, beneficiary) })
      .instruction();
  }
  setAgentEnabled(beneficiary: PublicKey, sponsor: PublicKey, enabled: boolean) {
    return this.program.methods.setAgentEnabled(enabled).accountsPartial({ beneficiary, sponsor, enrollment: this.enrollmentOf(sponsor, beneficiary) }).instruction();
  }
  setClinicTrust(payer: PublicKey, beneficiary: PublicKey, sponsor: PublicKey, clinic: PublicKey, trusted: boolean) {
    const enrollment = this.enrollmentOf(sponsor, beneficiary);
    return this.program.methods.setClinicTrust(trusted).accountsPartial({ payer, beneficiary, enrollment, clinic, trust: this.trustOf(enrollment, clinic) }).instruction();
  }
  revokeEnrollment(signer: PublicKey, sponsor: PublicKey, enrollment: PublicKey) {
    return this.program.methods.revokeEnrollment().accountsPartial({ signer, sponsor, enrollment }).instruction();
  }

  /**
   * Returns [ed25519 verify ix, pay_clinic ix]. Order matters.
   * Pass `beneficiary` when she co-signs (approval path); pass `useTrust` for the auto path.
   */
  async payClinic(o: {
    agent: PublicKey;
    sponsor: PublicKey;
    enrollment: PublicKey;
    clinic: ClinicView;
    quote: SignedQuote;
    commitment: number[];
    beneficiary?: PublicKey | null;
    useTrust?: boolean;
  }): Promise<TransactionInstruction[]> {
    const clinic = new PublicKey(o.clinic.address);
    const payout = new PublicKey(o.clinic.payout);
    const qid = Buffer.from(o.quote.quoteId, "hex");
    const ix = await this.program.methods
      .payClinic([...qid], bn(o.quote.amount), o.quote.service, bn(o.quote.expiresAt), o.commitment)
      .accountsPartial({
        agent: o.agent,
        config: this.config,
        mint: this.mint,
        sponsor: o.sponsor,
        vault: this.vaultOf(o.sponsor),
        enrollment: o.enrollment,
        clinic,
        payout,
        clinicAta: P.ata(payout, this.mint),
        receipt: P.receiptPda(clinic, qid, this.programId),
        trust: o.useTrust ? this.trustOf(o.enrollment, clinic) : null,
        beneficiary: o.beneficiary ?? null,
        instructions: SYSVAR_INSTRUCTIONS_PUBKEY,
        tokenProgram: TOKEN_PROGRAM_ID,
        associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
      })
      .instruction();
    return [quoteEd25519Ix(o.quote), ix];
  }

  // ───────── readers ─────────
  async fetchConfig() {
    const c = await this.program.account.config.fetchNullable(this.config);
    return c && { admin: c.admin.toBase58(), agent: c.agent.toBase58(), mint: c.mint.toBase58() };
  }
  async fetchSponsor(sponsor: PublicKey, withBalance = true): Promise<SponsorView | null> {
    const a = await this.program.account.sponsor.fetchNullable(sponsor);
    if (!a) return null;
    const vault = this.vaultOf(sponsor);
    let vaultBalance: string | undefined;
    if (withBalance) {
      try { vaultBalance = (await this.connection.getTokenAccountBalance(vault)).value.amount; } catch { vaultBalance = "0"; }
    }
    return {
      address: sponsor.toBase58(),
      authority: a.authority.toBase58(),
      enroller: a.enroller.toBase58(),
      name: fromName32(a.name),
      allowedServices: a.allowedServices,
      maxPerPayment: s(a.maxPerPayment),
      maxPerPeriod: s(a.maxPerPeriod),
      periodSecs: a.periodSecs.toNumber(),
      paused: a.paused,
      totalFunded: s(a.totalFunded),
      totalPaid: s(a.totalPaid),
      payments: a.payments.toNumber(),
      enrolled: a.enrolled,
      activeEnrollments: a.activeEnrollments,
      clinics: a.clinics,
      byService: SERVICES.map((n, i) => ({ service: n, count: a.serviceCount[i], amount: s(a.serviceAmount[i]) })),
      receiptChain: hex(a.receiptChain),
      vault: vault.toBase58(),
      vaultBalance,
    };
  }
  async fetchEnrollment(enrollment: PublicKey): Promise<EnrollmentView | null> {
    const e = await this.program.account.enrollment.fetchNullable(enrollment);
    if (!e) return null;
    const sp = await this.program.account.sponsor.fetch(e.sponsor);
    const now = Math.floor(Date.now() / 1000);
    const rolled = now >= e.periodStart.toNumber() + sp.periodSecs.toNumber();
    const spent = rolled ? 0n : BigInt(s(e.periodSpent));
    return {
      address: enrollment.toBase58(),
      sponsor: e.sponsor.toBase58(),
      beneficiary: e.beneficiary.toBase58(),
      enrolledBy: e.enrolledBy.toBase58(),
      enrolledAt: e.enrolledAt.toNumber(),
      expiresAt: e.expiresAt.toNumber(),
      accepted: e.accepted,
      agentEnabled: e.agentEnabled,
      revoked: e.revoked,
      perPaymentCap: s(e.perPaymentCap),
      periodCap: s(e.periodCap),
      autoApproveMax: s(e.autoApproveMax),
      periodStart: e.periodStart.toNumber(),
      periodSpent: spent.toString(),
      periodRemaining: (BigInt(s(e.periodCap)) - spent).toString(),
      totalSpent: s(e.totalSpent),
      payments: e.payments,
    };
  }
  private clinicView(address: PublicKey, c: any): ClinicView {
    return {
      address: address.toBase58(),
      sponsor: c.sponsor.toBase58(),
      signingKey: c.signingKey.toBase58(),
      payout: c.payout.toBase58(),
      name: fromName32(c.name),
      services: c.services,
      serviceNames: SERVICES.filter((_, i) => c.services & (1 << i)),
      active: c.active,
      verifiedUntil: c.verifiedUntil.toNumber(),
      verificationRef: hex(c.verificationRef),
    };
  }
  async fetchClinic(clinic: PublicKey): Promise<ClinicView | null> {
    const c = await this.program.account.clinic.fetchNullable(clinic);
    return c ? this.clinicView(clinic, c) : null;
  }
  async listClinics(sponsor: PublicKey): Promise<ClinicView[]> {
    const all = await this.program.account.clinic.all([{ memcmp: { offset: 8, bytes: sponsor.toBase58() } }]);
    return all.map((x) => this.clinicView(x.publicKey, x.account));
  }
  async isTrusted(enrollment: PublicKey, clinic: PublicKey): Promise<boolean> {
    const t = await this.program.account.clinicTrust.fetchNullable(this.trustOf(enrollment, clinic));
    return !!t?.trusted;
  }
  /** Receipts filtered by sponsor (offset 8) or clinic (offset 40). */
  async listReceipts(f: { sponsor?: PublicKey; clinic?: PublicKey }): Promise<ReceiptView[]> {
    const filters = [] as any[];
    if (f.sponsor) filters.push({ memcmp: { offset: 8, bytes: f.sponsor.toBase58() } });
    if (f.clinic) filters.push({ memcmp: { offset: 40, bytes: f.clinic.toBase58() } });
    const all = await this.program.account.receipt.all(filters);
    return all
      .map((x) => ({
        address: x.publicKey.toBase58(),
        sponsor: x.account.sponsor.toBase58(),
        clinic: x.account.clinic.toBase58(),
        quoteId: hex(x.account.quoteId),
        amount: s(x.account.amount),
        service: SERVICES[x.account.service] ?? String(x.account.service),
        paidAt: x.account.paidAt.toNumber(),
        commitment: hex(x.account.commitment),
        userApproved: x.account.userApproved,
      }))
      .sort((a, b) => b.paidAt - a.paidAt);
  }
}
