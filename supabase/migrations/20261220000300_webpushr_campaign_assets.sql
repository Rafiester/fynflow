-- Webpushr Phase 3.2: Campaign image asset metadata (filesystem binary storage).
-- Owner decision: Zero Supabase Storage for Webpushr campaign images.
-- Binary .webp files live on a dedicated persistent filesystem volume (WEBPUSHR_ASSET_DIR);
-- PostgreSQL stores metadata, SHA-256 checksums, public delivery tokens, and references only.
-- Existing workspace-snapshots bucket and Phase 1/2 migrations remain untouched.

create table public.webpushr_campaign_assets (
  id uuid primary key default gen_random_uuid(),
  workspace_id text not null default 'default' check (workspace_id = 'default'),
  storage_key text not null unique check (
    storage_key ~ '^v1/default/[0-9]{4}/(0[1-9]|1[0-2])/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.webp$'
  ),
  public_token text not null unique check (
    char_length(public_token) between 32 and 128
    and public_token ~ '^[A-Za-z0-9_-]+$'
  ),
  original_filename text not null check (char_length(btrim(original_filename)) between 1 and 160),
  mime_type text not null default 'image/webp' check (mime_type = 'image/webp'),
  width integer not null check (width between 1 and 500),
  height integer not null check (height > 0 and width::bigint * height::bigint <= 25000000),
  size_bytes integer not null check (size_bytes between 1 and 2097152),
  checksum text not null check (checksum ~ '^[0-9a-f]{64}$'),
  visibility text not null default 'private' check (visibility in ('private', 'published')),
  created_by uuid references public.user_profiles (id) on delete set null,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now()),
  published_at timestamptz,
  expires_at timestamptz,
  deleted_at timestamptz
);

create index idx_webpushr_campaign_assets_workspace_visibility
  on public.webpushr_campaign_assets (workspace_id, visibility, deleted_at);

create index idx_webpushr_campaign_assets_workspace_expires
  on public.webpushr_campaign_assets (workspace_id, expires_at)
  where deleted_at is null;

create trigger trg_webpushr_campaign_assets_updated_at
before update on public.webpushr_campaign_assets
for each row execute function public.set_updated_at();

alter table public.webpushr_campaigns
  add column image_asset_id uuid references public.webpushr_campaign_assets (id) on delete set null;

create index idx_webpushr_campaigns_workspace_image_asset
  on public.webpushr_campaigns (workspace_id, image_asset_id)
  where image_asset_id is not null;

alter table public.webpushr_campaign_assets enable row level security;

-- All asset writes, publication transitions, and deletions are server-only via service_role.
revoke all on public.webpushr_campaign_assets from public, anon, authenticated;
grant select on public.webpushr_campaign_assets to authenticated;
grant select, insert, update, delete on public.webpushr_campaign_assets to service_role;

create policy webpushr_campaign_assets_active_select
  on public.webpushr_campaign_assets
  for select
  to authenticated
  using (
    workspace_id = 'default'
    and deleted_at is null
    and (select app_security.current_app_role()) is not null
  );
