//! care_pool: Fallon's sponsored care wallet.
//!
//! A sponsor (university, NGO, employer) funds a USDC pool. An intermediary enrols pseudonymous
//! care wallets. Each beneficiary signs her own caps. The Care Navigator agent can move money
//! only through `pay_clinic`, only to a sponsor-registered clinic, only for an amount the clinic
//! signed (Ed25519), once per quote, inside her caps, and with her signature when required.
use anchor_lang::prelude::*;
use anchor_spl::associated_token::AssociatedToken;
use anchor_spl::token::{self, Mint, MintTo, Token, TokenAccount, Transfer};

pub mod error;
pub mod events;
pub mod quote;
pub mod state;

use error::CareError;
use events::*;
use state::*;

declare_id!("2WNoY1QVwVgEMMTPkq35tXcY2vz6VwBo62JKWXZ5AY1D");

#[program]
pub mod care_pool {
    use super::*;

    // ───────────────────────── config ─────────────────────────

    pub fn initialize(ctx: Context<Initialize>, agent: Pubkey) -> Result<()> {
        let c = &mut ctx.accounts.config;
        c.admin = ctx.accounts.admin.key();
        c.agent = agent;
        c.mint = ctx.accounts.mint.key();
        c.bump = ctx.bumps.config;
        c.mint_bump = ctx.bumps.mint;
        Ok(())
    }

    pub fn set_agent(ctx: Context<AdminOnly>, agent: Pubkey) -> Result<()> {
        ctx.accounts.config.agent = agent;
        Ok(())
    }

    /// Devnet-only test USDC faucet (the mint is a program PDA; no real value).
    pub fn mint_test_usdc(ctx: Context<MintTestUsdc>, amount: u64) -> Result<()> {
        require!(amount > 0, CareError::ZeroAmount);
        require!(amount <= MAX_TEST_MINT, CareError::FaucetLimit);
        let seeds: &[&[u8]] = &[CONFIG_SEED, &[ctx.accounts.config.bump]];
        token::mint_to(
            CpiContext::new_with_signer(
                anchor_spl::token::ID,
                MintTo {
                    mint: ctx.accounts.mint.to_account_info(),
                    to: ctx.accounts.recipient_ata.to_account_info(),
                    authority: ctx.accounts.config.to_account_info(),
                },
                &[seeds],
            ),
            amount,
        )
    }

    // ───────────────────────── sponsor ─────────────────────────

    pub fn create_sponsor(
        ctx: Context<CreateSponsor>,
        name: [u8; 32],
        enroller: Pubkey,
        allowed_services: u8,
        max_per_payment: u64,
        max_per_period: u64,
        period_secs: i64,
    ) -> Result<()> {
        check_policy(allowed_services, max_per_payment, max_per_period, period_secs)?;
        let s = &mut ctx.accounts.sponsor;
        s.authority = ctx.accounts.authority.key();
        s.enroller = enroller;
        s.name = name;
        s.allowed_services = allowed_services;
        s.max_per_payment = max_per_payment;
        s.max_per_period = max_per_period;
        s.period_secs = period_secs;
        s.bump = ctx.bumps.sponsor;
        s.vault_bump = ctx.bumps.vault;
        Ok(())
    }

    pub fn update_policy(
        ctx: Context<SponsorAdmin>,
        enroller: Pubkey,
        allowed_services: u8,
        max_per_payment: u64,
        max_per_period: u64,
        period_secs: i64,
    ) -> Result<()> {
        check_policy(allowed_services, max_per_payment, max_per_period, period_secs)?;
        let s = &mut ctx.accounts.sponsor;
        s.enroller = enroller;
        s.allowed_services = allowed_services;
        s.max_per_payment = max_per_payment;
        s.max_per_period = max_per_period;
        s.period_secs = period_secs;
        Ok(())
    }

    pub fn set_paused(ctx: Context<SponsorAdmin>, paused: bool) -> Result<()> {
        ctx.accounts.sponsor.paused = paused;
        Ok(())
    }

