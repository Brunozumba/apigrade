import crypto from 'node:crypto';
import type { Express, Request, Response, NextFunction } from 'express';
import {
  createGatewayPayment,
  findGatewayPaymentByIdempotency,
  PaymentGatewayError,
  probePaymentGatewayHealth,
  processProviderWebhook,
  reconcileGatewayPayment,
} from './paymentGateway.ts';
import { requireIntegrationApiKey, type PublicApiRequest } from './integrationRoutes.ts';
import { store, type IntegrationInternal } from './store.ts';

function jsonObject(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
}
function text(value: unknown): string {
  return typeof value === 'string' || typeof value === 'number' ? String(value).trim() : '';
}
function idempotencyKey(req: Request): string {
  const fromHeader = req.headers['idempotency-key'] || req.headers['x-apigrade-idempotency-key'];
  if (Array.isArray(fromHeader)) return String(fromHeader[0] ?? '').trim();
  return String(fromHeader ?? '').trim();
}
function isPagueiPaymentIntegration(integration: IntegrationInternal): boolean {
  return integration.category.toLowerCase() === 'payments' ||
    integration.tags.some((tag) => ['paguei', 'payment-gateway', 'payments'].includes(tag.toLowerCase()));
}
function requirePaymentIntegration(req: PublicApiRequest, res: Response): IntegrationInternal | null {
  const integration = req.integration;
  if (!integration) {
    res.status(401).json({ ok: false, error: 'INTEGRATION_AUTH_REQUIRED' });
    return null;
  }
  if (!isPagueiPaymentIntegration(integration)) {
    res.status(403).json({
      ok: false,
      error: 'PAYMENTS_SCOPE_REQUIRED',
      message: 'Esta API key não pertence a uma integração categorizada como Pagamentos.',
    });
    return null;
  }
  return integration;
}
function headerText(req: Request, name: string): string {
  const value = req.headers[name.toLowerCase()];
  return Array.isArray(value) ? String(value[0] ?? '').trim() : String(value ?? '').trim();
}
function requestRawBody(req: Request): string {
  const raw = (req as Request & { rawBody?: string }).rawBody;
  if (typeof raw === 'string') return raw;
  return req.method === 'GET' || req.method === 'HEAD' ? '' : JSON.stringify(req.body ?? {});
}
export function verifyPagueiServerRequest(req: Request): boolean {
  const secret = (process.env.APIGRADE_PAGUEI_SERVER_SECRET || '').trim();
  if (secret.length < 32) return false;
  const appId = (process.env.APIGRADE_PAGUEI_APP_ID || 'paguei-ao-core').trim();
  const orgId = (process.env.APIGRADE_PAGUEI_ORG_ID || 'paguei-ao').trim();
  if (headerText(req, 'x-apigrade-app-id') !== appId || headerText(req, 'x-apigrade-org-id') !== orgId) return false;
  const timestamp = headerText(req, 'x-apigrade-timestamp');
  const signature = headerText(req, 'x-apigrade-signature').replace(/^sha256=/i, '').toLowerCase();
  if (!timestamp || !/^[a-f0-9]{64}$/.test(signature)) return false;
  const numeric = Number(timestamp);
  const timestampMs = Number.isFinite(numeric) ? (numeric > 1e12 ? numeric : numeric * 1000) : Date.parse(timestamp);
  if (!Number.isFinite(timestampMs) || Math.abs(Date.now() - timestampMs) > 300000) return false;
  const expected = crypto.createHmac('sha256', secret).update(`${timestamp}.${requestRawBody(req)}`).digest();
  const received = Buffer.from(signature, 'hex');
  return received.length === expected.length && crypto.timingSafeEqual(received, expected);
}

