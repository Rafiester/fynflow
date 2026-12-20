-- Webpushr Phase 6.2: Database-backed persistent bulk scheduling queue,
-- batch counters, safe worker lease recovery, and atomic item claiming.
-- Phase 1–6.1 migrations remain untouched.
-- Stores no API keys, auth tokens, raw headers, or raw provider responses.

create table public.webpushr_schedule_batches (
  id uuid primary key default gen_random_uuid(),
  workspace_id text not null default 'default' check (workspace_id = 'default'),
  operation_id uuid not null unique,
  created_by uuid references public.user_profiles (id) on delete set null,
  confirmed_by uuid references public.user_profiles (id) on delete set null,
  connection_fingerprint text,
  status text not null default 'pending_confirmation' check (
    status in (
      'pending_confirmation',
      'queued',
      'running',
      'paused',
      'completed',
      'partial',
      'failed',
      'cancelled'
    )
  ),
  pause_reason text,
  total_count integer not null default 0 check (total_count >= 0),
  eligible_count integer not null default 0 check (eligible_count >= 0),
  scheduled_count integer not null default 0 check (scheduled_count >= 0),
  failed_count integer not null default 0 check (failed_count >= 0),
  blocked_count integer not null default 0 check (blocked_count >= 0),
  unknown_count integer not null default 0 check (unknown_count >= 0),
  cancelled_count integer not null default 0 check (cancelled_count >= 0),
  created_at timestamptz not null default timezone('utc', now()),
  confirmed_at timestamptz,
  started_at timestamptz,
  finished_at timestamptz,
  updated_at timestamptz not null default timezone('utc', now()),
  revision uuid not null default gen_random_uuid()
);

create index idx_webpushr_schedule_batches_workspace_created
  on public.webpushr_schedule_batches (workspace_id, created_at desc);

create index idx_webpushr_schedule_batches_workspace_status
  on public.webpushr_schedule_batches (workspace_id, status);

create trigger trg_webpushr_schedule_batches_updated_at
before update on public.webpushr_schedule_batches
for each row execute function public.set_updated_at();

alter table public.webpushr_schedule_batches enable row level security;
revoke all on public.webpushr_schedule_batches from public, anon, authenticated;
grant select, insert, update on public.webpushr_schedule_batches to service_role;

create table public.webpushr_schedule_batch_items (
  id uuid primary key default gen_random_uuid(),
  batch_id uuid not null references public.webpushr_schedule_batches (id) on delete cascade,
  workspace_id text not null default 'default' check (workspace_id = 'default'),
  campaign_id uuid not null references public.webpushr_campaigns (id) on delete cascade,
  campaign_revision uuid not null,
  operation_id uuid not null unique,
  position integer not null check (position >= 0),
  planned_at timestamptz not null,
  status text not null check (
    status in (
      'pending',
      'processing',
      'scheduled',
      'blocked',
      'failed',
      'unknown',
      'cancelled'
    )
  ),
  -- Critical lease recovery guard: only items with submission_started = false
  -- may automatically return to pending after an expired worker lease.
  submission_started boolean not null default false,
  attempt_id uuid references public.webpushr_campaign_schedule_attempts (id) on delete set null,
  provider_campaign_id text,
  error_code text,
  error_message text,
  attempt_count integer not null default 0 check (attempt_count >= 0),
  claimed_at timestamptz,
  claimed_by text,
  lease_expires_at timestamptz,
  started_at timestamptz,
  finished_at timestamptz,
  updated_at timestamptz not null default timezone('utc', now()),
  unique (batch_id, campaign_id)
);

-- Prevent conflicting in-flight or ambiguous reservations for the same campaign across batches.
create unique index idx_webpushr_batch_items_one_active_campaign
  on public.webpushr_schedule_batch_items (campaign_id)
  where status in ('processing', 'unknown');

create index idx_webpushr_batch_items_batch_pos
  on public.webpushr_schedule_batch_items (batch_id, position asc);

create index idx_webpushr_batch_items_batch_status
  on public.webpushr_schedule_batch_items (batch_id, status);

create index idx_webpushr_batch_items_campaign_status
  on public.webpushr_schedule_batch_items (campaign_id, status);

create trigger trg_webpushr_schedule_batch_items_updated_at
before update on public.webpushr_schedule_batch_items
for each row execute function public.set_updated_at();

alter table public.webpushr_schedule_batch_items enable row level security;
revoke all on public.webpushr_schedule_batch_items from public, anon, authenticated;
grant select, insert, update on public.webpushr_schedule_batch_items to service_role;

