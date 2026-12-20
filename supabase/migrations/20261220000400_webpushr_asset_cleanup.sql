-- Webpushr Phase 3.3: Storage management, retention preferences, cleanup history,
-- verified delivery timestamp, and safe deletion lifecycle columns.
-- Owner decision ADR-013: Zero Supabase Storage for Webpushr campaign images.
-- Phase 1, Phase 2, and Phase 3.2 migrations remain untouched.
-- NOTE: Do NOT activate pg_cron automatically here; see docs/ALTARE_DEPLOYMENT.md
-- for manual Vault + pg_cron activation after staging verification.

alter table public.webpushr_campaign_assets
  add column if not exists orphaned_at timestamptz,
  add column if not exists deletion_state text not null default 'active'
    check (deletion_state in ('active', 'deleting', 'deleted', 'failed')),
  add column if not exists deletion_error text,
  add column if not exists deletion_started_at timestamptz,
  add column if not exists last_reconciled_at timestamptz;

create index if not exists idx_webpushr_campaign_assets_deletion_state
  on public.webpushr_campaign_assets (workspace_id, deletion_state)
  where deleted_at is null;

-- Populated ONLY from verified delivery synchronization (never upload or planned date).
alter table public.webpushr_campaigns
  add column if not exists delivered_at timestamptz;

create table public.webpushr_asset_settings (
  workspace_id text primary key default 'default' check (workspace_id = 'default'),
  cleanup_enabled boolean not null default false,
  image_retention_days integer check (
    image_retention_days is null or image_retention_days in (7, 14, 30, 60, 90)
  ),
  orphan_retention_days integer not null default 7 check (orphan_retention_days between 1 and 90),
  cleanup_schedule text not null default 'daily' check (cleanup_schedule = 'daily'),
  cleanup_time text not null default '02:00' check (cleanup_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  cleanup_timezone text not null default 'Asia/Jakarta' check (char_length(btrim(cleanup_timezone)) between 1 and 100),
  last_cleanup_at timestamptz,
  last_cleanup_status text check (
    last_cleanup_status is null or last_cleanup_status in ('succeeded', 'partial', 'failed', 'skipped')
  ),
  last_cleanup_error text,
  updated_by uuid references public.user_profiles (id) on delete set null,
  updated_at timestamptz not null default timezone('utc', now())
);

insert into public.webpushr_asset_settings (workspace_id, image_retention_days)
values ('default', 30)
on conflict (workspace_id) do nothing;

create trigger trg_webpushr_asset_settings_updated_at
before update on public.webpushr_asset_settings
for each row execute function public.set_updated_at();

alter table public.webpushr_asset_settings enable row level security;
revoke all on public.webpushr_asset_settings from public, anon, authenticated;
grant select, insert, update on public.webpushr_asset_settings to service_role;

create table public.webpushr_asset_cleanup_runs (
  id uuid primary key default gen_random_uuid(),
  workspace_id text not null default 'default' check (workspace_id = 'default'),
  trigger text not null check (trigger in ('manual', 'scheduled', 'dry_run')),
  status text not null check (status in ('running', 'succeeded', 'partial', 'failed', 'skipped')),
  images_evaluated integer not null default 0 check (images_evaluated >= 0),
  images_deleted integer not null default 0 check (images_deleted >= 0),
  protected_skipped integer not null default 0 check (protected_skipped >= 0),
  failed_deletions integer not null default 0 check (failed_deletions >= 0),
  storage_reclaimed_bytes bigint not null default 0 check (storage_reclaimed_bytes >= 0),
  duration_ms integer not null default 0 check (duration_ms >= 0),
  lease_until timestamptz,
  started_at timestamptz not null default timezone('utc', now()),
  finished_at timestamptz,
  error text,
  requested_by uuid references public.user_profiles (id) on delete set null
);

-- Atomic concurrency lock: at most one running cleanup execution per workspace.
create unique index idx_webpushr_asset_cleanup_one_running
  on public.webpushr_asset_cleanup_runs (workspace_id)
  where status = 'running';

create index idx_webpushr_asset_cleanup_recent
  on public.webpushr_asset_cleanup_runs (workspace_id, started_at desc);

alter table public.webpushr_asset_cleanup_runs enable row level security;
revoke all on public.webpushr_asset_cleanup_runs from public, anon, authenticated;
grant select, insert, update on public.webpushr_asset_cleanup_runs to service_role;

-- Optional manual scheduling template (DO NOT enable automatically during migration):
-- Schedule daily at 02:00 Asia/Jakarta (19:00 UTC previous day):
--   select cron.schedule('webpushr-asset-cleanup', '0 19 * * *', $$
--     select net.http_post(
--       url := (select decrypted_secret from vault.decrypted_secrets where name = 'webpushr_asset_cleanup_url' limit 1),
--       headers := jsonb_build_object(
--         'Content-Type', 'application/json',
--         'Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'webpushr_asset_cleanup_secret' limit 1)
--       ),
--       body := jsonb_build_object('mode', 'execute'),
--       timeout_milliseconds := 10000
--     );
--   $$);
