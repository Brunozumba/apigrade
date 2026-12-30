# Deploying ApiGrade on Vercel

Vercel is **optional** — ApiGrade works identically with Neon PostgreSQL on Cloud Run, Docker, or a VPS.

## Prerequisites
- Vercel account and connected GitHub repository
- PostgreSQL database (Neon recommended for serverless HTTP connectivity)

## Required Environment Variables
Set in **Vercel → Project Settings → Environment Variables**:
- `NODE_ENV=production`
- `APP_ENV=production`
- `PERSISTENCE_MODE=postgres`
- `DATABASE_URL` (pooled Neon URL with `sslmode=require`)
- `DIRECT_URL` (unpooled Neon URL for migrations)
- `APIGRADE_ENCRYPTION_KEY` (≥ 32 chars — **mandatory**)
- `BETTER_AUTH_SECRET` (≥ 32 chars)
- `BETTER_AUTH_URL`, `APP_URL`, `API_BASE_URL`, `PUBLIC_WEBHOOK_ORIGIN`
- `ALLOWED_ORIGINS`
- `CRON_SECRET` (≥ 32 chars)

## Build & Deployment
`vercel.json` builds the Vite SPA (`dist/`) and routes `/api/*`, `/v1/*`, `/managed/*`, `/webhooks*`, `/robots.txt`, `/sitemap.xml`, and `/llms.txt` to `api/index.ts` (30s max duration).

## Limitations
- No persistent local filesystem (never use `PERSISTENCE_MODE=local_json` on Vercel).
- No long-running `setInterval` workers — use an external scheduler calling `POST /api/internal/cron-tick` with `X-Cron-Secret`.

## Health Checks & Rollback
- Verify `GET /api/health/live` and `GET /api/health/ready` after deployment.
- Rollback instantly via **Vercel → Deployments → Promote Previous**.
