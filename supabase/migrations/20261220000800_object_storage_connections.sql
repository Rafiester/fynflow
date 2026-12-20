-- Phase 5.6: Optional Object Storage Integration & S3-Compatible Provider Support
-- Forward-only migration: does NOT modify Phase 1-5.5 migrations.
-- Preserves existing Supabase Storage (default hosted) and Local Filesystem assets.

CREATE TABLE IF NOT EXISTS public.object_storage_connections (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id text NOT NULL DEFAULT 'default',
  name text NOT NULL,
  provider text NOT NULL CHECK (
    provider IN ('altare_u3', 'aws_s3', 'cloudflare_r2', 'minio', 'custom_s3')
  ),
  endpoint text NOT NULL,
  region text NOT NULL,
  bucket text NOT NULL,
  object_prefix text NOT NULL DEFAULT '',
  force_path_style boolean NOT NULL DEFAULT true,
  encrypted_credentials text,
  encryption_key_version text NOT NULL DEFAULT '1',
  credential_scope text,
  access_key_mask text,
  enabled boolean NOT NULL DEFAULT true,
  connection_status text NOT NULL DEFAULT 'not_configured' CHECK (
    connection_status IN ('not_configured', 'connected', 'verification_failed', 'unavailable', 'disabled')
  ),
  last_verified_at timestamptz,
  last_error_code text,
  created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  updated_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  revision uuid NOT NULL DEFAULT gen_random_uuid(),
  UNIQUE (workspace_id, name)
);

-- Server-only table: encrypted credentials must NEVER be exposed directly to anon/authenticated clients.
ALTER TABLE public.object_storage_connections ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.object_storage_connections FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.object_storage_connections TO service_role;

CREATE INDEX IF NOT EXISTS idx_object_storage_connections_workspace
  ON public.object_storage_connections (workspace_id, created_at DESC);

-- Extend Webpushr asset metadata to support object_storage connections without modifying existing records.
ALTER TABLE public.webpushr_campaign_assets
  ADD COLUMN IF NOT EXISTS storage_connection_id uuid
    REFERENCES public.object_storage_connections(id) ON DELETE RESTRICT;

DO $$
DECLARE
  con_name text;
BEGIN
  FOR con_name IN
    SELECT c.conname
    FROM pg_constraint c
    JOIN pg_class t ON c.conrelid = t.oid
    JOIN pg_namespace n ON t.relnamespace = n.oid
    WHERE n.nspname = 'public'
      AND t.relname = 'webpushr_campaign_assets'
      AND c.contype = 'c'
      AND pg_get_constraintdef(c.oid) ILIKE '%storage_provider%'
  LOOP
    EXECUTE format('ALTER TABLE public.webpushr_campaign_assets DROP CONSTRAINT %I', con_name);
  END LOOP;
END $$;

ALTER TABLE public.webpushr_campaign_assets
  ADD CONSTRAINT webpushr_campaign_assets_storage_provider_check
  CHECK (storage_provider IN ('filesystem', 'supabase', 'object_storage'));

CREATE INDEX IF NOT EXISTS idx_webpushr_campaign_assets_connection
  ON public.webpushr_campaign_assets (workspace_id, storage_connection_id)
  WHERE deleted_at IS NULL AND storage_connection_id IS NOT NULL;

-- Extend Webpushr asset settings to store optional active object_storage connection binding.
ALTER TABLE public.webpushr_asset_settings
  ADD COLUMN IF NOT EXISTS storage_connection_id uuid
    REFERENCES public.object_storage_connections(id) ON DELETE RESTRICT;

DO $$
DECLARE
  con_name text;
BEGIN
  FOR con_name IN
    SELECT c.conname
    FROM pg_constraint c
    JOIN pg_class t ON c.conrelid = t.oid
    JOIN pg_namespace n ON t.relnamespace = n.oid
    WHERE n.nspname = 'public'
      AND t.relname = 'webpushr_asset_settings'
      AND c.contype = 'c'
      AND pg_get_constraintdef(c.oid) ILIKE '%storage_provider%'
  LOOP
    EXECUTE format('ALTER TABLE public.webpushr_asset_settings DROP CONSTRAINT %I', con_name);
  END LOOP;
END $$;

ALTER TABLE public.webpushr_asset_settings
  ADD CONSTRAINT webpushr_asset_settings_storage_provider_check
  CHECK (storage_provider IN ('filesystem', 'supabase', 'object_storage'));
