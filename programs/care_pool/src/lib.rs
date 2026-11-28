//! care_pool: Fallon's sponsored care wallet.
//!
//! A sponsor (university, NGO, employer) pre-funds a program-owned USDC vault for reproductive-health
//! care. It can withdraw unreserved funds at any time and pause new reservations; amounts reserved
//! for visits a woman is approving (or the agent is paying) cannot be withdrawn, so an approved
//! visit never bounces. (A Subscriptions recurring-delegation mode exists as an optional, off-by-
//! default module and is roadmap only.) An intermediary enrols pseudonymous Care Keys. Each woman signs her own
//! policy (caps, auto-pay threshold, visit limit). The Care Navigator agent can move money only
//! through `pay_clinic`, which requires, in the same transaction, a clinic-signed quote and, when
//! her policy says so, her Care-Key approval over that exact quote plus a data-share scope (N1/N3).
//! Each payment appends a salted receipt leaf to an on-chain Merkle tree (N4).
use anchor_lang::prelude::*;
use anchor_lang::solana_program::instruction::{AccountMeta, Instruction};
use anchor_lang::solana_program::program::invoke_signed;
use anchor_spl::associated_token::AssociatedToken;
use anchor_spl::token::{self, Mint, MintTo, Token, TokenAccount, Transfer};

pub mod error;
pub mod events;
pub mod merkle;
pub mod sig;
pub mod state;

use error::CareError;
use events::*;
use state::*;

declare_id!("91VUxPHsV4Z99ejN38CSRMknotje7mFZbWeP7y3Bici4");

pub const SUBSCRIPTIONS_PROGRAM_ID: Pubkey = pubkey!("De1egAFMkMWZSN5rYXRj9CAdheBamobVNubTsi9avR44");

#[derive(AnchorSerialize, AnchorDeserialize, Clone)]
pub struct SponsorPolicy {
    pub allowed_services: u8,
    pub max_per_visit: u64,
    pub max_per_period: u64,
    pub max_visits_per_period: u16,
    pub period_secs: i64,
    pub fee_bps: u16,
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone)]
pub struct CarePolicy {
    pub policy_nonce: u64,
    pub per_visit_cap: u64,
    pub period_cap: u64,
    pub auto_pay_threshold: u64,
    pub max_visits_per_period: u16,
    pub consent_bits: u8,
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone)]
pub struct ReserveArgs {
    pub nonce: u64,
    pub amount: u64,
    pub service: u8,
    pub slot_start: i64,
    pub quote_expires_at: i64,
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone)]
pub struct PayArgs {
    pub nonce: u64,
    pub amount: u64,
    pub service: u8,
    pub slot_start: i64,
    pub quote_expires_at: i64,
    pub share_scope_hash: [u8; 32],
    pub approval_valid_until: i64,
    pub decision_digest: [u8; 32],
    /// sha256(salt || care_key || nonce): only she (holding the salt) can open it.
    pub receipt_commitment: [u8; 32],
}

#[program]
pub mod care_pool {
    use super::*;

    // ───────── config ─────────
    pub fn initialize(ctx: Context<Initialize>, agent: Pubkey, fee_treasury: Pubkey) -> Result<()> {
        let c = &mut ctx.accounts.config;
        c.admin = ctx.accounts.admin.key();
        c.agent = agent;
        c.mint = ctx.accounts.mint.key();
        c.fee_treasury = fee_treasury;
        c.bump = ctx.bumps.config;
        c.mint_bump = ctx.bumps.mint;
        Ok(())
    }

    pub fn set_agent(ctx: Context<AdminOnly>, agent: Pubkey, fee_treasury: Pubkey) -> Result<()> {
        ctx.accounts.config.agent = agent;
        ctx.accounts.config.fee_treasury = fee_treasury;
        Ok(())
    }

    /// Devnet-only test USDC faucet (program-PDA mint; no real value).
    pub fn mint_test_usdc(ctx: Context<MintTestUsdc>, amount: u64) -> Result<()> {
        require!(amount > 0, CareError::ZeroAmount);
        require!(amount <= MAX_TEST_MINT, CareError::FaucetLimit);
        let seeds: &[&[u8]] = &[CONFIG_SEED, &[ctx.accounts.config.bump]];
        token::mint_to(
            CpiContext::new_with_signer(
                anchor_spl::token::ID,
                MintTo { mint: ctx.accounts.mint.to_account_info(), to: ctx.accounts.recipient_ata.to_account_info(), authority: ctx.accounts.config.to_account_info() },
                &[seeds],
            ),
            amount,
        )
    }

    // ───────── sponsor ─────────
    pub fn create_sponsor(ctx: Context<CreateSponsor>, name: [u8; 32], intermediary: Pubkey, funding_mode: u8, policy: SponsorPolicy) -> Result<()> {
        check_sponsor_policy(&policy)?;
        require!(funding_mode == FUNDING_VAULT || funding_mode == FUNDING_DELEGATION, CareError::InvalidPolicy);
        let s = &mut ctx.accounts.sponsor;
        s.authority = ctx.accounts.authority.key();
        s.intermediary = intermediary;
        s.name = name;
        s.funding_mode = funding_mode;
        apply_sponsor_policy(s, &policy);
        s.bump = ctx.bumps.sponsor;
        s.vault_bump = ctx.bumps.vault;
        s.pool_bump = Pubkey::find_program_address(&[POOL_SEED, s.key().as_ref()], ctx.program_id).1;
        // empty-tree root
        let mut z = [0u8; 32];
        for _ in 0..MERKLE_DEPTH {
            z = merkle::h2(&z, &z);
        }
        s.receipts_root = z;
        Ok(())
    }

