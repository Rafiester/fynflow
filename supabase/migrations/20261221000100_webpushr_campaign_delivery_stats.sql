-- Webpushr Phase 7.1: Campaign delivery status & performance metrics snapshot table.
-- Stores ONLY the latest snapshot per campaign (no unbounded historical bloat).
-- Never stores API keys, auth tokens, raw headers, or raw provider payloads.
-- Does NOT modify Performance Report tables or existing Phase 1–6 migrations.

create table public.webpushr_campaign_delivery_stats (
  id uuid primary key default gen_random_uuid(),
  workspace_id text not null default 'default' check (workspace_id = 'default'),
  campaign_id uuid not null unique references public.webpushr_campaigns (id) on delete cascade,
  provider_campaign_id text not null,
  connection_fingerprint text not null,
  provider_status text,
  total_attempts bigint check (total_attempts is null or total_attempts >= 0),
  successfully_sent bigint check (successfully_sent is null or successfully_sent >= 0),
  failed_to_send bigint check (failed_to_send is null or failed_to_send >= 0),
  delivered bigint check (delivered is null or delivered >= 0),
  clicked bigint check (clicked is null or clicked >= 0),
  closed bigint check (closed is null or closed >= 0),
  last_successful_sync_at timestamptz,
  last_attempted_sync_at timestamptz,
  last_sync_error_code text,
  last_sync_error_message text,
  consecutive_failures integer not null default 0 check (consecutive_failures >= 0),
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now())
);

create index idx_webpushr_delivery_stats_workspace_provider
  on public.webpushr_campaign_delivery_stats (workspace_id, provider_campaign_id);

create index idx_webpushr_delivery_stats_workspace_attempted
  on public.webpushr_campaign_delivery_stats (workspace_id, last_attempted_sync_at asc nulls first);

create index idx_webpushr_delivery_stats_workspace_connection
  on public.webpushr_campaign_delivery_stats (workspace_id, connection_fingerprint);

create trigger trg_webpushr_campaign_delivery_stats_updated_at
before update on public.webpushr_campaign_delivery_stats
for each row execute function public.set_updated_at();

alter table public.webpushr_campaign_delivery_stats enable row level security;
revoke all on public.webpushr_campaign_delivery_stats from public, anon, authenticated;
grant select, insert, update on public.webpushr_campaign_delivery_stats to service_role;
