-- ApiGrade Connect: short-lived, single-use application pairing codes.
-- Only a SHA-256 hash is stored; the raw code is shown once to the authenticated owner.
BEGIN;

CREATE TABLE IF NOT EXISTS "integration_pairing_codes" (
  "id" text PRIMARY KEY NOT NULL,
  "owner_id" text NOT NULL,
  "integration_id" text NOT NULL REFERENCES "integrations"("id") ON DELETE CASCADE,
  "code_hash" text NOT NULL,
  "status" text DEFAULT 'pending' NOT NULL,
  "expires_at" timestamptz NOT NULL,
  "consumed_at" timestamptz,
  "created_at" timestamptz DEFAULT now() NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS "integration_pairing_codes_hash_idx"
  ON "integration_pairing_codes" ("code_hash");
CREATE INDEX IF NOT EXISTS "integration_pairing_codes_integration_status_idx"
  ON "integration_pairing_codes" ("integration_id", "status");
CREATE INDEX IF NOT EXISTS "integration_pairing_codes_expiry_idx"
  ON "integration_pairing_codes" ("expires_at");

COMMIT;