    pub fn update_sponsor(ctx: Context<SponsorAdmin>, intermediary: Pubkey, funding_mode: u8, policy: SponsorPolicy) -> Result<()> {
        check_sponsor_policy(&policy)?;
        require!(funding_mode == FUNDING_VAULT || funding_mode == FUNDING_DELEGATION, CareError::InvalidPolicy);
        let s = &mut ctx.accounts.sponsor;
        s.intermediary = intermediary;
        s.funding_mode = funding_mode;
        apply_sponsor_policy(s, &policy);
        Ok(())
    }

    pub fn set_paused(ctx: Context<SponsorAdmin>, paused: bool) -> Result<()> {
        ctx.accounts.sponsor.paused = paused;
        Ok(())
    }

    /// Vault mode: anyone may top up the sponsor's pre-funded vault.
    pub fn fund(ctx: Context<Fund>, amount: u64) -> Result<()> {
        require!(amount > 0, CareError::ZeroAmount);
        token::transfer(
            CpiContext::new(anchor_spl::token::ID, Transfer { from: ctx.accounts.funder_ata.to_account_info(), to: ctx.accounts.vault.to_account_info(), authority: ctx.accounts.funder.to_account_info() }),
            amount,
        )?;
        let s = &mut ctx.accounts.sponsor;
        s.total_funded = s.total_funded.checked_add(amount).ok_or(CareError::Overflow)?;
        emit!(PoolFunded { sponsor: s.key(), amount, total_funded: s.total_funded });
        Ok(())
    }

    /// Sponsor takes back unspent, unreserved funds at any time. Live reservations stay in the vault.
    pub fn withdraw_unreserved(ctx: Context<Withdraw>, amount: u64) -> Result<()> {
        require!(amount > 0, CareError::ZeroAmount);
        let s = &ctx.accounts.sponsor;
        require!(s.funding_mode == FUNDING_VAULT, CareError::VaultModeOnly);
        let unreserved = ctx.accounts.vault.amount.saturating_sub(s.reserved);
        require!(amount <= unreserved, CareError::InsufficientUnreserved);
        let auth = s.authority;
        let seeds: &[&[u8]] = &[SPONSOR_SEED, auth.as_ref(), &[s.bump]];
        token::transfer(
            CpiContext::new_with_signer(anchor_spl::token::ID, Transfer { from: ctx.accounts.vault.to_account_info(), to: ctx.accounts.authority_ata.to_account_info(), authority: ctx.accounts.sponsor.to_account_info() }, &[seeds]),
            amount,
        )?;
        emit!(Withdrawn { sponsor: s.key(), amount });
        Ok(())
    }

    // ───────── clinics (sponsor-signed registry; verification simulated in the demo) ─────────
    pub fn register_clinic(ctx: Context<RegisterClinic>, quote_key: Pubkey, name: [u8; 32], services: u8, verified_until: i64, verification_ref: [u8; 32]) -> Result<()> {
        require!(services != 0 && (services as usize) < (1 << SERVICE_CLASSES), CareError::InvalidPolicy);
        let c = &mut ctx.accounts.clinic;
        c.sponsor = ctx.accounts.sponsor.key();
        c.quote_key = quote_key;
        c.payout = ctx.accounts.payout.key();
        c.payee_ata = ctx.accounts.payee_ata.key();
        c.name = name;
        c.services = services;
        c.active = true;
        c.verified_until = verified_until;
        c.verification_ref = verification_ref;
        c.bump = ctx.bumps.clinic;
        let s = &mut ctx.accounts.sponsor;
        s.clinics = s.clinics.saturating_add(1);
        emit!(ClinicUpdated { sponsor: s.key(), clinic: c.key(), active: true });
        Ok(())
    }

    pub fn set_clinic_active(ctx: Context<ClinicAdmin>, active: bool) -> Result<()> {
        let c = &mut ctx.accounts.clinic;
        c.active = active;
        emit!(ClinicUpdated { sponsor: c.sponsor, clinic: c.key(), active });
        Ok(())
    }