async function ensurePagueiSystemIntegration(): Promise<IntegrationInternal> {
  store.ensureIntegrationCollections();
  const existing = (store.state.integrations ?? []).find((item) => item.slug === 'paguei-core' || item.id === 'int_paguei_core');
  if (existing) {
    if (existing.status !== 'active' || existing.category !== 'payments') {
      throw new Error('PAGUEI_SYSTEM_INTEGRATION_SUSPENDED');
    }
    return existing;
  }
  const owner = store.state.users.find((user) => user.role === 'super_admin' && user.status === 'active');
  if (!owner) throw new Error('APIGRADE_SUPER_ADMIN_NOT_PROVISIONED');
  const now = new Date().toISOString();
  const integration: IntegrationInternal = {
    id: 'int_paguei_core',
    ownerId: owner.id,
    slug: 'paguei-core',
    name: 'Paguei Payment Core',
    color: '#059669',
    logoUrl: null,
    description: 'Ligação servidor-servidor provisionada automaticamente para o motor de pagamentos Paguei.',
    category: 'payments',
    environment: 'production',
    environmentId: 'env_production_paguei_core',
    mainUrl: '',
    domain: '',
    status: 'active',
    tags: ['paguei', 'payment-gateway', 'system'],
    apiKeyHash: '',
    apiKeyPrefix: 'hmac-service',
    inboundWebhookToken: '',
    securityConfig: {
      enforceHttps: true,
      verifyHmacTimestamp: true,
      timestampToleranceSec: 300,
      allowExternalCredentials: false,
      allowGeneratedCredentials: false,
      idempotencyWindowHours: 24,
      maxHops: 1,
      rateLimitPerMin: 600,
      ipAllowlist: [],
    },
    lastActivityAt: now,
    createdAt: now,
    updatedAt: now,
  };
  store.state.integrations!.unshift(integration);
  store.schedulePersist();
  await store.flush();
  return integration;
}

function requirePaymentServiceAuth(req: PublicApiRequest, res: Response, next: NextFunction): void {
  const apiKey = headerText(req, 'x-apigrade-key') || headerText(req, 'x-api-key') ||
    (/^Bearer\s+/i.test(headerText(req, 'authorization')) ? headerText(req, 'authorization').slice(7).trim() : '');
  if (apiKey) {
    requireIntegrationApiKey(req, res, next);
    return;
  }
  if (!verifyPagueiServerRequest(req)) {
    res.status(401).json({
      ok: false,
      error: 'PAYMENT_SERVICE_AUTH_FAILED',
      message: 'Autenticação servidor-servidor inválida. Verifique a assinatura HMAC, a aplicação e a janela temporal.',
    });
    return;
  }
  void ensurePagueiSystemIntegration().then((integration) => {
    req.integration = integration;
    next();
  }).catch(() => {
    res.status(503).json({
      ok: false,
      error: 'PAGUEI_INTEGRATION_PROVISIONING_FAILED',
      message: 'Não foi possível provisionar a integração Paguei. Confirme que existe um Super Admin activo no APIGrade.',
    });
  });
}

function sendPaymentError(res: Response, error: unknown): void {
  if (error instanceof PaymentGatewayError) {
    res.status(error.statusCode).json({ ok: false, error: error.code, message: error.message });
    return;
  }
  res.status(500).json({ ok: false, error: 'PAYMENT_ENGINE_ERROR', message: 'O motor de pagamentos não conseguiu concluir a operação.' });
}