    /// Anyone may top up a sponsor's pool.
    pub fn fund(ctx: Context<Fund>, amount: u64) -> Result<()> {
        require!(amount > 0, CareError::ZeroAmount);
        token::transfer(
            CpiContext::new(
                anchor_spl::token::ID,
                Transfer {
                    from: ctx.accounts.funder_ata.to_account_info(),
                    to: ctx.accounts.vault.to_account_info(),
                    authority: ctx.accounts.funder.to_account_info(),
                },
            ),
            amount,
        )?;
        let s = &mut ctx.accounts.sponsor;
        s.total_funded = s.total_funded.checked_add(amount).ok_or(CareError::Overflow)?;
        emit!(PoolFunded { sponsor: s.key(), amount, total_funded: s.total_funded });
        Ok(())
    }

    /// Sponsor withdraws unspent funds back to its own token account.
    pub fn withdraw(ctx: Context<Withdraw>, amount: u64) -> Result<()> {
        require!(amount > 0, CareError::ZeroAmount);
        let s = &ctx.accounts.sponsor;
        let auth = s.authority;
        let seeds: &[&[u8]] = &[SPONSOR_SEED, auth.as_ref(), &[s.bump]];
        token::transfer(
            CpiContext::new_with_signer(
                anchor_spl::token::ID,
                Transfer {
                    from: ctx.accounts.vault.to_account_info(),
                    to: ctx.accounts.authority_ata.to_account_info(),
                    authority: ctx.accounts.sponsor.to_account_info(),
                },
                &[seeds],
            ),
            amount,
        )
    }

    // ───────────────────────── clinics ─────────────────────────

    /// Sponsor-signed clinic registry. In the hackathon build the verification behind
    /// `verification_ref` is simulated; the on-chain rule is: only registered, active,
    /// unexpired clinics can ever receive money.
    pub fn register_clinic(
        ctx: Context<RegisterClinic>,
        signing_key: Pubkey,
        payout: Pubkey,
        name: [u8; 32],
        services: u8,
        verified_until: i64,
        verification_ref: [u8; 32],
    ) -> Result<()> {
        require!(services != 0 && services < (1 << SERVICE_CLASSES), CareError::InvalidPolicy);
        let c = &mut ctx.accounts.clinic;
        c.sponsor = ctx.accounts.sponsor.key();
        c.signing_key = signing_key;
        c.payout = payout;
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

    // ───────────────────────── enrolment & consent ─────────────────────────

    /// The intermediary enrols a pseudonymous wallet. The sponsor never needs to know who it is.
    pub fn enroll(ctx: Context<Enroll>, beneficiary: Pubkey, expires_at: i64) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        require!(expires_at > now, CareError::InvalidPolicy);
        let e = &mut ctx.accounts.enrollment;
        e.sponsor = ctx.accounts.sponsor.key();
        e.beneficiary = beneficiary;
        e.enrolled_by = ctx.accounts.enroller.key();
        e.enrolled_at = now;
        e.expires_at = expires_at;
        e.period_start = now;
        e.bump = ctx.bumps.enrollment;
        let s = &mut ctx.accounts.sponsor;
        s.enrolled = s.enrolled.saturating_add(1);
        emit!(Enrolled { sponsor: s.key(), enrollment: e.key() });
        Ok(())
    }

    /// The beneficiary signs her own caps. First call = on-chain consent; later calls change caps.
    pub fn accept_enrollment(
        ctx: Context<BeneficiaryOnly>,
        per_payment_cap: u64,
        period_cap: u64,
        auto_approve_max: u64,
    ) -> Result<()> {
        let s = &mut ctx.accounts.sponsor;
        let e = &mut ctx.accounts.enrollment;
        require!(!e.revoked, CareError::EnrollmentRevoked);
        require!(per_payment_cap > 0 && period_cap >= per_payment_cap, CareError::InvalidPolicy);
        require!(auto_approve_max <= per_payment_cap, CareError::InvalidPolicy);
        require!(
            per_payment_cap <= s.max_per_payment && period_cap <= s.max_per_period,
            CareError::CapsAboveSponsorPolicy
        );
        if !e.accepted {
            s.active_enrollments = s.active_enrollments.saturating_add(1);
        }
        e.accepted = true;
        e.agent_enabled = true;
        e.per_payment_cap = per_payment_cap;
        e.period_cap = period_cap;
        e.auto_approve_max = auto_approve_max;
        emit!(ConsentUpdated { enrollment: e.key(), per_payment_cap, period_cap, auto_approve_max, agent_enabled: true });
        Ok(())
    }

