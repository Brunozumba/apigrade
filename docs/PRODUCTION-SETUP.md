# ApiGrade — Production Setup Overview

This document summarizes the canonical production baseline for **ApiGrade**. For platform-specific instructions, see:

- `docs/ARCHITECTURE.md`
- `docs/deployment/GOOGLE-CLOUD-RUN.md`
- `docs/deployment/VERCEL.md`
- `docs/deployment/CLOUDFLARE.md`
- `docs/deployment/VPS.md`
- `docs/deployment/DOCKER.md`
- `docs/deployment/LOCAL-DEVELOPMENT.md`

## Production Standards

- **Database**: **PostgreSQL** (`PERSISTENCE_MODE=postgres`) is required for production durability and multi-instance concurrency. Neon PostgreSQL works independently of where ApiGrade is hosted.
- **Local JSON**: `PERSISTENCE_MODE=local_json` is restricted to local development and isolated automated tests.
- **Encryption**: `APIGRADE_ENCRYPTION_KEY` (≥ 32 characters) is **mandatory** in production; startup fails fast if missing or weak.
- **Authentication**: Better Auth backed by PostgreSQL (`DATABASE_URL` + `BETTER_AUTH_SECRET >= 32`) is the recommended primary authentication system. Existing native scrypt accounts remain supported without deletion.
- **Backups & Migration**: Always run `npm run db:migrate:json -- --dry-run` before `--apply`, and review `drizzle/ROLLBACK.md`.
- **Health Probes**:
  - `GET /api/health/live` — liveness
  - `GET /api/health/ready` — readiness (verifies database reachability & encryption key readiness)
  - `GET /api/health` — status summary
- **Scheduled Tasks**: Call `POST /api/internal/cron-tick` with `X-Cron-Secret` from Cloud Scheduler, Vercel Cron, Cloudflare Workers Cron, or `cron-job.org`.
