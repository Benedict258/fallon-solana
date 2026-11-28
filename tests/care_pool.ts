import * as anchor from "@anchor-lang/core";
import { Keypair, LAMPORTS_PER_SOL, PublicKey, Transaction, sendAndConfirmTransaction, TransactionInstruction } from "@solana/web3.js";
import { getAccount } from "@solana/spl-token";
import { expect } from "chai";
import nacl from "tweetnacl";
import { CarePoolClient, ata, signQuote, receiptCommitment, serviceMask, toUnits, SignedQuote } from "../sdk";

const provider = anchor.AnchorProvider.env();
const conn = provider.connection;
const admin = (provider.wallet as any).payer as Keypair;
const c = new CarePoolClient(conn);

const agent = Keypair.generate();
const sponsorAuth = Keypair.generate();
const enroller = Keypair.generate();
const her = Keypair.generate();
const clinicKeyA = Keypair.generate();
const clinicKeyB = Keypair.generate();
const payoutA = Keypair.generate().publicKey;
const payoutB = Keypair.generate().publicKey;
const sponsor = c.sponsorOf(sponsorAuth.publicKey);
const enrollment = c.enrollmentOf(sponsor, her.publicKey);
const clinicA = c.clinicOf(sponsor, clinicKeyA.publicKey);
const clinicB = c.clinicOf(sponsor, clinicKeyB.publicKey);

async function send(ixs: TransactionInstruction[] | Promise<TransactionInstruction[]> | Promise<TransactionInstruction>, signers: Keypair[]) {
  const list = await ixs;
  const tx = new Transaction().add(...(Array.isArray(list) ? list : [list]));
  return sendAndConfirmTransaction(conn, tx, signers, { commitment: "confirmed" });
}
async function expectFail(p: Promise<unknown>, code: string) {
  try {
    await p;
  } catch (e: any) {
    const text = String(e?.message ?? e) + (e?.logs ?? e?.transactionLogs ?? []).join("\n");
    expect(text, text.slice(0, 2000)).to.include(code);
    return;
  }
  throw new Error(`expected failure ${code}`);
}
const now = () => Math.floor(Date.now() / 1000);
function quote(signer: Keypair, clinic: PublicKey, usd: number, service = 0, enr = enrollment): SignedQuote {
  return signQuote(signer.secretKey, { clinic: clinic.toBase58(), enrollment: enr.toBase58(), amount: toUnits(usd).toString(), service, expiresAt: now() + 600 });
}
async function pay(q: SignedQuote, o: { approve?: boolean; trust?: boolean; agentKp?: Keypair; clinicAddr?: PublicKey } = {}) {
  const clinicView = (await c.fetchClinic(o.clinicAddr ?? new PublicKey(q.clinic)))!;
  const a = o.agentKp ?? agent;
  const { commitment } = receiptCommitment(nacl.randomBytes(32), q);
  const ixs = await c.payClinic({ agent: a.publicKey, sponsor, enrollment, clinic: clinicView, quote: q, commitment, beneficiary: o.approve ? her.publicKey : null, useTrust: o.trust });
  return send(ixs, o.approve ? [a, her] : [a]);
}
const bal = async (owner: PublicKey) => Number((await getAccount(conn, ata(owner, c.mint))).amount) / 1e6;

