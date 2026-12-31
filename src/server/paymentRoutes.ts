import type { Express, Request, Response } from 'express';
import {
  createGatewayPayment,
  PaymentGatewayError,
  probePaymentGatewayHealth,
  processProviderWebhook,
  reconcileGatewayPayment,
} from './paymentGateway.ts';
import { requireIntegrationApiKey, type PublicApiRequest } from './integrationRoutes.ts';
import type { IntegrationInternal } from './store.ts';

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
function sendPaymentError(res: Response, error: unknown): void {
  if (error instanceof PaymentGatewayError) {
    res.status(error.statusCode).json({ ok: false, error: error.code, message: error.message });
    return;
  }
  res.status(500).json({ ok: false, error: 'PAYMENT_ENGINE_ERROR', message: 'O motor de pagamentos não conseguiu concluir a operação.' });
}

export function registerPaymentRoutes(app: Express): void {
  // Read-only health/authentication probe. Never sends a real payment or MCX push.
  app.get('/api/v1/payments/health', requireIntegrationApiKey, async (req: PublicApiRequest, res: Response) => {
    const integration = requirePaymentIntegration(req, res);
    if (!integration) return;
    try {
      const health = await probePaymentGatewayHealth();
      res.status(health.ready ? 200 : 503).json({
        ...health,
        integration: { id: integration.id, slug: integration.slug, category: integration.category },
      });
    } catch {
      res.status(503).json({ ok: false, ready: false, error: 'PAYMENT_HEALTH_CHECK_FAILED' });
    }
  });

  // Normalized charge endpoint used by Paguei; provider-specific details never leak upstream.
  app.post('/api/v1/payments/charges', requireIntegrationApiKey, async (req: PublicApiRequest, res: Response) => {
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
        environment: integration.environment === 'production' ? 'production' : 'test',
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

  app.get('/api/v1/payments/charges/:paymentId', requireIntegrationApiKey, async (req: PublicApiRequest, res: Response) => {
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
