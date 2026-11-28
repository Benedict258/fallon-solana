use anchor_lang::prelude::*;

pub const CONFIG_SEED: &[u8] = b"config";
pub const MINT_SEED: &[u8] = b"mint";
pub const SPONSOR_SEED: &[u8] = b"sponsor";
pub const VAULT_SEED: &[u8] = b"vault";
pub const POOL_SEED: &[u8] = b"pool";
pub const ENROLLMENT_SEED: &[u8] = b"enrollment";
pub const CLINIC_SEED: &[u8] = b"clinic";
pub const RESERVATION_SEED: &[u8] = b"res";
pub const AGENT_POLICY_SEED: &[u8] = b"agent_policy";
pub const VISITS_SEED: &[u8] = b"visits";
/// Sponsor-chosen care categories with their own budgets: 0 menstrual health, 1 maternal & postnatal, 2 contraception.
pub const CARE_CATEGORIES: usize = 3;
/// Size of an AgentPolicy written before the care limits (v1); `set_care_limits` grows it in place.
pub const AGENT_POLICY_V1_LEN: usize = 8 + 32 + 8 + 8 + 8 + 1 + 32 * MAX_ALLOWLIST + 1 + 8 + 8 + 1;
pub const MAX_ALLOWLIST: usize = 8;
pub const DAY_SECS: i64 = 86_400;

/// Coarse service classes. The sponsor only ever sees these four buckets.
/// 0 consultation, 1 lab test / ultrasound, 2 follow-up, 3 medication & supplies
pub const SERVICE_CLASSES: usize = 4;
pub const MAX_TEST_MINT: u64 = 50_000 * 1_000_000;
pub const MAX_QUOTE_TTL: i64 = 60 * 60;
pub const MAX_FEE_BPS: u16 = 500; // hard cap: 5%
pub const MERKLE_DEPTH: usize = 16;

pub const FUNDING_VAULT: u8 = 0;
pub const FUNDING_DELEGATION: u8 = 1;

pub const CONSENT_AGENT: u8 = 1 << 0; // agent may pay on her behalf
pub const CONSENT_SHARE: u8 = 1 << 1; // she allows scoped summary sharing with paid clinics

pub const STATUS_PENDING: u8 = 0;
pub const STATUS_ACTIVE: u8 = 1;
pub const STATUS_REVOKED: u8 = 2;

#[account]
#[derive(InitSpace)]
pub struct Config {
    pub admin: Pubkey,
    /// Care Navigator agent key. Its only money instruction is `pay_clinic`.
    pub agent: Pubkey,
    pub mint: Pubkey,
    pub fee_treasury: Pubkey,
    pub bump: u8,
    pub mint_bump: u8,
}

#[account]
#[derive(InitSpace)]
pub struct Sponsor {
    pub authority: Pubkey,
    /// Intermediary (campus health office, NGO field team) that enrols pseudonymous Care Keys.
    pub intermediary: Pubkey,
    pub name: [u8; 32],
    pub allowed_services: u8,
    pub max_per_visit: u64,
    pub max_per_period: u64,
    pub max_visits_per_period: u16,
    pub period_secs: i64,
    pub fee_bps: u16,
    pub funding_mode: u8,
    /// Sum of live per-visit reservations (quotes shown for approval / being paid). Returns to available on pay/expiry/decline.
    pub reserved: u64,
    pub paused: bool,
    pub total_funded: u64,
    pub total_paid: u64,
    pub total_fees: u64,
    pub payments: u64,
    pub enrolled: u32,
    pub active_enrollments: u32,
    pub clinics: u32,
    pub service_count: [u32; SERVICE_CLASSES],
    pub service_amount: [u64; SERVICE_CLASSES],
    /// Incremental Merkle tree of salted receipt leaves (depth 16).
    pub leaf_count: u32,
    pub frontier: [[u8; 32]; MERKLE_DEPTH],
    pub receipts_root: [u8; 32],
    pub bump: u8,
    pub vault_bump: u8,
    pub pool_bump: u8,
}

