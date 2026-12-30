# Deploying ApiGrade on Google Cloud Run

## Prerequisites
- Google Cloud project with billing enabled
- `gcloud` CLI authenticated
- Artifact Registry repository (e.g. `apigrade`)
- PostgreSQL database (Neon, Cloud SQL for PostgreSQL, or other managed Postgres 14+)

## Required Environment Variables & Secrets
Store sensitive values in **Google Secret Manager**:
- `DATABASE_URL` (`apigrade-database-url`)
- `APIGRADE_ENCRYPTION_KEY` (`apigrade-encryption-key`, ≥ 32 chars — **mandatory in production**)
- `BETTER_AUTH_SECRET` (`apigrade-better-auth-secret`, ≥ 32 chars)
- `CRON_SECRET` (`apigrade-cron-secret`, ≥ 32 chars)

Non-secret env vars set in `cloudbuild.yaml`:
- `NODE_ENV=production`
- `APP_ENV=production`
- `PERSISTENCE_MODE=postgres`
- `APP_URL`, `API_BASE_URL`, `PUBLIC_WEBHOOK_ORIGIN`, `ALLOWED_ORIGINS`

## Database Setup
```bash
export DIRECT_URL="postgresql://USER:PASS@HOST/DB?sslmode=require"
psql "$DIRECT_URL" -v ON_ERROR_STOP=1 -f drizzle/0000_initial.sql
```

## Build & Deploy
```bash
gcloud builds submit --config cloudbuild.yaml \
  --substitutions=_REGION=europe-west2,_SERVICE=apigrade,_REPOSITORY=apigrade
```

## Scheduled Jobs (Cloud Scheduler)
Create a Cloud Scheduler HTTP job calling `POST https://<service-url>/api/internal/cron-tick` every 5 minutes with header `X-Cron-Secret: <CRON_SECRET>`.

## Domain, SSL/HTTPS & Health Checks
- Map custom domain in **Cloud Run → Manage Custom Domains** (automatic managed TLS).
- Liveness probe: `GET /api/health/live`
- Readiness probe: `GET /api/health/ready`

## Logs, Rollback & Common Errors
- Logs: **Cloud Logging** receives structured JSON lines with `requestId`, `durationMs`, and `errorCategory`.
- Rollback: Route 100% traffic back to the previous revision in Cloud Run Revisions.
- Common error: Startup crash mentioning `APIGRADE_ENCRYPTION_KEY` → attach the secret in Secret Manager with ≥ 32 characters.