    /// Her live kill-switch for the agent.
    pub fn set_agent_enabled(ctx: Context<BeneficiaryOnly>, enabled: bool) -> Result<()> {
        let e = &mut ctx.accounts.enrollment;
        require!(e.accepted, CareError::NotAccepted);
        e.agent_enabled = enabled;
        emit!(ConsentUpdated {
            enrollment: e.key(),
            per_payment_cap: e.per_payment_cap,
            period_cap: e.period_cap,
            auto_approve_max: e.auto_approve_max,
            agent_enabled: enabled
        });
        Ok(())
    }

    /// Trust (or untrust) a clinic for small auto-approved payments.
    pub fn set_clinic_trust(ctx: Context<SetClinicTrust>, trusted: bool) -> Result<()> {
        let t = &mut ctx.accounts.trust;
        t.enrollment = ctx.accounts.enrollment.key();
        t.clinic = ctx.accounts.clinic.key();
        t.trusted = trusted;
        t.bump = ctx.bumps.trust;
        Ok(())
    }

    /// Sponsor or enroller ends an enrolment (terminal).
    pub fn revoke_enrollment(ctx: Context<RevokeEnrollment>) -> Result<()> {
        let s = &mut ctx.accounts.sponsor;
        let signer = ctx.accounts.signer.key();
        require!(signer == s.authority || signer == s.enroller, CareError::Unauthorized);
        let e = &mut ctx.accounts.enrollment;
        if !e.revoked && e.accepted {
            s.active_enrollments = s.active_enrollments.saturating_sub(1);
        }
        e.revoked = true;
        e.agent_enabled = false;
        emit!(EnrollmentRevoked { sponsor: s.key(), enrollment: e.key() });
        Ok(())
    }

    // ───────────────────────── the agent's only money path ─────────────────────────

    pub fn pay_clinic(
        ctx: Context<PayClinic>,
        quote_id: [u8; 16],
        amount: u64,
        service: u8,
        quote_expires_at: i64,
        commitment: [u8; 32],
    ) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        let sponsor_key = ctx.accounts.sponsor.key();
        let enrollment_key = ctx.accounts.enrollment.key();
        let clinic_key = ctx.accounts.clinic.key();
        require!(amount > 0, CareError::ZeroAmount);
        require!((service as usize) < SERVICE_CLASSES, CareError::ServiceNotCovered);

        // 1. pool
        let s = &ctx.accounts.sponsor;
        require!(!s.paused, CareError::SponsorPaused);
        require!(s.allowed_services & (1 << service) != 0, CareError::ServiceNotCovered);

        // 2. clinic
        let c = &ctx.accounts.clinic;
        require_keys_eq!(c.sponsor, sponsor_key, CareError::ClinicSponsorMismatch);
        require!(c.active, CareError::ClinicInactive);
        require!(c.verified_until > now, CareError::ClinicVerificationExpired);
        require!(c.services & (1 << service) != 0, CareError::ServiceNotCovered);
        require_keys_eq!(ctx.accounts.payout.key(), c.payout, CareError::PayoutMismatch);

        // 3. clinic-signed quote (Ed25519 precompile) + freshness. Replay guard = `receipt` init.
        require!(quote_expires_at > now && quote_expires_at <= now + MAX_QUOTE_TTL, CareError::QuoteExpired);
        let msg = quote::quote_message(&enrollment_key, &clinic_key, &quote_id, amount, service, quote_expires_at);
        quote::verify_quote_ix(&ctx.accounts.instructions.to_account_info(), &c.signing_key, &msg)?;

