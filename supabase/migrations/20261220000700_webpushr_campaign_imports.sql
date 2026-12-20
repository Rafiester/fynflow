-- Webpushr Phase 5.1: Campaign spreadsheet import metadata & batch idempotency.
-- Phase 1–4 migrations remain untouched. Stores metadata only (zero workbook binaries).

alter table public.webpushr_campaigns
  add column if not exists import_batch_id uuid,
  add column if not exists import_row_key text,
  add column if not exists source_worksheet text,
  add column if not exists source_row_number integer,
  add column if not exists source_approval_status text
    check (
      source_approval_status is null
      or source_approval_status in ('approved', 'pending', 'rejected', 'unknown', 'missing')
    ),
  add column if not exists source_approval_raw text,
  add column if not exists remarks text,
  add column if not exists image_reference_raw text,
  add column if not exists image_reference_type text
    check (
      image_reference_type is null
      or image_reference_type in (
        'google_drive_folder',
        'google_drive_file',
        'direct_image_url',
        'article_url',
        'filename',
        'plain_text',
        'missing',
        'unknown'
      )
    ),
  add column if not exists image_reference_url text,
  add column if not exists image_reference_label text,
  add column if not exists image_reference_filename text,
  add column if not exists imported_at timestamptz,
  add column if not exists imported_by uuid references public.user_profiles (id) on delete set null;

create unique index if not exists idx_webpushr_campaigns_import_idempotency
  on public.webpushr_campaigns (import_batch_id, import_row_key)
  where import_batch_id is not null and import_row_key is not null;

create index if not exists idx_webpushr_campaigns_import_batch
  on public.webpushr_campaigns (workspace_id, import_batch_id)
  where import_batch_id is not null;

create table if not exists public.webpushr_campaign_import_batches (
  id uuid primary key,
  workspace_id text not null default 'default' check (workspace_id = 'default'),
  source_type text not null check (source_type in ('excel', 'paste')),
  source_filename text,
  source_worksheet text,
  total_rows integer not null default 0 check (total_rows >= 0),
  imported_count integer not null default 0 check (imported_count >= 0),
  skipped_duplicates integer not null default 0 check (skipped_duplicates >= 0),
  failed_count integer not null default 0 check (failed_count >= 0),
  imported_by uuid references public.user_profiles (id) on delete set null,
  created_at timestamptz not null default timezone('utc', now())
);

alter table public.webpushr_campaign_import_batches enable row level security;
revoke all on public.webpushr_campaign_import_batches from public, anon, authenticated;
grant select, insert, update on public.webpushr_campaign_import_batches to service_role;
