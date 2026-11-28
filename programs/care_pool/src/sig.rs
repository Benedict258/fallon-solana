//! Ed25519 precompile introspection and the canonical signed messages.
//!
//! The runtime verifies every Ed25519SigVerify instruction in the transaction before our program
//! runs. We then read those instructions from the Instructions sysvar and check *who* signed
//! *which exact bytes*. Only self-contained entries (all offsets point into the same instruction,
//! index u16::MAX) are accepted.
use anchor_lang::compat::solana_instructions_sysvar as ix_sysvar;
use anchor_lang::prelude::*;

pub const ED25519_PROGRAM_ID: Pubkey = pubkey!("Ed25519SigVerify111111111111111111111111111");
pub const QUOTE_DOMAIN: &[u8; 15] = b"FALLON-QUOTE-V1";
pub const APPROVE_DOMAIN: &[u8; 17] = b"FALLON-APPROVE-V1";
pub const QUOTE_LEN: usize = 15 + 32 * 6 + 8 + 8 + 1 + 8 + 8; // 240
pub const APPROVE_LEN: usize = 17 + 32 + 32 + 8; // 89

pub struct QuoteFields<'a> {
    pub program_id: &'a Pubkey,
    pub sponsor: &'a Pubkey,
    pub enrollment: &'a Pubkey,
    pub nonce: u64,
    pub clinic: &'a Pubkey,
    pub payee_ata: &'a Pubkey,
    pub mint: &'a Pubkey,
    pub amount: u64,
    pub service: u8,
    pub slot_start: i64,
    pub expires_at: i64,
}

/// domain | program_id | sponsor | enrollment | nonce | clinic | payee_ata | mint | amount | service | slot_start | expires_at
pub fn quote_message(q: &QuoteFields) -> Vec<u8> {
    let mut m = Vec::with_capacity(QUOTE_LEN);
    m.extend_from_slice(QUOTE_DOMAIN);
    m.extend_from_slice(q.program_id.as_ref());
    m.extend_from_slice(q.sponsor.as_ref());
    m.extend_from_slice(q.enrollment.as_ref());
    m.extend_from_slice(&q.nonce.to_le_bytes());
    m.extend_from_slice(q.clinic.as_ref());
    m.extend_from_slice(q.payee_ata.as_ref());
    m.extend_from_slice(q.mint.as_ref());
    m.extend_from_slice(&q.amount.to_le_bytes());
    m.push(q.service);
    m.extend_from_slice(&q.slot_start.to_le_bytes());
    m.extend_from_slice(&q.expires_at.to_le_bytes());
    m
}

/// domain | sha256(quote message) | share_scope_hash | valid_until
pub fn approval_message(quote_hash: &[u8; 32], share_scope_hash: &[u8; 32], valid_until: i64) -> Vec<u8> {
    let mut m = Vec::with_capacity(APPROVE_LEN);
    m.extend_from_slice(APPROVE_DOMAIN);
    m.extend_from_slice(quote_hash);
    m.extend_from_slice(share_scope_hash);
    m.extend_from_slice(&valid_until.to_le_bytes());
    m
}

fn u16_at(d: &[u8], i: usize) -> Option<usize> {
    d.get(i..i + 2).map(|b| u16::from_le_bytes([b[0], b[1]]) as usize)
}

/// True if any Ed25519SigVerify instruction before this one contains a self-contained entry
/// where `signer` signed exactly `msg`.
pub fn has_signature(ix_account: &AccountInfo, signer: &Pubkey, msg: &[u8]) -> Result<bool> {
    if *ix_account.key != ix_sysvar::ID {
        return Ok(false);
    }
    let current = ix_sysvar::load_current_index_checked(ix_account)? as usize;
    for i in 0..current {
        let ix = ix_sysvar::load_instruction_at_checked(i, ix_account)?;
        if ix.program_id != ED25519_PROGRAM_ID {
            continue;
        }
        let d = &ix.data;
        let n = *d.first().unwrap_or(&0) as usize;
        for k in 0..n {
            let base = 2 + k * 14;
            let (Some(sig_off), Some(sig_ix), Some(pk_off), Some(pk_ix), Some(msg_off), Some(msg_len), Some(msg_ix)) = (
                u16_at(d, base),
                u16_at(d, base + 2),
                u16_at(d, base + 4),
                u16_at(d, base + 6),
                u16_at(d, base + 8),
                u16_at(d, base + 10),
                u16_at(d, base + 12),
            ) else {
                break;
            };
            if sig_ix != 0xFFFF || pk_ix != 0xFFFF || msg_ix != 0xFFFF || d.len() < sig_off + 64 {
                continue;
            }
            let (Some(pk), Some(m)) = (d.get(pk_off..pk_off + 32), d.get(msg_off..msg_off + msg_len)) else { continue };
            if pk == signer.as_ref() && m == msg {
                return Ok(true);
            }
        }
    }
    Ok(false)
}