export function registerPaymentRoutes(app: Express): void {
  // Read-only health/authentication probe. Never sends a real payment or MCX push.
  app.get('/api/v1/payments/health', requirePaymentServiceAuth, async (req: PublicApiRequest, res: Response) => {
    const integration = requirePaymentIntegration(req, res);
    if (!integration) return;
    try {
      const requestedEnvironment = String(req.query.environment || 'production');
      const environment = requestedEnvironment === 'test' ? 'test' : 'production';
      const health = await probePaymentGatewayHealth(environment);
      res.status(health.ready ? 200 : 503).json({
        ...health,
        integration: { id: integration.id, slug: integration.slug, category: integration.category },
      });
    } catch {
      res.status(503).json({ ok: false, ready: false, error: 'PAYMENT_HEALTH_CHECK_FAILED' });
    }
  });

  // Normalized charge endpoint used by Paguei; provider-specific details never leak upstream.
  app.post('/api/v1/payments/charges', requirePaymentServiceAuth, async (req: PublicApiRequest, res: Response) => {
    const integration = requirePaymentIntegration(req, res);
    if (!integration) return;
    const body = jsonObject(req.body);
    const amountAoa = Number(body.amountAoa ?? body.amount);
    const methodRaw = text(body.methodCode || body.method);
    const methodCode = methodRaw === 'bank_reference' || methodRaw === 'reference'
      ? 'bank_reference' as const
      : methodRaw === 'mcx_express' || methodRaw === 'mcx'
        ? 'mcx_express' as const
        : null;
    const key = idempotencyKey(req) || text(body.idempotencyKey);
    const callback = jsonObject(body.callback);
    const settlement = jsonObject(body.settlement);
    const requestedEnvironment = body.environment === undefined
      ? (integration.environment === 'test' ? 'test' : 'production')
      : body.environment === 'test'
        ? 'test'
        : body.environment === 'production'
          ? 'production'
          : null;
    if (!requestedEnvironment) {
      res.status(400).json({ ok: false, error: 'INVALID_ENVIRONMENT', message: 'environment deve ser production ou test.' });
      return;
    }
    if (integration.environment === 'test' && requestedEnvironment === 'production') {
      res.status(403).json({ ok: false, error: 'PRODUCTION_ENVIRONMENT_NOT_ALLOWED', message: 'Uma integração Sandbox não pode iniciar pagamentos em Produção.' });
      return;
    }
    if (!Number.isSafeInteger(Math.round(amountAoa)) || !Number.isFinite(amountAoa) || amountAoa < 100) {
      res.status(400).json({ ok: false, error: 'INVALID_AMOUNT', message: 'O montante AOA deve ser um número inteiro superior a zero.' });
      return;
    }
    if (!methodCode) {
      res.status(400).json({ ok: false, error: 'INVALID_METHOD', message: 'methodCode deve ser mcx_express ou bank_reference.' });
      return;
    }
    if (!key || key.length > 200) {
      res.status(400).json({ ok: false, error: 'IDEMPOTENCY_KEY_REQUIRED', message: 'Envie Idempotency-Key para impedir cobranças duplicadas.' });
      return;
    }
    try {
      const result = await createGatewayPayment({
        integrationId: integration.id,
        ownerId: integration.ownerId,
        environment: requestedEnvironment,
        idempotencyKey: key,
        merchantReferenceId: text(body.merchantReferenceId || body.merchantId),
        reference: text(body.reference || body.externalReference) || undefined,
        amountAoa,
        methodCode,
        productName: text(body.productName || body.description),
        customerPhone: text(body.customerPhone || body.phoneNumber || body.phone),
        customerName: text(body.customerName) || undefined,
        customerNif: text(body.customerNif || body.nif) || undefined,
        settlement: Object.keys(settlement).length ? {
          iban: text(settlement.iban),
          beneficiaryName: text(settlement.beneficiaryName),
          beneficiaryNif: text(settlement.beneficiaryNif),
          merchantDirectAmountAoa: Number(settlement.merchantDirectAmountAoa),
          platformFeeAmountAoa: Number(settlement.platformFeeAmountAoa),
        } : undefined,
        callbackUrl: text(callback.url) || undefined,
        callbackSecret: text(callback.secret) || undefined,
      });
      res.status(result.httpStatus).json({ ok: true, ...result });
    } catch (error) {
      sendPaymentError(res, error);
    }
  });

  // Resolve an ambiguous POST outcome using the same durable idempotency key.
  // This is read-only and never creates or retries a charge.
  app.get('/api/v1/payments/by-idempotency/:idempotencyKey', requirePaymentServiceAuth, async (req: PublicApiRequest, res: Response) => {
    const integration = requirePaymentIntegration(req, res);
    if (!integration) return;
    const key = String(req.params.idempotencyKey || '');
    if (!key || key.length > 200) {
      res.status(400).json({ ok: false, error: 'IDEMPOTENCY_KEY_INVALID' });
      return;
    }
    try {
      const payment = await findGatewayPaymentByIdempotency(integration.id, key);
      if (!payment) {
        res.status(404).json({ ok: false, error: 'PAYMENT_NOT_FOUND_FOR_IDEMPOTENCY_KEY' });
        return;
      }
      res.status(200).json({ ok: true, payment });
    } catch (error) {
      sendPaymentError(res, error);
    }
  });

  app.get('/api/v1/payments/charges/:paymentId', requirePaymentServiceAuth, async (req: PublicApiRequest, res: Response) => {
    const integration = requirePaymentIntegration(req, res);
    if (!integration) return;
    try {
      const payment = await reconcileGatewayPayment(integration.id, String(req.params.paymentId));
      res.status(200).json({ ok: true, payment });
    } catch (error) {
      sendPaymentError(res, error);
    }
  });

  // Provider callbacks are authenticated with the provider's own HMAC secret.
  // Raw request bytes are captured by server.ts before JSON parsing.
  app.post('/api/webhooks/providers/:providerCode', async (req: Request, res: Response) => {
    const rawBody = (req as Request & { rawBody?: string }).rawBody ?? JSON.stringify(req.body ?? {});
    const headers = req.headers as Record<string, string | string[] | undefined>;
    try {
      const result = await processProviderWebhook(String(req.params.providerCode), headers, rawBody);
      res.status(200).json({ ok: true, ...result });
    } catch (error) {
      if (error instanceof PaymentGatewayError) {
        res.status(error.statusCode).json({ ok: false, error: error.code, message: error.message });
        return;
      }
      res.status(500).json({ ok: false, error: 'PAYMENT_WEBHOOK_PROCESSING_FAILED' });
    }
  });
}
