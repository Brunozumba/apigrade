import crypto from 'node:crypto';
import type { Request, Response } from 'express';
import type { HttpMethod, OnboardingProvisionBundle } from '../shared/types.ts';
import {
  decryptSecret,
  encryptSecret,
  generateOpaqueToken,
  generatePrefixedKey,
  maskSecretHint,
} from './crypto.ts';
import { dispatchEvent } from './dispatcher.ts';
import { runSecondaryApiConformityTest, runWebhookConformityTest } from './discovery.ts';
import {
  buildUniqueWebhookSlug,
  buildWorkspaceBaseUrls,
  slugifyEndpointName,
  slugifyWebhookSlug,
} from './engine.ts';
import {
  store,
  type PrimaryApiInternal,
  type SecondaryApiInternal,
  type UserInternal,
  type WebhookInternal,
} from './store.ts';

export const MANAGED_METHODS: HttpMethod[] = [
  'GET',
  'POST',
  'PUT',
  'PATCH',
  'DELETE',
  'HEAD',
  'OPTIONS',
];

export interface ManagedCallResult {
  status: number;
  latencyMs: number;
  headers: Record<string, string>;
  body: string;
}

export function findManagedPrimaryApi(slugOrUrl: string): PrimaryApiInternal | null {
  const trimmed = slugOrUrl.trim();
  const urlMatch = trimmed.match(/\/managed\/([a-z0-9-]+)/i);
  const candidate = (urlMatch?.[1] || trimmed).toLowerCase();
  if (!candidate) return null;
  return (
    store.state.primaryApis.find(
      (p) => p.isManaged && p.managedSlug?.toLowerCase() === candidate
    ) ?? null
  );
}

