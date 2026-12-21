-- Standalone Object Storage Infrastructure Migration
-- Independent of Webpushr migrations (can be applied cleanly to FynFlow-Live while Webpushr is on HOLD).
-- Forward-only, idempotent with 20261220000800_object_storage_connections.sql:
--   - 20261220000800 uses `CREATE TABLE IF NOT EXISTS public.object_storage_connections`
--     and `CREATE INDEX IF NOT EXISTS idx_object_storage_connections_workspace`,
--     so applying this standalone migration first creates zero duplicate table,
--     constraint, policy, trigger, or index conflicts when Webpushr resumes later.
--   - Intentionally does NOT alter public.webpushr_campaign_assets or public.webpushr_asset_settings.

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
-- All reads/writes go through Next.js API routes guarded by requireActiveUser() + canConfigureIntegrations()
-- using the server-side Supabase service role key.
ALTER TABLE public.object_storage_connections ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.object_storage_connections FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.object_storage_connections TO service_role;

CREATE INDEX IF NOT EXISTS idx_object_storage_connections_workspace
  ON public.object_storage_connections (workspace_id, created_at DESC);

COMMENT ON TABLE public.object_storage_connections IS
  'Independent server-only S3-compatible Object Storage connections (AES-256-GCM encrypted credentials). Safe to deploy while Webpushr is on HOLD.';
