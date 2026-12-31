import crypto from 'node:crypto';
import type { Express, Request, Response, NextFunction } from 'express';
import {
  DEFAULT_INTEGRATION_CATEGORIES,
  INTEGRATION_SUGGESTED_EVENTS,
  type IntegrationApiPublic,
  type IntegrationCredentialType,
  type IntegrationEndpointPublic,
  type IntegrationEnvironment,
  type IntegrationEventPublic,
  type IntegrationFilterRule,
  type IntegrationHttpMethod,
  type IntegrationProvisionSecrets,
  type IntegrationRouteTargetPublic,
  type IntegrationStatus,
  type IntegrationTransformConfig,
  type IntegrationWebhookPublic,
} from '../shared/integrations.ts';
import {
  getBaseOrigin,
  getClientIp,
  requireUserAuth,
  verifyCsrf,
  type AuthedRequest,
} from './authRoutes.ts';
import {
  encryptSecret,
  generateOpaqueToken,
  generatePrefixedKey,
  hashToken,
  maskSecretHint,
  validateExternalUrl,
} from './crypto.ts';
import {
  appendIntegrationAudit,
  appendIntegrationLog,
  applyDeclarativeTransform,
  buildConnectionPublic,
  buildUniqueIntegrationSlug,
  computeIntegrationMonitoring,
  createEncryptedCredentialRecord,
  defaultSecurityConfig,
  dispatchIntegrationEvent,
  evaluateFilters,
  generateCredentialValueForType,
  processDueIntegrationRetries,
  retryIntegrationDelivery,
  runLiveHttpTest,
  slugifyIntegrationName,
  toPublicCredential,
  toPublicIntegration,
  verifyInboundWebhookCredentials,
} from './integrationEngine.ts';
import { store, type IntegrationInternal } from './store.ts';

const VALID_ENVS: IntegrationEnvironment[] = ['production', 'development', 'test'];
const VALID_METHODS: IntegrationHttpMethod[] = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS', 'HEAD'];
const VALID_CRED_TYPES: IntegrationCredentialType[] = [
  'api_key',
  'api_secret',
  'bearer_token',
  'oauth2_client_id',
  'oauth2_client_secret',
  'webhook_secret',
  'hmac_secret',
  'basic_auth',
  'custom_header',
  'custom_token',
];
const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;

function safeColor(input: unknown, fallback = '#1D4ED8'): string {
  if (typeof input === 'string' && HEX_COLOR_RE.test(input.trim())) {
    return input.trim().toUpperCase();
  }
  return fallback;
}

function safeEnv(input: unknown, fallback: IntegrationEnvironment = 'production'): IntegrationEnvironment {
  if (typeof input === 'string' && VALID_ENVS.includes(input as IntegrationEnvironment)) {
    return input as IntegrationEnvironment;
  }
  return fallback;
}

function safeMethod(input: unknown, fallback: IntegrationHttpMethod = 'POST'): IntegrationHttpMethod {
  if (typeof input === 'string') {
    const up = input.toUpperCase() as IntegrationHttpMethod;
    if (VALID_METHODS.includes(up)) return up;
  }
  return fallback;
}

function safeStatus(input: unknown, fallback: IntegrationStatus = 'active'): IntegrationStatus {
  return input === 'suspended' ? 'suspended' : input === 'active' ? 'active' : fallback;
}

function parseHeaders(input: unknown): Record<string, string> {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return {};
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(input as Record<string, unknown>)) {
    const key = k.trim();
    if (!key || !/^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/.test(key)) continue;
    const val = String(v ?? '').trim();
    if (/[\r\n]/.test(val) || val.length > 4096) continue;
    out[key] = val;
  }
  return out;
}

function parseTags(input: unknown): string[] {
  if (Array.isArray(input)) {
    return [...new Set(input.map((t) => String(t ?? '').trim()).filter(Boolean))].slice(0, 20);
  }
  if (typeof input === 'string') {
    return [...new Set(input.split(',').map((t) => t.trim()).filter(Boolean))].slice(0, 20);
  }
  return [];
}

function parseTransform(input: unknown): IntegrationTransformConfig {
  if (!input || typeof input !== 'object') return { mode: 'passthrough' };
  const raw = input as Partial<IntegrationTransformConfig>;
  const mode = raw.mode === 'rules' || raw.mode === 'template' ? raw.mode : 'passthrough';
  return {
    mode,
    rules: Array.isArray(raw.rules) ? raw.rules : [],
    template: raw.template && typeof raw.template === 'object' ? raw.template : undefined,
    dropUnmapped: Boolean(raw.dropUnmapped),
  };
}

function parseFilters(input: unknown): IntegrationFilterRule[] {
  if (!Array.isArray(input)) return [];
  return input.filter(
    (f): f is IntegrationFilterRule =>
      Boolean(f) && typeof f === 'object' && typeof (f as IntegrationFilterRule).field === 'string'
  );
}