        // 4. her consent + caps
        let e = &mut ctx.accounts.enrollment;
        require_keys_eq!(e.sponsor, sponsor_key, CareError::Unauthorized);
        require!(!e.revoked, CareError::EnrollmentRevoked);
        require!(e.accepted, CareError::NotAccepted);
        require!(e.agent_enabled, CareError::AgentDisabled);
        require!(e.expires_at > now, CareError::EnrollmentExpired);
        require!(amount <= e.per_payment_cap, CareError::PerPaymentCapExceeded);
        if now >= e.period_start.saturating_add(s.period_secs) {
            e.period_start = now;
            e.period_spent = 0;
        }
        let new_spent = e.period_spent.checked_add(amount).ok_or(CareError::Overflow)?;
        require!(new_spent <= e.period_cap, CareError::PeriodCapExceeded);

        // 5. human in the loop: her signature, unless small payment to a clinic she trusts
        let user_approved = match &ctx.accounts.beneficiary {
            Some(b) => {
                require_keys_eq!(b.key(), e.beneficiary, CareError::Unauthorized);
                true
            }
            None => {
                let trusted = match &ctx.accounts.trust {
                    Some(t) => {
                        require_keys_eq!(t.enrollment, enrollment_key, CareError::InvalidTrust);
                        require_keys_eq!(t.clinic, clinic_key, CareError::InvalidTrust);
                        t.trusted
                    }
                    None => false,
                };
                require!(trusted && amount <= e.auto_approve_max, CareError::ApprovalRequired);
                false
            }
        };

        e.period_spent = new_spent;
        e.total_spent = e.total_spent.checked_add(amount).ok_or(CareError::Overflow)?;
        e.payments = e.payments.saturating_add(1);

        // 6. move money: vault -> clinic payout ATA only
        let auth = s.authority;
        let seeds: &[&[u8]] = &[SPONSOR_SEED, auth.as_ref(), &[s.bump]];
        token::transfer(
            CpiContext::new_with_signer(
                anchor_spl::token::ID,
                Transfer {
                    from: ctx.accounts.vault.to_account_info(),
                    to: ctx.accounts.clinic_ata.to_account_info(),
                    authority: ctx.accounts.sponsor.to_account_info(),
                },
                &[seeds],
            ),
            amount,
        )?;

        // 7. aggregate counters (no identities) + receipt hash chain
        let s = &mut ctx.accounts.sponsor;
        s.total_paid = s.total_paid.checked_add(amount).ok_or(CareError::Overflow)?;
        s.payments = s.payments.saturating_add(1);
        s.service_count[service as usize] = s.service_count[service as usize].saturating_add(1);
        s.service_amount[service as usize] = s.service_amount[service as usize].checked_add(amount).ok_or(CareError::Overflow)?;
        s.receipt_chain = solana_sha256_hasher::hashv(&[&s.receipt_chain, &commitment, &amount.to_le_bytes(), &[service]]).to_bytes();

        let r = &mut ctx.accounts.receipt;
        r.sponsor = sponsor_key;
        r.clinic = clinic_key;
        r.quote_id = quote_id;
        r.amount = amount;
        r.service = service;
        r.paid_at = now;
        r.commitment = commitment;
        r.user_approved = user_approved;
        r.bump = ctx.bumps.receipt;

        emit!(CarePaid { sponsor: sponsor_key, clinic: clinic_key, amount, service, commitment, user_approved, receipt_chain: s.receipt_chain });
        Ok(())
    }
}

fn check_policy(allowed: u8, per_payment: u64, per_period: u64, period_secs: i64) -> Result<()> {
    require!(allowed != 0 && allowed < (1 << SERVICE_CLASSES), CareError::InvalidPolicy);
    require!(per_payment > 0 && per_period >= per_payment, CareError::InvalidPolicy);
    require!(period_secs >= 60, CareError::InvalidPolicy);
    Ok(())
}

