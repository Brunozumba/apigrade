-- Additive migration for the ApiGrade Integrations Module.
-- Strictly non-destructive: uses CREATE TABLE IF NOT EXISTS / CREATE INDEX IF NOT EXISTS only.

CREATE TABLE IF NOT EXISTS "integration_categories" (
  "id" text PRIMARY KEY NOT NULL,
  "owner_id" text REFERENCES "apigrade_users"("id") ON DELETE CASCADE,
  "slug" text NOT NULL,
  "name" text NOT NULL,
  "color" text NOT NULL DEFAULT '#1D4ED8',
  "description" text NOT NULL DEFAULT '',
  "is_system" boolean NOT NULL DEFAULT false,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS "integration_categories_owner_idx" ON "integration_categories" ("owner_id");
CREATE INDEX IF NOT EXISTS "integration_categories_slug_idx" ON "integration_categories" ("slug");

CREATE TABLE IF NOT EXISTS "integrations" (
  "id" text PRIMARY KEY NOT NULL,
  "owner_id" text NOT NULL REFERENCES "apigrade_users"("id") ON DELETE CASCADE,
  "slug" text NOT NULL,
  "name" text NOT NULL,
  "color" text NOT NULL DEFAULT '#1D4ED8',
  "logo_url" text,
  "description" text NOT NULL DEFAULT '',
  "category" text NOT NULL DEFAULT 'other',
  "environment" text NOT NULL DEFAULT 'production',
  "environment_id" text NOT NULL DEFAULT 'env_prod',
  "main_url" text NOT NULL DEFAULT '',
  "domain" text NOT NULL DEFAULT '',
  "status" text NOT NULL DEFAULT 'active',
  "tags" jsonb NOT NULL DEFAULT '[]'::jsonb,
  "api_key_hash" text NOT NULL DEFAULT '',
  "api_key_prefix" text NOT NULL DEFAULT '',
  "inbound_webhook_token" text NOT NULL DEFAULT '',
  "security_config" jsonb NOT NULL DEFAULT '{}'::jsonb,
  "last_activity_at" timestamp with time zone,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS "integrations_owner_idx" ON "integrations" ("owner_id");
CREATE INDEX IF NOT EXISTS "integrations_slug_idx" ON "integrations" ("slug");
CREATE INDEX IF NOT EXISTS "integrations_inbound_token_idx" ON "integrations" ("inbound_webhook_token");
CREATE INDEX IF NOT EXISTS "integrations_status_idx" ON "integrations" ("status");

CREATE TABLE IF NOT EXISTS "integration_environments" (
  "id" text PRIMARY KEY NOT NULL,
  "integration_id" text NOT NULL REFERENCES "integrations"("id") ON DELETE CASCADE,
  "owner_id" text NOT NULL REFERENCES "apigrade_users"("id") ON DELETE CASCADE,
  "code" text NOT NULL DEFAULT 'production',
  "label" text NOT NULL DEFAULT 'Produção',
  "base_url_override" text NOT NULL DEFAULT '',
  "is_default" boolean NOT NULL DEFAULT false,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS "integration_envs_int_idx" ON "integration_environments" ("integration_id");
CREATE INDEX IF NOT EXISTS "integration_envs_owner_idx" ON "integration_environments" ("owner_id");

CREATE TABLE IF NOT EXISTS "integration_credentials" (
  "id" text PRIMARY KEY NOT NULL,
  "integration_id" text NOT NULL REFERENCES "integrations"("id") ON DELETE CASCADE,
  "owner_id" text NOT NULL REFERENCES "apigrade_users"("id") ON DELETE CASCADE,
  "name" text NOT NULL,
  "type" text NOT NULL,
  "origin" text NOT NULL DEFAULT 'apigrade',
  "direction" text NOT NULL DEFAULT 'both',
  "environment" text NOT NULL DEFAULT 'production',
  "value_encrypted" text NOT NULL DEFAULT '',
  "value_hash" text NOT NULL DEFAULT '',
  "value_hint" text NOT NULL DEFAULT '',
  "previous_value_encrypted" text,
  "previous_value_hash" text,
  "grace_until" timestamp with time zone,
  "header_name" text NOT NULL DEFAULT '',
  "scopes" jsonb NOT NULL DEFAULT '[]'::jsonb,
  "status" text NOT NULL DEFAULT 'active',
  "expires_at" timestamp with time zone,
  "last_used_at" timestamp with time zone,
  "history" jsonb NOT NULL DEFAULT '[]'::jsonb,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS "integration_creds_int_idx" ON "integration_credentials" ("integration_id");
CREATE INDEX IF NOT EXISTS "integration_creds_owner_idx" ON "integration_credentials" ("owner_id");
CREATE INDEX IF NOT EXISTS "integration_creds_hash_idx" ON "integration_credentials" ("value_hash");
CREATE INDEX IF NOT EXISTS "integration_creds_status_idx" ON "integration_credentials" ("status");

CREATE TABLE IF NOT EXISTS "integration_apis" (
  "id" text PRIMARY KEY NOT NULL,
  "integration_id" text NOT NULL REFERENCES "integrations"("id") ON DELETE CASCADE,
  "owner_id" text NOT NULL REFERENCES "apigrade_users"("id") ON DELETE CASCADE,
  "name" text NOT NULL,
  "kind" text NOT NULL DEFAULT 'external',
  "base_url" text NOT NULL DEFAULT '',
  "version" text NOT NULL DEFAULT 'v1',
  "environment" text NOT NULL DEFAULT 'production',
  "default_method" text NOT NULL DEFAULT 'GET',
  "default_headers" jsonb NOT NULL DEFAULT '{}'::jsonb,
  "default_query_params" jsonb NOT NULL DEFAULT '{}'::jsonb,
  "auth_credential_id" text REFERENCES "integration_credentials"("id") ON DELETE SET NULL,
  "timeout_ms" integer NOT NULL DEFAULT 8000,
  "rate_limit_per_min" integer NOT NULL DEFAULT 60,
  "retries" integer NOT NULL DEFAULT 2,
  "status" text NOT NULL DEFAULT 'active',
  "description" text NOT NULL DEFAULT '',
  "last_test_status" integer,
  "last_test_latency_ms" integer,
  "last_tested_at" timestamp with time zone,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS "integration_apis_int_idx" ON "integration_apis" ("integration_id");
CREATE INDEX IF NOT EXISTS "integration_apis_owner_idx" ON "integration_apis" ("owner_id");

CREATE TABLE IF NOT EXISTS "integration_endpoints" (
  "id" text PRIMARY KEY NOT NULL,
  "integration_id" text NOT NULL REFERENCES "integrations"("id") ON DELETE CASCADE,
  "api_id" text REFERENCES "integration_apis"("id") ON DELETE SET NULL,
  "owner_id" text NOT NULL REFERENCES "apigrade_users"("id") ON DELETE CASCADE,
  "name" text NOT NULL,
  "path" text NOT NULL DEFAULT '/',
  "method" text NOT NULL DEFAULT 'GET',
  "environment" text NOT NULL DEFAULT 'production',
  "headers" jsonb NOT NULL DEFAULT '{}'::jsonb,
  "query_params" jsonb NOT NULL DEFAULT '{}'::jsonb,
  "auth_credential_id" text REFERENCES "integration_credentials"("id") ON DELETE SET NULL,
  "timeout_ms" integer NOT NULL DEFAULT 8000,
  "rate_limit_per_min" integer NOT NULL DEFAULT 60,
  "description" text NOT NULL DEFAULT '',
  "sample_body" jsonb,
  "status" text NOT NULL DEFAULT 'active',
  "last_test_status" integer,
  "last_test_latency_ms" integer,
  "last_tested_at" timestamp with time zone,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS "integration_endpoints_int_idx" ON "integration_endpoints" ("integration_id");
CREATE INDEX IF NOT EXISTS "integration_endpoints_api_idx" ON "integration_endpoints" ("api_id");

CREATE TABLE IF NOT EXISTS "integration_webhooks" (
  "id" text PRIMARY KEY NOT NULL,
  "integration_id" text NOT NULL REFERENCES "integrations"("id") ON DELETE CASCADE,
  "owner_id" text NOT NULL REFERENCES "apigrade_users"("id") ON DELETE CASCADE,
  "name" text NOT NULL,
  "direction" text NOT NULL DEFAULT 'outbound',
  "environment" text NOT NULL DEFAULT 'production',
  "url" text NOT NULL DEFAULT '',
  "ingest_token" text NOT NULL DEFAULT '',
  "method" text NOT NULL DEFAULT 'POST',
  "events" jsonb NOT NULL DEFAULT '["*"]'::jsonb,
  "headers" jsonb NOT NULL DEFAULT '{}'::jsonb,
  "auth_credential_id" text REFERENCES "integration_credentials"("id") ON DELETE SET NULL,
  "signing_credential_id" text REFERENCES "integration_credentials"("id") ON DELETE SET NULL,
  "require_hmac" boolean NOT NULL DEFAULT true,
  "verify_timestamp" boolean NOT NULL DEFAULT true,
  "timestamp_tolerance_sec" integer NOT NULL DEFAULT 300,
  "timeout_ms" integer NOT NULL DEFAULT 8000,
  "max_retries" integer NOT NULL DEFAULT 3,
  "retry_backoff_ms" integer NOT NULL DEFAULT 1500,
  "rate_limit_per_min" integer NOT NULL DEFAULT 120,
  "status" text NOT NULL DEFAULT 'active',
  "delivered_count" integer NOT NULL DEFAULT 0,
  "failed_count" integer NOT NULL DEFAULT 0,
  "last_triggered_at" timestamp with time zone,
  "last_test_status" integer,
  "last_test_latency_ms" integer,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS "integration_webhooks_int_idx" ON "integration_webhooks" ("integration_id");
CREATE INDEX IF NOT EXISTS "integration_webhooks_token_idx" ON "integration_webhooks" ("ingest_token");
CREATE INDEX IF NOT EXISTS "integration_webhooks_owner_idx" ON "integration_webhooks" ("owner_id");

CREATE TABLE IF NOT EXISTS "integration_events" (
  "id" text PRIMARY KEY NOT NULL,
  "integration_id" text NOT NULL REFERENCES "integrations"("id") ON DELETE CASCADE,
  "owner_id" text NOT NULL REFERENCES "apigrade_users"("id") ON DELETE CASCADE,
  "event_name" text NOT NULL,
  "category" text NOT NULL DEFAULT 'Geral',
  "description" text NOT NULL DEFAULT '',
  "source" text NOT NULL DEFAULT 'custom',
  "environment" text NOT NULL DEFAULT 'production',
  "sample_payload" jsonb NOT NULL DEFAULT '{}'::jsonb,
  "is_catalog_entry" boolean NOT NULL DEFAULT false,
  "idempotency_key" text,
  "trace_id" text,
  "trace_integration_ids" jsonb NOT NULL DEFAULT '[]'::jsonb,
  "hop_count" integer NOT NULL DEFAULT 0,
  "payload" jsonb,
  "received_status" text,
  "received_at" timestamp with time zone,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS "integration_events_int_idx" ON "integration_events" ("integration_id");
CREATE INDEX IF NOT EXISTS "integration_events_owner_idx" ON "integration_events" ("owner_id");
CREATE INDEX IF NOT EXISTS "integration_events_name_idx" ON "integration_events" ("event_name");
CREATE INDEX IF NOT EXISTS "integration_events_trace_idx" ON "integration_events" ("trace_id");
CREATE INDEX IF NOT EXISTS "integration_events_idem_idx" ON "integration_events" ("idempotency_key");

CREATE TABLE IF NOT EXISTS "integration_connections" (
  "id" text PRIMARY KEY NOT NULL,
  "owner_id" text NOT NULL REFERENCES "apigrade_users"("id") ON DELETE CASCADE,
  "name" text NOT NULL,
  "description" text NOT NULL DEFAULT '',
  "source_integration_id" text NOT NULL REFERENCES "integrations"("id") ON DELETE CASCADE,
  "environment" text NOT NULL DEFAULT 'production',
  "trigger_events" jsonb NOT NULL DEFAULT '["*"]'::jsonb,
  "filters" jsonb NOT NULL DEFAULT '[]'::jsonb,
  "transform" jsonb NOT NULL DEFAULT '{"mode":"passthrough"}'::jsonb,
  "headers" jsonb NOT NULL DEFAULT '{}'::jsonb,
  "timeout_ms" integer NOT NULL DEFAULT 8000,
  "max_retries" integer NOT NULL DEFAULT 3,
  "retry_backoff_ms" integer NOT NULL DEFAULT 1500,
  "status" text NOT NULL DEFAULT 'active',
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS "integration_conns_owner_idx" ON "integration_connections" ("owner_id");
CREATE INDEX IF NOT EXISTS "integration_conns_source_idx" ON "integration_connections" ("source_integration_id");

CREATE TABLE IF NOT EXISTS "integration_routes" (
  "id" text PRIMARY KEY NOT NULL,
  "connection_id" text NOT NULL REFERENCES "integration_connections"("id") ON DELETE CASCADE,
  "owner_id" text NOT NULL REFERENCES "apigrade_users"("id") ON DELETE CASCADE,
  "target_integration_id" text REFERENCES "integrations"("id") ON DELETE SET NULL,
  "target_webhook_id" text REFERENCES "integration_webhooks"("id") ON DELETE SET NULL,
  "target_url" text NOT NULL DEFAULT '',
  "method" text NOT NULL DEFAULT 'POST',
  "headers" jsonb NOT NULL DEFAULT '{}'::jsonb,
  "auth_credential_id" text REFERENCES "integration_credentials"("id") ON DELETE SET NULL,
  "signing_credential_id" text REFERENCES "integration_credentials"("id") ON DELETE SET NULL,
  "filters" jsonb NOT NULL DEFAULT '[]'::jsonb,
  "transform" jsonb NOT NULL DEFAULT '{"mode":"passthrough"}'::jsonb,
  "timeout_ms" integer NOT NULL DEFAULT 8000,
  "max_retries" integer NOT NULL DEFAULT 3,
  "retry_backoff_ms" integer NOT NULL DEFAULT 1500,
  "status" text NOT NULL DEFAULT 'active',
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS "integration_routes_conn_idx" ON "integration_routes" ("connection_id");
CREATE INDEX IF NOT EXISTS "integration_routes_target_idx" ON "integration_routes" ("target_integration_id");

CREATE TABLE IF NOT EXISTS "integration_deliveries" (
  "id" text PRIMARY KEY NOT NULL,
  "owner_id" text NOT NULL REFERENCES "apigrade_users"("id") ON DELETE CASCADE,
  "event_record_id" text NOT NULL,
  "event_name" text NOT NULL,
  "connection_id" text NOT NULL,
  "route_id" text NOT NULL,
  "source_integration_id" text NOT NULL,
  "target_integration_id" text,
  "target_url" text NOT NULL DEFAULT '',
  "environment" text NOT NULL DEFAULT 'production',
  "idempotency_key" text NOT NULL,
  "trace_id" text NOT NULL,
  "trace_integration_ids" jsonb NOT NULL DEFAULT '[]'::jsonb,
  "hop_count" integer NOT NULL DEFAULT 0,
  "status" text NOT NULL DEFAULT 'pending',
  "attempt_count" integer NOT NULL DEFAULT 0,
  "max_retries" integer NOT NULL DEFAULT 3,
  "next_retry_at" timestamp with time zone,
  "http_status" integer,
  "latency_ms" integer,
  "request_headers_masked" jsonb NOT NULL DEFAULT '{}'::jsonb,
  "original_payload" jsonb NOT NULL DEFAULT '{}'::jsonb,
  "transformed_payload" jsonb NOT NULL DEFAULT '{}'::jsonb,
  "response_preview" text NOT NULL DEFAULT '',
  "error_message" text,
  "attempts" jsonb NOT NULL DEFAULT '[]'::jsonb,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS "integration_deliv_owner_idx" ON "integration_deliveries" ("owner_id");
CREATE INDEX IF NOT EXISTS "integration_deliv_status_idx" ON "integration_deliveries" ("status");
CREATE INDEX IF NOT EXISTS "integration_deliv_trace_idx" ON "integration_deliveries" ("trace_id");
CREATE INDEX IF NOT EXISTS "integration_deliv_retry_idx" ON "integration_deliveries" ("next_retry_at");
CREATE INDEX IF NOT EXISTS "integration_deliv_source_idx" ON "integration_deliveries" ("source_integration_id");

CREATE TABLE IF NOT EXISTS "integration_logs" (
  "id" text PRIMARY KEY NOT NULL,
  "owner_id" text NOT NULL REFERENCES "apigrade_users"("id") ON DELETE CASCADE,
  "integration_id" text NOT NULL,
  "level" text NOT NULL DEFAULT 'info',
  "category" text NOT NULL DEFAULT 'system',
  "message" text NOT NULL,
  "http_status" integer,
  "latency_ms" integer,
  "trace_id" text,
  "metadata" jsonb NOT NULL DEFAULT '{}'::jsonb,
  "created_at" timestamp with time zone NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS "integration_logs_int_idx" ON "integration_logs" ("integration_id");
CREATE INDEX IF NOT EXISTS "integration_logs_owner_idx" ON "integration_logs" ("owner_id");
CREATE INDEX IF NOT EXISTS "integration_logs_created_idx" ON "integration_logs" ("created_at");

CREATE TABLE IF NOT EXISTS "integration_audit_logs" (
  "id" text PRIMARY KEY NOT NULL,
  "owner_id" text NOT NULL,
  "integration_id" text,
  "actor_id" text,
  "actor_email" text NOT NULL,
  "action" text NOT NULL,
  "target_type" text NOT NULL,
  "target_id" text NOT NULL,
  "metadata" jsonb NOT NULL DEFAULT '{}'::jsonb,
  "ip_address" text NOT NULL DEFAULT '',
  "created_at" timestamp with time zone NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS "integration_audit_int_idx" ON "integration_audit_logs" ("integration_id");
CREATE INDEX IF NOT EXISTS "integration_audit_owner_idx" ON "integration_audit_logs" ("owner_id");
CREATE INDEX IF NOT EXISTS "integration_audit_created_idx" ON "integration_audit_logs" ("created_at");
