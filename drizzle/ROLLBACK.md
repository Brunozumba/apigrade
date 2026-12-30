# ApiGrade Database Migration & Rollback Strategy

## Before Running Any Migration

1. **Take a PostgreSQL backup / snapshot**:
   - **Neon**: Create a branch snapshot (`neon branches create --name pre-migration-YYYYMMDD`) or note the current Point-in-Time Recovery (PITR) timestamp.
   - **Cloud SQL / RDS / Self-hosted PostgreSQL**:
     ```bash
     pg_dump "$DIRECT_URL" --format=custom --file="backup-apigrade-$(date +%Y%m%d-%H%M%S).dump"
     ```
2. **Back up local JSON state (if migrating from `local_json`)**:
   ```bash
   npx tsx scripts/migrate-json-to-postgres.ts --dry-run
   ```
   Running with `--apply` automatically writes a SHA-256-verified backup copy under `.apigrade-data/backups/` before writing to PostgreSQL.

## Applying the Migration

- **Option A — Drizzle Kit (recommended)**:
  ```bash
  export DIRECT_URL="postgresql://USER:PASS@HOST/DB?sslmode=require"
  npx drizzle-kit push
  ```
- **Option B — Direct SQL (`drizzle/0000_initial.sql`)**:
  ```bash
  psql "$DIRECT_URL" -v ON_ERROR_STOP=1 -f drizzle/0000_initial.sql
  ```

`0000_initial.sql` is fully additive and idempotent (`CREATE TABLE IF NOT EXISTS`, `ADD COLUMN IF NOT EXISTS`). It never drops tables or overwrites existing rows.

## Rollback Procedure

1. **Neon**: Promote/restore the `pre-migration-YYYYMMDD` branch or PITR timestamp in the Neon Console.
2. **Standard PostgreSQL (`pg_dump` restore)**:
   ```bash
   pg_restore --clean --if-exists --dbname="$DIRECT_URL" backup-apigrade-YYYYMMDD-HHMMSS.dump
   ```
3. **Application-level fallback**: Revert the deployed image/commit to the previous revision. Because `0000_initial.sql` only adds tables and nullable/defaulted columns, previous app revisions continue reading existing tables safely.