    // ───────── enrolment & her policy ─────────
    /// The intermediary vouches for a Care Key (it co-signs; a relayer pays fees). The sponsor
    /// never learns who the woman is.
    pub fn enroll(ctx: Context<Enroll>, care_key: Pubkey, expires_at: i64) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        require!(expires_at > now, CareError::InvalidPolicy);
        let e = &mut ctx.accounts.enrollment;
        e.sponsor = ctx.accounts.sponsor.key();
        e.care_key = care_key;
        e.intermediary = ctx.accounts.intermediary.key();
        e.enrolled_at = now;
        e.expires_at = expires_at;
        e.status = STATUS_PENDING;
        e.period_start = now;
        e.bump = ctx.bumps.enrollment;
        let s = &mut ctx.accounts.sponsor;
        s.enrolled = s.enrolled.saturating_add(1);
        emit!(Enrolled { sponsor: s.key(), enrollment: e.key() });
        Ok(())
    }

    /// Her Care Key co-signs her own spending policy (no SOL needed; relayer pays).
    /// The first call activates the enrolment; `policy_nonce` must strictly increase.
    pub fn set_policy(ctx: Context<SetPolicy>, p: CarePolicy) -> Result<()> {
        let s = &mut ctx.accounts.sponsor;
        let e = &mut ctx.accounts.enrollment;
        require!(e.status != STATUS_REVOKED, CareError::Revoked);
        require!(p.policy_nonce > e.policy_nonce, CareError::StalePolicy);
        require!(p.per_visit_cap > 0 && p.period_cap >= p.per_visit_cap && p.max_visits_per_period > 0, CareError::InvalidPolicy);
        require!(p.auto_pay_threshold <= p.per_visit_cap, CareError::InvalidPolicy);
        require!(
            p.per_visit_cap <= s.max_per_visit && p.period_cap <= s.max_per_period && p.max_visits_per_period <= s.max_visits_per_period,
            CareError::CapsAboveSponsorPolicy
        );
        if e.status == STATUS_PENDING {
            s.active_enrollments = s.active_enrollments.saturating_add(1);
            e.status = STATUS_ACTIVE;
        }
        e.policy_nonce = p.policy_nonce;
        e.per_visit_cap = p.per_visit_cap;
        e.period_cap = p.period_cap;
        e.auto_pay_threshold = p.auto_pay_threshold;
        e.max_visits_per_period = p.max_visits_per_period;
        e.consent_bits = p.consent_bits;
        emit!(PolicySet { enrollment: e.key(), policy_nonce: p.policy_nonce, per_visit_cap: p.per_visit_cap, period_cap: p.period_cap, auto_pay_threshold: p.auto_pay_threshold, max_visits_per_period: p.max_visits_per_period, consent_bits: p.consent_bits });
        Ok(())
    }

    /// Terminal. Signed by her Care Key, the sponsor authority, or the intermediary.
    pub fn revoke_enrollment(ctx: Context<RevokeEnrollment>) -> Result<()> {
        let s = &mut ctx.accounts.sponsor;
        let e = &mut ctx.accounts.enrollment;
        let k = ctx.accounts.signer.key();
        let by_her = k == e.care_key;
        require!(by_her || k == s.authority || k == s.intermediary, CareError::Unauthorized);
        if e.status == STATUS_ACTIVE {
            s.active_enrollments = s.active_enrollments.saturating_sub(1);
        }
        e.status = STATUS_REVOKED;
        emit!(EnrollmentRevoked { sponsor: s.key(), enrollment: e.key(), by_beneficiary: by_her });
        Ok(())
    }

    // ───────── the agent's only money path ─────────
    /// The agent accepts a clinic-signed quote: same checks as `pay_clinic` (quote signature, nonce,
    /// caps, clinic, pool not paused) and holds `amount` in the vault until paid, declined or expired.
    pub fn reserve_quote(ctx: Context<ReserveQuote>, a: ReserveArgs) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        let sponsor_key = ctx.accounts.sponsor.key();
        let enrollment_key = ctx.accounts.enrollment.key();
        let clinic_key = ctx.accounts.clinic.key();
        let mint_key = ctx.accounts.mint.key();
        let s = &ctx.accounts.sponsor;
        require!(s.funding_mode == FUNDING_VAULT, CareError::VaultModeOnly);
        require!(!s.paused, CareError::Paused);
        let ixs = ctx.accounts.instructions.to_account_info();
        let chk = check_quote(ctx.program_id, &sponsor_key, s, &enrollment_key, &ctx.accounts.enrollment, &clinic_key, &ctx.accounts.clinic, &mint_key, &ixs, now, &a)?;
        require!(ctx.accounts.vault.amount.saturating_sub(s.reserved) >= a.amount, CareError::InsufficientUnreserved);
        let r = &mut ctx.accounts.reservation;
        r.sponsor = sponsor_key;
        r.enrollment = enrollment_key;
        r.clinic = clinic_key;
        r.nonce = a.nonce;
        r.amount = a.amount;
        r.quote_hash = chk.quote_hash;
        r.expires_at = a.quote_expires_at;
        r.bump = ctx.bumps.reservation;
        let s = &mut ctx.accounts.sponsor;
        s.reserved = s.reserved.checked_add(a.amount).ok_or(CareError::Overflow)?;
        emit!(QuoteReserved { sponsor: sponsor_key, enrollment: enrollment_key, clinic: clinic_key, nonce: a.nonce, amount: a.amount, expires_at: a.quote_expires_at, reserved_total: s.reserved });
        Ok(())
    }

    /// Frees a reservation: anyone after the quote expires; before that, the agent (she declined)
    /// or her Care Key. Rent goes back to the agent that paid it.
    pub fn release_reservation(ctx: Context<ReleaseReservation>) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        let r = &ctx.accounts.reservation;
        let who = ctx.accounts.releaser.key();
        require!(now > r.expires_at || who == ctx.accounts.config.agent || who == ctx.accounts.enrollment.care_key, CareError::ReservationLive);
        let (amount, nonce, enrollment) = (r.amount, r.nonce, r.enrollment);
        let s = &mut ctx.accounts.sponsor;
        s.reserved = s.reserved.saturating_sub(amount);
        emit!(ReservationReleased { sponsor: s.key(), enrollment, nonce, amount, consumed: false, reserved_total: s.reserved });
        Ok(())
    }

    pub fn pay_clinic<'info>(ctx: Context<'info, PayClinic<'info>>, a: PayArgs) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        let sponsor_key = ctx.accounts.sponsor.key();
        let enrollment_key = ctx.accounts.enrollment.key();
        let clinic_key = ctx.accounts.clinic.key();
        let mint_key = ctx.accounts.mint.key();
        require!(a.amount > 0, CareError::ZeroAmount);
        require!((a.service as usize) < SERVICE_CLASSES, CareError::ServiceNotCovered);

        let s = &ctx.accounts.sponsor;
        let c = &ctx.accounts.clinic;
        let e = &ctx.accounts.enrollment;
        require_keys_eq!(ctx.accounts.clinic_ata.key(), c.payee_ata, CareError::WrongPayee);
        let ixs = ctx.accounts.instructions.to_account_info();
        let chk = check_quote(ctx.program_id, &sponsor_key, s, &enrollment_key, e, &clinic_key, c, &mint_key, &ixs, now,
            &ReserveArgs { nonce: a.nonce, amount: a.amount, service: a.service, slot_start: a.slot_start, quote_expires_at: a.quote_expires_at })?;
        let (quote_hash, rolled, new_spent, visits) = (chk.quote_hash, chk.rolled, chk.new_spent, chk.visits);

        // Reservation: consume the one made when the approval card was shown; otherwise (auto-pay)
        // reserve-and-pay atomically, which needs an unpaused pool with enough unreserved funds.
        let reserved_ahead = if let Some(r) = ctx.accounts.reservation.as_ref() {
            require!(r.enrollment == enrollment_key && r.nonce == a.nonce && r.quote_hash == quote_hash && r.amount == a.amount, CareError::ReservationMismatch);
            true
        } else {
            require!(!s.paused, CareError::Paused);
            if s.funding_mode == FUNDING_VAULT {
                let vault = ctx.accounts.vault.as_ref().ok_or(CareError::WrongFundingAccounts)?;
                require!(vault.amount.saturating_sub(s.reserved) >= a.amount, CareError::InsufficientUnreserved);
            }
            false
        };

        // 5. N1+N3: her Care-Key approval over hash(quote) + share scope, unless auto-pay applies
        let amsg = sig::approval_message(&quote_hash, &a.share_scope_hash, a.approval_valid_until);
        let approval_hash = solana_sha256_hasher::hash(&amsg).to_bytes();
        let approved = a.approval_valid_until >= now && sig::has_signature(&ixs, &e.care_key, &approval_hash)?;
        let auto_ok = e.payments > 0 && a.amount <= e.auto_pay_threshold && a.share_scope_hash == [0u8; 32];
        if !approved {
            require!(auto_ok, if a.approval_valid_until != 0 { CareError::BadApprovalSig } else { CareError::ApprovalRequired });
        }

        // 6. fee split (hard-capped at 5%); total debit == the signed amount
        let fee = (a.amount as u128 * s.fee_bps as u128 / 10_000) as u64;
        let net = a.amount - fee;

        // 7. move money
        if s.funding_mode == FUNDING_VAULT {
            let vault = ctx.accounts.vault.as_ref().ok_or(CareError::WrongFundingAccounts)?;
            require_keys_eq!(vault.key(), Pubkey::create_program_address(&[VAULT_SEED, sponsor_key.as_ref(), &[s.vault_bump]], ctx.program_id).map_err(|_| CareError::WrongFundingAccounts)?, CareError::WrongFundingAccounts);
            let auth = s.authority;
            let seeds: &[&[u8]] = &[SPONSOR_SEED, auth.as_ref(), &[s.bump]];
            for (to, amt) in [(ctx.accounts.clinic_ata.to_account_info(), net), (ctx.accounts.fee_ata.to_account_info(), fee)] {
                if amt == 0 { continue; }
                token::transfer(
                    CpiContext::new_with_signer(anchor_spl::token::ID, Transfer { from: vault.to_account_info(), to, authority: ctx.accounts.sponsor.to_account_info() }, &[seeds]),
                    amt,
                )?;
            }
        } else {
            // N2: pull from the sponsor's own token account through its Subscriptions recurring
            // delegation; our `pool` PDA is the delegatee. The Subscriptions program enforces the
            // per-period budget and the sponsor can revoke the delegation at any time.
            let ra = ctx.remaining_accounts;
            require!(ra.len() >= 5, CareError::WrongFundingAccounts);
            let (delegation, sub_auth, sponsor_ata, event_auth, subs_prog) = (&ra[0], &ra[1], &ra[2], &ra[3], &ra[4]);
            require_keys_eq!(*subs_prog.key, SUBSCRIPTIONS_PROGRAM_ID, CareError::WrongFundingAccounts);
            let pool = &ctx.accounts.pool;
            let pool_seeds: &[&[u8]] = &[POOL_SEED, sponsor_key.as_ref(), &[s.pool_bump]];
            for (to, amt) in [(ctx.accounts.clinic_ata.to_account_info(), net), (ctx.accounts.fee_ata.to_account_info(), fee)] {
                if amt == 0 { continue; }
                let mut data = Vec::with_capacity(73);
                data.push(5u8); // TransferRecurring
                data.extend_from_slice(&amt.to_le_bytes());
                data.extend_from_slice(s.authority.as_ref()); // delegator
                data.extend_from_slice(mint_key.as_ref());
                let ix = Instruction {
                    program_id: SUBSCRIPTIONS_PROGRAM_ID,
                    accounts: vec![
                        AccountMeta::new(*delegation.key, false),
                        AccountMeta::new_readonly(*sub_auth.key, false),
                        AccountMeta::new(*sponsor_ata.key, false),
                        AccountMeta::new(*to.key, false),
                        AccountMeta::new_readonly(mint_key, false),
                        AccountMeta::new_readonly(anchor_spl::token::ID, false),
                        AccountMeta::new_readonly(pool.key(), true),
                        AccountMeta::new_readonly(*event_auth.key, false),
                        AccountMeta::new_readonly(SUBSCRIPTIONS_PROGRAM_ID, false),
                    ],
                    data,
                };
                invoke_signed(
                    &ix,
                    &[delegation.clone(), sub_auth.clone(), sponsor_ata.clone(), to, ctx.accounts.mint.to_account_info(), ctx.accounts.token_program.to_account_info(), pool.to_account_info(), event_auth.clone(), subs_prog.clone()],
                    &[pool_seeds],
                )?;
            }
        }

        // 8. state, counters, receipt leaf
        let e = &mut ctx.accounts.enrollment;
        if rolled {
            e.period_start = now;
        }
        e.spent_in_period = new_spent;
        e.visits_in_period = visits + 1;
        e.total_spent = e.total_spent.checked_add(a.amount).ok_or(CareError::Overflow)?;
        e.payments = e.payments.saturating_add(1);
        e.next_nonce = e.next_nonce.checked_add(1).ok_or(CareError::Overflow)?;

        let s = &mut ctx.accounts.sponsor;
        if reserved_ahead {
            s.reserved = s.reserved.saturating_sub(a.amount);
            emit!(ReservationReleased { sponsor: sponsor_key, enrollment: enrollment_key, nonce: a.nonce, amount: a.amount, consumed: true, reserved_total: s.reserved });
        }
        s.total_paid = s.total_paid.checked_add(a.amount).ok_or(CareError::Overflow)?;
        s.total_fees = s.total_fees.checked_add(fee).ok_or(CareError::Overflow)?;
        s.payments = s.payments.saturating_add(1);
        s.service_count[a.service as usize] = s.service_count[a.service as usize].saturating_add(1);
        s.service_amount[a.service as usize] = s.service_amount[a.service as usize].checked_add(a.amount).ok_or(CareError::Overflow)?;
        let leaf = solana_sha256_hasher::hashv(&[&[0u8], &a.receipt_commitment, clinic_key.as_ref(), &a.amount.to_le_bytes(), &[a.service], &a.slot_start.to_le_bytes(), &a.share_scope_hash]).to_bytes();
        let leaf_index = s.leaf_count;
        s.receipts_root = merkle::append(&mut s.frontier, leaf_index, leaf);
        s.leaf_count = leaf_index + 1;

        emit!(PaymentReceipt {
            sponsor: sponsor_key,
            enrollment: enrollment_key,
            clinic: clinic_key,
            nonce: a.nonce,
            amount: a.amount,
            fee,
            service: a.service,
            slot_start: a.slot_start,
            share_scope_hash: a.share_scope_hash,
            decision_digest: a.decision_digest,
            user_approved: approved,
            leaf,
            leaf_index,
            receipts_root: s.receipts_root,
        });
        Ok(())
    }
}

