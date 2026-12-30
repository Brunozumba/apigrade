# Deploying ApiGrade with Docker & Docker Compose

## Prerequisites
- Docker Engine 24+ and Docker Compose v2

## Quick Start (ApiGrade + PostgreSQL 16)
```bash
cp .env.example .env
# Generate strong secrets:
#   openssl rand -base64 32
# Set POSTGRES_PASSWORD, APIGRADE_ENCRYPTION_KEY, BETTER_AUTH_SECRET, CRON_SECRET in .env
docker compose up --build -d
```

PostgreSQL automatically runs `drizzle/0000_initial.sql` on first boot via `/docker-entrypoint-initdb.d/`.

## Build Standalone Container Image
```bash
docker build -t apigrade:latest .
```

## Health Checks, Logs & Rollback
- Readiness: `curl -fsS http://127.0.0.1:3000/api/health/ready`
- Logs: `docker compose logs -f apigrade`
- Backup PostgreSQL: `docker compose exec postgres pg_dump -U apigrade apigrade > backup.sql`
- Rollback: pull/tag previous image and `docker compose up -d`.

> **Note**: Docker was not installed inside the AI Studio build sandbox, so validate `docker build` in your CI pipeline (`.github/workflows/ci.yml` includes a `docker-verify` job) or locally.
