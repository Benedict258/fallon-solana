/**
 * Expiry sweeper: releases reservations whose hold has expired so the amount
 * returns to the pool's available balance (never to the sponsor). Deterministic,
 * permissionless on-chain after expiry; the agent just pays the fee and gets the rent back.
 */
import { PublicKey } from "@solana/web3.js";
import { chain, explorer } from "../env";
import { sendIxs } from "../ops";

export async function sweepExpiredReservations(limit = 200) {
  const { env, client, sponsor } = chain();
  const events = await client.listEvents(sponsor, limit);
  const live = new Map<string, { enrollment: string; nonce: string }>();
  // signatures come newest-first; walk oldest-first
  for (const tx of [...events].reverse()) for (const e of tx.events) {
    const d: any = e.data;
    const name = e.name.replace(/^./, (c) => c.toLowerCase());
    if (name !== "quoteReserved" && name !== "reservationReleased") continue;
    const key = `${d.enrollment.toBase58()}:${d.nonce.toString()}`;
    if (name === "quoteReserved") live.set(key, { enrollment: d.enrollment.toBase58(), nonce: d.nonce.toString() });
    else live.delete(key);
  }
  const now = Math.floor(Date.now() / 1000);
  const released: { address: string; amount: string; signature: string; explorer: string }[] = [];
  const pending: { address: string; expiresAt: number }[] = [];
  for (const { enrollment, nonce } of live.values()) {
    const r = await client.fetchReservation(new PublicKey(enrollment), nonce);
    if (!r) continue;
    if (r.expiresAt > now) { pending.push({ address: r.address, expiresAt: r.expiresAt }); continue; }
    const sig = await sendIxs([await client.releaseReservation(env.agent.publicKey, new PublicKey(r.sponsor), new PublicKey(enrollment), nonce)], []);
    released.push({ address: r.address, amount: r.amount, signature: sig, explorer: explorer(sig) });
  }
  return { released, pending };
}
