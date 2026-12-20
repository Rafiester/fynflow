-- Webpushr Phase 3.4: Private Supabase Storage bucket provisioning and
-- multi-provider metadata support (ADR-014, supersedes ADR-013).
-- Existing workspace-snapshots bucket and Phase 1–3.3 migrations remain untouched.
-- No anonymous or direct authenticated client access is granted.

insert into storage.buckets (id, name, public, allowed_mime_types, file_size_limit)
values (
  'webpushr-campaign-images',
  'webpushr-campaign-images',
  false,
  array['image/webp'],
  2097152
)
on conflict (id) do update
  set public = false,
      allowed_mime_types = excluded.allowed_mime_types,
      file_size_limit = excluded.file_size_limit;

-- Restrictive policies exclude this bucket from any broader client storage policy.
-- Server-side access uses the official Storage API via service_role.
create policy webpushr_campaign_images_server_only on storage.objects
  as restrictive for all to anon, authenticated
  using (bucket_id <> 'webpushr-campaign-images')
  with check (bucket_id <> 'webpushr-campaign-images');

create policy webpushr_campaign_images_bucket_server_only on storage.buckets
  as restrictive for all to anon, authenticated
  using (id <> 'webpushr-campaign-images')
  with check (id <> 'webpushr-campaign-images');

-- Identify the origin storage provider for every existing and future asset.
-- Existing records default to 'filesystem' with no automatic file migration.
alter table public.webpushr_campaign_assets
  add column if not exists storage_provider text not null default 'filesystem'
    check (storage_provider in ('filesystem', 'supabase')),
  add column if not exists storage_bucket text;

alter table public.webpushr_campaign_assets
  drop constraint if exists chk_webpushr_campaign_assets_provider_bucket;

alter table public.webpushr_campaign_assets
  add constraint chk_webpushr_campaign_assets_provider_bucket
    check (
      storage_provider = 'filesystem'
      or (storage_bucket is not null and char_length(btrim(storage_bucket)) between 1 and 100)
    );

create index if not exists idx_webpushr_campaign_assets_provider
  on public.webpushr_campaign_assets (workspace_id, storage_provider)
  where deleted_at is null;

-- Persisted administrator provider selection (default 'supabase' for hosted mode).
alter table public.webpushr_asset_settings
  add column if not exists storage_provider text not null default 'supabase'
    check (storage_provider in ('filesystem', 'supabase')),
  add column if not exists last_storage_check_at timestamptz,
  add column if not exists last_storage_check_status text
    check (
      last_storage_check_status is null
      or last_storage_check_status in ('verified', 'read_only', 'failed')
    ),
  add column if not exists last_storage_check_error text;