fn check_sponsor_policy(p: &SponsorPolicy) -> Result<()> {
    require!(p.fee_bps <= MAX_FEE_BPS, CareError::FeeTooHigh);
    require!(p.allowed_services != 0 && (p.allowed_services as usize) < (1 << SERVICE_CLASSES), CareError::InvalidPolicy);
    require!(p.max_per_visit > 0 && p.max_per_period >= p.max_per_visit && p.max_visits_per_period > 0, CareError::InvalidPolicy);
    require!(p.period_secs >= 60, CareError::InvalidPolicy);
    Ok(())
}
fn apply_sponsor_policy(s: &mut Sponsor, p: &SponsorPolicy) {
    s.allowed_services = p.allowed_services;
    s.max_per_visit = p.max_per_visit;
    s.max_per_period = p.max_per_period;
    s.max_visits_per_period = p.max_visits_per_period;
    s.period_secs = p.period_secs;
    s.fee_bps = p.fee_bps;
}

// ───────── account contexts ─────────

pub struct QuoteCheck { pub quote_hash: [u8; 32], pub rolled: bool, pub new_spent: u64, pub visits: u16 }

/// Shared by `reserve_quote` and `pay_clinic`: clinic, enrolment, caps, nonce, expiry and the
/// clinic's Ed25519 signature over the exact quote (N1).
#[allow(clippy::too_many_arguments)]
pub fn check_quote(program_id: &Pubkey, sponsor_key: &Pubkey, s: &Sponsor, enrollment_key: &Pubkey, e: &Enrollment, clinic_key: &Pubkey, c: &Clinic, mint_key: &Pubkey, ixs: &AccountInfo, now: i64, a: &ReserveArgs) -> Result<QuoteCheck> {
    require!(a.amount > 0, CareError::ZeroAmount);
    require!((a.service as usize) < SERVICE_CLASSES, CareError::ServiceNotCovered);
    require!(s.allowed_services & (1 << a.service) != 0, CareError::ServiceNotCovered);
    require_keys_eq!(c.sponsor, *sponsor_key, CareError::ClinicSponsorMismatch);
    require!(c.active, CareError::ClinicInactive);
    require!(c.verified_until > now, CareError::AttestationInvalid);
    require!(c.services & (1 << a.service) != 0, CareError::ServiceNotCovered);
    require_keys_eq!(e.sponsor, *sponsor_key, CareError::Unauthorized);
    require!(e.status != STATUS_REVOKED, CareError::Revoked);
    require!(e.status == STATUS_ACTIVE, CareError::NotActive);
    require!(e.expires_at > now, CareError::EnrollmentExpired);
    require!(e.consent_bits & CONSENT_AGENT != 0, CareError::AgentNotConsented);
    require!(a.nonce == e.next_nonce, CareError::BadNonce);
    require!(a.quote_expires_at >= now && a.quote_expires_at <= now + MAX_QUOTE_TTL, CareError::QuoteExpired);
    require!(a.amount <= e.per_visit_cap, CareError::OverVisitCap);
    let rolled = now >= e.period_start.saturating_add(s.period_secs);
    let spent = if rolled { 0 } else { e.spent_in_period };
    let visits = if rolled { 0 } else { e.visits_in_period };
    let new_spent = spent.checked_add(a.amount).ok_or(CareError::Overflow)?;
    require!(new_spent <= e.period_cap, CareError::OverPeriodCap);
    require!(visits < e.max_visits_per_period, CareError::VisitLimit);
    let qmsg = sig::quote_message(&sig::QuoteFields {
        program_id, sponsor: sponsor_key, enrollment: enrollment_key, nonce: a.nonce, clinic: clinic_key, payee_ata: &c.payee_ata,
        mint: mint_key, amount: a.amount, service: a.service, slot_start: a.slot_start, expires_at: a.quote_expires_at,
    });
    // Signers sign the 32-byte sha256 digest of the canonical message (keeps the tx small).
    let quote_hash = solana_sha256_hasher::hash(&qmsg).to_bytes();
    require!(sig::has_signature(ixs, &c.quote_key, &quote_hash)?, CareError::BadQuoteSig);
    Ok(QuoteCheck { quote_hash, rolled, new_spent, visits })
}

