# ApiGrade Payment Gateway

ApiGrade is the payment orchestration layer between Paguei and payment processors.

```text
Paguei (merchant identity, checkout, ledger)
              |
              | signed server-to-server request
              v
ApiGrade Payment Gateway (idempotency, provider selection, retries, webhooks)
              |
              +---- MoMenu adapter (current production adapter)
              |
              +---- future provider adapters (registered and tested separately)
```

Paguei must not call MoMenu or another processor directly. Provider credentials, processor endpoints, provider webhooks, idempotency, and provider failover belong to ApiGrade.

## Production configuration

Set these variables in the **ApiGrade server runtime**, never in browser/client code:

| Variable | Purpose |
| --- | --- |
| `DATABASE_URL` | Neon PostgreSQL connection. Required for production payment persistence. |
| `APIGRADE_ENCRYPTION_KEY` | AES-256-GCM encryption key, at least 32 characters. Required to encrypt callback secrets. |
| `PAYMENT_PROVIDER_CODE` | Primary provider adapter. Currently `momenu`. |
| `MOMENU_API_BASE_URL` | Defaults to `https://api.momenu.online`. |
| `MOMENU_API_KEY` | Production API key issued by the processor. |
| `MOMENU_WEBHOOK_SECRET` | HMAC secret for provider callbacks. |
| `PAYMENT_PROVIDER_FALLBACK_CODE` | Optional second adapter. Leave blank unless that adapter is installed, configured and tested. |
| `APIGRADE_PAGUEI_SERVER_SECRET` | Shared HMAC secret. Must equal Paguei's server-side `APIGRADE_SERVER_SECRET`. |
| `APIGRADE_PAGUEI_APP_ID` | Defaults to `paguei-ao-core`; must match Paguei's request header. |
| `APIGRADE_PAGUEI_ORG_ID` | Defaults to `paguei-ao`; must match Paguei's request header. |

The Paguei HMAC service integration is created automatically on first authenticated request, attached to the active ApiGrade Super Admin, and stored as an integration in the payments category. A valid active Super Admin must already exist in ApiGrade. If an ApiGrade integration API key is preferred instead, create an integration with category `payments` and authenticate with `X-ApiGrade-Key`.

Apply the additive database migration automatically at server startup or manually using the existing migration procedure:

- `drizzle/0002_payment_gateway.sql`

It creates `payment_operations` and `payment_webhook_receipts`. Existing tables and records are not dropped or rewritten.

## API contract

All payment operations are scoped to the authenticated Paguei integration.

### 1. Read-only readiness

`GET /api/v1/payments/health`

This checks Neon reachability and performs a read-only provider authentication probe. It does not create an MCX prompt, reference, order, or charge.

### 2. Create a charge

`POST /api/v1/payments/charges`

Required headers:

- `Idempotency-Key: <stable unique key per payment attempt>`
- Paguei HMAC headers: `X-ApiGrade-App-Id`, `X-ApiGrade-Org-Id`, `X-ApiGrade-Timestamp`, `X-ApiGrade-Signature`

For the HMAC, ApiGrade verifies `hex(HMAC-SHA256(secret, timestamp + "." + rawBody))` using the exact HTTP request body bytes and a five-minute timestamp window.

Example body:

```json
{
  "merchantReferenceId": "mrc_internal_paguei_id",
  "reference": "PG-ORDER-000123",
  "amountAoa": 12500,
  "methodCode": "mcx_express",
  "productName": "Encomenda 123",
  "customerPhone": "923456789",
  "customerName": "Cliente",
  "settlement": {
    "iban": "AO00000000000000000000000",
    "beneficiaryName": "Comerciante Lda",
    "beneficiaryNif": "123456789",
    "merchantDirectAmountAoa": 12000,
    "platformFeeAmountAoa": 500
  },
  "callback": {
    "url": "https://paguei.example/api/payments/apigrade-webhook",
    "secret": "<32+ character shared callback secret>"
  }
}
```

