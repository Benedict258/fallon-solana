/**
 * Zara's side of Fallon, on her device: her Care Key (an Ed25519 key that never leaves this browser),
 * her enrolment, her limits, her local cycle log, and the real API calls that use them.
 * Signing uses the repo SDK (sdk/quote.ts, sdk/share.ts); health data stays on the device and is only
 * sent encrypted to the paid clinic, scoped and expiring.
 */
import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from "react";
import nacl from "tweetnacl";
import { Buffer } from "buffer";
import { PublicKey, Transaction } from "@solana/web3.js";
import { signApproval, receiptCommitment, randomSalt, type SignedQuote, type ShareScope } from "../../../sdk/quote";
import { encryptForClinic } from "../../../sdk/share";
import { summarize, type PeriodEntry, type SymptomEntry } from "../../../sdk/rules";
import { get, post, pools } from "./api";

export interface Limits { perVisit: number; autoPay: number; visits: number }
export interface PaidVisit { signature: string; clinic: string; clinicName: string; priceUsd: number; slotStart: number; paidAt: number; nonce: string; shareFields: string[]; shareUntil: number; autoPaid: boolean; rating?: number }
export interface ZState { careKey?: number[]; enrollment?: string; programme?: string; limits?: Limits; limitsSaved?: boolean; periods: PeriodEntry[]; symptoms?: SymptomEntry[]; visits: PaidVisit[]; run?: any; lastRun?: any; firstName: string }

const iso = (daysAgo: number) => new Date(Date.now() - daysAgo * 864e5).toISOString().slice(0, 10);
/** Sample log: period started today; cycles of 41, 44 and 39 days (brief W-04/W-05). */
export const samplePeriods = (): PeriodEntry[] => [{ start: iso(124), end: iso(119) }, { start: iso(83), end: iso(78) }, { start: iso(39), end: iso(34) }, { start: iso(0) }];
const fresh = (): ZState => ({ periods: samplePeriods(), visits: [], firstName: "Zara" });

interface Ctx {
  s: ZState; ns: string;
  careKeyPub: string | null;
  summary: ReturnType<typeof summarize>;
  set(p: Partial<ZState>): void; reset(): void;
  join(code: string): Promise<{ enrollment: string }>;
  enrollmentInfo(): Promise<any>;
  saveLimits(l: Limits): Promise<void>;
  findCare(prefs?: Record<string, unknown>): Promise<any>;
  approve(run: any, shareFields: string[]): Promise<PaidVisit>;
  decline(run: any): Promise<void>;
  rate(v: PaidVisit, rating: number, tags: string[]): Promise<any>;
}
/** What the demo's "finding care" panel needs from an agent run (no health data in it). */
const slim = (r: any) => r && ({ runId: r.runId, steps: r.steps, decision: r.decision, shopping: r.shopping, chosenId: r.chosen?.clinic?.directoryId, paid: r.paid?.signature ?? null,
  candidates: (r.candidates ?? []).map((c: any) => ({ id: c.clinic.directoryId, name: c.clinic.name, city: c.clinic.city, source: c.clinic.source, listPrices: c.clinic.listPrices, priceUsd: c.priceUsd, distanceKm: c.distanceKm, waitHours: c.waitHours, priceCheck: c.priceCheck, score: c.score, reputation: c.reputation, probation: c.probation, service: c.quote?.service })) });
const C = createContext<Ctx | null>(null);
export const useZara = () => { const c = useContext(C); if (!c) throw new Error("ZaraProvider missing"); return c; };