export function executeManagedPrimaryApiRequest(args: {
  primary: PrimaryApiInternal;
  method: HttpMethod;
  subPath: string;
  queryParams: Record<string, string>;
  bodyString: string;
  emitEvents?: boolean;
}): ManagedCallResult {
  const startedAt = Date.now();
  const { primary, method, subPath, queryParams, bodyString, emitEvents = true } = args;

  primary.managedRecords ??= [];
  const cleanSub = subPath.replace(/^\/+|\/+$/g, '');
  const now = new Date().toISOString();

  const responseHeaders: Record<string, string> = {
    'content-type': 'application/json; charset=utf-8',
    allow: primary.allowedMethods.join(', '),
    'x-apigrade-managed-api': primary.managedSlug || primary.id,
  };

  if (method === 'OPTIONS') {
    return {
      status: 204,
      latencyMs: Math.max(1, Date.now() - startedAt),
      headers: responseHeaders,
      body: '',
    };
  }

  if (method === 'HEAD') {
    return {
      status: 200,
      latencyMs: Math.max(1, Date.now() - startedAt),
      headers: responseHeaders,
      body: '',
    };
  }

  if (method === 'GET') {
    if (cleanSub) {
      const found = primary.managedRecords.find((r) => String(r['id'] ?? '') === cleanSub);
      if (found) {
        return {
          status: 200,
          latencyMs: Math.max(1, Date.now() - startedAt),
          headers: responseHeaders,
          body: JSON.stringify({
            ok: true,
            api: primary.name,
            slug: primary.managedSlug,
            record: found,
            timestamp: now,
          }),
        };
      }
    }

    const limit = Math.max(1, Math.min(50, Number(queryParams['limit']) || 25));
    const records = primary.managedRecords.slice(0, limit);
    return {
      status: 200,
      latencyMs: Math.max(1, Date.now() - startedAt),
      headers: responseHeaders,
      body: JSON.stringify({
        ok: true,
        api: primary.name,
        slug: primary.managedSlug,
        resource: cleanSub || 'records',
        count: records.length,
        records,
        timestamp: now,
      }),
    };
  }

  let parsedBody: Record<string, unknown> = {};
  if (bodyString && bodyString.trim()) {
    try {
      const parsed = JSON.parse(bodyString) as unknown;
      parsedBody =
        parsed && typeof parsed === 'object' && !Array.isArray(parsed)
          ? (parsed as Record<string, unknown>)
          : { value: parsed };
    } catch {
      parsedBody = { raw: bodyString.slice(0, 1000) };
    }
  }

  if (method === 'POST') {
    const newRecord: Record<string, unknown> = {
      id: `rec_${crypto.randomBytes(6).toString('hex')}`,
      ...parsedBody,
      createdAt: now,
      updatedAt: now,
    };
    primary.managedRecords.unshift(newRecord);
    if (primary.managedRecords.length > 100) {
      primary.managedRecords.length = 100;
    }
    store.save();

    if (emitEvents) {
      void dispatchEvent({
        ownerId: primary.ownerId,
        eventName: primary.pollingEventName || 'record.created',
        payload: {
          api: primary.name,
          slug: primary.managedSlug,
          action: 'created',
          record: newRecord,
        },
        sourceType: 'api_proxy',
        sourceId: primary.id,
      });
    }

    return {
      status: 201,
      latencyMs: Math.max(1, Date.now() - startedAt),
      headers: responseHeaders,
      body: JSON.stringify({
        ok: true,
        api: primary.name,
        record: newRecord,
        timestamp: now,
      }),
    };
  }

  if (method === 'PUT' || method === 'PATCH') {
    const targetId = cleanSub || String(parsedBody['id'] ?? primary.managedRecords[0]?.['id'] ?? '');
    const existing = primary.managedRecords.find((r) => String(r['id'] ?? '') === targetId);
    const updated: Record<string, unknown> = existing
      ? { ...existing, ...parsedBody, id: existing['id'], updatedAt: now }
      : { id: targetId || `rec_${crypto.randomBytes(6).toString('hex')}`, ...parsedBody, createdAt: now, updatedAt: now };

    if (existing) {
      Object.assign(existing, updated);
    } else {
      primary.managedRecords.unshift(updated);
    }
    store.save();

    if (emitEvents) {
      void dispatchEvent({
        ownerId: primary.ownerId,
        eventName: 'data.updated',
        payload: { api: primary.name, slug: primary.managedSlug, action: 'updated', record: updated },
        sourceType: 'api_proxy',
        sourceId: primary.id,
      });
    }

    return {
      status: 200,
      latencyMs: Math.max(1, Date.now() - startedAt),
      headers: responseHeaders,
      body: JSON.stringify({ ok: true, api: primary.name, record: updated, timestamp: now }),
    };
  }

  if (method === 'DELETE') {
    const targetId = cleanSub || String(parsedBody['id'] ?? '');
    const idx = targetId
      ? primary.managedRecords.findIndex((r) => String(r['id'] ?? '') === targetId)
      : -1;
    let deleted: Record<string, unknown> | null = null;
    if (idx !== -1) {
      [deleted] = primary.managedRecords.splice(idx, 1);
      store.save();
    }
    if (emitEvents && deleted) {
      void dispatchEvent({
        ownerId: primary.ownerId,
        eventName: 'record.deleted',
        payload: { api: primary.name, slug: primary.managedSlug, action: 'deleted', record: deleted },
        sourceType: 'api_proxy',
        sourceId: primary.id,
      });
    }
    return {
      status: 200,
      latencyMs: Math.max(1, Date.now() - startedAt),
      headers: responseHeaders,
      body: JSON.stringify({ ok: true, deleted: Boolean(deleted), id: targetId || null, timestamp: now }),
    };
  }

  return {
    status: 200,
    latencyMs: Math.max(1, Date.now() - startedAt),
    headers: responseHeaders,
    body: JSON.stringify({ ok: true, api: primary.name, method, timestamp: now }),
  };
}