For a bank reference, set `methodCode` to `bank_reference`. The callback object is optional; when supplied, ApiGrade encrypts its secret at rest and signs every callback. The secret is never returned in API responses.

The response includes the normalized payment ID, provider code, provider transaction ID, status, reference/entity, invoice URL and callback delivery state. Provider credentials and raw authentication headers are never returned.

### 3. Check and reconcile status

`GET /api/v1/payments/charges/{paymentId}`

Reads the durable record and, when possible, checks the same provider transaction before changing a pending payment to a final state. The API does not create a new charge during reconciliation.

### 4. Provider webhook

Configure the processor webhook URL as:

`https://<APIGRADE_PUBLIC_HOST>/api/webhooks/providers/momenu`

ApiGrade validates:

- HMAC-SHA256 over `timestamp + "." + rawBody`
- a timestamp within five minutes
- a stable webhook delivery ID (or deterministic payload hash)
- the amount against the stored operation when the provider supplies it

The callback receipt is deduplicated in PostgreSQL. Only after the operation is reconciled does ApiGrade send the normalized event to Paguei. Paguei callbacks are signed with the callback secret supplied when the charge was created. Failed Paguei callbacks enter an automatic retry queue with exponential backoff; payment creation is never repeated.

## Reliability and failover

Available production adapter codes are `momenu` and `appypay`. Select one with `PAYMENT_PROVIDER_CODE`; configure a second with `PAYMENT_PROVIDER_FALLBACK_CODE` only after its credentials and webhook are validated in Sandbox.

- Every charge requires an idempotency key. PostgreSQL enforces uniqueness by integration + key, including across multiple ApiGrade instances.
- A repeated request with the same key and same payload returns the existing operation. A different payload with the same key returns `409 IDEMPOTENCY_CONFLICT`.
- A definitive authentication/configuration rejection before a provider creates a charge may use an explicitly configured fallback adapter.
- HTTP 5xx, throttling, timeouts, malformed responses and other ambiguous outcomes are recorded as `unknown`. ApiGrade **does not** send the charge to a second provider in those cases, because the first processor may already have created it.
- An accepted Multicaixa Express request remains `pending` unless the processor explicitly confirms it as paid. A newly issued bank reference is always `pending`. Only a verified webhook or successful status reconciliation confirms settlement.
- No provider fallback is considered production-ready merely because its code exists. Its credentials, request mapping, status mapping, webhook verification and sandbox tests must pass before it is enabled.

## AppyPay — segundo adaptador de produção

O adaptador AppyPay utiliza a API v2.0, OAuth 2.0 Client Credentials e os métodos GPO e REF.

### Configuração

As credenciais Sandbox e Produção são independentes. Configure-as no runtime do ApiGrade:

Produção:
- `APPYPAY_BASE_URL=https://gwy-api.appypay.co.ao`
- `APPYPAY_TOKEN_URL=https://login.microsoftonline.com/appypay.co.ao/oauth2/token`
- `APPYPAY_RESOURCE_ID=bee57785-7a19-4f1c-9c8d-aa03f2f0e333`
- `APPYPAY_CLIENT_ID`
- `APPYPAY_CLIENT_SECRET`
- `APPYPAY_GPO_API_KEY`
- `APPYPAY_REF_API_KEY`
- `APPYPAY_WEBHOOK_USERNAME`
- `APPYPAY_WEBHOOK_PASSWORD`

Sandbox:
- `APPYPAY_SANDBOX_BASE_URL=https://gwy-api-tst.appypay.co.ao`
- `APPYPAY_SANDBOX_TOKEN_URL=https://login.microsoftonline.com/appypaydev.onmicrosoft.com/oauth2/token`
- `APPYPAY_SANDBOX_RESOURCE_ID=2aed7612-de64-46b5-9e59-1f48f8902d14`
- `APPYPAY_SANDBOX_CLIENT_ID`
- `APPYPAY_SANDBOX_CLIENT_SECRET`
- `APPYPAY_SANDBOX_GPO_API_KEY`
- `APPYPAY_SANDBOX_REF_API_KEY`
- `APPYPAY_SANDBOX_WEBHOOK_USERNAME`
- `APPYPAY_SANDBOX_WEBHOOK_PASSWORD`

