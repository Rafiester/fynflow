-- Phase 12.2: Persistent Quotation Management & Draft Recovery.
-- Forward-only migration independent of pending Webpushr migrations.
-- NOTE: Do NOT modify or re-run earlier migrations. Verify remote migration
-- timestamp history before applying to production. Do NOT apply to production in this phase.

create table if not exists public.quotations (
  id uuid primary key default gen_random_uuid(),
  workspace_id text not null default 'default' check (workspace_id = 'default'),
  owner_user_id uuid not null references public.user_profiles (id) on delete cascade,
  created_by uuid references public.user_profiles (id) on delete set null,
  updated_by uuid references public.user_profiles (id) on delete set null,
  -- Reserved columns for future revision management (not exposed yet).
  parent_quotation_id uuid references public.quotations (id) on delete set null,
  revision_number integer not null default 1 check (revision_number >= 1),
  -- Optimistic concurrency counter incremented on every content/status mutation.
  revision integer not null default 1 check (revision >= 1),
  status text not null default 'draft'
    check (status in ('draft', 'finalized', 'sent', 'approved', 'rejected', 'archived')),
  previous_status text
    check (previous_status is null or previous_status in ('draft', 'finalized', 'sent', 'approved', 'rejected')),
  template_version text not null default 'floothink-v1'
    check (char_length(btrim(template_version)) between 1 and 64),
  -- Denormalized metadata & server-calculated totals for fast search/filter/sort.
  quote_number text not null default '' check (char_length(quote_number) <= 120),
  client_name text not null default '' check (char_length(client_name) <= 200),
  attention text not null default '' check (char_length(attention) <= 160),
  project_name text not null default '' check (char_length(project_name) <= 200),
  quotation_date text not null default '' check (char_length(quotation_date) <= 20),
  subtotal numeric(18, 2) not null default 0 check (subtotal >= 0),
  asf_amount numeric(18, 2) not null default 0 check (asf_amount >= 0),
  total_after_asf numeric(18, 2) not null default 0 check (total_after_asf >= 0),
  vat_amount numeric(18, 2) not null default 0 check (vat_amount >= 0),
  grand_total numeric(18, 2) not null default 0 check (grand_total >= 0),
  -- Independent client-facing snapshot (no internal costs or markup percentages).
  snapshot jsonb not null,
  finalized_at timestamptz,
  sent_at timestamptz,
  approved_at timestamptz,
  rejected_at timestamptz,
  archived_at timestamptz,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now())
);

create index if not exists idx_quotations_ws_owner_updated
  on public.quotations (workspace_id, owner_user_id, updated_at desc);

create index if not exists idx_quotations_ws_status_updated
  on public.quotations (workspace_id, status, updated_at desc);

create index if not exists idx_quotations_ws_date
  on public.quotations (workspace_id, quotation_date desc);

create index if not exists idx_quotations_ws_quote_number
  on public.quotations (workspace_id, quote_number);

drop trigger if exists trg_quotations_updated_at on public.quotations;
create trigger trg_quotations_updated_at
before update on public.quotations
for each row execute function public.set_updated_at();

alter table public.quotations enable row level security;
revoke all on public.quotations from public, anon, authenticated;
grant select on public.quotations to authenticated;
grant select, insert, update, delete on public.quotations to service_role;

create policy quotations_owner_or_admin_select
on public.quotations
for select
to authenticated
using (
  workspace_id = 'default'
  and app_security.is_active_user()
  and (
    owner_user_id = (select auth.uid())
    or app_security.is_admin()
  )
);

-- Atomic create/update RPC with optimistic concurrency and draft-only protection.
create or replace function public.save_quotation(
  p_workspace_id text,
  p_actor_user_id uuid,
  p_actor_is_admin boolean,
  p_quotation_id uuid,
  p_expected_revision integer,
  p_template_version text,
  p_quote_number text,
  p_client_name text,
  p_attention text,
  p_project_name text,
  p_quotation_date text,
  p_subtotal numeric,
  p_asf_amount numeric,
  p_total_after_asf numeric,
  p_vat_amount numeric,
  p_grand_total numeric,
  p_snapshot jsonb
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
begin
  if p_workspace_id is distinct from 'default' then
    raise exception 'Unsupported workspace_id';
  end if;
  if p_actor_user_id is null then
    raise exception 'actor_user_id is required';
  end if;
  if jsonb_typeof(p_snapshot) is distinct from 'object' then
    raise exception 'snapshot must be a JSON object';
  end if;

  if p_quotation_id is null then
    insert into public.quotations (
      workspace_id, owner_user_id, created_by, updated_by,
      revision, status, template_version,
      quote_number, client_name, attention, project_name, quotation_date,
      subtotal, asf_amount, total_after_asf, vat_amount, grand_total,
      snapshot, created_at, updated_at
    )
    values (
      p_workspace_id, p_actor_user_id, p_actor_user_id, p_actor_user_id,
      1, 'draft', coalesce(nullif(btrim(p_template_version), ''), 'floothink-v1'),
      coalesce(p_quote_number, ''), coalesce(p_client_name, ''),
      coalesce(p_attention, ''), coalesce(p_project_name, ''), coalesce(p_quotation_date, ''),
      greatest(0, coalesce(p_subtotal, 0)),
      greatest(0, coalesce(p_asf_amount, 0)),
      greatest(0, coalesce(p_total_after_asf, 0)),
      greatest(0, coalesce(p_vat_amount, 0)),
      greatest(0, coalesce(p_grand_total, 0)),
      p_snapshot, v_now, v_now
    )
    returning * into v_saved;

    return jsonb_build_object('status', 'ok', 'id', v_saved.id, 'revision', v_saved.revision, 'updatedAt', v_saved.updated_at);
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

  if p_expected_revision is null or v_existing.revision is distinct from p_expected_revision then
    return jsonb_build_object('status', 'conflict', 'currentRevision', v_existing.revision);
  end if;

  update public.quotations
  set updated_by = p_actor_user_id,
      revision = v_existing.revision + 1,
      quote_number = coalesce(p_quote_number, ''),
      client_name = coalesce(p_client_name, ''),
      attention = coalesce(p_attention, ''),
      project_name = coalesce(p_project_name, ''),
      quotation_date = coalesce(p_quotation_date, ''),
      subtotal = greatest(0, coalesce(p_subtotal, 0)),
      asf_amount = greatest(0, coalesce(p_asf_amount, 0)),
      total_after_asf = greatest(0, coalesce(p_total_after_asf, 0)),
      vat_amount = greatest(0, coalesce(p_vat_amount, 0)),
      grand_total = greatest(0, coalesce(p_grand_total, 0)),
      snapshot = p_snapshot,
      updated_at = v_now
  where id = p_quotation_id
    and workspace_id = p_workspace_id
  returning * into v_saved;

  return jsonb_build_object('status', 'ok', 'id', v_saved.id, 'revision', v_saved.revision, 'updatedAt', v_saved.updated_at);
end;
$$;

revoke all on function public.save_quotation(
  text, uuid, boolean, uuid, integer, text, text, text, text, text, text,
  numeric, numeric, numeric, numeric, numeric, jsonb
) from public, anon, authenticated;
grant execute on function public.save_quotation(
  text, uuid, boolean, uuid, integer, text, text, text, text, text, text,
  numeric, numeric, numeric, numeric, numeric, jsonb
) to service_role;
