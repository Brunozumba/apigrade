# Publicação automática e sincronização do ApiGrade

## Princípio de funcionamento

O GitHub é a origem do código. Cada push aceite na branch `main` executa a CI. Apenas quando todos os jobs da CI terminam com sucesso é iniciado o workflow de publicação. O workflow publica exactamente o SHA testado e confirma o SHA que o serviço está a servir.

A publicação do frontend e do backend é feita no mesmo contentor Cloud Run, construído pelo `cloudbuild.yaml`. Assim, a aplicação web deixa de depender de uma operação de sincronização manual no separador GitHub do Google AI Studio.

O Google AI Studio também suporta sincronização bidireccional com GitHub, mas a documentação oficial descreve a acção de obter alterações externas como uma operação de sincronização no painel GitHub do AI Studio. Por isso, para eliminar esse passo manual, a versão pública deve estar servida pelo Cloud Run actualizado pelo workflow automático.

## Workflow

1. Push na branch `main`.
2. `ApiGrade CI` executa TypeScript, testes, verificações SQL, segurança e build Docker.
3. `ApiGrade Automatic Production Deployment` só avança após sucesso da CI do evento `push` em `main`.
4. GitHub autentica no Google Cloud através de Workload Identity Federation (OIDC).
5. Cloud Build constrói o frontend com o SHA da versão, constrói o backend, publica a imagem no Artifact Registry e actualiza o Cloud Run.
6. O deploy actualiza `GIT_SHA` no serviço.
7. O workflow consulta `/api/version` e `/api/health/ready`. Só dá o deploy como validado se o SHA servido for exactamente o SHA testado e a aplicação estiver pronta.

## Configuração única obrigatória

É necessário ligar o GitHub ao projecto Google Cloud que já aloja o ApiGrade. Esta ligação não pode ser criada apenas pelo código do repositório, porque requer permissões e identificadores IAM do projecto.

Em **GitHub → Settings → Secrets and variables → Actions → Variables**, configurar:

- `GCP_PROJECT_ID`: ID do projecto Google Cloud onde já existe o serviço de produção.
- `GCP_WORKLOAD_IDENTITY_PROVIDER`: identificador completo do provider Workload Identity Federation.
- `GCP_SERVICE_ACCOUNT`: endereço da conta de serviço que o GitHub pode representar.

Variáveis opcionais:

- `GCP_REGION`: região do serviço, predefinição `europe-west2`.
- `GCP_RUN_SERVICE`: nome exacto do serviço Cloud Run existente, predefinição `apigrade`.
- `GCP_ARTIFACT_REPOSITORY`: repositório Artifact Registry existente, predefinição `apigrade`.
- `GCP_PUBLIC_APP_URL`: domínio público efectivamente usado pelos utilizadores, predefinição `https://apigrade.ai.studio`.

A configuração WIF deve confiar apenas no repositório `Brunozumba/apigrade` e, idealmente, apenas na branch `main`. A conta de serviço precisa de permissão para iniciar Cloud Builds. A identidade do Cloud Build necessita de permissões para escrever no Artifact Registry, publicar no Cloud Run e utilizar a identidade de runtime. A identidade de runtime necessita de leitura dos segredos abaixo.

Não foi criada uma chave JSON de service account nem foi guardado qualquer segredo no GitHub.

## APIs e recursos Google Cloud necessários

No projecto existente, confirmar que estão activas as APIs Cloud Build, Cloud Run, Artifact Registry, Secret Manager e IAM Credentials. Confirmar também que o repositório Artifact Registry e o serviço Cloud Run já existem.

O workflow não cria um novo projecto, não altera o plano, não activa facturação e não aumenta limites pagos. Cloud Build, Artifact Registry e Cloud Run podem gerar custos conforme a utilização e a facturação já configurada no projecto. Não executar publicação automática até os identificadores e permissões apontarem para o serviço de produção correcto.

## Segredos de runtime esperados

O `cloudbuild.yaml` referencia estes segredos no Secret Manager:

- `apigrade-database-url`
- `apigrade-encryption-key`
- `apigrade-better-auth-secret`
- `apigrade-cron-secret`

A chave de encriptação deve ser persistente, ter pelo menos 32 caracteres e ser a mesma chave que já cifra as credenciais existentes. **Não a substituir nem rodar sem um plano de migração**, porque as credenciais cifradas com a chave anterior podem deixar de ser lidas.

A base de dados deve ser a mesma instância Neon de produção. As migrações de produção devem ser aplicadas separadamente e de forma controlada; o workflow de deploy não executa `drizzle-kit push --force` em produção.

## Domínio público Google AI Studio

O Google AI Studio permite publicar uma aplicação com um URL `.ai.studio` e executá-la no Cloud Run. Para que esse mesmo URL passe a servir as alterações automáticas deste repositório, o URL público tem de estar associado ao mesmo serviço Cloud Run indicado por `GCP_RUN_SERVICE`, na região `GCP_REGION`.

Se o URL `.ai.studio` estiver associado a outro serviço Cloud Run, ou se o AI Studio estiver a servir uma revisão independente, publicar o serviço `apigrade` não altera esse URL. Nesse caso é necessário identificar o serviço Cloud Run exacto associado ao domínio publicado e configurar `GCP_RUN_SERVICE` para esse serviço; não se deve criar um segundo serviço e presumir que o domínio muda sozinho.

O domínio público também deve estar configurado nas variáveis de runtime `APP_URL`, `API_BASE_URL` e `PUBLIC_WEBHOOK_ORIGIN` para que os links e callbacks apontem para o endereço correcto.

## Actualização automática do navegador

Cada build cria `build-version.json` e coloca o identificador do commit no bundle e no Service Worker. Os separadores abertos verificam a versão de 60 em 60 segundos e quando regressam ao foco. Quando a versão remota difere, o Service Worker novo é instalado, activado e a página recarrega automaticamente.

O servidor entrega `index.html`, `sw.js` e `build-version.json` sem cache persistente. Os ficheiros estáticos versionados podem manter cache longa sem servir código antigo.

## Endpoints de diagnóstico

- `GET /api/version`: SHA da versão, revisão Cloud Run e instante de compilação.
- `GET /api/health/live`: confirma que o processo está vivo.
- `GET /api/health/ready`: confirma Neon, persistência e chave de encriptação em produção.

A publicação só é considerada concluída quando o SHA de `/api/version` coincide com o commit testado e `/api/health/ready` devolve HTTP 200.

## Segurança e rollback

Não publicar commits que não passaram na CI. A publicação acontece apenas a partir da branch principal. O Cloud Run mantém revisões anteriores; em caso de falha, reverter o tráfego para a última revisão saudável. Não apagar nem substituir segredos existentes como parte do deploy.
