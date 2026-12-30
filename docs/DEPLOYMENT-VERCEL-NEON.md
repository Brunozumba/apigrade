# ApiGrade — Guia de Deployment (Vercel + Neon PostgreSQL + Better Auth)

Este guia descreve os passos para publicar o ApiGrade em produção com **Vercel**, base de dados **Neon PostgreSQL**, autenticação **Better Auth**, SSL/HTTPS, headers de segurança e SEO técnico.

## 1. Base de Dados na Neon (PostgreSQL)

1. Crie uma conta em [https://neon.tech](https://neon.tech) e crie um novo projecto PostgreSQL (ex.: `apigrade-prod`).
2. Copie a **Connection String** (com `sslmode=require`) e defina como `DATABASE_URL`.
3. Aplique o schema Drizzle (inclui tabelas Better Auth `user`, `session`, `account`, `verification` + tabelas ApiGrade `apigrade_state_snapshots`, `primary_apis`, `secondary_apis`, `webhooks`, `delivery_logs`, `consent_records`, `audit_logs`):

```bash
export DATABASE_URL="postgresql://USER:PASS@HOST/DB?sslmode=require"
npx drizzle-kit push
```

## 2. Variáveis de Ambiente na Vercel

Configure em **Vercel → Project Settings → Environment Variables** (Production & Preview):

| Variável | Descrição |
| --- | --- |
| `NODE_ENV` | `production` |
| `DATABASE_URL` | Connection string Neon PostgreSQL (`sslmode=require`) |
| `BETTER_AUTH_SECRET` | Chave secreta com ≥ 32 caracteres (`openssl rand -base64 32`) |
| `BETTER_AUTH_URL` | Domínio público final (ex.: `https://apigrade.com`) |
| `APP_URL` | Mesmo domínio público final (`https://apigrade.com`) |
| `PUBLIC_WEBHOOK_ORIGIN` | Domínio público para URLs de webhooks (`https://apigrade.com`) |
| `ALLOWED_ORIGINS` | Lista separada por vírgula dos domínios autorizados por CORS |
| `APIGRADE_ENCRYPTION_KEY` | Chave mestra AES-256-GCM (≥ 32 caracteres) para segredos de APIs/Webhooks |
| `CRON_SECRET` | Segredo (≥ 32 caracteres) para `POST /api/internal/cron-tick` |
| `VITE_GA_MEASUREMENT_ID` | *(Opcional)* Google Analytics 4 (só carrega após consentimento) |
| `VITE_GTM_ID` | *(Opcional)* Google Tag Manager (só carrega após consentimento) |
| `VITE_META_PIXEL_ID` | *(Opcional)* Meta Pixel (só carrega após consentimento) |

## 3. Deploy na Vercel

1. Envie o repositório para o GitHub (recomendado: branch `main` protegida com PRs e CI).
2. Importe o repositório em [https://vercel.com/new](https://vercel.com/new).
3. A Vercel lê automaticamente o `vercel.json`:
   - `buildCommand`: `npm run build` (Vite SPA em `dist/`)
   - `api/index.ts`: Serverless Function Express cobrindo `/api/*`, `/v1/*`, `/managed/*`, `/webhooks`, `/webhooks/*`, `/robots.txt`, `/sitemap.xml` e `/llms.txt`.
   - Headers de segurança em produção: `Strict-Transport-Security`, `Content-Security-Policy`, `X-Content-Type-Options`, `Referrer-Policy`, `Permissions-Policy`, `Cross-Origin-Opener-Policy`, `Cross-Origin-Resource-Policy`.
4. Ligue o seu domínio personalizado em **Domains** para obter SSL/TLS automático e redireccionamento HTTP → HTTPS.

## 4. Verificação Pós-Deploy

Execute contra o seu domínio de produção (`https://seu-dominio.com`):

- `GET /api/health` → deve devolver `"status": "ok"`, `"persistence": "neon_postgres"`, `"betterAuthConfigured": true`.
- `GET /api/auth/providers` → confirma `betterAuthConfigured: true`.
- `GET /robots.txt`, `GET /sitemap.xml`, `GET /llms.txt` → devem devolver HTTP 200 com o domínio público correcto.
- `GET /webhooks` → HTTP 200 JSON de diagnóstico; `POST /webhooks/<slug>` → HTTP 202 JSON (evitar `ais-dev-*` e usar sempre o URL completo com `<slug>`).
- Validar no **Google Search Console**, **Bing Webmaster Tools**, **Rich Results Test**, **SSL Labs**, **SecurityHeaders.com** e **Lighthouse**.

## 5. Backups, Recuperação e Resposta a Incidentes

- **Backups Neon**: A Neon disponibiliza *Point-in-Time Recovery (PITR)* e branches instantâneos. Crie um branch de teste mensalmente para validar restauração.
- **Rotação de segredos**: Se uma chave vazar, revogue imediatamente no painel ApiGrade, rode `APIGRADE_ENCRYPTION_KEY` / `BETTER_AUTH_SECRET` e re-autentique sessões.
- **Cron de Retries**: Configure `cron-job.org` (ou Vercel Cron) a chamar `POST /api/internal/cron-tick` com o cabeçalho `X-Cron-Secret`.