// ───────────────────────── account contexts ─────────────────────────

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
    pub sponsor: Account<'info, Sponsor>,
    #[account(init, payer = authority, seeds = [VAULT_SEED, sponsor.key().as_ref()], bump, token::mint = mint, token::authority = sponsor)]
    pub vault: Account<'info, TokenAccount>,
    pub token_program: Program<'info, Token>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct SponsorAdmin<'info> {
    pub authority: Signer<'info>,
    #[account(mut, seeds = [SPONSOR_SEED, authority.key().as_ref()], bump = sponsor.bump, has_one = authority @ CareError::Unauthorized)]
    pub sponsor: Account<'info, Sponsor>,
}

#[derive(Accounts)]
pub struct Fund<'info> {
    pub funder: Signer<'info>,
    #[account(mut, token::mint = sponsor_mint(&vault), token::authority = funder)]
    pub funder_ata: Account<'info, TokenAccount>,
    #[account(mut, seeds = [SPONSOR_SEED, sponsor.authority.as_ref()], bump = sponsor.bump)]
    pub sponsor: Account<'info, Sponsor>,
    #[account(mut, seeds = [VAULT_SEED, sponsor.key().as_ref()], bump = sponsor.vault_bump)]
    pub vault: Account<'info, TokenAccount>,
    pub token_program: Program<'info, Token>,
}

fn sponsor_mint(vault: &Account<TokenAccount>) -> Pubkey {
    vault.mint
}

#[derive(Accounts)]
pub struct Withdraw<'info> {
    pub authority: Signer<'info>,
    #[account(seeds = [SPONSOR_SEED, authority.key().as_ref()], bump = sponsor.bump, has_one = authority @ CareError::Unauthorized)]
    pub sponsor: Account<'info, Sponsor>,
    #[account(mut, seeds = [VAULT_SEED, sponsor.key().as_ref()], bump = sponsor.vault_bump)]
    pub vault: Account<'info, TokenAccount>,
    #[account(mut, token::mint = vault.mint, token::authority = authority)]
    pub authority_ata: Account<'info, TokenAccount>,
    pub token_program: Program<'info, Token>,
}

#[derive(Accounts)]
#[instruction(signing_key: Pubkey)]
pub struct RegisterClinic<'info> {
    #[account(mut)]
    pub authority: Signer<'info>,
    #[account(mut, seeds = [SPONSOR_SEED, authority.key().as_ref()], bump = sponsor.bump, has_one = authority @ CareError::Unauthorized)]
    pub sponsor: Account<'info, Sponsor>,
    #[account(init, payer = authority, space = 8 + Clinic::INIT_SPACE, seeds = [CLINIC_SEED, sponsor.key().as_ref(), signing_key.as_ref()], bump)]
    pub clinic: Account<'info, Clinic>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct ClinicAdmin<'info> {
    pub authority: Signer<'info>,
    #[account(seeds = [SPONSOR_SEED, authority.key().as_ref()], bump = sponsor.bump, has_one = authority @ CareError::Unauthorized)]
    pub sponsor: Account<'info, Sponsor>,
    #[account(mut, seeds = [CLINIC_SEED, sponsor.key().as_ref(), clinic.signing_key.as_ref()], bump = clinic.bump)]
    pub clinic: Account<'info, Clinic>,
}

#[derive(Accounts)]
#[instruction(beneficiary: Pubkey)]
pub struct Enroll<'info> {
    #[account(mut)]
    pub enroller: Signer<'info>,
    #[account(mut, seeds = [SPONSOR_SEED, sponsor.authority.as_ref()], bump = sponsor.bump, has_one = enroller @ CareError::Unauthorized)]
    pub sponsor: Account<'info, Sponsor>,
    #[account(init, payer = enroller, space = 8 + Enrollment::INIT_SPACE, seeds = [ENROLLMENT_SEED, sponsor.key().as_ref(), beneficiary.as_ref()], bump)]
    pub enrollment: Account<'info, Enrollment>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct BeneficiaryOnly<'info> {
    pub beneficiary: Signer<'info>,
    #[account(mut, seeds = [SPONSOR_SEED, sponsor.authority.as_ref()], bump = sponsor.bump)]
    pub sponsor: Account<'info, Sponsor>,
    #[account(mut, seeds = [ENROLLMENT_SEED, sponsor.key().as_ref(), beneficiary.key().as_ref()], bump = enrollment.bump, has_one = beneficiary @ CareError::Unauthorized)]
    pub enrollment: Account<'info, Enrollment>,
}

