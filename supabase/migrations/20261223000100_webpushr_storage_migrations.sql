-- Phase 9.3.5: Webpushr storage provider switching, resumable bidirectional asset migration,
-- recovery copy metadata, and atomic migration claims.
-- Forward-only migration: does NOT modify any previously applied migrations (#1-#38).
-- Do NOT apply automatically to production; run via approved Supabase CLI workflow.

-- 1. Extend campaign asset metadata with optimistic concurrency & retained source recovery fields.
alter table public.webpushr_campaign_assets
  add column if not exists storage_revision uuid not null default gen_random_uuid(),
  add column if not exists active_migration_id uuid,
  add column if not exists retained_source_provider text
    check (
      retained_source_provider is null
      or retained_source_provider in ('filesystem', 'supabase', 'object_storage')
    ),
  add column if not exists retained_source_bucket text,
  add column if not exists retained_source_connection_id uuid
    references public.object_storage_connections (id) on delete restrict,
  add column if not exists retained_source_key text,
  add column if not exists retained_source_expires_at timestamptz,
  add column if not exists retained_source_migration_id uuid,
  add column if not exists retained_source_verified_at timestamptz;

create index if not exists idx_webpushr_campaign_assets_retained_source
  on public.webpushr_campaign_assets (workspace_id, retained_source_expires_at)
  where deleted_at is null and retained_source_key is not null;

create index if not exists idx_webpushr_campaign_assets_retained_connection
  on public.webpushr_campaign_assets (workspace_id, retained_source_connection_id)
  where deleted_at is null and retained_source_connection_id is not null;

create index if not exists idx_webpushr_campaign_assets_active_migration
  on public.webpushr_campaign_assets (workspace_id, active_migration_id)
  where deleted_at is null and active_migration_id is not null;

-- 2. Storage migration batches (server-only, one active running batch per workspace).
create table if not exists public.webpushr_storage_migrations (
  id uuid primary key default gen_random_uuid(),
  workspace_id text not null default 'default' check (workspace_id = 'default'),
  kind text not null default 'migration' check (kind in ('migration', 'rollback')),
  source_provider text not null check (source_provider in ('filesystem', 'supabase', 'object_storage')),
  source_bucket text,
  source_connection_id uuid references public.object_storage_connections (id) on delete restrict,
  destination_provider text not null check (destination_provider in ('filesystem', 'supabase', 'object_storage')),
  destination_bucket text,
  destination_connection_id uuid references public.object_storage_connections (id) on delete restrict,
  status text not null default 'running' check (
    status in ('running', 'paused', 'completed', 'completed_with_errors', 'stopped', 'failed')
  ),
  retention_days integer not null default 7 check (retention_days between 1 and 90),
  total_assets integer not null default 0 check (total_assets >= 0),
  completed_assets integer not null default 0 check (completed_assets >= 0),
  processing_assets integer not null default 0 check (processing_assets >= 0),
  failed_assets integer not null default 0 check (failed_assets >= 0),
  skipped_assets integer not null default 0 check (skipped_assets >= 0),
  transferred_bytes bigint not null default 0 check (transferred_bytes >= 0),
  lease_owner text,
  lease_until timestamptz,
  requested_by uuid references public.user_profiles (id) on delete set null,
  started_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now()),
  finished_at timestamptz,
  error text
);

create unique index if not exists idx_webpushr_storage_migrations_one_running
  on public.webpushr_storage_migrations (workspace_id)
  where status = 'running';

create index if not exists idx_webpushr_storage_migrations_recent
  on public.webpushr_storage_migrations (workspace_id, started_at desc);

create trigger trg_webpushr_storage_migrations_updated_at
before update on public.webpushr_storage_migrations
for each row execute function public.set_updated_at();

alter table public.webpushr_storage_migrations enable row level security;
revoke all on public.webpushr_storage_migrations from public, anon, authenticated;
grant select, insert, update on public.webpushr_storage_migrations to service_role;

-- 3. Per-asset migration checkpoints & ambiguous-upload tracking (server-only).
create table if not exists public.webpushr_storage_migration_items (
  id uuid primary key default gen_random_uuid(),
  migration_id uuid not null references public.webpushr_storage_migrations (id) on delete cascade,
  asset_id uuid not null references public.webpushr_campaign_assets (id) on delete cascade,
  workspace_id text not null default 'default' check (workspace_id = 'default'),
  status text not null default 'pending' check (
    status in ('pending', 'processing', 'uploading', 'verifying', 'migrated', 'rolled_back', 'skipped', 'failed')
  ),
  source_provider text not null check (source_provider in ('filesystem', 'supabase', 'object_storage')),
  source_bucket text,
  source_connection_id uuid references public.object_storage_connections (id) on delete restrict,
  source_key text not null,
  source_revision uuid not null,
  destination_provider text not null check (destination_provider in ('filesystem', 'supabase', 'object_storage')),
  destination_bucket text,
  destination_connection_id uuid references public.object_storage_connections (id) on delete restrict,
  destination_key text not null,
  expected_size_bytes integer not null check (expected_size_bytes >= 0),
  expected_checksum text not null check (expected_checksum ~ '^[0-9a-f]{64}$'),
  verified_size_bytes integer check (verified_size_bytes is null or verified_size_bytes >= 0),
  verified_checksum text check (verified_checksum is null or verified_checksum ~ '^[0-9a-f]{64}$'),
  upload_started_at timestamptz,
  upload_ambiguous boolean not null default false,
  source_retained_until timestamptz,
  source_cleaned_at timestamptz,
  attempts integer not null default 0 check (attempts >= 0),
  last_error text,
  lease_until timestamptz,
  updated_at timestamptz not null default timezone('utc', now()),
  completed_at timestamptz,
  unique (migration_id, asset_id)
);

