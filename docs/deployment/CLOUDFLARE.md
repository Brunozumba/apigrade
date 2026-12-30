# Deploying ApiGrade with Cloudflare

## Important Runtime Note
Cloudflare Workers does **not** run Express or full Node.js `fs`/`dns.lookup`/`scrypt` APIs identically to a Node.js server.

Therefore, ApiGrade ships a dedicated **Web-API edge adapter** in `workers/index.ts` (`wrangler.jsonc`) that:
- Serves `/api/health/live` directly at the edge
- Runs scheduled Cloudflare Cron triggers (`*/5 * * * *`) against `POST <APIGRADE_ORIGIN>/api/internal/cron-tick`
- Proxies API, gateway, and webhook traffic cleanly to your full Node.js origin (`APIGRADE_ORIGIN`: Cloud Run, VPS, Docker, or Cloudflare Containers) with security headers and `X-Request-Id` forwarding.

## Prerequisites
- Cloudflare account + `wrangler` CLI
- Running full ApiGrade Node.js backend (`APIGRADE_ORIGIN`) backed by PostgreSQL

## Secrets Setup
```bash
wrangler secret put APIGRADE_ORIGIN
wrangler secret put CRON_SECRET
```

## Deploy Worker
```bash
wrangler deploy
```

## Frontend on Cloudflare Pages (Optional)
- Build command: `npm run build`
- Output directory: `dist`
- Set `VITE_API_BASE_URL` to your `APIGRADE_ORIGIN` and add the Pages domain to `ALLOWED_ORIGINS` on the backend.

## Rollback & Common Errors
- Rollback: `wrangler rollback`
- HTTP 503 `ORIGIN_NOT_CONFIGURED` → run `wrangler secret put APIGRADE_ORIGIN`.