#[derive(Accounts)]
pub struct SetClinicTrust<'info> {
    /// Fee payer (may be the agent relaying her signed transaction).
    #[account(mut)]
    pub payer: Signer<'info>,
    pub beneficiary: Signer<'info>,
    #[account(seeds = [ENROLLMENT_SEED, enrollment.sponsor.as_ref(), beneficiary.key().as_ref()], bump = enrollment.bump, has_one = beneficiary @ CareError::Unauthorized)]
    pub enrollment: Account<'info, Enrollment>,
    #[account(constraint = clinic.sponsor == enrollment.sponsor @ CareError::ClinicSponsorMismatch)]
    pub clinic: Account<'info, Clinic>,
    #[account(init_if_needed, payer = payer, space = 8 + ClinicTrust::INIT_SPACE, seeds = [TRUST_SEED, enrollment.key().as_ref(), clinic.key().as_ref()], bump)]
    pub trust: Account<'info, ClinicTrust>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct RevokeEnrollment<'info> {
    pub signer: Signer<'info>,
    #[account(mut, seeds = [SPONSOR_SEED, sponsor.authority.as_ref()], bump = sponsor.bump)]
    pub sponsor: Account<'info, Sponsor>,
    #[account(mut, seeds = [ENROLLMENT_SEED, sponsor.key().as_ref(), enrollment.beneficiary.as_ref()], bump = enrollment.bump)]
    pub enrollment: Account<'info, Enrollment>,
}

#[derive(Accounts)]
#[instruction(quote_id: [u8; 16])]
pub struct PayClinic<'info> {
    #[account(mut)]
    pub agent: Signer<'info>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump, has_one = agent @ CareError::NotAgent, has_one = mint)]
    pub config: Account<'info, Config>,
    pub mint: Account<'info, Mint>,
    #[account(mut, seeds = [SPONSOR_SEED, sponsor.authority.as_ref()], bump = sponsor.bump)]
    pub sponsor: Account<'info, Sponsor>,
    #[account(mut, seeds = [VAULT_SEED, sponsor.key().as_ref()], bump = sponsor.vault_bump)]
    pub vault: Account<'info, TokenAccount>,
    #[account(mut, seeds = [ENROLLMENT_SEED, sponsor.key().as_ref(), enrollment.beneficiary.as_ref()], bump = enrollment.bump)]
    pub enrollment: Account<'info, Enrollment>,
    #[account(seeds = [CLINIC_SEED, sponsor.key().as_ref(), clinic.signing_key.as_ref()], bump = clinic.bump)]
    pub clinic: Account<'info, Clinic>,
    /// CHECK: must equal clinic.payout (checked in handler).
    pub payout: UncheckedAccount<'info>,
    #[account(init_if_needed, payer = agent, associated_token::mint = mint, associated_token::authority = payout)]
    pub clinic_ata: Account<'info, TokenAccount>,
    /// Replay guard: a quote id can be paid once per clinic.
    #[account(init, payer = agent, space = 8 + Receipt::INIT_SPACE, seeds = [RECEIPT_SEED, clinic.key().as_ref(), quote_id.as_ref()], bump)]
    pub receipt: Account<'info, Receipt>,
    #[account(seeds = [TRUST_SEED, enrollment.key().as_ref(), clinic.key().as_ref()], bump = trust.bump)]
    pub trust: Option<Account<'info, ClinicTrust>>,
    pub beneficiary: Option<Signer<'info>>,
    /// CHECK: instructions sysvar (address checked in quote::verify_quote_ix).
    pub instructions: UncheckedAccount<'info>,
    pub token_program: Program<'info, Token>,
    pub associated_token_program: Program<'info, AssociatedToken>,
    pub system_program: Program<'info, System>,
}
