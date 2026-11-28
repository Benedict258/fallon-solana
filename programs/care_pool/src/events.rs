use anchor_lang::prelude::*;

#[event]
pub struct PoolFunded { pub sponsor: Pubkey, pub funder: Pubkey, pub amount: u64, pub total_funded: u64, pub ts: i64 }

#[event]
pub struct PoolPaused { pub sponsor: Pubkey, pub paused: bool, pub ts: i64 }

#[event]
pub struct Enrolled { pub sponsor: Pubkey, pub enrollment: Pubkey }

#[event]
pub struct PolicySet { pub enrollment: Pubkey, pub policy_nonce: u64, pub per_visit_cap: u64, pub period_cap: u64, pub auto_pay_threshold: u64, pub max_visits_per_period: u16, pub consent_bits: u8 }

#[event]
pub struct EnrollmentRevoked { pub sponsor: Pubkey, pub enrollment: Pubkey, pub by_beneficiary: bool }

#[event]
pub struct ClinicUpdated { pub sponsor: Pubkey, pub clinic: Pubkey, pub active: bool }

/// The audit agent (or sponsor) paused a clinic. Moves no money.
#[event]
pub struct ClinicPaused { pub sponsor: Pubkey, pub clinic: Pubkey, pub by_agent: bool, pub reason: u8, pub ts: i64 }

#[event]
pub struct AgentPolicySet { pub sponsor: Pubkey, pub per_visit_cap: u64, pub daily_cap: u64, pub auto_pay_max: u64, pub categories: u8, pub allowlist_len: u8, pub ts: i64 }

#[event]
pub struct CareLimitsSet { pub sponsor: Pubkey, pub max_visits_per_quarter: u16, pub category_budget: [u64; 3], pub ts: i64 }

/// One per payment. Carries no free text and no health data.
#[event]
pub struct PaymentReceipt {
    pub sponsor: Pubkey,
    pub enrollment: Pubkey,
    pub clinic: Pubkey,
    pub nonce: u64,
    pub amount: u64,
    pub fee: u64,
    pub service: u8,
    pub slot_start: i64,
    pub share_scope_hash: [u8; 32],
    pub decision_digest: [u8; 32],
    pub user_approved: bool,
    pub leaf: [u8; 32],
    pub leaf_index: u32,
    pub receipts_root: [u8; 32],
    pub ts: i64,
}

#[event]
pub struct QuoteReserved { pub sponsor: Pubkey, pub enrollment: Pubkey, pub clinic: Pubkey, pub nonce: u64, pub amount: u64, pub expires_at: i64, pub reserved_total: u64, pub ts: i64 }

#[event]
pub struct ReservationReleased { pub sponsor: Pubkey, pub enrollment: Pubkey, pub nonce: u64, pub amount: u64, pub reason: u8, pub reserved_total: u64, pub ts: i64 }

pub const RELEASE_PAID: u8 = 0;
pub const RELEASE_EXPIRED: u8 = 1;
pub const RELEASE_DECLINED_VIA_AGENT: u8 = 2;
pub const RELEASE_DECLINED_BY_HER: u8 = 3;
