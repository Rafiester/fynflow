-- Phase 11.2: Multi-Website Webpushr Connections & Ownership Foundation (Migration #40)
-- Forward-only migration: preserves migrations #1–#39 and leaves singleton
-- public.webpushr_connection intact for zero-downtime deployment compatibility.
-- Do NOT apply automatically to production; run via approved Supabase CLI workflow.
--
-- Security & Safety Guarantees:
-- - Server-only RLS (zero anon/authenticated privileges; service_role only).
-- - Connection-bound v2 AAD encryption for new/rotated credentials; migrated legacy
--   row retains aad_version = 1 so existing encrypted credentials keep decrypting.
-- - Never guesses ownership for missing or ambiguous legacy fingerprints.
-- - Enforces CHECK (connection_ownership_status <> 'assigned' OR connection_id IS NOT NULL).
-- - Prevents cross-site provider_campaign_id collisions via scoped unique index.
-- - Preserves global public.webpushr_api_rate_limit until per-site limits are confirmed.
-- - Preserves workspace-shared Image Storage (webpushr_campaign_assets, storage_migrations).

-- 1. Multi-website connections table
create table if not exists public.webpushr_website_connections (
  id uuid primary key default gen_random_uuid(),
  workspace_id text not null default 'default' check (workspace_id = 'default'),
  website_name text not null check (char_length(btrim(website_name)) between 1 and 120),
  website_url text not null check (website_url ~ '^https://[^/?#@[:space:]]+$'),
  environment text not null default 'staging' check (
    environment in ('production', 'staging', 'development')
  ),
  encrypted_credentials text,
  encryption_key_version integer check (
    encryption_key_version is null or (encryption_key_version between 1 and 999)
  ),
  credential_scope text check (
    credential_scope is null or credential_scope ~ '^[a-f0-9]{64}$'
  ),
  api_key_mask text check (api_key_mask is null or char_length(api_key_mask) between 4 and 40),
  -- aad_version = 1 preserves decryption compatibility for migrated singleton row.
  -- New and rotated credentials always use aad_version = 2 bound to connection id.
  aad_version smallint not null default 2 check (aad_version in (1, 2)),
  connection_status text not null default 'not_configured' check (
    connection_status in ('not_configured', 'connected', 'verification_failed', 'disabled')
  ),
  enabled boolean not null default true,
  -- Independent per-connection delivery permission, always subordinate to global env flags.
  delivery_enabled boolean not null default false,
  timezone text not null default 'Asia/Jakarta' check (char_length(btrim(timezone)) between 1 and 100),
  default_delivery_time text not null default '11:00' check (
    default_delivery_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
  ),
  default_audience text not null default 'all_subscribers' check (
    default_audience = 'all_subscribers'
  ),
  verified_at timestamptz,
  credentials_rotated_at timestamptz,
  identity_acknowledged_at timestamptz,
  last_error_code text,
  is_legacy_migrated boolean not null default false,
  created_by uuid references public.user_profiles (id) on delete set null,
  updated_by uuid references public.user_profiles (id) on delete set null,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now()),
  revision uuid not null default gen_random_uuid(),
  check ((credential_scope is null) = (encrypted_credentials is null)),
  check ((credential_scope is null) = (encryption_key_version is null))
);

create unique index if not exists idx_webpushr_website_connections_unique_name
  on public.webpushr_website_connections (workspace_id, lower(btrim(website_name)));

create index if not exists idx_webpushr_website_connections_workspace_env
  on public.webpushr_website_connections (workspace_id, environment, enabled);

create trigger trg_webpushr_website_connections_updated_at
before update on public.webpushr_website_connections
for each row execute function public.set_updated_at();

alter table public.webpushr_website_connections enable row level security;
revoke all on public.webpushr_website_connections from public, anon, authenticated;
grant select, insert, update, delete on public.webpushr_website_connections to service_role;

-- 2. Multi-site enforcement control table (server-only singleton).
create table if not exists public.webpushr_connection_policy (
  workspace_id text primary key default 'default' check (workspace_id = 'default'),
  multi_site_enforced boolean not null default false,
  updated_at timestamptz not null default timezone('utc', now())
);

insert into public.webpushr_connection_policy (workspace_id, multi_site_enforced)
values ('default', false)
on conflict (workspace_id) do nothing;

