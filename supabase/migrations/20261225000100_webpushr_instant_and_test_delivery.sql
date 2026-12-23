-- Phase 11.11: Instant delivery (Send Now) and single-subscriber test delivery (Send Test).
-- Forward-only migration #41. Migrations #1–#40 remain untouched.
-- Do NOT apply automatically to production; run via the approved Supabase CLI workflow.
--
-- Safety guarantees:
-- - Send Now / Send Test are permitted ONLY for 'staging' and 'development' website
--   connections; 'production' connections are rejected inside the atomic claim RPCs.
-- - Both RPCs require connection enabled + connected + verified + delivery_enabled.
-- - Test deliveries are stored in a separate table and never touch webpushr_campaigns,
--   webpushr_campaign_delivery_stats, or any reporting source.
-- - Subscriber IDs are stored only as a masked suffix (never the full identifier).
-- - Atomic claims, operation-id idempotency, and the "one active/ambiguous attempt per
--   campaign" index prevent duplicate or concurrent instant deliveries.

-- 1. Delivery mode on schedule attempts (existing rows are scheduled deliveries).
alter table public.webpushr_campaign_schedule_attempts
  add column if not exists delivery_mode text not null default 'scheduled';

alter table public.webpushr_campaign_schedule_attempts
  drop constraint if exists webpushr_schedule_attempts_delivery_mode_check;
alter table public.webpushr_campaign_schedule_attempts
  add constraint webpushr_schedule_attempts_delivery_mode_check
  check (delivery_mode in ('scheduled', 'instant'));

-- 2. Separate test delivery audit table (excluded from campaign reporting by design).
create table if not exists public.webpushr_test_deliveries (
  id uuid primary key default gen_random_uuid(),
  workspace_id text not null default 'default' check (workspace_id = 'default'),
  connection_id uuid not null
    references public.webpushr_website_connections (id) on delete restrict,
  campaign_id uuid references public.webpushr_campaigns (id) on delete set null,
  operation_id uuid not null unique,
  subscriber_mask text not null check (char_length(subscriber_mask) between 1 and 16),
  notification_title text,
  status text not null check (status in ('submitting', 'accepted', 'rejected', 'unknown')),
  image_ignored boolean not null default false,
  provider_response_id text,
  error_code text,
  error_message text,
  requested_by uuid references public.user_profiles (id) on delete set null,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now()),
  finished_at timestamptz
);

create index if not exists idx_webpushr_test_deliveries_connection
  on public.webpushr_test_deliveries (workspace_id, connection_id, created_at desc);

create index if not exists idx_webpushr_test_deliveries_campaign
  on public.webpushr_test_deliveries (campaign_id, created_at desc)
  where campaign_id is not null;

create trigger trg_webpushr_test_deliveries_updated_at
before update on public.webpushr_test_deliveries
for each row execute function public.set_updated_at();

alter table public.webpushr_test_deliveries enable row level security;
-- Clear inherited default grants (including TRUNCATE) before granting audit access.
revoke all on public.webpushr_test_deliveries from public, anon, authenticated, service_role;
grant select, insert, update on public.webpushr_test_deliveries to service_role;

