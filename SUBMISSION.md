# Fallon: Dev3pack submission (draft)

**One line:** A sponsored care wallet on Solana. Sponsors commit funds to an on-chain care pool, and a Care Navigator agent books and pays verified clinics within on-chain limits. The person getting care keeps her identity and health data on her device.

**Program (devnet):** `4djmQv592wKWandFK9RVigg43yo8h1MBQn3dTMPDdo2A`
**Repo:** https://github.com/Benedict258/fallon-solana · **Demo video (≤ 3:00):** _<link>_ · **Live app:** https://fallon-solana.vercel.app

## Problem
Employers, universities, NGOs and insurers fund reproductive and general health care, but the money rarely turns into a visit. Vouchers leak, reimbursement is slow, and the person has to hand over identity and health details to every party in the chain. Clinics are not sure they will be paid.

## What we built
- **Any sponsor can open a pool:** connect Phantom or Solflare (devnet), get test funds from the faucet, set an organisation profile, and sign the transactions that create your own on-chain pool and vault. You get a random invite code for your members, top up any amount from your wallet, and only you can pause. Fallon builds and relays; your wallet signs.
- **Committed care pool:** a program-owned vault per sponsor. Anyone can top up; **nobody can withdraw**, not the sponsor, the agent or us. The sponsor can pause new spending and set policy.
- **Per-visit reservations:** the exact quote amount is held while her approval card is shown, so a clinic is never left unpaid. Declined or expired holds go back to the pool for the next person, not to the sponsor.
- **Care Navigator agent:** it collects clinic-signed quotes (Ed25519, verified on-chain), checks them against public price lists scraped with Firecrawl, picks the best one within policy, and pays. Payments under her threshold go through automatically; anything above needs one tap with her Care Key. She holds no SOL; the agent relays.
- **Policy wallet:** an on-chain `AgentPolicy` sets per-visit and daily caps, care categories and a clinic allowlist. A leaked agent key still cannot exceed it.
- **Treasury agent:** runway forecast, low-balance and runway alerts, and a top-up transaction draft for the sponsor to sign.
- **Audit agent:** reconciles receipts against visits, flags duplicates and price spikes, and pauses the clinic on-chain (moving no money). Only the sponsor can re-activate it.
- **Agent pays for its own tools** from a separate ops wallet, with per-call devnet USDC micropayments receipted by memo. The care pool can never pay for tools. (This is a plain SPL transfer, not x402.)
- **Receipts without surveillance:** every payment emits an event and appends a Merkle leaf. Sponsors get receipts (CSV/JSON), notifications and a digest, with **no identity or health data**. The clinic only receives the fields she chose, and only after payment.
- **The LLM stays out of the money path.** Every decision is deterministic and hashed on-chain (`decision_digest`). The LLM only writes the explanation.

## How it uses Solana
Anchor program with PDAs for config, sponsor, vault, enrolment, clinic, reservation and agent policy. It uses Ed25519 precompile verification of quote and approval digests, SPL `transfer_checked` CPIs from the vault with an on-chain fee split (≤ 5%), and Anchor events indexed by the server. Fee-payer relay keeps the beneficiary gasless.

## Proof
- 26 Anchor tests, including: no withdraw instruction in the IDL; hold consumed by payment; expiry released by anyone back to available; daily cap; allowlist; category; auto-pay max; `pause_clinic` moves no money.
- A 26-step end-to-end script passes on a local validator and on **devnet** ([docs/e2e-devnet.log](docs/e2e-devnet.log), with explorer links).
- Two fresh users tested against the **live app** in a real browser (28 Nov 2026): a new sponsor wallet created its own pool ([create](https://explorer.solana.com/tx/2krX3fBWnXSiRh4QLaZurSPVrihGPFYdzqNbt4kbNeNVFHQQfFopWRYDdSMV8RXeBuEF5Q51wZJbaX9N5X86ToKu?cluster=devnet)), topped up US$345.67 ([fund](https://explorer.solana.com/tx/5z4jghr52jo6s8wvsc5dx1D5o3Y9VmVnQPR7JUsHq5gBnGF2QABiMdgLAMQ6f9k4sPsKT2ykkraZBKkMCXDt6h9W?cluster=devnet)), paused and resumed; a new member joined with its random invite code ([enrol](https://explorer.solana.com/tx/3BLtVvcgPMmB8JGdemJQgNreeXdJb1dZTvkGYkErbpAzi112pS7GPas9aQ1Hw6LoY5MESsXZrKxmvkDLhFygnW5D?cluster=devnet)) and a clinic visit was paid from that pool's vault ([payment](https://explorer.solana.com/tx/CJtJoHWT8MBpXacgAfjpqoHQGoTf27oW2iA3KTrWrWxCMD6eeJDYMjKeDRuNaoSZCJkaVaXZLu8UKssiwuvy7Rq?cluster=devnet)). Pollar gift on the live app: [Pollar transfer](https://explorer.solana.com/tx/cKFwiXNuR7yN5qj3KoHuVw1etG7XeGU18LFzLiJQLRDstKrYQUH4iZzxmHNUU4BLpCHrYYt6facLnpVuxRWkpzs?cluster=devnet) → [care_pool.fund](https://explorer.solana.com/tx/3oiWMRe9xQQnqpyK3bJthrBArAKtDcHPQCzr75xxM33PMwCb4qWjK4GyW3gmoC6GC2fb4LfzzRtGeJb475kwBTaV?cluster=devnet).

## Honest scope
Simulated: the clinics and their quote signing, clinic verification (attestation fields), test-USDC (devnet faucet), the server-held sponsor key of the shared demo pool (sponsor-owned pools are signed by the sponsor's own wallet), the email digest (stub), and tool micropayments to our own provider wallet (not x402). Supabase is connected (receipts, notifications, console records; Realtime notifications). Pollar is live on devnet: a sponsor signs in with email or Google, the Pollar wallet signs a test-USDC gift, and the server forwards it into the pool with `care_pool.fund` (the intake is the server-held demo sponsor key; the gift can go to the demo pool or any sponsor-owned pool). The program is upgradeable by `CHU2XkUHNDVNeQDUWAkLvsW9SGYLJCycLqNiW2pi5rZq`, so "non-withdrawable" holds for the current code. We will move the authority to a multisig or make the program immutable before any real funds. Not a diagnostic tool.

## Business model
A protocol fee on each clinic payment, capped on-chain at 5% (2% in the demo). Sponsors pay for runway visibility, audit and receipts. Members pay nothing and need no crypto.

## Tracks / sponsor tools (confirm the rules before submitting)
Solana (program and agent payments) · Pollar (sponsor sign-in, embedded Solana wallet and Pollar-signed gifts into the pool) · Firecrawl (price-list extraction plus price guard) · Supabase (schema, RLS and Realtime notifications).

## Team
_<names / handles>_