export function ZaraProvider({ ns = "app", children }: { ns?: string; children: ReactNode }) {
  const KEY = `fallon.zara.${ns}.v1`;
  const [s, setS] = useState<ZState>(() => { try { return { ...fresh(), ...JSON.parse(localStorage.getItem(KEY) ?? "{}") }; } catch { return fresh(); } });
  const set = useCallback((p: Partial<ZState>) => setS((prev) => { const n = { ...prev, ...p }; localStorage.setItem(KEY, JSON.stringify(n)); return n; }), [KEY]);
  const sk = () => {
    let k = s.careKey;
    if (!k) { k = Array.from(nacl.sign.keyPair().secretKey); set({ careKey: k }); }
    return Uint8Array.from(k);
  };
  const careKeyPub = s.careKey ? new PublicKey(Uint8Array.from(s.careKey).slice(32)).toBase58() : null;
  const summary = useMemo(() => summarize(s.periods, s.symptoms ?? []), [s.periods, s.symptoms]);

  const relay = async (secret: Uint8Array, body: any) => {
    const { transaction } = await post("/api/relay/build", body);
    const tx = Transaction.from(Buffer.from(transaction, "base64"));
    tx.addSignature(new PublicKey(secret.slice(32)), Buffer.from(nacl.sign.detached(tx.serializeMessage(), secret)));
    return post("/api/relay/submit", { transaction: tx.serialize({ requireAllSignatures: false }).toString("base64") });
  };

  const ctx: Ctx = {
    s, ns, careKeyPub, summary, set,
    reset() { localStorage.removeItem(KEY); if (ns === "app") pools.member.set(null); setS(fresh()); },
    async join(code) {
      const secret = sk();
      const pub = new PublicKey(secret.slice(32)).toBase58();
      const r = await post("/api/enroll/redeem", { code: code.trim(), careKey: pub }, { pool: null });
      // The code decides the pool. Remember it so every later call (limits, find care, pay) targets that pool.
      let programme = "Meridia Women's Health Benefit";
      if (ns === "app" && r.pool) {
        const cfg = await get("/api/pools").catch(() => null);
        const own = cfg && r.pool !== cfg.demoPool;
        pools.member.set(own ? r.pool : null);
        if (own) programme = cfg.pools.find((p: any) => p.pool === r.pool)?.name ?? "Your sponsor's care pool";
      }
      set({ careKey: Array.from(secret), enrollment: r.enrollment, programme });
      return r;
    },
    enrollmentInfo: () => get(`/api/enrollment/${s.enrollment}`),
    async saveLimits(l) {
      const secret = sk();
      const e = await get(`/api/enrollment/${s.enrollment}`);
      const per = Math.round(l.perVisit * 1e6), auto = Math.round(Math.min(l.autoPay, l.perVisit) * 1e6);
      const periodCap = Math.min(Math.max(per * l.visits, per), 120e6);
      await relay(secret, { kind: "set_policy", careKey: new PublicKey(secret.slice(32)).toBase58(), policy: { policyNonce: Number(e.policyNonce ?? 0) + 1, perVisitCap: String(per), periodCap: String(periodCap), autoPayThreshold: String(auto), maxVisitsPerPeriod: l.visits, consentBits: 3 } });
      set({ limits: l, limitsSaved: true });
    },
    async findCare(prefs) {
      const flag = summary.flags[0];
      if (!flag) throw new Error("No pattern to act on yet.");
      // autoExecute: if the amount is within HER auto-pay limit (and the sponsor's), the program pays without a tap.
      const run = await post("/api/agent/run", { enrollment: s.enrollment, flag: { ruleId: flag.code, label: flag.label, severity: flag.code === "emergency" ? "emergency" : "routine" }, preferences: prefs, autoExecute: true });
      if (run.paid?.signature && run.chosen) {
        const c = run.chosen;
        const v: PaidVisit = { signature: run.paid.signature, clinic: c.quote.clinic, clinicName: c.clinic.name, priceUsd: Number(c.priceUsd), slotStart: c.slotStart, paidAt: Math.floor(Date.now() / 1000), nonce: String(c.quote.nonce), shareFields: [], shareUntil: 0, autoPaid: true };
        if (run.paid.receiptSalt && careKeyPub) localStorage.setItem(`fallon.receipt.${c.quote.nonce}.${careKeyPub}`, JSON.stringify({ salt: run.paid.receiptSalt }));
        set({ run: undefined, lastRun: slim(run), visits: [v, ...s.visits] });
      } else set({ run, lastRun: slim(run) });
      return run;
    },
    async approve(run, shareFields) {
      const secret = sk();
      const pub = new PublicKey(secret.slice(32)).toBase58();
      const q: SignedQuote = run.chosen.quote;
      const until = Math.floor(Date.now() / 1000) + 7 * 86400;
      const scope: ShareScope = { fields: shareFields, clinic: q.clinic, expiresAt: until };
      const approval = signApproval(secret, q, scope, Math.floor(Date.now() / 1000) + 900);
      const salt = randomSalt();
      const commitment = receiptCommitment(salt, pub, q.nonce);
      localStorage.setItem(`fallon.receipt.${q.nonce}.${pub}`, JSON.stringify({ salt: Buffer.from(salt).toString("hex") })); // only she can open her receipt
      const all: Record<string, unknown> = { cycleLengths: summary.cycleLengths, flags: summary.flags.map((f) => f.code), periodLengths: summary.periodLengths };
      const payload = Object.fromEntries(shareFields.map((f) => [f, all[f]]));
      const enc = encryptForClinic(payload, run.chosen.clinic.boxPub);
      const r = await post("/api/agent/approve", { quote: q, approval, receiptCommitment: commitment.toString("hex"), shortlistHashes: run.shortlistHashes, runId: run.runId, share: { scope, ...enc } });
      const v: PaidVisit = { signature: r.signature, clinic: q.clinic, clinicName: run.chosen.clinic.name, priceUsd: Number(run.chosen.priceUsd), slotStart: run.chosen.slotStart, paidAt: Math.floor(Date.now() / 1000), nonce: String(q.nonce), shareFields, shareUntil: until, autoPaid: false };
      set({ visits: [v, ...s.visits], run: undefined });
      return v;
    },
    async decline(run) {
      if (run?.chosen?.quote && run.reservation) await post("/api/agent/decline", { enrollment: s.enrollment, nonce: run.chosen.quote.nonce });
      set({ run: undefined });
    },
    async rate(v, rating, tags) {
      const secret = sk();
      const msg = Buffer.from(`fallon-rating-v1:${v.signature}:${rating}:${[...tags].sort().join(",")}`);
      const r = await post("/api/ratings", { signature: v.signature, careKey: new PublicKey(secret.slice(32)).toBase58(), rating, tags, careKeySignature: Buffer.from(nacl.sign.detached(msg, secret)).toString("base64") });
      set({ visits: s.visits.map((x) => (x.signature === v.signature ? { ...x, rating } : x)) });
      return r;
    },
  };
  return <C.Provider value={ctx}>{children}</C.Provider>;
}