-- 3. Atomic Send Now claim (instant delivery, no future timestamp required).
create or replace function public.claim_webpushr_campaign_instant_v1(
  p_connection_id uuid,
  p_connection_updated_at timestamptz,
  p_campaign_id uuid,
  p_expected_revision uuid,
  p_operation_id uuid,
  p_requested_by uuid,
  p_connection_fingerprint text,
  p_content_fingerprint text,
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
  where id = p_connection_id and workspace_id = 'default' for share;

  if not found then
    return jsonb_build_object('claimed', false, 'reason', 'connection_not_found');
  end if;

  if v_conn.updated_at is distinct from p_connection_updated_at then
    return jsonb_build_object('claimed', false, 'reason', 'connection_changed');
  end if;

  if not v_conn.enabled or v_conn.connection_status <> 'connected' then
    return jsonb_build_object('claimed', false, 'reason', 'connection_unavailable');
  end if;

  if v_conn.environment not in ('staging', 'development') then
    return jsonb_build_object('claimed', false, 'reason', 'environment_not_permitted');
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

  if v_campaign.source_approval_status in ('pending','rejected')
     or v_campaign.review_status in ('blocked','needs_review')
     or nullif(p_content_fingerprint, '') is null
     or not coalesce(
       (v_campaign.review_status = 'confirmed' and v_campaign.reviewed_content_fingerprint = p_content_fingerprint)
       or (v_campaign.source_provenance = 'import' and v_campaign.source_approval_status = 'approved'
           and v_campaign.source_approved_fingerprint = p_content_fingerprint), false) then
    return jsonb_build_object('claimed', false, 'reason', 'review_required');
  end if;
  if v_campaign.image_asset_id is distinct from p_image_asset_id
     or v_campaign.image_review_status in ('needs_review','ambiguous','unmatched')
     or (p_image_asset_id is not null and v_campaign.image_review_status is distinct from 'confirmed') then
    return jsonb_build_object('claimed', false, 'reason', 'image_review_required');
  end if;
  if v_campaign.revision is distinct from p_expected_revision then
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
    send_at_formatted, planned_at, timezone, image_asset_id, delivery_mode
  ) values (
    'default', p_campaign_id, p_operation_id, 'submitting', p_requested_by,
    p_expected_revision, p_connection_id, p_connection_fingerprint,
    'instant', now(), v_campaign.timezone, p_image_asset_id, 'instant'
  )
  returning id into v_attempt_id;

  return jsonb_build_object('claimed', true, 'attempt_id', v_attempt_id);
end;
$$;

revoke all on function public.claim_webpushr_campaign_instant_v1(
  uuid, timestamptz, uuid, uuid, uuid, uuid, text, text, uuid
) from public, anon, authenticated;

grant execute on function public.claim_webpushr_campaign_instant_v1(
  uuid, timestamptz, uuid, uuid, uuid, uuid, text, text, uuid
) to service_role;

