-- Phase 12.3: Quotation Numbering, Atomic Sequence Allocation & Revision Management.
-- Forward-only migration extending 20261225000100_quotations.sql.
-- NOTE: Do NOT modify earlier migrations. Do NOT apply to production in this phase.

-- 1. Extend public.quotations with numbering & family revision metadata.
-- Note: `revision` remains the optimistic concurrency lock counter (1, 2, 3...).
-- `revision_number` is the business document revision (0 = Original, 1 = R1, 2 = R2...).
alter table public.quotations
  alter column revision_number set default 0;

alter table public.quotations
  drop constraint if exists quotations_revision_number_check;

alter table public.quotations
  add constraint quotations_revision_number_check check (revision_number >= 0);

alter table public.quotations
  add column if not exists root_quotation_id uuid references public.quotations (id) on delete set null,
  add column if not exists base_quote_number text not null default '' check (char_length(base_quote_number) <= 120),
  add column if not exists numbering_mode text not null default 'manual' check (numbering_mode in ('manual', 'automatic')),
  add column if not exists project_code text not null default '' check (char_length(project_code) <= 48),
  add column if not exists revision_reason text not null default '' check (char_length(revision_reason) <= 500),
  add column if not exists sequence_year integer check (sequence_year is null or sequence_year between 2000 and 2200),
  add column if not exists sequence_number integer check (sequence_number is null or sequence_number >= 1);

-- Backfill existing rows cleanly so each standalone quotation anchors its own family.
update public.quotations
set root_quotation_id = id,
    revision_number = 0,
    base_quote_number = case when base_quote_number = '' then quote_number else base_quote_number end
where root_quotation_id is null;

create index if not exists idx_quotations_ws_root_rev
  on public.quotations (workspace_id, root_quotation_id, revision_number desc);

-- Prevent duplicate official quotation numbers across finalized/sent/approved/rejected records.
create unique index if not exists uq_quotations_ws_official_number
  on public.quotations (workspace_id, lower(btrim(quote_number)))
  where quote_number <> '' and status in ('finalized', 'sent', 'approved', 'rejected');

-- Prevent duplicate business revision numbers inside the same quotation family.
create unique index if not exists uq_quotations_family_revision_number
  on public.quotations (root_quotation_id, revision_number)
  where root_quotation_id is not null;

-- 2. Workspace-level quotation numbering preferences.
create table if not exists public.quotation_numbering_settings (
  workspace_id text primary key default 'default' check (workspace_id = 'default'),
  default_mode text not null default 'manual' check (default_mode in ('manual', 'automatic')),
  prefix text not null default 'Quo.Proj' check (char_length(btrim(prefix)) between 1 and 32),
  starting_sequence integer not null default 1 check (starting_sequence between 1 and 999999),
  revision_suffix text not null default 'R' check (char_length(btrim(revision_suffix)) between 1 and 12),
  updated_by uuid references public.user_profiles (id) on delete set null,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now())
);

drop trigger if exists trg_quotation_numbering_settings_updated_at on public.quotation_numbering_settings;
create trigger trg_quotation_numbering_settings_updated_at
before update on public.quotation_numbering_settings
for each row execute function public.set_updated_at();

alter table public.quotation_numbering_settings enable row level security;
revoke all on public.quotation_numbering_settings from public, anon, authenticated;
grant select on public.quotation_numbering_settings to authenticated;
grant select, insert, update on public.quotation_numbering_settings to service_role;

create policy quotation_numbering_settings_active_select
on public.quotation_numbering_settings
for select
to authenticated
using (
  workspace_id = 'default'
  and app_security.is_active_user()
);

-- 3. Server-only annual sequence counter table (no direct anon/authenticated access).
create table if not exists public.quotation_number_sequences (
  workspace_id text not null default 'default' check (workspace_id = 'default'),
  sequence_year integer not null check (sequence_year between 2000 and 2200),
  last_sequence integer not null default 0 check (last_sequence >= 0),
  updated_at timestamptz not null default timezone('utc', now()),
  primary key (workspace_id, sequence_year)
);

alter table public.quotation_number_sequences enable row level security;
revoke all on public.quotation_number_sequences from public, anon, authenticated;
grant select, insert, update on public.quotation_number_sequences to service_role;

