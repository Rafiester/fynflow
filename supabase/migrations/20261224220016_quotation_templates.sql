-- Phase 12.4: Configurable Quotation Templates & Immutable Template Snapshots.
-- Forward-only migration following 20261225000200_quotation_numbering_and_revisions.sql.
-- NOTE: Do NOT modify earlier migrations. Do NOT apply to production in this phase.

create table if not exists public.quotation_templates (
  id uuid primary key default gen_random_uuid(),
  workspace_id text not null default 'default' check (workspace_id = 'default'),
  name text not null check (char_length(btrim(name)) between 1 and 120),
  description text not null default '' check (char_length(description) <= 400),
  is_built_in boolean not null default false,
  is_default boolean not null default false,
  status text not null default 'active' check (status in ('active', 'archived')),
  version integer not null default 1 check (version >= 1),
  config jsonb not null,
  created_by uuid references public.user_profiles (id) on delete set null,
  updated_by uuid references public.user_profiles (id) on delete set null,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now())
);

-- At most one active default template per workspace.
create unique index if not exists uq_quotation_templates_ws_default
  on public.quotation_templates (workspace_id)
  where is_default = true and status = 'active';

create index if not exists idx_quotation_templates_ws_status_updated
  on public.quotation_templates (workspace_id, status, updated_at desc);

drop trigger if exists trg_quotation_templates_updated_at on public.quotation_templates;
create trigger trg_quotation_templates_updated_at
before update on public.quotation_templates
for each row execute function public.set_updated_at();

alter table public.quotation_templates enable row level security;
revoke all on public.quotation_templates from public, anon, authenticated;
grant select on public.quotation_templates to authenticated;
grant select, insert, update, delete on public.quotation_templates to service_role;

create policy quotation_templates_active_select
on public.quotation_templates
for select
to authenticated
using (
  workspace_id = 'default'
  and app_security.is_active_user()
);

-- Extend quotations with immutable template reference & full snapshot.
alter table public.quotations
  add column if not exists template_id uuid references public.quotation_templates (id) on delete set null,
  add column if not exists template_snapshot jsonb;

-- Seed the built-in sanitized Floothink template idempotently.
insert into public.quotation_templates (
  id, workspace_id, name, description, is_built_in, is_default, status, version, config
)
values (
  '00000000-0000-4000-8000-000000000001',
  'default',
  'Floothink Default',
  'Built-in sanitized quotation layout preserving original Floothink branding, A4 proportions, and 9 payment terms.',
  true,
  true,
  'active',
  1,
  jsonb_build_object(
    'agency', jsonb_build_object(
      'displayName', 'Floothink 360 Agency',
      'legalName', 'PT Flo Digital Indonesia',
      'logoDataUrl', null,
      'website', 'www.floothink.com',
      'email', 'admin@floothink.com',
      'address', '',
      'footerText', 'www.floothink.com // admin@floothink.com'
    ),
    'document', jsonb_build_object(
      'title', 'Quotation Project',
      'autoYear', true,
      'introText', 'Along with this, We {agency} please to send offers for jobs as directed :',
      'closingText', 'Should the above quotation meet your approval, please kindly sign below as an acknowledgment to proceed with the project initiation.',
      'tableHeaders', jsonb_build_object(
        'no', 'No',
        'item', 'Item',
        'description', 'Description',
        'qty', 'Qty',
        'freq', 'Freq',
        'priceUnit', 'Price/Unit',
        'total', 'Total',
        'remarks', 'Remarks'
      ),
      'primaryColor', '#2D2066',
      'secondaryColor', '#4A4A6A',
      'headerBgColor', '#2D2066',
      'totalRowColor', '#D1C4E9',
      'tintRowColor', '#EDE7F6',
      'currencyPrefix', 'Rp',
      'currencySpace', true,
      'showApproval', true,
      'showFooter', true
    ),
    'financialDefaults', jsonb_build_object(
      'asfEnabled', true,
      'asfPct', 5,
      'asfLabel', 'ASF (Agency Services Fee)',
      'vatEnabled', true,
      'vatPct', 11,
      'vatLabel', 'VAT',
      'defaultQtyUnit', 'Pckg',
      'defaultFreqUnit', 'Pckg'
    ),
    'paymentTerms', jsonb_build_array(
      jsonb_build_object('id', 'ft-term-1', 'text', 'This offer only applies to related jobs', 'enabled', true),
      jsonb_build_object('id', 'ft-term-2', 'text', 'Payment to be made on a monthly basis.', 'enabled', true),
      jsonb_build_object('id', 'ft-term-3', 'text', 'Full payment by due 14 days after invoicing complete receive', 'enabled', true),
      jsonb_build_object('id', 'ft-term-4', 'text', 'All payment include Tax based on regulation', 'enabled', true),
      jsonb_build_object('id', 'ft-term-5', 'text', 'All payment are free from bank adm', 'enabled', true),
      jsonb_build_object('id', 'ft-term-6', 'text', 'Project cancelation only valid before sign project', 'enabled', true),
      jsonb_build_object('id', 'ft-term-7', 'text', 'Cancelation fee are 50%', 'enabled', true),
      jsonb_build_object('id', 'ft-term-8', 'text', 'Subject not mentions above, will be charged as additional cost', 'enabled', true),
      jsonb_build_object('id', 'ft-term-9', 'text', 'Please email this quotations after being signed and stamped', 'enabled', true)
    ),
    'signatories', jsonb_build_object(
      'agency', jsonb_build_object('visible', true, 'companyName', 'PT Flo Digital Indonesia', 'representativeName', '', 'jobTitle', '', 'label', ''),
      'client', jsonb_build_object('visible', true, 'companyName', '', 'representativeName', '', 'jobTitle', '', 'label', 'Approved By'),
      'procurement', jsonb_build_object('visible', true, 'label', 'Procurement')
    )
  )
)
on conflict (id) do nothing;

-- Ensure hosted business revisions preserve immutable template_id & template_snapshot.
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
    status, previous_status, template_version, template_id, template_snapshot,
    quote_number, base_quote_number, numbering_mode, project_code, revision_reason,
    client_name, attention, project_name, quotation_date,
    subtotal, asf_amount, total_after_asf, vat_amount, grand_total,
    snapshot, created_at, updated_at
  )
  values (
    p_workspace_id, v_src.owner_user_id, p_actor_user_id, p_actor_user_id,
    v_src.id, v_root_id, v_next_rev, 1,
    'draft', null, v_src.template_version, v_src.template_id, v_src.template_snapshot,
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