export function handleManagedApiHttpRequest(req: Request, res: Response): void {
  const match = req.path.match(/^\/managed\/([a-z0-9-]+)(\/.*)?$/i);
  const slug = (match?.[1] ?? '').toLowerCase();
  const subPath = match?.[2] ?? '';

  const primary = findManagedPrimaryApi(slug);
  if (!primary) {
    res.status(404).json({ error: 'API gerida não encontrada.' });
    return;
  }
  if (primary.status !== 'active') {
    res.status(403).json({ error: 'Esta API gerida encontra-se suspensa.' });
    return;
  }

  const method = req.method.toUpperCase() as HttpMethod;
  if (method !== 'OPTIONS' && !primary.allowedMethods.includes(method)) {
    res.status(405).json({ error: `Método HTTP ${method} não autorizado nesta API.` });
    return;
  }

  // Enforce primary API auth if configured (skip for OPTIONS preflight)
  if (method !== 'OPTIONS' && primary.authType !== 'none' && primary.secretEncrypted) {
    let expectedSecret = '';
    try {
      expectedSecret = decryptSecret(primary.secretEncrypted);
    } catch {
      res.status(503).json({ error: 'Credenciais da API precisam de ser reintroduzidas.' });
      return;
    }
    let provided = '';
    if (primary.authType === 'bearer') {
      const auth = typeof req.headers.authorization === 'string' ? req.headers.authorization : '';
      provided = auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';
    } else if (primary.authType === 'basic') {
      const auth = typeof req.headers.authorization === 'string' ? req.headers.authorization : '';
      const rawB64 = auth.startsWith('Basic ') ? auth.slice(6).trim() : '';
      provided = rawB64 ? Buffer.from(rawB64, 'base64').toString('utf8') : '';
    } else {
      const headerKey = (primary.authHeaderName || 'X-API-Key').toLowerCase();
      provided = typeof req.headers[headerKey] === 'string' ? String(req.headers[headerKey]).trim() : '';
    }
    const a = Buffer.from(provided, 'utf8');
    const b = Buffer.from(expectedSecret, 'utf8');
    if (!a.length || a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
      res.setHeader('WWW-Authenticate', primary.authType === 'bearer' ? 'Bearer' : 'API-Key');
      res.status(401).json({ error: 'Credencial de acesso ausente ou inválida para esta API.' });
      return;
    }
  }

  const queryParams: Record<string, string> = {};
  for (const [k, v] of Object.entries(req.query)) {
    if (typeof v === 'string') queryParams[k] = v;
  }
  const rawBody =
    (req as Request & { rawBody?: string }).rawBody ??
    (req.body && typeof req.body === 'object' ? JSON.stringify(req.body) : '');

  const result = executeManagedPrimaryApiRequest({
    primary,
    method,
    subPath,
    queryParams,
    bodyString: rawBody,
    emitEvents: true,
  });

  primary.totalRequests += 1;
  primary.totalLatencyMs += result.latencyMs;
  store.save();

  for (const [k, v] of Object.entries(result.headers)) {
    res.setHeader(k, v);
  }
  res.status(result.status);
  if (!result.body) {
    res.end();
    return;
  }
  try {
    res.json(JSON.parse(result.body));
  } catch {
    res.send(result.body);
  }
}

