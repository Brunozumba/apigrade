# ApiGrade — Portable Architecture

ApiGrade separates business logic from hosting infrastructure so the application can move between Google Cloud Run, Vercel, Docker/VPS, and Cloudflare Edge without rewriting core API, authentication, webhook, or database logic.

## Layered Architecture

| Layer | Location | Responsibility |
| --- | --- | --- |
| Frontend SPA | `src/App.tsx`, `src/components/` | React + Vite UI, Landing Page, User Workspace, Admin Console |
| Shared Contracts | `src/shared/types.ts` | Shared TypeScript domain types |
| Configuration | `src/server/config.ts` | Validated env vars, persistence mode, storage provider, runtime detection |
| Cryptography & SSRF | `src/server/crypto.ts` | AES-256-GCM encryption + key rotation, scrypt, HMAC-SHA256, TOTP, SSRF/DNS checks |
| Reliability | `src/server/reliability.ts` | Error classification and provider circuit breaker |
| Observability | `src/server/logger.ts` | Structured JSON logs with secret redaction |
| Storage | `src/server/storage.ts` | Confined local storage and S3/R2/GCS-compatible signed requests |
| Database Access | `src/db/schema.ts`, `src/db/index.ts`, `drizzle/0000_initial.sql` | Normalized PostgreSQL schema (Neon or any Postgres 14+), CAS versioning, retry claiming |
| Auth | `src/server/betterAuth.ts`, `src/server/authRoutes.ts` | Better Auth primary path (with PostgreSQL) + native scrypt fallback |
| Business Logic | `src/server/engine.ts`, `src/server/managedRuntime.ts`, `src/server/dispatcher.ts` | API gateway, managed APIs, webhooks, retries, polling, cron tick |
| Runtime Adapters | `server.ts`, `api/index.ts`, `workers/index.ts` | Node/Express, Vercel Serverless Function, Cloudflare Workers Web-API edge proxy |

## Database Portability

- PostgreSQL is the primary production database.
- **Neon** is supported directly via `@neondatabase/serverless` over HTTPS, independent of whether the app runs on Cloud Run, Vercel, Render, or a VPS.
- Any standard PostgreSQL 14+ instance (Docker Compose, Cloud SQL, RDS, self-hosted) can be used with `drizzle/0000_initial.sql`.
- `PERSISTENCE_MODE=local_json` is strictly for local development and isolated automated tests.

## Authentication Coexistence Strategy

- **Primary (recommended production)**: Better Auth (`DATABASE_URL` + `BETTER_AUTH_SECRET >= 32`). Stores `user`, `session`, `account`, and `verification` in PostgreSQL.
- **Fallback (local/preview or existing accounts)**: Native ApiGrade scrypt authentication with HttpOnly cookies and CSRF protection.
- Accounts are bridged safely via `POST /api/auth/better-sync` without deleting existing user records.

## Switching Hosting Providers

1. Keep your existing `DATABASE_URL` (e.g., Neon) and `APIGRADE_ENCRYPTION_KEY` unchanged.
2. Deploy the appropriate runtime adapter (`Dockerfile` for Cloud Run/VPS/Docker, `api/index.ts` + `vercel.json` for Vercel, `workers/index.ts` + `wrangler.jsonc` for Cloudflare Edge).
3. Update `APP_URL`, `API_BASE_URL`, `PUBLIC_WEBHOOK_ORIGIN`, and `ALLOWED_ORIGINS`.
4. Point your scheduler (`Cloud Scheduler`, `Cron Trigger`, or `cron-job.org`) at `POST /api/internal/cron-tick` with `X-Cron-Secret`.
5. Verify `GET /api/health/ready` returns HTTP `200` with `status: "ready"`.