#[derive(Accounts)]
#[instruction(a: ReserveArgs)]
pub struct ReserveQuote<'info> {
    #[account(mut)]
    pub agent: Signer<'info>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump, has_one = agent @ CareError::NotAgent, has_one = mint @ CareError::WrongMint)]
    pub config: Box<Account<'info, Config>>,
    pub mint: Box<Account<'info, Mint>>,
    #[account(mut, seeds = [SPONSOR_SEED, sponsor.authority.as_ref()], bump = sponsor.bump)]
    pub sponsor: Box<Account<'info, Sponsor>>,
    #[account(seeds = [VAULT_SEED, sponsor.key().as_ref()], bump = sponsor.vault_bump)]
    pub vault: Box<Account<'info, TokenAccount>>,
    #[account(seeds = [ENROLLMENT_SEED, sponsor.key().as_ref(), enrollment.care_key.as_ref()], bump = enrollment.bump)]
    pub enrollment: Box<Account<'info, Enrollment>>,
    #[account(seeds = [CLINIC_SEED, sponsor.key().as_ref(), clinic.quote_key.as_ref()], bump = clinic.bump)]
    pub clinic: Box<Account<'info, Clinic>>,
    #[account(init, payer = agent, space = 8 + Reservation::INIT_SPACE, seeds = [RESERVATION_SEED, enrollment.key().as_ref(), &a.nonce.to_le_bytes()], bump)]
    pub reservation: Box<Account<'info, Reservation>>,
    /// CHECK: instructions sysvar (address checked in sig::has_signature).
    #[account(address = anchor_lang::compat::solana_instructions_sysvar::ID)]
    pub instructions: UncheckedAccount<'info>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct ReleaseReservation<'info> {
    pub releaser: Signer<'info>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Box<Account<'info, Config>>,
    #[account(mut, seeds = [SPONSOR_SEED, sponsor.authority.as_ref()], bump = sponsor.bump)]
    pub sponsor: Box<Account<'info, Sponsor>>,
    #[account(seeds = [ENROLLMENT_SEED, sponsor.key().as_ref(), enrollment.care_key.as_ref()], bump = enrollment.bump)]
    pub enrollment: Box<Account<'info, Enrollment>>,
    #[account(mut, close = rent_receiver, has_one = sponsor @ CareError::ReservationMismatch, has_one = enrollment @ CareError::ReservationMismatch,
        seeds = [RESERVATION_SEED, enrollment.key().as_ref(), &reservation.nonce.to_le_bytes()], bump = reservation.bump)]
    pub reservation: Box<Account<'info, Reservation>>,
    /// CHECK: the agent that paid the reservation rent.
    #[account(mut, address = config.agent)]
    pub rent_receiver: UncheckedAccount<'info>,
}

