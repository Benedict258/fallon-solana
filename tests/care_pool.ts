import * as anchor from "@anchor-lang/core";
import { Keypair, LAMPORTS_PER_SOL, PublicKey, Transaction, sendAndConfirmTransaction, TransactionInstruction } from "@solana/web3.js";
import { getAccount } from "@solana/spl-token";
import { expect } from "chai";
import {
  CarePoolClient, ata, signQuote, signApproval, receiptCommitment, randomSalt, serviceMask, toUnits, SignedQuote, SponsorView,
  quoteEd25519Ix, rootOf, proofOf, verifyProof, receiptLeaf, shareScopeHash, ShareScope, CONSENT_AGENT, CONSENT_SHARE,
  FUNDING_VAULT, FUNDING_DELEGATION, initSubscriptionAuthorityIx, createRecurringDelegationIx, readSubscriptionAuthorityInitId,
  subscriptionAuthorityPda, revokeDelegationIx, decisionDigest, quoteHash,
} from "../sdk";

const provider = anchor.AnchorProvider.env();
const conn = provider.connection;
const admin = (provider.wallet as any).payer as Keypair;
const c = new CarePoolClient(conn);
const now = () => Math.floor(Date.now() / 1000);

const agent = Keypair.generate();
const treasury = Keypair.generate().publicKey;
const sponsorAuth = Keypair.generate();
const intermediary = Keypair.generate();
const her = Keypair.generate(); // her Care Key: never holds SOL
const other = Keypair.generate();
const clinicKeyA = Keypair.generate();
const clinicKeyB = Keypair.generate();
const payoutA = Keypair.generate().publicKey;
const payoutB = Keypair.generate().publicKey;
const sponsor = c.sponsorOf(sponsorAuth.publicKey);
const enrollment = c.enrollmentOf(sponsor, her.publicKey);
const clinicA = c.clinicOf(sponsor, clinicKeyA.publicKey);
const clinicB = c.clinicOf(sponsor, clinicKeyB.publicKey);
const leaves: Buffer[] = [];

async function send(ixs: TransactionInstruction[] | TransactionInstruction | Promise<TransactionInstruction[] | TransactionInstruction>, signers: Keypair[]) {
  const list = await ixs;
  const tx = new Transaction().add(...(Array.isArray(list) ? list : [list]));
  return sendAndConfirmTransaction(conn, tx, signers, { commitment: "confirmed" });
}
async function expectFail(p: Promise<unknown>, code: string) {
  try { await p; } catch (e: any) {
    const text = String(e?.message ?? e) + (e?.logs ?? e?.transactionLogs ?? []).join("\n");
    expect(text, text.slice(0, 3000)).to.include(code);
    return;
  }
  throw new Error(`expected failure ${code}`);
}
async function quote(o: { key: Keypair; clinic: PublicKey; usd: number; service?: number; enr?: PublicKey; sponsorAddr?: PublicKey; nonce?: string }): Promise<SignedQuote> {
  const enr = o.enr ?? enrollment;
  const e = await c.fetchEnrollment(enr);
  const cl = (await c.fetchClinic(o.clinic))!;
  return signQuote(o.key.secretKey, {
    programId: c.programId.toBase58(), sponsor: (o.sponsorAddr ?? sponsor).toBase58(), enrollment: enr.toBase58(),
    nonce: o.nonce ?? e?.nextNonce ?? "0", clinic: o.clinic.toBase58(), payeeAta: cl.payeeAta, mint: c.mint.toBase58(),
    amount: toUnits(o.usd).toString(), service: o.service ?? 0, slotStart: now() + 86400, expiresAt: now() + 600,
  });
}
async function pay(q: SignedQuote, o: { approve?: boolean; approver?: Keypair; scope?: ShareScope | null; agentKp?: Keypair; sponsorAuthority?: Keypair; swapQuoteIx?: SignedQuote; careKey?: Keypair } = {}) {
  const sa = o.sponsorAuthority ?? sponsorAuth;
  const sv = (await c.fetchSponsor(new PublicKey(q.sponsor)))!;
  const a = o.agentKp ?? agent;
  const approval = o.approve ? signApproval((o.approver ?? o.careKey ?? her).secretKey, q, o.scope ?? null, now() + 900) : null;
  const commitment = receiptCommitment(randomSalt(), (o.careKey ?? her).publicKey.toBase58(), q.nonce);
  const ixs = await c.payClinic({ agent: a.publicKey, sponsor: sv, quote: q, approval, receiptCommitment: commitment, feeTreasury: treasury, sponsorAuthority: sa.publicKey, decisionDigest: decisionDigest("v1", [quoteHash(q)], quoteHash(q)) });
  if (o.swapQuoteIx) ixs[0] = quoteEd25519Ix(o.swapQuoteIx);
  const sig = await send(ixs, [a]);
  if (new PublicKey(q.sponsor).equals(sponsor)) leaves.push(receiptLeaf({ commitment, clinic: q.clinic, amount: q.amount, service: q.service, slotStart: q.slotStart, shareScopeHash: approval?.shareScopeHash ?? "00".repeat(32) }));
  return sig;
}
const bal = async (owner: PublicKey) => Number((await getAccount(conn, ata(owner, c.mint))).amount) / 1e6;
const policy = { allowedServices: serviceMask("consultation", "diagnostics"), maxPerVisit: toUnits(100), maxPerPeriod: toUnits(300), maxVisitsPerPeriod: 6, periodSecs: 30 * 86400, feeBps: 200, withdrawNoticeSecs: 2 };

