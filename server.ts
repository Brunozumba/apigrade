import 'dotenv/config';
import crypto from 'node:crypto';
import express from 'express';
import cookieParser from 'cookie-parser';
import path from 'node:path';
import type { HttpMethod } from './src/shared/types.ts';
import { registerAuthRoutes } from './src/server/authRoutes.ts';
import { registerWorkspaceRoutes } from './src/server/workspaceRoutes.ts';
import { registerAdminRoutes } from './src/server/adminRoutes.ts';
import { assertEncryptionKeyReady, decryptSecret, verifyHmacSignature, verifyTokenHash } from './src/server/crypto.ts';
import {
  dispatchEvent,
  processCronTick,
  proxySecondaryApiRequest,
  runPollingForPrimaryApi,
} from './src/server/dispatcher.ts';
import { SlidingWindowRateLimiter } from './src/server/engine.ts';
import { verifyCronSecret } from './src/server/firestoreAdapter.ts';
import { store } from './src/server/store.ts';

const PORT = Number(process.env['PORT']) || 3000;
const gatewayRateLimiter = new SlidingWindowRateLimiter();

function getAllowedOrigins(): Set<string> {
  const defaults = [
    'https://apigrade-001.web.app',
    'https://apigrade-001.firebaseapp.com',
  ];
  const configured = (process.env['ALLOWED_ORIGINS'] ?? '')
    .split(',')
    .map((s) => s.trim().replace(/\/+$/, ''))
    .filter(Boolean);
  const appUrl = (process.env['APP_URL'] ?? '').trim().replace(/\/+$/, '');
  const all = [...defaults, ...configured];
  if (appUrl && /^https?:\/\//i.test(appUrl) && !appUrl.includes('MY_APP_URL')) {
    all.push(appUrl);
  }
  return new Set(all);
}

