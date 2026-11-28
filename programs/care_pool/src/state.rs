use anchor_lang::prelude::*;

pub const CONFIG_SEED: &[u8] = b"config";
pub const MINT_SEED: &[u8] = b"mint";
pub const SPONSOR_SEED: &[u8] = b"sponsor";
pub const VAULT_SEED: &[u8] = b"vault";
pub const ENROLLMENT_SEED: &[u8] = b"enrollment";
pub const CLINIC_SEED: &[u8] = b"clinic";
pub const TRUST_SEED: &[u8] = b"trust";
pub const RECEIPT_SEED: &[u8] = b"receipt";

/// Service classes. Coarse on purpose: the sponsor only ever sees these four buckets.
pub const SERVICE_CLASSES: usize = 4; // 0 consultation, 1 lab/diagnostics, 2 imaging, 3 medication/supplies
pub const MAX_TEST_MINT: u64 = 50_000 * 1_000_000; // devnet-only faucet cap per call (6 decimals)
pub const MAX_QUOTE_TTL: i64 = 60 * 60; // a clinic quote may be valid for at most 1 hour

#[account]
#[derive(InitSpace)]
pub struct Config {
    pub admin: Pubkey,
    /// Care Navigator agent key. It can only call `pay_clinic`.
    pub agent: Pubkey,
    pub mint: Pubkey,
    pub bump: u8,
    pub mint_bump: u8,
}

#[account]
#[derive(InitSpace)]
pub struct Sponsor {
    pub authority: Pubkey,
    /// Intermediary (e.g. campus health office) allowed to enrol pseudonymous care wallets.
    pub enroller: Pubkey,
    pub name: [u8; 32],
    pub allowed_services: u8,
    pub max_per_payment: u64,
    pub max_per_period: u64,
    pub period_secs: i64,
    pub paused: bool,
    pub total_funded: u64,
    pub total_paid: u64,
    pub payments: u64,
    pub enrolled: u32,
    pub active_enrollments: u32,
    pub clinics: u32,
    pub service_count: [u32; SERVICE_CLASSES],
    pub service_amount: [u64; SERVICE_CLASSES],
    /// Hash chain over salted receipt commitments: chain = sha256(chain || commitment || amount || service).
    pub receipt_chain: [u8; 32],
    pub bump: u8,
    pub vault_bump: u8,
}

#[account]
#[derive(InitSpace)]
pub struct Enrollment {
    pub sponsor: Pubkey,
    /// Pseudonymous care wallet. No name, no health data.
    pub beneficiary: Pubkey,
    pub enrolled_by: Pubkey,
    pub enrolled_at: i64,
    pub expires_at: i64,
    /// Set when the beneficiary signs `accept_enrollment` (on-chain consent record).
    pub accepted: bool,
    /// The beneficiary's live switch for the agent. false = agent cannot pay at all.
    pub agent_enabled: bool,
    /// Set by the sponsor or enroller. Terminal.
    pub revoked: bool,
    pub per_payment_cap: u64,
    pub period_cap: u64,
    /// Payments at or below this amount to an already-trusted clinic may run without her signature.
    pub auto_approve_max: u64,
    pub period_start: i64,
    pub period_spent: u64,
    pub total_spent: u64,
    pub payments: u32,
    pub bump: u8,
}

#[account]
#[derive(InitSpace)]
pub struct Clinic {
    pub sponsor: Pubkey,
    /// Ed25519 key the clinic signs quotes with.
    pub signing_key: Pubkey,
    /// Wallet that receives payouts (its USDC ATA is the only possible destination).
    pub payout: Pubkey,
    pub name: [u8; 32],
    pub services: u8,
    pub active: bool,
    pub verified_until: i64,
    /// Hash of the off-chain verification record (licence lookup etc). Simulated in the hackathon build.
    pub verification_ref: [u8; 32],
    pub bump: u8,
}

#[account]
#[derive(InitSpace)]
pub struct ClinicTrust {
    pub enrollment: Pubkey,
    pub clinic: Pubkey,
    pub trusted: bool,
    pub bump: u8,
}

/// One per used quote: the replay guard and the receipt in one account.
#[account]
#[derive(InitSpace)]
pub struct Receipt {
    pub sponsor: Pubkey,
    pub clinic: Pubkey,
    pub quote_id: [u8; 16],
    pub amount: u64,
    pub service: u8,
    pub paid_at: i64,
    pub commitment: [u8; 32],
    pub user_approved: bool,
    pub bump: u8,
}