export function createManagedPrimaryApi(args: {
  owner: UserInternal;
  name: string;
  description?: string;
  origin: string;
  allowedMethods?: HttpMethod[];
  pollingEventName?: string;
}): { primary: PrimaryApiInternal; rawPrimaryKey: string; rawWebhookSecret: string } {
  const { owner, name, description, origin } = args;
  const cleanOrigin = origin.replace(/\/+$/, '');
  const now = new Date().toISOString();

  const baseSlug = slugifyWebhookSlug(name);
  let managedSlug = baseSlug;
  let suffix = 1;
  while (store.state.primaryApis.some((p) => p.managedSlug === managedSlug)) {
    managedSlug = `${baseSlug}-${crypto.randomBytes(2).toString('hex')}`;
    suffix += 1;
    if (suffix > 10) break;
  }

  const generatedPrimaryKey = generatePrefixedKey('ag_live');
  const generatedWhSecret = generatePrefixedKey('whsec');

  const primary: PrimaryApiInternal = {
    id: `pri_${crypto.randomBytes(8).toString('hex')}`,
    ownerId: owner.id,
    name: name.trim().slice(0, 120),
    description:
      description?.trim().slice(0, 400) ||
      'API Principal gerida automaticamente pelo ApiGrade, pronta para receber dados e alimentar até 10 APIs secundárias e webhooks.',
    baseUrl: `${cleanOrigin}/managed/${managedSlug}`,
    authType: 'api_key',
    authHeaderName: 'X-API-Key',
    secretEncrypted: encryptSecret(generatedPrimaryKey.rawKey),
    maskedSecretHint: maskSecretHint(generatedPrimaryKey.rawKey),
    customHeaders: {},
    allowedMethods: args.allowedMethods?.length ? args.allowedMethods : [...MANAGED_METHODS],
    defaultParams: {},
    defaultPayload: JSON.stringify({ status: 'active', source: managedSlug }, null, 2),
    endpoints: [
      { id: 'ep_get', path: '/', method: 'GET', description: 'Listar registos activos da API' },
      { id: 'ep_post', path: '/', method: 'POST', description: 'Criar registo e disparar eventos para webhooks' },
      { id: 'ep_patch', path: '/:id', method: 'PATCH', description: 'Actualizar registo existente' },
      { id: 'ep_del', path: '/:id', method: 'DELETE', description: 'Remover registo por ID' },
    ],
    inboundWebhookToken: `whi_${generateOpaqueToken(16)}`,
    webhookSigningSecretEncrypted: encryptSecret(generatedWhSecret.rawKey),
    pollingEnabled: false,
    pollingIntervalSec: 60,
    pollingEventName: args.pollingEventName || 'data.updated',
    lastPolledAt: null,
    lastPollHash: null,
    status: 'active',
    isManaged: true,
    managedSlug,
    managedRecords: [
      {
        id: `rec_${crypto.randomBytes(4).toString('hex')}`,
        title: 'Registo Inicial ApiGrade',
        status: 'active',
        workspace: owner.fullName,
        createdAt: now,
      },
    ],
    totalRequests: 0,
    totalLatencyMs: 0,
    lastTestAt: now,
    lastTestStatus: 'passed',
    lastTestHttpStatus: 200,
    lastTestLatencyMs: 2,
    lastTestError: null,
    createdAt: now,
    updatedAt: now,
  };

  store.state.primaryApis.unshift(primary);
  store.save();

  return {
    primary,
    rawPrimaryKey: generatedPrimaryKey.rawKey,
    rawWebhookSecret: generatedWhSecret.rawKey,
  };
}

