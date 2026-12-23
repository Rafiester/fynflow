-- Phase 10.1: Master Pricing catalog & Excel import batch audit.
-- Forward-only migration. Do NOT apply to production until approved by owner.

create table if not exists public.pricing_import_batches (
  id uuid primary key default gen_random_uuid(),
  workspace_id text not null default 'default' check (workspace_id = 'default'),
  file_name text not null,
  sheet_name text not null default 'Website Package',
  added_count integer not null default 0 check (added_count >= 0),
  updated_count integer not null default 0 check (updated_count >= 0),
  removed_count integer not null default 0 check (removed_count >= 0),
  invalid_count integer not null default 0 check (invalid_count >= 0),
  total_valid_count integer not null default 0 check (total_valid_count >= 0),
  imported_by uuid references public.user_profiles (id) on delete set null,
  imported_at timestamptz not null default timezone('utc', now())
);

create index if not exists idx_pricing_import_batches_workspace_recent
  on public.pricing_import_batches (workspace_id, imported_at desc);

alter table public.pricing_import_batches enable row level security;
revoke all on public.pricing_import_batches from public, anon, authenticated;
grant select, insert on public.pricing_import_batches to service_role;

create table if not exists public.pricing_catalog_items (
  id uuid primary key default gen_random_uuid(),
  workspace_id text not null default 'default' check (workspace_id = 'default'),
  item_key text not null,
  section text not null check (
    section in (
      'Website Development Package',
      'Website Development Breakdown',
      'Website Server Hosting & 3rd Party',
      'Website Maintenance',
      'Website Maintenance Breakdown',
      'Man Power Pricing'
    )
  ),
  category text not null,
  scope text not null,
  billing_model text not null,
  cost_basis text not null check (cost_basis in ('low', 'modal_idr')),
  currency text not null default 'IDR' check (currency in ('IDR', 'USD')),
  modal_price numeric(18, 2) not null check (modal_price >= 0),
  modal_usd numeric(18, 2) check (modal_usd is null or modal_usd >= 0),
  low_price numeric(18, 2) check (low_price is null or low_price >= 0),
  medium_price numeric(18, 2) check (medium_price is null or medium_price >= 0),
  high_price numeric(18, 2) check (high_price is null or high_price >= 0),
  source_sheet text not null default 'Website Package',
  source_row integer not null check (source_row > 0),
  import_batch_id uuid references public.pricing_import_batches (id) on delete set null,
  updated_by uuid references public.user_profiles (id) on delete set null,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now()),
  unique (workspace_id, item_key)
);

create index if not exists idx_pricing_catalog_workspace_section
  on public.pricing_catalog_items (workspace_id, section, category);

create trigger trg_pricing_catalog_items_updated_at
before update on public.pricing_catalog_items
for each row execute function public.set_updated_at();

alter table public.pricing_catalog_items enable row level security;
revoke all on public.pricing_catalog_items from public, anon, authenticated;
grant select on public.pricing_catalog_items to authenticated;
grant select, insert, update, delete on public.pricing_catalog_items to service_role;

create policy pricing_catalog_items_active_select
on public.pricing_catalog_items
for select
to authenticated
using (app_security.is_active_user());

-- Atomic catalog replacement RPC preventing partial updates on reimport.
create or replace function public.replace_master_pricing_catalog(
  p_workspace_id text,
  p_file_name text,
  p_sheet_name text,
  p_imported_by uuid,
  p_added_count integer,
  p_updated_count integer,
  p_removed_count integer,
  p_invalid_count integer,
  p_items jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_batch_id uuid;
  v_now timestamptz := timezone('utc', now());
  v_count integer := 0;
begin
  if p_workspace_id is distinct from 'default' then
    raise exception 'Unsupported workspace_id';
  end if;
  if jsonb_typeof(p_items) is distinct from 'array' or jsonb_array_length(p_items) = 0 then
    raise exception 'Master pricing import payload must contain at least one valid item.';
  end if;

  insert into public.pricing_import_batches (
    workspace_id, file_name, sheet_name,
    added_count, updated_count, removed_count, invalid_count, total_valid_count,
    imported_by, imported_at
  )
  values (
    p_workspace_id, p_file_name, p_sheet_name,
    greatest(0, p_added_count), greatest(0, p_updated_count),
    greatest(0, p_removed_count), greatest(0, p_invalid_count),
    jsonb_array_length(p_items),
    p_imported_by, v_now
  )
  returning id into v_batch_id;

  delete from public.pricing_catalog_items
  where workspace_id = p_workspace_id
    and item_key not in (
      select elem->>'itemKey' from jsonb_array_elements(p_items) as elem
    );

  insert into public.pricing_catalog_items (
    workspace_id, item_key, section, category, scope, billing_model,
    cost_basis, currency, modal_price, modal_usd,
    low_price, medium_price, high_price,
    source_sheet, source_row, import_batch_id, updated_by, updated_at
  )
  select
    p_workspace_id,
    elem->>'itemKey',
    elem->>'section',
    elem->>'category',
    elem->>'scope',
    elem->>'billingModel',
    elem->>'costBasis',
    coalesce(elem->>'currency', 'IDR'),
    (elem->>'modalPrice')::numeric(18, 2),
    nullif(elem->>'modalUsd', '')::numeric(18, 2),
    nullif(elem->>'lowPrice', '')::numeric(18, 2),
    nullif(elem->>'mediumPrice', '')::numeric(18, 2),
    nullif(elem->>'highPrice', '')::numeric(18, 2),
    coalesce(elem->>'sourceSheet', p_sheet_name),
    (elem->>'sourceRow')::integer,
    v_batch_id,
    p_imported_by,
    v_now
  from jsonb_array_elements(p_items) as elem
  on conflict (workspace_id, item_key) do update set
    section = excluded.section,
    category = excluded.category,
    scope = excluded.scope,
    billing_model = excluded.billing_model,
    cost_basis = excluded.cost_basis,
    currency = excluded.currency,
    modal_price = excluded.modal_price,
    modal_usd = excluded.modal_usd,
    low_price = excluded.low_price,
    medium_price = excluded.medium_price,
    high_price = excluded.high_price,
    source_sheet = excluded.source_sheet,
    source_row = excluded.source_row,
    import_batch_id = excluded.import_batch_id,
    updated_by = excluded.updated_by,
    updated_at = v_now;

  get diagnostics v_count = row_count;

  return jsonb_build_object(
    'batchId', v_batch_id,
    'importedAt', v_now,
    'totalItems', jsonb_array_length(p_items),
    'upsertedRows', v_count
  );
end;
$$;

revoke all on function public.replace_master_pricing_catalog(
  text, text, text, uuid, integer, integer, integer, integer, jsonb
) from public, anon, authenticated;
grant execute on function public.replace_master_pricing_catalog(
  text, text, text, uuid, integer, integer, integer, integer, jsonb
) to service_role;
