import crypto from 'node:crypto';
import type { Express, Request, Response } from 'express';
import { and, desc, eq, gt, isNull, lte, or } from 'drizzle-orm';
import { getDb } from '../db/index.ts';
import * as schema from '../db/schema.ts';
import {
  encryptSecret,
  generateOpaqueToken,
  generatePrefixedKey,
  hashToken,
  maskSecretHint,
  decryptSecret,
  safeExternalFetch,
  signHmacPayload,
  redactSensitiveData,
  validateExternalUrl,
  verifyTokenHash,
} from './crypto.ts';
import { getBaseOrigin, requireUserAuth, verifyCsrf, type AuthedRequest } from './authRoutes.ts';
import { SlidingWindowRateLimiter } from './engine.ts';

const CATEGORIES = new Set([
  'ecommerce', 'payments', 'crm', 'erp', 'web', 'mobile', 'ai',
  'marketing', 'communications', 'automation', 'internal', 'other', 'custom',
]);
const ENVIRONMENTS = new Set(['production', 'development', 'testing']);
const pairingExchangeLimiter = new SlidingWindowRateLimiter();
const CREDENTIAL_TYPES = new Set([
  'api_key', 'api_secret', 'bearer_token', 'oauth_client_id',
  'oauth_client_secret', 'webhook_secret', 'hmac_secret', 'basic_auth',
  'custom_header', 'custom_token',
]);

function cleanText(value: unknown, max = 200): string {
  return typeof value === 'string' ? value.trim().slice(0, max) : '';
}

export function isValidPairingCode(value: unknown): value is string {
  return typeof value === 'string' && /^[A-Za-z0-9_-]{40,60}$/.test(value);
}

