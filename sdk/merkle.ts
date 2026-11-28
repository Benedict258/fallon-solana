/** Mirror of programs/care_pool/src/merkle.rs + leaf hashing, for /verify proofs. */
import { sha256 } from "@noble/hashes/sha256";
import { PublicKey } from "@solana/web3.js";
import { Buffer } from "buffer";

export const MERKLE_DEPTH = 16;
const h2 = (a: Uint8Array, b: Uint8Array): Buffer => Buffer.from(sha256(Buffer.concat([Buffer.from([1]), a, b])));

export function receiptLeaf(o: { commitment: Uint8Array; clinic: string; amount: string | bigint; service: number; slotStart: number; shareScopeHash: string }): Buffer {
  const amt = Buffer.alloc(8); amt.writeBigUInt64LE(BigInt(o.amount));
  const slot = Buffer.alloc(8); slot.writeBigInt64LE(BigInt(o.slotStart));
  return Buffer.from(sha256(Buffer.concat([Buffer.from([0]), Buffer.from(o.commitment), new PublicKey(o.clinic).toBuffer(), amt, Buffer.from([o.service]), slot, Buffer.from(o.shareScopeHash, "hex")])));
}

function zeros(): Buffer[] {
  const z: Buffer[] = [Buffer.alloc(32) as Buffer];
  for (let i = 0; i < MERKLE_DEPTH; i++) z.push(h2(z[i], z[i]));
  return z;
}

export function rootOf(leaves: Uint8Array[]): string {
  const z = zeros();
  let level: Buffer[] = leaves.map((l) => Buffer.from(l) as Buffer);
  for (let d = 0; d < MERKLE_DEPTH; d++) {
    const next: Buffer[] = [];
    for (let i = 0; i < Math.max(level.length, 1); i += 2) next.push(h2(level[i] ?? z[d], level[i + 1] ?? z[d]));
    level = next;
  }
  return level[0].toString("hex");
}

export function proofOf(leaves: Uint8Array[], index: number): string[] {
  const z = zeros();
  let level: Buffer[] = leaves.map((l) => Buffer.from(l) as Buffer);
  let idx = index;
  const proof: string[] = [];
  for (let d = 0; d < MERKLE_DEPTH; d++) {
    const sib = idx ^ 1;
    proof.push((level[sib] ?? z[d]).toString("hex"));
    const next: Buffer[] = [];
    for (let i = 0; i < Math.max(level.length, 1); i += 2) next.push(h2(level[i] ?? z[d], level[i + 1] ?? z[d]));
    level = next;
    idx >>= 1;
  }
  return proof;
}

export function verifyProof(leafHex: string, index: number, proof: string[], rootHex: string): boolean {
  let node: Buffer = Buffer.from(leafHex, "hex");
  let idx = index;
  for (const p of proof) {
    const sib = Buffer.from(p, "hex");
    node = idx & 1 ? h2(sib, node) : h2(node, sib);
    idx >>= 1;
  }
  return node.toString("hex") === rootHex;
}