#[derive(Accounts)]
pub struct Initialize<'info> {
    #[account(mut)]
    pub admin: Signer<'info>,
    #[account(init, payer = admin, space = 8 + Config::INIT_SPACE, seeds = [CONFIG_SEED], bump)]
    pub config: Account<'info, Config>,
    #[account(init, payer = admin, seeds = [MINT_SEED], bump, mint::decimals = 6, mint::authority = config)]
    pub mint: Account<'info, Mint>,
    pub token_program: Program<'info, Token>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct AdminOnly<'info> {
    pub admin: Signer<'info>,
    #[account(mut, seeds = [CONFIG_SEED], bump = config.bump, has_one = admin @ CareError::Unauthorized)]
    pub config: Account<'info, Config>,
}

#[derive(Accounts)]
pub struct MintTestUsdc<'info> {
    #[account(mut)]
    pub payer: Signer<'info>,
    /// CHECK: owner of the destination ATA.
    pub recipient: UncheckedAccount<'info>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump, has_one = mint)]
    pub config: Account<'info, Config>,
    #[account(mut, seeds = [MINT_SEED], bump = config.mint_bump)]
    pub mint: Account<'info, Mint>,
    #[account(init_if_needed, payer = payer, associated_token::mint = mint, associated_token::authority = recipient)]
    pub recipient_ata: Account<'info, TokenAccount>,
    pub token_program: Program<'info, Token>,
    pub associated_token_program: Program<'info, AssociatedToken>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct CreateSponsor<'info> {
    #[account(mut)]
    pub authority: Signer<'info>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump, has_one = mint)]
    pub config: Account<'info, Config>,
    pub mint: Account<'info, Mint>,
    #[account(init, payer = authority, space = 8 + Sponsor::INIT_SPACE, seeds = [SPONSOR_SEED, authority.key().as_ref()], bump)]
    pub sponsor: Box<Account<'info, Sponsor>>,
    #[account(init, payer = authority, seeds = [VAULT_SEED, sponsor.key().as_ref()], bump, token::mint = mint, token::authority = sponsor)]
    pub vault: Account<'info, TokenAccount>,
    pub token_program: Program<'info, Token>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct SponsorAdmin<'info> {
    pub authority: Signer<'info>,
    #[account(mut, seeds = [SPONSOR_SEED, authority.key().as_ref()], bump = sponsor.bump, has_one = authority @ CareError::Unauthorized)]
    pub sponsor: Box<Account<'info, Sponsor>>,
}

#[derive(Accounts)]
pub struct Fund<'info> {
    pub funder: Signer<'info>,
    #[account(mut, token::mint = vault.mint, token::authority = funder)]
    pub funder_ata: Account<'info, TokenAccount>,
    #[account(mut, seeds = [SPONSOR_SEED, sponsor.authority.as_ref()], bump = sponsor.bump)]
    pub sponsor: Box<Account<'info, Sponsor>>,
    #[account(mut, seeds = [VAULT_SEED, sponsor.key().as_ref()], bump = sponsor.vault_bump)]
    pub vault: Account<'info, TokenAccount>,
    pub token_program: Program<'info, Token>,
}