export async function provisionStarterWorkspaceForUser(
  user: UserInternal,
  origin: string,
  ipAddress: string
): Promise<OnboardingProvisionBundle> {
  const cleanOrigin = origin.replace(/\/+$/, '');
  const firstName = user.fullName.trim().split(/\s+/)[0] || 'Workspace';
  const now = new Date().toISOString();

  // 1. Auto-generate live Managed Primary API
  const { primary } = createManagedPrimaryApi({
    owner: user,
    name: `API Principal — ${firstName}`,
    origin: cleanOrigin,
    pollingEventName: 'data.updated',
  });

  // 2. Auto-generate 1 live Secondary API consuming the Primary API (user can still generate 9 more = 10 total)
  const baseSecSlug = slugifyEndpointName(`${firstName}-api`, 1);
  let secSlug = baseSecSlug;
  while (store.state.secondaryApis.some((s) => s.slug === secSlug)) {
    secSlug = `${baseSecSlug}-${crypto.randomBytes(2).toString('hex')}`;
  }
  const generatedSecKey = generatePrefixedKey('ag_live');
  const sec: SecondaryApiInternal = {
    id: `sec_${crypto.randomBytes(8).toString('hex')}`,
    ownerId: user.id,
    primaryApiId: primary.id,
    name: `API ${firstName} — 01 (Inicial)`,
    slug: secSlug,
    webhookIngestToken: `ing_${generateOpaqueToken(16)}`,
    linkedWebhookId: null,
    apiKeyHash: generatedSecKey.keyHash,
    keyPrefix: generatedSecKey.keyPrefix,
    status: 'active',
    subscribedEvents: ['*'],
    allowedMethods: [...primary.allowedMethods],
    rateLimitPerMin: store.state.settings.defaultRateLimitPerMin || 120,
    totalRequests: 0,
    successCount: 0,
    failureCount: 0,
    totalLatencyMs: 0,
    lastUsedAt: null,
    createdAt: now,
    updatedAt: now,
  };
  store.state.secondaryApis.unshift(sec);

  // 3. Auto-generate 1 live HMAC-secured Webhook paired with the Primary & Secondary API
  const existingSlugs = new Set(
    store.state.webhooks.map((w) => (w.slug || w.ingestToken || '').toLowerCase()).filter(Boolean)
  );
  const webhookSlug = buildUniqueWebhookSlug(`${firstName}-webhook`, existingSlugs);
  const generatedWhSecret = generatePrefixedKey('whsec');

  const wh: WebhookInternal = {
    id: `wh_${crypto.randomBytes(8).toString('hex')}`,
    ownerId: user.id,
    name: `Webhook Principal — ${firstName}`,
    slug: webhookSlug,
    direction: 'inbound',
    targetUrl: '',
    ingestToken: webhookSlug,
    primaryApiId: primary.id,
    secondaryApiId: sec.id,
    parentWebhookId: null,
    variantIndex: null,
    subscribedEvents: ['*'],
    customHeaders: {},
    authType: 'hmac',
    authHeaderName: 'X-ApiGrade-Signature',
    method: 'POST',
    signingSecretEncrypted: encryptSecret(generatedWhSecret.rawKey),
    signingSecretHint: maskSecretHint(generatedWhSecret.rawKey),
    maxRetries: 3,
    retryBackoffMs: 1500,
    status: 'active',
    deliveredCount: 0,
    failedCount: 0,
    lastTriggeredAt: null,
    createdAt: now,
    updatedAt: now,
  };
  sec.linkedWebhookId = wh.id;
  store.state.webhooks.unshift(wh);
  store.save();

  // 4. Run fast live conformity tests on BOTH the generated API and Webhook immediately
  const [apiConformity, webhookConformity] = await Promise.all([
    runSecondaryApiConformityTest({
      secondary: sec,
      primary,
      rawApiKey: generatedSecKey.rawKey,
      origin: cleanOrigin,
    }),
    runWebhookConformityTest({
      webhook: wh,
      ownerId: user.id,
      origin: cleanOrigin,
    }),
  ]);

  primary.lastTestAt = new Date().toISOString();
  primary.lastTestStatus = apiConformity.ok ? 'passed' : 'warning';
  primary.lastTestHttpStatus = apiConformity.httpStatus;
  primary.lastTestLatencyMs = apiConformity.latencyMs;
  store.save();

  store.addAudit({
    actorId: user.id,
    actorEmail: user.email,
    actorRole: user.role,
    scope: 'user',
    action: 'workspace.auto_provisioned',
    targetType: 'user',
    targetId: user.id,
    metadata: {
      primaryApiId: primary.id,
      secondaryApiId: sec.id,
      webhookId: wh.id,
      apiTestOk: apiConformity.ok,
      webhookTestOk: webhookConformity.ok,
    },
    ipAddress,
  });

  return {
    baseUrls: {
      origin: cleanOrigin,
      ...buildWorkspaceBaseUrls(cleanOrigin),
    },
    primaryApi: store.toPublicPrimaryApi(primary, cleanOrigin),
    secondaryApi: store.toPublicSecondaryApi(sec, cleanOrigin),
    plainApiKey: generatedSecKey.rawKey,
    webhook: store.toPublicWebhook(wh, cleanOrigin),
    plainSigningSecret: generatedWhSecret.rawKey,
    conformity: {
      api: apiConformity,
      webhook: webhookConformity,
    },
  };
}
