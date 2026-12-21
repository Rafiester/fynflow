-- Webpushr Phase 7.3: Automatic status sync lock & image retention fallback (TD-33).
-- Forward-only migration. Never mutates existing Phase 1–7.2 migrations.
-- No speculative backfill of first_observed_sent_at on historical rows.
-- Stores no API keys, auth tokens, raw headers, or raw provider payloads.

alter table public.webpushr_campaigns
  add column if not exists first_observed_sent_at timestamptz,
  add column if not exists image_retention_removed_at timestamptz;

create table if not exists public.webpushr_status_sync_lock (
  workspace_id text primary key default 'default' check (workspace_id = 'default'),
  lease_owner text,
  lease_expires_at timestamptz,
  last_run_at timestamptz,
  last_run_status text check (
    last_run_status is null or last_run_status in ('succeeded', 'partial', 'failed', 'skipped')
  ),
  last_processed_count integer not null default 0 check (last_processed_count >= 0),
  last_remaining_count integer not null default 0 check (last_remaining_count >= 0),
  updated_at timestamptz not null default timezone('utc', now())
);

insert into public.webpushr_status_sync_lock (workspace_id)
values ('default')
on conflict (workspace_id) do nothing;

create trigger trg_webpushr_status_sync_lock_updated_at
before update on public.webpushr_status_sync_lock
for each row execute function public.set_updated_at();

alter table public.webpushr_status_sync_lock enable row level security;
revoke all on public.webpushr_status_sync_lock from public, anon, authenticated;
grant select, insert, update on public.webpushr_status_sync_lock to service_role;

-- Atomic lease acquisition for automatic status synchronization cron.
-- Automatically recovers expired leases without duplicating concurrent runs.
create or replace function public.claim_webpushr_status_sync_lock(
  p_owner text,
  p_lease_seconds integer default 60
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_now timestamptz := timezone('utc', now());
  v_lease_end timestamptz := v_now + make_interval(secs => greatest(p_lease_seconds, 15));
  v_claimed text;
begin
  update public.webpushr_status_sync_lock
  set lease_owner = p_owner,
      lease_expires_at = v_lease_end
  where workspace_id = 'default'
    and (lease_expires_at is null or lease_expires_at < v_now)
  returning workspace_id into v_claimed;

  return v_claimed is not null;
end;
$$;

revoke all on function public.claim_webpushr_status_sync_lock(text, integer) from public, anon, authenticated;
grant execute on function public.claim_webpushr_status_sync_lock(text, integer) to service_role;

/*
-- Optional Supabase pg_cron template (DO NOT ENABLE until WEBPUSHR_STATUS_SYNC_ENABLED=true,
-- WEBPUSHR_AUTO_SYNC_ENABLED=true, and Vault secrets are configured by the owner):
--
-- Schedule: Daily at 23:00 WIB (16:00 UTC)
-- select cron.schedule(
--   'webpushr-status-sync',
--   '0 16 * * *',
--   $$
--   select net.http_get(
--     url := (select decrypted_secret from vault.decrypted_secrets where name = 'webpushr_status_sync_url'),
--     headers := jsonb_build_object(
--       'Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'webpushr_status_sync_secret')
--     )
--   );
--   $$
-- );
*/
