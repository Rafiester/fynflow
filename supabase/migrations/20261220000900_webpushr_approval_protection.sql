-- Webpushr Phase 6.1: Server-side approval protection, immutable provenance,
-- content fingerprints, review audit metadata, and image review status.
-- Phase 1–5.6 migrations remain untouched.
-- Existing legacy drafts are NOT auto-approved (null baseline -> needs_review in evaluator).
-- Non-draft campaigns (scheduled/sent/failed/cancelled/scheduling/schedule_unknown) remain untouched.

alter table public.webpushr_campaigns
  add column if not exists source_provenance text
    check (
      source_provenance is null
      or source_provenance in ('manual', 'import', 'duplicate')
    ),
  add column if not exists source_approved_fingerprint text,
  add column if not exists reviewed_content_fingerprint text,
  add column if not exists original_title text,
  add column if not exists original_message text,
  add column if not exists original_target_url text,
  add column if not exists original_image_asset_id uuid
    references public.webpushr_campaign_assets (id) on delete set null,
  add column if not exists review_status text
    check (
      review_status is null
      or review_status in ('not_required', 'approved', 'needs_review', 'blocked', 'confirmed')
    ),
  add column if not exists reviewed_by uuid
    references public.user_profiles (id) on delete set null,
  add column if not exists reviewed_at timestamptz,
  add column if not exists review_reason text,
  add column if not exists image_review_status text
    check (
      image_review_status is null
      or image_review_status in ('confirmed', 'needs_review', 'ambiguous', 'unmatched', 'no_image')
    );

-- Keep existing imported drafts honest: if source_approval_status is pending/rejected,
-- mark review_status as blocked without altering source_approval_status or non-drafts.
update public.webpushr_campaigns
set review_status = 'blocked'
where status = 'draft'
  and review_status is null
  and source_approval_status in ('pending', 'rejected');

-- Atomically enforce approval and image confirmation guards inside the claim RPC
-- while preserving the existing 9-parameter signature for PostgREST compatibility.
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

  -- Phase 6.1 atomic approval protection: pending/rejected source approvals cannot be bypassed.
  if v_campaign.source_approval_status in ('pending', 'rejected') then
    return jsonb_build_object(
      'claimed', false,
      'reason', 'approval_blocked',
      'source_approval_status', v_campaign.source_approval_status
    );
  end if;

  if v_campaign.review_status in ('blocked', 'needs_review') then
    return jsonb_build_object(
      'claimed', false,
      'reason', 'review_required',
      'review_status', v_campaign.review_status
    );
  end if;

  -- Require a verified baseline fingerprint (either confirmed review or intact approved import).
  if v_campaign.reviewed_content_fingerprint is null
     and not (
       v_campaign.source_provenance = 'import'
       and v_campaign.source_approval_status = 'approved'
       and v_campaign.review_status = 'approved'
       and v_campaign.source_approved_fingerprint is not null
     )
  then
    return jsonb_build_object('claimed', false, 'reason', 'review_required');
  end if;

  -- Atomic image review guard.
  if v_campaign.image_review_status in ('needs_review', 'ambiguous', 'unmatched') then
    return jsonb_build_object(
      'claimed', false,
      'reason', 'image_review_required',
      'image_review_status', v_campaign.image_review_status
    );
  end if;

  if v_campaign.image_asset_id is not null
     and (v_campaign.image_review_status is null or v_campaign.image_review_status <> 'confirmed')
  then
    return jsonb_build_object('claimed', false, 'reason', 'image_review_required');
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