async function startServer() {
  assertEncryptionKeyReady();
  await store.init();
  const app = express();
  app.set('trust proxy', 1);
  app.disable('x-powered-by');

  const allowedOrigins = getAllowedOrigins();

  // Strict CORS for Firebase Hosting -> Render Free cross-origin requests
  app.use((req, res, next) => {
    const origin = typeof req.headers.origin === 'string' ? req.headers.origin.replace(/\/+$/, '') : '';
    if (origin && (allowedOrigins.has(origin) || process.env['NODE_ENV'] !== 'production')) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Credentials', 'true');
      res.setHeader('Access-Control-Allow-Methods', 'GET,HEAD,POST,PUT,PATCH,DELETE,OPTIONS,PROPFIND,PROPPATCH,MKCOL,COPY,MOVE,LOCK,UNLOCK,SEARCH,REPORT,PURGE');
      res.setHeader(
        'Access-Control-Allow-Headers',
        'Content-Type,Authorization,X-Requested-With,X-ApiGrade-Key,X-ApiGrade-Event,X-ApiGrade-Signature,X-ApiGrade-Idempotency-Key,X-Webhook-Id,X-Webhook-Signature,X-Webhook-Timestamp,X-Webhook-Redelivery,X-Hub-Signature-256,X-MoMenu-Signature,X-Signature,X-Event-Name,X-Event-Type,X-Event-Id,X-Delivery-Id,Idempotency-Key,X-Cron-Secret'
      );
      if (req.method === 'OPTIONS') {
        res.status(204).end();
        return;
      }
    }
    next();
  });

  app.use(cookieParser());
  app.use(express.text({ type: ['text/*', 'application/xml', 'application/*+xml', 'application/x-www-form-urlencoded'], limit: '1mb', verify: (req, _res, buf) => { (req as express.Request & { rawBody?: string }).rawBody = buf.toString('utf8'); } }));
  app.use(
    express.json({
      type: ['application/json', 'application/*+json'],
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

  // Privacy-conscious page-view analytics: no raw IP, query string or cookies are stored.
  app.use((req, _res, next) => {
    if (req.method === 'GET' && !req.path.startsWith('/api/') && !/\\.(?:js|css|png|jpe?g|svg|ico|woff2?|map)$/i.test(req.path) && String(req.headers.accept || '').includes('text/html')) {
      const visitorHash = crypto.createHash('sha256').update(`${process.env['ANALYTICS_SALT'] || 'apigrade-analytics-v1'}:${req.ip}:${req.headers['user-agent'] || ''}`).digest('hex');
      store.state.pageViews.unshift({ id: `pv_${crypto.randomBytes(6).toString('hex')}`, path: req.path.slice(0,300), visitorHash, referrer: String(req.headers.referer || '').slice(0,500), userAgent: String(req.headers['user-agent'] || '').slice(0,300), createdAt: new Date().toISOString() });
      if (store.state.pageViews.length > 10000) store.state.pageViews.length = 10000;
      store.save();
    }
    next();
  });

  // Healthcheck (used by Render Free health check & uptime probes)
  app.get('/api/health', (_req, res) => {
    const persistence = store.getPersistenceStatus();
    res.json({
      status: 'ok',
      service: 'ApiGrade',
      persistence: persistence.mode,
      timestamp: new Date().toISOString(),
    });
  });

  // Authenticated Cron Tick Endpoint (triggered by cron-job.org / Cloudflare Workers Cron — zero cost)
  app.post('/api/internal/cron-tick', async (req, res) => {
    const expectedSecret = process.env['CRON_SECRET']?.trim() ?? '';
    if (!expectedSecret || expectedSecret.length < 16) {
      res.status(503).json({
        error: 'CRON_SECRET não configurado no servidor (mínimo 16 caracteres).',
      });
      return;
    }
    const provided =
      typeof req.headers['x-cron-secret'] === 'string' ? req.headers['x-cron-secret'] : undefined;
    if (!verifyCronSecret(provided, expectedSecret)) {
      res.status(401).json({ error: 'Cabeçalho X-Cron-Secret ausente ou inválido.' });
      return;
    }
    const summary = await processCronTick();
    await store.flush();
    res.json({ ok: true, summary });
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

    // Per-webhook rate limit protection
    const whRateKey = webhook ? `wh:${webhook.id}` : `wh_tok:${normalizedToken}`;
    const whRate = gatewayRateLimiter.check(whRateKey, 120, 60_000);
    res.setHeader('X-RateLimit-Limit', '120');
    res.setHeader('X-RateLimit-Remaining', String(whRate.remaining));
    if (!whRate.allowed) {
      res.setHeader('Retry-After', String(whRate.retryAfterSec));
      res.status(429).json({ error: 'Limite de requisições excedido para este Webhook.' });
      return;
    }

    // Mandatory signature / token verification based on endpoint configuration
    const sigHeader =
      (typeof req.headers['x-apigrade-signature'] === 'string' && req.headers['x-apigrade-signature'].trim()) ||
      (typeof req.headers['x-webhook-signature'] === 'string' && req.headers['x-webhook-signature'].trim()) ||
      (typeof req.headers['x-hub-signature-256'] === 'string' && req.headers['x-hub-signature-256'].trim()) ||
      (typeof req.headers['x-signature'] === 'string' && req.headers['x-signature'].trim()) ||
      (typeof req.headers['x-momenu-signature'] === 'string' && req.headers['x-momenu-signature'].trim()) ||
      '';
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
      const check = verifyHmacSignature(secret, rawBody, sigHeader, 300, Math.floor(Date.now() / 1000), typeof req.headers['x-webhook-timestamp'] === 'string' ? req.headers['x-webhook-timestamp'] : undefined);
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
    } else if (webhook && webhook.signingSecretEncrypted && webhook.authType === 'basic') {
      let secret: string;
      try {
        secret = decryptSecret(webhook.signingSecretEncrypted);
      } catch {
        res.status(503).json({ error: 'As credenciais Basic Auth deste webhook precisam de ser reintroduzidas.', code: 'WEBHOOK_SECRET_REENTRY_REQUIRED' });
        return;
      }
      const provided = authHeader.startsWith('Basic ') ? authHeader.slice('Basic '.length).trim() : '';
      const expected = Buffer.from(secret, 'utf8').toString('base64');
      const providedBuf = Buffer.from(provided, 'utf8');
      const expectedBuf = Buffer.from(expected, 'utf8');
      if (!providedBuf.length || providedBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(providedBuf, expectedBuf)) {
        res.status(401).json({ error: 'Credenciais Basic Auth ausentes ou inválidas.' });
        return;
      }
    } else if (webhook && webhook.signingSecretEncrypted && (webhook.authType === 'api_key' || webhook.authType === 'custom_header')) {
      let secret: string;
      try {
        secret = decryptSecret(webhook.signingSecretEncrypted);
      } catch {
        res.status(503).json({ error: 'A chave deste webhook precisa de ser reintroduzida.', code: 'WEBHOOK_SECRET_REENTRY_REQUIRED' });
        return;
      }
      const headerName = (webhook.authHeaderName || 'X-API-Key').toLowerCase();
      const provided = typeof req.headers[headerName] === 'string' ? String(req.headers[headerName]).trim() : '';
      const providedBuf = Buffer.from(provided, 'utf8');
      const expectedBuf = Buffer.from(secret, 'utf8');
      if (!providedBuf.length || providedBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(providedBuf, expectedBuf)) {
        res.status(401).json({ error: 'Chave de autenticação ausente ou inválida.' });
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
      const providedBuf = Buffer.from(provided, 'utf8');
      const expectedBuf = Buffer.from(secret, 'utf8');
      const tokenMatches =
        providedBuf.length === expectedBuf.length &&
        providedBuf.length > 0 &&
        crypto.timingSafeEqual(providedBuf, expectedBuf);
      if (!tokenMatches) {
        res.status(401).json({ error: 'Token Bearer ausente ou inválido.' });
        return;
      }
    }

    const contentType = String(req.headers['content-type'] || '').toLowerCase();
    const parsedFormBody = typeof req.body === 'string' && contentType.includes('application/x-www-form-urlencoded')
      ? Object.fromEntries(new URLSearchParams(rawBody).entries())
      : null;
    const inboundBody = parsedFormBody || (req.body && typeof req.body === 'object' ? req.body as Record<string, unknown> : null);
    const eventName =
      (typeof req.headers['x-apigrade-event'] === 'string' && req.headers['x-apigrade-event'].trim()) ||
      (typeof req.headers['x-webhook-event'] === 'string' && req.headers['x-webhook-event'].trim()) ||
      (typeof req.headers['x-event-type'] === 'string' && req.headers['x-event-type'].trim()) ||
      (typeof req.headers['x-event-name'] === 'string' && req.headers['x-event-name'].trim()) ||
      (typeof inboundBody?.event === 'string' && inboundBody.event.trim()) ||
      (typeof inboundBody?.type === 'string' && inboundBody.type.trim()) ||
      primary?.pollingEventName ||
      webhook?.subscribedEvents.find((e) => e !== '*') ||
      'webhook.received';
    // Provider-compatible deduplication: prefer the stable delivery ID, then the
    // merchant transaction ID. Both are scoped by owner inside dispatchEvent.
    const idempotencyKey =
      (typeof req.headers['x-apigrade-idempotency-key'] === 'string' && req.headers['x-apigrade-idempotency-key'].trim()) ||
      (typeof req.headers['x-webhook-id'] === 'string' && req.headers['x-webhook-id'].trim()) ||
      (typeof req.headers['x-event-id'] === 'string' && req.headers['x-event-id'].trim()) ||
      (typeof req.headers['x-delivery-id'] === 'string' && req.headers['x-delivery-id'].trim()) ||
      (typeof req.headers['idempotency-key'] === 'string' && req.headers['idempotency-key'].trim()) ||
      (typeof inboundBody?.merchantTransactionId === 'string' && inboundBody.merchantTransactionId.trim()) ||
      (typeof inboundBody?.id === 'string' && inboundBody.id.trim()) ||
      undefined;

    const payload = inboundBody || { raw: rawBody, contentType: contentType || 'application/octet-stream' };

    const requestOrigin = (() => {
      const envOrigin = (process.env['PUBLIC_WEBHOOK_ORIGIN'] ?? process.env['APP_URL'] ?? '').trim().replace(/\/+$/, '');
      if (envOrigin && /^https?:\/\//i.test(envOrigin) && !envOrigin.includes('MY_APP_URL')) return envOrigin;
      const proto = (req.headers['x-forwarded-proto'] as string) || req.protocol || 'http';
      const host = (req.headers['x-forwarded-host'] as string) || req.get('host') || `localhost:${PORT}`;
      return `${proto}://${host}`;
    })();

    const result = await dispatchEvent({
      ownerId,
      eventName,
      payload,
      sourceType: 'webhook_ingest',
      sourceId: primary?.id ?? secondary?.id ?? webhook?.id ?? token,
      idempotencyKey,
      secondaryApiId: secondary?.id ?? null,
      sourceWebhookId: webhook?.id ?? null,
      publicOrigin: requestOrigin,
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

  // Liveness verification for generated webhooks (GET /webhooks/:slug)
  app.get('/webhooks/:ingestToken', (req, res) => {
    const token = String(req.params.ingestToken ?? '').trim();
    const normalized = token.toLowerCase();
    const webhook = store.state.webhooks.find(
      (w) => w.slug === normalized || w.ingestToken === token || w.ingestToken === normalized
    );
    if (!webhook) {
      res.status(404).json({ ok: false, error: 'Endpoint de Webhook não encontrado.' });
      return;
    }
    res.json({
      ok: true,
      service: 'ApiGrade Webhook Endpoint',
      slug: webhook.slug || webhook.ingestToken,
      status: webhook.status,
      authType: webhook.authType,
      securityRequired: webhook.authType !== 'none',
    });
  });

  app.all('/webhooks/:ingestToken', handleWebhookIngest);
  app.all('/api/webhooks/ingest/:ingestToken', handleWebhookIngest);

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

  const server = app.listen(PORT, '0.0.0.0', () => {
    console.log(`ApiGrade server running on http://0.0.0.0:${PORT}`);
  });

  // Graceful shutdown: flush any pending Firestore WriteBatch before Render Free spin-down/deploy
  const gracefulShutdown = async (signal: string) => {
    console.log(`[ApiGrade] Sinal ${signal} recebido — a sincronizar persistência...`);
    try {
      await store.flush();
    } finally {
      server.close(() => process.exit(0));
      setTimeout(() => process.exit(0), 5000).unref();
    }
  };
  process.once('SIGTERM', () => void gracefulShutdown('SIGTERM'));
  process.once('SIGINT', () => void gracefulShutdown('SIGINT'));
}

startServer().catch((err) => {
  console.error('Fatal server startup error:', err);
  process.exit(1);
});
