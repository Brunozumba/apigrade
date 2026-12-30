# Local Development Guide (Windows, macOS, Linux)

## Prerequisites
- Node.js 22 LTS
- Optional: PostgreSQL 16 (Docker Compose or Neon dev branch)

## Quick Start (Local JSON dev adapter)
```bash
npm install
cp .env.example .env
# Defaults: APP_ENV=development, NODE_ENV=development, PERSISTENCE_MODE=auto
npm run dev
```

Open `http://localhost:3000`. Without `DATABASE_URL`, ApiGrade uses `.apigrade-data/state.json` strictly for local development convenience.

## Quick Start (Local PostgreSQL via Docker)
```bash
docker compose up postgres -d
export DATABASE_URL="postgresql://apigrade:change_me_in_env@127.0.0.1:5432/apigrade"
export DIRECT_URL="$DATABASE_URL"
export PERSISTENCE_MODE=postgres
npm run dev
```

## Useful Commands
- `npm run lint` — TypeScript verification (`tsc --noEmit`)
- `npm test` — Full automated backend, security & portability test suite
- `npm run build:render` — Build frontend (`dist/`) and bundled backend (`dist-server/server.js`)
- `npm run db:audit` — Inspect local JSON state and secret decryptability
- `npm run db:migrate:json -- --dry-run` — Preview safe migration to PostgreSQL
