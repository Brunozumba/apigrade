# Deploying ApiGrade on an Ubuntu/Debian VPS

## Prerequisites
- Ubuntu 22.04/24.04 or Debian 12 VPS
- Node.js 22 LTS, PM2 (`npm i -g pm2`), Nginx, Certbot
- PostgreSQL 16 (managed Neon or local PostgreSQL service)

## Setup
```bash
npm install
npm run build && npm run build:server
cp .env.example .env
# Edit .env with strong production secrets (NEVER commit .env)
chmod 600 .env
```

## Database Migration
```bash
psql "$DIRECT_URL" -v ON_ERROR_STOP=1 -f drizzle/0000_initial.sql
```

## Start with PM2
```bash
pm2 start ecosystem.config.cjs --env production
pm2 save
pm2 startup
```

## Nginx & HTTPS
1. Copy `deploy/nginx/apigrade.conf` to `/etc/nginx/sites-available/apigrade`.
2. Replace `apigrade.example.com` with your domain.
3. Run `sudo certbot --nginx -d apigrade.example.com`.
4. Reload: `sudo nginx -t && sudo systemctl reload nginx`.

## Health Checks, Logs & Rollback
- Health: `curl -fsS https://apigrade.example.com/api/health/ready`
- Logs: `pm2 logs apigrade`
- Rollback: checkout previous release tag, rebuild, and `pm2 reload apigrade`.