describe("care_pool", () => {
  before(async () => {
    for (const k of [agent, sponsorAuth, intermediary, other]) await conn.confirmTransaction(await conn.requestAirdrop(k.publicKey, 5 * LAMPORTS_PER_SOL), "confirmed");
  });

  it("initialises; fee above 5% is rejected; creates and funds a vault-mode sponsor", async () => {
    await send(c.initialize(admin.publicKey, agent.publicKey, treasury), [admin]);
    await send(c.mintTestUsdc(agent.publicKey, treasury, 1n), [agent]); // create treasury ATA
    await expectFail(send(c.createSponsor(sponsorAuth.publicKey, { name: "Demo University Health Fund", intermediary: intermediary.publicKey, fundingMode: FUNDING_VAULT, policy: { ...policy, feeBps: 501 } }), [sponsorAuth]), "FeeTooHigh");
    await send(c.createSponsor(sponsorAuth.publicKey, { name: "Demo University Health Fund", intermediary: intermediary.publicKey, fundingMode: FUNDING_VAULT, policy }), [sponsorAuth]);
    await send(c.mintTestUsdc(sponsorAuth.publicKey, sponsorAuth.publicKey, toUnits(1000)), [sponsorAuth]);
    await send(c.fund(sponsorAuth.publicKey, sponsor, toUnits(1000)), [sponsorAuth]);
    const s = (await c.fetchSponsor(sponsor))!;
    expect(s.budget.available).to.eq(toUnits(1000).toString());
    expect(s.receiptsRoot).to.eq(rootOf([]));
  });

  it("registers clinics and creates their payee token accounts", async () => {
    const until = now() + 365 * 86400;
    await send(c.registerClinic(sponsorAuth.publicKey, { quoteKey: clinicKeyA.publicKey, payout: payoutA, name: "Clinic A", services: serviceMask("consultation", "diagnostics"), verifiedUntil: until, verificationRef: new Uint8Array(32) }), [sponsorAuth]);
    await send(c.registerClinic(sponsorAuth.publicKey, { quoteKey: clinicKeyB.publicKey, payout: payoutB, name: "Clinic B", services: serviceMask("consultation"), verifiedUntil: until, verificationRef: new Uint8Array(32) }), [sponsorAuth]);
    expect((await c.listClinics(sponsor)).length).to.eq(2);
    expect(await bal(payoutA)).to.eq(0);
  });

  it("only the intermediary can enrol a Care Key (relayer pays); payment fails before her policy", async () => {
    await expectFail(send(c.enroll(agent.publicKey, other.publicKey, sponsor, her.publicKey, now() + 86400 * 180), [agent, other]), "Unauthorized");
    await send(c.enroll(agent.publicKey, intermediary.publicKey, sponsor, her.publicKey, now() + 86400 * 180), [agent, intermediary]);
    await expectFail(pay(await quote({ key: clinicKeyA, clinic: clinicA, usd: 10 }), { approve: true }), "NotActive");
  });

  it("her Care Key signs her policy: above sponsor policy rejected, stale nonce rejected", async () => {
    const p = { policyNonce: 1, perVisitCap: toUnits(50), periodCap: toUnits(150), autoPayThreshold: toUnits(10), maxVisitsPerPeriod: 5, consentBits: CONSENT_AGENT | CONSENT_SHARE };
    await expectFail(send(c.setPolicy(her.publicKey, sponsor, { ...p, perVisitCap: toUnits(150) }), [agent, her]), "CapsAboveSponsorPolicy");
    await send(c.setPolicy(her.publicKey, sponsor, p), [agent, her]);
    await expectFail(send(c.setPolicy(her.publicKey, sponsor, p), [agent, her]), "StalePolicy");
    const e = (await c.fetchEnrollment(enrollment))!;
    expect(e.status).to.eq("active");
  });

  it("first payment always needs her approval; one signature pays the clinic AND binds the share scope", async () => {
    await expectFail(pay(await quote({ key: clinicKeyA, clinic: clinicA, usd: 5 })), "ApprovalRequired");
    const scope: ShareScope = { fields: ["cycle_lengths", "flag_rule"], clinic: clinicA.toBase58(), expiresAt: now() + 7 * 86400 };
    await pay(await quote({ key: clinicKeyA, clinic: clinicA, usd: 30 }), { approve: true, scope });
    expect(await bal(payoutA)).to.eq(29.4); // 2% platform fee
    expect(await bal(treasury)).to.be.closeTo(0.6, 0.000002);
    const s = (await c.fetchSponsor(sponsor))!;
    expect(s.payments).to.eq(1);
    expect(s.totalFees).to.eq(toUnits(0.6).toString());
    const ev = await c.listPaymentReceipts({ sponsor: sponsor.toBase58() });
    expect(ev.length).to.eq(1);
    expect(ev[0].shareScopeHash).to.eq(shareScopeHash(scope));
    expect(ev[0].userApproved).to.eq(true);
  });

  it("auto-pay boundary: equal to her threshold passes without her; +1 unit needs approval", async () => {
    await pay(await quote({ key: clinicKeyA, clinic: clinicA, usd: 10 }));
    const q = await quote({ key: clinicKeyA, clinic: clinicA, usd: 10.000001 });
    await expectFail(pay(q), "ApprovalRequired");
  });

  it("rejects bad approvals, forged quotes, quotes for another enrollment, and replayed nonces", async () => {
    await expectFail(pay(await quote({ key: clinicKeyA, clinic: clinicA, usd: 20 }), { approve: true, approver: other }), "BadApprovalSig");
    await expectFail(pay(await quote({ key: clinicKeyB, clinic: clinicA, usd: 5 }), { approve: true }), "BadQuoteSig");
    const otherEnr = c.enrollmentOf(sponsor, other.publicKey);
    const genuine = await quote({ key: clinicKeyA, clinic: clinicA, usd: 5 });
    const forOther = { ...genuine, enrollment: otherEnr.toBase58() };
    await expectFail(pay(genuine, { approve: true, swapQuoteIx: signQuote(clinicKeyA.secretKey, { ...forOther }) }), "BadQuoteSig");
    await expectFail(pay(await quote({ key: clinicKeyA, clinic: clinicA, usd: 5, nonce: "0" }), { approve: true }), "BadNonce");
  });

  it("enforces per-visit cap, period cap and visit limit", async () => {
    await expectFail(pay(await quote({ key: clinicKeyA, clinic: clinicA, usd: 60 }), { approve: true }), "OverVisitCap");
    await pay(await quote({ key: clinicKeyA, clinic: clinicA, usd: 50 }), { approve: true }); // 90, 3 visits
    await pay(await quote({ key: clinicKeyA, clinic: clinicA, usd: 50 }), { approve: true }); // 140, 4 visits
    await expectFail(pay(await quote({ key: clinicKeyA, clinic: clinicA, usd: 20 }), { approve: true }), "OverPeriodCap");
    await pay(await quote({ key: clinicKeyA, clinic: clinicA, usd: 10 }), { approve: true }); // 150, 5 visits
    await send(c.setPolicy(her.publicKey, sponsor, { policyNonce: 2, perVisitCap: toUnits(50), periodCap: toUnits(250), autoPayThreshold: toUnits(10), maxVisitsPerPeriod: 5, consentBits: CONSENT_AGENT }), [agent, her]);
    await expectFail(pay(await quote({ key: clinicKeyA, clinic: clinicA, usd: 5 }), { approve: true }), "VisitLimit");
    await send(c.setPolicy(her.publicKey, sponsor, { policyNonce: 3, perVisitCap: toUnits(50), periodCap: toUnits(250), autoPayThreshold: toUnits(10), maxVisitsPerPeriod: 6, consentBits: CONSENT_AGENT }), [agent, her]);
  });

  it("receipts form a Merkle tree; one receipt can be proven without revealing the others", async () => {
    const s = (await c.fetchSponsor(sponsor))!;
    expect(s.leafCount).to.eq(leaves.length);
    expect(s.receiptsRoot).to.eq(rootOf(leaves));
    const proof = proofOf(leaves, 2);
    expect(verifyProof(leaves[2].toString("hex"), 2, proof, s.receiptsRoot)).to.eq(true);
    expect(verifyProof(leaves[1].toString("hex"), 2, proof, s.receiptsRoot)).to.eq(false);
  });

  it("rejects services not covered, non-agent signers", async () => {
    await expectFail(pay(await quote({ key: clinicKeyB, clinic: clinicB, usd: 5, service: 1 }), { approve: true }), "ServiceNotCovered");
    await expectFail(pay(await quote({ key: clinicKeyB, clinic: clinicB, usd: 5 }), { approve: true, agentKp: other }), "NotAgent");
  });

  it("sponsor revokes a clinic -> next payment fails; pause blocks everything", async () => {
    await send(c.setClinicActive(sponsorAuth.publicKey, clinicB, false), [sponsorAuth]);
    await expectFail(pay(await quote({ key: clinicKeyB, clinic: clinicB, usd: 5 }), { approve: true }), "ClinicInactive");
    await send(c.setClinicActive(sponsorAuth.publicKey, clinicB, true), [sponsorAuth]);
    await send(c.setPaused(sponsorAuth.publicKey, true), [sponsorAuth]);
    await expectFail(pay(await quote({ key: clinicKeyB, clinic: clinicB, usd: 5 }), { approve: true }), "Paused");
    await send(c.setPaused(sponsorAuth.publicKey, false), [sponsorAuth]);
  });

  it("she withdraws agent consent, then revokes her enrolment (terminal)", async () => {
    await send(c.setPolicy(her.publicKey, sponsor, { policyNonce: 4, perVisitCap: toUnits(50), periodCap: toUnits(250), autoPayThreshold: 0n, maxVisitsPerPeriod: 6, consentBits: 0 }), [agent, her]);
    await expectFail(pay(await quote({ key: clinicKeyB, clinic: clinicB, usd: 5 }), { approve: true }), "AgentNotConsented");
    await send(c.revokeEnrollment(her.publicKey, sponsor, enrollment), [agent, her]);
    await expectFail(pay(await quote({ key: clinicKeyB, clinic: clinicB, usd: 5 }), { approve: true }), "Revoked");
    expect((await c.fetchSponsor(sponsor))!.activeEnrollments).to.eq(0);
  });

  it("sponsor withdrawal: needs notice, and can never touch funds reserved for active women's caps", async () => {
    const reservedBefore = BigInt((await c.fetchSponsor(sponsor))!.reserved);
    expect(reservedBefore).to.eq(0n); // her enrolment was revoked above
    // re-enrol another woman so some funds are reserved
    const her3 = Keypair.generate();
    await send(c.enroll(agent.publicKey, intermediary.publicKey, sponsor, her3.publicKey, now() + 86400), [agent, intermediary]);
    await send(c.setPolicy(her3.publicKey, sponsor, { policyNonce: 1, perVisitCap: toUnits(50), periodCap: toUnits(200), autoPayThreshold: 0n, maxVisitsPerPeriod: 2, consentBits: CONSENT_AGENT }), [agent, her3]);
    const s = (await c.fetchSponsor(sponsor))!;
    expect(s.reserved).to.eq(toUnits(200).toString());
    await expectFail(send(c.withdraw(sponsorAuth.publicKey), [sponsorAuth]), "WithdrawNotReady");
    const unreserved = BigInt(s.budget.available) - BigInt(s.reserved);
    await send(c.requestWithdraw(sponsorAuth.publicKey, unreserved + 1n), [sponsorAuth]);
    await expectFail(send(c.withdraw(sponsorAuth.publicKey), [sponsorAuth]), "WithdrawNotReady");
    await new Promise((r) => setTimeout(r, 3000));
    await expectFail(send(c.withdraw(sponsorAuth.publicKey), [sponsorAuth]), "ExceedsUnreserved");
    await send(c.requestWithdraw(sponsorAuth.publicKey, unreserved), [sponsorAuth]);
    await new Promise((r) => setTimeout(r, 3000));
    const before = await bal(sponsorAuth.publicKey);
    await send(c.withdraw(sponsorAuth.publicKey), [sponsorAuth]);
    expect(await bal(sponsorAuth.publicKey)).to.be.closeTo(before + Number(unreserved) / 1e6, 0.000001);
    expect((await c.fetchSponsor(sponsor))!.budget.available).to.eq(toUnits(200).toString());
  });

  describe("delegation mode (non-custodial sponsor budget via Solana Subscriptions)", () => {
    const sAuth2 = Keypair.generate();
    const her2 = Keypair.generate();
    const sponsor2 = c.sponsorOf(sAuth2.publicKey);
    const enr2 = c.enrollmentOf(sponsor2, her2.publicKey);
    const clinicKeyC = Keypair.generate();
    const payoutC = Keypair.generate().publicKey;
    const clinicC = c.clinicOf(sponsor2, clinicKeyC.publicKey);

    it("sponsor keeps funds in its own wallet and grants a recurring delegation to the pool PDA", async () => {
      await conn.confirmTransaction(await conn.requestAirdrop(sAuth2.publicKey, 5 * LAMPORTS_PER_SOL), "confirmed");
      await send(c.createSponsor(sAuth2.publicKey, { name: "Demo NGO", intermediary: intermediary.publicKey, fundingMode: FUNDING_DELEGATION, policy: { ...policy, feeBps: 100 } }), [sAuth2]);
      await send(c.mintTestUsdc(sAuth2.publicKey, sAuth2.publicKey, toUnits(500)), [sAuth2]);
      await send(initSubscriptionAuthorityIx(sAuth2.publicKey, c.mint, sAuth2.publicKey), [sAuth2]);
      const initId = (await readSubscriptionAuthorityInitId(conn, subscriptionAuthorityPda(sAuth2.publicKey, c.mint)))!;
      await send(createRecurringDelegationIx({ delegator: sAuth2.publicKey, mint: c.mint, delegatee: c.poolOf(sponsor2), payer: sAuth2.publicKey, nonce: 0n, amountPerPeriod: toUnits(100), periodLengthS: BigInt(30 * 86400), expiryTs: BigInt(now() + 365 * 86400), saInitId: initId }), [sAuth2]);
      await send(c.registerClinic(sAuth2.publicKey, { quoteKey: clinicKeyC.publicKey, payout: payoutC, name: "Clinic C", services: serviceMask("consultation"), verifiedUntil: now() + 86400 * 365, verificationRef: new Uint8Array(32) }), [sAuth2]);
      await send(c.enroll(agent.publicKey, intermediary.publicKey, sponsor2, her2.publicKey, now() + 86400 * 180), [agent, intermediary]);
      await send(c.setPolicy(her2.publicKey, sponsor2, { policyNonce: 1, perVisitCap: toUnits(80), periodCap: toUnits(200), autoPayThreshold: toUnits(10), maxVisitsPerPeriod: 5, consentBits: CONSENT_AGENT }), [agent, her2]);
      const s = (await c.fetchSponsor(sponsor2))!;
      expect(s.budget.mode).to.eq("delegation");
      expect(s.budget.available).to.eq(toUnits(100).toString());
    });

    it("pay_clinic pulls from the sponsor's own account through the delegation", async () => {
      const q = await quote({ key: clinicKeyC, clinic: clinicC, usd: 40, enr: enr2, sponsorAddr: sponsor2 });
      await pay(q, { approve: true, careKey: her2, sponsorAuthority: sAuth2 });
      expect(await bal(sAuth2.publicKey)).to.eq(460);
      expect(await bal(payoutC)).to.eq(39.6);
      const s = (await c.fetchSponsor(sponsor2))!;
      expect(s.budget.available).to.eq(toUnits(60).toString());
    });

    it("the Subscriptions program enforces the sponsor's per-period budget", async () => {
      const q = await quote({ key: clinicKeyC, clinic: clinicC, usd: 70, enr: enr2, sponsorAddr: sponsor2 });
      await expectFail(pay(q, { approve: true, careKey: her2, sponsorAuthority: sAuth2 }), "De1egAFMkMWZSN5rYXRj9CAdheBamobVNubTsi9avR44 failed");
    });

    it("sponsor revokes the delegation -> next payment fails", async () => {
      await send(revokeDelegationIx(sAuth2.publicKey, c.delegationOf(sAuth2.publicKey)), [sAuth2]);
      const q = await quote({ key: clinicKeyC, clinic: clinicC, usd: 5, enr: enr2, sponsorAddr: sponsor2 });
      await expectFail(pay(q, { approve: true, careKey: her2, sponsorAuthority: sAuth2 }), "failed");
      expect((await c.fetchSponsor(sponsor2))!.budget.delegationActive).to.eq(false);
    });
  });
});
