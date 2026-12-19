-- Webpushr Phase 1: Single workspace connection configuration and encrypted REST API credentials.
-- Uses the same singleton workspace ('default') as workspace_settings and mailjet_connection.
-- Server-only access: anon and authenticated roles have zero direct privileges.

create table public.webpushr_connection (
  workspace_id text primary key check (workspace_id = 'default'),
  website_name text check (website_name is null or (char_length(btrim(website_name)) between 1 and 120)),
  website_url text check (website_url is null or website_url ~ '^https://[^/?#@[:space:]]+$'),
  encrypted_credentials text,
  encryption_key_version integer check (encryption_key_version is null or (encryption_key_version between 1 and 999)),
  credential_scope text check (credential_scope is null or credential_scope ~ '^[a-f0-9]{64}$'),
  timezone text not null default 'Asia/Jakarta' check (char_length(btrim(timezone)) between 1 and 100),
  default_delivery_time text not null default '11:00' check (default_delivery_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  default_audience text not null default 'all_subscribers' check (default_audience = 'all_subscribers'),
  verified_at timestamptz,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now()),
  check ((credential_scope is null) = (encrypted_credentials is null)),
  check ((credential_scope is null) = (encryption_key_version is null)),
  check ((credential_scope is null) = (verified_at is null)),
  check ((website_name is null) = (website_url is null)),
  check ((credential_scope is null) or (website_url is not null))
);

insert into public.webpushr_connection (workspace_id) values ('default');

create trigger trg_webpushr_connection_updated_at
before update on public.webpushr_connection
for each row execute function public.set_updated_at();

alter table public.webpushr_connection enable row level security;

revoke all on public.webpushr_connection from public, anon, authenticated;
grant select, update on public.webpushr_connection to service_role;
