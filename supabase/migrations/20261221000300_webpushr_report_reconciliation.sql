-- Webpushr Phase 8.2: Minimal persistence for Combined Performance Report duplicate reconciliation.
-- Stores ONLY explicit link/resolution decisions (never duplicates full campaigns, metrics, images, or secrets).
-- Forward-only migration. Never mutates existing Phase 1–8.1 migrations.

create table if not exists public.webpushr_report_reconciliation_links (
  id uuid primary key default gen_random_uuid(),
  workspace_id text not null default 'default' check (workspace_id = 'default'),
  period text not null check (period ~ '^[1-9][0-9]{3}-(0[1-9]|1[0-2])$'),
  manual_row_id uuid not null,
  campaign_id uuid not null references public.webpushr_campaigns (id) on delete cascade,
  provider_campaign_id text not null,
  resolution text not null check (
    resolution in ('use_webpushr', 'use_manual', 'keep_both', 'link_records')
  ),
  manual_content_hash text,
  campaign_content_hash text,
  revision uuid not null default gen_random_uuid(),
  created_by uuid references public.user_profiles (id) on delete set null,
  updated_by uuid references public.user_profiles (id) on delete set null,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now()),
  unique (workspace_id, period, manual_row_id, campaign_id)
);

create index if not exists idx_webpushr_reconciliation_workspace_period
  on public.webpushr_report_reconciliation_links (workspace_id, period);

create trigger trg_webpushr_report_reconciliation_updated_at
before update on public.webpushr_report_reconciliation_links
for each row execute function public.set_updated_at();

alter table public.webpushr_report_reconciliation_links enable row level security;
revoke all on public.webpushr_report_reconciliation_links from public, anon, authenticated;
grant select, insert, update, delete on public.webpushr_report_reconciliation_links to service_role;
