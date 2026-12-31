# ApiGrade — Referência Completa de Variáveis de Ambiente

Apenas **5 variáveis** são necessárias em produção no AI Studio (listadas em `.env.example`), e a maioria já está configurada automaticamente:

- `DATABASE_URL` — Ligação PostgreSQL (Neon) *(já configurada e testada: 26/26 tabelas).*
- `APIGRADE_ENCRYPTION_KEY` — Chave AES-256-GCM (>= 32 caracteres) *(já configurada).*
- `APP_URL` — URL público da aplicação *(definido automaticamente pelo AI Studio / Cloud Run).*
- `APIGRADE_ADMIN_BOOTSTRAP_EMAIL` — E-mail inicial do Super Admin (usado apenas se não existir admin).
- `APIGRADE_ADMIN_BOOTSTRAP_PASSWORD` — Palavra-passe inicial do Super Admin (usada apenas se não existir admin).

Todas as variáveis abaixo são **opcionais** — o ApiGrade já aplica valores seguros por omissão em `src/server/config.ts`.

## Runtime & Rede
- `APP_ENV` (`development` | `test` | `production`, omissão: segue `NODE_ENV`)
- `NODE_ENV` (`production` em deploy)
- `PORT` (omissão: `3000`)
- `LOG_LEVEL` (`debug` | `info` | `warn` | `error` | `silent`, omissão: `info`)
- `REQUEST_TIMEOUT_MS` (omissão: `8000`)
- `API_BASE_URL` (omissão: `APP_URL`)
- `PUBLIC_WEBHOOK_ORIGIN` (omissão: `APP_URL` / origem do pedido)
- `ALLOWED_ORIGINS` (origens CORS extra separadas por vírgula)
- `VITE_API_BASE_URL` (apenas se frontend e backend estiverem em domínios diferentes)

## Base de Dados & Persistência
- `PERSISTENCE_MODE` (`auto` | `postgres` | `local_json`, omissão: `auto` — usa PostgreSQL sempre que `DATABASE_URL` existir)
- `DIRECT_URL` / `DATABASE_URL_UNPOOLED` (ligação directa opcional para migrações CLI)

## Segurança & Autenticação (Opcional)
- `APIGRADE_ENCRYPTION_KEYS_PREVIOUS` (chaves antigas separadas por vírgula para rotação sem downtime)
- `SESSION_SECRET` (>= 32 caracteres, opcional)
- `BETTER_AUTH_SECRET` (>= 32 caracteres; activa o modo Better Auth — sem ela o sistema usa autenticação nativa segura scrypt + HttpOnly)
- `BETTER_AUTH_URL` (omissão: `APP_URL`)
- `CRON_SECRET` (>= 16 caracteres; protege `/api/internal/cron-tick` para tarefas agendadas externas)
- `APIGRADE_ADMIN_BOOTSTRAP_SECRET` (>= 32 caracteres; protege a rota de bootstrap único por API)
- `APIGRADE_ADMIN_BOOTSTRAP_TOTP_SECRET` (segredo TOTP opcional para criar admin inicial já com 2FA; em produção o 2FA pode ser activado no primeiro login por QR Code)

## Armazenamento de Ficheiros (Opcional — omissão: `local`)
- `STORAGE_PROVIDER` (`local` | `s3` | `r2` | `gcs`)
- `STORAGE_BUCKET`, `STORAGE_ENDPOINT`, `STORAGE_REGION`, `STORAGE_ACCESS_KEY`, `STORAGE_SECRET_KEY`, `STORAGE_LOCAL_DIR`, `MAX_UPLOAD_BYTES`
- Variáveis padrão AWS/Neon S3: `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, `AWS_ENDPOINT_URL_S3`, `AWS_REGION`

## Tempo Real & Cache (Opcional)
- `NEON_REALTIME_URL`, `NEON_REALTIME_SECRET`
- `REDIS_URL`

## E-mail Transaccional (Opcional)
- **Resend:** `RESEND_API_KEY`, `EMAIL_FROM`
- **SMTP:** `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM`

## Analytics com Consentimento (Opcional)
- `VITE_GA_MEASUREMENT_ID`, `VITE_GTM_ID`, `VITE_META_PIXEL_ID`
