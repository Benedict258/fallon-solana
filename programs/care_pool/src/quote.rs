//! Clinic-signed quote verification via the Ed25519 precompile.
//!
//! The transaction must contain, immediately before `pay_clinic`, an Ed25519SigVerify
//! instruction with exactly one signature whose pubkey/message/signature live inside that
//! same instruction (offsets' instruction index = u16::MAX). The runtime already verified the
//! signature; we check *who* signed and *what* was signed.
use anchor_lang::compat::solana_instructions_sysvar as ix_sysvar;
use anchor_lang::prelude::*;

use crate::error::CareError;

pub const ED25519_PROGRAM_ID: Pubkey = pubkey!("Ed25519SigVerify111111111111111111111111111");
pub const QUOTE_PREFIX: &[u8; 8] = b"FALLONQ1";
pub const QUOTE_LEN: usize = 8 + 32 + 32 + 16 + 8 + 1 + 8; // 105

/// prefix | enrollment | clinic (PDA) | quote_id | amount LE | service | expires_at LE
pub fn quote_message(enrollment: &Pubkey, clinic: &Pubkey, quote_id: &[u8; 16], amount: u64, service: u8, expires_at: i64) -> [u8; QUOTE_LEN] {
    let mut m = [0u8; QUOTE_LEN];
    m[0..8].copy_from_slice(QUOTE_PREFIX);
    m[8..40].copy_from_slice(enrollment.as_ref());
    m[40..72].copy_from_slice(clinic.as_ref());
    m[72..88].copy_from_slice(quote_id);
    m[88..96].copy_from_slice(&amount.to_le_bytes());
    m[96] = service;
    m[97..105].copy_from_slice(&expires_at.to_le_bytes());
    m
}

fn u16_at(d: &[u8], i: usize) -> Result<usize> {
    let b = d.get(i..i + 2).ok_or(CareError::MissingQuoteSignature)?;
    Ok(u16::from_le_bytes([b[0], b[1]]) as usize)
}

pub fn verify_quote_ix(ix_account: &AccountInfo, signer: &Pubkey, expected: &[u8]) -> Result<()> {
    require_keys_eq!(*ix_account.key, ix_sysvar::ID, CareError::MissingQuoteSignature);
    let current = ix_sysvar::load_current_index_checked(ix_account).map_err(|_| CareError::MissingQuoteSignature)?;
    require!(current > 0, CareError::MissingQuoteSignature);
    let ix = ix_sysvar::load_instruction_at_checked((current - 1) as usize, ix_account)
        .map_err(|_| CareError::MissingQuoteSignature)?;
    require_keys_eq!(ix.program_id, ED25519_PROGRAM_ID, CareError::MissingQuoteSignature);
    let d = &ix.data;
    require!(d.len() >= 16 && d[0] == 1, CareError::MissingQuoteSignature);
    let sig_off = u16_at(d, 2)?;
    let sig_ix = u16_at(d, 4)?;
    let pk_off = u16_at(d, 6)?;
    let pk_ix = u16_at(d, 8)?;
    let msg_off = u16_at(d, 10)?;
    let msg_len = u16_at(d, 12)?;
    let msg_ix = u16_at(d, 14)?;
    require!(sig_ix == 0xFFFF && pk_ix == 0xFFFF && msg_ix == 0xFFFF, CareError::MissingQuoteSignature);
    require!(d.len() >= sig_off + 64, CareError::MissingQuoteSignature);
    let pk = d.get(pk_off..pk_off + 32).ok_or(CareError::MissingQuoteSignature)?;
    require!(pk == signer.as_ref(), CareError::QuoteSignerMismatch);
    let msg = d.get(msg_off..msg_off + msg_len).ok_or(CareError::MissingQuoteSignature)?;
    require!(msg == expected, CareError::QuoteMismatch);
    Ok(())
}