#[derive(Accounts)]
pub struct Withdraw<'info> {
    pub authority: Signer<'info>,
    #[account(mut, seeds = [SPONSOR_SEED, authority.key().as_ref()], bump = sponsor.bump, has_one = authority @ CareError::Unauthorized)]
    pub sponsor: Box<Account<'info, Sponsor>>,
    #[account(mut, seeds = [VAULT_SEED, sponsor.key().as_ref()], bump = sponsor.vault_bump)]
    pub vault: Account<'info, TokenAccount>,
    #[account(mut, token::mint = vault.mint, token::authority = authority)]
    pub authority_ata: Account<'info, TokenAccount>,
    pub token_program: Program<'info, Token>,
}

#[derive(Accounts)]
#[instruction(quote_key: Pubkey)]
pub struct RegisterClinic<'info> {
    #[account(mut)]
    pub authority: Signer<'info>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump, has_one = mint)]
    pub config: Account<'info, Config>,
    pub mint: Account<'info, Mint>,
    #[account(mut, seeds = [SPONSOR_SEED, authority.key().as_ref()], bump = sponsor.bump, has_one = authority @ CareError::Unauthorized)]
    pub sponsor: Box<Account<'info, Sponsor>>,
    #[account(init, payer = authority, space = 8 + Clinic::INIT_SPACE, seeds = [CLINIC_SEED, sponsor.key().as_ref(), quote_key.as_ref()], bump)]
    pub clinic: Account<'info, Clinic>,
    /// CHECK: clinic payout wallet (e.g. Pollar-managed).
    pub payout: UncheckedAccount<'info>,
    #[account(init_if_needed, payer = authority, associated_token::mint = mint, associated_token::authority = payout)]
    pub payee_ata: Account<'info, TokenAccount>,
    pub token_program: Program<'info, Token>,
    pub associated_token_program: Program<'info, AssociatedToken>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct ClinicAdmin<'info> {
    pub authority: Signer<'info>,
    #[account(seeds = [SPONSOR_SEED, authority.key().as_ref()], bump = sponsor.bump, has_one = authority @ CareError::Unauthorized)]
    pub sponsor: Box<Account<'info, Sponsor>>,
    #[account(mut, seeds = [CLINIC_SEED, sponsor.key().as_ref(), clinic.quote_key.as_ref()], bump = clinic.bump)]
    pub clinic: Account<'info, Clinic>,
}