-- Recomputes authoritative batch counters and terminal status from persisted items.
create or replace function public.recompute_webpushr_batch_counters(
  p_batch_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_batch public.webpushr_schedule_batches%rowtype;
  v_total integer;
  v_pending integer;
  v_processing integer;
  v_scheduled integer;
  v_failed integer;
  v_blocked integer;
  v_unknown integer;
  v_cancelled integer;
  v_next_status text;
  v_finished_at timestamptz;
begin
  select * into v_batch
  from public.webpushr_schedule_batches
  where id = p_batch_id and workspace_id = 'default'
  for update;

  if not found then
    return jsonb_build_object('updated', false, 'reason', 'not_found');
  end if;

  select
    count(*)::integer,
    count(*) filter (where status = 'pending')::integer,
    count(*) filter (where status = 'processing')::integer,
    count(*) filter (where status = 'scheduled')::integer,
    count(*) filter (where status = 'failed')::integer,
    count(*) filter (where status = 'blocked')::integer,
    count(*) filter (where status = 'unknown')::integer,
    count(*) filter (where status = 'cancelled')::integer
  into
    v_total,
    v_pending,
    v_processing,
    v_scheduled,
    v_failed,
    v_blocked,
    v_unknown,
    v_cancelled
  from public.webpushr_schedule_batch_items
  where batch_id = p_batch_id and workspace_id = 'default';

  v_next_status := v_batch.status;
  v_finished_at := v_batch.finished_at;

  if v_batch.status in ('queued', 'running', 'paused')
     and v_pending = 0
     and v_processing = 0
  then
    v_finished_at := coalesce(v_finished_at, timezone('utc', now()));
    if v_scheduled > 0 and v_failed = 0 and v_blocked = 0 and v_unknown = 0 and v_cancelled = 0 then
      v_next_status := 'completed';
    elsif v_scheduled > 0 or v_unknown > 0 then
      v_next_status := 'partial';
    elsif v_cancelled > 0 and v_failed = 0 and v_blocked = 0 then
      v_next_status := 'cancelled';
    else
      v_next_status := 'failed';
    end if;
  end if;

  update public.webpushr_schedule_batches
  set total_count = v_total,
      scheduled_count = v_scheduled,
      failed_count = v_failed,
      blocked_count = v_blocked,
      unknown_count = v_unknown,
      cancelled_count = v_cancelled,
      status = v_next_status,
      finished_at = v_finished_at,
      revision = gen_random_uuid()
  where id = p_batch_id;

  return jsonb_build_object(
    'updated', true,
    'status', v_next_status,
    'total_count', v_total,
    'scheduled_count', v_scheduled,
    'failed_count', v_failed,
    'blocked_count', v_blocked,
    'unknown_count', v_unknown,
    'cancelled_count', v_cancelled
  );
end;
$$;

revoke all on function public.recompute_webpushr_batch_counters(uuid) from public, anon, authenticated;
grant execute on function public.recompute_webpushr_batch_counters(uuid) to service_role;

-- Atomically recovers expired leases safely and claims the next pending item.
create or replace function public.claim_next_webpushr_batch_item(
  p_batch_id uuid,
  p_worker_id text,
  p_lease_seconds integer default 60
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_batch public.webpushr_schedule_batches%rowtype;
  v_expired record;
  v_item public.webpushr_schedule_batch_items%rowtype;
  v_now timestamptz := timezone('utc', now());
  v_lease_end timestamptz := v_now + make_interval(secs => greatest(p_lease_seconds, 15));
begin
  select * into v_batch
  from public.webpushr_schedule_batches
  where id = p_batch_id and workspace_id = 'default'
  for update;

  if not found then
    return jsonb_build_object('claimed', false, 'reason', 'not_found');
  end if;

  if v_batch.status not in ('queued', 'running') then
    return jsonb_build_object(
      'claimed', false,
      'reason', 'batch_not_active',
      'batch_status', v_batch.status
    );
  end if;

  -- Recover expired processing leases WITHOUT auto-resubmitting ambiguous requests.
  for v_expired in
    select id, campaign_id, submission_started
    from public.webpushr_schedule_batch_items
    where batch_id = p_batch_id
      and workspace_id = 'default'
      and status = 'processing'
      and lease_expires_at is not null
      and lease_expires_at < v_now
    for update
  loop
    if v_expired.submission_started then
      update public.webpushr_schedule_batch_items
      set status = 'unknown',
          error_code = 'worker_lease_expired_after_submit',
          error_message = 'Worker stopped after submission started. Verify status in Webpushr before retrying.',
          claimed_at = null,
          claimed_by = null,
          lease_expires_at = null,
          finished_at = v_now
      where id = v_expired.id;

      update public.webpushr_campaigns
      set status = 'schedule_unknown',
          last_schedule_error_code = 'worker_lease_expired_after_submit',
          last_schedule_error = 'Scheduling status is uncertain. Check Webpushr before submitting again.'
      where id = v_expired.campaign_id
        and workspace_id = 'default'
        and status in ('draft', 'scheduling');
    else
      update public.webpushr_schedule_batch_items
      set status = 'pending',
          claimed_at = null,
          claimed_by = null,
          lease_expires_at = null
      where id = v_expired.id;
    end if;
  end loop;

  -- Claim lowest-position pending item that is not actively reserved by another batch.
  select i.* into v_item
  from public.webpushr_schedule_batch_items i
  where i.batch_id = p_batch_id
    and i.workspace_id = 'default'
    and i.status = 'pending'
    and not exists (
      select 1
      from public.webpushr_schedule_batch_items other
      where other.campaign_id = i.campaign_id
        and other.id <> i.id
        and other.status in ('processing', 'unknown')
    )
  order by i.position asc, i.id asc
  for update skip locked
  limit 1;

  if not found then
    perform public.recompute_webpushr_batch_counters(p_batch_id);
    return jsonb_build_object('claimed', false, 'reason', 'no_pending_items');
  end if;

  update public.webpushr_schedule_batches
  set status = 'running',
      started_at = coalesce(started_at, v_now),
      pause_reason = null,
      revision = gen_random_uuid()
  where id = p_batch_id;

  update public.webpushr_schedule_batch_items
  set status = 'processing',
      submission_started = false,
      attempt_count = attempt_count + 1,
      claimed_at = v_now,
      claimed_by = p_worker_id,
      lease_expires_at = v_lease_end,
      started_at = coalesce(started_at, v_now)
  where id = v_item.id
  returning * into v_item;

  return jsonb_build_object(
    'claimed', true,
    'item', to_jsonb(v_item)
  );
end;
$$;

revoke all on function public.claim_next_webpushr_batch_item(uuid, text, integer) from public, anon, authenticated;
grant execute on function public.claim_next_webpushr_batch_item(uuid, text, integer) to service_role;
