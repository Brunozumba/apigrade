# ApiGrade — configuração de produção

## Arquitectura

- Backend HTTP + Frontend SPA: serviço Node.js/Express (`server.ts` serve a API e o build estático `dist/`).
- Autenticação: sessões nativas ApiGrade com hash scrypt, cookies HttpOnly, protecção CSRF e 2FA TOTP opcional.
- Persistência: ficheiro local JSON em `.apigrade-data/state.json` (com fallback automático para o directório temporário do sistema caso o directório de trabalho seja só de leitura).

## Variáveis de ambiente recomendadas

Configurar no painel de variáveis/segredos do serviço. Nunca colocar valores reais no GitHub nem no frontend.

| Variável | Finalidade |
|---|---|
| `NODE_ENV` | Deve ser `production`. |
| `APIGRADE_ENCRYPTION_KEY` | Chave estável com pelo menos 32 caracteres para cifrar credenciais AES-256-GCM. |
| `APP_URL` | URL público HTTPS do serviço. |
| `PUBLIC_WEBHOOK_ORIGIN` | URL público HTTPS canónico do serviço, sem caminho nem barra final. |
| `ALLOWED_ORIGINS` | Domínios exactos autorizados para CORS (se o frontend for servido num domínio separado). |
| `CRON_SECRET` | Segredo aleatório com pelo menos 16 caracteres para o endpoint `POST /api/internal/cron-tick`. |
| `APIGRADE_ADMIN_BOOTSTRAP_SECRET` | Segredo aleatório com pelo menos 32 caracteres para o bootstrap administrativo inicial. |

Para provisionar o Super Admin por variáveis de ambiente, configurar também `APIGRADE_ADMIN_BOOTSTRAP_EMAIL`, `APIGRADE_ADMIN_BOOTSTRAP_PASSWORD` e `APIGRADE_ADMIN_BOOTSTRAP_TOTP_SECRET`.

## Verificação após deploy

1. Consultar `GET /api/health`; a resposta deve indicar `status: ok` e `persistence: local_json`.
2. Criar uma conta de teste, confirmar o e-mail e iniciar sessão.
3. Criar um webhook de teste e confirmar que a verificação automática recebe HTTP 2xx no URL público.
4. Enviar um evento de teste e confirmar recepção, registo e entrega outbound.
5. Confirmar login administrativo separado (`/admin/login`), 2FA TOTP e bloqueio de acesso administrativo por sessão de cliente.
