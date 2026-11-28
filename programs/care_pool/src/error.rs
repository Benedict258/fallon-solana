use anchor_lang::prelude::*;

#[error_code]
pub enum CareError {
    #[msg("Only the configured Care Navigator agent may call this")]
    NotAgent,
    #[msg("Not authorised")]
    Unauthorized,
    #[msg("Amount must be greater than zero")]
    ZeroAmount,
    #[msg("Test faucet amount too large")]
    FaucetLimit,
    #[msg("Invalid policy values")]
    InvalidPolicy,
    #[msg("Platform fee above the 5% hard cap")]
    FeeTooHigh,
    #[msg("Sponsor pool is paused")]
    Paused,
    #[msg("Enrollment not active (no policy signed yet)")]
    NotActive,
    #[msg("Enrollment revoked")]
    Revoked,
    #[msg("She has not consented to agent payments")]
    AgentNotConsented,
    #[msg("Enrollment expired")]
    EnrollmentExpired,
    #[msg("Policy nonce must increase")]
    StalePolicy,
    #[msg("Caps exceed the sponsor policy")]
    CapsAboveSponsorPolicy,
    #[msg("Clinic is revoked or inactive")]
    ClinicInactive,
    #[msg("Clinic verification expired")]
    AttestationInvalid,
    #[msg("Clinic does not belong to this sponsor")]
    ClinicSponsorMismatch,
    #[msg("Service not offered by clinic or not covered by sponsor")]
    ServiceNotCovered,
    #[msg("Payment exceeds the per-visit cap")]
    OverVisitCap,
    #[msg("Payment exceeds the remaining cap for this period")]
    OverPeriodCap,
    #[msg("Visit limit for this period reached")]
    VisitLimit,
    #[msg("Approval from her Care Key required (first payment, or above her auto-pay threshold)")]
    ApprovalRequired,
    #[msg("No valid clinic signature over this quote")]
    BadQuoteSig,
    #[msg("Approval signature missing, wrong or expired")]
    BadApprovalSig,
    #[msg("Quote nonce does not match the enrollment's next nonce")]
    BadNonce,
    #[msg("Quote expired or expiry too far in the future")]
    QuoteExpired,
    #[msg("Payout account does not match the clinic")]
    WrongPayee,
    #[msg("Wrong mint")]
    WrongMint,
    #[msg("Wrong funding accounts for this sponsor's funding mode")]
    WrongFundingAccounts,
    #[msg("Not enough available (unreserved) funds in the sponsor pool")]
    InsufficientAvailable,
    #[msg("Reservation does not match this quote")]
    ReservationMismatch,
    #[msg("Reservation still live; only the agent or her Care Key can release it before expiry")]
    ReservationLive,
    #[msg("Above the sponsor's agent per-visit cap")]
    OverAgentVisitCap,
    #[msg("Above the sponsor's agent daily cap")]
    OverDailyCap,
    #[msg("Clinic is not on the sponsor's agent allowlist")]
    ClinicNotAllowlisted,
    #[msg("Care category not allowed by the sponsor's agent policy")]
    CategoryNotAllowed,
    #[msg("Allowlist too long")]
    AllowlistTooLong,
    #[msg("Only available for vault-funded sponsors")]
    VaultModeOnly,
    #[msg("This care category has no budget from the sponsor")]
    CategoryNotFunded,
    #[msg("This care category's budget is used up")]
    CategoryBudgetExceeded,
    #[msg("Member has reached the sponsor's visits-per-quarter limit")]
    QuarterVisitLimit,
    #[msg("Quarter id does not match the current calendar quarter")]
    BadQuarter,
    #[msg("Reservation was made under a different care category")]
    CategoryMismatch,
    #[msg("Math overflow")]
    Overflow,
}
