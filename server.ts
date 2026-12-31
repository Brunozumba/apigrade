import 'dotenv/config';
import crypto from 'node:crypto';
import fs from 'node:fs';
import express from 'express';
import cookieParser from 'cookie-parser';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { HttpMethod } from './src/shared/types.ts';
import { registerAuthRoutes, getClientIp, getBaseOrigin } from './src/server/authRoutes.ts';
import { registerBetterAuthRoutes, isBetterAuthConfigured } from './src/server/betterAuth.ts';
import { registerWorkspaceRoutes } from './src/server/workspaceRoutes.ts';
import { registerIntegrationsRoutes, processPendingIntegrationDeliveries } from './src/server/integrationsRoutes.ts';
import { resolveUniqueDefaultInboundWebhook } from './src/server/webhookRouting.ts';
import { registerAdminRoutes } from './src/server/adminRoutes.ts';
import { checkDatabaseHealth, isDatabaseConfigured, recordConsentInNeon } from './src/db/index.ts';
import {
  assertEncryptionKeyReady,
  decryptSecret,
  DEFAULT_WEBHOOK_MAX_SKEW_SEC,
  getEncryptionKeyStatus,
  redactHeaders,
  redactSensitiveData,
  verifyCronSecret,
  verifyHmacSignature,
  verifyTokenHash,
} from './src/server/crypto.ts';
import {
  dispatchEvent,
  processCronTick,
  proxySecondaryApiRequest,
  runPollingForPrimaryApi,
} from './src/server/dispatcher.ts';
import { SlidingWindowRateLimiter } from './src/server/engine.ts';
import { handleManagedApiHttpRequest } from './src/server/managedRuntime.ts';
import { store } from './src/server/store.ts';
import { assertConfigValid, loadConfig } from './src/server/config.ts';
import { logger } from './src/server/logger.ts';
import { outboundCircuitBreaker } from './src/server/reliability.ts';

const PORT = Number(process.env['PORT']) || 3000;
const gatewayRateLimiter = new SlidingWindowRateLimiter();

function getAllowedOrigins(): Set<string> {
  const configured = (process.env['ALLOWED_ORIGINS'] ?? '')
    .split(',')
    .map((s) => s.trim().replace(/\/+$/, ''))
    .filter(Boolean);
  const appUrl = (process.env['APP_URL'] ?? '').trim().replace(/\/+$/, '');
  const all = [...configured];
  if (appUrl && /^https?:\/\//i.test(appUrl) && !appUrl.includes('MY_APP_URL')) {
    all.push(appUrl);
  }
  return new Set(all);
}

const apiAbuseLimiter = new SlidingWindowRateLimiter();

function resolvePublicSeoOrigin(req: express.Request): string {
  const configured = (process.env['PUBLIC_WEBHOOK_ORIGIN'] || process.env['APP_URL'] || '').trim().replace(/\/+$/, '');
  if (configured && /^https?:\/\//i.test(configured) && !configured.includes('MY_APP_URL')) {
    return configured;
  }
  return getBaseOrigin(req).replace(/\/+$/, '');
}

