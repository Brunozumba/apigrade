> **Deployment target update:** Cloud Run is the definitive backend. The Render-specific instructions below are legacy reference only. Use [CLOUD-RUN-DEPLOYMENT.md](./CLOUD-RUN-DEPLOYMENT.md) for the current deployment procedure.

# ApiGrade — configuração de produção

## Arquitectura

- Frontend: Firebase Hosting.
- Autenticação e persistência do backend: Firebase Authentication e Firestore através do Firebase Admin SDK.
- Backend HTTP: serviço Node.js/Express definido em `render.yaml`.
- O identificador da base de dados Firestore é o valor `FIREBASE_DATABASE_ID` (não assumir a base `(default)`).

## Variáveis obrigatórias no backend

Configurar no painel de variáveis/segredos do serviço Render. Nunca colocar valores reais no GitHub nem no frontend.

| Variável | Finalidade |
|---|---|
| `NODE_ENV` | Deve ser `production`. |
| `FIREBASE_PROJECT_ID` | Project ID do Firebase que contém a base de dados. |
| `FIREBASE_DATABASE_ID` | ID exacto da base Firestore usada pela aplicação. |
| `FIREBASE_SERVICE_ACCOUNT_BASE64` | JSON da Service Account codificado em Base64, com permissões mínimas necessárias. |
| `APIGRADE_ENCRYPTION_KEY` | Chave estável com pelo menos 32 caracteres. Não a alterar depois de cifrar credenciais. |
| `APP_URL` | URL público HTTPS do backend. |
| `PUBLIC_WEBHOOK_ORIGIN` | URL público HTTPS canónico do backend, sem caminho nem barra final. |
| `ALLOWED_ORIGINS` | Domínios exactos do frontend Firebase Hosting e domínios personalizados autorizados. |
| `CRON_SECRET` | Segredo aleatório com pelo menos 16 caracteres para o endpoint de cron. |
| `APIGRADE_ADMIN_BOOTSTRAP_SECRET` | Segredo aleatório com pelo menos 32 caracteres para o bootstrap administrativo inicial. |

Para provisionar o Super Admin por variáveis de ambiente, configurar também `APIGRADE_ADMIN_BOOTSTRAP_EMAIL`, `APIGRADE_ADMIN_BOOTSTRAP_PASSWORD` e `APIGRADE_ADMIN_BOOTSTRAP_TOTP_SECRET`. A autenticação de Super Admin exige 2FA.

## Frontend Firebase Hosting

Definir `VITE_API_BASE_URL` no ambiente de build do frontend para o URL HTTPS exacto do backend. Depois reconstruir e publicar o frontend no Firebase Hosting. Não usar o URL de preview do AI Studio como URL de produção.

## Verificação após configuração

1. Consultar `GET /api/health`; a resposta deve indicar `status: ok` e `persistence: firestore`.
2. Confirmar que o backend inicia com o ID exacto do projecto e da base de dados Firestore.
3. Criar uma conta de teste, terminar sessão, reiniciar o backend e confirmar que a conta continua disponível.
4. Criar um webhook de teste e confirmar que a verificação automática recebe HTTP 2xx no URL público final.
5. Enviar um evento de teste e confirmar recepção, registo e entrega outbound.
6. Confirmar login de cliente, login administrativo separado, TOTP, permissões e bloqueio de acesso administrativo por sessão de cliente.
7. Verificar CORS apenas para os domínios reais do frontend.
8. Configurar o serviço de cron e validar `POST /api/internal/cron-tick` com o cabeçalho `X-Cron-Secret`.

## Fail-closed

Em `NODE_ENV=production`, o servidor recusa iniciar se não conseguir obter um contexto de persistência Firestore. Não é permitido usar o ficheiro local `.apigrade-data/state.json` como fallback de produção, porque o sistema de ficheiros de um serviço efémero pode perder dados após reinícios ou novas instâncias.

A compilação e os testes automatizados não substituem os testes de integração com as credenciais reais e os serviços externos de produção.
