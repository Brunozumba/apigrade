-- Additive payment gateway operations and webhook receipt tables.
-- Safe for existing installations: never drops or rewrites existing records.

CREATE TABLE IF NOT EXISTS "payment_operations" (
  "id" text PRIMARY KEY NOT NULL,
  "integration_id" text NOT NULL REFERENCES "integrations"("id") ON DELETE CASCADE,
  "owner_id" text NOT NULL REFERENCES "apigrade_users"("id") ON DELETE CASCADE,
  "environment" text NOT NULL DEFAULT 'production',
  "idempotency_key" text NOT NULL,
  "request_hash" text NOT NULL,
  "merchant_reference_id" text NOT NULL DEFAULT '',
  "reference" text NOT NULL,
  "amount_aoa" integer NOT NULL,
  "currency" text NOT NULL DEFAULT 'AOA',
  "method_code" text NOT NULL,
  "product_name" text NOT NULL,
  "customer_phone" text NOT NULL,
  "customer_name" text NOT NULL DEFAULT '',
  "provider_code" text NOT NULL,
  "provider_transaction_id" text,
  "provider_metadata" jsonb NOT NULL DEFAULT '{}'::jsonb,
  "status" text NOT NULL DEFAULT 'processing',
  "invoice_url" text,
  "entity_code" text,
  "reference_number" text,
  "failure_code" text,
  "failure_message" text,
  "split_confirmed" boolean NOT NULL DEFAULT false,
  "callback_url" text,
  "callback_secret_encrypted" text,
  "callback_status" text NOT NULL DEFAULT 'pending',
  "callback_attempts" integer NOT NULL DEFAULT 0,
  "callback_last_error" text,
  "callback_next_retry_at" timestamp with time zone,
  "processing_lease_until" timestamp with time zone,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  "completed_at" timestamp with time zone
);

CREATE UNIQUE INDEX IF NOT EXISTS "payment_operations_idempotency_unique_idx"
  ON "payment_operations" ("integration_id", "idempotency_key");
CREATE INDEX IF NOT EXISTS "payment_operations_owner_created_idx"
  ON "payment_operations" ("owner_id", "created_at");
CREATE INDEX IF NOT EXISTS "payment_operations_provider_tx_idx"
  ON "payment_operations" ("provider_code", "provider_transaction_id");
CREATE INDEX IF NOT EXISTS "payment_operations_status_retry_idx"
  ON "payment_operations" ("status", "callback_next_retry_at");
CREATE INDEX IF NOT EXISTS "payment_operations_reference_idx"
  ON "payment_operations" ("integration_id", "reference");

CREATE TABLE IF NOT EXISTS "payment_webhook_receipts" (
  "id" text PRIMARY KEY NOT NULL,
  "provider_code" text NOT NULL,
  "provider_webhook_id" text NOT NULL,
  "payment_operation_id" text REFERENCES "payment_operations"("id") ON DELETE SET NULL,
  "payload_hash" text NOT NULL,
  "received_at" timestamp with time zone NOT NULL DEFAULT now(),
  "processed_at" timestamp with time zone,
  "status" text NOT NULL DEFAULT 'received'
);

CREATE UNIQUE INDEX IF NOT EXISTS "payment_webhook_receipts_provider_event_unique_idx"
  ON "payment_webhook_receipts" ("provider_code", "provider_webhook_id");
CREATE INDEX IF NOT EXISTS "payment_webhook_receipts_payment_idx"
  ON "payment_webhook_receipts" ("payment_operation_id");