export function createApp(_options?: { serveStaticFrontend?: boolean }): express.Express {
  const app = express();
  app.set('trust proxy', 1);
  app.disable('x-powered-by');

  const allowedOrigins = getAllowedOrigins();
  const isProd = process.env['NODE_ENV'] === 'production';

  // Request ID & structured observability middleware (never logs sensitive payloads/headers)
  app.use((req, res, next) => {
    const incomingId = typeof req.headers['x-request-id'] === 'string' ? req.headers['x-request-id'].trim() : '';
    const requestId = /^[a-zA-Z0-9_-]{8,64}$/.test(incomingId)
      ? incomingId
      : `req_${crypto.randomBytes(8).toString('hex')}`;
    (req as express.Request & { requestId?: string }).requestId = requestId;
    res.setHeader('X-Request-Id', requestId);

    const startedAt = Date.now();
    res.on('finish', () => {
      if (req.path === '/api/health/live' || req.path === '/api/health') return;
      const isOperationalPath =
        req.path.startsWith('/api/') ||
        req.path.startsWith('/v1/') ||
        req.path.startsWith('/managed/') ||
        req.path === '/webhooks' ||
        req.path.startsWith('/webhooks/') ||
        req.path === '/robots.txt' ||
        req.path === '/sitemap.xml' ||
        req.path === '/llms.txt';
      if (!isOperationalPath && res.statusCode < 400) return;

      const durationMs = Date.now() - startedAt;
      const severity = res.statusCode >= 500 ? 'error' : res.statusCode >= 400 ? 'warn' : 'info';
      logger[severity]('HTTP request completed', {
        requestId,
        method: req.method,
        endpoint: req.path,
        statusCode: res.statusCode,
        durationMs,
      });
    });
    next();
  });

  // Strict CORS for configured origins
  app.use((req, res, next) => {
    const origin = typeof req.headers.origin === 'string' ? req.headers.origin.replace(/\/+$/, '') : '';
    if (origin && (allowedOrigins.has(origin) || !isProd)) {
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

  // Layered Security Headers (production enforces HSTS + strict CSP; preview keeps Vite dev working cleanly)
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=(), usb=()');
    res.setHeader('Cross-Origin-Opener-Policy', 'same-origin-allow-popups');
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
    if (isProd) {
      res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains; preload');
      res.setHeader(
        'Content-Security-Policy',
        "default-src 'self'; script-src 'self' https://www.googletagmanager.com https://connect.facebook.net; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com data:; img-src 'self' data: https:; connect-src 'self' https://*.neon.tech https://www.google-analytics.com https://region1.google-analytics.com; frame-ancestors 'self'; object-src 'none'; base-uri 'self'; form-action 'self'"
      );
    }
    next();
  });

  // Global anti-abuse rate limiter for /api/* (excludes health probes)
  app.use('/api', (req, res, next) => {
    if (req.path === '/health' || req.path === '/health/live' || req.path === '/health/ready') {
      next();
      return;
    }
    const ip = getClientIp(req);
    const rate = apiAbuseLimiter.check(`api_ip:${ip}`, 240, 60_000);
    if (!rate.allowed) {
      res.setHeader('Retry-After', String(rate.retryAfterSec));
      res.status(429).json({ error: 'Demasiados pedidos deste endereço IP. Tente novamente em instantes.' });
      return;
    }
    next();
  });


  // Public ApiGrade discovery: applications can inspect supported protocols without credentials.
  const apiGradeDiscovery = (req: express.Request) => {
    const origin = getBaseOrigin(req).replace(/\/+$/, '');
    return {
      service: 'ApiGrade',
      protocol: 'apigrade-connect',
      protocolVersion: '1.0',
      status: 'available',
      baseUrl: origin,
      authentication: {
        eventIngestion: ['X-ApiGrade-Key', 'Authorization: Bearer'],
        userAuthorization: 'browser-session-required',
        note: 'Discovery is public. Private operations require an application credential or explicit user authorization.',
      },
      endpoints: {
        discovery: '/connect/v1/discovery',
        health: '/connect/v1/health',
        eventIngestion: '/connect/v1/events/{integrationId}',
        pairingExchange: '/connect/v1/pair/exchange',
        legacyEventIngestion: '/api/integrations/{integrationId}/events',
        management: '/api/integrations',
        webhooks: '/api/webhooks/ingest/{ingestToken}',
        cron: '/api/internal/cron-tick',
      },
      capabilities: ['rest-api', 'webhooks', 'event-routing', 'delivery-retries', 'idempotency', 'hmac-signatures', 'one-time-pairing'],
      limitations: [
        'Discovery does not reveal or issue private secrets.',
        'MoMenu credentials and merchant bank details remain owned by the payment application.',
        'OAuth 2.1/PKCE browser authorization is not implemented; secure one-time pairing is available for app credential provisioning.',
      ],
    };
  };
  app.get('/connect/v1/discovery', (req, res) => {
    res.setHeader('Cache-Control', 'public, max-age=300');
    res.json(apiGradeDiscovery(req));
  });
  app.get('/.well-known/apigrade.json', (req, res) => {
    res.setHeader('Cache-Control', 'public, max-age=300');
    res.json(apiGradeDiscovery(req));
  });
  app.get('/connect/v1/health', async (_req, res) => {
    const dbHealth = await checkDatabaseHealth();
    res.status(dbHealth.reachable ? 200 : 503).json({
      service: 'ApiGrade',
      protocol: 'apigrade-connect',
      protocolVersion: '1.0',
      status: dbHealth.reachable ? 'ready' : 'degraded',
      database: { reachable: dbHealth.reachable, provider: dbHealth.provider },
      timestamp: new Date().toISOString(),
    });
  });

  // Technical SEO & AI Search Optimization dynamic endpoints
  app.get('/robots.txt', (req, res) => {
    const origin = resolvePublicSeoOrigin(req);
    const lines = [
      'User-agent: *',
      'Allow: /',
      'Disallow: /admin',
      'Disallow: /admin/',
      'Disallow: /dashboard',
      'Disallow: /verify-email',
      'Disallow: /reset-password',
      'Disallow: /api/',
      'Disallow: /v1/',
      'Disallow: /webhooks',
      'Disallow: /webhooks/',
      'Disallow: /managed/',
      '',
      '# Search-oriented AI crawlers allowed on public pages',
      'User-agent: OAI-SearchBot',
      'Allow: /',
      'Disallow: /admin',
      'Disallow: /api/',
      '',
      'User-agent: PerplexityBot',
      'Allow: /',
      'Disallow: /admin',
      'Disallow: /api/',
      '',
      'User-agent: ChatGPT-User',
      'Allow: /',
      'Disallow: /admin',
      'Disallow: /api/',
      '',
      '# Bulk training scrapers disallowed from private app surfaces',
      'User-agent: GPTBot',
      'Allow: /llms.txt',
      'Allow: /sobre',
      'Allow: /privacidade',
      'Allow: /termos',
      'Disallow: /admin',
      'Disallow: /dashboard',
      'Disallow: /api/',
      '',
      `Sitemap: ${origin}/sitemap.xml`,
      '',
    ];
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.setHeader('Cache-Control', 'public, max-age=3600');
    res.send(lines.join('\n'));
  });

  app.get('/sitemap.xml', (req, res) => {
    const origin = resolvePublicSeoOrigin(req);
    const today = new Date().toISOString().slice(0, 10);
    const staticPublicPaths = [
      { loc: '/', changefreq: 'weekly', priority: '1.0' },
      { loc: '/login', changefreq: 'monthly', priority: '0.6' },
      { loc: '/sobre', changefreq: 'monthly', priority: '0.7' },
      { loc: '/privacidade', changefreq: 'monthly', priority: '0.5' },
      { loc: '/termos', changefreq: 'monthly', priority: '0.5' },
      { loc: '/cookies', changefreq: 'monthly', priority: '0.4' },
      { loc: '/contactos', changefreq: 'monthly', priority: '0.6' },
    ];
    const cmsPaths = store.state.contentPages
      .filter((p) => p.published && p.path && !p.path.startsWith('/admin') && !p.path.startsWith('/api'))
      .map((p) => ({
        loc: p.path.startsWith('/') ? p.path : `/${p.path}`,
        changefreq: 'weekly',
        priority: '0.7',
      }));
    const seen = new Set<string>();
    const allEntries = [...staticPublicPaths, ...cmsPaths].filter((entry) => {
      if (seen.has(entry.loc)) return false;
      seen.add(entry.loc);
      return true;
    });
    const xmlEscape = (s: string) =>
      s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
    const urlNodes = allEntries
      .map(
        (e) =>
          `  <url>\n    <loc>${xmlEscape(`${origin}${e.loc}`)}</loc>\n    <lastmod>${today}</lastmod>\n    <changefreq>${e.changefreq}</changefreq>\n    <priority>${e.priority}</priority>\n  </url>`
      )
      .join('\n');
    const xml = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urlNodes}\n</urlset>\n`;
    res.setHeader('Content-Type', 'application/xml; charset=utf-8');
    res.setHeader('Cache-Control', 'public, max-age=3600');
    res.send(xml);
  });

  app.get('/llms.txt', (req, res) => {
    const origin = resolvePublicSeoOrigin(req);
    const content = [
      '# ApiGrade',
      '',
      '> Plataforma de gestão, centralização, distribuição e monitorização segura de APIs REST e Webhooks em tempo real.',
      '',
      '## O que é o ApiGrade',
      '- Permite criar e conectar uma API Principal (gerida pelo ApiGrade ou externa via HTTPS com validação SSRF/DNS).',
      '- Gera automaticamente até 10 APIs Secundárias isoladas (/v1/<slug>) com chaves individuais em hash SHA-256 e rate limiting.',
      '- Gera e valida Webhooks HTTPS (/webhooks/<slug>) com assinatura HMAC-SHA256, protecção contra replay e retries automáticos.',
      '- Detecta automaticamente métodos HTTP, autenticação, cabeçalhos de assinatura, TLS e campos JSON de endpoints externos.',
      '',
      '## Arquitectura e Segurança',
      '- Autenticação: Better Auth com PostgreSQL (Neon) em produção e fallback nativo scrypt + HttpOnly cookies.',
      '- Encriptação de segredos em repouso: AES-256-GCM.',
      '- Protecções activas: CSRF, SSRF com validação DNS, rate limiting, HSTS, CSP, RBAC separado (utilizadores vs administradores).',
      '- Privacidade: Consentimento de cookies granular compatível com RGPD e Lei n.º 22/11 de Angola.',
      '',
      '## Ligações Públicas',
      `- Página Principal: ${origin}/`,
      `- Sitemap: ${origin}/sitemap.xml`,
      `- Política de Privacidade: ${origin}/privacidade`,
      `- Termos de Utilização: ${origin}/termos`,
      `- Política de Cookies: ${origin}/cookies`,
      '',
    ].join('\n');
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.setHeader('Cache-Control', 'public, max-age=3600');
    res.send(content);
  });

  // Privacy & Cookie Consent Log API (GDPR + Angola Lei 22/11)
  app.post('/api/public/consent', async (req, res) => {
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const visitorIdRaw = typeof body['visitorId'] === 'string' ? body['visitorId'].trim() : '';
    const visitorId = /^[a-zA-Z0-9_-]{8,80}$/.test(visitorIdRaw)
      ? visitorIdRaw
      : `vis_${crypto.randomBytes(12).toString('hex')}`;
    const analytics = Boolean(body['analytics']);
    const marketing = Boolean(body['marketing']);
    const policyVersion = typeof body['policyVersion'] === 'string' ? body['policyVersion'].slice(0, 24) : '2026-12';
    const locale = typeof body['locale'] === 'string' ? body['locale'].slice(0, 12) : 'pt';
    const ipHash = crypto.createHash('sha256').update(getClientIp(req)).digest('hex').slice(0, 24);
    const userAgent = String(req.headers['user-agent'] ?? '').slice(0, 240);
    const id = `cns_${crypto.randomBytes(8).toString('hex')}`;

    const storedInNeon = await recordConsentInNeon({
      id,
      visitorId,
      necessary: true,
      analytics,
      marketing,
      policyVersion,
      locale,
      ipHash,
      userAgent,
    });

    store.addAudit({
      actorId: null,
      actorEmail: visitorId,
      actorRole: 'visitor',
      scope: 'security',
      action: 'privacy.consent_recorded',
      targetType: 'consent',
      targetId: id,
      metadata: { necessary: true, analytics, marketing, policyVersion, locale, storedInNeon },
      ipAddress: ipHash,
    });

    res.status(201).json({
      ok: true,
      id,
      visitorId,
      preferences: { necessary: true, analytics, marketing, policyVersion, updatedAt: new Date().toISOString() },
      storedInNeon,
    });
  });

  // Healthchecks: /api/health (summary), /api/health/live (liveness), /api/health/ready (readiness)
  app.get('/api/health/live', (_req, res) => {
    res.json({
      status: 'ok',
      service: 'ApiGrade',
      uptimeSec: Math.round(process.uptime()),
      timestamp: new Date().toISOString(),
    });
  });

  app.get('/api/health/ready', async (_req, res) => {
    const cfg = loadConfig();
    const persistence = store.getPersistenceStatus();
    const encryption = getEncryptionKeyStatus();
    const dbHealth = await checkDatabaseHealth();
    const encryptionReady = !cfg.requireEncryptionKey || cfg.allowEphemeralKey || encryption.configured;
    const ready = dbHealth.reachable && encryptionReady;

    res.status(ready ? 200 : 503).json({
      status: ready ? 'ready' : 'not_ready',
      service: 'ApiGrade',
      runtimeTarget: cfg.runtimeTarget,
      persistence: persistence.mode,
      snapshotVersion: persistence.snapshotVersion,
      schemaTables: persistence.schemaTables ?? null,
      database: dbHealth,
      encryptionConfigured: encryption.configured,
      encryptionReady,
      betterAuthConfigured: isBetterAuthConfigured(),
      openCircuits: outboundCircuitBreaker.listOpenCircuits().length,
      timestamp: new Date().toISOString(),
    });
  });

  app.get('/api/health', async (_req, res) => {
    const cfg = loadConfig();
    const persistence = store.getPersistenceStatus();
    const encryption = getEncryptionKeyStatus();
    const dbHealth = await checkDatabaseHealth();
    res.status(dbHealth.reachable ? 200 : 503).json({
      status: dbHealth.reachable ? 'ok' : 'degraded',
      service: 'ApiGrade',
      runtimeTarget: cfg.runtimeTarget,
      persistence: persistence.mode,
      configuredPersistence: persistence.configuredMode,
      database: dbHealth,
      betterAuthConfigured: isBetterAuthConfigured(),
      encryption: encryption.mode,
      storageProvider: cfg.storageProvider,
      openCircuits: outboundCircuitBreaker.listOpenCircuits().length,
      timestamp: new Date().toISOString(),
    });
  });

  // Authenticated Cron Tick Endpoint. Supports Vercel Cron GET + Bearer and external POST + X-Cron-Secret.
  let cronInFlight = false;
  const cronTickHandler: express.RequestHandler = async (req, res) => {
    const expectedSecret = process.env['CRON_SECRET']?.trim() ?? '';
    if (!expectedSecret || expectedSecret.length < 16) {
      res.status(503).json({ error: 'CRON_SECRET não configurado no servidor (mínimo 16 caracteres).' });
      return;
    }
    const authorization = typeof req.headers.authorization === 'string' ? req.headers.authorization : '';
    const bearer = authorization.match(/^Bearer\s+(.+)$/i)?.[1];
    const customHeader = typeof req.headers['x-cron-secret'] === 'string' ? req.headers['x-cron-secret'] : undefined;
    const provided = customHeader || bearer;
    if (!verifyCronSecret(provided, expectedSecret)) {
      res.status(401).json({ error: 'Credencial de execução agendada ausente ou inválida.' });
      return;
    }
    if (cronInFlight) {
      res.status(409).json({ ok: false, error: 'Execução agendada já em curso neste worker.' });
      return;
    }
    cronInFlight = true;
    try {
      const summary = await processCronTick();
      const integrationDeliveries = isDatabaseConfigured()
        ? await processPendingIntegrationDeliveries(20)
        : { claimed: 0, delivered: 0, retrying: 0, deadLetter: 0 };
      await store.flush();
      res.json({ ok: true, summary, integrationDeliveries });
    } catch (error) {
      logger.error('Cron tick failed', {
        errorCategory: 'cron_tick_failed',
        meta: { error: error instanceof Error ? error.message : 'unknown' },
      });
      res.status(500).json({ ok: false, error: 'Falha ao processar tarefas agendadas.' });
    } finally {
      cronInFlight = false;
    }
  };
  app.get('/api/internal/cron-tick', cronTickHandler);
  app.post('/api/internal/cron-tick', cronTickHandler);

  // LIVE MANAGED PRIMARY API RUNTIME: /managed/:slug and /managed/:slug/*
  app.all(/^\/managed\/([a-z0-9-]+)(\/.*)?$/i, handleManagedApiHttpRequest);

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
    const startedAt = Date.now();
    const token = String(req.params.ingestToken ?? '').trim();
    const normalizedToken = token.toLowerCase();
    const rawBody = (req as express.Request & { rawBody?: string }).rawBody ?? JSON.stringify(req.body ?? {});

    let primary = store.state.primaryApis.find((p) => p.inboundWebhookToken === token);
    let secondary = store.state.secondaryApis.find(
      (s) => s.webhookIngestToken === token || s.slug === normalizedToken
    );
    let webhook = store.state.webhooks.find(
      (w) =>
        w.slug === normalizedToken ||
        w.ingestToken === token ||
        w.ingestToken === normalizedToken
    );

    if (!primary && !secondary && !webhook) {
      const synced = await store.syncFromPostgresIfNewer(true);
      if (synced) {
        primary = store.state.primaryApis.find((p) => p.inboundWebhookToken === token);
        secondary = store.state.secondaryApis.find(
          (s) => s.webhookIngestToken === token || s.slug === normalizedToken
        );
        webhook = store.state.webhooks.find(
          (w) =>
            w.slug === normalizedToken ||
            w.ingestToken === token ||
            w.ingestToken === normalizedToken
        );
      }
    }

    const ownerId = primary?.ownerId ?? secondary?.ownerId ?? webhook?.ownerId;
    if (!ownerId) {
      res.status(404).json({ error: 'Endpoint de Webhook não encontrado.' });
      return;
    }

    const getFirstHeaderWithName = (names: string[]): { name: string | null; value: string } => {
      for (const name of names) {
        const val = req.headers[name];
        if (typeof val === 'string' && val.trim()) return { name, value: val.trim() };
      }
      return { name: null, value: '' };
    };

    const sigMeta = getFirstHeaderWithName([
      'x-apigrade-signature',
      'x-webhook-signature',
      'webhook-signature',
      'svix-signature',
      'x-hub-signature-256',
      'x-signature-256',
      'x-signature',
      'x-hmac-signature',
      'x-webhook-sig',
      'x-momenu-signature',
      'x-paguei-signature',
      'x-ekwanza-signature',
    ]);
    const tsMeta = getFirstHeaderWithName([
      'x-webhook-timestamp',
      'webhook-timestamp',
      'svix-timestamp',
      'x-apigrade-timestamp',
      'x-momenu-timestamp',
      'x-paguei-timestamp',
      'x-ekwanza-timestamp',
      'x-timestamp',
    ]);
    const webhookIdMeta = getFirstHeaderWithName([
      'x-webhook-id',
      'webhook-id',
      'svix-id',
    ]);
    const sigHeader = sigMeta.value;
    const timestampHeader = tsMeta.value;
    const webhookIdHeader = webhookIdMeta.value;
    const timestampKind: 'none' | 'sec' | 'ms' | 'iso' | 'unknown' = !timestampHeader
      ? 'none'
      : /^\d{13,}$/.test(timestampHeader)
      ? 'ms'
      : /^\d{9,11}$/.test(timestampHeader)
      ? 'sec'
      : Number.isFinite(Date.parse(timestampHeader))
      ? 'iso'
      : 'unknown';

    const contentType = String(req.headers['content-type'] || '').toLowerCase();
    const parsedFormBody =
      typeof req.body === 'string' && contentType.includes('application/x-www-form-urlencoded')
        ? Object.fromEntries(new URLSearchParams(rawBody).entries())
        : null;
    const inboundBody =
      parsedFormBody || (req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : null);

    const previewPayload = (): Record<string, unknown> | null => {
      const base = inboundBody ?? (rawBody ? { raw: rawBody.slice(0, 1000) } : null);
      if (!base) return null;
      return redactSensitiveData(base) as Record<string, unknown>;
    };

    const safeIncomingHeaders = (): Record<string, string> => {
      const raw: Record<string, string> = {};
      for (const [k, v] of Object.entries(req.headers)) {
        if (typeof v === 'string') raw[k] = v.slice(0, 300);
      }
      return redactHeaders(raw);
    };

    const detectedEventName =
      getFirstHeaderWithName(['x-apigrade-event', 'x-webhook-event', 'x-event-type', 'x-event-name']).value ||
      (typeof inboundBody?.event === 'string' && inboundBody.event.trim()) ||
      (typeof inboundBody?.type === 'string' && inboundBody.type.trim()) ||
      primary?.pollingEventName ||
      webhook?.subscribedEvents.find((e) => e !== '*') ||
      'webhook.received';

    const detectedIdempotencyKey =
      getFirstHeaderWithName([
        'x-apigrade-idempotency-key',
        'x-webhook-id',
        'x-event-id',
        'x-delivery-id',
        'idempotency-key',
      ]).value ||
      (typeof inboundBody?.merchantTransactionId === 'string' && inboundBody.merchantTransactionId.trim()) ||
      (typeof inboundBody?.id === 'string' && inboundBody.id.trim()) ||
      null;

    const isRedelivery = String(req.headers['x-webhook-redelivery'] ?? '').toLowerCase() === 'true';
    const resolvedAuthType = primary?.webhookSigningSecretEncrypted
      ? 'hmac'
      : webhook?.authType ?? 'none';
    const resolvedSlug = webhook?.slug || secondary?.slug || normalizedToken;
    const resolvedName = webhook?.name || secondary?.name || primary?.name || resolvedSlug;

    const recordAttempt = (
      outcome: 'accepted' | 'deduplicated' | 'rejected',
      httpStatus: number,
      opts: { errorReason?: string | null; idempotencyKey?: string | null; eventName?: string | null } = {}
    ) => {
      store.recordInboundWebhookAttempt({
        ownerId,
        webhookId: webhook?.id ?? null,
        webhookName: resolvedName,
        endpointPath: req.path,
        slug: resolvedSlug,
        method: req.method.toUpperCase(),
        outcome,
        httpStatus,
        latencyMs: Math.max(0, Date.now() - startedAt),
        eventName: opts.eventName ?? detectedEventName,
        idempotencyKey: opts.idempotencyKey ?? detectedIdempotencyKey,
        isRedelivery,
        authType: resolvedAuthType,
        signatureHeaderName: sigMeta.name,
        timestampHeaderName: tsMeta.name,
        timestampKind,
        errorReason: opts.errorReason ?? null,
        safeHeaders: safeIncomingHeaders(),
        payloadPreview: previewPayload(),
        ipAddress: getClientIp(req),
      });
    };

    if (webhook && webhook.status !== 'active') {
      const msg = 'Este Webhook encontra-se desactivado.';
      recordAttempt('rejected', 403, { errorReason: msg });
      await store.flush().catch(() => undefined);
      res.status(403).json({ error: msg });
      return;
    }

    // Per-webhook rate limit protection
    const whRateKey = webhook ? `wh:${webhook.id}` : `wh_tok:${normalizedToken}`;
    const whRate = gatewayRateLimiter.check(whRateKey, 120, 60_000);
    res.setHeader('X-RateLimit-Limit', '120');
    res.setHeader('X-RateLimit-Remaining', String(whRate.remaining));
    if (!whRate.allowed) {
      const msg = 'Limite de requisições excedido para este Webhook.';
      recordAttempt('rejected', 429, { errorReason: msg });
      res.setHeader('Retry-After', String(whRate.retryAfterSec));
      res.status(429).json({ error: msg });
      return;
    }

    const authHeader = typeof req.headers.authorization === 'string' ? req.headers.authorization.trim() : '';

    const verifyWithFreshSync = async (
      kind: 'primary' | 'webhook',
      encrypted: string
    ): Promise<{ ok: true } | { ok: false; status: number; code?: string; error: string; digestKind?: string }> => {
      const attemptVerify = (enc: string) => {
        let secret: string;
        try {
          secret = decryptSecret(enc).trim();
        } catch {
          return {
            ok: false as const,
            status: 503,
            code: 'WEBHOOK_SECRET_REENTRY_REQUIRED',
            error:
              kind === 'primary'
                ? 'O segredo de assinatura HMAC deste endpoint precisa de ser reintroduzido no painel ApiGrade antes de receber webhooks assinados.'
                : 'O segredo de assinatura HMAC deste webhook precisa de ser reintroduzido no painel ApiGrade.',
          };
        }
        if (!sigHeader) {
          return {
            ok: false as const,
            status: 401,
            error: 'Assinatura HMAC obrigatória em falta (cabeçalho X-ApiGrade-Signature).',
          };
        }
        const check = verifyHmacSignature(
          secret,
          rawBody,
          sigHeader,
          DEFAULT_WEBHOOK_MAX_SKEW_SEC,
          Math.floor(Date.now() / 1000),
          timestampHeader || undefined,
          webhookIdHeader || undefined
        );
        if (!check.valid) {
          return {
            ok: false as const,
            status: 401,
            error: check.reason ?? 'Assinatura HMAC inválida.',
            digestKind: check.digestKind ?? 'invalid',
          };
        }
        return { ok: true as const };
      };

      const first = attemptVerify(encrypted);
      if (first.ok || !sigHeader) return first;

      // Cross-instance resilience: reload latest secret from Neon PostgreSQL once on failure
      const synced = await store.syncFromPostgresIfNewer(true);
      if (synced) {
        const freshEnc =
          kind === 'primary'
            ? store.state.primaryApis.find((p) => p.inboundWebhookToken === token)?.webhookSigningSecretEncrypted ?? ''
            : store.state.webhooks.find(
                (w) => w.slug === normalizedToken || w.ingestToken === token || w.ingestToken === normalizedToken
              )?.signingSecretEncrypted ?? '';
        if (freshEnc && freshEnc !== encrypted) {
          return attemptVerify(freshEnc);
        }
      }
      return first;
    };

    if (primary?.webhookSigningSecretEncrypted) {
      const check = await verifyWithFreshSync('primary', primary.webhookSigningSecretEncrypted);
      if (!check.ok) {
        if (check.status === 401) {
          logger.warn('Inbound primary webhook HMAC verification failed', {
            endpoint: `/webhooks/${normalizedToken}`,
            meta: {
              reason: check.error,
              digestKind: check.digestKind ?? 'invalid',
              signatureHeaderName: sigMeta.name,
              hasTimestampHeader: Boolean(timestampHeader),
              timestampKind,
              hasWebhookId: Boolean(webhookIdHeader),
              maxSkewSec: DEFAULT_WEBHOOK_MAX_SKEW_SEC,
            },
          });
        }
        recordAttempt('rejected', check.status, { errorReason: check.error });
        await store.flush().catch(() => undefined);
        res.status(check.status).json(check.code ? { error: check.error, code: check.code } : { error: check.error });
        return;
      }
    } else if (webhook && webhook.signingSecretEncrypted && webhook.authType === 'hmac') {
      const check = await verifyWithFreshSync('webhook', webhook.signingSecretEncrypted);
      if (!check.ok) {
        if (check.status === 401) {
          logger.warn('Inbound webhook HMAC verification failed', {
            endpoint: `/webhooks/${webhook.slug || normalizedToken}`,
            meta: {
              reason: check.error,
              digestKind: check.digestKind ?? 'invalid',
              signatureHeaderName: sigMeta.name,
              hasTimestampHeader: Boolean(timestampHeader),
              timestampKind,
              hasWebhookId: Boolean(webhookIdHeader),
              maxSkewSec: DEFAULT_WEBHOOK_MAX_SKEW_SEC,
            },
          });
        }
        recordAttempt('rejected', check.status, { errorReason: check.error });
        await store.flush().catch(() => undefined);
        res.status(check.status).json(check.code ? { error: check.error, code: check.code } : { error: check.error });
        return;
      }
    } else if (webhook && webhook.signingSecretEncrypted && webhook.authType === 'basic') {
      let secret: string;
      try {
        secret = decryptSecret(webhook.signingSecretEncrypted);
      } catch {
        const msg = 'As credenciais Basic Auth deste webhook precisam de ser reintroduzidas.';
        recordAttempt('rejected', 503, { errorReason: msg });
        res.status(503).json({ error: msg, code: 'WEBHOOK_SECRET_REENTRY_REQUIRED' });
        return;
      }
      const provided = authHeader.startsWith('Basic ') ? authHeader.slice('Basic '.length).trim() : '';
      const expected = Buffer.from(secret, 'utf8').toString('base64');
      const providedBuf = Buffer.from(provided, 'utf8');
      const expectedBuf = Buffer.from(expected, 'utf8');
      if (!providedBuf.length || providedBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(providedBuf, expectedBuf)) {
        const msg = 'Credenciais Basic Auth ausentes ou inválidas.';
        recordAttempt('rejected', 401, { errorReason: msg });
        res.status(401).json({ error: msg });
        return;
      }
    } else if (webhook && webhook.signingSecretEncrypted && (webhook.authType === 'api_key' || webhook.authType === 'custom_header')) {
      let secret: string;
      try {
        secret = decryptSecret(webhook.signingSecretEncrypted);
      } catch {
        const msg = 'A chave deste webhook precisa de ser reintroduzida.';
        recordAttempt('rejected', 503, { errorReason: msg });
        res.status(503).json({ error: msg, code: 'WEBHOOK_SECRET_REENTRY_REQUIRED' });
        return;
      }
      const headerName = (webhook.authHeaderName || 'X-API-Key').toLowerCase();
      const provided = typeof req.headers[headerName] === 'string' ? String(req.headers[headerName]).trim() : '';
      const providedBuf = Buffer.from(provided, 'utf8');
      const expectedBuf = Buffer.from(secret, 'utf8');
      if (!providedBuf.length || providedBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(providedBuf, expectedBuf)) {
        const msg = 'Chave de autenticação ausente ou inválida.';
        recordAttempt('rejected', 401, { errorReason: msg });
        res.status(401).json({ error: msg });
        return;
      }
    } else if (webhook && webhook.signingSecretEncrypted && webhook.authType === 'bearer') {
      let secret: string;
      try {
        secret = decryptSecret(webhook.signingSecretEncrypted);
      } catch {
        const msg = 'O token Bearer deste webhook precisa de ser reintroduzido no painel ApiGrade.';
        recordAttempt('rejected', 503, { errorReason: msg });
        res.status(503).json({ error: msg, code: 'WEBHOOK_SECRET_REENTRY_REQUIRED' });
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
        const msg = 'Token Bearer ausente ou inválido.';
        recordAttempt('rejected', 401, { errorReason: msg });
        res.status(401).json({ error: msg });
        return;
      }
    }

    const eventName = detectedEventName;
    const idempotencyKey = detectedIdempotencyKey || undefined;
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

    recordAttempt(result.deduplicated ? 'deduplicated' : 'accepted', 202, {
      idempotencyKey: result.idempotencyKey,
      eventName,
    });

    res.status(202).json({
      ok: true,
      received: true,
      test: eventName === 'webhook.test' || inboundBody?.test === true,
      event: eventName,
      idempotencyKey: result.idempotencyKey,
      deduplicated: result.deduplicated,
      matchedWebhooks: result.matchedWebhooks,
      dispatchedDeliveries: result.deliveries.length,
    });
  };

  // Explicit diagnostics for bare /webhooks (prevents confusing HTML 404 when a provider hits the base path without /:slug)
  app.get(['/webhooks', '/webhooks/'], (_req, res) => {
    res.json({
      ok: true,
      service: 'ApiGrade Webhook Receiver',
      usage: 'O caminho base /webhooks funciona quando existe exactamente um webhook de entrada activo. Com vários webhooks, use o URL específico /webhooks/<slug>.',
      expectedPath: '/webhooks/:slug',
      basePathSupported: true,
      resolutionPolicy: 'single-active-inbound-webhook-only',
    });
  });

  app.all(['/webhooks', '/webhooks/'], async (req, res) => {
    // Compatibility mode for providers that only allow a fixed base URL.
    // It is safe only when exactly one active inbound webhook is configured.
    if (process.env['PERSISTENCE_MODE'] !== 'local_json') {
      await store.syncFromPostgresIfNewer(true).catch(() => false);
    }
    const resolution = resolveUniqueDefaultInboundWebhook(store.state.webhooks);
    if (!resolution.ok) {
      const body = req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : null;
      const eventName =
        (typeof req.headers['x-apigrade-event'] === 'string' && req.headers['x-apigrade-event'].trim()) ||
        (typeof req.headers['x-webhook-event'] === 'string' && req.headers['x-webhook-event'].trim()) ||
        (typeof body?.event === 'string' && body.event.trim()) ||
        null;
      const webhookId =
        (typeof req.headers['x-webhook-id'] === 'string' && req.headers['x-webhook-id'].trim()) ||
        (typeof req.headers['x-apigrade-idempotency-key'] === 'string' && req.headers['x-apigrade-idempotency-key'].trim()) ||
        null;
      return res.status(resolution.reason === 'ambiguous' ? 409 : 404).json({
        ok: false,
        error: resolution.reason === 'ambiguous'
          ? 'Existem vários webhooks de entrada activos. Utilize o URL específico /webhooks/<slug> para identificar o destino.'
          : 'Não existe um webhook de entrada activo para receber este evento. Crie ou active um webhook na secção Webhooks do ApiGrade.',
        expectedPath: '/webhooks/:slug',
        activeInboundWebhooks: resolution.count,
        receivedEvent: eventName,
        webhookId,
      });
    }

    // Reuse the exact same handler as the slug route: HMAC, replay protection,
    // deduplication, audit logging and routing are not bypassed.
    const defaultToken = resolution.webhook.slug || resolution.webhook.ingestToken;
    if (!defaultToken) return res.status(404).json({ ok: false, error: 'O webhook de entrada não tem um identificador válido.' });
    req.params = { ...req.params, ingestToken: defaultToken };
    return handleWebhookIngest(req, res);
  });

  // Liveness verification for generated webhooks (GET /webhooks/:slug)
  app.get('/webhooks/:ingestToken', (req, res) => {
    const token = String(req.params.ingestToken ?? '').trim();
    const normalized = token.toLowerCase();
    const webhook = store.state.webhooks.find(
      (w) => w.slug === normalized || w.ingestToken === token || w.ingestToken === normalized
    );
    if (webhook) {
      res.json({
        ok: true,
        service: 'ApiGrade Webhook Endpoint',
        slug: webhook.slug || webhook.ingestToken,
        status: webhook.status,
        authType: webhook.authType,
        securityRequired: webhook.authType !== 'none',
      });
      return;
    }
    const secondary = store.state.secondaryApis.find(
      (s) => s.slug === normalized || s.webhookIngestToken === token
    );
    if (secondary) {
      res.json({
        ok: true,
        service: 'ApiGrade Secondary API Webhook Endpoint',
        slug: secondary.slug,
        status: secondary.status,
        authType: 'hmac',
        securityRequired: false,
      });
      return;
    }
    res.status(404).json({ ok: false, error: 'Endpoint de Webhook não encontrado.' });
  });

  app.all('/webhooks/:ingestToken', handleWebhookIngest);
  app.all('/api/webhooks/ingest/:ingestToken', handleWebhookIngest);

  // Register Application API Routes
  registerBetterAuthRoutes(app);
  registerAuthRoutes(app);
  registerWorkspaceRoutes(app);
  registerIntegrationsRoutes(app);
  registerAdminRoutes(app);

  // Safe global error handler (never leaks internal stack traces in production)
  app.use((err: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    const status = (err as { status?: number })?.status;
    if (status && status >= 400 && status < 500) {
      res.status(status).json({ error: 'Pedido inválido ou malformado.' });
      return;
    }
    console.error('[ApiGrade Error]', err instanceof Error ? err.message : err);
    res.status(500).json({ error: 'Erro interno do servidor. Tente novamente dentro de instantes.' });
  });

  return app;
}

async function startServer() {
  const cfg = assertConfigValid();
  assertEncryptionKeyReady();
  await store.init();
  const app = createApp({ serveStaticFrontend: true });
  logger.info('ApiGrade server initialized', {
    meta: {
      appEnv: cfg.appEnv,
      runtimeTarget: cfg.runtimeTarget,
      persistence: cfg.effectivePersistence,
      storageProvider: cfg.storageProvider,
    },
  });

  // Background Polling Worker (checks eligible primary APIs every 30s)
  setInterval(() => {
    const now = Date.now();
    for (const primary of store.state.primaryApis) {
      if (!primary.pollingEnabled || primary.status !== 'active' || primary.pollingIntervalSec <= 0) {
        continue;
      }
      const lastMs = primary.lastPolledAt ? Date.parse(primary.lastPolledAt) : 0;
      const backoffUntil = primary.pollingBackoffUntil ? Date.parse(primary.pollingBackoffUntil) : 0;
      if (now - lastMs >= primary.pollingIntervalSec * 1000 && backoffUntil <= now) {
        void runPollingForPrimaryApi(primary).catch((error) => {
          logger.error('Automatic API polling failed', {
            errorCategory: 'polling_worker_failed',
            meta: { primaryApiId: primary.id, error: error instanceof Error ? error.message : 'unknown' },
          });
        });
      }
    }
  }, 30_000).unref();

  // Durable integration delivery worker for persistent Node runtimes.
  // Vercel serverless uses the authenticated Cron endpoint instead.
  let integrationWorkerWarningLogged = false;
  setInterval(() => {
    if (!isDatabaseConfigured()) return;
    void processPendingIntegrationDeliveries(20).then((summary) => {
      if (summary.claimed > 0) {
        logger.info('Integration delivery batch processed', { meta: summary });
      }
      integrationWorkerWarningLogged = false;
    }).catch((error) => {
      if (!integrationWorkerWarningLogged) {
        logger.warn('Integration delivery worker is waiting for a healthy database/schema', {
          errorCategory: 'integration_worker_unavailable',
          meta: { error: error instanceof Error ? error.message : 'unknown' },
        });
        integrationWorkerWarningLogged = true;
      }
    });
  }, 10_000).unref();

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
    const indexHtml = path.join(distDir, 'index.html');
    app.use(express.static(distDir));
    app.get(/^\/(?!api\/|v1\/|webhooks\/|managed\/|robots\.txt$|sitemap\.xml$|llms\.txt$).*/, (_req, res) => {
      if (fs.existsSync(indexHtml)) {
        res.sendFile(indexHtml);
      } else {
        res.status(503).send('ApiGrade frontend build não encontrado. Execute npm run build.');
      }
    });
  }

  const server = app.listen(PORT, '0.0.0.0', () => {
    console.log(`ApiGrade server running on http://0.0.0.0:${PORT}`);
  });

  // Graceful shutdown: flush state before exit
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

const isMainModule =
  !process.env['VERCEL'] &&
  typeof process.argv[1] === 'string' &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isMainModule) {
  startServer().catch((err) => {
    console.error('Fatal server startup error:', err);
    process.exit(1);
  });
}