alter table public.webpushr_connection_policy enable row level security;
revoke all on public.webpushr_connection_policy from public, anon, authenticated;
grant select, update on public.webpushr_connection_policy to service_role;

-- 3. Non-destructive backfill of existing singleton webpushr_connection (if configured).
insert into public.webpushr_website_connections (
  workspace_id,
  website_name,
  website_url,
  environment,
  encrypted_credentials,
  encryption_key_version,
  credential_scope,
  api_key_mask,
  aad_version,
  connection_status,
  enabled,
  delivery_enabled,
  timezone,
  default_delivery_time,
  default_audience,
  verified_at,
  is_legacy_migrated
)
select
  c.workspace_id,
  c.website_name,
  c.website_url,
  'production',
  c.encrypted_credentials,
  c.encryption_key_version,
  c.credential_scope,
  case when c.credential_scope is not null then 'LEGACY••••KEY' else null end,
  1, -- Preserve v1 AAD so existing encrypted ciphertext continues decrypting.
  case
    when c.credential_scope is not null and c.verified_at is not null then 'connected'
    when c.credential_scope is not null then 'verification_failed'
    else 'not_configured'
  end,
  true,
  false, -- Never auto-enable delivery during migration.
  c.timezone,
  c.default_delivery_time,
  c.default_audience,
  c.verified_at,
  true
from public.webpushr_connection c
where c.workspace_id = 'default'
  and c.website_name is not null
  and c.website_url is not null
  and not exists (
    select 1
    from public.webpushr_website_connections w
    where w.workspace_id = 'default'
      and w.is_legacy_migrated = true
  );

-- 4. Ownership columns across campaigns, attempts, batches, batch items, and delivery stats.
alter table public.webpushr_campaigns
  add column if not exists connection_id uuid
    references public.webpushr_website_connections (id) on delete restrict,
  add column if not exists connection_ownership_status text not null default 'legacy_unassigned'
    check (connection_ownership_status in ('assigned', 'legacy_unassigned', 'ambiguous'));

alter table public.webpushr_campaigns
  drop constraint if exists webpushr_campaigns_ownership_consistency_check;
alter table public.webpushr_campaigns
  add constraint webpushr_campaigns_ownership_consistency_check
  check (connection_ownership_status <> 'assigned' or connection_id is not null);

create index if not exists idx_webpushr_campaigns_connection
  on public.webpushr_campaigns (workspace_id, connection_id, planned_at desc);

create unique index if not exists idx_webpushr_campaigns_conn_provider_id
  on public.webpushr_campaigns (connection_id, provider_campaign_id)
  where connection_id is not null and provider_campaign_id is not null;

alter table public.webpushr_campaign_schedule_attempts
  add column if not exists connection_id uuid
    references public.webpushr_website_connections (id) on delete restrict;

create index if not exists idx_webpushr_schedule_attempts_connection
  on public.webpushr_campaign_schedule_attempts (workspace_id, connection_id, created_at desc);

alter table public.webpushr_schedule_batches
  add column if not exists connection_id uuid
    references public.webpushr_website_connections (id) on delete restrict;

create index if not exists idx_webpushr_schedule_batches_connection
  on public.webpushr_schedule_batches (workspace_id, connection_id, created_at desc);

alter table public.webpushr_schedule_batch_items
  add column if not exists connection_id uuid
    references public.webpushr_website_connections (id) on delete restrict;

create index if not exists idx_webpushr_schedule_batch_items_connection
  on public.webpushr_schedule_batch_items (workspace_id, connection_id);

alter table public.webpushr_campaign_delivery_stats
  add column if not exists connection_id uuid
    references public.webpushr_website_connections (id) on delete restrict;

create index if not exists idx_webpushr_delivery_stats_connection
  on public.webpushr_campaign_delivery_stats (workspace_id, connection_id);

-- 5. Safe deterministic backfill ONLY when server-derived fingerprint matches exactly.
-- Missing or ambiguous fingerprints stay 'legacy_unassigned' / 'ambiguous' — never guessed.
do $$
declare
  v_legacy_id uuid;
  v_legacy_fp text;
