//! care_pool: Fallon's sponsored care wallet.
//!
//! A sponsor (university, NGO, employer) pre-funds a program-owned USDC vault for reproductive-health
//! care. Funds are committed to care: there is no withdrawal instruction; the sponsor can only top up
//! and pause new reservations/payments. Amounts reserved for visits a woman is approving (or the
//! agent is paying) are held per visit and return to the pool's available balance on expiry or
//! decline, so an approved visit never bounces. A sponsor-set AgentPolicy (policy wallet) bounds
//! what the agent key may pay: per-visit cap, daily cap, auto-pay max, care categories, clinic allowlist.
//! (Subscriptions-allowance funding is roadmap only; this version accepts vault funding only.) An intermediary enrols pseudonymous Care Keys. Each woman signs her own
//! policy (caps, auto-pay threshold, visit limit). The Care Navigator agent can move money only
//! through `pay_clinic`, which requires, in the same transaction, a clinic-signed quote and, when
//! her policy says so, her Care-Key approval over that exact quote plus a data-share scope (N1/N3).
//! Each payment appends a salted receipt leaf to an on-chain Merkle tree (N4).
use anchor_lang::prelude::*;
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

declare_id!("4djmQv592wKWandFK9RVigg43yo8h1MBQn3dTMPDdo2A");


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
    /// Sponsor care category (0..CARE_CATEGORIES); checked against the policy's category budgets.
    pub care_category: u8,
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
    pub care_category: u8,
    /// Current calendar quarter (seeds the QuarterVisits counter); must match the clock.
    pub quarter_id: u32,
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
        require!(funding_mode == FUNDING_VAULT, CareError::InvalidPolicy); // Subscriptions allowance is roadmap only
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
        require!(funding_mode == FUNDING_VAULT, CareError::InvalidPolicy); // Subscriptions allowance is roadmap only
        let s = &mut ctx.accounts.sponsor;
        s.intermediary = intermediary;
        s.funding_mode = funding_mode;
        apply_sponsor_policy(s, &policy);
        Ok(())
    }

    pub fn set_paused(ctx: Context<SponsorAdmin>, paused: bool) -> Result<()> {
        ctx.accounts.sponsor.paused = paused;
        emit!(PoolPaused { sponsor: ctx.accounts.sponsor.key(), paused, ts: Clock::get()?.unix_timestamp });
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
        emit!(PoolFunded { sponsor: s.key(), funder: ctx.accounts.funder.key(), amount, total_funded: s.total_funded, ts: Clock::get()?.unix_timestamp });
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

    /// Policy wallet: the sponsor sets the agent's on-chain limits (create or update).
    pub fn set_agent_policy(ctx: Context<SetAgentPolicy>, per_visit_cap: u64, daily_cap: u64, auto_pay_max: u64, categories: u8, allowlist: Vec<Pubkey>) -> Result<()> {
        require!(allowlist.len() <= MAX_ALLOWLIST, CareError::AllowlistTooLong);
        require!(per_visit_cap > 0 && daily_cap >= per_visit_cap && auto_pay_max <= per_visit_cap, CareError::InvalidPolicy);
        let p = &mut ctx.accounts.agent_policy;
        p.sponsor = ctx.accounts.sponsor.key();
        p.per_visit_cap = per_visit_cap;
        p.daily_cap = daily_cap;
        p.auto_pay_max = auto_pay_max;
        p.categories = categories;
        p.allowlist = [Pubkey::default(); MAX_ALLOWLIST];
        for (i, k) in allowlist.iter().enumerate() { p.allowlist[i] = *k; }
        p.allowlist_len = allowlist.len() as u8;
        p.bump = ctx.bumps.agent_policy;
        emit!(AgentPolicySet { sponsor: p.sponsor, per_visit_cap, daily_cap, auto_pay_max, categories, allowlist_len: p.allowlist_len, ts: Clock::get()?.unix_timestamp });
        Ok(())
    }

    /// Care limits on the policy wallet: visits per member per quarter and per-category budgets.
    /// Grows a v1 AgentPolicy in place (the sponsor authority pays the extra rent) and keeps
    /// spent/reserved counters. A budget may not be set below what is already spent + held.
    pub fn set_care_limits(ctx: Context<SetCareLimits>, max_visits_per_quarter: u16, category_budget: [u64; CARE_CATEGORIES]) -> Result<()> {
        let info = ctx.accounts.agent_policy.to_account_info();
        require_keys_eq!(*info.owner, crate::ID, CareError::Unauthorized);
        let new_len = 8 + AgentPolicy::INIT_SPACE;
        if info.data_len() < new_len {
            let need = Rent::get()?.minimum_balance(new_len).saturating_sub(info.lamports());
            if need > 0 {
                anchor_lang::system_program::transfer(
                    CpiContext::new(anchor_lang::system_program::ID, anchor_lang::system_program::Transfer { from: ctx.accounts.authority.to_account_info(), to: info.clone() }),
                    need,
                )?;
            }
            info.resize(new_len)?;
        }
        let mut p: AgentPolicy = {
            let data = info.try_borrow_data()?;
            AgentPolicy::try_deserialize(&mut &data[..])?
        };
        require_keys_eq!(p.sponsor, ctx.accounts.sponsor.key(), CareError::Unauthorized);
        for i in 0..CARE_CATEGORIES {
            require!(category_budget[i] == 0 || category_budget[i] >= p.category_spent[i].saturating_add(p.category_reserved[i]), CareError::InvalidPolicy);
        }
        p.max_visits_per_quarter = max_visits_per_quarter;
        p.category_budget = category_budget;
        {
            let mut data = info.try_borrow_mut_data()?;
            let mut w: &mut [u8] = &mut data[..];
            p.try_serialize(&mut w)?;
        }
        emit!(CareLimitsSet { sponsor: p.sponsor, max_visits_per_quarter, category_budget, ts: Clock::get()?.unix_timestamp });
        Ok(())
    }

    /// Audit agent (or sponsor) stops payments to a clinic. Moves no money; only the sponsor can re-activate.
    pub fn pause_clinic(ctx: Context<PauseClinic>, reason: u8) -> Result<()> {
        let who = ctx.accounts.signer.key();
        let by_agent = who == ctx.accounts.config.agent;
        require!(by_agent || who == ctx.accounts.sponsor.authority, CareError::Unauthorized);
        let c = &mut ctx.accounts.clinic;
        c.active = false;
        emit!(ClinicPaused { sponsor: c.sponsor, clinic: c.key(), by_agent, reason, ts: Clock::get()?.unix_timestamp });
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
        let chk = check_quote(ctx.program_id, &sponsor_key, s, &ctx.accounts.agent_policy, &enrollment_key, &ctx.accounts.enrollment, &clinic_key, &ctx.accounts.clinic, &mint_key, &ixs, now, &a)?;
        require!(ctx.accounts.vault.amount.saturating_sub(s.reserved) >= a.amount, CareError::InsufficientAvailable);
        let ap = &ctx.accounts.agent_policy;
        if categories_on(ap) {
            let c = a.care_category as usize;
            require!(ap.category_spent[c].saturating_add(ap.category_reserved[c]).saturating_add(a.amount) <= ap.category_budget[c], CareError::CategoryBudgetExceeded);
        }
        if ap.max_visits_per_quarter > 0 {
            if let Some(q) = ctx.accounts.quarter_visits.as_ref() {
                if q.quarter_id == quarter_id(now) { require!(q.count < ap.max_visits_per_quarter, CareError::QuarterVisitLimit); }
            }
        }
        let r = &mut ctx.accounts.reservation;
        r.sponsor = sponsor_key;
        r.enrollment = enrollment_key;
        r.clinic = clinic_key;
        r.nonce = a.nonce;
        r.amount = a.amount;
        r.quote_hash = chk.quote_hash;
        r.expires_at = a.quote_expires_at;
        r.bump = ctx.bumps.reservation;
        r.care_category = a.care_category;
        if categories_on(&ctx.accounts.agent_policy) {
            let ap = &mut ctx.accounts.agent_policy;
            let c = a.care_category as usize;
            ap.category_reserved[c] = ap.category_reserved[c].checked_add(a.amount).ok_or(CareError::Overflow)?;
        }
        let s = &mut ctx.accounts.sponsor;
        s.reserved = s.reserved.checked_add(a.amount).ok_or(CareError::Overflow)?;
        emit!(QuoteReserved { sponsor: sponsor_key, enrollment: enrollment_key, clinic: clinic_key, nonce: a.nonce, amount: a.amount, expires_at: a.quote_expires_at, reserved_total: s.reserved, ts: now });
        Ok(())
    }

    /// Frees a reservation: anyone after the quote expires; before that, the agent (she declined)
    /// or her Care Key. Rent goes back to the agent that paid it.
    pub fn release_reservation(ctx: Context<ReleaseReservation>) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        let r = &ctx.accounts.reservation;
        let who = ctx.accounts.releaser.key();
        require!(now > r.expires_at || who == ctx.accounts.config.agent || who == ctx.accounts.enrollment.care_key, CareError::ReservationLive);
        let (amount, nonce, enrollment, cat) = (r.amount, r.nonce, r.enrollment, r.care_category as usize);
        if let Some(ap) = ctx.accounts.agent_policy.as_mut() {
            if cat < CARE_CATEGORIES { ap.category_reserved[cat] = ap.category_reserved[cat].saturating_sub(amount); }
        }
        let reason = if who == ctx.accounts.enrollment.care_key { RELEASE_DECLINED_BY_HER } else if who == ctx.accounts.config.agent && now <= r.expires_at { RELEASE_DECLINED_VIA_AGENT } else { RELEASE_EXPIRED };
        let s = &mut ctx.accounts.sponsor;
        s.reserved = s.reserved.saturating_sub(amount);
        emit!(ReservationReleased { sponsor: s.key(), enrollment, nonce, amount, reason, reserved_total: s.reserved, ts: now });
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
        let chk = check_quote(ctx.program_id, &sponsor_key, s, &ctx.accounts.agent_policy, &enrollment_key, e, &clinic_key, c, &mint_key, &ixs, now,
            &ReserveArgs { nonce: a.nonce, amount: a.amount, service: a.service, slot_start: a.slot_start, quote_expires_at: a.quote_expires_at, care_category: a.care_category })?;
        let (quote_hash, rolled, new_spent, visits) = (chk.quote_hash, chk.rolled, chk.new_spent, chk.visits);

        // Reservation: consume the one made when the approval card was shown; otherwise (auto-pay)
        // reserve-and-pay atomically, which needs an unpaused pool with enough unreserved funds.
        let reserved_ahead = if let Some(r) = ctx.accounts.reservation.as_ref() {
            require!(r.enrollment == enrollment_key && r.nonce == a.nonce && r.quote_hash == quote_hash && r.amount == a.amount, CareError::ReservationMismatch);
            require!(r.care_category == a.care_category, CareError::CategoryMismatch);
            true
        } else {
            require!(!s.paused, CareError::Paused);
            require!(ctx.accounts.vault.amount.saturating_sub(s.reserved) >= a.amount, CareError::InsufficientAvailable);
            false
        };

        // 5. N1+N3: her Care-Key approval over hash(quote) + share scope, unless auto-pay applies
        let amsg = sig::approval_message(&quote_hash, &a.share_scope_hash, a.approval_valid_until);
        let approval_hash = solana_sha256_hasher::hash(&amsg).to_bytes();
        let approved = a.approval_valid_until >= now && sig::has_signature(&ixs, &e.care_key, &approval_hash)?;
        let auto_ok = e.payments > 0 && a.amount <= e.auto_pay_threshold && a.amount <= ctx.accounts.agent_policy.auto_pay_max && a.share_scope_hash == [0u8; 32];
        if !approved {
            require!(auto_ok, if a.approval_valid_until != 0 { CareError::BadApprovalSig } else { CareError::ApprovalRequired });
        }

        // 6. fee split (hard-capped at 5%); total debit == the signed amount
        let fee = (a.amount as u128 * s.fee_bps as u128 / 10_000) as u64;
        let net = a.amount - fee;

        // 7. move money from the program-owned vault (the only settlement path)
        {
            let vault = &ctx.accounts.vault;
            let auth = s.authority;
            let seeds: &[&[u8]] = &[SPONSOR_SEED, auth.as_ref(), &[s.bump]];
            for (to, amt) in [(ctx.accounts.clinic_ata.to_account_info(), net), (ctx.accounts.fee_ata.to_account_info(), fee)] {
                if amt == 0 { continue; }
                token::transfer(
                    CpiContext::new_with_signer(anchor_spl::token::ID, Transfer { from: vault.to_account_info(), to, authority: ctx.accounts.sponsor.to_account_info() }, &[seeds]),
                    amt,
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

        let ap = &mut ctx.accounts.agent_policy;
        if chk.day_rolled { ap.day_start = now - now.rem_euclid(DAY_SECS); }
        ap.spent_today = chk.new_today;
        if categories_on(ap) {
            let c = a.care_category as usize;
            if reserved_ahead { ap.category_reserved[c] = ap.category_reserved[c].saturating_sub(a.amount); }
            else { require!(ap.category_spent[c].saturating_add(ap.category_reserved[c]).saturating_add(a.amount) <= ap.category_budget[c], CareError::CategoryBudgetExceeded); }
            ap.category_spent[c] = ap.category_spent[c].checked_add(a.amount).ok_or(CareError::Overflow)?;
        }
        // Visits per member per calendar quarter (counter PDA, created on her first paid visit of the quarter)
        require!(a.quarter_id == quarter_id(now), CareError::BadQuarter);
        let q = &mut ctx.accounts.quarter_visits;
        if q.enrollment == Pubkey::default() {
            q.enrollment = enrollment_key;
            q.quarter_id = a.quarter_id;
            q.bump = ctx.bumps.quarter_visits;
        }
        if ap.max_visits_per_quarter > 0 { require!(q.count < ap.max_visits_per_quarter, CareError::QuarterVisitLimit); }
        q.count = q.count.saturating_add(1);

        let s = &mut ctx.accounts.sponsor;
        if reserved_ahead {
            s.reserved = s.reserved.saturating_sub(a.amount);
            emit!(ReservationReleased { sponsor: sponsor_key, enrollment: enrollment_key, nonce: a.nonce, amount: a.amount, reason: RELEASE_PAID, reserved_total: s.reserved, ts: now });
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
            ts: now,
        });
        Ok(())
    }
}

/// Category budgets apply once the sponsor has set at least one.
pub fn categories_on(ap: &AgentPolicy) -> bool { ap.category_budget.iter().any(|b| *b > 0) }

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

pub struct QuoteCheck { pub quote_hash: [u8; 32], pub rolled: bool, pub new_spent: u64, pub visits: u16, pub day_rolled: bool, pub new_today: u64 }

/// Shared by `reserve_quote` and `pay_clinic`: clinic, enrolment, caps, nonce, expiry and the
/// clinic's Ed25519 signature over the exact quote (N1).
#[allow(clippy::too_many_arguments)]
pub fn check_quote(program_id: &Pubkey, sponsor_key: &Pubkey, s: &Sponsor, ap: &AgentPolicy, enrollment_key: &Pubkey, e: &Enrollment, clinic_key: &Pubkey, c: &Clinic, mint_key: &Pubkey, ixs: &AccountInfo, now: i64, a: &ReserveArgs) -> Result<QuoteCheck> {
    require!(a.amount > 0, CareError::ZeroAmount);
    // Policy wallet (sponsor's agent limits)
    require!(a.amount <= ap.per_visit_cap, CareError::OverAgentVisitCap);
    require!((a.service as usize) < SERVICE_CLASSES && ap.categories & (1 << a.service) != 0, CareError::CategoryNotAllowed);
    require!(ap.allowlist_len == 0 || ap.allowlist[..ap.allowlist_len as usize].contains(clinic_key), CareError::ClinicNotAllowlisted);
    if categories_on(ap) {
        let c = a.care_category as usize;
        require!(c < CARE_CATEGORIES && ap.category_budget[c] > 0, CareError::CategoryNotFunded);
    }
    let day_rolled = now >= ap.day_start.saturating_add(DAY_SECS);
    let today = if day_rolled { 0 } else { ap.spent_today };
    let new_today = today.checked_add(a.amount).ok_or(CareError::Overflow)?;
    require!(new_today <= ap.daily_cap, CareError::OverDailyCap);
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
    Ok(QuoteCheck { quote_hash, rolled, new_spent, visits, day_rolled, new_today })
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
    #[account(mut, seeds = [AGENT_POLICY_SEED, sponsor.key().as_ref()], bump = agent_policy.bump)]
    pub agent_policy: Box<Account<'info, AgentPolicy>>,
    #[account(seeds = [ENROLLMENT_SEED, sponsor.key().as_ref(), enrollment.care_key.as_ref()], bump = enrollment.bump)]
    pub enrollment: Box<Account<'info, Enrollment>>,
    #[account(seeds = [CLINIC_SEED, sponsor.key().as_ref(), clinic.quote_key.as_ref()], bump = clinic.bump)]
    pub clinic: Box<Account<'info, Clinic>>,
    /// Her visits counter for this quarter, if it exists yet (lets reserve refuse early).
    #[account(has_one = enrollment)]
    pub quarter_visits: Option<Box<Account<'info, QuarterVisits>>>,
    #[account(init, payer = agent, space = 8 + Reservation::INIT_SPACE, seeds = [RESERVATION_SEED, enrollment.key().as_ref(), &a.nonce.to_le_bytes()], bump)]
    pub reservation: Box<Account<'info, Reservation>>,
    /// CHECK: instructions sysvar (address checked in sig::has_signature).
    #[account(address = anchor_lang::compat::solana_instructions_sysvar::ID)]
    pub instructions: UncheckedAccount<'info>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct SetAgentPolicy<'info> {
    #[account(mut)]
    pub authority: Signer<'info>,
    #[account(seeds = [SPONSOR_SEED, authority.key().as_ref()], bump = sponsor.bump, has_one = authority @ CareError::Unauthorized)]
    pub sponsor: Box<Account<'info, Sponsor>>,
    #[account(init_if_needed, payer = authority, space = 8 + AgentPolicy::INIT_SPACE, seeds = [AGENT_POLICY_SEED, sponsor.key().as_ref()], bump)]
    pub agent_policy: Box<Account<'info, AgentPolicy>>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct PauseClinic<'info> {
    pub signer: Signer<'info>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Box<Account<'info, Config>>,
    #[account(seeds = [SPONSOR_SEED, sponsor.authority.as_ref()], bump = sponsor.bump)]
    pub sponsor: Box<Account<'info, Sponsor>>,
    #[account(mut, seeds = [CLINIC_SEED, sponsor.key().as_ref(), clinic.quote_key.as_ref()], bump = clinic.bump)]
    pub clinic: Box<Account<'info, Clinic>>,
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
    /// Policy wallet, to free the category hold (optional for sponsors without an agent policy).
    #[account(mut, seeds = [AGENT_POLICY_SEED, sponsor.key().as_ref()], bump = agent_policy.bump)]
    pub agent_policy: Option<Box<Account<'info, AgentPolicy>>>,
}

#[derive(Accounts)]
pub struct SetCareLimits<'info> {
    #[account(mut)]
    pub authority: Signer<'info>,
    #[account(seeds = [SPONSOR_SEED, authority.key().as_ref()], bump = sponsor.bump, has_one = authority @ CareError::Unauthorized)]
    pub sponsor: Box<Account<'info, Sponsor>>,
    /// CHECK: AgentPolicy PDA, possibly still v1-sized; owner + seeds checked, grown and re-serialised in the handler.
    #[account(mut, seeds = [AGENT_POLICY_SEED, sponsor.key().as_ref()], bump)]
    pub agent_policy: UncheckedAccount<'info>,
    pub system_program: Program<'info, System>,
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
#[instruction(a: PayArgs)]
pub struct PayClinic<'info> {
    #[account(mut)]
    pub agent: Signer<'info>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump, has_one = agent @ CareError::NotAgent, has_one = mint @ CareError::WrongMint)]
    pub config: Box<Account<'info, Config>>,
    pub mint: Box<Account<'info, Mint>>,
    #[account(mut, seeds = [SPONSOR_SEED, sponsor.authority.as_ref()], bump = sponsor.bump)]
    pub sponsor: Box<Account<'info, Sponsor>>,
    #[account(mut, seeds = [VAULT_SEED, sponsor.key().as_ref()], bump = sponsor.vault_bump)]
    pub vault: Box<Account<'info, TokenAccount>>,
    #[account(mut, seeds = [AGENT_POLICY_SEED, sponsor.key().as_ref()], bump = agent_policy.bump)]
    pub agent_policy: Box<Account<'info, AgentPolicy>>,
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
    #[account(init_if_needed, payer = agent, space = 8 + QuarterVisits::INIT_SPACE,
        seeds = [VISITS_SEED, enrollment.key().as_ref(), &a.quarter_id.to_le_bytes()], bump)]
    pub quarter_visits: Box<Account<'info, QuarterVisits>>,
    pub system_program: Program<'info, System>,
    /// CHECK: instructions sysvar (address checked in sig::has_signature).
    #[account(address = anchor_lang::compat::solana_instructions_sysvar::ID)]
    pub instructions: UncheckedAccount<'info>,
    pub token_program: Program<'info, Token>,
}
