-- Fallon Supabase schema. Server writes with the service-role key; browsers only read via RLS.
-- No health data is stored in plaintext: approvals.record holds ciphertext sealed to a clinic.

create table if not exists runs (
  id text primary key, enrollment text not null, state text not null, decision_digest text, tx_sig text,
  record jsonb not null, created_at timestamptz default now()
);
create table if not exists approvals (
  id text primary key, enrollment text not null, clinic text not null, share_scope_hash text not null,
  record jsonb not null, released boolean default false, revoked boolean default false, expires_at timestamptz, created_at timestamptz default now()
);
-- Sponsor-facing receipts: money facts only (no health data, no Care Key / enrollment).
create table if not exists sponsor_receipts (
  signature text primary key, sponsor text not null, clinic text not null, service text not null,
  amount numeric not null, fee numeric not null, leaf_index int not null, ts timestamptz not null, record jsonb not null
);
create index if not exists sponsor_receipts_sponsor on sponsor_receipts (sponsor, leaf_index desc);
-- Notifications (on-chain events, treasury alerts, audit flags). Realtime pushes inserts to the dashboard.
create table if not exists sponsor_notifications (
  id text primary key, sponsor text not null, kind text not null, severity text not null, title text not null, body text not null,
  data jsonb default '{}'::jsonb, signature text, ts timestamptz not null, read boolean default false
);
create index if not exists sponsor_notifications_sponsor on sponsor_notifications (sponsor, ts desc);
-- Agent ops-budget micro-payments (tool use). Separate wallet; never the care pool.
create table if not exists ops_receipts (id text primary key, tool text not null, amount numeric not null, signature text not null, ts timestamptz not null, record jsonb not null);
create table if not exists cursors (key text primary key, value text not null);
-- Directory rows built by Firecrawl (public clinic pages only).
create table if not exists clinics (id text primary key, record jsonb not null, source_url text, updated_at timestamptz default now());

-- RLS: deny by default; sponsor admins (Pollar login -> Supabase JWT with app_metadata.sponsor) read their own rows.
alter table runs enable row level security;
alter table approvals enable row level security;
alter table sponsor_receipts enable row level security;
alter table sponsor_notifications enable row level security;
alter table ops_receipts enable row level security;
alter table cursors enable row level security;
alter table clinics enable row level security;
create policy "sponsor reads own receipts" on sponsor_receipts for select using (sponsor = (auth.jwt() -> 'app_metadata' ->> 'sponsor'));
create policy "sponsor reads own notifications" on sponsor_notifications for select using (sponsor = (auth.jwt() -> 'app_metadata' ->> 'sponsor'));
create policy "sponsor marks own notifications read" on sponsor_notifications for update using (sponsor = (auth.jwt() -> 'app_metadata' ->> 'sponsor'));
create policy "public clinic directory" on clinics for select using (true);

-- Realtime
alter publication supabase_realtime add table sponsor_notifications;

-- Optional: Database Webhook on flag_shares -> POST {APP_URL}/api/agent/run (spec §2.1); configure in the dashboard.

-- Console records: invites, clinic applications, clinic quote rules, sponsor profile, role map.
-- Server (service role) only; no client policies.
create table if not exists console_docs (kind text not null, id text not null, data jsonb not null, updated_at timestamptz default now(), primary key (kind, id));
alter table console_docs enable row level security;