-- 4. Atomic Send Test claim (single subscriber; never mutates the campaign draft).
create or replace function public.claim_webpushr_test_delivery_v1(
  p_connection_id uuid,
  p_connection_updated_at timestamptz,
  p_campaign_id uuid,
  p_operation_id uuid,
  p_requested_by uuid,
  p_expected_revision uuid,
  p_subscriber_mask text,
  p_notification_title text,
  p_image_ignored boolean
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_conn public.webpushr_website_connections%rowtype;
  v_campaign public.webpushr_campaigns%rowtype;
  v_existing public.webpushr_test_deliveries%rowtype;
  v_test_id uuid;
begin
  select * into v_existing
  from public.webpushr_test_deliveries
  where operation_id = p_operation_id;

  if found then
    return jsonb_build_object(
      'claimed', false,
      'reason', 'duplicate_operation',
      'test_id', v_existing.id,
      'test_status', v_existing.status
    );
  end if;

  select * into v_conn
  from public.webpushr_website_connections
  where id = p_connection_id and workspace_id = 'default' for share;

  if not found then
    return jsonb_build_object('claimed', false, 'reason', 'connection_not_found');
  end if;

  if v_conn.updated_at is distinct from p_connection_updated_at then
    return jsonb_build_object('claimed', false, 'reason', 'connection_changed');
  end if;

  if not v_conn.enabled or v_conn.connection_status <> 'connected' then
    return jsonb_build_object('claimed', false, 'reason', 'connection_unavailable');
  end if;

  if v_conn.environment not in ('staging', 'development') then
    return jsonb_build_object('claimed', false, 'reason', 'environment_not_permitted');
  end if;

  if not v_conn.delivery_enabled then
    return jsonb_build_object('claimed', false, 'reason', 'connection_delivery_disabled');
  end if;

  if v_conn.verified_at is null then
    return jsonb_build_object('claimed', false, 'reason', 'connection_unverified');
  end if;

  select * into v_campaign
  from public.webpushr_campaigns
  where id = p_campaign_id and workspace_id = 'default' for update;

  if not found then
    return jsonb_build_object('claimed', false, 'reason', 'not_found');
  end if;

  if v_campaign.connection_ownership_status <> 'assigned' or v_campaign.connection_id is null then
    return jsonb_build_object('claimed', false, 'reason', 'ownership_unassigned');
  end if;

  if v_campaign.connection_id <> p_connection_id then
    return jsonb_build_object('claimed', false, 'reason', 'connection_mismatch');
  end if;

  if v_campaign.revision is distinct from p_expected_revision or v_campaign.status <> 'draft'
     or v_campaign.provider_campaign_id is not null then
    return jsonb_build_object('claimed', false, 'reason', 'revision_conflict');
  end if;
  if exists (select 1 from public.webpushr_test_deliveries
             where campaign_id = p_campaign_id and status = 'submitting') then
    return jsonb_build_object('claimed', false, 'reason', 'active_attempt_exists');
  end if;

  insert into public.webpushr_test_deliveries (
    workspace_id, connection_id, campaign_id, operation_id, subscriber_mask,
    notification_title, status, image_ignored, requested_by
  ) values (
    'default', p_connection_id, p_campaign_id, p_operation_id, p_subscriber_mask,
    left(p_notification_title, 100), 'submitting', coalesce(p_image_ignored, false), p_requested_by
  )
  returning id into v_test_id;

  return jsonb_build_object('claimed', true, 'test_id', v_test_id);
end;
$$;

revoke all on function public.claim_webpushr_test_delivery_v1(
  uuid, timestamptz, uuid, uuid, uuid, uuid, text, text, boolean
) from public, anon, authenticated;

grant execute on function public.claim_webpushr_test_delivery_v1(
  uuid, timestamptz, uuid, uuid, uuid, uuid, text, text, boolean
) to service_role;

-- Finalize both rows in one transaction. Keep the original draft time on rejection.
create function public.finish_webpushr_instant_v1(
  p_attempt_id uuid, p_outcome text, p_provider_id text, p_code text, p_message text,
  p_published boolean
) returns boolean language plpgsql security invoker set search_path = '' as $$
declare
  a public.webpushr_campaign_schedule_attempts%rowtype;
begin
  select * into strict a from public.webpushr_campaign_schedule_attempts
    where id = p_attempt_id and delivery_mode = 'instant' and status = 'submitting' for update;
  if p_outcome not in ('accepted','rejected','unknown')
     or (p_outcome = 'accepted' and nullif(p_provider_id, '') is null) then
    raise exception 'Invalid instant outcome';
  end if;
  update public.webpushr_campaigns
    set status = case p_outcome when 'accepted' then 'scheduled' when 'rejected' then 'draft' else 'schedule_unknown' end,
        planned_at = case when p_outcome = 'rejected' then planned_at else a.planned_at end,
        provider_campaign_id = p_provider_id,
        scheduled_at = case when p_outcome = 'accepted' then now() end,
        scheduled_by = case when p_outcome = 'accepted' then a.requested_by end,
        last_schedule_error_code = p_code, last_schedule_error = left(p_message, 240)
    where id = a.campaign_id and connection_id = a.connection_id and status = 'scheduling';
  if not found then raise exception 'Campaign claim lost'; end if;
  update public.webpushr_campaign_schedule_attempts
    set status = p_outcome, provider_campaign_id = p_provider_id, finished_at = now(),
        image_was_published = p_published, error_code = p_code, error_message = left(p_message, 240)
    where id = a.id;
  return true;
end;
$$;
revoke all on function public.finish_webpushr_instant_v1(uuid,text,text,text,text,boolean) from public, anon, authenticated;
grant execute on function public.finish_webpushr_instant_v1(uuid,text,text,text,text,boolean) to service_role;
