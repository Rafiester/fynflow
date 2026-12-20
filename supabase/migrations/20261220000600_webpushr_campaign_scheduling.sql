-- Webpushr Phase 4: Single campaign scheduling, atomic claim, idempotency attempts,
-- distributed rate limiting, and unknown-outcome recovery.
-- Phase 1–3.4 migrations remain untouched.
-- Never stores API keys, auth tokens, raw headers, or raw provider responses.

alter table public.webpushr_campaigns
  drop constraint if exists webpushr_campaigns_status_check;

alter table public.webpushr_campaigns
  add constraint webpushr_campaigns_status_check
    check (
      status in (
        'draft',
        'scheduling',
        'schedule_unknown',
        'scheduled',
        'sent',
        'failed',
        'cancelled'
      )
    );

alter table public.webpushr_campaigns
  add column if not exists scheduled_at timestamptz,
  add column if not exists scheduled_by uuid references public.user_profiles (id) on delete set null,
  add column if not exists last_schedule_error_code text,
  add column if not exists last_schedule_error text,
  add column if not exists connection_fingerprint text;

create table public.webpushr_campaign_schedule_attempts (
  id uuid primary key default gen_random_uuid(),
  workspace_id text not null default 'default' check (workspace_id = 'default'),
  campaign_id uuid not null references public.webpushr_campaigns (id) on delete cascade,
  operation_id uuid not null unique,
  status text not null check (
    status in ('pending', 'submitting', 'accepted', 'rejected', 'unknown')
  ),
  requested_by uuid references public.user_profiles (id) on delete set null,
  campaign_revision uuid not null,
  connection_fingerprint text,
  send_at_formatted text not null,
  planned_at timestamptz not null,
  timezone text not null,
  image_asset_id uuid references public.webpushr_campaign_assets (id) on delete set null,
  image_was_published boolean not null default false,
  provider_campaign_id text,
  error_code text,
  error_message text,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now()),
  finished_at timestamptz
);

-- At most one active or ambiguous scheduling attempt per campaign.
create unique index idx_webpushr_schedule_attempts_one_active
  on public.webpushr_campaign_schedule_attempts (campaign_id)
  where status in ('pending', 'submitting', 'unknown');

create index idx_webpushr_schedule_attempts_campaign_recent
  on public.webpushr_campaign_schedule_attempts (campaign_id, created_at desc);

create trigger trg_webpushr_schedule_attempts_updated_at
before update on public.webpushr_campaign_schedule_attempts
for each row execute function public.set_updated_at();

alter table public.webpushr_campaign_schedule_attempts enable row level security;
revoke all on public.webpushr_campaign_schedule_attempts from public, anon, authenticated;
grant select, insert, update on public.webpushr_campaign_schedule_attempts to service_role;

-- Distributed Webpushr rate-limit slot (1 request per second across Vercel instances).
create table public.webpushr_api_rate_limit (
  workspace_id text primary key default 'default' check (workspace_id = 'default'),
  last_request_at timestamptz not null default to_timestamp(0)
);

insert into public.webpushr_api_rate_limit (workspace_id)
values ('default')
on conflict (workspace_id) do nothing;

alter table public.webpushr_api_rate_limit enable row level security;
revoke all on public.webpushr_api_rate_limit from public, anon, authenticated;
grant select, update on public.webpushr_api_rate_limit to service_role;

create or replace function public.claim_webpushr_rate_slot(
  p_min_interval_ms integer default 1100
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_updated integer;
begin
  update public.webpushr_api_rate_limit
  set last_request_at = timezone('utc', now())
  where workspace_id = 'default'
    and last_request_at <= timezone('utc', now()) - make_interval(secs => greatest(p_min_interval_ms, 1000) / 1000.0);

  get diagnostics v_updated = row_count;
  return v_updated = 1;
end;
$$;

revoke all on function public.claim_webpushr_rate_slot(integer) from public, anon, authenticated;
grant execute on function public.claim_webpushr_rate_slot(integer) to service_role;

-- Atomic campaign-level claim executed BEFORE calling the Webpushr send endpoint.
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
begin
  -- Check idempotent operation_id first.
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

  -- Lock campaign row exclusively for atomic state check and transition.
  select * into v_campaign
  from public.webpushr_campaigns
  where id = p_campaign_id and workspace_id = 'default'
  for update;

  if not found then
    return jsonb_build_object('claimed', false, 'reason', 'not_found');
  end if;

  if v_campaign.status <> 'draft' then
    return jsonb_build_object(
      'claimed', false,
      'reason', 'invalid_status',
      'status', v_campaign.status
    );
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
    workspace_id,
    campaign_id,
    operation_id,
    status,
    requested_by,
    campaign_revision,
    connection_fingerprint,
    send_at_formatted,
    planned_at,
    timezone,
    image_asset_id
  ) values (
    'default',
    p_campaign_id,
    p_operation_id,
    'submitting',
    p_requested_by,
    p_expected_revision,
    p_connection_fingerprint,
    p_send_at_formatted,
    p_planned_at,
    p_timezone,
    p_image_asset_id
  )
  returning id into v_attempt_id;

  return jsonb_build_object(
    'claimed', true,
    'attempt_id', v_attempt_id
  );
end;
$$;

revoke all on function public.claim_webpushr_campaign_schedule(
  uuid, uuid, uuid, uuid, text, text, timestamptz, text, uuid
) from public, anon, authenticated;

grant execute on function public.claim_webpushr_campaign_schedule(
  uuid, uuid, uuid, uuid, text, text, timestamptz, text, uuid
) to service_role;
