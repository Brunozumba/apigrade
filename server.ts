import 'dotenv/config';
import express from 'express';
import cookieParser from 'cookie-parser';
import path from 'node:path';
import type { HttpMethod } from './src/shared/types.ts';
import { registerAuthRoutes } from './src/server/authRoutes.ts';
import { registerWorkspaceRoutes } from './src/server/workspaceRoutes.ts';
import { registerAdminRoutes } from './src/server/adminRoutes.ts';
import { assertEncryptionKeyReady, decryptSecret, verifyHmacSignature, verifyTokenHash } from './src/server/crypto.ts';
import { dispatchEvent, proxySecondaryApiRequest, runPollingForPrimaryApi } from './src/server/dispatcher.ts';
import { SlidingWindowRateLimiter } from './src/server/engine.ts';
import { store } from './src/server/store.ts';

const PORT = Number(process.env['PORT']) || 3000;
const gatewayRateLimiter = new SlidingWindowRateLimiter();

async function startServer() {
  assertEncryptionKeyReady();
  const app = express();
  app.set('trust proxy', 1);
  app.disable('x-powered-by');

  app.use(cookieParser());
  app.use(
    express.json({
      limit: '1mb',
      verify: (req, _res, buf) => {
        (req as express.Request & { rawBody?: string }).rawBody = buf.toString('utf8');
      },
    })
  );

  // Security headers
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    next();
  });

  // Healthcheck
  app.get('/api/health', (_req, res) => {
    res.json({ status: 'ok', service: 'ApiGrade', timestamp: new Date().toISOString() });
  });

  // LIVE SECONDARY API GATEWAY: /v1/:slug and /v1/:slug/*
  app.all(/^\/v1\/([a-z0-9-]+)(\/.*)?$/i, async (req, res) => {
    const match = req.path.match(/^\/v1\/([a-z0-9-]+)(\/.*)?$/i);
    const slug = match?.[1]?.toLowerCase() ?? '';
    const subPath = match?.[2] ?? '';

    const secondary = store.state.secondaryApis.find((s) => s.slug === slug);
    if (!secondary) {
      res.status(404).json({ error: 'Endpoint secundário ApiGrade não encontrado.' });
      return;
    }
    if (secondary.status !== 'active') {
      res.status(403).json({ error: 'Esta API secundária encontra-se desactivada.' });
      return;
    }

    // Authenticate Secondary API Key (X-ApiGrade-Key or Authorization: Bearer ag_live_...)
    const headerKey =
      (typeof req.headers['x-apigrade-key'] === 'string' && req.headers['x-apigrade-key'].trim()) ||
      (typeof req.headers.authorization === 'string' && req.headers.authorization.startsWith('Bearer ')
        ? req.headers.authorization.slice('Bearer '.length).trim()
        : '');

    if (!headerKey || !verifyTokenHash(headerKey, secondary.apiKeyHash)) {
      res.status(401).json({ error: 'API Key secundária ausente ou inválida.' });
      return;
    }

    // Rate limiting per secondary API
    const rate = gatewayRateLimiter.check(`sec:${secondary.id}`, secondary.rateLimitPerMin, 60_000);
    res.setHeader('X-RateLimit-Limit', String(secondary.rateLimitPerMin));
    res.setHeader('X-RateLimit-Remaining', String(rate.remaining));
    if (!rate.allowed) {
      res.setHeader('Retry-After', String(rate.retryAfterSec));
      res.status(429).json({ error: 'Limite de requisições excedido para esta API secundária.' });
      return;
    }

    const method = req.method.toUpperCase() as HttpMethod;
    if (!secondary.allowedMethods.includes(method)) {
      res.status(405).json({ error: `Método HTTP ${method} não autorizado neste endpoint secundário.` });
      return;
    }

    const primary = store.state.primaryApis.find((p) => p.id === secondary.primaryApiId);
    if (!primary || primary.status !== 'active') {
      res.status(503).json({ error: 'A API principal de origem encontra-se suspensa ou indisponível.' });
      return;
    }

    const queryParams: Record<string, string> = {};
    for (const [k, v] of Object.entries(req.query)) {
      if (typeof v === 'string') queryParams[k] = v;
    }
    const incomingHeaders: Record<string, string> = {};
    for (const [k, v] of Object.entries(req.headers)) {
      if (typeof v === 'string') incomingHeaders[k] = v;
    }

    const rawBody = (req as express.Request & { rawBody?: string }).rawBody ?? '';
    const proxied = await proxySecondaryApiRequest({
      secondary,
      primary,
      method,
      subPath,
      queryParams,
      bodyString: method === 'GET' ? '' : rawBody,
      incomingHeaders,
    });

    res.setHeader('X-ApiGrade-Endpoint', secondary.slug);
    res.setHeader('X-ApiGrade-Latency-Ms', String(proxied.latencyMs));
    res.status(proxied.status);
    try {
      const parsed = JSON.parse(proxied.body);
      res.json(parsed);
    } catch {
      res.send(proxied.body);
    }
  });

  // LIVE INBOUND WEBHOOK RECEIVER (Branded /webhooks/:slug + Legacy /api/webhooks/ingest/:token)
  const handleWebhookIngest = async (req: express.Request, res: express.Response) => {
    const token = String(req.params.ingestToken ?? '').trim();
    const normalizedToken = token.toLowerCase();
    const rawBody = (req as express.Request & { rawBody?: string }).rawBody ?? JSON.stringify(req.body ?? {});

    const primary = store.state.primaryApis.find((p) => p.inboundWebhookToken === token);
    const secondary = store.state.secondaryApis.find((s) => s.webhookIngestToken === token);
    const webhook = store.state.webhooks.find(
      (w) =>
        w.slug === normalizedToken ||
        w.ingestToken === token ||
        w.ingestToken === normalizedToken
    );

    const ownerId = primary?.ownerId ?? secondary?.ownerId ?? webhook?.ownerId;
    if (!ownerId) {
      res.status(404).json({ error: 'Endpoint de Webhook não encontrado.' });
      return;
    }

    if (webhook && webhook.status !== 'active') {
      res.status(403).json({ error: 'Este Webhook encontra-se desactivado.' });
      return;
    }

    // Mandatory signature / token verification based on endpoint configuration
    const sigHeader = typeof req.headers['x-apigrade-signature'] === 'string' ? req.headers['x-apigrade-signature'].trim() : '';
    const authHeader = typeof req.headers.authorization === 'string' ? req.headers.authorization.trim() : '';

    if (primary?.webhookSigningSecretEncrypted) {
      let secret: string;
      try {
        secret = decryptSecret(primary.webhookSigningSecretEncrypted);
      } catch {
        res.status(503).json({
          error:
            'O segredo de assinatura HMAC deste endpoint precisa de ser reintroduzido no painel ApiGrade antes de receber webhooks assinados.',
          code: 'WEBHOOK_SECRET_REENTRY_REQUIRED',
        });
        return;
      }
      if (!sigHeader) {
        res.status(401).json({ error: 'Assinatura HMAC obrigatória em falta (cabeçalho X-ApiGrade-Signature).' });
        return;
      }
      const check = verifyHmacSignature(secret, rawBody, sigHeader);
      if (!check.valid) {
        res.status(401).json({ error: check.reason ?? 'Assinatura HMAC inválida.' });
        return;
      }
    } else if (webhook && webhook.signingSecretEncrypted && webhook.authType === 'hmac') {
      let secret: string;
      try {
        secret = decryptSecret(webhook.signingSecretEncrypted);
      } catch {
        res.status(503).json({
          error:
            'O segredo de assinatura HMAC deste webhook precisa de ser reintroduzido no painel ApiGrade.',
          code: 'WEBHOOK_SECRET_REENTRY_REQUIRED',
        });
        return;
      }
      if (!sigHeader) {
        res.status(401).json({ error: 'Assinatura HMAC obrigatória em falta (cabeçalho X-ApiGrade-Signature).' });
        return;
      }
      const check = verifyHmacSignature(secret, rawBody, sigHeader);
      if (!check.valid) {
        res.status(401).json({ error: check.reason ?? 'Assinatura HMAC inválida.' });
        return;
      }
    } else if (webhook && webhook.signingSecretEncrypted && webhook.authType === 'bearer') {
      let secret: string;
      try {
        secret = decryptSecret(webhook.signingSecretEncrypted);
      } catch {
        res.status(503).json({
          error: 'O token Bearer deste webhook precisa de ser reintroduzido no painel ApiGrade.',
          code: 'WEBHOOK_SECRET_REENTRY_REQUIRED',
        });
        return;
      }
      const provided = authHeader.startsWith('Bearer ') ? authHeader.slice('Bearer '.length).trim() : '';
      if (!provided || provided !== secret) {
        res.status(401).json({ error: 'Token Bearer ausente ou inválido.' });
        return;
      }
    }

    const eventName =
      (typeof req.headers['x-apigrade-event'] === 'string' && req.headers['x-apigrade-event'].trim()) ||
      (typeof req.body?.event === 'string' && req.body.event.trim()) ||
      primary?.pollingEventName ||
      webhook?.subscribedEvents.find((e) => e !== '*') ||
      'webhook.received';
    const idempotencyKey =
      (typeof req.headers['x-apigrade-idempotency-key'] === 'string' && req.headers['x-apigrade-idempotency-key']) ||
      undefined;

    const payload =
      req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : { raw: rawBody };

    const result = await dispatchEvent({
      ownerId,
      eventName,
      payload,
      sourceType: 'webhook_ingest',
      sourceId: primary?.id ?? secondary?.id ?? webhook?.id ?? token,
      idempotencyKey,
      secondaryApiId: secondary?.id ?? null,
      sourceWebhookId: webhook?.id ?? null,
    });

    res.status(202).json({
      received: true,
      event: eventName,
      idempotencyKey: result.idempotencyKey,
      deduplicated: result.deduplicated,
      matchedWebhooks: result.matchedWebhooks,
      dispatchedDeliveries: result.deliveries.length,
    });
  };

  app.post('/webhooks/:ingestToken', handleWebhookIngest);
  app.post('/api/webhooks/ingest/:ingestToken', handleWebhookIngest);

  // Register Application API Routes
  registerAuthRoutes(app);
  registerWorkspaceRoutes(app);
  registerAdminRoutes(app);

  // Background Polling Worker (checks eligible primary APIs every 30s)
  setInterval(() => {
    const now = Date.now();
    for (const primary of store.state.primaryApis) {
      if (!primary.pollingEnabled || primary.status !== 'active' || primary.pollingIntervalSec <= 0) {
        continue;
      }
      const lastMs = primary.lastPolledAt ? Date.parse(primary.lastPolledAt) : 0;
      if (now - lastMs >= primary.pollingIntervalSec * 1000) {
        void runPollingForPrimaryApi(primary);
      }
    }
  }, 30_000).unref();

  // Frontend Serving (Vite middleware in dev, dist/ in production)
  if (process.env['NODE_ENV'] !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get(/^\/(?!api\/|v1\/|webhooks\/).*/, (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`ApiGrade server running on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Fatal server startup error:', err);
  process.exit(1);
});