-- 4. Atomic finalization RPC (allocates official number only on finalize, never during draft autosave).
create or replace function public.finalize_quotation(
  p_workspace_id text,
  p_actor_user_id uuid,
  p_actor_is_admin boolean,
  p_quotation_id uuid,
  p_expected_revision integer,
  p_mode text,
  p_prefix text,
  p_project_code text,
  p_manual_quote_number text,
  p_sequence_year integer,
  p_roman_month text,
  p_starting_sequence integer
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_existing public.quotations%rowtype;
  v_saved public.quotations%rowtype;
  v_now timestamptz := timezone('utc', now());
  v_seq integer := null;
  v_quote_number text;
  v_base_number text;
  v_head text;
  v_snapshot jsonb;
  v_curr_last integer;
  v_min_seq integer := greatest(1, coalesce(p_starting_sequence, 1));
begin
  if p_workspace_id is distinct from 'default' then
    raise exception 'Unsupported workspace_id';
  end if;

  select * into v_existing
  from public.quotations
  where id = p_quotation_id
    and workspace_id = p_workspace_id
  for update;

  if not found then
    return jsonb_build_object('status', 'not_found');
  end if;

  if v_existing.owner_user_id is distinct from p_actor_user_id and not coalesce(p_actor_is_admin, false) then
    return jsonb_build_object('status', 'forbidden');
  end if;

  if v_existing.status is distinct from 'draft' then
    return jsonb_build_object('status', 'locked', 'currentStatus', v_existing.status);
  end if;

  if v_existing.revision is distinct from p_expected_revision then
    return jsonb_build_object('status', 'conflict', 'currentRevision', v_existing.revision);
  end if;

  -- Revision drafts preserve their pre-assigned revision number (/R1, /R2...).
  if v_existing.revision_number > 0 and btrim(v_existing.quote_number) <> '' then
    v_quote_number := btrim(v_existing.quote_number);
    v_base_number := case when btrim(v_existing.base_quote_number) <> '' then btrim(v_existing.base_quote_number) else v_quote_number end;
    v_seq := v_existing.sequence_number;
  elsif p_mode = 'automatic' and btrim(coalesce(p_manual_quote_number, '')) = '' then
    insert into public.quotation_number_sequences (workspace_id, sequence_year, last_sequence, updated_at)
    values (p_workspace_id, p_sequence_year, 0, v_now)
    on conflict (workspace_id, sequence_year) do nothing;

    select last_sequence into v_curr_last
    from public.quotation_number_sequences
    where workspace_id = p_workspace_id and sequence_year = p_sequence_year
    for update;

    v_seq := greatest(coalesce(v_curr_last, 0) + 1, v_min_seq);

    update public.quotation_number_sequences
    set last_sequence = v_seq, updated_at = v_now
    where workspace_id = p_workspace_id and sequence_year = p_sequence_year;

    v_head := case
      when btrim(coalesce(p_project_code, '')) <> ''
        then btrim(coalesce(p_prefix, 'Quo.Proj')) || '-' || btrim(p_project_code)
      else btrim(coalesce(p_prefix, 'Quo.Proj'))
    end;
    v_quote_number := v_seq::text || '/' || v_head || '/' || p_roman_month || '-' || p_sequence_year::text;
    v_base_number := v_quote_number;
  else
    v_quote_number := btrim(coalesce(nullif(p_manual_quote_number, ''), v_existing.quote_number));
    v_base_number := case when btrim(v_existing.base_quote_number) <> '' then btrim(v_existing.base_quote_number) else v_quote_number end;
  end if;

  if v_quote_number <> '' then
    if exists (
      select 1 from public.quotations
      where workspace_id = p_workspace_id
        and id <> p_quotation_id
        and lower(btrim(quote_number)) = lower(v_quote_number)
        and status in ('finalized', 'sent', 'approved', 'rejected')
    ) then
      return jsonb_build_object('status', 'duplicate_number', 'quoteNumber', v_quote_number);
    end if;
  end if;

  v_snapshot := jsonb_set(v_existing.snapshot, '{header,quoteNumber}', to_jsonb(v_quote_number), true);

  update public.quotations
  set status = 'finalized',
      previous_status = null,
      revision = v_existing.revision + 1,
      root_quotation_id = coalesce(v_existing.root_quotation_id, v_existing.id),
      quote_number = v_quote_number,
      base_quote_number = v_base_number,
      numbering_mode = coalesce(p_mode, v_existing.numbering_mode),
      project_code = coalesce(p_project_code, v_existing.project_code),
      sequence_year = case when v_seq is not null then p_sequence_year else v_existing.sequence_year end,
      sequence_number = coalesce(v_seq, v_existing.sequence_number),
      snapshot = v_snapshot,
      finalized_at = v_now,
      updated_by = p_actor_user_id,
      updated_at = v_now
  where id = p_quotation_id
    and workspace_id = p_workspace_id
  returning * into v_saved;

  return jsonb_build_object('status', 'ok', 'id', v_saved.id, 'revision', v_saved.revision, 'quoteNumber', v_saved.quote_number);
end;
$$;

revoke all on function public.finalize_quotation(
  text, uuid, boolean, uuid, integer, text, text, text, text, integer, text, integer
) from public, anon, authenticated;
grant execute on function public.finalize_quotation(
  text, uuid, boolean, uuid, integer, text, text, text, text, integer, text, integer
) to service_role;

-- 5. Atomic business revision creation RPC.
create or replace function public.create_quotation_revision(
  p_workspace_id text,
  p_actor_user_id uuid,
  p_actor_is_admin boolean,
  p_source_quotation_id uuid,
  p_reason text,
  p_revision_suffix text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_src public.quotations%rowtype;
  v_root_id uuid;
  v_next_rev integer;
  v_base_num text;
  v_suffix text := coalesce(nullif(btrim(p_revision_suffix), ''), 'R');
  v_rev_quote_num text;
  v_new_snapshot jsonb;
  v_created public.quotations%rowtype;
  v_now timestamptz := timezone('utc', now());
begin
  if p_workspace_id is distinct from 'default' then
    raise exception 'Unsupported workspace_id';
  end if;

  select * into v_src
  from public.quotations
  where id = p_source_quotation_id
    and workspace_id = p_workspace_id
  for update;

  if not found then
    return jsonb_build_object('status', 'not_found');
  end if;

  if v_src.owner_user_id is distinct from p_actor_user_id and not coalesce(p_actor_is_admin, false) then
    return jsonb_build_object('status', 'forbidden');
  end if;

  if v_src.status not in ('finalized', 'sent', 'approved', 'rejected') then
    return jsonb_build_object('status', 'ineligible_status', 'currentStatus', v_src.status);
  end if;

  v_root_id := coalesce(v_src.root_quotation_id, v_src.id);

  -- Lock family rows to prevent concurrent duplicate revision numbers.
  perform 1 from public.quotations
  where workspace_id = p_workspace_id and root_quotation_id = v_root_id
  for update;

  select coalesce(max(revision_number), 0) + 1 into v_next_rev
  from public.quotations
  where workspace_id = p_workspace_id and root_quotation_id = v_root_id;

  v_base_num := case when btrim(v_src.base_quote_number) <> '' then btrim(v_src.base_quote_number) else btrim(v_src.quote_number) end;
  v_rev_quote_num := case when v_base_num <> '' then v_base_num || '/' || v_suffix || v_next_rev::text else '' end;
  v_new_snapshot := jsonb_set(v_src.snapshot, '{header,quoteNumber}', to_jsonb(v_rev_quote_num), true);

  insert into public.quotations (
    workspace_id, owner_user_id, created_by, updated_by,
    parent_quotation_id, root_quotation_id, revision_number, revision,
    status, previous_status, template_version,
    quote_number, base_quote_number, numbering_mode, project_code, revision_reason,
    client_name, attention, project_name, quotation_date,
    subtotal, asf_amount, total_after_asf, vat_amount, grand_total,
    snapshot, created_at, updated_at
  )
  values (
    p_workspace_id, v_src.owner_user_id, p_actor_user_id, p_actor_user_id,
    v_src.id, v_root_id, v_next_rev, 1,
    'draft', null, v_src.template_version,
    v_rev_quote_num, v_base_num, v_src.numbering_mode, v_src.project_code, btrim(coalesce(p_reason, '')),
    v_src.client_name, v_src.attention, v_src.project_name, v_src.quotation_date,
    v_src.subtotal, v_src.asf_amount, v_src.total_after_asf, v_src.vat_amount, v_src.grand_total,
    v_new_snapshot, v_now, v_now
  )
  returning * into v_created;

  return jsonb_build_object('status', 'ok', 'id', v_created.id, 'revisionNumber', v_created.revision_number, 'quoteNumber', v_created.quote_number);
end;
$$;

revoke all on function public.create_quotation_revision(
  text, uuid, boolean, uuid, text, text
) from public, anon, authenticated;
grant execute on function public.create_quotation_revision(
  text, uuid, boolean, uuid, text, text
) to service_role;