#[account]
#[derive(InitSpace)]
pub struct Enrollment {
    pub sponsor: Pubkey,
    /// Device-held Ed25519 key. No SOL, not linked to any login wallet. Pseudonymous.
    pub care_key: Pubkey,
    pub intermediary: Pubkey,
    pub enrolled_at: i64,
    pub expires_at: i64,
    pub status: u8,
    pub consent_bits: u8,
    pub per_visit_cap: u64,
    pub period_cap: u64,
    pub auto_pay_threshold: u64,
    pub max_visits_per_period: u16,
    pub period_start: i64,
    pub spent_in_period: u64,
    pub visits_in_period: u16,
    pub total_spent: u64,
    pub payments: u32,
    /// Replay guard: a quote must carry exactly this nonce. No per-quote rent.
    pub next_nonce: u64,
    pub policy_nonce: u64,
    pub bump: u8,
}

#[account]
#[derive(InitSpace)]
pub struct Clinic {
    pub sponsor: Pubkey,
    /// Ed25519 key the clinic signs quotes with.
    pub quote_key: Pubkey,
    /// Payout wallet (e.g. a Pollar-managed wallet) and its token account: the only possible destination.
    pub payout: Pubkey,
    pub payee_ata: Pubkey,
    pub name: [u8; 32],
    pub services: u8,
    pub active: bool,
    pub verified_until: i64,
    /// Hash of the off-chain verification record. Simulated in the hackathon build.
    pub verification_ref: [u8; 32],
    pub bump: u8,
}

/// A per-visit hold on vault funds: created when the agent accepts a clinic-signed quote (before
/// the approval card is shown), consumed by `pay_clinic`, or released after the quote expires /
/// she declines. PDA ["res", enrollment, nonce].
#[account]
#[derive(InitSpace)]
pub struct Reservation {
    pub sponsor: Pubkey,
    pub enrollment: Pubkey,
    pub clinic: Pubkey,
    pub nonce: u64,
    pub amount: u64,
    pub quote_hash: [u8; 32],
    pub expires_at: i64,
    pub bump: u8,
    pub care_category: u8,
}

/// Policy wallet: the sponsor's hard limits on what the agent key may pay, enforced on chain by
/// `reserve_quote` and `pay_clinic`. PDA ["agent_policy", sponsor].
#[account]
#[derive(InitSpace)]
pub struct AgentPolicy {
    pub sponsor: Pubkey,
    /// Max the agent may pay for one visit (on top of her own per-visit cap).
    pub per_visit_cap: u64,
    /// Max the agent may pay across all women per rolling UTC-day window.
    pub daily_cap: u64,
    /// Above this the agent must have her approval signature, even if her own threshold is higher.
    pub auto_pay_max: u64,
    /// Care categories (service-class bitmask) the agent may pay for.
    pub categories: u8,
    /// If non-empty, the agent may only pay these clinic accounts.
    pub allowlist: [Pubkey; MAX_ALLOWLIST],
    pub allowlist_len: u8,
    pub day_start: i64,
    pub spent_today: u64,
    pub bump: u8,
    // ── v2 care limits (appended; v1 accounts are grown by `set_care_limits`) ──
    /// Max paid visits per member per calendar quarter (UTC). 0 = no quarterly limit.
    pub max_visits_per_quarter: u16,
    /// Per care-category budget in token base units. All zero = categories not enforced.
    pub category_budget: [u64; CARE_CATEGORIES],
    pub category_spent: [u64; CARE_CATEGORIES],
    /// Held by live reservations, so two approval cards cannot both claim the last of a budget.
    pub category_reserved: [u64; CARE_CATEGORIES],
}

/// Paid visits for one member in one calendar quarter. PDA ["visits", enrollment, quarter_id LE],
/// quarter_id = year * 4 + (month - 1) / 3 (UTC). Holds a count only: no clinic, no service.
#[account]
#[derive(InitSpace)]
pub struct QuarterVisits {
    pub enrollment: Pubkey,
    pub quarter_id: u32,
    pub count: u16,
    pub bump: u8,
}

/// Calendar quarter id for a unix timestamp (UTC), matching sdk `quarterId()`.
pub fn quarter_id(ts: i64) -> u32 {
    // Howard Hinnant's civil_from_days
    let z = ts.div_euclid(DAY_SECS) + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let y = yoe + era * 400 + if m <= 2 { 1 } else { 0 };
    (y * 4 + (m - 1) / 3) as u32
}