create index if not exists idx_webpushr_storage_migration_items_claim
  on public.webpushr_storage_migration_items (migration_id, status, updated_at asc);

create index if not exists idx_webpushr_storage_migration_items_asset
  on public.webpushr_storage_migration_items (workspace_id, asset_id);

create trigger trg_webpushr_storage_migration_items_updated_at
before update on public.webpushr_storage_migration_items
for each row execute function public.set_updated_at();

alter table public.webpushr_storage_migration_items enable row level security;
revoke all on public.webpushr_storage_migration_items from public, anon, authenticated;
grant select, insert, update on public.webpushr_storage_migration_items to service_role;

-- 4. Optional FK back from active_migration_id to webpushr_storage_migrations.
do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conname = 'webpushr_campaign_assets_active_migration_fk'
  ) then
    alter table public.webpushr_campaign_assets
      add constraint webpushr_campaign_assets_active_migration_fk
      foreign key (active_migration_id)
      references public.webpushr_storage_migrations (id)
      on delete set null;
  end if;
end $$;

-- 5. Atomic claim RPC for bounded worker steps (service_role only).
create or replace function public.claim_webpushr_storage_migration_item(
  p_migration_id uuid,
  p_lease_seconds integer default 120
)
returns setof public.webpushr_storage_migration_items
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_now timestamptz := timezone('utc', now());
  v_lease_until timestamptz := v_now + make_interval(secs => greatest(30, least(p_lease_seconds, 600)));
  v_item public.webpushr_storage_migration_items%rowtype;
begin
  select i.*
    into v_item
  from public.webpushr_storage_migration_items i
  join public.webpushr_storage_migrations m on m.id = i.migration_id
  where i.migration_id = p_migration_id
    and m.status = 'running'
    and (
      i.status = 'pending'
      or (
        i.status in ('processing', 'uploading', 'verifying')
        and (i.lease_until is null or i.lease_until < v_now)
      )
    )
  order by
    case when i.status in ('processing', 'uploading', 'verifying') then 0 else 1 end,
    i.updated_at asc
  for update of i skip locked
  limit 1;

  if not found then
    return;
  end if;

  update public.webpushr_storage_migration_items
     set status = case when v_item.upload_ambiguous then 'verifying' else 'processing' end,
         attempts = v_item.attempts + 1,
         lease_until = v_lease_until,
         updated_at = v_now
   where id = v_item.id
  returning * into v_item;

  update public.webpushr_campaign_assets
     set active_migration_id = p_migration_id
   where id = v_item.asset_id
     and workspace_id = 'default'
     and deleted_at is null
     and (active_migration_id is null or active_migration_id = p_migration_id);

  if not found then
    update public.webpushr_storage_migration_items
       set status = 'skipped',
           last_error = 'Asset is unavailable or reserved by another migration.',
           lease_until = null,
           completed_at = v_now,
           updated_at = v_now
     where id = v_item.id
    returning * into v_item;
  end if;

  return next v_item;
end;
$$;

revoke all on function public.claim_webpushr_storage_migration_item(uuid, integer) from public, anon, authenticated;
grant execute on function public.claim_webpushr_storage_migration_item(uuid, integer) to service_role;

-- 6. Atomic recompute counters RPC for migration batch (service_role only).
create or replace function public.recompute_webpushr_storage_migration_counters(
  p_migration_id uuid
)
returns public.webpushr_storage_migrations
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row public.webpushr_storage_migrations%rowtype;
  v_total integer;
  v_completed integer;
  v_processing integer;
  v_failed integer;
  v_skipped integer;
  v_pending integer;
  v_bytes bigint;
begin
  select
    count(*)::integer,
    count(*) filter (where status in ('migrated', 'rolled_back'))::integer,
    count(*) filter (where status in ('processing', 'uploading', 'verifying'))::integer,
    count(*) filter (where status = 'failed')::integer,
    count(*) filter (where status = 'skipped')::integer,
    count(*) filter (where status = 'pending')::integer,
    coalesce(sum(verified_size_bytes) filter (where status in ('migrated', 'rolled_back')), 0)::bigint
  into v_total, v_completed, v_processing, v_failed, v_skipped, v_pending, v_bytes
  from public.webpushr_storage_migration_items
  where migration_id = p_migration_id;

  update public.webpushr_storage_migrations
     set total_assets = coalesce(v_total, 0),
         completed_assets = coalesce(v_completed, 0),
         processing_assets = coalesce(v_processing, 0),
         failed_assets = coalesce(v_failed, 0),
         skipped_assets = coalesce(v_skipped, 0),
         transferred_bytes = coalesce(v_bytes, 0),
         status = case
           when status = 'running' and coalesce(v_pending, 0) = 0 and coalesce(v_processing, 0) = 0 then
             case when coalesce(v_failed, 0) > 0 then 'completed_with_errors' else 'completed' end
           else status
         end,
         finished_at = case
           when status = 'running' and coalesce(v_pending, 0) = 0 and coalesce(v_processing, 0) = 0 then
             timezone('utc', now())
           else finished_at
         end,
         updated_at = timezone('utc', now())
   where id = p_migration_id
  returning * into v_row;

  return v_row;
end;
$$;

revoke all on function public.recompute_webpushr_storage_migration_counters(uuid) from public, anon, authenticated;
grant execute on function public.recompute_webpushr_storage_migration_counters(uuid) to service_role;
