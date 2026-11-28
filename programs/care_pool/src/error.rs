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
    #[msg("Sponsor pool is paused")]
    SponsorPaused,
    #[msg("Enrollment has not been accepted by the beneficiary")]
    NotAccepted,
    #[msg("Enrollment revoked")]
    EnrollmentRevoked,
    #[msg("Beneficiary has switched the agent off")]
    AgentDisabled,
    #[msg("Enrollment expired")]
    EnrollmentExpired,
    #[msg("Caps exceed the sponsor policy")]
    CapsAboveSponsorPolicy,
    #[msg("Clinic is revoked or inactive")]
    ClinicInactive,
    #[msg("Clinic verification expired")]
    ClinicVerificationExpired,
    #[msg("Clinic does not belong to this sponsor")]
    ClinicSponsorMismatch,
    #[msg("Service not offered by clinic or not covered by sponsor")]
    ServiceNotCovered,
    #[msg("Payment exceeds the per-payment cap")]
    PerPaymentCapExceeded,
    #[msg("Payment exceeds the remaining cap for this period")]
    PeriodCapExceeded,
    #[msg("Beneficiary approval required (first payment to this clinic or above auto-approve threshold)")]
    ApprovalRequired,
    #[msg("Missing or malformed Ed25519 quote signature instruction")]
    MissingQuoteSignature,
    #[msg("Quote was not signed by the clinic's registered key")]
    QuoteSignerMismatch,
    #[msg("Quote contents do not match the payment")]
    QuoteMismatch,
    #[msg("Quote expired or expiry too far in the future")]
    QuoteExpired,
    #[msg("Payout account does not match the clinic")]
    PayoutMismatch,
    #[msg("Invalid trust account")]
    InvalidTrust,
    #[msg("Math overflow")]
    Overflow,
}
