# Fallon: a sponsored care wallet with a Care Navigator agent (Solana)

Fallon lets an **employer, university, NGO or insurer** pre-fund a care pool for a group of people. The program holds the pool on-chain. A **Care Navigator agent** helps each member find a nearby, verified clinic. It collects signed quotes, picks the best one within the sponsor's on-chain policy and her own limits, and pays the clinic from the pool, either automatically under her threshold or after one tap with her Care Key.

The sponsor sees a receipt for every payment, but **never her identity or health data**. The clinic sees only the fields she chose to share, and only after it has been paid.

- **Network:** Solana devnet
- **Program ID:** `4djmQv592wKWandFK9RVigg43yo8h1MBQn3dTMPDdo2A` (`care_pool`, Anchor 1.2)
- **Tests:** 26 Anchor tests pass on a local validator. The end-to-end script (39 steps) passes on a local validator. An earlier 26-step version passed on devnet ([docs/e2e-devnet.log](docs/e2e-devnet.log)).
- **Money:** devnet **test-USDC** (a mint we control). It has no value.

> Fallon is not a diagnosis tool. Cycle flags come from simple on-device rules and only suggest seeing a clinician. If an emergency flag is raised, the agent refuses to transact and points to urgent care.

---

## 1. How money moves (custody)

| | |
|---|---|
| Custody | A **program-owned vault** per sponsor (PDA `["vault", sponsor]`). The program is its only authority. |
| Funding | `fund_pool` / top-up. **Anyone** can add funds (the sponsor, a donor, or the treasury agent's draft signed by the sponsor). |
| Withdrawal | **None.** No instruction, SDK method, API route or UI moves money back to the sponsor. Funds are **committed to care**. |
| Sponsor controls | `set_paused` (stops new reservations and new non-reserved payments), `set_agent_policy`, clinic registration and re-activation, enrolment policy (caps). |
| Per-visit reservation | `reserve_quote` holds the exact quote amount (`sponsor.reserved += amount`) when the approval card is shown, or atomically with auto-pay. |
| Release | Paying consumes the hold. Declining (her Care Key or the agent) or expiry releases it. After expiry **anyone** can call `release_reservation`. The amount goes back to the pool's **available** balance, never to the sponsor. Rent goes to the agent that paid for the account. |
| Available | `vault balance − reserved`. New holds and non-reserved payments need `available ≥ amount`. |
| Fee | `fee_bps` is set in config and capped on-chain at **5% (≤ 500 bps)**. The demo uses 2%. The fee is split inside `pay_clinic` (clinic net plus fee to the treasury ATA). |

A paused pool still honours live reservations: a visit already on her approval card can still settle. The expiry sweeper (`POST /api/reservations/sweep`, also run by the cron tick) releases stale holds.

### Program upgrade authority (disclosure)

The devnet program is **upgradeable**. Its upgrade authority is `CHU2XkUHNDVNeQDUWAkLvsW9SGYLJCycLqNiW2pi5rZq`, a single developer key. Whoever holds that key could ship new code, including code that moves vault funds. "Non-withdrawable" therefore holds **only for the current code**. Before any mainnet use, the plan is to move the authority to a multisig (for example Squads) with a timelock, or set it to `None` (immutable) once audited. Check it with:

```bash
solana program show 4djmQv592wKWandFK9RVigg43yo8h1MBQn3dTMPDdo2A --url devnet
```

## 2. The agent (deterministic money path; the LLM only explains)

The Care Navigator runs a fixed tool pipeline. Every step is logged in a trace returned by the API:

`read_policy → list_clinics (verified + allowlisted) → request_quotes → verify_quote (Ed25519, nonce, payee, expiry) → price_check (Firecrawl price guard) → rank_quotes → quote_shopping → reserve_quote → explain`

- Ranking, policy checks and the pay or ask decision are **pure functions** (`server/agent/ranker.ts`, `navigator.ts`). A `decision_digest` (SHA-256 of ranking version, shortlist and chosen quote) is written on-chain with the payment.
- The LLM (Groq `openai/gpt-oss-20b`) only writes the plain-language explanation from facts we pass it. It **never** chooses amounts, payees or whether to pay. It is off unless she consents, and it never sees raw cycle data.
- **Auto-pay:** if `amount ≤ min(her autoPayThreshold, agentPolicy.auto_pay_max)` the agent submits `reserve + pay` in one transaction. Otherwise the reservation is made and she sees an **approval card**. Her Care Key signs a SHA-256 digest of the exact quote and share scope, which is verified on-chain via the Ed25519 precompile.

## 3. Agentic finance features

| # | Feature | Where | What it does |
|---|---|---|---|
| 1 | **Treasury agent** | `server/agent/treasury.ts`, `GET /api/sponsor/treasury` | 14-day burn rate, runway days, `low_balance` and `runway` alerts written to notifications, and an **unsigned top-up transaction draft** (`fund_pool`, fee payer = sponsor) that the sponsor signs. `POST /api/sponsor/treasury/submit` relays a sponsor-signed draft. `POST /api/demo/treasury/sign-topup` signs with the demo sponsor key (demo only). |
| 2 | **Policy wallet** | on-chain `AgentPolicy` PDA `["agent_policy", sponsor]`, `set_agent_policy` | Per-visit cap, **daily cap** (rolling UTC day, `spent_today`), auto-pay max, care-category bitmask, **clinic allowlist** (≤ 8). Enforced **on-chain** in `reserve_quote` and `pay_clinic`, so a compromised agent key cannot exceed it. Requires `daily ≥ per_visit ≥ auto_pay_max`. **v2 care limits** (`set_care_limits`): `max_visits_per_quarter` per member, counted in a `QuarterVisits` PDA `["visits", enrollment, quarter_id]` (UTC calendar quarter, count only), and **per-category budgets** `category_budget/spent/reserved[3]` (menstrual, maternal & postnatal, contraception). Reservations hold category budget; releases free it; payments move it to spent. A budget cannot be set below spent + held. v1 policy accounts are grown in place. |
| 3 | **Quote shopping** | `navigator.ts` | Collects Ed25519-signed quotes, checks each against the Firecrawl-extracted public price list (price guard), reserves the best-ranked quote that passes every policy check, and logs **savings vs the median quote** (`shopping.savingsVsMedianUsd`). |
| 4 | **Agent pays for its own tools** | `server/agent/opsbudget.ts`, `GET /api/agent/ops` | A **separate ops wallet** (`FALLON_OPS_KEY`) pays per call: `firecrawl_scrape` 0.01, `clinic_verification` 0.002, `price_guard` 0.001 test-USDC. Each call is an SPL `transferChecked` to the tool-provider wallet with a memo `fallon-ops:<tool>:x<units>:<id>`, receipted on devnet and capped daily (`FALLON_OPS_DAILY_CAP_USD`, default 1). The code refuses if the source is the care vault, and the program has no path for tools to draw on the pool. **This is not x402.** It is a plain transfer to a provider wallet we control. |
| 5 | **Audit agent** | `server/agent/audit.ts`, `POST /api/audit/run`, cron | Reconciles on-chain receipts against agent runs and flags **duplicates** (same enrolment + clinic + service within 24 h) and **price spikes** (> 2× median with ≥ 3 samples, or > 1.5× the clinic's public list max). It auto-calls `pause_clinic` (agent-signed, **moves no money**; only the sponsor can re-activate) and notifies the sponsor. |

## 3a. Care categories, ratings, rerouting and anti-fraud (category budgets and the quarterly rule on chain; the rest off-chain, deterministic)

All of this runs before the agent reserves or pays. The program's on-chain checks still apply on top. None of it needed a program upgrade.

- **Sponsor-chosen care categories:** menstrual health, maternal and postnatal care (including nursing mothers), and contraception. The sponsor sets a budget per category (`POST /api/sponsor/setup {categoryBudgetsUsd}`; the demo seed is 2000/2000/1000). The agent derives the category from the flag rule and only uses clinics that serve it. It refuses when the category is unfunded or its budget (spent + held) is exhausted. `GET /api/sponsor/categories` shows the ledger. Budgets live in the on-chain `AgentPolicy` (`set_care_limits`) and the program enforces them on every reservation and payment; the agent pre-checks them for friendly reasons. Trade-off: the category is a public per-sponsor counter on chain, so an observer diffing `category_spent` around a payment can infer that payment's category. Per-payment events still carry no category.
- **Maternal red-flag rules** (`sdk/maternal.ts`, on device; also `POST /api/maternal/check`, which is stateless) follow WHO postnatal and POST-BIRTH warning signs and err towards escalation. Heavy bleeding, seizure, chest pain, trouble breathing, thoughts of self-harm, severe headache or vision changes (pregnancy or ≤ 6 weeks after birth), reduced fetal movement, a painful swollen calf, or fever in pregnancy all lead to **urgent care, and the agent never pays**. Infection signs, breast pain, swelling, urinary pain or low mood lead to "This is not a diagnosis. Please see a clinician" soon. The postnatal check, feeding support and contraception questions are routine. Sample inputs are in `data/demo/maternal-checkins.json`.
- **Ratings:** after a paid visit she gives a 1–5 rating plus optional tags (`POST /api/ratings`). It is signed by her Care Key over `fallon-rating-v1:<tx>:<rating>:<tags>`, checked against her on-chain receipt, and limited to one per visit. It is stored without her enrolment or key. Clinic reputation (`GET /api/clinics/reputation`) shows averages only after 5 ratings. Candidates carry `reputation` and `probation`.
- **Rerouting:** the audit agent pauses a clinic on a **low rating** (average < 2.5 over ≥ 5 ratings), a **price spike** or a **duplicate** (`pause_clinic`, which moves no money). It returns that clinic's live holds to the pool's available balance and notifies the sponsor with the reason. New visits automatically go to other approved, active clinics. **Funds stay in the pool**; nothing is refunded to or withdrawn by the sponsor.
- **Anti-fraud:**
  - single-use, revocable partner invites;
  - every payment needs her Care Key, either a per-visit approval or the auto-pay threshold she signed on-chain; first payments and probation clinics always ask;
  - clinic onboarding requires a **licence** (number, issuer, country, expiry), checked by a **simulated** registry check (format and expiry only);
  - new clinics start on **probation**: 30 days and 10 paid visits, a 15 USDC per-visit cap, a 40 USDC/day cap, and no auto-pay;
  - the audit agent flags a **sudden spike of first-time members** at one clinic (≥ 5 in 24 h and > 3× its prior daily average). It flags for review and does not pause.

## 4. Receipts and notifications (sponsor)

- **On-chain events:** `PoolFunded`, `PoolPaused`, `AgentPolicySet`, `CareLimitsSet`, `QuoteReserved`, `ReservationReleased {reason: 0 paid, 1 expired, 2 declined via agent, 3 declined by her}`, `PaymentReceipt`, `ClinicPaused`. All carry `ts`.
- **Receipt record** (`GET /api/sponsor/receipts`, `?format=csv`): tx signature, clinic, amount, fee, net, fee bps, user-approved flag, Merkle leaf and index, receipts root, decision digest and explorer link. It contains **no identity, enrolment address or health data**, and **no per-row care category**: categories appear only in aggregates of 5 or more payments (`categories` in the JSON, `/sponsor/impact`, `/partner/cohort`).
- **Merkle receipts:** each payment appends a leaf to a depth-16 tree whose root is stored on the sponsor account. `POST /api/verify` returns an inclusion proof.
- **Notifications** (`GET /api/sponsor/notifications`): rows in `sponsor_notifications` (Supabase Realtime publication in `supabase/schema.sql`), built by the indexer from events plus treasury and audit alerts. Kinds: `payment`, `quote_reserved`, `reservation_released`, `pool_funded`, `pool_paused`, `agent_policy_set`, `clinic_paused`, `audit_flag`, `low_balance`, `runway`.
- **Email digest:** `GET /api/sponsor/digest` builds the text. It is a **stub**: `sent: false`, nothing is emailed.
- **Ingestion:** `syncSponsor` reads `getSignaturesForAddress(sponsor)` with a per-signature cache and backoff for public-RPC 429s. `POST /api/webhooks/helius` (`Authorization: $FALLON_WEBHOOK_SECRET`, the Helius auth-header format) and `GET /api/cron/tick` (Bearer `CRON_SECRET`) trigger syncs.

## 5. Privacy model

- **Care Key:** an Ed25519 key that stays on her device. The sponsor's enrolment record holds only this key and a salted invite commitment, with no name or email. She never needs SOL: the agent relays her signed transactions as fee payer.
- **Health data stays on device.** Cycle logs run through local rules. Only flags (and the fields she picks) are encrypted to the chosen clinic (NaCl secretbox with a per-share key, sealed to the clinic's X25519 box key). The decryption key is released to the clinic **after** the on-chain payment and can be revoked.
- **Sponsor view:** aggregates are hidden under k = 5. Receipts carry no identity.
- **Your own pool (multi-user):** at `/sponsor/pool` anyone connects a Solana wallet (Phantom, Solflare or any Wallet Standard wallet, via `@solana/wallet-adapter`) set to devnet. A devnet faucet mints test-USDC and drips a little SOL for rent. The sponsor enters an organisation name (stored on-chain, max 32 bytes), contact and focus (off-chain, not public), and signs two transactions that create their own sponsor PDA and vault, register the directory clinics, and set the agent policy and care limits (`server/pools.ts`). Fallon only **builds** the transactions and **relays** the signed bytes after checking every signature is present and only `care_pool`/ComputeBudget instructions are included; it never holds a user sponsor's key. The pool gets a **random invite code** (stored in Supabase, reusable for that group); a member who joins with it is enrolled into **that** pool, whatever pool the client claims, and every later call (limits, find care, pay) targets it via the `x-fallon-pool` header. Owners top up **any amount** from their wallet, and only the owner sees **Pause** ("Stops new payments from your pool; funds stay in the pool and nobody can withdraw"). Owner-only reads (invite codes) need a signed message (`signMessage`, 5-minute window). Server-key admin routes refuse any pool except the shared demo pool.
- **Pollar (sponsors):** at `/sponsor/pollar` a sponsor signs in with email or Google and Pollar creates a Pollar-managed Solana wallet (Pollar test mode = devnet). The wallet signs a test-USDC transfer to the Fallon intake with Pollar's `sendPayment` (Pollar pays the fee). The server (`server/pollar.ts`) reads that transaction from devnet, checks mint, destination and amount, and forwards exactly that amount into the program-owned vault with `care_pool.fund` plus a memo naming the Pollar transaction. Each Pollar transaction settles once. Pollar-managed Solana wallets can only sign transfers, not custom program instructions, so this is two transactions, and women's approvals always use the Care Key. No fiat ramp is offered.

## 6. Implemented vs simulated

| Area | Status |
|---|---|
| `care_pool` program: vault custody, reservations, AgentPolicy, pause_clinic, Ed25519 quote and approval checks, nonce replay guard, fee split ≤ 5%, Merkle receipts, events | **Implemented**, deployed on devnet (upgraded in place with v2 care limits), 30 tests |
| No-withdraw custody | **Implemented** (no instruction exists; a test asserts the IDL has no withdraw) |
| Care Key relay (she holds no SOL), invite enrolment, encrypted share with key release after payment | **Implemented** |
| Treasury agent, audit agent (real `pause_clinic` txs), quote shopping, policy wallet | **Implemented** (deterministic) |
| Receipts API, CSV/JSON export, notifications, Merkle proof | **Implemented**. Supabase is configured (server-only secret key); the server switches from the memory store to Supabase on its own once `supabase/schema.sql` has been applied (`GET /api/store` shows which is live) |
| Firecrawl price extraction | **Implemented** against a real public page (Microafia Healthcare, Nairobi, imaging price list). A saved extraction (`data/firecrawl.sample.microafia.json`) is the fallback |
| LLM explanation | **Implemented** (Groq). Wording only |
| Clinics and their quote signing | **Simulated** (`server/clinics/simulator.ts`, 3 demo clinics with server-held quote keys) |
| Clinic verification (SAS attestation) | **Simulated**: `verified_until` + `verification_ref` on the clinic account |
| Money | **Simulated**: devnet test-USDC mint we control |
| Sponsor signing | **Demo shortcut**: the server holds the demo sponsor key. Production: the sponsor signs drafts in their own wallet |
| Agent tool micropayments | **Real devnet transfers** to our own tool-provider wallet. **Not x402**, no third-party provider is paid |
| Email digest | **Stub** (`sent: false`) |
| Supabase Realtime | `sponsor_notifications` is added to the `supabase_realtime` publication by `supabase/schema.sql` (applied by hand in the SQL editor; there is no DB password here) |
| Sponsor-owned pools, wallet connect, invite codes | **Implemented, tested in production** (28 Nov 2026, https://fallon-solana.vercel.app) with two fresh users in a real browser: a new sponsor wallet (a Wallet Standard test wallet standing in for Phantom) got test funds [`3ftmSneF…`](https://explorer.solana.com/tx/3ftmSneFF7C7KqTzZuosxXWwSkCNVpZtefyoEwUDTEHcsHjPrsppVTc9wAAbE5tMCtUBz3nQNbqWSiupvUScEeSL?cluster=devnet), created its pool [`2krX3fBW…`](https://explorer.solana.com/tx/2krX3fBWnXSiRh4QLaZurSPVrihGPFYdzqNbt4kbNeNVFHQQfFopWRYDdSMV8RXeBuEF5Q51wZJbaX9N5X86ToKu?cluster=devnet) [`4d1NX6AP…`](https://explorer.solana.com/tx/4d1NX6APneFooLtU3wJKJm6VmYSu2c3pmLe2JN45zgVikL61KrnN53UGiWZkXeVTj57Bpp38Rp5Nq3JKLH55x11w?cluster=devnet), topped up US$345.67 [`5z4jghr5…`](https://explorer.solana.com/tx/5z4jghr52jo6s8wvsc5dx1D5o3Y9VmVnQPR7JUsHq5gBnGF2QABiMdgLAMQ6f9k4sPsKT2ykkraZBKkMCXDt6h9W?cluster=devnet), paused [`NBVKXycP…`](https://explorer.solana.com/tx/NBVKXycPdGVxA3rmiaqpuKkcvKfuNVaEUdHWMJxaXCZTcW8ti4Hqwsq1qtfx7hrChTRMdWuqqJeXLnrcB4aj1aJ?cluster=devnet) and resumed [`4SDWjy2K…`](https://explorer.solana.com/tx/4SDWjy2Kek4PE4G7vjRBdAKNGPzJYDkPcARBmTEbwo6i64dwWMNWDDY7URuBGDhMQZJkLss877WBRZqV1Ek2wVe?cluster=devnet); a new member joined with the random code [`3BLtVvcg…`](https://explorer.solana.com/tx/3BLtVvcgPMmB8JGdemJQgNreeXdJb1dZTvkGYkErbpAzi112pS7GPas9aQ1Hw6LoY5MESsXZrKxmvkDLhFygnW5D?cluster=devnet), set limits with her Care Key [`3Doo48Ym…`](https://explorer.solana.com/tx/3Doo48Ymnb5AUzvVUCKCDqw8xVr4WXc5Z4QWoSFwkWmcswxgLhHZW4wNregNCuS6QRpW3otwSvmPSL4VWxSKqaqB?cluster=devnet) and was paid for a visit from **that** pool's vault after approval [`CJtJoHWT…`](https://explorer.solana.com/tx/CJtJoHWT8MBpXacgAfjpqoHQGoTf27oW2iA3KTrWrWxCMD6eeJDYMjKeDRuNaoSZCJkaVaXZLu8UKssiwuvy7Rq?cluster=devnet). Script: `scripts/e2e-wallet-users.mjs` |
| Pollar sponsor gift | **Implemented, verified on devnet** (28 Nov 2026): production gift [`cKFwiXNu…`](https://explorer.solana.com/tx/cKFwiXNuR7yN5qj3KoHuVw1etG7XeGU18LFzLiJQLRDstKrYQUH4iZzxmHNUU4BLpCHrYYt6facLnpVuxRWkpzs?cluster=devnet) → `care_pool.fund` [`3oiWMRe9…`](https://explorer.solana.com/tx/3oiWMRe9xQQnqpyK3bJthrBArAKtDcHPQCzr75xxM33PMwCb4qWjK4GyW3gmoC6GC2fb4LfzzRtGeJb475kwBTaV?cluster=devnet); first local run: email sign-in, Pollar Solana wallet `3tQD…EA5k`, Pollar-signed transfer [`4MdE75Es…`](https://explorer.solana.com/tx/4MdE75EsMQdg8rqSU4wemEBjxb2zR1yC3p6LVNpYeAKEbqAhdH9q9E5GyexwzoTA8kY86tewijtt6pE8oQPWEYV3?cluster=devnet), forwarded with `care_pool.fund` [`2HiJqojz…`](https://explorer.solana.com/tx/2HiJqojzXfzoVHgRxmCySeycryJXqbVacNXGWXcVomM1j9PUrSzsEUPwMtMtbQFGmT1o17s73f6EG3B3kq5QrAfD?cluster=devnet). The intake is the server-held demo sponsor key (devnet) |
| Visits per member per quarter (sponsor rule) | **On-chain** (`AgentPolicy.max_visits_per_quarter` + `QuarterVisits` counter PDA, checked in `reserve_quote` and `pay_clinic`). Her own enrolment cap (`max_visits_per_period`) also applies |
| Console records (invites, clinic applications, quote rules, sponsor profile, roles) | **Implemented** in the store (`console_docs` table for Supabase). With the memory store they reset when a serverless instance restarts |
| Self-registered clinics | Registered on-chain by the sponsor's approval. Their quote key is **generated and held by the server (simulated clinic)** |
| Care categories and budgets | **On-chain budgets** in `AgentPolicy` (spent + reserved per category), one shared vault. The category is declared by the agent per visit (not part of the clinic's signed quote) |
| Ratings, reputation, low-rating pause and reroute | **Implemented** (ratings Care-Key-signed and checked against on-chain receipts; the pause is a real `pause_clinic` tx) |
| Maternal red-flag rules | **Implemented**, deterministic, not a diagnosis |
| Clinic licence check | **Simulated** (format and expiry only; no registry call) |
| Probation caps | **Implemented, agent-enforced** (off-chain) |
| Impact metrics | **Implemented**. Savings, categories, red flags and time-to-visit come from visit records on this server (memory store until the Supabase schema is applied) |
| Console auth | **None in the demo**: console and sponsor endpoints are open. `GET /me` is for UI routing, not access control |
| Subscriptions / token-delegation funding | **Roadmap only**: rejected on-chain (`InvalidPolicy`) in this version |

## 7. Threat model (summary)

| Threat | Mitigation |
|---|---|
| Agent key compromised | On-chain AgentPolicy (per-visit, daily, allowlist, categories) and her caps bound every payment. Payments only go to registered, active clinic payout ATAs from a signed quote. Above auto-pay, her Care-Key signature is required. The agent cannot withdraw (no instruction exists). |
| Malicious or compromised clinic | Quote signatures are bound to the clinic's registered quote key. Price guard against the public list. The audit agent pauses on spikes or duplicates. The sponsor controls re-activation. |
| Replay | Per-enrolment sequential nonce (a quote must carry exactly `next_nonce`); quote expiry; the reservation PDA is keyed by nonce. |
| Sponsor rug | No withdraw path. Pause only stops new spend, and live holds still settle. **Residual risk: the upgrade authority** (see §1). |
| Funds stuck in holds | Holds expire (the quote TTL is 15 min in the demo). After expiry anyone can release them back to available. The cron sweeper does this automatically. |
| Sponsor learns health data | Receipts have no identity or health fields; k-anonymity on aggregates; encrypted share keys go only to the paid clinic. |
| Tools draining care funds | The ops wallet is separate; the code refuses the vault as a source; the program has no tool-payment path. |
| LLM manipulation / prompt injection | The LLM has no tools and no money authority. It receives computed facts and returns text. |
| Server compromise (demo) | The demo sponsor key and clinic quote keys live on the server. Production moves sponsor signing to the sponsor's wallet and quote keys to clinics. |
| Public RPC limits | Per-signature caches, exponential backoff, a time budget per scan (partial results instead of errors), and a `getMultipleAccounts` fallback for clinics when `getProgramAccounts` is throttled. The public devnet RPC throttles Vercel's shared IPs heavily, so set `SOLANA_RPC` to a dedicated endpoint (for example Helius) for the hosted demo. |

## 8. API

Base URL: `/api`. Request and response bodies are JSON. Amounts are in base units (6 decimals) unless the field ends in `Usd`.

| Method & path | Purpose |
|---|---|
| `GET /config` | Cluster, program, mint, agent, sponsor, custody note, store and LLM mode |
| `GET /health` | Liveness |
| `POST /enroll/redeem` | `{inviteCode, careKey}` → enrol a Care Key (invite commitment) |
| `POST /relay/build` · `POST /relay/submit` | Build a tx for her Care Key to sign (agent = fee payer) / submit the signed tx |
| `GET /enrollment/:address` | Her policy, caps and status |
| `POST /insights` | Optional LLM wording for on-device flags (consent required) |
| `POST /agent/run` | Run the Navigator. Returns trace, candidates, chosen quote, shopping, reservation, decision and paid (if auto-pay) |
| `POST /agent/approve` | `{quote, approval, receiptCommitment, share?}`: pay with her Care-Key approval |
| `POST /agent/decline` | Release the hold (reason 2/3) |
| `GET /agent/run/:id` | Stored run |
| `GET /clinics` · `GET /clinic/:id` | Directory joined with the on-chain registry / clinic bookings |
| `POST /clinic/:id/quote` | Simulated clinic quote endpoint (signed) |
| `POST /share/release` · `POST /share/revoke` | Release the share key to the paid clinic / revoke it |
| `POST /ingest/firecrawl` | `{url}`: extract a public price list (paid from the ops budget) |
| `GET /sponsor` | Pool state, custody `{vaultUsd, reservedUsd, availableUsd}`, agent policy, clinics, k-anon aggregates |
| `POST /sponsor/clinic` | Register or re-activate a clinic |
| `POST /sponsor/pause` | `{paused}` (shared demo pool, admin token) |
| `GET /pools` · `GET /pools/of/:owner` | Listed sponsor-owned pools (name, focus, owner; no contact details) · the pool for a wallet |
| `GET /wallet/:addr` · `POST /wallet/faucet` | Devnet test-USDC and SOL balance · faucet `{wallet, amountUsd ≤ 10000}` (+0.05 SOL if below 0.03) |
| `POST /pools/build-create` · `POST /pools/submit-create` | Unsigned create-pool transactions for `{authority, name, contactName, contactEmail, focus, country}` · relay the wallet-signed ones, store the profile, issue a random invite code |
| `POST /pools/build-fund` · `POST /pools/build-pause` · `POST /pools/submit` | Unsigned `fund` (any amount) / `set_paused` (owner only) for the pool in `x-fallon-pool` · relay wallet-signed care_pool transactions |
| `POST /pools/invites` · `POST /pools/invites/new` | Owner-signed message → list / add the pool's invite codes |
| `POST /sponsor/deposit` | Demo top-up (sponsor key) |
| `POST /sponsor/agent-policy` | Set AgentPolicy |
| `POST /sponsor/care-limits` | On-chain visits per member per quarter + category budgets (`{visitsPerMemberPerQuarter, categoryBudgetsUsd}`) |
| `GET /sponsor/receipts[?format=csv]` | Receipt records (JSON or CSV) |
| `GET /sponsor/notifications` | Notifications (forces a sync and treasury check) |
| `GET /sponsor/digest` | Email digest text (stub) |
| `GET /sponsor/treasury` | Runway, alerts, unsigned top-up draft (base64) |
| `POST /sponsor/treasury/submit` | Relay a sponsor-signed draft |
| `POST /demo/treasury/sign-topup` | Demo: sign the draft with the demo sponsor key |
| `GET /agent/ops` | Ops budget wallet, spend today, micropayment receipts |
| `POST /audit/run` | Run the audit agent |
| `POST /reservations/sweep` | Release expired holds back to available |
| `POST /verify` | Merkle inclusion proof for a receipt |
| `POST /webhooks/helius` | Webhook sync and audit trigger (`Authorization: $FALLON_WEBHOOK_SECRET`) |
| `GET /cron/tick` | Sweep, sync, treasury and audit (`Authorization: Bearer $CRON_SECRET`) |
| `GET /me?email=&wallet=` | Role lookup at sign-in (`member` / `sponsor` / `clinic` / `partner`) for UI routing. Members stay anonymous to the program |
| `POST /partner/invites` · `GET /partner/invites` · `POST /partner/invites/:code/revoke` | Partner invites in the human format `RVB-7K3Q-22` (3-letter prefix, 4 chars, 2-digit HMAC check), single use and revocable. Legacy `CARE-<n>-<hex>` codes still work. Demo card codes (`FALLON_DEMO_INVITES`, default `RVB-7K3Q-22`) are reusable |
| `GET /partner/cohort` | k-gated cohort totals (invites, enrolments, visits, categories); counts under 5 show as `<5` |
| `POST /clinic/register` · `GET /clinic-applications` | Clinic self-onboarding (pending until a sponsor approves) |
| `POST /clinic/:id/rules` · `GET /clinic/:id/rules` | Clinic auto-quote rules (price per service, lead time, auto-quote on or off) used when signing quotes |
| `POST /sponsor/setup` · `GET /sponsor/profile` | Sponsor first-time setup: programme name, intermediary, contact, **visits per member per quarter**, optional agent policy and first deposit |
| `POST /sponsor/clinic/approve` | Approve an application: register on-chain (simulated attestation) and add to the agent allowlist |
| `GET /sponsor/impact?from=&to=` | Impact metrics, hidden under 5: visits paid, red flags caught early, emergency redirects, median hours from check-in to visit, follow-up rate, average rating, quote-shopping savings, spend per care category and per service, and the public receipt-verify link |
| `GET /sponsor/impact/quarterly?year=&quarter=[&format=csv]` | Quarterly impact report export |
| `GET /sponsor/categories` | Care category budgets: budget, spent, held, remaining |
| `GET /receipts/:signature/verify` | **Public** receipt verification (Merkle proof against the on-chain root) |
| `POST /ratings` · `GET /clinics/reputation` | Her Care-Key-signed visit rating (one per paid visit) / k-gated clinic reputation |
| `POST /maternal/check` | Deterministic maternal red-flag rules (stateless; the same code runs on device) |
| `GET /enrollment/:address/receipts` · `GET /enrollment/:address/shares` | Her receipts (from on-chain events) and her data shares (active, released, revoked) |
| `POST /demo/heal` · `POST /demo/carekey` | Demo helpers |

## 8a. Public demo guard

The hosted demo is public, so `server/guard.ts` protects every route that writes or spends:

| Guard | Setting |
|---|---|
| Per-IP rate limits (rolling hour) | enrol 10 · agent run 20 · approve/decline/relay submit 30 · share release/revoke 30 · relay build 60 · clinic quote 60 · sweep 6 · audit run 6 · Firecrawl ingest 5 · insights 30 · invites 10 (revoke 20) · clinic register 3 · clinic rules 20 · admin routes 10 · wallet faucet 8 (daily 80) · pool build 20–60 · pool submit 10–60 · pool invites 10–30 |
| Global daily caps (UTC day) | enrolments `FALLON_DAILY_ENROL_CAP` (150), agent runs `FALLON_DAILY_AGENT_RUN_CAP` (400) |
| SOL floor on spend routes | agent ≥ `FALLON_SOL_FLOOR_AGENT` (0.02 SOL), funder (sponsor authority, which pays rent for clinic registration) ≥ `FALLON_SOL_FLOOR_FUNDER` (0.005 SOL) |
| Admin token (`x-fallon-admin-token`, env `FALLON_DEMO_ADMIN_TOKEN`) | clinic approve, sponsor setup, pause, plus clinic re-activate, deposit, agent policy, demo top-up signing, demo heal |

Responses are friendly JSON: `403 {code:"admin_only"}`, `429 {code:"rate_limited", retryAfterSec}`, `429 {code:"daily_cap"}`, `503 {code:"sol_floor", balances}`. Read-only routes are never guarded. `GET /api/guard` shows the current settings. Counters live in memory, one set per serverless instance: enough to stop casual abuse of a devnet demo, but not a security boundary. Set `FALLON_GUARD=off` for local tests.

**CORS:** `/api/*` answers browser calls from `https://*.lovable.app`, `https://*.lovableproject.com`, `https://*.vercel.app` (incl. this deployment) and `http://localhost:*`, with `OPTIONS` preflight; allowed request headers are `Content-Type` and `Authorization`. Other origins get no allow header. `x-fallon-admin-token` is never allowed cross-origin, and admin routes return 403 `admin_same_origin_only` when a foreign `Origin` is present (`server/cors.ts`). Preflights do not count against rate limits.

## 9. Run it

Prerequisites: Node 20+, Rust, Solana CLI 2.x, Anchor 1.2.

```bash
npm install && npm --prefix app install
anchor build && npm test                 # 26 program tests on a local validator
npm run e2e                              # boots solana-test-validator, seeds, runs 39 steps
E2E_RPC=devnet npm run e2e               # same against devnet using .env.local

# devnet: seed (idempotent) then run API + app
cp .env.example .env.local               # fill keys or let seed generate them
npm run seed
npx tsx scripts/dev-server.ts            # API on :8787
npm run dev:app                          # UI on :5173 (proxies /api)
```

The repo is laid out as: `programs/care_pool` (Anchor), `sdk/` (TS client, PDAs, quote/approval/share crypto, rules), `server/` (routes, agent, indexer, stores), `api/handler.ts` (Vercel function; all /api/* rewrite to it), `app/` (Vite + React, minimal UI), `scripts/` (seed, e2e, dev server), `supabase/schema.sql`.

### Devnet addresses

| | |
|---|---|
| Program | `4djmQv592wKWandFK9RVigg43yo8h1MBQn3dTMPDdo2A` |
| Demo sponsor | `7RCvyAfmmy35cbShA25snJv7Rq3Cxj8qbXMcmDx1Mmux` |
| Agent (fee payer, reserve/pay signer) | `BZV4z6HkaoiN2oY2Ce7BY5KLoA4GDN9rx1iWQNvP5f8z` |
| test-USDC mint | `3opy5Cra8JYDkBjGhHvgCabiaqfw4bB4GfWxzkZcwzb7` |
| Ops budget wallet | `6yQZJkpmRqwz87xZBmutaVhJJYJ23PG2DwVHqB54UyLj` |
| Upgrade authority | `CHU2XkUHNDVNeQDUWAkLvsW9SGYLJCycLqNiW2pi5rZq` |

## 10. Business model

The sponsor pays for care; Fallon earns a protocol fee on each clinic payment, capped on-chain at 5% (2% in the demo). Sponsors buy runway visibility, audit and receipts. Members pay nothing and need no crypto.

## Frontend (Lovable design, Vite SPA in `app/`)

Same origin as `/api`. Plum and white, EB Garamond + Inter, glass cards, reduced motion respected.
All screens call the real API and sign with the real Care Key SDK (`sdk/quote.ts`, `sdk/share.ts`); nothing is mocked.

| Route | Screen |
|---|---|
| `/` | Landing (buttons route to the screens below) |
| `/demo` | Guided Zara walkthrough with a step bar (join → limits → symptom → find & compare → choose & pay → rate → sponsor receipt). The "Finding care" panel shows the clinic search, each clinic's signed price against its public list price, distance, wait, rating and score, and which one was chosen and paid |
| `/app/join`, `/app/limits`, `/app`, `/app/log`, `/app/pattern`, `/app/options`, `/app/booked`, `/app/rate`, `/app/history` | Zara (W-02…W-12). No crypto words. |
| `/sponsor`, `/sponsor/receipts`, `/sponsor/clinics`, `/sponsor/impact` | Sponsor console for the selected pool (shared demo pool or your own): live Realtime notifications, Top up, Pause (owner only); no withdraw; k-gated |
| `/sponsor/pool` | Connect a wallet, get devnet test funds, create your pool, invite codes, top up any amount, owner-only pause |
| `/sponsor/pollar` | Sign in with Pollar (email or Google) and give from a Pollar wallet |
| `/verify?sig=` | Public receipt check |
| `/sign-in` | Role picker |

Top up from a connected wallet takes any amount the wallet holds (it signs `fund`). The shared demo pool also keeps a server-funded demo button (`POST /api/demo/topup`, US$1–100, rate-limited, daily cap) so judges can try it without a wallet. Pause is shown only to the pool owner: the connected owner wallet for your own pool, or the presenter key for the shared demo pool (typed in at runtime, kept in sessionStorage, sent only as a same-origin header, never bundled).
