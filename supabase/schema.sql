-- Fallon Supabase schema + RLS. Idempotent: safe to run repeatedly in the Supabase SQL editor.
-- The server writes with the secret (service-role) key, which bypasses RLS. Browsers use the
-- publishable key and can only read what the policies below allow.
-- No health data is stored in plaintext: approvals.record holds ciphertext sealed to a clinic.
-- Sponsor-facing tables hold money facts only (no Care Key / enrolment identity).

-- ───────── tables ─────────
-- Visit records (agent runs). enrollment is a pseudonymous on-chain address; never shown to sponsors.
create table if not exists public.runs (
  id text primary key,
  enrollment text not null,
  state text not null,
  decision_digest text,
  tx_sig text,
  record jsonb not null,
  created_at timestamptz default now()
);
create index if not exists runs_created on public.runs (created_at desc);
create index if not exists runs_tx_sig on public.runs (tx_sig);

-- Her consented data shares (ciphertext + key sealed to the clinic).
create table if not exists public.approvals (
  id text primary key,
  enrollment text not null,
  clinic text not null,
  share_scope_hash text not null,
  record jsonb not null,
  released boolean default false,
  revoked boolean default false,
  expires_at timestamptz,
  created_at timestamptz default now()
);
create index if not exists approvals_enrollment on public.approvals (enrollment);
create index if not exists approvals_clinic on public.approvals (clinic);

-- Sponsor receipts: money facts only. The service column is internal (k-gated aggregates only in the API).
create table if not exists public.sponsor_receipts (
  signature text primary key,
  sponsor text not null,
  clinic text not null,
  service text not null,
  amount numeric not null,
  fee numeric not null,
  leaf_index int not null,
  ts timestamptz not null,
  record jsonb not null
);
create index if not exists sponsor_receipts_sponsor on public.sponsor_receipts (sponsor, leaf_index desc);

-- Notifications (on-chain events, treasury alerts, audit flags, reroutes). Realtime pushes inserts.
create table if not exists public.sponsor_notifications (
  id text primary key,
  sponsor text not null,
  kind text not null,
  severity text not null,
  title text not null,
  body text not null,
  data jsonb default '{}'::jsonb,
  signature text,
  ts timestamptz not null,
  read boolean default false
);
create index if not exists sponsor_notifications_sponsor on public.sponsor_notifications (sponsor, ts desc);

-- Agent ops-budget micro-payments (tool use). Separate wallet; never the care pool.
create table if not exists public.ops_receipts (
  id text primary key,
  tool text not null,
  amount numeric not null,
  signature text not null,
  ts timestamptz not null,
  record jsonb not null
);
create index if not exists ops_receipts_ts on public.ops_receipts (ts desc);

create table if not exists public.cursors (key text primary key, value text not null);

-- Directory rows built by Firecrawl (public clinic pages only).
create table if not exists public.clinics (id text primary key, record jsonb not null, source_url text, updated_at timestamptz default now());

-- Console records keyed by kind:
--   invite | clinic_application | clinic_rules | sponsor_profile (incl. category budgets) | role | rating
-- Ratings carry no enrolment or Care Key (tx signature, clinic, 1-5, tags, ts).
create table if not exists public.console_docs (
  kind text not null,
  id text not null,
  data jsonb not null,
  updated_at timestamptz default now(),
  primary key (kind, id)
);
create index if not exists console_docs_kind on public.console_docs (kind);
do $$ begin
  alter table public.console_docs add constraint console_docs_kind_check
    check (kind in ('invite','clinic_application','clinic_rules','sponsor_profile','role','rating'));
exception when duplicate_object then null; end $$;

-- ───────── RLS: deny by default ─────────
alter table public.runs enable row level security;
alter table public.approvals enable row level security;
alter table public.sponsor_receipts enable row level security;
alter table public.sponsor_notifications enable row level security;
alter table public.ops_receipts enable row level security;
alter table public.cursors enable row level security;
alter table public.clinics enable row level security;
alter table public.console_docs enable row level security;
-- runs, approvals, ops_receipts, cursors, console_docs: no client policies (server only).

-- Sponsor admins (login -> Supabase JWT with app_metadata.sponsor = sponsor PDA) read their own rows.
drop policy if exists "sponsor reads own receipts" on public.sponsor_receipts;
create policy "sponsor reads own receipts" on public.sponsor_receipts
  for select to authenticated using (sponsor = (auth.jwt() -> 'app_metadata' ->> 'sponsor'));

drop policy if exists "sponsor reads own notifications" on public.sponsor_notifications;
create policy "sponsor reads own notifications" on public.sponsor_notifications
  for select to authenticated using (sponsor = (auth.jwt() -> 'app_metadata' ->> 'sponsor'));

drop policy if exists "sponsor marks own notifications read" on public.sponsor_notifications;
create policy "sponsor marks own notifications read" on public.sponsor_notifications
  for update to authenticated
  using (sponsor = (auth.jwt() -> 'app_metadata' ->> 'sponsor'))
  with check (sponsor = (auth.jwt() -> 'app_metadata' ->> 'sponsor'));

drop policy if exists "public clinic directory" on public.clinics;
create policy "public clinic directory" on public.clinics for select to anon, authenticated using (true);

-- DEMO ONLY: the public demo API already serves the demo sponsor's notifications without login,
-- so anonymous Realtime subscribers (publishable key) may read them too. Drop this policy for production.
drop policy if exists "demo: public read of notifications" on public.sponsor_notifications;
create policy "demo: public read of notifications" on public.sponsor_notifications for select to anon using (true);

-- ───────── Realtime (idempotent) ─────────
do $$ begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'sponsor_notifications'
  ) then
    alter publication supabase_realtime add table public.sponsor_notifications;
  end if;
end $$;

-- Health check used by the server to switch from the in-memory fallback to Supabase.
create or replace view public.fallon_schema_version as select 3 as version;
grant select on public.fallon_schema_version to service_role;