#[derive(Accounts)]
#[instruction(care_key: Pubkey)]
pub struct Enroll<'info> {
    #[account(mut)]
    pub payer: Signer<'info>,
    pub intermediary: Signer<'info>,
    #[account(mut, seeds = [SPONSOR_SEED, sponsor.authority.as_ref()], bump = sponsor.bump, has_one = intermediary @ CareError::Unauthorized)]
    pub sponsor: Box<Account<'info, Sponsor>>,
    #[account(init, payer = payer, space = 8 + Enrollment::INIT_SPACE, seeds = [ENROLLMENT_SEED, sponsor.key().as_ref(), care_key.as_ref()], bump)]
    pub enrollment: Account<'info, Enrollment>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct SetPolicy<'info> {
    pub care_key: Signer<'info>,
    #[account(mut, seeds = [SPONSOR_SEED, sponsor.authority.as_ref()], bump = sponsor.bump)]
    pub sponsor: Box<Account<'info, Sponsor>>,
    #[account(mut, seeds = [ENROLLMENT_SEED, sponsor.key().as_ref(), care_key.key().as_ref()], bump = enrollment.bump, has_one = care_key @ CareError::Unauthorized)]
    pub enrollment: Account<'info, Enrollment>,
}

#[derive(Accounts)]
pub struct RevokeEnrollment<'info> {
    pub signer: Signer<'info>,
    #[account(mut, seeds = [SPONSOR_SEED, sponsor.authority.as_ref()], bump = sponsor.bump)]
    pub sponsor: Box<Account<'info, Sponsor>>,
    #[account(mut, seeds = [ENROLLMENT_SEED, sponsor.key().as_ref(), enrollment.care_key.as_ref()], bump = enrollment.bump)]
    pub enrollment: Account<'info, Enrollment>,
}

#[derive(Accounts)]
pub struct PayClinic<'info> {
    #[account(mut)]
    pub agent: Signer<'info>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump, has_one = agent @ CareError::NotAgent, has_one = mint @ CareError::WrongMint)]
    pub config: Box<Account<'info, Config>>,
    pub mint: Box<Account<'info, Mint>>,
    #[account(mut, seeds = [SPONSOR_SEED, sponsor.authority.as_ref()], bump = sponsor.bump)]
    pub sponsor: Box<Account<'info, Sponsor>>,
    /// CHECK: PDA ["pool", sponsor]: the Subscriptions delegatee (delegation mode).
    #[account(seeds = [POOL_SEED, sponsor.key().as_ref()], bump = sponsor.pool_bump)]
    pub pool: UncheckedAccount<'info>,
    /// Vault mode only.
    #[account(mut)]
    pub vault: Option<Box<Account<'info, TokenAccount>>>,
    #[account(mut, seeds = [ENROLLMENT_SEED, sponsor.key().as_ref(), enrollment.care_key.as_ref()], bump = enrollment.bump)]
    pub enrollment: Box<Account<'info, Enrollment>>,
    #[account(seeds = [CLINIC_SEED, sponsor.key().as_ref(), clinic.quote_key.as_ref()], bump = clinic.bump)]
    pub clinic: Box<Account<'info, Clinic>>,
    #[account(mut, token::mint = mint)]
    pub clinic_ata: Box<Account<'info, TokenAccount>>,
    #[account(mut, associated_token::mint = mint, associated_token::authority = config.fee_treasury)]
    pub fee_ata: Box<Account<'info, TokenAccount>>,
    /// Present when the quote was reserved ahead (approval path); consumed and closed here.
    #[account(mut, close = agent)]
    pub reservation: Option<Box<Account<'info, Reservation>>>,
    /// CHECK: instructions sysvar (address checked in sig::has_signature).
    #[account(address = anchor_lang::compat::solana_instructions_sysvar::ID)]
    pub instructions: UncheckedAccount<'info>,
    pub token_program: Program<'info, Token>,
}