begin
  select
    w.id,
    substring(encode(sha256(convert_to(w.website_url || '|' || w.credential_scope, 'UTF8')), 'hex'), 1, 32)
  into v_legacy_id, v_legacy_fp
  from public.webpushr_website_connections w
  where w.workspace_id = 'default'
    and w.is_legacy_migrated = true
    and w.credential_scope is not null
  limit 1;

  if v_legacy_id is null or v_legacy_fp is null then
    return;
  end if;

  update public.webpushr_campaigns
     set connection_id = v_legacy_id,
         connection_ownership_status = 'assigned'
   where workspace_id = 'default'
     and connection_id is null
     and connection_fingerprint = v_legacy_fp;

  update public.webpushr_campaign_schedule_attempts
     set connection_id = v_legacy_id
   where workspace_id = 'default'
     and connection_id is null
     and connection_fingerprint = v_legacy_fp;

  update public.webpushr_schedule_batches
     set connection_id = v_legacy_id
   where workspace_id = 'default'
     and connection_id is null
     and connection_fingerprint = v_legacy_fp;

  update public.webpushr_schedule_batch_items bi
     set connection_id = b.connection_id
    from public.webpushr_schedule_batches b
   where bi.batch_id = b.id
     and bi.connection_id is null
     and b.connection_id is not null;

  update public.webpushr_campaign_delivery_stats
     set connection_id = v_legacy_id
   where workspace_id = 'default'
     and connection_id is null
     and connection_fingerprint = v_legacy_fp;
end $$;

