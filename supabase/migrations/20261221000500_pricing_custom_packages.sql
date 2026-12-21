-- Phase 10.7.4: Reusable Custom Packages for Website Pricing Calculator.
-- Forward-only migration after 20261221000400_master_pricing.sql.
-- NOTE: Do NOT modify or re-run earlier migrations. Verify remote migration
-- timestamp history before applying to production. Do NOT apply to production in this phase.

create table if not exists public.pricing_custom_packages (
  id uuid primary key default gen_random_uuid(),
  workspace_id text not null default 'default' check (workspace_id = 'default'),
  owner_user_id uuid not null references public.user_profiles (id) on delete cascade,
  name text not null check (char_length(btrim(name)) between 1 and 120),
  description text check (description is null or char_length(description) <= 500),
  created_by uuid references public.user_profiles (id) on delete set null,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now())
);

create index if not exists idx_pricing_custom_packages_owner_updated
  on public.pricing_custom_packages (workspace_id, owner_user_id, updated_at desc);

create trigger trg_pricing_custom_packages_updated_at
before update on public.pricing_custom_packages
for each row execute function public.set_updated_at();

alter table public.pricing_custom_packages enable row level security;
revoke all on public.pricing_custom_packages from public, anon, authenticated;
grant select on public.pricing_custom_packages to authenticated;
grant select, insert, update, delete on public.pricing_custom_packages to service_role;

create policy pricing_custom_packages_owner_select
on public.pricing_custom_packages
for select
to authenticated
using (
  workspace_id = 'default'
  and app_security.is_active_user()
  and owner_user_id = (select auth.uid())
);

create table if not exists public.pricing_custom_package_items (
  id uuid primary key default gen_random_uuid(),
  package_id uuid not null references public.pricing_custom_packages (id) on delete cascade,
  workspace_id text not null default 'default' check (workspace_id = 'default'),
  position integer not null check (position >= 0),
  item_key text,
  is_custom boolean not null default false,
  section text not null,
  category text not null,
  name text not null,
  description text,
  billing_model text not null,
  billing_bucket text not null check (billing_bucket in ('one_time', 'monthly', 'yearly')),
  frequency_kind text not null check (frequency_kind in ('one_time', 'monthly', 'yearly')),
  frequency_months integer check (frequency_months is null or frequency_months between 1 and 120),
  snapshot_unit_price numeric(18, 2) not null check (snapshot_unit_price >= 0),
  override_unit_price numeric(18, 2) check (override_unit_price is null or override_unit_price >= 0),
  quantity integer not null default 1 check (quantity >= 1),
  markup_pct numeric(7, 2) not null default 0 check (markup_pct >= 0 and markup_pct <= 1000),
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now())
);

create index if not exists idx_pricing_custom_package_items_pkg_pos
  on public.pricing_custom_package_items (package_id, position asc);

create trigger trg_pricing_custom_package_items_updated_at
before update on public.pricing_custom_package_items
for each row execute function public.set_updated_at();

alter table public.pricing_custom_package_items enable row level security;
revoke all on public.pricing_custom_package_items from public, anon, authenticated;
grant select on public.pricing_custom_package_items to authenticated;
grant select, insert, update, delete on public.pricing_custom_package_items to service_role;

create policy pricing_custom_package_items_owner_select
on public.pricing_custom_package_items
for select
to authenticated
using (
  workspace_id = 'default'
  and app_security.is_active_user()
  and exists (
    select 1
    from public.pricing_custom_packages p
    where p.id = package_id
      and p.owner_user_id = (select auth.uid())
  )
);

-- Atomic create/update RPC to prevent partial custom package saves.
create or replace function public.save_pricing_custom_package(
  p_workspace_id text,
  p_owner_user_id uuid,
  p_package_id uuid,
  p_name text,
  p_description text,
  p_items jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_package_id uuid;
  v_now timestamptz := timezone('utc', now());
begin
  if p_workspace_id is distinct from 'default' then
    raise exception 'Unsupported workspace_id';
  end if;
  if p_owner_user_id is null then
    raise exception 'owner_user_id is required';
  end if;
  if char_length(btrim(coalesce(p_name, ''))) < 1 then
    raise exception 'Package name is required';
  end if;
  if jsonb_typeof(p_items) is distinct from 'array' or jsonb_array_length(p_items) = 0 then
    raise exception 'Custom package must contain at least one item';
  end if;

  if p_package_id is null then
    insert into public.pricing_custom_packages (
      workspace_id, owner_user_id, name, description, created_by, created_at, updated_at
    )
    values (
      p_workspace_id, p_owner_user_id, btrim(p_name), nullif(btrim(coalesce(p_description, '')), ''),
      p_owner_user_id, v_now, v_now
    )
    returning id into v_package_id;
  else
    update public.pricing_custom_packages
    set name = btrim(p_name),
        description = nullif(btrim(coalesce(p_description, '')), ''),
        updated_at = v_now
    where id = p_package_id
      and workspace_id = p_workspace_id
      and owner_user_id = p_owner_user_id
    returning id into v_package_id;

    if v_package_id is null then
      raise exception 'Package not found or access denied';
    end if;

    delete from public.pricing_custom_package_items
    where package_id = v_package_id
      and workspace_id = p_workspace_id;
  end if;

  insert into public.pricing_custom_package_items (
    package_id, workspace_id, position, item_key, is_custom,
    section, category, name, description, billing_model, billing_bucket,
    frequency_kind, frequency_months, snapshot_unit_price, override_unit_price,
    quantity, markup_pct, created_at, updated_at
  )
  select
    v_package_id,
    p_workspace_id,
    (elem_with_ord.ord - 1)::integer,
    nullif(elem_with_ord.elem->>'itemKey', ''),
    coalesce((elem_with_ord.elem->>'isCustom')::boolean, false),
    elem_with_ord.elem->>'section',
    elem_with_ord.elem->>'category',
    elem_with_ord.elem->>'name',
    nullif(elem_with_ord.elem->>'description', ''),
    elem_with_ord.elem->>'billingModel',
    elem_with_ord.elem->>'billingBucket',
    elem_with_ord.elem->'frequency'->>'kind',
    case
      when elem_with_ord.elem->'frequency'->>'kind' = 'monthly'
        then greatest(1, least(120, coalesce((elem_with_ord.elem->'frequency'->>'months')::integer, 1)))
      else null
    end,
    (elem_with_ord.elem->>'snapshotUnitPrice')::numeric(18, 2),
    nullif(elem_with_ord.elem->>'overrideUnitPrice', '')::numeric(18, 2),
    greatest(1, coalesce((elem_with_ord.elem->>'quantity')::integer, 1)),
    greatest(0, least(1000, coalesce((elem_with_ord.elem->>'markupPct')::numeric(7, 2), 0))),
    v_now,
    v_now
  from jsonb_array_elements(p_items) with ordinality as elem_with_ord(elem, ord);

  return jsonb_build_object(
    'packageId', v_package_id,
    'updatedAt', v_now,
    'itemCount', jsonb_array_length(p_items)
  );
end;
$$;

revoke all on function public.save_pricing_custom_package(
  text, uuid, uuid, text, text, jsonb
) from public, anon, authenticated;
grant execute on function public.save_pricing_custom_package(
  text, uuid, uuid, text, text, jsonb
) to service_role;
