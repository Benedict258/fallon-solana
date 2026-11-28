import * as anchor from "@anchor-lang/core";
import { Keypair, LAMPORTS_PER_SOL, PublicKey, Transaction, sendAndConfirmTransaction, TransactionInstruction } from "@solana/web3.js";
import { getAccount } from "@solana/spl-token";
import { expect } from "chai";
import {
  CarePoolClient, ata, signQuote, signApproval, receiptCommitment, randomSalt, serviceMask, toUnits, SignedQuote, SponsorView,
  quoteEd25519Ix, rootOf, proofOf, verifyProof, receiptLeaf, shareScopeHash, ShareScope, CONSENT_AGENT, CONSENT_SHARE,
  FUNDING_VAULT, FUNDING_DELEGATION, initSubscriptionAuthorityIx, createRecurringDelegationIx, readSubscriptionAuthorityInitId,
  subscriptionAuthorityPda, revokeDelegationIx, decisionDigest, quoteHash, quarterId,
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
async function quote(o: { key: Keypair; clinic: PublicKey; usd: number; service?: number; enr?: PublicKey; sponsorAddr?: PublicKey; nonce?: string; ttl?: number }): Promise<SignedQuote> {
  const enr = o.enr ?? enrollment;
  const e = await c.fetchEnrollment(enr);
  const cl = (await c.fetchClinic(o.clinic))!;
  return signQuote(o.key.secretKey, {
    programId: c.programId.toBase58(), sponsor: (o.sponsorAddr ?? sponsor).toBase58(), enrollment: enr.toBase58(),
    nonce: o.nonce ?? e?.nextNonce ?? "0", clinic: o.clinic.toBase58(), payeeAta: cl.payeeAta, mint: c.mint.toBase58(),
    amount: toUnits(o.usd).toString(), service: o.service ?? 0, slotStart: now() + 86400, expiresAt: now() + (o.ttl ?? 600),
  });
}
async function pay(q: SignedQuote, o: { approve?: boolean; approver?: Keypair; scope?: ShareScope | null; agentKp?: Keypair; sponsorAuthority?: Keypair; swapQuoteIx?: SignedQuote; careKey?: Keypair; reserved?: boolean; quarterId?: number } = {}) {
  const sa = o.sponsorAuthority ?? sponsorAuth;
  const sv = (await c.fetchSponsor(new PublicKey(q.sponsor)))!;
  const a = o.agentKp ?? agent;
  const approval = o.approve ? signApproval((o.approver ?? o.careKey ?? her).secretKey, q, o.scope ?? null, now() + 900) : null;
  const commitment = receiptCommitment(randomSalt(), (o.careKey ?? her).publicKey.toBase58(), q.nonce);
  const ixs = await c.payClinic({ agent: a.publicKey, sponsor: sv, quote: q, approval, receiptCommitment: commitment, feeTreasury: treasury, sponsorAuthority: sa.publicKey, reserved: o.reserved, quarterId: o.quarterId, decisionDigest: decisionDigest("v1", [quoteHash(q)], quoteHash(q)) });
  if (o.swapQuoteIx) ixs[0] = quoteEd25519Ix(o.swapQuoteIx);
  const sig = await send(ixs, [a]);
  if (new PublicKey(q.sponsor).equals(sponsor)) leaves.push(receiptLeaf({ commitment, clinic: q.clinic, amount: q.amount, service: q.service, slotStart: q.slotStart, shareScopeHash: approval?.shareScopeHash ?? "00".repeat(32) }));
  return sig;
}
const bal = async (owner: PublicKey) => Number((await getAccount(conn, ata(owner, c.mint))).amount) / 1e6;
const openAgentPolicy = { perVisitCap: toUnits(100), dailyCap: toUnits(10_000), autoPayMax: toUnits(100), categories: 0b1111, allowlist: [] as PublicKey[] };
const policy = { allowedServices: serviceMask("consultation", "diagnostics"), maxPerVisit: toUnits(100), maxPerPeriod: toUnits(300), maxVisitsPerPeriod: 6, periodSecs: 30 * 86400, feeBps: 200 };

describe("care_pool", () => {
  before(async () => {
    for (const k of [agent, sponsorAuth, intermediary, other]) await conn.confirmTransaction(await conn.requestAirdrop(k.publicKey, 5 * LAMPORTS_PER_SOL), "confirmed");
  });

  it("initialises; fee above 5% is rejected; creates and funds a vault-mode sponsor", async () => {
    await send(c.initialize(admin.publicKey, agent.publicKey, treasury), [admin]);
    await send(c.mintTestUsdc(agent.publicKey, treasury, 1n), [agent]); // create treasury ATA
    await expectFail(send(c.createSponsor(sponsorAuth.publicKey, { name: "Demo University Health Fund", intermediary: intermediary.publicKey, fundingMode: FUNDING_VAULT, policy: { ...policy, feeBps: 501 } }), [sponsorAuth]), "FeeTooHigh");
    await send(c.createSponsor(sponsorAuth.publicKey, { name: "Demo University Health Fund", intermediary: intermediary.publicKey, fundingMode: FUNDING_VAULT, policy }), [sponsorAuth]);
    await expectFail(send(c.createSponsor(other.publicKey, { name: "x", intermediary: intermediary.publicKey, fundingMode: FUNDING_DELEGATION, policy }), [other]), "InvalidPolicy"); // vault only
    await send(c.setAgentPolicy(sponsorAuth.publicKey, openAgentPolicy), [sponsorAuth]);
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

  describe("per-visit reservations; funds are committed to care (no sponsor withdrawal)", () => {
    const sAuth3 = Keypair.generate();
    const sponsor3 = c.sponsorOf(sAuth3.publicKey);
    const her3 = Keypair.generate();
    const enr3 = c.enrollmentOf(sponsor3, her3.publicKey);
    const clinicKeyD = Keypair.generate();
    const payoutD = Keypair.generate().publicKey;
    const clinicD = c.clinicOf(sponsor3, clinicKeyD.publicKey);
    const sv = async () => (await c.fetchSponsor(sponsor3))!;
    const vaultBal = async () => BigInt((await conn.getTokenAccountBalance(c.vaultOf(sponsor3))).value.amount);
    const reserve = async (q: SignedQuote, signer = agent) => send(await c.reserveQuote(signer.publicKey, q), [signer]);
    const q3 = (usd: number, ttl?: number) => quote({ key: clinicKeyD, clinic: clinicD, usd, enr: enr3, sponsorAddr: sponsor3, ttl });
    const pay3 = (q: SignedQuote, o: { approve?: boolean; reserved?: boolean } = {}) => pay(q, { ...o, careKey: her3, sponsorAuthority: sAuth3 });

    before(async () => {
      await conn.confirmTransaction(await conn.requestAirdrop(sAuth3.publicKey, 5 * LAMPORTS_PER_SOL), "confirmed");
      await send(c.createSponsor(sAuth3.publicKey, { name: "Demo Clinic Fund", intermediary: intermediary.publicKey, fundingMode: FUNDING_VAULT, policy }), [sAuth3]);
      await send(c.setAgentPolicy(sAuth3.publicKey, openAgentPolicy), [sAuth3]);
      await send(c.registerClinic(sAuth3.publicKey, { quoteKey: clinicKeyD.publicKey, payout: payoutD, name: "Clinic D", services: serviceMask("consultation"), verifiedUntil: now() + 86400 * 365, verificationRef: new Uint8Array(32) }), [sAuth3]);
      await send(c.mintTestUsdc(agent.publicKey, sAuth3.publicKey, toUnits(60)), [agent]);
      await send(c.fund(sAuth3.publicKey, sponsor3, toUnits(60)), [sAuth3]);
      await send(c.enroll(agent.publicKey, intermediary.publicKey, sponsor3, her3.publicKey, now() + 86400), [agent, intermediary]);
      await send(c.setPolicy(her3.publicKey, sponsor3, { policyNonce: 1, perVisitCap: toUnits(50), periodCap: toUnits(200), autoPayThreshold: toUnits(10), maxVisitsPerPeriod: 6, consentBits: CONSENT_AGENT }), [agent, her3]);
    });

    it("the program has no withdrawal instruction at all", () => {
      const names = (c.program.idl as any).instructions.map((i: any) => String(i.name).toLowerCase());
      expect(names.filter((n: string) => n.includes("withdraw"))).to.deep.eq([]);
    });

    it("approval card reserves the amount; payment consumes the hold", async () => {
      const q = await q3(40);
      await reserve(q);
      let s = await sv();
      expect(s.reserved).to.eq(toUnits(40).toString());
      expect(s.available).to.eq(toUnits(20).toString());
      expect((await c.fetchReservation(enr3, q.nonce))!.amount).to.eq(toUnits(40).toString());
      await pay3(q, { approve: true, reserved: true });
      s = await sv();
      expect(s.reserved).to.eq("0");
      expect(s.available).to.eq(toUnits(20).toString());
      expect(await c.fetchReservation(enr3, q.nonce)).to.eq(null);
      expect(await bal(payoutD)).to.be.closeTo(39.2, 0.000001);
    });

    it("a reservation only pays the exact quote it was made for; a declined hold returns to the pool", async () => {
      const q = await q3(5);
      await reserve(q);
      await expectFail(pay3(await q3(6), { approve: true, reserved: true }), "ReservationMismatch");
      await send(c.releaseReservation(agent.publicKey, sponsor3, enr3, q.nonce), [agent]); // agent: she declined
      const s = await sv();
      expect(s.reserved).to.eq("0");
      expect(s.available).to.eq(toUnits(20).toString());
    });

    it("pause blocks new reservations and auto-pay, but an already-reserved visit still pays", async () => {
      const q = await q3(8);
      await reserve(q);
      await send(c.setPaused(sAuth3.publicKey, true), [sAuth3]);
      await expectFail(pay3(await q3(8)), "Paused"); // auto-pay path, no reservation
      await pay3(q, { approve: true, reserved: true });
      await expectFail(reserve(await q3(8)), "Paused");
      await send(c.setPaused(sAuth3.publicKey, false), [sAuth3]);
      expect((await sv()).available).to.eq(toUnits(12).toString());
    });

    it("pool short: new holds and auto-pay fail; a held visit is protected; anyone can top up", async () => {
      await expectFail(reserve(await q3(13)), "InsufficientAvailable");
      const held = await q3(9);
      await reserve(held);
      await expectFail(pay3(await q3(5)), "InsufficientAvailable"); // only 3 available for other visits
      await send(c.releaseReservation(her3.publicKey, sponsor3, enr3, held.nonce), [agent, her3]); // she declines with her Care Key
      expect((await sv()).available).to.eq(toUnits(12).toString());
      await send(c.mintTestUsdc(agent.publicKey, other.publicKey, toUnits(100)), [agent]);
      await send(c.fund(other.publicKey, sponsor3, toUnits(100)), [other]); // any funder can top up
      expect((await sv()).available).to.eq(toUnits(112).toString());
    });

    it("an expired reservation can be released by anyone; the money stays in the pool and becomes available again", async () => {
      const q = await q3(30, 3);
      await reserve(q);
      const vault0 = await vaultBal();
      await expectFail(send(c.releaseReservation(other.publicKey, sponsor3, enr3, q.nonce), [other]), "ReservationLive");
      await new Promise((r) => setTimeout(r, 5000));
      await expectFail(pay3(q, { approve: true, reserved: true }), "QuoteExpired");
      const agentLamports = await conn.getBalance(agent.publicKey);
      const sig = await send(c.releaseReservation(other.publicKey, sponsor3, enr3, q.nonce), [other]);
      expect(await conn.getBalance(agent.publicKey)).to.be.greaterThan(agentLamports); // rent back to the agent
      const s = await sv();
      expect(s.reserved).to.eq("0");
      expect(s.available).to.eq(toUnits(112).toString());
      expect(await vaultBal()).to.eq(vault0); // nothing left the vault
      const tx = await conn.getTransaction(sig, { commitment: "confirmed", maxSupportedTransactionVersion: 0 });
      const evs = [...new anchor.EventParser(c.programId, new anchor.BorshCoder(c.program.idl as any)).parseLogs(tx!.meta!.logMessages!)];
      expect(evs.map((e) => e.name)).to.include("reservationReleased");
      expect((evs.find((e) => e.name === "reservationReleased")!.data as any).reason).to.eq(1); // expired
    });
  });

  describe("policy wallet: sponsor's AgentPolicy is enforced on chain", () => {
    const sAuth4 = Keypair.generate();
    const sponsor4 = c.sponsorOf(sAuth4.publicKey);
    const her4 = Keypair.generate();
    const enr4 = c.enrollmentOf(sponsor4, her4.publicKey);
    const keyE = Keypair.generate(), keyF = Keypair.generate();
    const clinicE = c.clinicOf(sponsor4, keyE.publicKey), clinicF = c.clinicOf(sponsor4, keyF.publicKey);
    const q4 = (usd: number, o: { key?: Keypair; clinic?: PublicKey; service?: number } = {}) => quote({ key: o.key ?? keyE, clinic: o.clinic ?? clinicE, usd, enr: enr4, sponsorAddr: sponsor4, service: o.service });
    const pay4 = (q: SignedQuote, approve = false) => pay(q, { approve, careKey: her4, sponsorAuthority: sAuth4 });
    const reserve4 = async (q: SignedQuote) => send(await c.reserveQuote(agent.publicKey, q), [agent]);

    before(async () => {
      await conn.confirmTransaction(await conn.requestAirdrop(sAuth4.publicKey, 5 * LAMPORTS_PER_SOL), "confirmed");
      await send(c.createSponsor(sAuth4.publicKey, { name: "Demo Employer Care", intermediary: intermediary.publicKey, fundingMode: FUNDING_VAULT, policy }), [sAuth4]);
      for (const k of [keyE, keyF]) await send(c.registerClinic(sAuth4.publicKey, { quoteKey: k.publicKey, payout: Keypair.generate().publicKey, name: "Clinic", services: serviceMask("consultation", "diagnostics"), verifiedUntil: now() + 86400 * 365, verificationRef: new Uint8Array(32) }), [sAuth4]);
      await send(c.mintTestUsdc(agent.publicKey, sAuth4.publicKey, toUnits(500)), [agent]);
      await send(c.fund(sAuth4.publicKey, sponsor4, toUnits(500)), [sAuth4]);
      await send(c.enroll(agent.publicKey, intermediary.publicKey, sponsor4, her4.publicKey, now() + 86400), [agent, intermediary]);
      await send(c.setPolicy(her4.publicKey, sponsor4, { policyNonce: 1, perVisitCap: toUnits(50), periodCap: toUnits(200), autoPayThreshold: toUnits(10), maxVisitsPerPeriod: 6, consentBits: CONSENT_AGENT }), [agent, her4]);
    });

    it("no AgentPolicy -> the agent cannot pay at all", async () => {
      await expectFail(pay4(await q4(5), true), "AccountNotInitialized");
    });

    it("sponsor sets the policy; invalid policies are rejected", async () => {
      await expectFail(send(c.setAgentPolicy(sAuth4.publicKey, { perVisitCap: toUnits(30), dailyCap: toUnits(20), autoPayMax: toUnits(5), categories: 1 }), [sAuth4]), "InvalidPolicy");
      await expectFail(send(c.setAgentPolicy(other.publicKey, { perVisitCap: toUnits(30), dailyCap: toUnits(50), autoPayMax: toUnits(5), categories: 1 }), [other]), "");
      await send(c.setAgentPolicy(sAuth4.publicKey, { perVisitCap: toUnits(30), dailyCap: toUnits(50), autoPayMax: toUnits(5), categories: serviceMask("consultation"), allowlist: [clinicE] }), [sAuth4]);
      const p = (await c.fetchAgentPolicy(sponsor4))!;
      expect(p.allowlist).to.deep.eq([clinicE.toBase58()]);
      expect(p.categoryNames).to.deep.eq(["consultation"]);
    });

    it("rejects care categories the sponsor did not allow for the agent", async () => {
      await expectFail(pay4(await q4(10, { service: 1 }), true), "CategoryNotAllowed");
      await expectFail(reserve4(await q4(10, { service: 1 })), "CategoryNotAllowed");
    });

    it("rejects clinics not on the allowlist", async () => {
      await expectFail(pay4(await q4(10, { key: keyF, clinic: clinicF }), true), "ClinicNotAllowlisted");
      await expectFail(reserve4(await q4(10, { key: keyF, clinic: clinicF })), "ClinicNotAllowlisted");
    });

    it("rejects amounts above the agent per-visit cap even when her own cap allows them", async () => {
      await expectFail(pay4(await q4(35), true), "OverAgentVisitCap");
    });

    it("auto-pay only below the sponsor's auto-pay max; above it needs her approval card", async () => {
      await pay4(await q4(20), true); // first payment always asks her
      await expectFail(pay4(await q4(8)), "ApprovalRequired"); // her threshold is 10, sponsor's auto-pay max is 5
      await pay4(await q4(5)); // auto-paid
    });

    it("enforces the daily cap across payments and reservations", async () => {
      await expectFail(pay4(await q4(30), true), "OverDailyCap"); // 25 spent + 30 > 50
      await pay4(await q4(25), true); // exactly 50
      expect((await c.fetchAgentPolicy(sponsor4))!.spentToday).to.eq(toUnits(50).toString());
      await expectFail(reserve4(await q4(1)), "OverDailyCap");
    });

    it("audit agent can pause a clinic (moves no money); only the sponsor re-activates it", async () => {
      await send(c.setAgentPolicy(sAuth4.publicKey, { perVisitCap: toUnits(30), dailyCap: toUnits(500), autoPayMax: toUnits(5), categories: serviceMask("consultation"), allowlist: [clinicE] }), [sAuth4]);
      const vault0 = (await conn.getTokenAccountBalance(c.vaultOf(sponsor4))).value.amount;
      await expectFail(send(c.pauseClinic(other.publicKey, sponsor4, clinicE, 1), [other]), "Unauthorized");
      await send(c.pauseClinic(agent.publicKey, sponsor4, clinicE, 2), [agent]);
      expect((await c.fetchClinic(clinicE))!.active).to.eq(false);
      expect((await conn.getTokenAccountBalance(c.vaultOf(sponsor4))).value.amount).to.eq(vault0);
      await expectFail(pay4(await q4(5), true), "ClinicInactive");
      await expectFail(send(c.setClinicActive(agent.publicKey, clinicE, true), [agent]), "");
      await send(c.setClinicActive(sAuth4.publicKey, clinicE, true), [sAuth4]);
      await pay4(await q4(5), true);
    });
  });

  describe("care limits on the policy wallet: visits per member per quarter + category budgets", () => {
    const sAuth5 = Keypair.generate();
    const sponsor5 = c.sponsorOf(sAuth5.publicKey);
    const herA = Keypair.generate(), herB = Keypair.generate();
    const enrA = c.enrollmentOf(sponsor5, herA.publicKey), enrB = c.enrollmentOf(sponsor5, herB.publicKey);
    const keyG = Keypair.generate();
    const clinicG = c.clinicOf(sponsor5, keyG.publicKey);
    const q5 = async (usd: number, her: Keypair, cat: number) => ({ ...(await quote({ key: keyG, clinic: clinicG, usd, enr: c.enrollmentOf(sponsor5, her.publicKey), sponsorAddr: sponsor5 })), careCategory: cat });
    const pay5 = (q: SignedQuote, her: Keypair, o: { reserved?: boolean; quarterId?: number } = {}) => pay(q, { approve: true, careKey: her, sponsorAuthority: sAuth5, ...o });
    const reserve5 = async (q: SignedQuote) => send(await c.reserveQuote(agent.publicKey, q), [agent]);
    const limits = (visits: number, b: [number, number, number]) => send(c.setCareLimits(sAuth5.publicKey, visits, b.map((x) => toUnits(x)) as [bigint, bigint, bigint]), [sAuth5]);

    before(async () => {
      await conn.confirmTransaction(await conn.requestAirdrop(sAuth5.publicKey, 5 * LAMPORTS_PER_SOL), "confirmed");
      await send(c.createSponsor(sAuth5.publicKey, { name: "Care Limits Sponsor", intermediary: intermediary.publicKey, fundingMode: FUNDING_VAULT, policy }), [sAuth5]);
      await send(c.registerClinic(sAuth5.publicKey, { quoteKey: keyG.publicKey, payout: Keypair.generate().publicKey, name: "Clinic G", services: serviceMask("consultation", "diagnostics"), verifiedUntil: now() + 86400 * 365, verificationRef: new Uint8Array(32) }), [sAuth5]);
      await send(c.mintTestUsdc(agent.publicKey, sAuth5.publicKey, toUnits(1000)), [agent]);
      await send(c.fund(sAuth5.publicKey, sponsor5, toUnits(1000)), [sAuth5]);
      for (const h of [herA, herB]) {
        await send(c.enroll(agent.publicKey, intermediary.publicKey, sponsor5, h.publicKey, now() + 86400), [agent, intermediary]);
        await send(c.setPolicy(h.publicKey, sponsor5, { policyNonce: 1, perVisitCap: toUnits(100), periodCap: toUnits(300), autoPayThreshold: toUnits(10), maxVisitsPerPeriod: 6, consentBits: CONSENT_AGENT }), [agent, h]);
      }
      await send(c.setAgentPolicy(sAuth5.publicKey, openAgentPolicy), [sAuth5]);
    });

    it("only the sponsor authority sets care limits; the program computes calendar quarters like the SDK", async () => {
      await expectFail(send(c.setCareLimits(other.publicKey, 2, [1n, 1n, 1n]), [other]), "");
      await limits(2, [100, 50, 0]);
      const p = (await c.fetchAgentPolicy(sponsor5))!;
      expect(p.maxVisitsPerQuarter).to.eq(2);
      expect(p.categoriesEnforced).to.eq(true);
      expect(p.categoryBudgets.maternal_postnatal.budget).to.eq(toUnits(50).toString());
      expect(quarterId(Date.UTC(2026, 0, 1) / 1000)).to.eq(2026 * 4);
      expect(quarterId(Date.UTC(2026, 11, 31, 23, 59) / 1000)).to.eq(2026 * 4 + 3);
    });

    it("a category with no budget cannot be paid or reserved", async () => {
      await expectFail(pay5(await q5(10, herA, 2), herA), "CategoryNotFunded");
      await expectFail(reserve5(await q5(10, herA, 2)), "CategoryNotFunded");
    });

    it("category budgets count live holds: a declined hold returns to the category; payment moves hold to spent", async () => {
      const qa = await q5(30, herA, 1);
      await reserve5(qa);
      let p = (await c.fetchAgentPolicy(sponsor5))!;
      expect(p.categoryBudgets.maternal_postnatal.reserved).to.eq(toUnits(30).toString());
      await expectFail(reserve5(await q5(25, herB, 1)), "CategoryBudgetExceeded"); // 30 held + 25 > 50
      await expectFail(pay5(await q5(25, herB, 1), herB), "CategoryBudgetExceeded");
      await send(c.releaseReservation(agent.publicKey, sponsor5, enrA, qa.nonce), [agent]);
      p = (await c.fetchAgentPolicy(sponsor5))!;
      expect(p.categoryBudgets.maternal_postnatal.reserved).to.eq("0");
      const qb = await q5(25, herB, 1);
      await reserve5(qb);
      await expectFail(pay5({ ...qb, careCategory: 0 }, herB, { reserved: true }), "CategoryMismatch");
      await pay5(qb, herB, { reserved: true });
      p = (await c.fetchAgentPolicy(sponsor5))!;
      expect(p.categoryBudgets.maternal_postnatal.spent).to.eq(toUnits(25).toString());
      expect(p.categoryBudgets.maternal_postnatal.reserved).to.eq("0");
      await expectFail(limits(2, [100, 20, 0]), "InvalidPolicy"); // cannot cut below what is already spent
    });

    it("visits per member per quarter: the counter is per member, the 3rd visit is refused (pay and reserve)", async () => {
      await expectFail(pay5(await q5(5, herA, 0), herA, { quarterId: quarterId() - 1 }), "BadQuarter");
      await pay5(await q5(5, herA, 0), herA);
      await pay5(await q5(5, herA, 0), herA);
      expect(await c.fetchQuarterVisits(enrA)).to.eq(2);
      await expectFail(pay5(await q5(5, herA, 0), herA), "QuarterVisitLimit");
      await expectFail(reserve5(await q5(5, herA, 0)), "QuarterVisitLimit");
      expect(await c.fetchQuarterVisits(enrB)).to.eq(1); // herB paid one visit above
      await pay5(await q5(5, herB, 0), herB);
      await limits(0, [100, 50, 0]); // sponsor lifts the quarterly rule
      await pay5(await q5(5, herA, 0), herA);
      expect(await c.fetchQuarterVisits(enrA)).to.eq(3);
    });
  });

});