function safeIntegration(row: typeof schema.integrations.$inferSelect) {
  return {
    id: row.id,
    name: row.name,
    identifier: row.identifier,
    category: row.category,
    customCategory: row.customCategory,
    accentColor: row.accentColor,
    logoUrl: row.logoUrl,
    description: row.description,
    environment: row.environment,
    baseUrl: row.baseUrl,
    domain: row.domain,
    tags: row.tags,
    apiKeyPrefix: row.apiKeyPrefix,
    status: row.status,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

async function ownedIntegration(ownerId: string, id: string) {
  const db = getDb();
  if (!db) throw new Error('A base de dados não está configurada.');
  const rows = await db.select().from(schema.integrations).where(
    and(eq(schema.integrations.id, id), eq(schema.integrations.ownerId, ownerId), isNull(schema.integrations.deletedAt))
  ).limit(1);
  return rows[0] ?? null;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function safePath(path: string): string[] {
  const parts = path.split('.').filter(Boolean);
  if (!parts.length || parts.length > 8 || parts.some((part) => ['__proto__', 'prototype', 'constructor'].includes(part))) {
    throw new Error('Caminho de campo inválido na transformação.');
  }
  return parts;
}

function readPath(root: Record<string, unknown>, path: string): unknown {
  let current: unknown = root;
  for (const part of safePath(path)) {
    if (!isPlainRecord(current)) return undefined;
    current = current[part];
  }
  return current;
}

function writePath(root: Record<string, unknown>, path: string, value: unknown): void {
  const parts = safePath(path);
  let current = root;
  for (const part of parts.slice(0, -1)) {
    if (!isPlainRecord(current[part])) current[part] = {};
    current = current[part] as Record<string, unknown>;
  }
  current[parts[parts.length - 1]] = value;
}

function removePath(root: Record<string, unknown>, path: string): void {
  const parts = safePath(path);
  let current: unknown = root;
  for (const part of parts.slice(0, -1)) {
    if (!isPlainRecord(current)) return;
    current = current[part];
  }
  if (isPlainRecord(current)) delete current[parts[parts.length - 1]];
}

/** Declarative JSON-only filters and transformations. Never evaluates user code. */
export function applyIntegrationRouteRules(
  input: unknown,
  filters: unknown,
  transform: unknown
): { matched: boolean; payload: unknown } {
  const source = isPlainRecord(input) ? input : { data: input };
  if (isPlainRecord(filters)) {
    const entries = Object.entries(filters).slice(0, 30);
    for (const [field, expected] of entries) {
      const actual = readPath(source, field);
      if (JSON.stringify(actual) !== JSON.stringify(expected)) return { matched: false, payload: source };
    }
  }
  const output = JSON.parse(JSON.stringify(source)) as Record<string, unknown>;
  if (isPlainRecord(transform)) {
    const rename = isPlainRecord(transform.rename) ? transform.rename : {};
    for (const [from, to] of Object.entries(rename).slice(0, 30)) {
      if (typeof to !== 'string') continue;
      const value = readPath(output, from);
      if (value !== undefined) {
        writePath(output, to, value);
        removePath(output, from);
      }
    }
    if (isPlainRecord(transform.add)) {
      for (const [key, value] of Object.entries(transform.add).slice(0, 30)) writePath(output, key, value);
    }
    if (Array.isArray(transform.remove)) {
      for (const field of transform.remove.slice(0, 30)) if (typeof field === 'string') removePath(output, field);
    }
  }
  return { matched: true, payload: output };
}

export function registerIntegrationsRoutes(app: Express): void {
  // Resolve a registered application from its public URL. Only non-sensitive metadata is exposed.
  app.get('/connect/v1/apps/resolve', async (req: Request, res: Response) => {
    const db = getDb();
    if (!db) return res.status(503).json({ error: 'Base de dados indisponível.' });
    const rawUrl = cleanText(req.query.url, 2048);
    let parsed: URL;
    try {
      parsed = new URL(rawUrl);
      if (!['http:', 'https:'].includes(parsed.protocol) || parsed.username || parsed.password) throw new Error('invalid');
    } catch {
      return res.status(400).json({ error: 'Indique um URL HTTP/HTTPS válido da aplicação.' });
    }
    const canonicalUrl = parsed.origin;
    const rows = await db.select().from(schema.integrations).where(and(
      eq(schema.integrations.status, 'active'),
      isNull(schema.integrations.deletedAt)
    ));
    const integration = rows.find((row) => {
      if (!row.baseUrl) return false;
      try { return new URL(row.baseUrl).origin === canonicalUrl; } catch { return false; }
    });
    if (!integration) return res.status(404).json({ found: false, message: 'Aplicação não registada no ApiGrade.' });
    return res.json({
      found: true,
      protocol: 'apigrade-connect',
      protocolVersion: '1.0',
      application: {
        id: integration.id,
        identifier: integration.identifier,
        name: integration.name,
        category: integration.category,
        description: integration.description,
        environment: integration.environment,
        baseUrl: integration.baseUrl,
      },
      endpoints: {
        events: `${getBaseOrigin(req)}/connect/v1/events/${integration.id}`,
        discovery: `${getBaseOrigin(req)}/connect/v1/discovery`,
      },
      authentication: { type: 'integration_api_key', header: 'X-ApiGrade-Key' },
      requiresAuthorization: true,
    });
  });
  app.get('/api/integrations', requireUserAuth, async (req: AuthedRequest, res: Response) => {
    const db = getDb();
    if (!db) return res.status(503).json({ error: 'Base de dados indisponível.' });
    const rows = await db.select().from(schema.integrations).where(
      and(eq(schema.integrations.ownerId, req.currentUser!.id), isNull(schema.integrations.deletedAt))
    ).orderBy(desc(schema.integrations.createdAt));
    return res.json({ integrations: rows.map(safeIntegration) });
  });

  app.post('/api/integrations', verifyCsrf, requireUserAuth, async (req: AuthedRequest, res: Response) => {
    const db = getDb();
    if (!db) return res.status(503).json({ error: 'Base de dados indisponível.' });
    const name = cleanText(req.body?.name, 100);
    const category = cleanText(req.body?.category, 40) || 'other';
    const environment = cleanText(req.body?.environment, 20) || 'development';
    const accentColor = cleanText(req.body?.accentColor, 7) || '#2563eb';
    const baseUrl = cleanText(req.body?.baseUrl, 2048);
    if (name.length < 2) return res.status(400).json({ error: 'O nome da aplicação deve ter pelo menos 2 caracteres.' });
    if (!CATEGORIES.has(category)) return res.status(400).json({ error: 'Categoria inválida.' });
    if (!ENVIRONMENTS.has(environment)) return res.status(400).json({ error: 'Ambiente inválido.' });
    if (!/^#[0-9a-f]{6}$/i.test(accentColor)) return res.status(400).json({ error: 'Cor inválida.' });
    if (baseUrl && !validateExternalUrl(baseUrl, { requireHttps: process.env.NODE_ENV === 'production' }).ok) {
      return res.status(400).json({ error: 'O URL principal deve ser um endereço HTTP/HTTPS público válido.' });
    }
    const generatedKey = generatePrefixedKey('ag_api');
    const signingSecret = generateOpaqueToken(32);
    const id = `int_${crypto.randomBytes(12).toString('hex')}`;
    const identifier = `app_${crypto.randomBytes(8).toString('hex')}`;
    const now = new Date();
    const row = {
      id,
      ownerId: req.currentUser!.id,
      name,
      identifier,
      category,
      customCategory: category === 'custom' ? cleanText(req.body?.customCategory, 60) : null,
      accentColor: accentColor.toLowerCase(),
      logoUrl: cleanText(req.body?.logoUrl, 2048) || null,
      description: cleanText(req.body?.description, 1000),
      environment,
      baseUrl: baseUrl || null,
      domain: cleanText(req.body?.domain, 255) || null,
      tags: Array.isArray(req.body?.tags) ? req.body.tags.filter((x: unknown) => typeof x === 'string').slice(0, 20).map((x: string) => x.trim().slice(0, 40)) : [],
      apiKeyHash: generatedKey.keyHash,
      apiKeyPrefix: generatedKey.keyPrefix,
      signingSecretEncrypted: encryptSecret(signingSecret),
      status: 'active',
      createdAt: now,
      updatedAt: now,
    };
    await db.insert(schema.integrations).values(row);
    return res.status(201).json({
      integration: safeIntegration(row as typeof schema.integrations.$inferSelect),
      credentials: {
        apiKey: generatedKey.rawKey,
        webhookSigningSecret: signingSecret,
        receiveUrl: `${getBaseOrigin(req)}/api/integrations/${id}/events`,
        warning: 'Guarde estas credenciais agora. Os valores completos não voltarão a ser apresentados.',
      },
    });
  });

  app.patch('/api/integrations/:id', verifyCsrf, requireUserAuth, async (req: AuthedRequest, res: Response) => {
    const db = getDb();
    if (!db) return res.status(503).json({ error: 'Base de dados indisponível.' });
    const current = await ownedIntegration(req.currentUser!.id, String(req.params.id));
    if (!current) return res.status(404).json({ error: 'Integração não encontrada.' });
    const patch: Record<string, unknown> = { updatedAt: new Date() };
    if (req.body?.name !== undefined) {
      const name = cleanText(req.body.name, 100);
      if (name.length < 2) return res.status(400).json({ error: 'Nome inválido.' });
      patch.name = name;
    }
    if (req.body?.description !== undefined) patch.description = cleanText(req.body.description, 1000);
    if (req.body?.category !== undefined) {
      const category = cleanText(req.body.category, 40);
      if (!CATEGORIES.has(category)) return res.status(400).json({ error: 'Categoria inválida.' });
      patch.category = category;
    }
    if (req.body?.environment !== undefined) {
      const environment = cleanText(req.body.environment, 20);
      if (!ENVIRONMENTS.has(environment)) return res.status(400).json({ error: 'Ambiente inválido.' });
      patch.environment = environment;
    }
    if (req.body?.accentColor !== undefined) {
      const color = cleanText(req.body.accentColor, 7);
      if (!/^#[0-9a-f]{6}$/i.test(color)) return res.status(400).json({ error: 'Cor inválida.' });
      patch.accentColor = color.toLowerCase();
    }
    if (req.body?.baseUrl !== undefined) {
      const url = cleanText(req.body.baseUrl, 2048);
      if (url && !validateExternalUrl(url, { requireHttps: process.env.NODE_ENV === 'production' }).ok) {
        return res.status(400).json({ error: 'URL principal inválido.' });
      }
      patch.baseUrl = url || null;
    }
    if (req.body?.status !== undefined) {
      const status = cleanText(req.body.status, 20);
      if (!['active', 'suspended'].includes(status)) return res.status(400).json({ error: 'Estado inválido.' });
      patch.status = status;
    }
    const rows = await db.update(schema.integrations).set(patch).where(
      and(eq(schema.integrations.id, current.id), eq(schema.integrations.ownerId, req.currentUser!.id))
    ).returning();
    return res.json({ integration: safeIntegration(rows[0]) });
  });

  app.delete('/api/integrations/:id', verifyCsrf, requireUserAuth, async (req: AuthedRequest, res: Response) => {
    const db = getDb();
    if (!db) return res.status(503).json({ error: 'Base de dados indisponível.' });
    const current = await ownedIntegration(req.currentUser!.id, String(req.params.id));
    if (!current) return res.status(404).json({ error: 'Integração não encontrada.' });
    await db.update(schema.integrations).set({ status: 'deleted', deletedAt: new Date(), updatedAt: new Date() }).where(
      and(eq(schema.integrations.id, current.id), eq(schema.integrations.ownerId, req.currentUser!.id))
    );
    return res.json({ ok: true });
  });

  app.post('/api/integrations/:id/rotate-credentials', verifyCsrf, requireUserAuth, async (req: AuthedRequest, res: Response) => {
    const db = getDb();
    if (!db) return res.status(503).json({ error: 'Base de dados indisponível.' });
    const current = await ownedIntegration(req.currentUser!.id, String(req.params.id));
    if (!current) return res.status(404).json({ error: 'Integração não encontrada.' });
    const generatedKey = generatePrefixedKey('ag_api');
    const signingSecret = generateOpaqueToken(32);
    await db.update(schema.integrations).set({
      apiKeyHash: generatedKey.keyHash,
      apiKeyPrefix: generatedKey.keyPrefix,
      signingSecretEncrypted: encryptSecret(signingSecret),
      updatedAt: new Date(),
    }).where(eq(schema.integrations.id, current.id));
    return res.json({
      apiKey: generatedKey.rawKey,
      webhookSigningSecret: signingSecret,
      warning: 'As credenciais anteriores foram imediatamente revogadas. Guarde os novos valores agora.',
    });
  });

  // Issue a short-lived pairing code from an authenticated owner session.
  // The raw code is never persisted and is returned only once.
  app.post('/api/integrations/:id/pairing-codes', verifyCsrf, requireUserAuth, async (req: AuthedRequest, res: Response) => {
    const db = getDb();
    if (!db) return res.status(503).json({ error: 'Base de dados indisponível.' });
    const current = await ownedIntegration(req.currentUser!.id, String(req.params.id));
    if (!current || current.status !== 'active') return res.status(404).json({ error: 'Integração activa não encontrada.' });

    const now = new Date();
    await db.update(schema.integrationPairingCodes).set({ status: 'expired' }).where(and(
      eq(schema.integrationPairingCodes.status, 'pending'),
      lte(schema.integrationPairingCodes.expiresAt, now)
    ));
    await db.update(schema.integrationPairingCodes).set({ status: 'revoked' }).where(and(
      eq(schema.integrationPairingCodes.integrationId, current.id),
      eq(schema.integrationPairingCodes.status, 'pending')
    ));

    const code = generateOpaqueToken(32);
    const expiresAt = new Date(now.getTime() + 10 * 60 * 1000);
    await db.insert(schema.integrationPairingCodes).values({
      id: `ipc_${crypto.randomBytes(12).toString('hex')}`,
      ownerId: req.currentUser!.id,
      integrationId: current.id,
      codeHash: hashToken(code),
      status: 'pending',
      expiresAt,
      consumedAt: null,
      createdAt: now,
    });

    return res.status(201).json({
      code,
      expiresAt: expiresAt.toISOString(),
      exchangeEndpoint: `${getBaseOrigin(req)}/connect/v1/pair/exchange`,
      integration: { id: current.id, identifier: current.identifier, name: current.name },
      warning: 'Código de utilização única. Expira em 10 minutos e não pode ser recuperado.',
    });
  });

  // Exchange a one-time code for fresh, app-specific credentials. The conditional
  // UPDATE ... RETURNING is atomic on Neon HTTP and prevents replay/concurrent reuse.
  app.post('/connect/v1/pair/exchange', async (req: Request, res: Response) => {
    const db = getDb();
    if (!db) return res.status(503).json({ error: 'Base de dados indisponível.' });

    const ip = req.ip || req.socket.remoteAddress || 'unknown';
    const rate = pairingExchangeLimiter.check(`pair_exchange:${ip}`, 10, 60_000);
    if (!rate.allowed) {
      res.setHeader('Retry-After', String(rate.retryAfterSec));
      return res.status(429).json({ error: 'Demasiadas tentativas de emparelhamento. Tente novamente mais tarde.' });
    }

    const code = cleanText(req.body?.code, 128);
    if (!isValidPairingCode(code)) {
      return res.status(400).json({ error: 'Código de emparelhamento inválido.' });
    }

    const now = new Date();
    const claimed = await db.update(schema.integrationPairingCodes).set({
      status: 'consumed',
      consumedAt: now,
    }).where(and(
      eq(schema.integrationPairingCodes.codeHash, hashToken(code)),
      eq(schema.integrationPairingCodes.status, 'pending'),
      gt(schema.integrationPairingCodes.expiresAt, now)
    )).returning();

    if (!claimed.length) {
      return res.status(401).json({ error: 'Código inválido, expirado ou já utilizado.' });
    }

    const pairing = claimed[0];
    const rows = await db.select().from(schema.integrations).where(and(
      eq(schema.integrations.id, pairing.integrationId),
      eq(schema.integrations.ownerId, pairing.ownerId),
      eq(schema.integrations.status, 'active'),
      isNull(schema.integrations.deletedAt)
    )).limit(1);
    const current = rows[0];
    if (!current) return res.status(404).json({ error: 'A aplicação associada ao código já não está activa.' });

    const generatedKey = generatePrefixedKey('ag_api');
    const signingSecret = generateOpaqueToken(32);
    const updated = await db.update(schema.integrations).set({
      apiKeyHash: generatedKey.keyHash,
      apiKeyPrefix: generatedKey.keyPrefix,
      signingSecretEncrypted: encryptSecret(signingSecret),
      updatedAt: new Date(),
    }).where(and(
      eq(schema.integrations.id, current.id),
      eq(schema.integrations.status, 'active'),
      isNull(schema.integrations.deletedAt)
    )).returning({ id: schema.integrations.id });

    if (!updated.length) return res.status(409).json({ error: 'Não foi possível concluir o emparelhamento. Gere um novo código.' });

    return res.status(200).json({
      connected: true,
      protocol: 'apigrade-connect',
      protocolVersion: '1.0',
      integration: { id: current.id, identifier: current.identifier, name: current.name, environment: current.environment },
      credentials: {
        apiKey: generatedKey.rawKey,
        webhookSigningSecret: signingSecret,
        eventHeader: 'X-ApiGrade-Key',
        eventEndpoint: `${getBaseOrigin(req)}/connect/v1/events/${current.id}`,
      },
      scopes: ['events:write', 'webhooks:verify'],
      warning: 'Credenciais emitidas uma única vez. Guarde-as apenas no backend seguro da aplicação cliente.',
    });
  });

  app.get('/api/integrations/:id/credentials', requireUserAuth, async (req: AuthedRequest, res: Response) => {
    const db = getDb();
    if (!db) return res.status(503).json({ error: 'Base de dados indisponível.' });
    const current = await ownedIntegration(req.currentUser!.id, String(req.params.id));
    if (!current) return res.status(404).json({ error: 'Integração não encontrada.' });
    const rows = await db.select().from(schema.integrationCredentials).where(
      and(eq(schema.integrationCredentials.integrationId, current.id), eq(schema.integrationCredentials.ownerId, req.currentUser!.id))
    );
    return res.json({ credentials: rows.map((row) => ({
      id: row.id, name: row.name, type: row.type, origin: row.origin, direction: row.direction,
      environment: row.environment, valueHint: row.valueHint, permissions: row.permissions,
      status: row.status, expiresAt: row.expiresAt, lastUsedAt: row.lastUsedAt, createdAt: row.createdAt,
    })) });
  });

  app.post('/api/integrations/:id/credentials', verifyCsrf, requireUserAuth, async (req: AuthedRequest, res: Response) => {
    const db = getDb();
    if (!db) return res.status(503).json({ error: 'Base de dados indisponível.' });
    const current = await ownedIntegration(req.currentUser!.id, String(req.params.id));
    if (!current) return res.status(404).json({ error: 'Integração não encontrada.' });
    const name = cleanText(req.body?.name, 100);
    const type = cleanText(req.body?.type, 40);
    const value = typeof req.body?.value === 'string' ? req.body.value : '';
    const origin = req.body?.origin === 'apigrade' ? 'apigrade' : 'external';
    const direction = ['inbound', 'outbound', 'both'].includes(req.body?.direction) ? req.body.direction : 'both';
    const environment = ENVIRONMENTS.has(req.body?.environment) ? req.body.environment : current.environment;
    if (!name || !CREDENTIAL_TYPES.has(type) || value.length < 8 || value.length > 8192) {
      return res.status(400).json({ error: 'Indique um nome, tipo suportado e credencial válida (8 a 8192 caracteres).' });
    }
    const id = `icr_${crypto.randomBytes(12).toString('hex')}`;
    const row = {
      id, ownerId: req.currentUser!.id, integrationId: current.id, name, type, origin, direction,
      environment, valueEncrypted: encryptSecret(value), valueHint: maskSecretHint(value),
      permissions: Array.isArray(req.body?.permissions) ? req.body.permissions.filter((x: unknown) => typeof x === 'string').slice(0, 30) : [],
      status: 'active', expiresAt: null, lastUsedAt: null, createdAt: new Date(), updatedAt: new Date(),
    };
    await db.insert(schema.integrationCredentials).values(row);
    return res.status(201).json({ credential: {
      id, name, type, origin, direction, environment, valueHint: row.valueHint, status: row.status,
      createdAt: row.createdAt, message: 'Credencial guardada de forma encriptada. O valor completo não será apresentado novamente.',
    } });
  });

  app.delete('/api/integrations/:id/credentials/:credentialId', verifyCsrf, requireUserAuth, async (req: AuthedRequest, res: Response) => {
    const db = getDb();
    if (!db) return res.status(503).json({ error: 'Base de dados indisponível.' });
    const current = await ownedIntegration(req.currentUser!.id, String(req.params.id));
    if (!current) return res.status(404).json({ error: 'Integração não encontrada.' });
    await db.update(schema.integrationCredentials).set({ status: 'revoked', updatedAt: new Date() }).where(
      and(
        eq(schema.integrationCredentials.id, String(req.params.credentialId)),
        eq(schema.integrationCredentials.integrationId, current.id),
        eq(schema.integrationCredentials.ownerId, req.currentUser!.id)
      )
    );
    return res.json({ ok: true });
  });

  app.get('/api/integrations/:id/routes', requireUserAuth, async (req: AuthedRequest, res: Response) => {
    const db = getDb();
    if (!db) return res.status(503).json({ error: 'Base de dados indisponível.' });
    const current = await ownedIntegration(req.currentUser!.id, String(req.params.id));
    if (!current) return res.status(404).json({ error: 'Integração não encontrada.' });
    const rows = await db.select().from(schema.integrationRoutes).where(
      and(eq(schema.integrationRoutes.sourceIntegrationId, current.id), eq(schema.integrationRoutes.ownerId, req.currentUser!.id))
    );
    return res.json({ routes: rows.map((r) => ({
      id: r.id, name: r.name, sourceIntegrationId: r.sourceIntegrationId,
      destinationIntegrationId: r.destinationIntegrationId, targetUrl: r.targetUrl,
      method: r.method, eventTypes: r.eventTypes, authType: r.authType, filters: r.filters,
      transform: r.transform, timeoutMs: r.timeoutMs, maxRetries: r.maxRetries,
      environment: r.environment, status: r.status, createdAt: r.createdAt, updatedAt: r.updatedAt,
    })) });
  });

  app.post('/api/integrations/:id/routes', verifyCsrf, requireUserAuth, async (req: AuthedRequest, res: Response) => {
    const db = getDb();
    if (!db) return res.status(503).json({ error: 'Base de dados indisponível.' });
    const source = await ownedIntegration(req.currentUser!.id, String(req.params.id));
    if (!source) return res.status(404).json({ error: 'Integração de origem não encontrada.' });
    const name = cleanText(req.body?.name, 100);
    const destinationIntegrationId = cleanText(req.body?.destinationIntegrationId, 80) || null;
    const targetUrl = cleanText(req.body?.targetUrl, 2048) || null;
    const method = cleanText(req.body?.method, 10).toUpperCase() || 'POST';
    const eventTypes = Array.isArray(req.body?.eventTypes) ? req.body.eventTypes.filter((x: unknown) => typeof x === 'string').slice(0, 100) : ['*'];
    const authType = cleanText(req.body?.authType, 30) || 'none';
    const authValue = typeof req.body?.authValue === 'string' ? req.body.authValue : '';
    const authHeaderName = cleanText(req.body?.authHeaderName, 80) || 'X-API-Key';
    if (!['none', 'hmac', 'bearer', 'api_key', 'basic', 'custom_header'].includes(authType)) {
      return res.status(400).json({ error: 'Tipo de autenticação inválido.' });
    }
    if (authType !== 'none' && authValue.length < 8) {
      return res.status(400).json({ error: 'Introduza uma credencial com pelo menos 8 caracteres.' });
    }
    if (authType === 'custom_header' && !/^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/.test(authHeaderName)) {
      return res.status(400).json({ error: 'Nome de cabeçalho inválido.' });
    }
    if (!name || !['POST', 'PUT', 'PATCH'].includes(method) || (!destinationIntegrationId && !targetUrl)) {
      return res.status(400).json({ error: 'Indique nome, método POST/PUT/PATCH e uma integração ou URL de destino.' });
    }
    let resolvedTargetUrl = targetUrl;
    if (destinationIntegrationId) {
      const destination = await ownedIntegration(req.currentUser!.id, destinationIntegrationId);
      if (!destination) return res.status(400).json({ error: 'A integração de destino não pertence à sua conta.' });
      resolvedTargetUrl = destination.baseUrl;
      if (!resolvedTargetUrl) return res.status(400).json({ error: 'A integração de destino ainda não tem URL principal configurado.' });
    }
    if (resolvedTargetUrl && !validateExternalUrl(resolvedTargetUrl, { requireHttps: process.env.NODE_ENV === 'production' }).ok) {
      return res.status(400).json({ error: 'URL de destino inválido ou não seguro.' });
    }
    const id = `irt_${crypto.randomBytes(12).toString('hex')}`;
    const now = new Date();
    await db.insert(schema.integrationRoutes).values({
      id, ownerId: req.currentUser!.id, name, sourceIntegrationId: source.id,
      destinationIntegrationId, targetUrl: resolvedTargetUrl, method, eventTypes,
      authType, authConfigEncrypted: authType === 'none' ? null : encryptSecret(JSON.stringify({ value: authValue, headerName: authHeaderName })), headersEncrypted: null,
      filters: isPlainRecord(req.body?.filters) ? req.body.filters : {},
      transform: isPlainRecord(req.body?.transform) ? req.body.transform : {},
      timeoutMs: 10000, maxRetries: 5,
      environment: source.environment, status: 'active', createdAt: now, updatedAt: now,
    });
    return res.status(201).json({ route: { id, name, sourceIntegrationId: source.id, destinationIntegrationId, targetUrl: resolvedTargetUrl, method, eventTypes, status: 'active', createdAt: now } });
  });

  const integrationEventHandler = async (req: Request, res: Response) => {
    const db = getDb();
    if (!db) return res.status(503).json({ error: 'Base de dados indisponível.' });
    const integrationId = String(req.params.id);
    const authHeader = typeof req.headers.authorization === 'string' ? req.headers.authorization : '';
    const bearer = authHeader.match(/^Bearer\s+(.+)$/i)?.[1];
    const providedKey = (typeof req.headers['x-apigrade-key'] === 'string' ? req.headers['x-apigrade-key'] : '') || bearer || '';
    if (!providedKey) return res.status(401).json({ error: 'Credencial de integração em falta.' });
    const rows = await db.select().from(schema.integrations).where(
      and(eq(schema.integrations.id, integrationId), eq(schema.integrations.status, 'active'), isNull(schema.integrations.deletedAt))
    ).limit(1);
    const integration = rows[0];
    if (!integration || !verifyTokenHash(providedKey, integration.apiKeyHash)) {
      return res.status(401).json({ error: 'Credencial de integração inválida.' });
    }
    const hopHeader = cleanText(req.headers['x-apigrade-hop'], 8);
    const incomingHop = /^\d+$/.test(hopHeader) ? Number(hopHeader) : 0;
    if (incomingHop > 5) return res.status(508).json({ error: 'Limite de encaminhamento atingido; evento bloqueado para evitar ciclos.' });
    const eventType = cleanText(req.body?.type ?? req.body?.event ?? req.headers['x-event-type'], 160);
    const externalEventId = cleanText(req.headers['x-event-id'] ?? req.headers['idempotency-key'] ?? req.body?.id, 180)
      || `evt_${crypto.randomBytes(12).toString('hex')}`;
    if (!eventType || !req.body || typeof req.body !== 'object' || Array.isArray(req.body)) {
      return res.status(400).json({ error: 'O evento deve conter um tipo e um payload JSON object.' });
    }
    const eventId = `iev_${crypto.randomBytes(12).toString('hex')}`;
    const safeHeaders = {
      'content-type': cleanText(req.headers['content-type'], 100),
      'x-event-type': eventType,
      'user-agent': cleanText(req.headers['user-agent'], 180),
      'x-apigrade-hop': String(incomingHop),
    };
    const inserted = await db.insert(schema.integrationEvents).values({
      id: eventId, ownerId: integration.ownerId, integrationId, externalEventId,
      eventType, environment: integration.environment, payload: req.body, safeHeaders,
      status: 'accepted', receivedAt: new Date(), processedAt: null,
    }).onConflictDoNothing().returning({ id: schema.integrationEvents.id });
    if (!inserted.length) {
      return res.status(200).json({ accepted: true, duplicate: true, eventId: externalEventId });
    }
    const routes = await db.select().from(schema.integrationRoutes).where(
      and(eq(schema.integrationRoutes.sourceIntegrationId, integrationId), eq(schema.integrationRoutes.ownerId, integration.ownerId), eq(schema.integrationRoutes.status, 'active'))
    );
    const matching = routes.filter((route) => Array.isArray(route.eventTypes) && ((route.eventTypes as string[]).includes('*') || (route.eventTypes as string[]).includes(eventType)));
    if (matching.length) {
      await db.insert(schema.integrationDeliveries).values(matching.map((route) => ({
        id: `idl_${crypto.randomBytes(12).toString('hex')}`,
        ownerId: integration.ownerId, eventId, routeId: route.id, status: 'pending',
        attempts: 0, maxAttempts: route.maxRetries, nextRetryAt: new Date(),
        httpStatus: 0, latencyMs: 0, responsePreview: '', errorMessage: null,
        createdAt: new Date(), updatedAt: new Date(),
      }))).onConflictDoNothing();
      await db.update(schema.integrationEvents).set({ status: 'queued', processedAt: new Date() }).where(eq(schema.integrationEvents.id, eventId));
    }
    return res.status(202).json({ accepted: true, duplicate: false, eventId, queuedDestinations: matching.length });
  };
  app.post('/api/integrations/:id/events', integrationEventHandler);
  app.post('/connect/v1/events/:id', integrationEventHandler);

  app.get('/api/integrations/:id/events', requireUserAuth, async (req: AuthedRequest, res: Response) => {
    const db = getDb();
    if (!db) return res.status(503).json({ error: 'Base de dados indisponível.' });
    const current = await ownedIntegration(req.currentUser!.id, String(req.params.id));
    if (!current) return res.status(404).json({ error: 'Integração não encontrada.' });
    const rows = await db.select().from(schema.integrationEvents).where(
      and(eq(schema.integrationEvents.integrationId, current.id), eq(schema.integrationEvents.ownerId, req.currentUser!.id))
    ).orderBy(desc(schema.integrationEvents.receivedAt)).limit(100);
    return res.json({ events: rows });
  });
  app.get('/api/integrations/:id/deliveries', requireUserAuth, async (req: AuthedRequest, res: Response) => {
    const db = getDb();
    if (!db) return res.status(503).json({ error: 'Base de dados indisponível.' });
    const current = await ownedIntegration(req.currentUser!.id, String(req.params.id));
    if (!current) return res.status(404).json({ error: 'Integração não encontrada.' });
    const rows = await db.select({
      delivery: schema.integrationDeliveries,
      event: schema.integrationEvents,
      route: schema.integrationRoutes,
    })
      .from(schema.integrationDeliveries)
      .innerJoin(schema.integrationEvents, eq(schema.integrationDeliveries.eventId, schema.integrationEvents.id))
      .innerJoin(schema.integrationRoutes, eq(schema.integrationDeliveries.routeId, schema.integrationRoutes.id))
      .where(and(
        eq(schema.integrationDeliveries.ownerId, req.currentUser!.id),
        eq(schema.integrationEvents.integrationId, current.id)
      ))
      .orderBy(desc(schema.integrationDeliveries.createdAt))
      .limit(100);
    return res.json({ deliveries: rows.map((row) => ({
      id: row.delivery.id, status: row.delivery.status, attempts: row.delivery.attempts,
      maxAttempts: row.delivery.maxAttempts, nextRetryAt: row.delivery.nextRetryAt,
      httpStatus: row.delivery.httpStatus, latencyMs: row.delivery.latencyMs,
      responsePreview: row.delivery.responsePreview, errorMessage: row.delivery.errorMessage,
      eventType: row.event.eventType, eventId: row.event.externalEventId,
      routeName: row.route.name, targetUrl: row.route.targetUrl,
      createdAt: row.delivery.createdAt, updatedAt: row.delivery.updatedAt,
    })) });
  });

  app.post('/api/integrations/:id/deliveries/:deliveryId/retry', verifyCsrf, requireUserAuth, async (req: AuthedRequest, res: Response) => {
    const db = getDb();
    if (!db) return res.status(503).json({ error: 'Base de dados indisponível.' });
    const current = await ownedIntegration(req.currentUser!.id, String(req.params.id));
    if (!current) return res.status(404).json({ error: 'Integração não encontrada.' });
    const rows = await db.select({ delivery: schema.integrationDeliveries })
      .from(schema.integrationDeliveries)
      .innerJoin(schema.integrationEvents, eq(schema.integrationDeliveries.eventId, schema.integrationEvents.id))
      .where(and(
        eq(schema.integrationDeliveries.id, String(req.params.deliveryId)),
        eq(schema.integrationDeliveries.ownerId, req.currentUser!.id),
        eq(schema.integrationEvents.integrationId, current.id)
      )).limit(1);
    if (!rows.length) return res.status(404).json({ error: 'Entrega não encontrada.' });
    await db.update(schema.integrationDeliveries).set({
      status: 'pending', attempts: 0, nextRetryAt: new Date(), errorMessage: null,
      updatedAt: new Date(),
    }).where(eq(schema.integrationDeliveries.id, rows[0].delivery.id));
    return res.json({ ok: true, message: 'Entrega colocada novamente na fila.' });
  });


  // Central registry of existing ApiGrade resources. The legacy resources remain authoritative;
  // this table only associates them with a central Integration without copying or deleting them.
  app.get('/api/integrations/:id/resources', requireUserAuth, async (req: AuthedRequest, res: Response) => {
    const db = getDb();
    if (!db) return res.status(503).json({ error: 'Base de dados indisponível.' });
    const ownerId = req.currentUser!.id;
    const current = await ownedIntegration(ownerId, String(req.params.id));
    if (!current) return res.status(404).json({ error: 'Integração não encontrada.' });
    const [primary, secondary, hooks, links] = await Promise.all([
      db.select({ id: schema.primaryApis.id, name: schema.primaryApis.name, status: schema.primaryApis.status, baseUrl: schema.primaryApis.baseUrl })
        .from(schema.primaryApis).where(eq(schema.primaryApis.ownerId, ownerId)),
      db.select({ id: schema.secondaryApis.id, name: schema.secondaryApis.name, status: schema.secondaryApis.status, primaryApiId: schema.secondaryApis.primaryApiId })
        .from(schema.secondaryApis).where(eq(schema.secondaryApis.ownerId, ownerId)),
      db.select({ id: schema.webhooks.id, name: schema.webhooks.name, status: schema.webhooks.status, direction: schema.webhooks.direction, targetUrl: schema.webhooks.targetUrl })
        .from(schema.webhooks).where(eq(schema.webhooks.ownerId, ownerId)),
      db.select().from(schema.integrationResourceLinks).where(
        and(eq(schema.integrationResourceLinks.ownerId, ownerId), eq(schema.integrationResourceLinks.integrationId, current.id))
      ),
    ]);
    return res.json({
      resources: [
        ...primary.map((r) => ({ ...r, resourceType: 'primary_api' as const, detail: r.baseUrl })),
        ...secondary.map((r) => ({ ...r, resourceType: 'secondary_api' as const, detail: r.primaryApiId })),
        ...hooks.map((r) => ({ ...r, resourceType: 'webhook' as const, detail: r.direction === 'outbound' ? r.targetUrl : 'Recepção de eventos' })),
      ],
      links: links.map((r) => ({ id: r.id, resourceType: r.resourceType, resourceId: r.resourceId, resourceName: r.resourceName, createdAt: r.createdAt })),
    });
  });

  app.post('/api/integrations/:id/resources', verifyCsrf, requireUserAuth, async (req: AuthedRequest, res: Response) => {
    const db = getDb();
    if (!db) return res.status(503).json({ error: 'Base de dados indisponível.' });
    const ownerId = req.currentUser!.id;
    const current = await ownedIntegration(ownerId, String(req.params.id));
    if (!current) return res.status(404).json({ error: 'Integração não encontrada.' });
    const resourceType = cleanText(req.body?.resourceType, 30);
    const resourceId = cleanText(req.body?.resourceId, 120);
    if (!['primary_api', 'secondary_api', 'webhook'].includes(resourceType) || !resourceId) {
      return res.status(400).json({ error: 'Tipo ou identificador de recurso inválido.' });
    }
    let resourceName = '';
    if (resourceType === 'primary_api') {
      const rows = await db.select({ id: schema.primaryApis.id, name: schema.primaryApis.name }).from(schema.primaryApis)
        .where(and(eq(schema.primaryApis.id, resourceId), eq(schema.primaryApis.ownerId, ownerId))).limit(1);
      resourceName = rows[0]?.name ?? '';
    } else if (resourceType === 'secondary_api') {
      const rows = await db.select({ id: schema.secondaryApis.id, name: schema.secondaryApis.name }).from(schema.secondaryApis)
        .where(and(eq(schema.secondaryApis.id, resourceId), eq(schema.secondaryApis.ownerId, ownerId))).limit(1);
      resourceName = rows[0]?.name ?? '';
    } else {
      const rows = await db.select({ id: schema.webhooks.id, name: schema.webhooks.name }).from(schema.webhooks)
        .where(and(eq(schema.webhooks.id, resourceId), eq(schema.webhooks.ownerId, ownerId))).limit(1);
      resourceName = rows[0]?.name ?? '';
    }
    if (!resourceName) return res.status(404).json({ error: 'O recurso não existe ou não pertence à sua conta.' });
    const id = `irl_${crypto.randomBytes(12).toString('hex')}`;
    const inserted = await db.insert(schema.integrationResourceLinks).values({
      id, ownerId, integrationId: current.id, resourceType, resourceId, resourceName, createdAt: new Date(),
    }).onConflictDoNothing().returning();
    if (!inserted.length) return res.status(409).json({ error: 'Este recurso já está associado a outra integração.' });
    return res.status(201).json({ link: { id, resourceType, resourceId, resourceName } });
  });

  app.delete('/api/integrations/:id/resources/:linkId', verifyCsrf, requireUserAuth, async (req: AuthedRequest, res: Response) => {
    const db = getDb();
    if (!db) return res.status(503).json({ error: 'Base de dados indisponível.' });
    const ownerId = req.currentUser!.id;
    const current = await ownedIntegration(ownerId, String(req.params.id));
    if (!current) return res.status(404).json({ error: 'Integração não encontrada.' });
    const removed = await db.delete(schema.integrationResourceLinks).where(and(
      eq(schema.integrationResourceLinks.id, String(req.params.linkId)),
      eq(schema.integrationResourceLinks.integrationId, current.id),
      eq(schema.integrationResourceLinks.ownerId, ownerId)
    )).returning({ id: schema.integrationResourceLinks.id });
    if (!removed.length) return res.status(404).json({ error: 'Associação não encontrada.' });
    return res.json({ ok: true });
  });


}


/**
 * Durable integration delivery worker. Called by the authenticated platform cron.
 * Claims pending rows before network I/O so overlapping cron invocations do not
 * intentionally process the same delivery at the same time.
 */
export async function processPendingIntegrationDeliveries(limit = 20): Promise<{ claimed: number; delivered: number; retrying: number; deadLetter: number }> {
  const db = getDb();
  if (!db) throw new Error('A base de dados não está configurada.');
  const now = new Date();
  const staleClaimBefore = new Date(now.getTime() - 10 * 60 * 1000);
  await db.update(schema.integrationDeliveries).set({ status: 'pending', updatedAt: now }).where(and(
    eq(schema.integrationDeliveries.status, 'processing'),
    lte(schema.integrationDeliveries.updatedAt, staleClaimBefore)
  ));
  const candidates = await db.select({
    delivery: schema.integrationDeliveries,
    route: schema.integrationRoutes,
    event: schema.integrationEvents,
    source: schema.integrations,
  })
    .from(schema.integrationDeliveries)
    .innerJoin(schema.integrationRoutes, eq(schema.integrationDeliveries.routeId, schema.integrationRoutes.id))
    .innerJoin(schema.integrationEvents, eq(schema.integrationDeliveries.eventId, schema.integrationEvents.id))
    .innerJoin(schema.integrations, eq(schema.integrationRoutes.sourceIntegrationId, schema.integrations.id))
    .where(and(
      eq(schema.integrationDeliveries.status, 'pending'),
      or(lte(schema.integrationDeliveries.nextRetryAt, now), isNull(schema.integrationDeliveries.nextRetryAt)),
      eq(schema.integrationRoutes.status, 'active'),
      eq(schema.integrations.status, 'active')
    ))
    .limit(Math.max(1, Math.min(limit, 50)));

  let delivered = 0;
  let retrying = 0;
  let deadLetter = 0;
  let claimed = 0;
  for (const item of candidates) {
    if (item.delivery.nextRetryAt && item.delivery.nextRetryAt > now) continue;
    const attempt = item.delivery.attempts + 1;
    const claim = await db.update(schema.integrationDeliveries).set({
      status: 'processing',
      attempts: attempt,
      updatedAt: new Date(),
    }).where(and(
      eq(schema.integrationDeliveries.id, item.delivery.id),
      eq(schema.integrationDeliveries.status, 'pending')
    )).returning({ id: schema.integrationDeliveries.id });
    if (!claim.length) continue;
    claimed += 1;

    const targetUrl = item.route.targetUrl;
    const started = Date.now();
    try {
      if (!targetUrl) throw new Error('A ligação não tem URL de destino configurado.');
      const checked = validateExternalUrl(targetUrl, { requireHttps: process.env.NODE_ENV === 'production' });
      if (!checked.ok) throw new Error(checked.error);
      const transformed = applyIntegrationRouteRules(item.event.payload, item.route.filters, item.route.transform);
      if (!transformed.matched) {
        await db.update(schema.integrationDeliveries).set({ status: 'skipped', errorMessage: 'Evento não corresponde aos filtros desta ligação.', updatedAt: new Date() }).where(eq(schema.integrationDeliveries.id, item.delivery.id));
        continue;
      }
      const payloadString = JSON.stringify(transformed.payload);
      const incomingHop = Number((item.event.safeHeaders as Record<string, string>)?.['x-apigrade-hop'] || '0');
      if (incomingHop >= 5) {
        await db.update(schema.integrationDeliveries).set({ status: 'dead_letter', errorMessage: 'Limite de encaminhamento atingido; possível ciclo detectado.', updatedAt: new Date() }).where(eq(schema.integrationDeliveries.id, item.delivery.id));
        deadLetter += 1;
        continue;
      }
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        'Accept': 'application/json',
        'User-Agent': 'ApiGrade-Integration-Dispatcher/1.0',
        'X-Event-Id': item.event.externalEventId,
        'X-Event-Type': item.event.eventType,
        'Idempotency-Key': item.event.externalEventId,
        'X-ApiGrade-Hop': String(incomingHop + 1),
      };
      if (item.route.authType !== 'none' && item.route.authConfigEncrypted) {
        const authConfig = JSON.parse(decryptSecret(item.route.authConfigEncrypted)) as { value?: string; headerName?: string };
        const secret = authConfig.value || '';
        if (item.route.authType === 'hmac') {
          const signed = signHmacPayload(secret, payloadString);
          headers['X-ApiGrade-Signature'] = signed.signatureHeader;
          headers['X-ApiGrade-Timestamp'] = String(signed.timestamp);
        } else if (item.route.authType === 'bearer') {
          headers.Authorization = `Bearer ${secret}`;
        } else if (item.route.authType === 'basic') {
          headers.Authorization = `Basic ${Buffer.from(secret, 'utf8').toString('base64')}`;
        } else if (item.route.authType === 'api_key' || item.route.authType === 'custom_header') {
          headers[authConfig.headerName || 'X-API-Key'] = secret;
        }
      }
      const response = await safeExternalFetch(targetUrl, {
        method: item.route.method || 'POST',
        headers,
        body: payloadString,
        signal: AbortSignal.timeout(Math.max(1000, Math.min(item.route.timeoutMs, 30000))),
      }, { requireHttps: process.env.NODE_ENV === 'production', maxRedirects: 2 });
      const responseText = String(redactSensitiveData((await response.text()).slice(0, 4000))).slice(0, 4000);
      const latencyMs = Date.now() - started;
      if (response.ok) {
        await db.update(schema.integrationDeliveries).set({
          status: 'delivered', httpStatus: response.status, latencyMs,
          responsePreview: responseText, errorMessage: null, updatedAt: new Date(),
        }).where(eq(schema.integrationDeliveries.id, item.delivery.id));
        delivered += 1;
      } else {
        const terminal = attempt >= item.delivery.maxAttempts;
        const delay = Math.min(60 * 60 * 1000, 1500 * (2 ** Math.min(attempt - 1, 10)));
        await db.update(schema.integrationDeliveries).set({
          status: terminal ? 'dead_letter' : 'pending',
          httpStatus: response.status, latencyMs, responsePreview: responseText,
          errorMessage: `HTTP ${response.status}`,
          nextRetryAt: terminal ? null : new Date(Date.now() + delay),
          updatedAt: new Date(),
        }).where(eq(schema.integrationDeliveries.id, item.delivery.id));
        if (terminal) deadLetter += 1; else retrying += 1;
      }
    } catch (error) {
      const terminal = attempt >= item.delivery.maxAttempts;
      const delay = Math.min(60 * 60 * 1000, 1500 * (2 ** Math.min(attempt - 1, 10)));
      await db.update(schema.integrationDeliveries).set({
        status: terminal ? 'dead_letter' : 'pending',
        latencyMs: Date.now() - started,
        errorMessage: error instanceof Error ? error.message.slice(0, 500) : 'Falha de entrega.',
        nextRetryAt: terminal ? null : new Date(Date.now() + delay),
        updatedAt: new Date(),
      }).where(eq(schema.integrationDeliveries.id, item.delivery.id));
      if (terminal) deadLetter += 1; else retrying += 1;
    }
  }
  return { claimed, delivered, retrying, deadLetter };
}
