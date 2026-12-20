-- Webpushr Phase 2: Campaign management foundation (drafts & future delivery records).
-- Separate from 20261220000100_webpushr_connection.sql (Phase 1 connection config).
-- Stores no image binaries or base64 payloads; delivery status changes are server-only.

create table public.webpushr_campaigns (
  id uuid primary key default gen_random_uuid(),
  workspace_id text not null default 'default' check (workspace_id = 'default'),
  campaign_name text not null check (char_length(btrim(campaign_name)) between 1 and 120),
  notification_title text check (notification_title is null or char_length(notification_title) <= 100),
  notification_message text check (notification_message is null or char_length(notification_message) <= 255),
  target_url text check (
    target_url is null or (
      char_length(target_url) <= 255 and target_url ~ '^https?://[^[:space:]]+$'
    )
  ),
  planned_at timestamptz not null,
  timezone text not null default 'Asia/Jakarta' check (char_length(btrim(timezone)) between 1 and 100),
  audience text not null default 'all_subscribers' check (audience = 'all_subscribers'),
  status text not null default 'draft' check (
    status in ('draft', 'scheduled', 'sent', 'failed', 'cancelled')
  ),
  provider_campaign_id text,
  created_by uuid references public.user_profiles (id) on delete set null,
  updated_by uuid references public.user_profiles (id) on delete set null,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now()),
  revision uuid not null default gen_random_uuid()
);

create index idx_webpushr_campaigns_workspace_planned
  on public.webpushr_campaigns (workspace_id, planned_at asc, id asc);

create index idx_webpushr_campaigns_workspace_status
  on public.webpushr_campaigns (workspace_id, status, planned_at desc);

create trigger trg_webpushr_campaigns_updated_at
before update on public.webpushr_campaigns
for each row execute function public.set_updated_at();

alter table public.webpushr_campaigns enable row level security;

-- Direct client writes and deletes are revoked so delivery status cannot be manipulated
-- by clients; all mutations run through the authenticated server API using service_role.
revoke all on public.webpushr_campaigns from public, anon, authenticated;
grant select on public.webpushr_campaigns to authenticated;
grant select, insert, update, delete on public.webpushr_campaigns to service_role;

create policy webpushr_campaigns_active_select
  on public.webpushr_campaigns
  for select
  to authenticated
  using (
    workspace_id = 'default'
    and (select app_security.current_app_role()) is not null
  );