describe("care_pool", () => {
  before(async () => {
    for (const k of [agent, sponsorAuth, enroller, her]) {
      const sig = await conn.requestAirdrop(k.publicKey, 5 * LAMPORTS_PER_SOL);
      await conn.confirmTransaction(sig, "confirmed");
    }
  });

  it("initialises config + test mint, creates and funds a sponsor pool", async () => {
    await send(c.initialize(admin.publicKey, agent.publicKey), [admin]);
    await send(
      c.createSponsor(sponsorAuth.publicKey, { name: "Demo University Health Fund", enroller: enroller.publicKey, allowedServices: serviceMask("consultation", "lab_test"), maxPerPayment: toUnits(100), maxPerPeriod: toUnits(300), periodSecs: 30 * 86400 }),
      [sponsorAuth],
    );
    await send(c.mintTestUsdc(sponsorAuth.publicKey, sponsorAuth.publicKey, toUnits(1000)), [sponsorAuth]);
    await send(c.fund(sponsorAuth.publicKey, sponsor, toUnits(1000)), [sponsorAuth]);
    const s = (await c.fetchSponsor(sponsor))!;
    expect(s.vaultBalance).to.eq(toUnits(1000).toString());
    expect(s.totalFunded).to.eq(toUnits(1000).toString());
  });

  it("registers clinics (sponsor-signed registry)", async () => {
    const until = now() + 365 * 86400;
    await send(c.registerClinic(sponsorAuth.publicKey, { signingKey: clinicKeyA.publicKey, payout: payoutA, name: "Clinic A", services: serviceMask("consultation", "lab_test"), verifiedUntil: until, verificationRef: new Uint8Array(32) }), [sponsorAuth]);
    await send(c.registerClinic(sponsorAuth.publicKey, { signingKey: clinicKeyB.publicKey, payout: payoutB, name: "Clinic B", services: serviceMask("consultation"), verifiedUntil: until, verificationRef: new Uint8Array(32) }), [sponsorAuth]);
    expect((await c.listClinics(sponsor)).length).to.eq(2);
  });

  it("only the intermediary can enrol; payments fail before she accepts", async () => {
    await expectFail(send(c.enroll(her.publicKey, sponsor, her.publicKey, now() + 86400 * 180), [her]), "Unauthorized");
    await send(c.enroll(enroller.publicKey, sponsor, her.publicKey, now() + 86400 * 180), [enroller]);
    await expectFail(pay(quote(clinicKeyA, clinicA, 10), { approve: true }), "NotAccepted");
  });

  it("she cannot set caps above the sponsor policy; then accepts her own caps", async () => {
    await expectFail(send(c.acceptEnrollment(her.publicKey, sponsor, { perPaymentCap: toUnits(150), periodCap: toUnits(300), autoApproveMax: 0n }), [her]), "CapsAboveSponsorPolicy");
    await send(c.acceptEnrollment(her.publicKey, sponsor, { perPaymentCap: toUnits(50), periodCap: toUnits(120), autoApproveMax: toUnits(20) }), [her]);
    const e = (await c.fetchEnrollment(enrollment))!;
    expect(e.accepted && e.agentEnabled).to.eq(true);
  });

  it("happy path: clinic-signed quote + her one-tap approval -> clinic paid, counters move", async () => {
    await pay(quote(clinicKeyA, clinicA, 30), { approve: true });
    expect(await bal(payoutA)).to.eq(30);
    const s = (await c.fetchSponsor(sponsor))!;
    expect(s.payments).to.eq(1);
    expect(s.byService[0].count).to.eq(1);
    const e = (await c.fetchEnrollment(enrollment))!;
    expect(e.periodSpent).to.eq(toUnits(30).toString());
    const r = await c.listReceipts({ clinic: clinicA });
    expect(r.length).to.eq(1);
    expect(r[0].userApproved).to.eq(true);
  });

  it("auto-pay needs a trusted clinic AND amount <= her auto-approve threshold", async () => {
    await expectFail(pay(quote(clinicKeyA, clinicA, 15)), "ApprovalRequired");
    await send(c.setClinicTrust(agent.publicKey, her.publicKey, sponsor, clinicA, true), [agent, her]);
    await expectFail(pay(quote(clinicKeyA, clinicA, 25), { trust: true }), "ApprovalRequired");
    await pay(quote(clinicKeyA, clinicA, 15), { trust: true });
    expect(await bal(payoutA)).to.eq(45);
  });

  it("rejects a replayed quote", async () => {
    const q = quote(clinicKeyA, clinicA, 5);
    await pay(q, { approve: true });
    await expectFail(pay(q, { approve: true }), "already in use");
  });

  it("rejects amounts above the per-payment cap and the period cap", async () => {
    await expectFail(pay(quote(clinicKeyA, clinicA, 60), { approve: true }), "PerPaymentCapExceeded");
    await pay(quote(clinicKeyA, clinicA, 50), { approve: true }); // spent 100 of 120
    await expectFail(pay(quote(clinicKeyA, clinicA, 25), { approve: true }), "PeriodCapExceeded");
  });

  it("rejects quotes not signed by the clinic's registered key, and services the clinic doesn't offer", async () => {
    const forged = quote(clinicKeyB, clinicA, 5); // B's key signing for clinic A
    await expectFail(pay(forged, { approve: true, clinicAddr: clinicA }), "QuoteSignerMismatch");
    await expectFail(pay(quote(clinicKeyB, clinicB, 5, 1), { approve: true }), "ServiceNotCovered");
  });

  it("rejects non-agent signers", async () => {
    await expectFail(pay(quote(clinicKeyB, clinicB, 5), { approve: true, agentKp: her }), "NotAgent");
  });

  it("sponsor revokes a clinic -> next payment fails; restore works", async () => {
    await send(c.setClinicActive(sponsorAuth.publicKey, clinicB, false), [sponsorAuth]);
    await expectFail(pay(quote(clinicKeyB, clinicB, 5), { approve: true }), "ClinicInactive");
    await send(c.setClinicActive(sponsorAuth.publicKey, clinicB, true), [sponsorAuth]);
    await pay(quote(clinicKeyB, clinicB, 5), { approve: true });
  });

  it("she switches the agent off -> payments fail; sponsor pause also blocks", async () => {
    await send(c.setAgentEnabled(her.publicKey, sponsor, false), [her]);
    await expectFail(pay(quote(clinicKeyB, clinicB, 5), { approve: true }), "AgentDisabled");
    await send(c.setAgentEnabled(her.publicKey, sponsor, true), [her]);
    await send(c.setPaused(sponsorAuth.publicKey, true), [sponsorAuth]);
    await expectFail(pay(quote(clinicKeyB, clinicB, 5), { approve: true }), "SponsorPaused");
    await send(c.setPaused(sponsorAuth.publicKey, false), [sponsorAuth]);
  });

  it("sponsor/enroller revokes the enrolment -> terminal", async () => {
    await send(c.revokeEnrollment(enroller.publicKey, sponsor, enrollment), [enroller]);
    await expectFail(pay(quote(clinicKeyB, clinicB, 5), { approve: true }), "EnrollmentRevoked");
    const s = (await c.fetchSponsor(sponsor))!;
    expect(s.activeEnrollments).to.eq(0);
    expect(s.totalPaid).to.eq(toUnits(30 + 15 + 5 + 50 + 5).toString());
  });

  it("sponsor withdraws unspent funds", async () => {
    await send(c.withdraw(sponsorAuth.publicKey, toUnits(100)), [sponsorAuth]);
    expect(await bal(sponsorAuth.publicKey)).to.eq(100);
  });
});
