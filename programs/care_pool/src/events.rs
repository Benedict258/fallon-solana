use anchor_lang::prelude::*;

#[event]
pub struct PoolFunded { pub sponsor: Pubkey, pub amount: u64, pub total_funded: u64 }

#[event]
pub struct Enrolled { pub sponsor: Pubkey, pub enrollment: Pubkey }

#[event]
pub struct ConsentUpdated { pub enrollment: Pubkey, pub per_payment_cap: u64, pub period_cap: u64, pub auto_approve_max: u64, pub agent_enabled: bool }

#[event]
pub struct EnrollmentRevoked { pub sponsor: Pubkey, pub enrollment: Pubkey }

#[event]
pub struct ClinicUpdated { pub sponsor: Pubkey, pub clinic: Pubkey, pub active: bool }

/// Note: deliberately carries no beneficiary key and no free text.
#[event]
pub struct CarePaid {
    pub sponsor: Pubkey,
    pub clinic: Pubkey,
    pub amount: u64,
    pub service: u8,
    pub commitment: [u8; 32],
    pub user_approved: bool,
    pub receipt_chain: [u8; 32],
}
