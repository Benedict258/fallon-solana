/**
 * Treasury agent (deterministic; no LLM in the decision). Computes the pool's runway from the
 * payment + reservation rate, raises low-balance / runway notifications, and drafts an unsigned
 * top-up transaction the sponsor signs with its own wallet (e.g. Pollar). It cannot move money.
 */
import { PublicKey, Transaction } from "@solana/web3.js";
import { fromUnits, toUnits, ata } from "../../sdk";
import { chain } from "../env";
import { getStore } from "../store";
import { notify, syncSponsor } from "../indexer";

const DAY = 86400;
export const TREASURY_RULES = {
  lowBalanceUsd: Number(process.env.FALLON_LOW_BALANCE_USD ?? 200),
  runwayAlertDays: Number(process.env.FALLON_RUNWAY_ALERT_DAYS ?? 21),
  targetRunwayDays: Number(process.env.FALLON_TARGET_RUNWAY_DAYS ?? 60),
  windowDays: 14,
};

export async function treasury(o: { notify?: boolean } = {}) {
  await syncSponsor().catch(() => undefined);
  const { client, sponsor, env } = chain();
  const s = await client.fetchSponsor(sponsor);
  if (!s) throw Object.assign(new Error("sponsor not initialised"), { status: 404 });
  const now = Math.floor(Date.now() / 1000);
  const receipts = await getStore().listReceipts(sponsor.toBase58());
  const notes = await getStore().listNotifications(sponsor.toBase58(), 500);
  const since = now - TREASURY_RULES.windowDays * DAY;
  const paidWindow = receipts.filter((r) => r.ts >= since).reduce((a, r) => a + Number(fromUnits(r.amount)), 0);
  const reservedWindow = notes.filter((x) => x.kind === "quote_reserved" && x.ts >= since).length;
  // Observed window = time since the first activity, capped at windowDays, at least 1 day (avoids a fake tiny runway on day 0).
  const firstTs = Math.min(...receipts.map((r) => r.ts), now);
  const observedDays = Math.max(1, Math.min(TREASURY_RULES.windowDays, (now - firstTs) / DAY));
  const reservedUsd = Number(fromUnits(s.reserved));
  const availableUsd = Number(fromUnits(s.available));
  const vaultUsd = Number(fromUnits(s.budget.available));
  // burn = settled spend per day + live holds amortised over the window (holds are near-term spend)
  const burnPerDay = paidWindow / observedDays + reservedUsd / Math.max(1, observedDays);
  const runwayDays = burnPerDay > 0 ? availableUsd / burnPerDay : null;
  const recommendedTopUpUsd = burnPerDay > 0 ? Math.max(0, Math.ceil(burnPerDay * TREASURY_RULES.targetRunwayDays - availableUsd)) : 0;
  const alerts: { kind: "low_balance" | "runway"; severity: "warning" | "critical"; title: string; body: string }[] = [];
  if (availableUsd < TREASURY_RULES.lowBalanceUsd) alerts.push({ kind: "low_balance", severity: availableUsd < TREASURY_RULES.lowBalanceUsd / 4 ? "critical" : "warning", title: `Pool low: ${availableUsd.toFixed(2)} USDC available`, body: `Below the ${TREASURY_RULES.lowBalanceUsd} USDC threshold. ${recommendedTopUpUsd ? `Suggested top-up ${recommendedTopUpUsd} USDC.` : ""}` });
  if (runwayDays !== null && runwayDays < TREASURY_RULES.runwayAlertDays) alerts.push({ kind: "runway", severity: runwayDays < 7 ? "critical" : "warning", title: `Runway ${runwayDays.toFixed(1)} days`, body: `At ${burnPerDay.toFixed(2)} USDC/day the available pool lasts ${runwayDays.toFixed(1)} days (alert below ${TREASURY_RULES.runwayAlertDays}). Suggested top-up ${recommendedTopUpUsd} USDC for ${TREASURY_RULES.targetRunwayDays} days.` });
  if (o.notify !== false) {
    const day = new Date().toISOString().slice(0, 10);
    for (const a of alerts) await notify({ id: `${a.kind}:${day}:${a.severity}`, kind: a.kind, severity: a.severity, title: a.title, body: a.body, data: { availableUsd, runwayDays, recommendedTopUpUsd } });
  }
  // Draft top-up: unsigned; the sponsor authority is fee payer and signer. Nothing is sent by the server.
  let topUpDraft: { transaction: string; amountUsd: number; signer: string; note: string } | null = null;
  const amt = recommendedTopUpUsd || (availableUsd < TREASURY_RULES.lowBalanceUsd ? Math.ceil(TREASURY_RULES.lowBalanceUsd * 2 - availableUsd) : 0);
  if (amt > 0) {
    const auth = new PublicKey(s.authority);
    const tx = new Transaction().add(await client.fund(auth, sponsor, toUnits(amt)));
    tx.feePayer = auth;
    tx.recentBlockhash = (await chain().conn.getLatestBlockhash("confirmed")).blockhash;
    topUpDraft = { transaction: tx.serialize({ requireAllSignatures: false, verifySignatures: false }).toString("base64"), amountUsd: amt, signer: auth.toBase58(), note: `Unsigned. Sign with the sponsor wallet and submit; it moves ${amt} USDC from ${ata(auth, client.mint).toBase58()} into the care pool. Funds are committed to care (no withdrawal).` };
  }
  void env;
  return {
    rules: TREASURY_RULES, vaultUsd, reservedUsd, availableUsd, paidLastWindowUsd: paidWindow, reservationsLastWindow: reservedWindow, observedDays: Number(observedDays.toFixed(2)),
    burnPerDayUsd: Number(burnPerDay.toFixed(4)), runwayDays: runwayDays === null ? null : Number(runwayDays.toFixed(1)), recommendedTopUpUsd, alerts, topUpDraft,
    decidedBy: "deterministic rules (server/agent/treasury.ts); no LLM",
  };
}
