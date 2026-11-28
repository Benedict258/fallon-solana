//! Append-only incremental Merkle tree (depth 16) over salted receipt leaves.
//! Lets her prove one receipt to an auditor without revealing the others.
use crate::state::MERKLE_DEPTH;

pub fn h2(a: &[u8; 32], b: &[u8; 32]) -> [u8; 32] {
    solana_sha256_hasher::hashv(&[&[1u8], a, b]).to_bytes()
}

/// Appends `leaf` at index `count`; updates `frontier`; returns the new root.
pub fn append(frontier: &mut [[u8; 32]; MERKLE_DEPTH], count: u32, leaf: [u8; 32]) -> [u8; 32] {
    let mut idx = count;
    let mut node = leaf;
    let mut zero = [0u8; 32];
    for f in frontier.iter_mut() {
        if idx & 1 == 0 {
            *f = node;
            node = h2(&node, &zero);
        } else {
            node = h2(f, &node);
        }
        zero = h2(&zero, &zero);
        idx >>= 1;
    }
    node
}