function getEffectiveOrigin(req: Request): string {
  const custom = (process.env['PUBLIC_WEBHOOK_ORIGIN'] ?? '').trim().replace(/\/+$/, '');
  if (custom && /^https?:\/\//i.test(custom)) return custom;
  return getBaseOrigin(req).replace(/\/+$/, '');
}

function decorateWebhook(w: IntegrationWebhookPublic, origin: string): IntegrationWebhookPublic {
  const base = origin.replace(/\/+$/, '');
  if (w.direction === 'inbound' && w.ingestToken) {
    return { ...w, ingestUrl: `${base}/api/integrations/ingest/${w.ingestToken}` };
  }
  return w;
}

function findOwnedIntegration(id: string, ownerId: string): IntegrationInternal | undefined {
  store.ensureIntegrationCollections();
  return (store.state.integrations ?? []).find((i) => i.id === id && i.ownerId === ownerId);
}

// ============================================================================
// Public Integration API Authentication (Integration API Key ONLY — no admin)
// ============================================================================

export interface PublicApiRequest extends Request {
  integration?: IntegrationInternal;
}

export function requireIntegrationApiKey(req: PublicApiRequest, res: Response, next: NextFunction): void {
  store.ensureIntegrationCollections();
  const keyHeader =
    (typeof req.headers['x-apigrade-key'] === 'string' && req.headers['x-apigrade-key'].trim()) ||
    (typeof req.headers['x-api-key'] === 'string' && req.headers['x-api-key'].trim()) ||
    '';
  const authHeader = typeof req.headers['authorization'] === 'string' ? req.headers['authorization'].trim() : '';
  const rawKey =
    keyHeader || (authHeader.toLowerCase().startsWith('bearer ') ? authHeader.slice(7).trim() : '');

  if (!rawKey) {
    res.status(401).json({ error: 'Chave da integração em falta (X-ApiGrade-Key ou Authorization: Bearer).' });
    return;
  }

  const candidateHash = Buffer.from(hashToken(rawKey), 'hex');

  // Check primary auto-generated integration key first
  for (const integ of store.state.integrations ?? []) {
    if (integ.status !== 'active' || !integ.apiKeyHash) continue;
    const expected = Buffer.from(integ.apiKeyHash, 'hex');
    if (expected.length === candidateHash.length && crypto.timingSafeEqual(expected, candidateHash)) {
      integ.lastActivityAt = new Date().toISOString();
      req.integration = integ;
      next();
      return;
    }
  }

  // Also check active integration API key credentials (origin apigrade or external)
  for (const cred of store.state.integrationCredentials ?? []) {
    if (cred.status !== 'active') continue;
    if (cred.type !== 'api_key' && cred.type !== 'bearer_token' && cred.type !== 'custom_token') continue;
    if (cred.expiresAt && Date.parse(cred.expiresAt) <= Date.now()) continue;

    let matched = false;
    if (cred.valueHash) {
      const expected = Buffer.from(cred.valueHash, 'hex');
      if (expected.length === candidateHash.length && crypto.timingSafeEqual(expected, candidateHash)) {
        matched = true;
      }
    }
    if (!matched && cred.previousValueHash && cred.graceUntil && Date.parse(cred.graceUntil) > Date.now()) {
      const prevExpected = Buffer.from(cred.previousValueHash, 'hex');
      if (prevExpected.length === candidateHash.length && crypto.timingSafeEqual(prevExpected, candidateHash)) {
        matched = true;
      }
    }
    if (matched) {
      const integ = (store.state.integrations ?? []).find(
        (i) => i.id === cred.integrationId && i.status === 'active'
      );
      if (integ) {
        cred.lastUsedAt = new Date().toISOString();
        integ.lastActivityAt = cred.lastUsedAt;
        req.integration = integ;
        next();
        return;
      }
    }
  }

  res.status(401).json({ error: 'Chave da integração inválida, suspensa ou revogada.' });
}

export function registerIntegrationRoutes(app: Express): void {
  store.ensureIntegrationCollections();

  // --------------------------------------------------------------------------
  // 1. Monitoring summary & Categories
  // --------------------------------------------------------------------------
  app.get('/api/integration-monitoring', requireUserAuth, (req: AuthedRequest, res) => {
    const summary = computeIntegrationMonitoring(req.currentUser!.id);
    res.json({ summary });
  });

  app.get('/api/integration-categories', requireUserAuth, (req: AuthedRequest, res) => {
    store.ensureIntegrationCollections();
    const uid = req.currentUser!.id;
    const categories = (store.state.integrationCategories ?? []).filter(
      (c) => c.isSystem || c.ownerId === uid
    );
    res.json({ categories, presets: DEFAULT_INTEGRATION_CATEGORIES });
  });

  app.post('/api/integration-categories', requireUserAuth, verifyCsrf, async (req: AuthedRequest, res) => {
    store.ensureIntegrationCollections();
    const uid = req.currentUser!.id;
    const name = String(req.body?.name ?? '').trim();
    if (name.length < 2 || name.length > 60) {
      res.status(400).json({ error: 'O nome da categoria deve ter entre 2 e 60 caracteres.' });
      return;
    }
    const slug = slugifyIntegrationName(name);
    const exists = (store.state.integrationCategories ?? []).some(
      (c) => (c.isSystem || c.ownerId === uid) && c.slug === slug
    );
    if (exists) {
      res.status(409).json({ error: 'Já existe uma categoria com este nome.' });
      return;
    }
    const now = new Date().toISOString();
    const cat = {
      id: `cat_${crypto.randomBytes(6).toString('hex')}`,
      ownerId: uid,
      slug,
      name,
      color: safeColor(req.body?.color, '#1D4ED8'),
      description: String(req.body?.description ?? '').trim().slice(0, 200),
      isSystem: false,
      createdAt: now,
      updatedAt: now,
    };
    store.state.integrationCategories!.push(cat);
    store.schedulePersist();
    await store.flush();
    res.status(201).json({ category: cat });
  });

  app.delete('/api/integration-categories/:id', requireUserAuth, verifyCsrf, async (req: AuthedRequest, res) => {
    store.ensureIntegrationCollections();
    const uid = req.currentUser!.id;
    const id = String(req.params.id);
    const idx = (store.state.integrationCategories ?? []).findIndex(
      (c) => c.id === id && c.ownerId === uid && !c.isSystem
    );
    if (idx === -1) {
      res.status(404).json({ error: 'Categoria personalizada não encontrada.' });
      return;
    }
    store.markDeleted('integrationCategories', id);
    store.state.integrationCategories!.splice(idx, 1);
    store.schedulePersist();
    await store.flush();
    res.json({ ok: true });
  });

  // --------------------------------------------------------------------------
  // 2. Integrations CRUD + Status Toggle + Detail Bundle
  // --------------------------------------------------------------------------
  app.get('/api/integrations', requireUserAuth, (req: AuthedRequest, res) => {
    store.ensureIntegrationCollections();
    const uid = req.currentUser!.id;
    const origin = getEffectiveOrigin(req);
    const search = String(req.query.q ?? '').trim().toLowerCase();
    const status = String(req.query.status ?? '').trim();
    const category = String(req.query.category ?? '').trim();
    const environment = String(req.query.environment ?? '').trim();

    let items = (store.state.integrations ?? []).filter((i) => i.ownerId === uid);
    if (status === 'active' || status === 'suspended') {
      items = items.filter((i) => i.status === status);
    }
    if (category) {
      items = items.filter((i) => i.category === category);
    }
    if (environment && VALID_ENVS.includes(environment as IntegrationEnvironment)) {
      items = items.filter((i) => i.environment === environment);
    }
    if (search) {
      items = items.filter(
        (i) =>
          i.name.toLowerCase().includes(search) ||
          i.slug.toLowerCase().includes(search) ||
          i.description.toLowerCase().includes(search) ||
          i.domain.toLowerCase().includes(search) ||
          i.tags.some((t) => t.toLowerCase().includes(search))
      );
    }

    const summary = computeIntegrationMonitoring(uid);
    res.json({
      integrations: items.map((i) => toPublicIntegration(i, origin, true)),
      summary,
    });
  });

  app.post('/api/integrations', requireUserAuth, verifyCsrf, async (req: AuthedRequest, res) => {
    store.ensureIntegrationCollections();
    const uid = req.currentUser!.id;
    const origin = getEffectiveOrigin(req);
    const name = String(req.body?.name ?? '').trim();
    if (name.length < 2 || name.length > 80) {
      res.status(400).json({ error: 'O nome da aplicação é obrigatório (2 a 80 caracteres).' });
      return;
    }

    const mainUrl = String(req.body?.mainUrl ?? '').trim();
    if (mainUrl) {
      const check = validateExternalUrl(mainUrl, { requireHttps: false });
      if (!check.ok) {
        res.status(400).json({ error: check.error || 'URL principal inválido.' });
        return;
      }
    }

    const logoUrlRaw = typeof req.body?.logoUrl === 'string' ? req.body.logoUrl.trim() : '';
    const logoUrl = logoUrlRaw && /^https?:\/\//i.test(logoUrlRaw) ? logoUrlRaw : null;

    const environment = safeEnv(req.body?.environment, 'production');
    const envId = `env_${environment}_${crypto.randomBytes(4).toString('hex')}`;
    const id = `int_${crypto.randomBytes(6).toString('hex')}`;
    const slug = buildUniqueIntegrationSlug(uid, name);
    const now = new Date().toISOString();

    // Auto-generate cryptographically secure credentials
    const apiKeyBundle = generatePrefixedKey('ag_int');
    const apiSecretBundle = generatePrefixedKey('intsec');
    const webhookSecretBundle = generatePrefixedKey('int_wh');
    const inboundToken = `intin_${generateOpaqueToken(18)}`;

    const integration: IntegrationInternal = {
      id,
      ownerId: uid,
      slug,
      name,
      color: safeColor(req.body?.color, '#1D4ED8'),
      logoUrl,
      description: String(req.body?.description ?? '').trim().slice(0, 500),
      category: String(req.body?.category ?? 'other').trim() || 'other',
      environment,
      environmentId: envId,
      mainUrl,
      domain: String(req.body?.domain ?? '').trim().slice(0, 120),
      status: safeStatus(req.body?.status, 'active'),
      tags: parseTags(req.body?.tags),
      apiKeyHash: apiKeyBundle.keyHash,
      apiKeyPrefix: apiKeyBundle.keyPrefix,
      inboundWebhookToken: inboundToken,
      securityConfig: defaultSecurityConfig(),
      lastActivityAt: now,
      createdAt: now,
      updatedAt: now,
    };
    store.state.integrations!.unshift(integration);

    // Default environments
    store.state.integrationEnvironments!.push(
      {
        id: envId,
        integrationId: id,
        ownerId: uid,
        code: environment,
        label: environment === 'production' ? 'Produção' : environment === 'development' ? 'Desenvolvimento' : 'Testes',
        baseUrlOverride: '',
        isDefault: true,
        createdAt: now,
        updatedAt: now,
      }
    );

    // Persist generated credentials (encrypted + hashed, never plaintext)
    const apiKeyCred = createEncryptedCredentialRecord({
      integrationId: id,
      ownerId: uid,
      name: 'API Key Principal (ApiGrade)',
      type: 'api_key',
      origin: 'apigrade',
      direction: 'inbound',
      environment,
      rawValue: apiKeyBundle.rawKey,
      headerName: 'X-ApiGrade-Key',
      scopes: ['events:write', 'events:read', 'config:read', 'webhooks:manage', 'deliveries:read'],
      actorEmail: req.currentUser!.email,
      note: 'Gerada automaticamente na criação da integração.',
    });
    const apiSecretCred = createEncryptedCredentialRecord({
      integrationId: id,
      ownerId: uid,
      name: 'API Secret (ApiGrade)',
      type: 'api_secret',
      origin: 'apigrade',
      direction: 'both',
      environment,
      rawValue: apiSecretBundle.rawKey,
      headerName: 'X-ApiGrade-Secret',
      scopes: ['*'],
      actorEmail: req.currentUser!.email,
      note: 'Gerado automaticamente na criação da integração.',
    });
    const whSecretCred = createEncryptedCredentialRecord({
      integrationId: id,
      ownerId: uid,
      name: 'Webhook Signing Secret (HMAC-SHA256)',
      type: 'webhook_secret',
      origin: 'apigrade',
      direction: 'both',
      environment,
      rawValue: webhookSecretBundle.rawKey,
      headerName: 'x-apigrade-signature',
      scopes: ['webhooks:sign', 'webhooks:verify'],
      actorEmail: req.currentUser!.email,
      note: 'Gerado automaticamente na criação da integração.',
    });
    store.state.integrationCredentials!.unshift(whSecretCred, apiSecretCred, apiKeyCred);

    // Default inbound webhook endpoint
    const inboundWh: IntegrationWebhookPublic = {
      id: `iwh_${crypto.randomBytes(6).toString('hex')}`,
      integrationId: id,
      ownerId: uid,
      name: 'Entrada Principal de Eventos',
      direction: 'inbound',
      environment,
      url: '',
      ingestToken: inboundToken,
      ingestUrl: `${origin}/api/integrations/ingest/${inboundToken}`,
      method: 'POST',
      events: ['*'],
      headers: {},
      authCredentialId: null,
      signingCredentialId: whSecretCred.id,
      requireHmac: false,
      verifyTimestamp: true,
      timestampToleranceSec: 300,
      timeoutMs: 8000,
      maxRetries: 3,
      retryBackoffMs: 1500,
      rateLimitPerMin: 120,
      status: 'active',
      deliveredCount: 0,
      failedCount: 0,
      lastTriggeredAt: null,
      lastTestStatus: null,
      lastTestLatencyMs: null,
      createdAt: now,
      updatedAt: now,
    };
    store.state.integrationWebhooks!.unshift(inboundWh);

    appendIntegrationLog({
      ownerId: uid,
      integrationId: id,
      level: 'info',
      category: 'system',
      message: `Integração "${name}" criada com credenciais e endpoints automáticos.`,
    });
    appendIntegrationAudit({
      ownerId: uid,
      integrationId: id,
      actorId: req.currentUser!.id,
      actorEmail: req.currentUser!.email,
      action: 'integration.created',
      targetType: 'integration',
      targetId: id,
      metadata: { name, environment, category: integration.category },
      ipAddress: getClientIp(req),
    });

    store.schedulePersist();
    await store.flush();

    const secrets: IntegrationProvisionSecrets = {
      apiKey: apiKeyBundle.rawKey,
      apiSecret: apiSecretBundle.rawKey,
      webhookSigningSecret: webhookSecretBundle.rawKey,
      inboundWebhookToken: inboundToken,
      inboundWebhookUrl: `${origin}/api/integrations/ingest/${inboundToken}`,
      apiEndpointUrl: `${origin}/api/v1/integrations/${id}`,
    };

    res.status(201).json({
      integration: toPublicIntegration(integration, origin, true),
      secrets,
    });
  });

  app.get('/api/integrations/:id', requireUserAuth, (req: AuthedRequest, res) => {
    store.ensureIntegrationCollections();
    const uid = req.currentUser!.id;
    const origin = getEffectiveOrigin(req);
    const integration = findOwnedIntegration(String(req.params.id), uid);
    if (!integration) {
      res.status(404).json({ error: 'Integração não encontrada.' });
      return;
    }

    const credentials = (store.state.integrationCredentials ?? [])
      .filter((c) => c.integrationId === integration.id && c.ownerId === uid)
      .map(toPublicCredential);
    const apis = (store.state.integrationApis ?? []).filter(
      (a) => a.integrationId === integration.id && a.ownerId === uid
    );
    const endpoints = (store.state.integrationEndpoints ?? []).filter(
      (e) => e.integrationId === integration.id && e.ownerId === uid
    );
    const webhooks = (store.state.integrationWebhooks ?? [])
      .filter((w) => w.integrationId === integration.id && w.ownerId === uid)
      .map((w) => decorateWebhook(w, origin));
    const events = (store.state.integrationEvents ?? []).filter(
      (e) => e.integrationId === integration.id && e.ownerId === uid
    );
    const connections = (store.state.integrationConnections ?? [])
      .filter((c) => c.ownerId === uid && (
        c.sourceIntegrationId === integration.id ||
        (store.state.integrationRoutes ?? []).some((r) => r.connectionId === c.id && r.targetIntegrationId === integration.id)
      ))
      .map(buildConnectionPublic);
    const deliveries = (store.state.integrationDeliveries ?? [])
      .filter((d) => d.ownerId === uid && (d.sourceIntegrationId === integration.id || d.targetIntegrationId === integration.id))
      .slice(0, 200);
    const logs = (store.state.integrationLogs ?? [])
      .filter((l) => l.ownerId === uid && l.integrationId === integration.id)
      .slice(0, 200);
    const auditLogs = (store.state.integrationAuditLogs ?? [])
      .filter((a) => a.ownerId === uid && a.integrationId === integration.id)
      .slice(0, 100);
    const environments = (store.state.integrationEnvironments ?? []).filter(
      (e) => e.integrationId === integration.id && e.ownerId === uid
    );

    res.json({
      integration: toPublicIntegration(integration, origin, true),
      credentials,
      apis,
      endpoints,
      webhooks,
      events,
      suggestedEvents: INTEGRATION_SUGGESTED_EVENTS,
      connections,
      deliveries,
      logs,
      auditLogs,
      environments,
    });
  });

  app.patch('/api/integrations/:id', requireUserAuth, verifyCsrf, async (req: AuthedRequest, res) => {
    const uid = req.currentUser!.id;
    const origin = getEffectiveOrigin(req);
    const integration = findOwnedIntegration(String(req.params.id), uid);
    if (!integration) {
      res.status(404).json({ error: 'Integração não encontrada.' });
      return;
    }

    if (typeof req.body?.name === 'string' && req.body.name.trim().length >= 2) {
      integration.name = req.body.name.trim().slice(0, 80);
    }
    if (req.body?.color !== undefined) {
      integration.color = safeColor(req.body.color, integration.color);
    }
    if (typeof req.body?.description === 'string') {
      integration.description = req.body.description.trim().slice(0, 500);
    }
    if (typeof req.body?.category === 'string' && req.body.category.trim()) {
      integration.category = req.body.category.trim();
    }
    if (req.body?.environment !== undefined) {
      integration.environment = safeEnv(req.body.environment, integration.environment);
    }
    if (typeof req.body?.mainUrl === 'string') {
      const urlVal = req.body.mainUrl.trim();
      if (urlVal && !validateExternalUrl(urlVal, { requireHttps: false }).ok) {
        res.status(400).json({ error: 'URL principal inválido.' });
        return;
      }
      integration.mainUrl = urlVal;
    }
    if (typeof req.body?.domain === 'string') {
      integration.domain = req.body.domain.trim().slice(0, 120);
    }
    if (req.body?.logoUrl !== undefined) {
      const rawLogo = typeof req.body.logoUrl === 'string' ? req.body.logoUrl.trim() : '';
      integration.logoUrl = rawLogo && /^https?:\/\//i.test(rawLogo) ? rawLogo : null;
    }
    if (req.body?.tags !== undefined) {
      integration.tags = parseTags(req.body.tags);
    }
    if (req.body?.status !== undefined) {
      integration.status = safeStatus(req.body.status, integration.status);
    }
    if (req.body?.securityConfig && typeof req.body.securityConfig === 'object') {
      const sc = req.body.securityConfig as Partial<IntegrationInternal['securityConfig']>;
      integration.securityConfig = {
        ...integration.securityConfig,
        ...(typeof sc.enforceHttps === 'boolean' ? { enforceHttps: sc.enforceHttps } : {}),
        ...(typeof sc.verifyHmacTimestamp === 'boolean' ? { verifyHmacTimestamp: sc.verifyHmacTimestamp } : {}),
        ...(typeof sc.timestampToleranceSec === 'number'
          ? { timestampToleranceSec: Math.max(30, Math.min(3600, Math.round(sc.timestampToleranceSec))) }
          : {}),
        ...(typeof sc.allowExternalCredentials === 'boolean'
          ? { allowExternalCredentials: sc.allowExternalCredentials }
          : {}),
        ...(typeof sc.allowGeneratedCredentials === 'boolean'
          ? { allowGeneratedCredentials: sc.allowGeneratedCredentials }
          : {}),
        ...(typeof sc.maxHops === 'number' ? { maxHops: Math.max(1, Math.min(16, Math.round(sc.maxHops))) } : {}),
        ...(typeof sc.rateLimitPerMin === 'number'
          ? { rateLimitPerMin: Math.max(10, Math.min(10000, Math.round(sc.rateLimitPerMin))) }
          : {}),
        ...(Array.isArray(sc.ipAllowlist)
          ? { ipAllowlist: sc.ipAllowlist.map((ip) => String(ip).trim()).filter(Boolean).slice(0, 50) }
          : {}),
      };
    }

    integration.updatedAt = new Date().toISOString();
    appendIntegrationAudit({
      ownerId: uid,
      integrationId: integration.id,
      actorId: req.currentUser!.id,
      actorEmail: req.currentUser!.email,
      action: 'integration.updated',
      targetType: 'integration',
      targetId: integration.id,
      ipAddress: getClientIp(req),
    });

    store.schedulePersist();
    await store.flush();
    res.json({ integration: toPublicIntegration(integration, origin, true) });
  });

  app.post('/api/integrations/:id/status', requireUserAuth, verifyCsrf, async (req: AuthedRequest, res) => {
    const uid = req.currentUser!.id;
    const origin = getEffectiveOrigin(req);
    const integration = findOwnedIntegration(String(req.params.id), uid);
    if (!integration) {
      res.status(404).json({ error: 'Integração não encontrada.' });
      return;
    }
    const nextStatus = safeStatus(req.body?.status, integration.status === 'active' ? 'suspended' : 'active');
    integration.status = nextStatus;
    integration.updatedAt = new Date().toISOString();
    appendIntegrationLog({
      ownerId: uid,
      integrationId: integration.id,
      level: nextStatus === 'suspended' ? 'warn' : 'info',
      category: 'system',
      message: `Integração ${nextStatus === 'suspended' ? 'suspensa' : 'reactivada'}.`,
    });
    appendIntegrationAudit({
      ownerId: uid,
      integrationId: integration.id,
      actorId: req.currentUser!.id,
      actorEmail: req.currentUser!.email,
      action: nextStatus === 'suspended' ? 'integration.suspended' : 'integration.activated',
      targetType: 'integration',
      targetId: integration.id,
      ipAddress: getClientIp(req),
    });
    store.schedulePersist();
    await store.flush();
    res.json({ integration: toPublicIntegration(integration, origin, true) });
  });

  app.delete('/api/integrations/:id', requireUserAuth, verifyCsrf, async (req: AuthedRequest, res) => {
    store.ensureIntegrationCollections();
    const uid = req.currentUser!.id;
    const id = String(req.params.id);
    const idx = (store.state.integrations ?? []).findIndex((i) => i.id === id && i.ownerId === uid);
    if (idx === -1) {
      res.status(404).json({ error: 'Integração não encontrada.' });
      return;
    }
    store.markDeleted('integrations', id);
    store.state.integrations!.splice(idx, 1);

    // Cascade remove child records belonging to this integration
    for (const c of (store.state.integrationCredentials ?? []).filter((x) => x.integrationId === id)) {
      store.markDeleted('integrationCredentials', c.id);
    }
    store.state.integrationCredentials = (store.state.integrationCredentials ?? []).filter((x) => x.integrationId !== id);
    for (const a of (store.state.integrationApis ?? []).filter((x) => x.integrationId === id)) {
      store.markDeleted('integrationApis', a.id);
    }
    store.state.integrationApis = (store.state.integrationApis ?? []).filter((x) => x.integrationId !== id);
    for (const ep of (store.state.integrationEndpoints ?? []).filter((x) => x.integrationId === id)) {
      store.markDeleted('integrationEndpoints', ep.id);
    }
    store.state.integrationEndpoints = (store.state.integrationEndpoints ?? []).filter((x) => x.integrationId !== id);
    for (const w of (store.state.integrationWebhooks ?? []).filter((x) => x.integrationId === id)) {
      store.markDeleted('integrationWebhooks', w.id);
    }
    store.state.integrationWebhooks = (store.state.integrationWebhooks ?? []).filter((x) => x.integrationId !== id);
    store.state.integrationEnvironments = (store.state.integrationEnvironments ?? []).filter((x) => x.integrationId !== id);

    // Remove connections where this integration is the source
    const removedConnIds = new Set(
      (store.state.integrationConnections ?? []).filter((c) => c.sourceIntegrationId === id).map((c) => c.id)
    );
    for (const cid of removedConnIds) store.markDeleted('integrationConnections', cid);
    store.state.integrationConnections = (store.state.integrationConnections ?? []).filter((c) => c.sourceIntegrationId !== id);
    for (const r of (store.state.integrationRoutes ?? []).filter((x) => removedConnIds.has(x.connectionId))) {
      store.markDeleted('integrationRoutes', r.id);
    }
    store.state.integrationRoutes = (store.state.integrationRoutes ?? []).filter((x) => !removedConnIds.has(x.connectionId));

    appendIntegrationAudit({
      ownerId: uid,
      integrationId: id,
      actorId: req.currentUser!.id,
      actorEmail: req.currentUser!.email,
      action: 'integration.deleted',
      targetType: 'integration',
      targetId: id,
      ipAddress: getClientIp(req),
    });

    store.schedulePersist();
    await store.flush();
    res.json({ ok: true });
  });

  // --------------------------------------------------------------------------
  // 3. Credentials CRUD, Rotate (with Grace Window), Suspend/Revoke, Delete
  // --------------------------------------------------------------------------
  app.post('/api/integrations/:id/credentials', requireUserAuth, verifyCsrf, async (req: AuthedRequest, res) => {
    const uid = req.currentUser!.id;
    const integration = findOwnedIntegration(String(req.params.id), uid);
    if (!integration) {
      res.status(404).json({ error: 'Integração não encontrada.' });
      return;
    }

    const name = String(req.body?.name ?? '').trim();
    const type = String(req.body?.type ?? 'api_key') as IntegrationCredentialType;
    const origin: 'apigrade' | 'external' = req.body?.origin === 'external' ? 'external' : 'apigrade';
    const direction =
      req.body?.direction === 'inbound' || req.body?.direction === 'outbound' ? req.body.direction : 'both';

    if (name.length < 2 || name.length > 80) {
      res.status(400).json({ error: 'Indique um nome válido para a credencial.' });
      return;
    }
    if (!VALID_CRED_TYPES.includes(type)) {
      res.status(400).json({ error: 'Tipo de credencial inválido.' });
      return;
    }
    if (origin === 'external' && !integration.securityConfig.allowExternalCredentials) {
      res.status(403).json({ error: 'Credenciais externas estão desactivadas nesta integração.' });
      return;
    }
    if (origin === 'apigrade' && !integration.securityConfig.allowGeneratedCredentials) {
      res.status(403).json({ error: 'Credenciais geradas pelo ApiGrade estão desactivadas nesta integração.' });
      return;
    }

    let rawValue = '';
    if (origin === 'external') {
      rawValue = String(req.body?.value ?? '').trim();
      if (!rawValue) {
        res.status(400).json({ error: 'Introduza o valor da credencial externa.' });
        return;
      }
    } else {
      rawValue = generateCredentialValueForType(type);
    }

    const record = createEncryptedCredentialRecord({
      integrationId: integration.id,
      ownerId: uid,
      name,
      type,
      origin,
      direction,
      environment: safeEnv(req.body?.environment, integration.environment),
      rawValue,
      headerName: String(req.body?.headerName ?? '').trim(),
      scopes: Array.isArray(req.body?.scopes)
        ? req.body.scopes.map((s: unknown) => String(s).trim()).filter(Boolean)
        : ['*'],
      expiresAt: typeof req.body?.expiresAt === 'string' && req.body.expiresAt ? req.body.expiresAt : null,
      actorEmail: req.currentUser!.email,
    });
    store.state.integrationCredentials!.unshift(record);

    appendIntegrationLog({
      ownerId: uid,
      integrationId: integration.id,
      level: 'info',
      category: 'credential',
      message: `Credencial "${name}" (${type}, ${origin}) adicionada.`,
    });
    appendIntegrationAudit({
      ownerId: uid,
      integrationId: integration.id,
      actorId: req.currentUser!.id,
      actorEmail: req.currentUser!.email,
      action: 'credential.created',
      targetType: 'credential',
      targetId: record.id,
      metadata: { name, type, origin, direction },
      ipAddress: getClientIp(req),
    });

    store.schedulePersist();
    await store.flush();

    res.status(201).json({
      credential: toPublicCredential(record),
      revealedSecret: origin === 'apigrade' ? rawValue : null,
    });
  });

  app.patch('/api/integrations/:id/credentials/:credId', requireUserAuth, verifyCsrf, async (req: AuthedRequest, res) => {
    const uid = req.currentUser!.id;
    const integration = findOwnedIntegration(String(req.params.id), uid);
    if (!integration) {
      res.status(404).json({ error: 'Integração não encontrada.' });
      return;
    }
    const cred = (store.state.integrationCredentials ?? []).find(
      (c) => c.id === String(req.params.credId) && c.integrationId === integration.id && c.ownerId === uid
    );
    if (!cred) {
      res.status(404).json({ error: 'Credencial não encontrada.' });
      return;
    }
    const now = new Date().toISOString();
    if (typeof req.body?.name === 'string' && req.body.name.trim().length >= 2) {
      cred.name = req.body.name.trim().slice(0, 80);
    }
    if (typeof req.body?.headerName === 'string') {
      cred.headerName = req.body.headerName.trim().slice(0, 80);
    }
    if (req.body?.direction === 'inbound' || req.body?.direction === 'outbound' || req.body?.direction === 'both') {
      cred.direction = req.body.direction;
    }
    if (Array.isArray(req.body?.scopes)) {
      cred.scopes = req.body.scopes.map((s: unknown) => String(s).trim()).filter(Boolean);
    }
    if (req.body?.expiresAt !== undefined) {
      cred.expiresAt = typeof req.body.expiresAt === 'string' && req.body.expiresAt ? req.body.expiresAt : null;
    }
    if (req.body?.status && ['active', 'suspended', 'revoked'].includes(req.body.status)) {
      cred.status = req.body.status;
      cred.history.unshift({
        at: now,
        action: req.body.status === 'active' ? 'activated' : req.body.status === 'suspended' ? 'suspended' : 'revoked',
        actorEmail: req.currentUser!.email,
        note: `Estado alterado para ${req.body.status}.`,
      });
    } else {
      cred.history.unshift({
        at: now,
        action: 'updated',
        actorEmail: req.currentUser!.email,
        note: 'Configurações actualizadas.',
      });
    }
    cred.updatedAt = now;
    store.schedulePersist();
    await store.flush();
    res.json({ credential: toPublicCredential(cred) });
  });

  app.post('/api/integrations/:id/credentials/:credId/rotate', requireUserAuth, verifyCsrf, async (req: AuthedRequest, res) => {
    const uid = req.currentUser!.id;
    const integration = findOwnedIntegration(String(req.params.id), uid);
    if (!integration) {
      res.status(404).json({ error: 'Integração não encontrada.' });
      return;
    }
    const cred = (store.state.integrationCredentials ?? []).find(
      (c) => c.id === String(req.params.credId) && c.integrationId === integration.id && c.ownerId === uid
    );
    if (!cred) {
      res.status(404).json({ error: 'Credencial não encontrada.' });
      return;
    }

    const graceMinutes = Math.max(0, Math.min(10080, Number(req.body?.graceMinutes ?? 60)));
    const rawNew =
      cred.origin === 'external' && typeof req.body?.value === 'string' && req.body.value.trim()
        ? req.body.value.trim()
        : generateCredentialValueForType(cred.type);
    const now = new Date().toISOString();

    if (graceMinutes > 0) {
      cred.previousValueEncrypted = cred.valueEncrypted;
      cred.previousValueHash = cred.valueHash;
      cred.graceUntil = new Date(Date.now() + graceMinutes * 60_000).toISOString();
    } else {
      cred.previousValueEncrypted = null;
      cred.previousValueHash = null;
      cred.graceUntil = null;
    }

    cred.valueEncrypted = encryptSecret(rawNew);
    cred.valueHash = hashToken(rawNew);
    cred.valueHint = maskSecretHint(rawNew);
    cred.status = 'active';
    cred.updatedAt = now;
    cred.history.unshift({
      at: now,
      action: 'rotated',
      actorEmail: req.currentUser!.email,
      note:
        graceMinutes > 0
          ? `Credencial rodada com período de tolerância de ${graceMinutes} min para o valor anterior.`
          : 'Credencial rodada com invalidação imediata do valor anterior.',
    });

    appendIntegrationLog({
      ownerId: uid,
      integrationId: integration.id,
      level: 'info',
      category: 'credential',
      message: `Credencial "${cred.name}" rodada (tolerância: ${graceMinutes} min).`,
    });
    appendIntegrationAudit({
      ownerId: uid,
      integrationId: integration.id,
      actorId: req.currentUser!.id,
      actorEmail: req.currentUser!.email,
      action: 'credential.rotated',
      targetType: 'credential',
      targetId: cred.id,
      metadata: { graceMinutes },
      ipAddress: getClientIp(req),
    });

    store.schedulePersist();
    await store.flush();
    res.json({ credential: toPublicCredential(cred), revealedSecret: rawNew });
  });

  app.delete('/api/integrations/:id/credentials/:credId', requireUserAuth, verifyCsrf, async (req: AuthedRequest, res) => {
    const uid = req.currentUser!.id;
    const integration = findOwnedIntegration(String(req.params.id), uid);
    if (!integration) {
      res.status(404).json({ error: 'Integração não encontrada.' });
      return;
    }
    const credId = String(req.params.credId);
    const idx = (store.state.integrationCredentials ?? []).findIndex(
      (c) => c.id === credId && c.integrationId === integration.id && c.ownerId === uid
    );
    if (idx === -1) {
      res.status(404).json({ error: 'Credencial não encontrada.' });
      return;
    }
    // Clear references safely without deleting the integration
    for (const a of store.state.integrationApis ?? []) {
      if (a.authCredentialId === credId) a.authCredentialId = null;
    }
    for (const ep of store.state.integrationEndpoints ?? []) {
      if (ep.authCredentialId === credId) ep.authCredentialId = null;
    }
    for (const w of store.state.integrationWebhooks ?? []) {
      if (w.authCredentialId === credId) w.authCredentialId = null;
      if (w.signingCredentialId === credId) w.signingCredentialId = null;
    }
    for (const r of store.state.integrationRoutes ?? []) {
      if (r.authCredentialId === credId) r.authCredentialId = null;
      if (r.signingCredentialId === credId) r.signingCredentialId = null;
    }
    store.markDeleted('integrationCredentials', credId);
    store.state.integrationCredentials!.splice(idx, 1);

    appendIntegrationAudit({
      ownerId: uid,
      integrationId: integration.id,
      actorId: req.currentUser!.id,
      actorEmail: req.currentUser!.email,
      action: 'credential.deleted',
      targetType: 'credential',
      targetId: credId,
      ipAddress: getClientIp(req),
    });
    store.schedulePersist();
    await store.flush();
    res.json({ ok: true });
  });

  // --------------------------------------------------------------------------
  // 4. APIs & Endpoints CRUD + Live Test
  // --------------------------------------------------------------------------
  app.post('/api/integrations/:id/apis', requireUserAuth, verifyCsrf, async (req: AuthedRequest, res) => {
    const uid = req.currentUser!.id;
    const integration = findOwnedIntegration(String(req.params.id), uid);
    if (!integration) {
      res.status(404).json({ error: 'Integração não encontrada.' });
      return;
    }
    const name = String(req.body?.name ?? '').trim();
    const baseUrl = String(req.body?.baseUrl ?? '').trim();
    const kind = req.body?.kind === 'managed' ? 'managed' : 'external';
    if (name.length < 2) {
      res.status(400).json({ error: 'O nome da API é obrigatório.' });
      return;
    }
    if (baseUrl && !validateExternalUrl(baseUrl, { requireHttps: false }).ok) {
      res.status(400).json({ error: 'Base URL inválido.' });
      return;
    }
    const now = new Date().toISOString();
    const api: IntegrationApiPublic = {
      id: `iapi_${crypto.randomBytes(6).toString('hex')}`,
      integrationId: integration.id,
      ownerId: uid,
      name: name.slice(0, 80),
      kind,
      baseUrl,
      version: String(req.body?.version ?? 'v1').trim().slice(0, 20),
      environment: safeEnv(req.body?.environment, integration.environment),
      defaultMethod: safeMethod(req.body?.defaultMethod, 'GET'),
      defaultHeaders: parseHeaders(req.body?.defaultHeaders),
      defaultQueryParams: parseHeaders(req.body?.defaultQueryParams),
      authCredentialId: typeof req.body?.authCredentialId === 'string' && req.body.authCredentialId ? req.body.authCredentialId : null,
      timeoutMs: Math.max(1000, Math.min(30_000, Number(req.body?.timeoutMs ?? 8000))),
      rateLimitPerMin: Math.max(5, Math.min(10_000, Number(req.body?.rateLimitPerMin ?? 60))),
      retries: Math.max(0, Math.min(5, Number(req.body?.retries ?? 2))),
      status: safeStatus(req.body?.status, 'active'),
      description: String(req.body?.description ?? '').trim().slice(0, 300),
      lastTestStatus: null,
      lastTestLatencyMs: null,
      lastTestedAt: null,
      createdAt: now,
      updatedAt: now,
    };
    store.state.integrationApis!.unshift(api);
    store.schedulePersist();
    await store.flush();
    res.status(201).json({ api });
  });

  app.delete('/api/integrations/:id/apis/:apiId', requireUserAuth, verifyCsrf, async (req: AuthedRequest, res) => {
    const uid = req.currentUser!.id;
    const apiId = String(req.params.apiId);
    const idx = (store.state.integrationApis ?? []).findIndex(
      (a) => a.id === apiId && a.integrationId === String(req.params.id) && a.ownerId === uid
    );
    if (idx === -1) {
      res.status(404).json({ error: 'API não encontrada.' });
      return;
    }
    store.markDeleted('integrationApis', apiId);
    store.state.integrationApis!.splice(idx, 1);
    store.schedulePersist();
    await store.flush();
    res.json({ ok: true });
  });

  app.post('/api/integrations/:id/apis/:apiId/test', requireUserAuth, verifyCsrf, async (req: AuthedRequest, res) => {
    const uid = req.currentUser!.id;
    const integration = findOwnedIntegration(String(req.params.id), uid);
    if (!integration) {
      res.status(404).json({ error: 'Integração não encontrada.' });
      return;
    }
    const api = (store.state.integrationApis ?? []).find(
      (a) => a.id === String(req.params.apiId) && a.integrationId === integration.id && a.ownerId === uid
    );
    if (!api) {
      res.status(404).json({ error: 'API não encontrada.' });
      return;
    }
    const targetPath = typeof req.body?.path === 'string' ? req.body.path.trim() : '';
    const fullUrl = targetPath ? `${api.baseUrl.replace(/\/+$/, '')}/${targetPath.replace(/^\/+/, '')}` : api.baseUrl;
    const result = await runLiveHttpTest({
      ownerId: uid,
      integrationId: integration.id,
      url: fullUrl,
      method: safeMethod(req.body?.method, api.defaultMethod),
      headers: { ...api.defaultHeaders, ...parseHeaders(req.body?.headers) },
      queryParams: { ...api.defaultQueryParams, ...parseHeaders(req.body?.queryParams) },
      body: req.body?.body,
      authCredentialId: api.authCredentialId,
      timeoutMs: api.timeoutMs,
      requireHttps: integration.securityConfig.enforceHttps,
      isWebhook: false,
    });
    api.lastTestStatus = result.httpStatus;
    api.lastTestLatencyMs = result.latencyMs;
    api.lastTestedAt = result.testedAt;
    store.schedulePersist();
    res.json({ result });
  });

  app.post('/api/integrations/:id/endpoints', requireUserAuth, verifyCsrf, async (req: AuthedRequest, res) => {
    const uid = req.currentUser!.id;
    const integration = findOwnedIntegration(String(req.params.id), uid);
    if (!integration) {
      res.status(404).json({ error: 'Integração não encontrada.' });
      return;
    }
    const name = String(req.body?.name ?? '').trim();
    const epPath = String(req.body?.path ?? '/').trim() || '/';
    if (name.length < 2) {
      res.status(400).json({ error: 'O nome do endpoint é obrigatório.' });
      return;
    }
    const now = new Date().toISOString();
    const endpoint: IntegrationEndpointPublic = {
      id: `iep_${crypto.randomBytes(6).toString('hex')}`,
      integrationId: integration.id,
      apiId: typeof req.body?.apiId === 'string' && req.body.apiId ? req.body.apiId : null,
      ownerId: uid,
      name: name.slice(0, 80),
      path: epPath.startsWith('http') || epPath.startsWith('/') ? epPath : `/${epPath}`,
      method: safeMethod(req.body?.method, 'GET'),
      environment: safeEnv(req.body?.environment, integration.environment),
      headers: parseHeaders(req.body?.headers),
      queryParams: parseHeaders(req.body?.queryParams),
      authCredentialId: typeof req.body?.authCredentialId === 'string' && req.body.authCredentialId ? req.body.authCredentialId : null,
      timeoutMs: Math.max(1000, Math.min(30_000, Number(req.body?.timeoutMs ?? 8000))),
      rateLimitPerMin: Math.max(5, Math.min(10_000, Number(req.body?.rateLimitPerMin ?? 60))),
      description: String(req.body?.description ?? '').trim().slice(0, 300),
      sampleBody: req.body?.sampleBody && typeof req.body.sampleBody === 'object' ? req.body.sampleBody : null,
      status: safeStatus(req.body?.status, 'active'),
      lastTestStatus: null,
      lastTestLatencyMs: null,
      lastTestedAt: null,
      createdAt: now,
      updatedAt: now,
    };
    store.state.integrationEndpoints!.unshift(endpoint);
    store.schedulePersist();
    await store.flush();
    res.status(201).json({ endpoint });
  });

  app.delete('/api/integrations/:id/endpoints/:epId', requireUserAuth, verifyCsrf, async (req: AuthedRequest, res) => {
    const uid = req.currentUser!.id;
    const epId = String(req.params.epId);
    const idx = (store.state.integrationEndpoints ?? []).findIndex(
      (e) => e.id === epId && e.integrationId === String(req.params.id) && e.ownerId === uid
    );
    if (idx === -1) {
      res.status(404).json({ error: 'Endpoint não encontrado.' });
      return;
    }
    store.markDeleted('integrationEndpoints', epId);
    store.state.integrationEndpoints!.splice(idx, 1);
    store.schedulePersist();
    await store.flush();
    res.json({ ok: true });
  });

  // --------------------------------------------------------------------------
  // 5. Webhooks (Inbound & Outbound) CRUD + Live Test
  // --------------------------------------------------------------------------
  app.post('/api/integrations/:id/webhooks', requireUserAuth, verifyCsrf, async (req: AuthedRequest, res) => {
    const uid = req.currentUser!.id;
    const origin = getEffectiveOrigin(req);
    const integration = findOwnedIntegration(String(req.params.id), uid);
    if (!integration) {
      res.status(404).json({ error: 'Integração não encontrada.' });
      return;
    }
    const name = String(req.body?.name ?? '').trim();
    const direction = req.body?.direction === 'inbound' ? 'inbound' : 'outbound';
    if (name.length < 2) {
      res.status(400).json({ error: 'O nome do webhook é obrigatório.' });
      return;
    }
    const url = direction === 'outbound' ? String(req.body?.url ?? '').trim() : '';
    if (direction === 'outbound' && (!url || !validateExternalUrl(url, { requireHttps: false }).ok)) {
      res.status(400).json({ error: 'Indique um URL de destino válido para o webhook de saída.' });
      return;
    }
    const ingestToken = direction === 'inbound' ? `intin_${generateOpaqueToken(18)}` : '';
    const now = new Date().toISOString();
    const webhook: IntegrationWebhookPublic = {
      id: `iwh_${crypto.randomBytes(6).toString('hex')}`,
      integrationId: integration.id,
      ownerId: uid,
      name: name.slice(0, 80),
      direction,
      environment: safeEnv(req.body?.environment, integration.environment),
      url,
      ingestToken,
      ingestUrl: ingestToken ? `${origin}/api/integrations/ingest/${ingestToken}` : '',
      method: safeMethod(req.body?.method, 'POST'),
      events: Array.isArray(req.body?.events) && req.body.events.length > 0
        ? req.body.events.map((e: unknown) => String(e).trim()).filter(Boolean)
        : ['*'],
      headers: parseHeaders(req.body?.headers),
      authCredentialId: typeof req.body?.authCredentialId === 'string' && req.body.authCredentialId ? req.body.authCredentialId : null,
      signingCredentialId: typeof req.body?.signingCredentialId === 'string' && req.body.signingCredentialId ? req.body.signingCredentialId : null,
      requireHmac: Boolean(req.body?.requireHmac ?? (direction === 'inbound')),
      verifyTimestamp: Boolean(req.body?.verifyTimestamp ?? true),
      timestampToleranceSec: Math.max(30, Math.min(3600, Number(req.body?.timestampToleranceSec ?? 300))),
      timeoutMs: Math.max(1000, Math.min(30_000, Number(req.body?.timeoutMs ?? 8000))),
      maxRetries: Math.max(1, Math.min(10, Number(req.body?.maxRetries ?? 3))),
      retryBackoffMs: Math.max(500, Math.min(60_000, Number(req.body?.retryBackoffMs ?? 1500))),
      rateLimitPerMin: Math.max(5, Math.min(10_000, Number(req.body?.rateLimitPerMin ?? 120))),
      status: safeStatus(req.body?.status, 'active'),
      deliveredCount: 0,
      failedCount: 0,
      lastTriggeredAt: null,
      lastTestStatus: null,
      lastTestLatencyMs: null,
      createdAt: now,
      updatedAt: now,
    };
    store.state.integrationWebhooks!.unshift(webhook);
    store.schedulePersist();
    await store.flush();
    res.status(201).json({ webhook: decorateWebhook(webhook, origin) });
  });

  app.delete('/api/integrations/:id/webhooks/:whId', requireUserAuth, verifyCsrf, async (req: AuthedRequest, res) => {
    const uid = req.currentUser!.id;
    const whId = String(req.params.whId);
    const idx = (store.state.integrationWebhooks ?? []).findIndex(
      (w) => w.id === whId && w.integrationId === String(req.params.id) && w.ownerId === uid
    );
    if (idx === -1) {
      res.status(404).json({ error: 'Webhook não encontrado.' });
      return;
    }
    store.markDeleted('integrationWebhooks', whId);
    store.state.integrationWebhooks!.splice(idx, 1);
    store.schedulePersist();
    await store.flush();
    res.json({ ok: true });
  });

  app.post('/api/integrations/:id/webhooks/:whId/test', requireUserAuth, verifyCsrf, async (req: AuthedRequest, res) => {
    const uid = req.currentUser!.id;
    const integration = findOwnedIntegration(String(req.params.id), uid);
    if (!integration) {
      res.status(404).json({ error: 'Integração não encontrada.' });
      return;
    }
    const wh = (store.state.integrationWebhooks ?? []).find(
      (w) => w.id === String(req.params.whId) && w.integrationId === integration.id && w.ownerId === uid
    );
    if (!wh) {
      res.status(404).json({ error: 'Webhook não encontrado.' });
      return;
    }
    if (wh.direction !== 'outbound' || !wh.url) {
      res.status(400).json({ error: 'Apenas webhooks de saída com URL configurada podem ser testados por envio HTTP.' });
      return;
    }
    const result = await runLiveHttpTest({
      ownerId: uid,
      integrationId: integration.id,
      url: wh.url,
      method: wh.method,
      headers: wh.headers,
      body: req.body?.payload ?? { event: 'integration.webhook.test', integrationId: integration.id, test: true },
      authCredentialId: wh.authCredentialId,
      signingCredentialId: wh.signingCredentialId,
      timeoutMs: wh.timeoutMs,
      requireHttps: integration.securityConfig.enforceHttps,
      isWebhook: true,
    });
    wh.lastTestStatus = result.httpStatus;
    wh.lastTestLatencyMs = result.latencyMs;
    wh.lastTriggeredAt = result.testedAt;
    store.schedulePersist();
    res.json({ result });
  });

  // --------------------------------------------------------------------------
  // 6. Events Catalog + Emit / Simulate
  // --------------------------------------------------------------------------
  app.post('/api/integrations/:id/events', requireUserAuth, verifyCsrf, async (req: AuthedRequest, res) => {
    const uid = req.currentUser!.id;
    const integration = findOwnedIntegration(String(req.params.id), uid);
    if (!integration) {
      res.status(404).json({ error: 'Integração não encontrada.' });
      return;
    }
    const eventName = String(req.body?.eventName ?? '').trim();
    if (!/^[a-z0-9._-]{2,80}$/i.test(eventName)) {
      res.status(400).json({ error: 'Nome de evento inválido (ex.: payment.completed).' });
      return;
    }
    const now = new Date().toISOString();
    const evt: IntegrationEventPublic = {
      id: `ievt_cat_${crypto.randomBytes(5).toString('hex')}`,
      integrationId: integration.id,
      ownerId: uid,
      eventName,
      category: String(req.body?.category ?? 'Personalizado').trim().slice(0, 40),
      description: String(req.body?.description ?? '').trim().slice(0, 240),
      source: 'custom',
      environment: safeEnv(req.body?.environment, integration.environment),
      samplePayload:
        req.body?.samplePayload && typeof req.body.samplePayload === 'object'
          ? (req.body.samplePayload as Record<string, unknown>)
          : { event: eventName },
      isCatalogEntry: true,
      idempotencyKey: null,
      traceId: null,
      traceIntegrationIds: [],
      hopCount: 0,
      payload: null,
      receivedStatus: null,
      receivedAt: null,
      createdAt: now,
      updatedAt: now,
    };
    store.state.integrationEvents!.unshift(evt);
    store.schedulePersist();
    await store.flush();
    res.status(201).json({ event: evt });
  });

  app.post('/api/integrations/:id/events/emit', requireUserAuth, verifyCsrf, async (req: AuthedRequest, res) => {
    const uid = req.currentUser!.id;
    const integration = findOwnedIntegration(String(req.params.id), uid);
    if (!integration) {
      res.status(404).json({ error: 'Integração não encontrada.' });
      return;
    }
    if (integration.status !== 'active') {
      res.status(409).json({ error: 'A integração está suspensa. Reactive-a para emitir eventos.' });
      return;
    }
    const eventName = String(req.body?.eventName ?? 'integration.test').trim();
    const payload =
      req.body?.payload && typeof req.body.payload === 'object' && !Array.isArray(req.body.payload)
        ? (req.body.payload as Record<string, unknown>)
        : { event: eventName, test: true };

    const result = await dispatchIntegrationEvent({
      ownerId: uid,
      sourceIntegrationId: integration.id,
      eventName,
      payload,
      source: 'api',
      environment: safeEnv(req.body?.environment, integration.environment),
      idempotencyKey: typeof req.body?.idempotencyKey === 'string' ? req.body.idempotencyKey : undefined,
      traceId: typeof req.body?.traceId === 'string' ? req.body.traceId : undefined,
      incomingTraceIds: Array.isArray(req.body?.incomingTraceIds) ? req.body.incomingTraceIds : undefined,
      hopCount: typeof req.body?.hopCount === 'number' ? req.body.hopCount : undefined,
    });
    await store.flush();
    res.status(result.deduplicated ? 200 : 202).json(result);
  });

  // --------------------------------------------------------------------------
  // 7. Connections & Routes (`Ligações`) CRUD + Transform Preview
  // --------------------------------------------------------------------------
  app.get('/api/integration-connections', requireUserAuth, (req: AuthedRequest, res) => {
    store.ensureIntegrationCollections();
    const uid = req.currentUser!.id;
    const connections = (store.state.integrationConnections ?? [])
      .filter((c) => c.ownerId === uid)
      .map(buildConnectionPublic);
    res.json({ connections });
  });

  app.post('/api/integration-connections/preview-transform', requireUserAuth, verifyCsrf, (req: AuthedRequest, res) => {
    const payload =
      req.body?.payload && typeof req.body.payload === 'object' && !Array.isArray(req.body.payload)
        ? (req.body.payload as Record<string, unknown>)
        : {};
    const filters = parseFilters(req.body?.filters);
    const transform = parseTransform(req.body?.transform);
    const matched = evaluateFilters(payload, filters);
    const transformed = applyDeclarativeTransform(payload, transform);
    res.json({ matched, transformed });
  });

  app.post('/api/integration-connections', requireUserAuth, verifyCsrf, async (req: AuthedRequest, res) => {
    store.ensureIntegrationCollections();
    const uid = req.currentUser!.id;
    const name = String(req.body?.name ?? '').trim();
    const sourceIntegrationId = String(req.body?.sourceIntegrationId ?? '').trim();
    if (name.length < 2) {
      res.status(400).json({ error: 'O nome da ligação é obrigatório.' });
      return;
    }
    const sourceInt = findOwnedIntegration(sourceIntegrationId, uid);
    if (!sourceInt) {
      res.status(404).json({ error: 'Integração de origem não encontrada.' });
      return;
    }

    const now = new Date().toISOString();
    const connId = `iconn_${crypto.randomBytes(6).toString('hex')}`;
    const conn = {
      id: connId,
      ownerId: uid,
      name: name.slice(0, 80),
      description: String(req.body?.description ?? '').trim().slice(0, 300),
      sourceIntegrationId,
      environment: safeEnv(req.body?.environment, sourceInt.environment),
      triggerEvents:
        Array.isArray(req.body?.triggerEvents) && req.body.triggerEvents.length > 0
          ? req.body.triggerEvents.map((e: unknown) => String(e).trim()).filter(Boolean)
          : ['*'],
      filters: parseFilters(req.body?.filters),
      transform: parseTransform(req.body?.transform),
      headers: parseHeaders(req.body?.headers),
      timeoutMs: Math.max(1000, Math.min(30_000, Number(req.body?.timeoutMs ?? 8000))),
      maxRetries: Math.max(1, Math.min(10, Number(req.body?.maxRetries ?? 3))),
      retryBackoffMs: Math.max(500, Math.min(60_000, Number(req.body?.retryBackoffMs ?? 1500))),
      status: safeStatus(req.body?.status, 'active'),
      createdAt: now,
      updatedAt: now,
    };
    store.state.integrationConnections!.unshift(conn);

    const targetsInput = Array.isArray(req.body?.targets) ? req.body.targets : [];
    for (const t of targetsInput) {
      if (!t || typeof t !== 'object') continue;
      const tr = t as Record<string, unknown>;
      const targetUrl = String(tr.targetUrl ?? '').trim();
      if (targetUrl && !validateExternalUrl(targetUrl, { requireHttps: false }).ok) {
        continue;
      }
      const route: IntegrationRouteTargetPublic = {
        id: `irt_${crypto.randomBytes(6).toString('hex')}`,
        connectionId: connId,
        ownerId: uid,
        targetIntegrationId: typeof tr.targetIntegrationId === 'string' && tr.targetIntegrationId ? tr.targetIntegrationId : null,
        targetWebhookId: typeof tr.targetWebhookId === 'string' && tr.targetWebhookId ? tr.targetWebhookId : null,
        targetUrl,
        method: safeMethod(tr.method, 'POST'),
        headers: parseHeaders(tr.headers),
        authCredentialId: typeof tr.authCredentialId === 'string' && tr.authCredentialId ? tr.authCredentialId : null,
        signingCredentialId: typeof tr.signingCredentialId === 'string' && tr.signingCredentialId ? tr.signingCredentialId : null,
        filters: parseFilters(tr.filters),
        transform: parseTransform(tr.transform),
        timeoutMs: Math.max(1000, Math.min(30_000, Number(tr.timeoutMs ?? conn.timeoutMs))),
        maxRetries: Math.max(1, Math.min(10, Number(tr.maxRetries ?? conn.maxRetries))),
        retryBackoffMs: Math.max(500, Math.min(60_000, Number(tr.retryBackoffMs ?? conn.retryBackoffMs))),
        status: safeStatus(tr.status, 'active'),
        createdAt: now,
        updatedAt: now,
      };
      store.state.integrationRoutes!.unshift(route);
    }

    appendIntegrationAudit({
      ownerId: uid,
      integrationId: sourceIntegrationId,
      actorId: req.currentUser!.id,
      actorEmail: req.currentUser!.email,
      action: 'connection.created',
      targetType: 'connection',
      targetId: connId,
      metadata: { name, targets: targetsInput.length },
      ipAddress: getClientIp(req),
    });

    store.schedulePersist();
    await store.flush();
    res.status(201).json({ connection: buildConnectionPublic(conn) });
  });

  app.patch('/api/integration-connections/:id', requireUserAuth, verifyCsrf, async (req: AuthedRequest, res) => {
    const uid = req.currentUser!.id;
    const conn = (store.state.integrationConnections ?? []).find(
      (c) => c.id === String(req.params.id) && c.ownerId === uid
    );
    if (!conn) {
      res.status(404).json({ error: 'Ligação não encontrada.' });
      return;
    }
    const now = new Date().toISOString();
    if (typeof req.body?.name === 'string' && req.body.name.trim().length >= 2) {
      conn.name = req.body.name.trim().slice(0, 80);
    }
    if (req.body?.status !== undefined) {
      conn.status = safeStatus(req.body.status, conn.status);
    }
    if (Array.isArray(req.body?.triggerEvents)) {
      conn.triggerEvents = req.body.triggerEvents.map((e: unknown) => String(e).trim()).filter(Boolean);
    }
    if (req.body?.filters !== undefined) {
      conn.filters = parseFilters(req.body.filters);
    }
    if (req.body?.transform !== undefined) {
      conn.transform = parseTransform(req.body.transform);
    }
    conn.updatedAt = now;
    store.schedulePersist();
    await store.flush();
    res.json({ connection: buildConnectionPublic(conn) });
  });

  app.delete('/api/integration-connections/:id', requireUserAuth, verifyCsrf, async (req: AuthedRequest, res) => {
    const uid = req.currentUser!.id;
    const id = String(req.params.id);
    const idx = (store.state.integrationConnections ?? []).findIndex((c) => c.id === id && c.ownerId === uid);
    if (idx === -1) {
      res.status(404).json({ error: 'Ligação não encontrada.' });
      return;
    }
    store.markDeleted('integrationConnections', id);
    store.state.integrationConnections!.splice(idx, 1);
    for (const r of (store.state.integrationRoutes ?? []).filter((x) => x.connectionId === id)) {
      store.markDeleted('integrationRoutes', r.id);
    }
    store.state.integrationRoutes = (store.state.integrationRoutes ?? []).filter((x) => x.connectionId !== id);
    store.schedulePersist();
    await store.flush();
    res.json({ ok: true });
  });

  // --------------------------------------------------------------------------
  // 8. Deliveries, Trace, Manual Retry & Retry Worker Trigger
  // --------------------------------------------------------------------------
  app.get('/api/integration-deliveries', requireUserAuth, (req: AuthedRequest, res) => {
    store.ensureIntegrationCollections();
    const uid = req.currentUser!.id;
    const status = String(req.query.status ?? '').trim();
    const traceId = String(req.query.traceId ?? '').trim();
    const integrationId = String(req.query.integrationId ?? '').trim();

    let items = (store.state.integrationDeliveries ?? []).filter((d) => d.ownerId === uid);
    if (status) items = items.filter((d) => d.status === status);
    if (traceId) items = items.filter((d) => d.traceId === traceId);
    if (integrationId) {
      items = items.filter(
        (d) => d.sourceIntegrationId === integrationId || d.targetIntegrationId === integrationId
      );
    }
    res.json({ deliveries: items.slice(0, 200) });
  });

  app.post('/api/integration-deliveries/:id/retry', requireUserAuth, verifyCsrf, async (req: AuthedRequest, res) => {
    const uid = req.currentUser!.id;
    const delivery = await retryIntegrationDelivery(String(req.params.id), uid, true);
    if (!delivery) {
      res.status(404).json({ error: 'Entrega não encontrada.' });
      return;
    }
    await store.flush();
    res.json({ delivery });
  });

  app.post('/api/integration-deliveries/process-retries', requireUserAuth, verifyCsrf, async (_req, res) => {
    const processed = await processDueIntegrationRetries(25);
    await store.flush();
    res.json({ processed });
  });

  // --------------------------------------------------------------------------
  // 9. Inbound Integration Webhook Receiver (External Apps -> ApiGrade)
  // --------------------------------------------------------------------------
  const handleIntegrationInbound = async (req: Request, res: Response) => {
    store.ensureIntegrationCollections();
    const token = String(req.params.token ?? '').trim();
    if (!token) {
      res.status(400).json({ error: 'Token de webhook em falta.' });
      return;
    }

    let webhook = (store.state.integrationWebhooks ?? []).find(
      (w) => w.direction === 'inbound' && w.ingestToken === token
    );
    let integration = webhook
      ? (store.state.integrations ?? []).find((i) => i.id === webhook!.integrationId)
      : (store.state.integrations ?? []).find((i) => i.inboundWebhookToken === token);

    if (!integration && process.env['APIGRADE_PERSISTENCE'] !== 'local_json') {
      await store.syncFromPostgresIfNewer(true);
      webhook = (store.state.integrationWebhooks ?? []).find(
        (w) => w.direction === 'inbound' && w.ingestToken === token
      );
      integration = webhook
        ? (store.state.integrations ?? []).find((i) => i.id === webhook!.integrationId)
        : (store.state.integrations ?? []).find((i) => i.inboundWebhookToken === token);
    }

    if (!integration) {
      res.status(404).json({ error: 'Endpoint de entrada de integração não encontrado.' });
      return;
    }
    if (integration.status !== 'active' || (webhook && webhook.status !== 'active')) {
      res.status(403).json({ error: 'Integração ou webhook suspenso.' });
      return;
    }

    const rawBody =
      typeof (req as { rawBody?: string }).rawBody === 'string'
        ? (req as { rawBody?: string }).rawBody!
        : JSON.stringify(req.body ?? {});

    const authCheck = verifyInboundWebhookCredentials({
      integration,
      webhook,
      rawBody,
      headers: req.headers,
    });
    if (!authCheck.ok) {
      appendIntegrationLog({
        ownerId: integration.ownerId,
        integrationId: integration.id,
        level: 'warn',
        category: 'security',
        message: `Webhook de entrada rejeitado (HTTP ${authCheck.status}): ${authCheck.error}`,
        httpStatus: authCheck.status,
      });
      store.schedulePersist();
      await store.flush();
      res.status(authCheck.status).json({ error: authCheck.error });
      return;
    }

    const payload =
      req.body && typeof req.body === 'object' && !Array.isArray(req.body)
        ? (req.body as Record<string, unknown>)
        : { raw: rawBody };
    const eventName =
      (typeof req.headers['x-apigrade-event'] === 'string' && req.headers['x-apigrade-event'].trim()) ||
      (typeof req.headers['x-webhook-event'] === 'string' && req.headers['x-webhook-event'].trim()) ||
      (typeof payload.event === 'string' && payload.event.trim()) ||
      'webhook.received';
    const idempotencyKey =
      (typeof req.headers['x-webhook-id'] === 'string' && req.headers['x-webhook-id'].trim()) ||
      (typeof req.headers['x-apigrade-idempotency-key'] === 'string' && req.headers['x-apigrade-idempotency-key'].trim()) ||
      undefined;
    const incomingTraceRaw = typeof req.headers['x-apigrade-trace'] === 'string' ? req.headers['x-apigrade-trace'] : '';
    const incomingTraceIds = incomingTraceRaw.split(',').map((s) => s.trim()).filter(Boolean);
    const traceId = typeof req.headers['x-apigrade-trace-id'] === 'string' ? req.headers['x-apigrade-trace-id'] : undefined;
    const hopCount = Number(req.headers['x-apigrade-hop'] ?? 0) || undefined;

    const routed = await dispatchIntegrationEvent({
      ownerId: integration.ownerId,
      sourceIntegrationId: integration.id,
      eventName,
      payload,
      source: 'webhook',
      environment: webhook?.environment ?? integration.environment,
      idempotencyKey,
      traceId,
      incomingTraceIds,
      hopCount,
    });
    await store.flush();

    if (routed.loopBlocked) {
      res.status(409).json({
        ok: false,
        loopBlocked: true,
        traceId: routed.event.traceId,
        error: 'Loop de encaminhamento detectado e bloqueado.',
      });
      return;
    }

    res.status(routed.deduplicated ? 200 : 202).json({
      ok: true,
      eventId: routed.event.id,
      traceId: routed.event.traceId,
      deduplicated: routed.deduplicated,
      deliveriesCount: routed.deliveries.length,
    });
  };

  app.post('/api/integrations/ingest/:token', handleIntegrationInbound);
  app.post('/webhooks/int/:token', handleIntegrationInbound);

  // --------------------------------------------------------------------------
  // 10. Public Integration API (/api/v1/integrations/...) — Scoped API Key Only
  // --------------------------------------------------------------------------
  app.get('/api/v1/integrations/me', requireIntegrationApiKey, (req: PublicApiRequest, res) => {
    const origin = getEffectiveOrigin(req);
    res.json({ integration: toPublicIntegration(req.integration!, origin, true) });
  });

  app.post('/api/v1/integrations/events', requireIntegrationApiKey, async (req: PublicApiRequest, res) => {
    const integ = req.integration!;
    const eventName = String(req.body?.event ?? req.body?.eventName ?? '').trim();
    if (!eventName) {
      res.status(400).json({ error: 'Campo "event" é obrigatório.' });
      return;
    }
    const payload =
      req.body?.payload && typeof req.body.payload === 'object' && !Array.isArray(req.body.payload)
        ? (req.body.payload as Record<string, unknown>)
        : {};
    const result = await dispatchIntegrationEvent({
      ownerId: integ.ownerId,
      sourceIntegrationId: integ.id,
      eventName,
      payload,
      source: 'api',
      environment: integ.environment,
      idempotencyKey: typeof req.body?.idempotencyKey === 'string' ? req.body.idempotencyKey : undefined,
      traceId: typeof req.body?.traceId === 'string' ? req.body.traceId : undefined,
      incomingTraceIds: Array.isArray(req.body?.traceIntegrationIds) ? req.body.traceIntegrationIds : undefined,
    });
    await store.flush();
    res.status(result.deduplicated ? 200 : 202).json({
      ok: true,
      eventId: result.event.id,
      traceId: result.event.traceId,
      deduplicated: result.deduplicated,
      loopBlocked: result.loopBlocked,
      deliveriesCount: result.deliveries.length,
    });
  });

  app.get('/api/v1/integrations/events', requireIntegrationApiKey, (req: PublicApiRequest, res) => {
    const integ = req.integration!;
    const events = (store.state.integrationEvents ?? [])
      .filter((e) => e.ownerId === integ.ownerId && e.integrationId === integ.id && !e.isCatalogEntry)
      .slice(0, 100);
    res.json({ events });
  });

  app.get('/api/v1/integrations/webhooks', requireIntegrationApiKey, (req: PublicApiRequest, res) => {
    const integ = req.integration!;
    const origin = getEffectiveOrigin(req);
    const webhooks = (store.state.integrationWebhooks ?? [])
      .filter((w) => w.ownerId === integ.ownerId && w.integrationId === integ.id)
      .map((w) => decorateWebhook(w, origin));
    res.json({ webhooks });
  });

  app.post('/api/v1/integrations/webhooks', requireIntegrationApiKey, async (req: PublicApiRequest, res) => {
    const integ = req.integration!;
    const origin = getEffectiveOrigin(req);
    const url = String(req.body?.url ?? '').trim();
    if (!url || !validateExternalUrl(url, { requireHttps: integ.securityConfig.enforceHttps }).ok) {
      res.status(400).json({ error: 'URL de webhook inválido.' });
      return;
    }
    const now = new Date().toISOString();
    const webhook: IntegrationWebhookPublic = {
      id: `iwh_${crypto.randomBytes(6).toString('hex')}`,
      integrationId: integ.id,
      ownerId: integ.ownerId,
      name: String(req.body?.name ?? 'Webhook API').trim().slice(0, 80),
      direction: 'outbound',
      environment: integ.environment,
      url,
      ingestToken: '',
      ingestUrl: '',
      method: 'POST',
      events: Array.isArray(req.body?.events) && req.body.events.length > 0 ? req.body.events.map(String) : ['*'],
      headers: parseHeaders(req.body?.headers),
      authCredentialId: null,
      signingCredentialId: null,
      requireHmac: false,
      verifyTimestamp: true,
      timestampToleranceSec: 300,
      timeoutMs: 8000,
      maxRetries: 3,
      retryBackoffMs: 1500,
      rateLimitPerMin: 120,
      status: 'active',
      deliveredCount: 0,
      failedCount: 0,
      lastTriggeredAt: null,
      lastTestStatus: null,
      lastTestLatencyMs: null,
      createdAt: now,
      updatedAt: now,
    };
    store.state.integrationWebhooks!.unshift(webhook);
    store.schedulePersist();
    await store.flush();
    res.status(201).json({ webhook: decorateWebhook(webhook, origin) });
  });

  app.get('/api/v1/integrations/deliveries', requireIntegrationApiKey, (req: PublicApiRequest, res) => {
    const integ = req.integration!;
    const deliveries = (store.state.integrationDeliveries ?? [])
      .filter((d) => d.ownerId === integ.ownerId && (d.sourceIntegrationId === integ.id || d.targetIntegrationId === integ.id))
      .slice(0, 100);
    res.json({ deliveries });
  });

  app.post('/api/v1/integrations/deliveries/:deliveryId/retry', requireIntegrationApiKey, async (req: PublicApiRequest, res) => {
    const integ = req.integration!;
    const delivery = (store.state.integrationDeliveries ?? []).find(
      (d) => d.id === String(req.params.deliveryId) && d.ownerId === integ.ownerId && d.sourceIntegrationId === integ.id
    );
    if (!delivery) {
      res.status(404).json({ error: 'Entrega não encontrada para esta integração.' });
      return;
    }
    const updated = await retryIntegrationDelivery(delivery.id, integ.ownerId, true);
    await store.flush();
    res.json({ delivery: updated });
  });

  app.get('/api/v1/integrations/test', requireIntegrationApiKey, (req: PublicApiRequest, res) => {
    res.json({ ok: true, integrationId: req.integration!.id, slug: req.integration!.slug, status: req.integration!.status });
  });
}