-- 6. Guard legacy 9-arg RPC so it cannot bypass multi-site enforcement once active.
create or replace function public.claim_webpushr_campaign_schedule(
  p_campaign_id uuid,
  p_expected_revision uuid,
  p_operation_id uuid,
  p_requested_by uuid,
  p_connection_fingerprint text,
  p_send_at_formatted text,
  p_planned_at timestamptz,
  p_timezone text,
  p_image_asset_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_campaign public.webpushr_campaigns%rowtype;
  v_existing_attempt public.webpushr_campaign_schedule_attempts%rowtype;
  v_attempt_id uuid;
  v_enforced boolean := false;
begin
  select coalesce(p.multi_site_enforced, false)
    into v_enforced
  from public.webpushr_connection_policy p
  where p.workspace_id = 'default';

  if v_enforced or exists (
    select 1
    from public.webpushr_website_connections w
    where w.workspace_id = 'default'
      and w.is_legacy_migrated = false
  ) then
    return jsonb_build_object(
      'claimed', false,
      'reason', 'multi_site_enforcement_active'
    );
  end if;

  select * into v_existing_attempt
  from public.webpushr_campaign_schedule_attempts
  where operation_id = p_operation_id;

  if found then
    return jsonb_build_object(
      'claimed', false,
      'reason', 'duplicate_operation',
      'attempt_id', v_existing_attempt.id,
      'attempt_status', v_existing_attempt.status,
      'provider_campaign_id', v_existing_attempt.provider_campaign_id
    );
  end if;

  select * into v_campaign
  from public.webpushr_campaigns
  where id = p_campaign_id and workspace_id = 'default'
  for update;

  if not found then
    return jsonb_build_object('claimed', false, 'reason', 'not_found');
  end if;

  if v_campaign.status <> 'draft' then
    return jsonb_build_object('claimed', false, 'reason', 'invalid_status', 'status', v_campaign.status);
  end if;

  if v_campaign.provider_campaign_id is not null then
    return jsonb_build_object('claimed', false, 'reason', 'already_has_provider_id');
  end if;

  if v_campaign.revision <> p_expected_revision then
    return jsonb_build_object('claimed', false, 'reason', 'revision_conflict');
  end if;

  if v_campaign.connection_ownership_status = 'ambiguous' then
    return jsonb_build_object('claimed', false, 'reason', 'ambiguous_connection_ownership');
  end if;

  if exists (
    select 1
    from public.webpushr_campaign_schedule_attempts
    where campaign_id = p_campaign_id
      and status in ('pending', 'submitting', 'unknown')
  ) then
    return jsonb_build_object('claimed', false, 'reason', 'active_attempt_exists');
  end if;

  update public.webpushr_campaigns
  set status = 'scheduling',
      connection_fingerprint = p_connection_fingerprint,
      last_schedule_error_code = null,
      last_schedule_error = null,
      revision = gen_random_uuid()
  where id = p_campaign_id;

  insert into public.webpushr_campaign_schedule_attempts (
    workspace_id, campaign_id, operation_id, status, requested_by,
    campaign_revision, connection_id, connection_fingerprint,
    send_at_formatted, planned_at, timezone, image_asset_id
  ) values (
    'default', p_campaign_id, p_operation_id, 'submitting', p_requested_by,
    p_expected_revision, v_campaign.connection_id, p_connection_fingerprint,
    p_send_at_formatted, p_planned_at, p_timezone, p_image_asset_id
  )
  returning id into v_attempt_id;

  return jsonb_build_object('claimed', true, 'attempt_id', v_attempt_id);
end;
$$;

-- 7. New multi-connection atomic claim RPC enforcing explicit connection ownership & delivery_enabled.
create or replace function public.claim_webpushr_campaign_schedule_v2(
  p_connection_id uuid,
  p_campaign_id uuid,
  p_expected_revision uuid,
  p_operation_id uuid,
  p_requested_by uuid,
  p_connection_fingerprint text,
  p_send_at_formatted text,
  p_planned_at timestamptz,
  p_timezone text,
  p_image_asset_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_conn public.webpushr_website_connections%rowtype;
  v_campaign public.webpushr_campaigns%rowtype;
  v_existing_attempt public.webpushr_campaign_schedule_attempts%rowtype;
  v_attempt_id uuid;
begin
  select * into v_existing_attempt
  from public.webpushr_campaign_schedule_attempts
  where operation_id = p_operation_id;

  if found then
    return jsonb_build_object(
      'claimed', false,
      'reason', 'duplicate_operation',
      'attempt_id', v_existing_attempt.id,
      'attempt_status', v_existing_attempt.status,
      'provider_campaign_id', v_existing_attempt.provider_campaign_id
    );
  end if;

  select * into v_conn
  from public.webpushr_website_connections
  where id = p_connection_id and workspace_id = 'default';

  if not found then
    return jsonb_build_object('claimed', false, 'reason', 'connection_not_found');
  end if;

  if not v_conn.enabled or v_conn.connection_status <> 'connected' then
    return jsonb_build_object('claimed', false, 'reason', 'connection_unavailable');
  end if;

  if not v_conn.delivery_enabled then
    return jsonb_build_object('claimed', false, 'reason', 'connection_delivery_disabled');
  end if;

  if v_conn.verified_at is null then
    return jsonb_build_object('claimed', false, 'reason', 'connection_unverified');
  end if;

  select * into v_campaign
  from public.webpushr_campaigns
  where id = p_campaign_id and workspace_id = 'default'
  for update;

  if not found then
    return jsonb_build_object('claimed', false, 'reason', 'not_found');
  end if;

  if v_conn.credentials_rotated_at is not null
     and (v_campaign.reviewed_at is null or v_conn.credentials_rotated_at > v_campaign.reviewed_at)
  then
    return jsonb_build_object('claimed', false, 'reason', 'approval_stale_after_credential_rotation');
  end if;

  if v_campaign.connection_ownership_status <> 'assigned' or v_campaign.connection_id is null then
    return jsonb_build_object('claimed', false, 'reason', 'ownership_unassigned');
  end if;

  if v_campaign.connection_id <> p_connection_id then
    return jsonb_build_object('claimed', false, 'reason', 'connection_mismatch');
  end if;

  if v_campaign.status <> 'draft' then
    return jsonb_build_object('claimed', false, 'reason', 'invalid_status', 'status', v_campaign.status);
  end if;

  if v_campaign.provider_campaign_id is not null then
    return jsonb_build_object('claimed', false, 'reason', 'already_has_provider_id');
  end if;

  if v_campaign.revision <> p_expected_revision then
    return jsonb_build_object('claimed', false, 'reason', 'revision_conflict');
  end if;

  if exists (
    select 1
    from public.webpushr_campaign_schedule_attempts
    where campaign_id = p_campaign_id
      and status in ('pending', 'submitting', 'unknown')
  ) then
    return jsonb_build_object('claimed', false, 'reason', 'active_attempt_exists');
  end if;

  update public.webpushr_campaigns
  set status = 'scheduling',
      connection_fingerprint = p_connection_fingerprint,
      last_schedule_error_code = null,
      last_schedule_error = null,
      revision = gen_random_uuid()
  where id = p_campaign_id;

  insert into public.webpushr_campaign_schedule_attempts (
    workspace_id, campaign_id, operation_id, status, requested_by,
    campaign_revision, connection_id, connection_fingerprint,
    send_at_formatted, planned_at, timezone, image_asset_id
  ) values (
    'default', p_campaign_id, p_operation_id, 'submitting', p_requested_by,
    p_expected_revision, p_connection_id, p_connection_fingerprint,
    p_send_at_formatted, p_planned_at, p_timezone, p_image_asset_id
  )
  returning id into v_attempt_id;

  return jsonb_build_object('claimed', true, 'attempt_id', v_attempt_id);
end;
$$;

revoke all on function public.claim_webpushr_campaign_schedule_v2(
  uuid, uuid, uuid, uuid, uuid, text, text, timestamptz, text, uuid
) from public, anon, authenticated;

grant execute on function public.claim_webpushr_campaign_schedule_v2(
  uuid, uuid, uuid, uuid, uuid, text, text, timestamptz, text, uuid
) to service_role;

-- 8. Parent-child website ownership consistency triggers.
-- Prevents cross-website corruption across campaigns, attempts, batches, batch items, and stats.
create or replace function public.enforce_webpushr_child_connection_consistency()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_campaign_conn uuid;
  v_batch_conn uuid;
begin
  if tg_table_name in ('webpushr_campaign_schedule_attempts', 'webpushr_campaign_delivery_stats') then
    select c.connection_id into v_campaign_conn
    from public.webpushr_campaigns c
    where c.id = new.campaign_id;

    if v_campaign_conn is not null and new.connection_id is not null and new.connection_id <> v_campaign_conn then
      raise exception 'Cross-website connection_id mismatch between % and webpushr_campaigns', tg_table_name
        using errcode = '23514';
    end if;

    if new.connection_id is null and v_campaign_conn is not null then
      new.connection_id := v_campaign_conn;
    end if;
  elsif tg_table_name = 'webpushr_schedule_batch_items' then
    select b.connection_id into v_batch_conn
    from public.webpushr_schedule_batches b
    where b.id = new.batch_id;

    select c.connection_id into v_campaign_conn
    from public.webpushr_campaigns c
    where c.id = new.campaign_id;

    if v_batch_conn is not null and v_campaign_conn is not null and v_batch_conn <> v_campaign_conn then
      raise exception 'Cross-website mismatch between schedule batch and campaign'
        using errcode = '23514';
    end if;

    if new.connection_id is not null and v_batch_conn is not null and new.connection_id <> v_batch_conn then
      raise exception 'Cross-website mismatch between batch item and schedule batch'
        using errcode = '23514';
    end if;

    if new.connection_id is not null and v_campaign_conn is not null and new.connection_id <> v_campaign_conn then
      raise exception 'Cross-website mismatch between batch item and campaign'
        using errcode = '23514';
    end if;

    if new.connection_id is null then
      new.connection_id := coalesce(v_batch_conn, v_campaign_conn);
    end if;
  end if;

  return new;
end;
$$;

revoke all on function public.enforce_webpushr_child_connection_consistency()
  from public, anon, authenticated;

drop trigger if exists trg_webpushr_attempts_conn_consistency on public.webpushr_campaign_schedule_attempts;
create trigger trg_webpushr_attempts_conn_consistency
before insert or update of connection_id, campaign_id on public.webpushr_campaign_schedule_attempts
for each row execute function public.enforce_webpushr_child_connection_consistency();

drop trigger if exists trg_webpushr_batch_items_conn_consistency on public.webpushr_schedule_batch_items;
create trigger trg_webpushr_batch_items_conn_consistency
before insert or update of connection_id, batch_id, campaign_id on public.webpushr_schedule_batch_items
for each row execute function public.enforce_webpushr_child_connection_consistency();

drop trigger if exists trg_webpushr_delivery_stats_conn_consistency on public.webpushr_campaign_delivery_stats;
create trigger trg_webpushr_delivery_stats_conn_consistency
before insert or update of connection_id, campaign_id on public.webpushr_campaign_delivery_stats
for each row execute function public.enforce_webpushr_child_connection_consistency();