A documentação AppyPay apresenta o URL OAuth de Produção na tabela de endpoints como `https://login.microsoftonline.com/appypay.co.ao/oauth2/token`, mas há exemplos mais antigos com outro host. Por isso, `APPYPAY_TOKEN_URL` é configurável: confirme o endpoint indicado no portal/conta de Produção antes de activar o fornecedor. O URL OAuth Sandbox publicado é `https://login.microsoftonline.com/appypaydev.onmicrosoft.com/oauth2/token`.

### Operação

- OAuth Client Credentials gera um Bearer Token, guardado em cache no servidor e renovado antes da expiração.
- GPO envia `paymentMethod=GPO_{API_KEY}` e `paymentInfo.phoneNumber` com 9 dígitos.
- REF envia `paymentMethod=REF_{API_KEY}`, referência numérica de 9 dígitos e vencimento.
- `merchantTransactionId` é determinístico por integração + Idempotency-Key, alfanumérico e limitado a 15 caracteres. Repetir o mesmo pedido reutiliza o mesmo identificador.
- O estado de uma cobrança é consultado por `GET /v2.0/charges/{merchantTransactionId}`.
- A resposta de criação com código `101` significa aceite para processamento, não pagamento liquidado. Apenas o estado final de sucesso (código `100`) permite marcar como pago.
- O adaptador não envia instruções de split bancário à AppyPay porque o contrato público de charge consultado não documenta esses campos. `splitConfirmed` permanece falso; o Paguei não deve anunciar repasse directo AppyPay como activo até esse fluxo estar contratualmente disponível e testado.

### Webhook AppyPay

Configure no Portal AppyPay o URL público:

`https://<APIGRADE_PUBLIC_HOST>/api/webhooks/providers/appy_pay`

Proteja o endpoint com HTTP Basic Authentication e configure o mesmo utilizador e palavra-passe nas variáveis `APPYPAY_WEBHOOK_USERNAME` e `APPYPAY_WEBHOOK_PASSWORD` (ou nas variáveis Sandbox correspondentes). O endpoint valida Basic Auth em tempo constante, deduplica pelo identificador do evento, associa `merchantTransactionId` à operação original, valida o montante e só considera o pagamento liquidado quando `responseStatus.code=100`. A mesma notificação pode chegar mais de uma vez; consulte o estado com GET antes de alterar o registo.

### Testes Sandbox publicados pela AppyPay

- GPO `900000000`: sucesso simulado.
- GPO `900000001`: saldo insuficiente.
- GPO `900000002`: timeout.
- GPO `900000003`: rejeitado pelo cliente.
- Para Referência, criar primeiro a cobrança e depois executar o endpoint Sandbox `/v2.0/mocks/referenceProcessing` com a entidade e o número de referência retornados.

Os testes devem ocorrer apenas no Sandbox. Um timeout não autoriza fallback automático para outro fornecedor: primeiro deve ser consultado o mesmo `merchantTransactionId` para excluir uma cobrança já criada.

## Important separation of responsibilities

- Paguei authenticates the Paguei user/merchant and validates the merchant account against its own Neon database.
- ApiGrade authenticates the Paguei server, persists orchestration/idempotency records, and selects a processor adapter.
- The processor validates its own API key, merchant account, terminal, bank settlement account, domain/origin allowlist and permissions.
- Saving an IBAN or business profile in Paguei does not create or activate a merchant account at the processor.

No live payment should be used as a configuration test. Use the read-only health endpoint and provider Sandbox credentials for functional tests.
