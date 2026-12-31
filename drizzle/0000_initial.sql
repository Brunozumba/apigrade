-- ApiGrade — Initial Normalized PostgreSQL Migration (0000_initial.sql)
-- Compatible with Neon PostgreSQL, Google Cloud SQL (Postgres), Supabase, RDS, or self-hosted PostgreSQL 14+.
-- Idempotent: safe to run on existing databases without dropping data.
-- ALWAYS take a backup before running migrations in production.

BEGIN;

-- Better Auth core tables
CREATE TABLE IF NOT EXISTS "user" (
  "id" text PRIMARY KEY NOT NULL,
  "name" text NOT NULL,
  "email" text NOT NULL,
  "email_verified" boolean DEFAULT false NOT NULL,
  "image" text,
  "role" text DEFAULT 'user' NOT NULL,
  "status" text DEFAULT 'active' NOT NULL,
  "created_at" timestamptz DEFAULT now() NOT NULL,
  "updated_at" timestamptz DEFAULT now() NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS "user_email_unique_idx" ON "user" ("email");

CREATE TABLE IF NOT EXISTS "session" (
  "id" text PRIMARY KEY NOT NULL,
  "expires_at" timestamptz NOT NULL,
  "token" text NOT NULL,
  "created_at" timestamptz DEFAULT now() NOT NULL,
  "updated_at" timestamptz DEFAULT now() NOT NULL,
  "ip_address" text,
  "user_agent" text,
  "user_id" text NOT NULL REFERENCES "user"("id") ON DELETE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS "session_token_unique_idx" ON "session" ("token");
CREATE INDEX IF NOT EXISTS "session_user_id_idx" ON "session" ("user_id");
CREATE INDEX IF NOT EXISTS "session_expires_at_idx" ON "session" ("expires_at");

CREATE TABLE IF NOT EXISTS "account" (
  "id" text PRIMARY KEY NOT NULL,
  "account_id" text NOT NULL,
  "provider_id" text NOT NULL,
  "user_id" text NOT NULL REFERENCES "user"("id") ON DELETE CASCADE,
  "access_token" text,
  "refresh_token" text,
  "id_token" text,
  "access_token_expires_at" timestamptz,
  "refresh_token_expires_at" timestamptz,
  "scope" text,
  "password" text,
  "created_at" timestamptz DEFAULT now() NOT NULL,
  "updated_at" timestamptz DEFAULT now() NOT NULL
);
CREATE INDEX IF NOT EXISTS "account_user_id_idx" ON "account" ("user_id");
CREATE UNIQUE INDEX IF NOT EXISTS "account_provider_unique_idx" ON "account" ("provider_id", "account_id");

CREATE TABLE IF NOT EXISTS "verification" (
  "id" text PRIMARY KEY NOT NULL,
  "identifier" text NOT NULL,
  "value" text NOT NULL,
  "expires_at" timestamptz NOT NULL,
  "created_at" timestamptz DEFAULT now() NOT NULL,
  "updated_at" timestamptz DEFAULT now() NOT NULL
);
CREATE INDEX IF NOT EXISTS "verification_identifier_idx" ON "verification" ("identifier");

-- Snapshot coordination table (now with monotonic optimistic-locking version column)
CREATE TABLE IF NOT EXISTS "apigrade_state_snapshots" (
  "id" text PRIMARY KEY NOT NULL,
  "payload" jsonb NOT NULL,
  "sha256" text NOT NULL,
  "version" integer DEFAULT 1 NOT NULL,
  "updated_at" timestamptz DEFAULT now() NOT NULL
);
ALTER TABLE "apigrade_state_snapshots" ADD COLUMN IF NOT EXISTS "version" integer DEFAULT 1 NOT NULL;

-- Plans
CREATE TABLE IF NOT EXISTS "plans" (
  "id" text PRIMARY KEY NOT NULL,
  "name" text NOT NULL,
  "audience" text DEFAULT '' NOT NULL,
  "price_monthly_eur" numeric(10, 2) DEFAULT '0' NOT NULL,
  "max_primary_apis" integer DEFAULT 3 NOT NULL,
  "max_secondary_per_primary" integer DEFAULT 10 NOT NULL,
  "max_webhooks" integer DEFAULT 10 NOT NULL,
  "max_events_per_month" integer DEFAULT 25000 NOT NULL,
  "max_requests_per_month" integer DEFAULT 50000 NOT NULL,
  "trial_days" integer DEFAULT 0 NOT NULL,
  "active" boolean DEFAULT true NOT NULL,
  "updated_at" timestamptz DEFAULT now() NOT NULL
);

-- ApiGrade users
CREATE TABLE IF NOT EXISTS "apigrade_users" (
  "id" text PRIMARY KEY NOT NULL,
  "better_auth_user_id" text REFERENCES "user"("id") ON DELETE SET NULL,
  "full_name" text NOT NULL,
  "email" text NOT NULL,
  "password_hash" text NOT NULL,
  "avatar_url" text,
  "role" text DEFAULT 'user' NOT NULL,
  "is_staff" boolean DEFAULT false NOT NULL,
  "admin_permissions" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "status" text DEFAULT 'active' NOT NULL,
  "email_verified" boolean DEFAULT false NOT NULL,
  "two_factor_enabled" boolean DEFAULT false NOT NULL,
  "two_factor_secret_encrypted" text,
  "plan_id" text DEFAULT 'starter' NOT NULL,
  "quotas" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "preferences" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "failed_login_count" integer DEFAULT 0 NOT NULL,
  "locked_until" timestamptz,
  "last_login_at" timestamptz,
  "last_activity_at" timestamptz,
  "created_at" timestamptz DEFAULT now() NOT NULL,
  "updated_at" timestamptz DEFAULT now() NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS "apigrade_users_email_unique_idx" ON "apigrade_users" ("email");
CREATE INDEX IF NOT EXISTS "apigrade_users_role_idx" ON "apigrade_users" ("role");
CREATE INDEX IF NOT EXISTS "apigrade_users_status_idx" ON "apigrade_users" ("status");

-- Sessions
CREATE TABLE IF NOT EXISTS "apigrade_sessions" (
  "id" text PRIMARY KEY NOT NULL,
  "token_hash" text NOT NULL,
  "user_id" text NOT NULL REFERENCES "apigrade_users"("id") ON DELETE CASCADE,
  "scope" text DEFAULT 'user' NOT NULL,
  "user_agent" text DEFAULT '' NOT NULL,
  "ip_address" text DEFAULT '' NOT NULL,
  "created_at" timestamptz DEFAULT now() NOT NULL,
  "last_seen_at" timestamptz DEFAULT now() NOT NULL,
  "expires_at" timestamptz NOT NULL,
  "revoked_at" timestamptz
);
CREATE UNIQUE INDEX IF NOT EXISTS "apigrade_sessions_token_hash_idx" ON "apigrade_sessions" ("token_hash");
CREATE INDEX IF NOT EXISTS "apigrade_sessions_user_idx" ON "apigrade_sessions" ("user_id");
CREATE INDEX IF NOT EXISTS "apigrade_sessions_expires_idx" ON "apigrade_sessions" ("expires_at");

-- Billing & promo codes
CREATE TABLE IF NOT EXISTS "promo_codes" (
  "id" text PRIMARY KEY NOT NULL,
  "code" text NOT NULL,
  "discount_percent" integer NOT NULL,
  "max_uses" integer DEFAULT 100 NOT NULL,
  "uses_count" integer DEFAULT 0 NOT NULL,
  "expires_at" timestamptz,
  "active" boolean DEFAULT true NOT NULL,
  "created_at" timestamptz DEFAULT now() NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS "promo_codes_code_idx" ON "promo_codes" ("code");

CREATE TABLE IF NOT EXISTS "billing_invoices" (
  "id" text PRIMARY KEY NOT NULL,
  "user_id" text NOT NULL,
  "plan_id" text NOT NULL,
  "plan_name" text NOT NULL,
  "amount_eur" numeric(10, 2) DEFAULT '0' NOT NULL,
  "promo_code" text,
  "status" text DEFAULT 'pending' NOT NULL,
  "created_at" timestamptz DEFAULT now() NOT NULL
);
CREATE INDEX IF NOT EXISTS "billing_invoices_user_idx" ON "billing_invoices" ("user_id");

-- Primary & Secondary APIs
CREATE TABLE IF NOT EXISTS "primary_apis" (
  "id" text PRIMARY KEY NOT NULL,
  "owner_id" text NOT NULL,
  "name" text NOT NULL,
  "description" text DEFAULT '' NOT NULL,
  "base_url" text NOT NULL,
  "auth_type" text DEFAULT 'api_key' NOT NULL,
  "auth_header_name" text DEFAULT 'X-API-Key' NOT NULL,
  "secret_encrypted" text DEFAULT '' NOT NULL,
  "webhook_signing_secret_encrypted" text DEFAULT '' NOT NULL,
  "inbound_webhook_token" text DEFAULT '' NOT NULL,
  "is_managed" boolean DEFAULT false NOT NULL,
  "managed_slug" text,
  "status" text DEFAULT 'active' NOT NULL,
  "total_requests" integer DEFAULT 0 NOT NULL,
  "total_latency_ms" integer DEFAULT 0 NOT NULL,
  "metadata" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "created_at" timestamptz DEFAULT now() NOT NULL,
  "updated_at" timestamptz DEFAULT now() NOT NULL
);
ALTER TABLE "primary_apis" ADD COLUMN IF NOT EXISTS "description" text DEFAULT '' NOT NULL;
ALTER TABLE "primary_apis" ADD COLUMN IF NOT EXISTS "auth_header_name" text DEFAULT 'X-API-Key' NOT NULL;
ALTER TABLE "primary_apis" ADD COLUMN IF NOT EXISTS "webhook_signing_secret_encrypted" text DEFAULT '' NOT NULL;
ALTER TABLE "primary_apis" ADD COLUMN IF NOT EXISTS "inbound_webhook_token" text DEFAULT '' NOT NULL;
ALTER TABLE "primary_apis" ADD COLUMN IF NOT EXISTS "total_latency_ms" integer DEFAULT 0 NOT NULL;
CREATE INDEX IF NOT EXISTS "primary_apis_owner_idx" ON "primary_apis" ("owner_id");
CREATE UNIQUE INDEX IF NOT EXISTS "primary_apis_managed_slug_idx" ON "primary_apis" ("managed_slug");

CREATE TABLE IF NOT EXISTS "secondary_apis" (
  "id" text PRIMARY KEY NOT NULL,
  "owner_id" text NOT NULL,
  "primary_api_id" text NOT NULL REFERENCES "primary_apis"("id") ON DELETE CASCADE,
  "name" text NOT NULL,
  "slug" text NOT NULL,
  "api_key_hash" text NOT NULL,
  "key_prefix" text DEFAULT '' NOT NULL,
  "status" text DEFAULT 'active' NOT NULL,
  "rate_limit_per_min" integer DEFAULT 120 NOT NULL,
  "subscribed_events" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "allowed_methods" jsonb DEFAULT '["GET","POST"]'::jsonb NOT NULL,
  "total_requests" integer DEFAULT 0 NOT NULL,
  "success_count" integer DEFAULT 0 NOT NULL,
  "failure_count" integer DEFAULT 0 NOT NULL,
  "last_used_at" timestamptz,
  "created_at" timestamptz DEFAULT now() NOT NULL,
  "updated_at" timestamptz DEFAULT now() NOT NULL
);
ALTER TABLE "secondary_apis" ADD COLUMN IF NOT EXISTS "key_prefix" text DEFAULT '' NOT NULL;
ALTER TABLE "secondary_apis" ADD COLUMN IF NOT EXISTS "subscribed_events" jsonb DEFAULT '[]'::jsonb NOT NULL;
ALTER TABLE "secondary_apis" ADD COLUMN IF NOT EXISTS "allowed_methods" jsonb DEFAULT '["GET","POST"]'::jsonb NOT NULL;
ALTER TABLE "secondary_apis" ADD COLUMN IF NOT EXISTS "success_count" integer DEFAULT 0 NOT NULL;
ALTER TABLE "secondary_apis" ADD COLUMN IF NOT EXISTS "failure_count" integer DEFAULT 0 NOT NULL;
ALTER TABLE "secondary_apis" ADD COLUMN IF NOT EXISTS "last_used_at" timestamptz;
CREATE UNIQUE INDEX IF NOT EXISTS "secondary_apis_slug_idx" ON "secondary_apis" ("slug");
CREATE INDEX IF NOT EXISTS "secondary_apis_owner_idx" ON "secondary_apis" ("owner_id");
CREATE INDEX IF NOT EXISTS "secondary_apis_primary_idx" ON "secondary_apis" ("primary_api_id");

CREATE TABLE IF NOT EXISTS "api_key_records" (
  "id" text PRIMARY KEY NOT NULL,
  "owner_id" text NOT NULL,
  "secondary_api_id" text REFERENCES "secondary_apis"("id") ON DELETE CASCADE,
  "key_prefix" text NOT NULL,
  "key_hash" text NOT NULL,
  "status" text DEFAULT 'active' NOT NULL,
  "revoked_at" timestamptz,
  "created_at" timestamptz DEFAULT now() NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS "api_key_records_hash_idx" ON "api_key_records" ("key_hash");
CREATE INDEX IF NOT EXISTS "api_key_records_owner_idx" ON "api_key_records" ("owner_id");

-- Webhooks & events
CREATE TABLE IF NOT EXISTS "webhooks" (
  "id" text PRIMARY KEY NOT NULL,
  "owner_id" text NOT NULL,
  "name" text NOT NULL,
  "slug" text NOT NULL,
  "direction" text DEFAULT 'inbound' NOT NULL,
  "target_url" text DEFAULT '' NOT NULL,
  "ingest_token" text DEFAULT '' NOT NULL,
  "primary_api_id" text,
  "secondary_api_id" text,
  "subscribed_events" jsonb DEFAULT '["*"]'::jsonb NOT NULL,
  "auth_type" text DEFAULT 'hmac' NOT NULL,
  "signing_secret_encrypted" text DEFAULT '' NOT NULL,
  "max_retries" integer DEFAULT 3 NOT NULL,
  "retry_backoff_ms" integer DEFAULT 1500 NOT NULL,
  "status" text DEFAULT 'active' NOT NULL,
  "delivered_count" integer DEFAULT 0 NOT NULL,
  "failed_count" integer DEFAULT 0 NOT NULL,
  "last_triggered_at" timestamptz,
  "created_at" timestamptz DEFAULT now() NOT NULL,
  "updated_at" timestamptz DEFAULT now() NOT NULL
);
ALTER TABLE "webhooks" ADD COLUMN IF NOT EXISTS "ingest_token" text DEFAULT '' NOT NULL;
ALTER TABLE "webhooks" ADD COLUMN IF NOT EXISTS "primary_api_id" text;
ALTER TABLE "webhooks" ADD COLUMN IF NOT EXISTS "secondary_api_id" text;
ALTER TABLE "webhooks" ADD COLUMN IF NOT EXISTS "subscribed_events" jsonb DEFAULT '["*"]'::jsonb NOT NULL;
ALTER TABLE "webhooks" ADD COLUMN IF NOT EXISTS "max_retries" integer DEFAULT 3 NOT NULL;
ALTER TABLE "webhooks" ADD COLUMN IF NOT EXISTS "retry_backoff_ms" integer DEFAULT 1500 NOT NULL;
ALTER TABLE "webhooks" ADD COLUMN IF NOT EXISTS "last_triggered_at" timestamptz;
CREATE UNIQUE INDEX IF NOT EXISTS "webhooks_slug_idx" ON "webhooks" ("slug");
CREATE INDEX IF NOT EXISTS "webhooks_owner_idx" ON "webhooks" ("owner_id");

CREATE TABLE IF NOT EXISTS "event_definitions" (
  "id" text PRIMARY KEY NOT NULL,
  "owner_id" text,
  "event_name" text NOT NULL,
  "category" text DEFAULT 'Geral' NOT NULL,
  "description" text DEFAULT '' NOT NULL,
  "is_system" boolean DEFAULT false NOT NULL,
  "sample_payload" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "created_at" timestamptz DEFAULT now() NOT NULL
);
CREATE INDEX IF NOT EXISTS "event_definitions_owner_idx" ON "event_definitions" ("owner_id");

CREATE TABLE IF NOT EXISTS "delivery_logs" (
  "id" text PRIMARY KEY NOT NULL,
  "owner_id" text NOT NULL,
  "webhook_id" text,
  "event_name" text NOT NULL,
  "idempotency_key" text NOT NULL,
  "source_type" text DEFAULT 'webhook_ingest' NOT NULL,
  "target_url" text DEFAULT '' NOT NULL,
  "status" text NOT NULL,
  "http_status" integer DEFAULT 0 NOT NULL,
  "latency_ms" integer DEFAULT 0 NOT NULL,
  "attempts" integer DEFAULT 1 NOT NULL,
  "max_attempts" integer DEFAULT 3 NOT NULL,
  "error_message" text,
  "error_category" text,
  "request_payload" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "response_body" text DEFAULT '' NOT NULL,
  "next_retry_at" timestamptz,
  "created_at" timestamptz DEFAULT now() NOT NULL,
  "updated_at" timestamptz DEFAULT now() NOT NULL
);
ALTER TABLE "delivery_logs" ADD COLUMN IF NOT EXISTS "source_type" text DEFAULT 'webhook_ingest' NOT NULL;
ALTER TABLE "delivery_logs" ADD COLUMN IF NOT EXISTS "target_url" text DEFAULT '' NOT NULL;
ALTER TABLE "delivery_logs" ADD COLUMN IF NOT EXISTS "attempts" integer DEFAULT 1 NOT NULL;
ALTER TABLE "delivery_logs" ADD COLUMN IF NOT EXISTS "max_attempts" integer DEFAULT 3 NOT NULL;
ALTER TABLE "delivery_logs" ADD COLUMN IF NOT EXISTS "error_message" text;
ALTER TABLE "delivery_logs" ADD COLUMN IF NOT EXISTS "error_category" text;
ALTER TABLE "delivery_logs" ADD COLUMN IF NOT EXISTS "request_payload" jsonb DEFAULT '{}'::jsonb NOT NULL;
ALTER TABLE "delivery_logs" ADD COLUMN IF NOT EXISTS "response_body" text DEFAULT '' NOT NULL;
ALTER TABLE "delivery_logs" ADD COLUMN IF NOT EXISTS "next_retry_at" timestamptz;
ALTER TABLE "delivery_logs" ADD COLUMN IF NOT EXISTS "updated_at" timestamptz DEFAULT now() NOT NULL;
CREATE INDEX IF NOT EXISTS "delivery_logs_owner_idx" ON "delivery_logs" ("owner_id");
CREATE INDEX IF NOT EXISTS "delivery_logs_status_idx" ON "delivery_logs" ("status");
CREATE INDEX IF NOT EXISTS "delivery_logs_created_idx" ON "delivery_logs" ("created_at");
CREATE UNIQUE INDEX IF NOT EXISTS "delivery_logs_owner_idemp_idx" ON "delivery_logs" ("owner_id", "idempotency_key", "webhook_id");

CREATE TABLE IF NOT EXISTS "request_logs" (
  "id" text PRIMARY KEY NOT NULL,
  "owner_id" text NOT NULL,
  "primary_api_id" text NOT NULL,
  "secondary_api_id" text NOT NULL,
  "method" text NOT NULL,
  "path" text NOT NULL,
  "http_status" integer DEFAULT 0 NOT NULL,
  "latency_ms" integer DEFAULT 0 NOT NULL,
  "error_message" text,
  "created_at" timestamptz DEFAULT now() NOT NULL
);
CREATE INDEX IF NOT EXISTS "request_logs_owner_idx" ON "request_logs" ("owner_id");
CREATE INDEX IF NOT EXISTS "request_logs_created_idx" ON "request_logs" ("created_at");

CREATE TABLE IF NOT EXISTS "retry_jobs" (
  "id" text PRIMARY KEY NOT NULL,
  "owner_id" text NOT NULL,
  "delivery_id" text NOT NULL,
  "webhook_id" text NOT NULL,
  "attempt" integer DEFAULT 1 NOT NULL,
  "max_attempts" integer DEFAULT 3 NOT NULL,
  "next_retry_at" timestamptz NOT NULL,
  "status" text DEFAULT 'pending' NOT NULL,
  "locked_by" text,
  "locked_at" timestamptz,
  "last_error" text,
  "created_at" timestamptz DEFAULT now() NOT NULL,
  "updated_at" timestamptz DEFAULT now() NOT NULL
);
CREATE INDEX IF NOT EXISTS "retry_jobs_due_idx" ON "retry_jobs" ("status", "next_retry_at");
CREATE INDEX IF NOT EXISTS "retry_jobs_delivery_idx" ON "retry_jobs" ("delivery_id");

CREATE TABLE IF NOT EXISTS "idempotency_keys" (
  "owner_id" text NOT NULL,
  "key" text NOT NULL,
  "created_at" timestamptz DEFAULT now() NOT NULL,
  "expires_at" timestamptz NOT NULL,
  PRIMARY KEY ("owner_id", "key")
);
CREATE INDEX IF NOT EXISTS "idempotency_keys_expires_idx" ON "idempotency_keys" ("expires_at");

-- Admin, CMS, Telemetry, Privacy & Audit
CREATE TABLE IF NOT EXISTS "notifications" (
  "id" text PRIMARY KEY NOT NULL,
  "title" text NOT NULL,
  "message" text NOT NULL,
  "kind" text DEFAULT 'notification' NOT NULL,
  "audience" text DEFAULT 'all' NOT NULL,
  "action_url" text,
  "active" boolean DEFAULT true NOT NULL,
  "starts_at" timestamptz,
  "ends_at" timestamptz,
  "created_at" timestamptz DEFAULT now() NOT NULL
);
CREATE INDEX IF NOT EXISTS "notifications_active_idx" ON "notifications" ("active");

CREATE TABLE IF NOT EXISTS "content_pages" (
  "id" text PRIMARY KEY NOT NULL,
  "path" text NOT NULL,
  "title" text NOT NULL,
  "body" text DEFAULT '' NOT NULL,
  "meta_description" text DEFAULT '' NOT NULL,
  "published" boolean DEFAULT false NOT NULL,
  "updated_at" timestamptz DEFAULT now() NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS "content_pages_path_idx" ON "content_pages" ("path");

CREATE TABLE IF NOT EXISTS "page_views" (
  "id" text PRIMARY KEY NOT NULL,
  "path" text NOT NULL,
  "visitor_hash" text NOT NULL,
  "referrer" text DEFAULT '' NOT NULL,
  "user_agent" text DEFAULT '' NOT NULL,
  "created_at" timestamptz DEFAULT now() NOT NULL
);
CREATE INDEX IF NOT EXISTS "page_views_created_idx" ON "page_views" ("created_at");

CREATE TABLE IF NOT EXISTS "support_tickets" (
  "id" text PRIMARY KEY NOT NULL,
  "owner_id" text NOT NULL,
  "subject" text NOT NULL,
  "status" text DEFAULT 'open' NOT NULL,
  "priority" text DEFAULT 'normal' NOT NULL,
  "metadata" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "created_at" timestamptz DEFAULT now() NOT NULL,
  "updated_at" timestamptz DEFAULT now() NOT NULL
);
CREATE INDEX IF NOT EXISTS "support_tickets_owner_idx" ON "support_tickets" ("owner_id");

CREATE TABLE IF NOT EXISTS "platform_settings" (
  "id" text PRIMARY KEY NOT NULL,
  "settings" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "updated_at" timestamptz DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS "consent_records" (
  "id" text PRIMARY KEY NOT NULL,
  "visitor_id" text NOT NULL,
  "necessary" boolean DEFAULT true NOT NULL,
  "analytics" boolean DEFAULT false NOT NULL,
  "marketing" boolean DEFAULT false NOT NULL,
  "policy_version" text DEFAULT '2026-12' NOT NULL,
  "locale" text DEFAULT 'pt' NOT NULL,
  "ip_hash" text NOT NULL,
  "user_agent" text DEFAULT '' NOT NULL,
  "created_at" timestamptz DEFAULT now() NOT NULL
);
CREATE INDEX IF NOT EXISTS "consent_records_visitor_idx" ON "consent_records" ("visitor_id");
CREATE INDEX IF NOT EXISTS "consent_records_created_idx" ON "consent_records" ("created_at");

CREATE TABLE IF NOT EXISTS "audit_logs" (
  "id" text PRIMARY KEY NOT NULL,
  "actor_id" text,
  "actor_email" text NOT NULL,
  "actor_role" text NOT NULL,
  "scope" text NOT NULL,
  "action" text NOT NULL,
  "target_type" text NOT NULL,
  "target_id" text NOT NULL,
  "metadata" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "ip_address" text DEFAULT '' NOT NULL,
  "created_at" timestamptz DEFAULT now() NOT NULL
);
CREATE INDEX IF NOT EXISTS "audit_logs_scope_idx" ON "audit_logs" ("scope");
CREATE INDEX IF NOT EXISTS "audit_logs_created_idx" ON "audit_logs" ("created_at");


-- Application integrations and durable event routing
CREATE TABLE IF NOT EXISTS "integrations" (
  "id" text PRIMARY KEY NOT NULL,
  "owner_id" text NOT NULL,
  "name" text NOT NULL,
  "identifier" text NOT NULL,
  "category" text DEFAULT 'other' NOT NULL,
  "custom_category" text,
  "accent_color" text DEFAULT '#2563eb' NOT NULL,
  "logo_url" text,
  "description" text DEFAULT '' NOT NULL,
  "environment" text DEFAULT 'development' NOT NULL,
  "base_url" text,
  "domain" text,
  "tags" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "api_key_hash" text NOT NULL,
  "api_key_prefix" text NOT NULL,
  "signing_secret_encrypted" text NOT NULL,
  "status" text DEFAULT 'active' NOT NULL,
  "created_at" timestamptz DEFAULT now() NOT NULL,
  "updated_at" timestamptz DEFAULT now() NOT NULL,
  "deleted_at" timestamptz
);
CREATE UNIQUE INDEX IF NOT EXISTS "integrations_identifier_idx" ON "integrations" ("identifier");
CREATE INDEX IF NOT EXISTS "integrations_owner_idx" ON "integrations" ("owner_id");
CREATE INDEX IF NOT EXISTS "integrations_owner_status_idx" ON "integrations" ("owner_id", "status");

CREATE TABLE IF NOT EXISTS "integration_credentials" (
  "id" text PRIMARY KEY NOT NULL,
  "owner_id" text NOT NULL,
  "integration_id" text NOT NULL REFERENCES "integrations"("id") ON DELETE CASCADE,
  "name" text NOT NULL,
  "type" text NOT NULL,
  "origin" text DEFAULT 'external' NOT NULL,
  "direction" text DEFAULT 'both' NOT NULL,
  "environment" text DEFAULT 'development' NOT NULL,
  "value_encrypted" text NOT NULL,
  "value_hint" text DEFAULT '' NOT NULL,
  "permissions" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "status" text DEFAULT 'active' NOT NULL,
  "expires_at" timestamptz,
  "last_used_at" timestamptz,
  "created_at" timestamptz DEFAULT now() NOT NULL,
  "updated_at" timestamptz DEFAULT now() NOT NULL
);
CREATE INDEX IF NOT EXISTS "integration_credentials_owner_idx" ON "integration_credentials" ("owner_id");
CREATE INDEX IF NOT EXISTS "integration_credentials_integration_idx" ON "integration_credentials" ("integration_id");

CREATE TABLE IF NOT EXISTS "integration_routes" (
  "id" text PRIMARY KEY NOT NULL,
  "owner_id" text NOT NULL,
  "name" text NOT NULL,
  "source_integration_id" text NOT NULL REFERENCES "integrations"("id") ON DELETE CASCADE,
  "destination_integration_id" text REFERENCES "integrations"("id") ON DELETE CASCADE,
  "target_url" text,
  "method" text DEFAULT 'POST' NOT NULL,
  "event_types" jsonb DEFAULT '["*"]'::jsonb NOT NULL,
  "auth_type" text DEFAULT 'none' NOT NULL,
  "auth_config_encrypted" text,
  "headers_encrypted" text,
  "filters" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "transform" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "timeout_ms" integer DEFAULT 10000 NOT NULL,
  "max_retries" integer DEFAULT 5 NOT NULL,
  "environment" text DEFAULT 'development' NOT NULL,
  "status" text DEFAULT 'active' NOT NULL,
  "created_at" timestamptz DEFAULT now() NOT NULL,
  "updated_at" timestamptz DEFAULT now() NOT NULL
);
CREATE INDEX IF NOT EXISTS "integration_routes_owner_idx" ON "integration_routes" ("owner_id");
CREATE INDEX IF NOT EXISTS "integration_routes_source_idx" ON "integration_routes" ("source_integration_id");
CREATE INDEX IF NOT EXISTS "integration_routes_destination_idx" ON "integration_routes" ("destination_integration_id");

CREATE TABLE IF NOT EXISTS "integration_events" (
  "id" text PRIMARY KEY NOT NULL,
  "owner_id" text NOT NULL,
  "integration_id" text NOT NULL REFERENCES "integrations"("id") ON DELETE CASCADE,
  "external_event_id" text NOT NULL,
  "event_type" text NOT NULL,
  "environment" text DEFAULT 'development' NOT NULL,
  "payload" jsonb NOT NULL,
  "safe_headers" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "status" text DEFAULT 'accepted' NOT NULL,
  "received_at" timestamptz DEFAULT now() NOT NULL,
  "processed_at" timestamptz
);
CREATE UNIQUE INDEX IF NOT EXISTS "integration_events_idempotency_idx" ON "integration_events" ("integration_id", "external_event_id");
CREATE INDEX IF NOT EXISTS "integration_events_owner_idx" ON "integration_events" ("owner_id");
CREATE INDEX IF NOT EXISTS "integration_events_received_idx" ON "integration_events" ("received_at");

CREATE TABLE IF NOT EXISTS "integration_deliveries" (
  "id" text PRIMARY KEY NOT NULL,
  "owner_id" text NOT NULL,
  "event_id" text NOT NULL REFERENCES "integration_events"("id") ON DELETE CASCADE,
  "route_id" text NOT NULL REFERENCES "integration_routes"("id") ON DELETE CASCADE,
  "status" text DEFAULT 'pending' NOT NULL,
  "attempts" integer DEFAULT 0 NOT NULL,
  "max_attempts" integer DEFAULT 5 NOT NULL,
  "next_retry_at" timestamptz,
  "http_status" integer DEFAULT 0 NOT NULL,
  "latency_ms" integer DEFAULT 0 NOT NULL,
  "response_preview" text DEFAULT '' NOT NULL,
  "error_message" text,
  "created_at" timestamptz DEFAULT now() NOT NULL,
  "updated_at" timestamptz DEFAULT now() NOT NULL
);
CREATE INDEX IF NOT EXISTS "integration_deliveries_owner_idx" ON "integration_deliveries" ("owner_id");
CREATE INDEX IF NOT EXISTS "integration_deliveries_status_retry_idx" ON "integration_deliveries" ("status", "next_retry_at");
CREATE UNIQUE INDEX IF NOT EXISTS "integration_deliveries_event_route_idx" ON "integration_deliveries" ("event_id", "route_id");


-- Links existing ApiGrade APIs and webhooks into the central integrations workspace.
CREATE TABLE IF NOT EXISTS "integration_resource_links" (
  "id" text PRIMARY KEY NOT NULL,
  "owner_id" text NOT NULL,
  "integration_id" text NOT NULL REFERENCES "integrations"("id") ON DELETE CASCADE,
  "resource_type" text NOT NULL,
  "resource_id" text NOT NULL,
  "resource_name" text NOT NULL,
  "created_at" timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT "integration_resource_links_type_check" CHECK ("resource_type" IN ('primary_api', 'secondary_api', 'webhook'))
);
CREATE UNIQUE INDEX IF NOT EXISTS "integration_resource_links_owner_resource_idx"
  ON "integration_resource_links" ("owner_id", "resource_type", "resource_id");
CREATE INDEX IF NOT EXISTS "integration_resource_links_integration_idx"
  ON "integration_resource_links" ("integration_id");


COMMIT;
