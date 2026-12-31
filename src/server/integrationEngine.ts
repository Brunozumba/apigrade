import crypto from 'node:crypto';
import type {
  IntegrationApiPublic,
  IntegrationConnectionPublic,
  IntegrationCredentialPublic,
  IntegrationDeliveryAttempt,
  IntegrationDeliveryPublic,
  IntegrationEndpointPublic,
  IntegrationEnvironment,
  IntegrationEventPublic,
  IntegrationFilterRule,
  IntegrationFormatType,
  IntegrationHttpMethod,
  IntegrationLogPublic,
  IntegrationMonitoringSummary,
  IntegrationPublic,
  IntegrationRouteTargetPublic,
  IntegrationSecurityConfig,
  IntegrationTestResult,
  IntegrationTransformConfig,
  IntegrationTransformRule,
  IntegrationWebhookPublic,
} from '../shared/integrations.ts';
import {
  decryptSecret,
  encryptSecret,
  generateOpaqueToken,
  generatePrefixedKey,
  hashToken,
  maskSecretHint,
  redactHeaders,
  safeExternalFetch,
  signHmacPayload,
  validateExternalUrlWithDns,
  verifyHmacSignature,
} from './crypto.ts';
import { calculateBackoffMs, matchesEventSubscription } from './engine.ts';
import {
  store,
  type IntegrationCredentialInternal,
  type IntegrationInternal,
} from './store.ts';

async function readResponsePreview(response: Response, maxBytes: number): Promise<string> {
  const reader = response.body?.getReader();
  if (!reader) return '';
  const decoder = new TextDecoder();
  let total = 0;
  let output = '';
  try {
    while (total < maxBytes) {
      const chunk = await reader.read();
      if (chunk.done) break;
      const remaining = maxBytes - total;
      const value = chunk.value.subarray(0, remaining);
      total += value.byteLength;
      output += decoder.decode(value, { stream: total < maxBytes });
      if (value.byteLength < chunk.value.byteLength) {
        await reader.cancel();
        break;
      }
    }
    if (total < maxBytes) output += decoder.decode();
    else await reader.cancel();
  } finally {
    reader.releaseLock();
  }
  return output;
}

const FORBIDDEN_PATH_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
export const DEFAULT_MAX_HOPS = 8;

export function slugifyIntegrationName(name: string): string {
  const base = name
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  return base || `app-${crypto.randomBytes(3).toString('hex')}`;
}

export function buildUniqueIntegrationSlug(ownerId: string, name: string): string {
  const base = slugifyIntegrationName(name);
  const existing = new Set(
    (store.state.integrations ?? []).filter((i) => i.ownerId === ownerId).map((i) => i.slug)
  );
  if (!existing.has(base)) return base;
  for (let i = 2; i < 1000; i++) {
    const candidate = `${base}-${i}`;
    if (!existing.has(candidate)) return candidate;
  }
  return `${base}-${crypto.randomBytes(3).toString('hex')}`;
}

export function defaultSecurityConfig(): IntegrationSecurityConfig {
  return {
    enforceHttps: store.state.settings.enforceHttpsOutbound,
    verifyHmacTimestamp: true,
    timestampToleranceSec: 300,
    allowExternalCredentials: true,
    allowGeneratedCredentials: true,
    idempotencyWindowHours: 24,
    maxHops: DEFAULT_MAX_HOPS,
    rateLimitPerMin: Math.max(30, store.state.settings.defaultRateLimitPerMin || 120),
    ipAllowlist: [],
  };
}

export function toPublicCredential(c: IntegrationCredentialInternal): IntegrationCredentialPublic {
  const graceActive =
    Boolean(c.previousValueEncrypted || c.previousValueHash) &&
    Boolean(c.graceUntil) &&
    Date.parse(c.graceUntil!) > Date.now();
  return {
    id: c.id,
    integrationId: c.integrationId,
    ownerId: c.ownerId,
    name: c.name,
    type: c.type,
    origin: c.origin,
    direction: c.direction,
    environment: c.environment,
    valueHint: c.valueHint,
    headerName: c.headerName,
    scopes: c.scopes,
    status: c.expiresAt && Date.parse(c.expiresAt) <= Date.now() && c.status === 'active' ? 'expired' : c.status,
    expiresAt: c.expiresAt,
    lastUsedAt: c.lastUsedAt,
    graceUntil: graceActive ? c.graceUntil : null,
    hasPreviousSecret: graceActive,
    history: c.history,
    createdAt: c.createdAt,
    updatedAt: c.updatedAt,
  };
}

export function toPublicIntegration(i: IntegrationInternal, origin: string, includeCounts = true): IntegrationPublic {
  const base = origin.replace(/\/+$/, '');
  const pub: IntegrationPublic = {
    id: i.id,
    ownerId: i.ownerId,
    slug: i.slug,
    name: i.name,
    color: i.color,
    logoUrl: i.logoUrl,
    description: i.description,
    category: i.category,
    environment: i.environment,
    environmentId: i.environmentId,
    mainUrl: i.mainUrl,
    domain: i.domain,
    status: i.status,
    tags: i.tags,
    apiKeyPrefix: i.apiKeyPrefix,
    inboundWebhookToken: i.inboundWebhookToken,
    inboundWebhookUrl: `${base}/api/integrations/ingest/${i.inboundWebhookToken}`,
    apiEndpointUrl: `${base}/api/v1/integrations/${i.id}`,
    securityConfig: i.securityConfig,
    lastActivityAt: i.lastActivityAt,
    createdAt: i.createdAt,
    updatedAt: i.updatedAt,
  };
  if (includeCounts) {
    const creds = (store.state.integrationCredentials ?? []).filter((c) => c.integrationId === i.id);
    const apis = (store.state.integrationApis ?? []).filter((a) => a.integrationId === i.id);
    const endpoints = (store.state.integrationEndpoints ?? []).filter((e) => e.integrationId === i.id);
    const webhooks = (store.state.integrationWebhooks ?? []).filter((w) => w.integrationId === i.id);
    const events = (store.state.integrationEvents ?? []).filter((e) => e.integrationId === i.id && !e.isCatalogEntry);
    const connsOut = (store.state.integrationConnections ?? []).filter((c) => c.sourceIntegrationId === i.id);
    const connsInIds = new Set(
      (store.state.integrationRoutes ?? [])
        .filter((r) => r.targetIntegrationId === i.id)
        .map((r) => r.connectionId)
    );
    const deliveries = (store.state.integrationDeliveries ?? []).filter(
      (d) => d.sourceIntegrationId === i.id || d.targetIntegrationId === i.id
    );
    pub.counts = {
      credentials: creds.length,
      apis: apis.length,
      endpoints: endpoints.length,
      webhooks: webhooks.length,
      events: events.length,
      connectionsOut: connsOut.length,
      connectionsIn: connsInIds.size,
      deliveriesTotal: deliveries.length,
      deliveriesDelivered: deliveries.filter((d) => d.status === 'delivered').length,
      deliveriesFailed: deliveries.filter((d) => d.status === 'failed' || d.status === 'dlq').length,
      deliveriesPending: deliveries.filter((d) => d.status === 'pending' || d.status === 'retrying').length,
      dlqCount: deliveries.filter((d) => d.status === 'dlq').length,
    };
  }
  return pub;
}

export function appendIntegrationLog(entry: {
  ownerId: string;
  integrationId: string;
  level: IntegrationLogPublic['level'];
  category: IntegrationLogPublic['category'];
  message: string;
  httpStatus?: number | null;
  latencyMs?: number | null;
  traceId?: string | null;
  metadata?: Record<string, unknown>;
}): void {
  store.ensureIntegrationCollections();
  const log: IntegrationLogPublic = {
    id: `ilog_${crypto.randomBytes(6).toString('hex')}`,
    ownerId: entry.ownerId,
    integrationId: entry.integrationId,
    level: entry.level,
    category: entry.category,
    message: entry.message.slice(0, 400),
    httpStatus: entry.httpStatus ?? null,
    latencyMs: entry.latencyMs ?? null,
    traceId: entry.traceId ?? null,
    metadata: entry.metadata ?? {},
    createdAt: new Date().toISOString(),
  };
  store.state.integrationLogs!.unshift(log);
  const maxLogs = 1500;
  if (store.state.integrationLogs!.length > maxLogs) {
    store.state.integrationLogs!.length = maxLogs;
  }
  const int = (store.state.integrations ?? []).find((i) => i.id === entry.integrationId);
  if (int) {
    int.lastActivityAt = log.createdAt;
  }
}

export function appendIntegrationAudit(entry: {
  ownerId: string;
  integrationId: string | null;
  actorId: string | null;
  actorEmail: string;
  action: string;
  targetType: string;
  targetId: string;
  metadata?: Record<string, unknown>;
  ipAddress?: string;
}): void {
  store.ensureIntegrationCollections();
  store.state.integrationAuditLogs!.unshift({
    id: `iaud_${crypto.randomBytes(6).toString('hex')}`,
    ownerId: entry.ownerId,
    integrationId: entry.integrationId,
    actorId: entry.actorId,
    actorEmail: entry.actorEmail,
    action: entry.action,
    targetType: entry.targetType,
    targetId: entry.targetId,
    metadata: entry.metadata ?? {},
    ipAddress: entry.ipAddress ?? '',
    createdAt: new Date().toISOString(),
  });
  if (store.state.integrationAuditLogs!.length > 1000) {
    store.state.integrationAuditLogs!.length = 1000;
  }
}

// ============================================================================
// Safe Declarative Path Helpers, Filters & Payload Transformer (ZERO eval)
// ============================================================================

function splitSafePath(pathStr: string): string[] {
  return pathStr
    .split('.')
    .map((s) => s.trim())
    .filter((s) => s.length > 0 && !FORBIDDEN_PATH_KEYS.has(s));
}

export function getNestedValue(obj: unknown, dotPath: string): unknown {
  if (!obj || typeof obj !== 'object') return undefined;
  const parts = splitSafePath(dotPath);
  if (parts.length === 0) return undefined;
  let current: unknown = obj;
  for (const part of parts) {
    if (current === null || current === undefined || typeof current !== 'object') {
      return undefined;
    }
    if (Array.isArray(current)) {
      const idx = Number(part);
      if (!Number.isInteger(idx) || idx < 0 || idx >= current.length) return undefined;
      current = current[idx];
    } else {
      if (!Object.prototype.hasOwnProperty.call(current, part)) return undefined;
      current = (current as Record<string, unknown>)[part];
    }
  }
  return current;
}

export function setNestedValue(obj: Record<string, unknown>, dotPath: string, value: unknown): void {
  const parts = splitSafePath(dotPath);
  if (parts.length === 0) return;
  let current: Record<string, unknown> = obj;
  for (let i = 0; i < parts.length - 1; i++) {
    const key = parts[i];
    if (FORBIDDEN_PATH_KEYS.has(key)) return;
    const next = current[key];
    if (!next || typeof next !== 'object' || Array.isArray(next)) {
      current[key] = {};
    }
    current = current[key] as Record<string, unknown>;
  }
  const leaf = parts[parts.length - 1];
  if (FORBIDDEN_PATH_KEYS.has(leaf)) return;
  current[leaf] = value;
}

export function deleteNestedValue(obj: Record<string, unknown>, dotPath: string): void {
  const parts = splitSafePath(dotPath);
  if (parts.length === 0) return;
  let current: Record<string, unknown> = obj;
  for (let i = 0; i < parts.length - 1; i++) {
    const key = parts[i];
    const next = current[key];
    if (!next || typeof next !== 'object' || Array.isArray(next)) return;
    current = next as Record<string, unknown>;
  }
  const leaf = parts[parts.length - 1];
  if (Object.prototype.hasOwnProperty.call(current, leaf)) {
    delete current[leaf];
  }
}

export function evaluateFilterRule(payload: Record<string, unknown>, rule: IntegrationFilterRule): boolean {
  if (!rule || typeof rule.field !== 'string' || !rule.field.trim()) return true;
  const actual = getNestedValue(payload, rule.field);
  const expected = rule.value;
  switch (rule.operator) {
    case 'exists':
      return actual !== undefined && actual !== null && actual !== '';
    case 'eq':
      return actual === expected || String(actual ?? '') === String(expected ?? '');
    case 'neq':
      return actual !== expected && String(actual ?? '') !== String(expected ?? '');
    case 'contains':
      if (Array.isArray(actual)) return actual.some((item) => String(item) === String(expected ?? ''));
      return typeof actual === 'string' && actual.toLowerCase().includes(String(expected ?? '').toLowerCase());
    case 'not_contains':
      if (Array.isArray(actual)) return !actual.some((item) => String(item) === String(expected ?? ''));
      return !(typeof actual === 'string' && actual.toLowerCase().includes(String(expected ?? '').toLowerCase()));
    case 'gt': {
      const a = Number(actual);
      const b = Number(expected);
      return Number.isFinite(a) && Number.isFinite(b) && a > b;
    }
    case 'gte': {
      const a = Number(actual);
      const b = Number(expected);
      return Number.isFinite(a) && Number.isFinite(b) && a >= b;
    }
    case 'lt': {
      const a = Number(actual);
      const b = Number(expected);
      return Number.isFinite(a) && Number.isFinite(b) && a < b;
    }
    case 'lte': {
      const a = Number(actual);
      const b = Number(expected);
      return Number.isFinite(a) && Number.isFinite(b) && a <= b;
    }
    case 'in': {
      const list = Array.isArray(expected)
        ? expected.map(String)
        : String(expected ?? '')
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean);
      return list.includes(String(actual ?? ''));
    }
    default:
      return true;
  }
}

export function evaluateFilters(payload: Record<string, unknown>, filters?: IntegrationFilterRule[]): boolean {
  if (!Array.isArray(filters) || filters.length === 0) return true;
  return filters.every((f) => evaluateFilterRule(payload, f));
}

function applyFormat(value: unknown, format?: IntegrationFormatType): unknown {
  if (value === undefined || value === null) return value;
  switch (format) {
    case 'uppercase':
      return String(value).toUpperCase();
    case 'lowercase':
      return String(value).toLowerCase();
    case 'trim':
      return String(value).trim();
    case 'number': {
      const n = Number(value);
      return Number.isFinite(n) ? n : 0;
    }
    case 'string':
      return String(value);
    case 'boolean':
      if (typeof value === 'boolean') return value;
      return ['true', '1', 'yes', 'sim'].includes(String(value).trim().toLowerCase());
    case 'iso_date': {
      const d = new Date(String(value));
      return Number.isNaN(d.getTime()) ? String(value) : d.toISOString();
    }
    default:
      return value;
  }
}

function resolveTemplateValue(tpl: unknown, source: Record<string, unknown>): unknown {
  if (typeof tpl === 'string') {
    const exactMatch = tpl.match(/^\{\{\s*([a-zA-Z0-9_.\[\]]+)\s*\}\}$/);
    if (exactMatch) {
      return getNestedValue(source, exactMatch[1]);
    }
    return tpl.replace(/\{\{\s*([a-zA-Z0-9_.\[\]]+)\s*\}\}/g, (_m, pathExpr: string) => {
      const val = getNestedValue(source, pathExpr);
      return val === undefined || val === null ? '' : String(val);
    });
  }
  if (Array.isArray(tpl)) {
    return tpl.map((item) => resolveTemplateValue(item, source));
  }
  if (tpl && typeof tpl === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(tpl as Record<string, unknown>)) {
      if (FORBIDDEN_PATH_KEYS.has(k)) continue;
      out[k] = resolveTemplateValue(v, source);
    }
    return out;
  }
  return tpl;
}

export function applyDeclarativeTransform(
  inputPayload: Record<string, unknown>,
  config?: IntegrationTransformConfig | null
): Record<string, unknown> {
  const source = structuredClone(inputPayload && typeof inputPayload === 'object' ? inputPayload : {});
  if (!config || config.mode === 'passthrough') {
    return source;
  }
  if (config.mode === 'template' && config.template && typeof config.template === 'object') {
    const out = resolveTemplateValue(config.template, source);
    return out && typeof out === 'object' && !Array.isArray(out)
      ? (out as Record<string, unknown>)
      : {};
  }

  const target: Record<string, unknown> = config.dropUnmapped ? {} : structuredClone(source);
  const rules: IntegrationTransformRule[] = Array.isArray(config.rules) ? config.rules : [];

  for (const rule of rules) {
    if (!rule || typeof rule.op !== 'string') continue;
    if (rule.when && !evaluateFilterRule(source, rule.when)) continue;

    switch (rule.op) {
      case 'map': {
        if (!rule.from || !rule.to) break;
        const val = getNestedValue(source, rule.from);
        if (val !== undefined) {
          setNestedValue(target, rule.to, val);
        }
        break;
      }
      case 'rename': {
        if (!rule.from || !rule.to) break;
        const val = getNestedValue(target, rule.from);
        if (val !== undefined) {
          setNestedValue(target, rule.to, val);
          if (rule.from !== rule.to) {
            deleteNestedValue(target, rule.from);
          }
        }
        break;
      }
      case 'remove': {
        if (!rule.from) break;
        deleteNestedValue(target, rule.from);
        break;
      }
      case 'set': {
        if (!rule.to) break;
        setNestedValue(target, rule.to, rule.value);
        break;
      }
      case 'default': {
        if (!rule.to) break;
        const current = getNestedValue(target, rule.to);
        if (current === undefined || current === null || current === '') {
          setNestedValue(target, rule.to, rule.value);
        }
        break;
      }
      case 'format': {
        const srcPath = rule.from || rule.to;
        const dstPath = rule.to || rule.from;
        if (!srcPath || !dstPath) break;
        const val = getNestedValue(target, srcPath) ?? getNestedValue(source, srcPath);
        if (val !== undefined) {
          setNestedValue(target, dstPath, applyFormat(val, rule.format));
        }
        break;
      }
      default:
        break;
    }
  }
  return target;
}

// ============================================================================
// Credential Helpers & Verification (with Grace Period Rotation)
// ============================================================================

export function createEncryptedCredentialRecord(params: {
  integrationId: string;
  ownerId: string;
  name: string;
  type: IntegrationCredentialInternal['type'];
  origin: IntegrationCredentialInternal['origin'];
  direction: IntegrationCredentialInternal['direction'];
  environment: IntegrationEnvironment;
  rawValue: string;
  headerName?: string;
  scopes?: string[];
  expiresAt?: string | null;
  actorEmail: string;
  note?: string;
}): IntegrationCredentialInternal {
  const now = new Date().toISOString();
  const trimmed = params.rawValue.trim();
  return {
    id: `icred_${crypto.randomBytes(6).toString('hex')}`,
    integrationId: params.integrationId,
    ownerId: params.ownerId,
    name: params.name.trim(),
    type: params.type,
    origin: params.origin,
    direction: params.direction,
    environment: params.environment,
    valueEncrypted: encryptSecret(trimmed),
    valueHash: hashToken(trimmed),
    valueHint: maskSecretHint(trimmed),
    previousValueEncrypted: null,
    previousValueHash: null,
    graceUntil: null,
    headerName: (params.headerName ?? '').trim(),
    scopes: Array.isArray(params.scopes) ? params.scopes.filter(Boolean) : ['*'],
    status: 'active',
    expiresAt: params.expiresAt ?? null,
    lastUsedAt: null,
    history: [
      {
        at: now,
        action: 'created',
        actorEmail: params.actorEmail,
        note: params.note ?? `Credencial criada (${params.origin === 'apigrade' ? 'gerada pelo ApiGrade' : 'externa'}).`,
      },
    ],
    createdAt: now,
    updatedAt: now,
  };
}

export function generateCredentialValueForType(type: IntegrationCredentialInternal['type']): string {
  switch (type) {
    case 'api_key':
      return generatePrefixedKey('ag_int').rawKey;
    case 'api_secret':
    case 'oauth2_client_secret':
      return generatePrefixedKey('intsec').rawKey;
    case 'webhook_secret':
    case 'hmac_secret':
      return generatePrefixedKey('int_wh').rawKey;
    case 'oauth2_client_id':
      return `cid_${crypto.randomBytes(12).toString('hex')}`;
    default:
      return generateOpaqueToken(28);
  }
}

export function isCredentialUsable(c: IntegrationCredentialInternal): boolean {
  if (c.status !== 'active') return false;
  if (c.expiresAt && Date.parse(c.expiresAt) <= Date.now()) return false;
  return true;
}

export function getActiveCredentialSecrets(c: IntegrationCredentialInternal): string[] {
  const out: string[] = [];
  if (!isCredentialUsable(c)) return out;
  if (c.valueEncrypted) {
    try {
      const current = decryptSecret(c.valueEncrypted).trim();
      if (current) out.push(current);
    } catch {
      // Skip undecryptable values
    }
  }
  const graceActive = c.graceUntil && Date.parse(c.graceUntil) > Date.now();
  if (graceActive && c.previousValueEncrypted) {
    try {
      const prev = decryptSecret(c.previousValueEncrypted).trim();
      if (prev && !out.includes(prev)) out.push(prev);
    } catch {
      // Skip
    }
  }
  return out;
}

export function verifySecretAgainstCredential(
  c: IntegrationCredentialInternal,
  rawCandidate: string
): boolean {
  if (!isCredentialUsable(c) || !rawCandidate) return false;
  const candidateHash = Buffer.from(hashToken(rawCandidate.trim()), 'hex');
  if (c.valueHash) {
    const expected = Buffer.from(c.valueHash, 'hex');
    if (expected.length === candidateHash.length && crypto.timingSafeEqual(expected, candidateHash)) {
      c.lastUsedAt = new Date().toISOString();
      return true;
    }
  }
  const graceActive = c.graceUntil && Date.parse(c.graceUntil) > Date.now();
  if (graceActive && c.previousValueHash) {
    const prevExpected = Buffer.from(c.previousValueHash, 'hex');
    if (prevExpected.length === candidateHash.length && crypto.timingSafeEqual(prevExpected, candidateHash)) {
      c.lastUsedAt = new Date().toISOString();
      return true;
    }
  }
  return false;
}

export function buildHeadersFromCredential(c: IntegrationCredentialInternal | undefined): Record<string, string> {
  if (!c || !isCredentialUsable(c) || !c.valueEncrypted) return {};
  let raw = '';
  try {
    raw = decryptSecret(c.valueEncrypted).trim();
  } catch {
    return {};
  }
  if (!raw) return {};
  c.lastUsedAt = new Date().toISOString();

  switch (c.type) {
    case 'bearer_token':
    case 'custom_token':
      return { Authorization: `Bearer ${raw}` };
    case 'basic_auth': {
      const encoded = raw.includes(':') ? Buffer.from(raw, 'utf8').toString('base64') : raw;
      return { Authorization: `Basic ${encoded}` };
    }
    case 'api_key':
      return { [c.headerName || 'X-API-Key']: raw };
    case 'api_secret':
      return { [c.headerName || 'X-API-Secret']: raw };
    case 'custom_header':
      return c.headerName ? { [c.headerName]: raw } : {};
    case 'oauth2_client_id':
      return { [c.headerName || 'X-Client-Id']: raw };
    case 'oauth2_client_secret':
      return { [c.headerName || 'X-Client-Secret']: raw };
    default:
      return {};
  }
}

export function verifyInboundWebhookCredentials(params: {
  integration: IntegrationInternal;
  webhook?: IntegrationWebhookPublic | null;
  rawBody: string;
  headers: Record<string, string | string[] | undefined>;
}): { ok: true; matchedCredentialId: string | null } | { ok: false; status: number; error: string } {
  const getHeader = (name: string): string => {
    const val = params.headers[name.toLowerCase()];
    if (Array.isArray(val)) return (val[0] ?? '').trim();
    return typeof val === 'string' ? val.trim() : '';
  };

  const creds = (store.state.integrationCredentials ?? []).filter(
    (c) =>
      c.integrationId === params.integration.id &&
      (c.direction === 'inbound' || c.direction === 'both') &&
      isCredentialUsable(c)
  );

  // 1. Check HMAC signature if required by webhook or provided in headers
  const sigHeader =
    getHeader('x-apigrade-signature') ||
    getHeader('x-webhook-signature') ||
    getHeader('x-signature-256') ||
    getHeader('svix-signature') ||
    getHeader('x-hmac-signature');
  const tsHeader =
    getHeader('x-apigrade-timestamp') ||
    getHeader('x-webhook-timestamp') ||
    getHeader('svix-timestamp');

  const requireHmac = params.webhook ? params.webhook.requireHmac : false;
  const verifyTs = params.webhook ? params.webhook.verifyTimestamp : params.integration.securityConfig.verifyHmacTimestamp;
  const toleranceSec = params.webhook
    ? params.webhook.timestampToleranceSec
    : params.integration.securityConfig.timestampToleranceSec;

  if (requireHmac || sigHeader) {
    const hmacCreds = params.webhook?.signingCredentialId
      ? creds.filter((c) => c.id === params.webhook!.signingCredentialId)
      : creds.filter((c) => c.type === 'webhook_secret' || c.type === 'hmac_secret');

    if (hmacCreds.length === 0) {
      if (requireHmac) {
        return { ok: false, status: 401, error: 'Nenhum segredo HMAC activo configurado para esta integração.' };
      }
    } else if (!sigHeader) {
      return { ok: false, status: 401, error: 'Cabeçalho de assinatura HMAC em falta.' };
    } else {
      for (const cred of hmacCreds) {
        const secrets = getActiveCredentialSecrets(cred);
        for (const secret of secrets) {
          const check = verifyHmacSignature(
            secret,
            params.rawBody,
            sigHeader,
            verifyTs ? toleranceSec : 0,
            Math.floor(Date.now() / 1000),
            tsHeader || undefined
          );
          if (check.valid) {
            cred.lastUsedAt = new Date().toISOString();
            return { ok: true, matchedCredentialId: cred.id };
          }
        }
      }
      return { ok: false, status: 401, error: 'Assinatura HMAC inválida ou expirada.' };
    }
  }

  // 2. Check Authorization Bearer / Basic / API Key if webhook or integration requires auth
  const authHeader = getHeader('authorization');
  const apiKeyHeader = getHeader('x-apigrade-key') || getHeader('x-api-key');
  const providedToken =
    authHeader.toLowerCase().startsWith('bearer ')
      ? authHeader.slice(7).trim()
      : authHeader.toLowerCase().startsWith('basic ')
      ? Buffer.from(authHeader.slice(6).trim(), 'base64').toString('utf8')
      : apiKeyHeader;

  if (params.webhook?.authCredentialId) {
    const cred = creds.find((c) => c.id === params.webhook!.authCredentialId);
    if (!cred || !providedToken || !verifySecretAgainstCredential(cred, providedToken)) {
      return { ok: false, status: 401, error: 'Credencial de autenticação inválida ou revogada.' };
    }
    return { ok: true, matchedCredentialId: cred.id };
  }

  if (providedToken) {
    // Allow matching the integration's auto-generated API key or any active inbound credential
    if (params.integration.apiKeyHash) {
      const candidateHash = Buffer.from(hashToken(providedToken), 'hex');
      const expected = Buffer.from(params.integration.apiKeyHash, 'hex');
      if (candidateHash.length === expected.length && crypto.timingSafeEqual(candidateHash, expected)) {
        return { ok: true, matchedCredentialId: 'integration_primary_key' };
      }
    }
    for (const cred of creds) {
      if (verifySecretAgainstCredential(cred, providedToken)) {
        return { ok: true, matchedCredentialId: cred.id };
      }
    }
    return { ok: false, status: 401, error: 'Chave ou token de autenticação não reconhecido.' };
  }

  return { ok: true, matchedCredentialId: null };
}

// ============================================================================
// Connections Helper
// ============================================================================

export function buildConnectionPublic(
  conn: Omit<IntegrationConnectionPublic, 'targets'>
): IntegrationConnectionPublic {
  const targets = (store.state.integrationRoutes ?? []).filter((r) => r.connectionId === conn.id);
  return { ...conn, targets };
}

// ============================================================================
// Live HTTP Testing (APIs, Endpoints, Webhooks)
// ============================================================================

export async function runLiveHttpTest(params: {
  ownerId: string;
  integrationId: string;
  url: string;
  method: IntegrationHttpMethod;
  headers?: Record<string, string>;
  queryParams?: Record<string, string>;
  body?: unknown;
  authCredentialId?: string | null;
  signingCredentialId?: string | null;
  timeoutMs?: number;
  requireHttps?: boolean;
  isWebhook?: boolean;
}): Promise<IntegrationTestResult> {
  const testedAt = new Date().toISOString();
  const validation = await validateExternalUrlWithDns(params.url, {
    requireHttps: params.requireHttps ?? store.state.settings.enforceHttpsOutbound,
  });
  if (!validation.ok) {
    return {
      ok: false,
      url: params.url,
      method: params.method,
      httpStatus: null,
      latencyMs: 0,
      requestHeadersMasked: {},
      responseHeadersMasked: {},
      responsePreview: '',
      error: validation.error || 'URL inválido ou bloqueado por política de segurança SSRF.',
      testedAt,
    };
  }

  const finalUrl = new URL(params.url);
  for (const [k, v] of Object.entries(params.queryParams ?? {})) {
    if (k.trim()) finalUrl.searchParams.set(k.trim(), v);
  }

  const authCred = params.authCredentialId
    ? (store.state.integrationCredentials ?? []).find(
        (c) => c.id === params.authCredentialId && c.ownerId === params.ownerId
      )
    : undefined;
  const authHeaders = buildHeadersFromCredential(authCred);

  const reqHeaders: Record<string, string> = {
    'User-Agent': 'ApiGrade-Integrations/1.0',
    Accept: 'application/json, text/plain, */*',
    ...(params.headers ?? {}),
    ...authHeaders,
  };

  let bodyStr: string | undefined;
  if (!['GET', 'HEAD', 'OPTIONS'].includes(params.method)) {
    bodyStr = JSON.stringify(
      params.body ?? {
        event: params.isWebhook ? 'integration.webhook.test' : 'integration.api.test',
        test: true,
        sentAt: testedAt,
      }
    );
    if (!Object.keys(reqHeaders).some((k) => k.toLowerCase() === 'content-type')) {
      reqHeaders['Content-Type'] = 'application/json';
    }
  }

  if (params.isWebhook && params.signingCredentialId && bodyStr) {
    const signCred = (store.state.integrationCredentials ?? []).find(
      (c) => c.id === params.signingCredentialId && c.ownerId === params.ownerId
    );
    const secret = signCred ? getActiveCredentialSecrets(signCred)[0] : '';
    if (secret) {
      const signed = signHmacPayload(secret, bodyStr);
      reqHeaders['x-apigrade-timestamp'] = String(signed.timestamp);
      reqHeaders['x-apigrade-signature'] = signed.signatureHeader;
      reqHeaders['x-webhook-signature'] = signed.signatureHeader;
      reqHeaders['x-webhook-id'] = `test_${crypto.randomBytes(6).toString('hex')}`;
    }
  }

  const requestHeadersMasked = redactHeaders(reqHeaders);
  const started = Date.now();
  try {
    const res = await safeExternalFetch(finalUrl.toString(), {
      method: params.method,
      headers: reqHeaders,
      body: bodyStr,
      signal: AbortSignal.timeout(Math.min(20_000, Math.max(1000, params.timeoutMs ?? 8000))),
    }, { requireHttps: params.requireHttps ?? store.state.settings.enforceHttpsOutbound });
    const latencyMs = Date.now() - started;
    const responseHeadersMasked = redactHeaders(Object.fromEntries(res.headers.entries()));
    const responsePreview = await readResponsePreview(res, 128 * 1024);
    const ok = res.status >= 200 && res.status < 300;
    appendIntegrationLog({
      ownerId: params.ownerId,
      integrationId: params.integrationId,
      level: ok ? 'info' : 'error',
      category: params.isWebhook ? 'webhook' : 'api',
      message: `Teste ${params.method} ${finalUrl.origin}${finalUrl.pathname} -> HTTP ${res.status}`,
      httpStatus: res.status,
      latencyMs,
    });
    return {
      ok,
      url: finalUrl.toString(),
      method: params.method,
      httpStatus: res.status,
      latencyMs,
      requestHeadersMasked,
      responseHeadersMasked,
      responsePreview: responsePreview.slice(0, 2000),
      error: ok ? null : `HTTP ${res.status}`,
      testedAt,
    };
  } catch (err) {
    const latencyMs = Date.now() - started;
    const msg = err instanceof Error ? err.message : 'Falha de ligação ao endpoint.';
    appendIntegrationLog({
      ownerId: params.ownerId,
      integrationId: params.integrationId,
      level: 'error',
      category: params.isWebhook ? 'webhook' : 'api',
      message: `Erro no teste ${params.method} ${finalUrl.origin}${finalUrl.pathname}: ${msg}`,
      httpStatus: null,
      latencyMs,
    });
    return {
      ok: false,
      url: finalUrl.toString(),
      method: params.method,
      httpStatus: null,
      latencyMs,
      requestHeadersMasked,
      responseHeadersMasked: {},
      responsePreview: '',
      error: msg,
      testedAt,
    };
  }
}

// ============================================================================
// Central Event Engine, Anti-Loop Protection, Routing & Delivery
// ============================================================================

async function executeRouteDelivery(delivery: IntegrationDeliveryPublic, route: IntegrationRouteTargetPublic): Promise<void> {
  const now = new Date().toISOString();
  const attemptNo = delivery.attemptCount + 1;
  delivery.attemptCount = attemptNo;
  delivery.updatedAt = now;

  const sourceInt = (store.state.integrations ?? []).find((i) => i.id === delivery.sourceIntegrationId);
  const requireHttps = sourceInt?.securityConfig.enforceHttps ?? store.state.settings.enforceHttpsOutbound;

  const validation = await validateExternalUrlWithDns(delivery.targetUrl, { requireHttps });
  if (!validation.ok) {
    const errMsg = validation.error || 'URL de destino inválido ou bloqueado.';
    delivery.errorMessage = errMsg;
    delivery.httpStatus = null;
    delivery.latencyMs = 0;
    delivery.attempts.unshift({
      attempt: attemptNo,
      at: now,
      httpStatus: null,
      latencyMs: 0,
      responsePreview: '',
      error: errMsg,
    });
    finalizeFailedDelivery(delivery, route, errMsg);
    return;
  }

  const authCred = route.authCredentialId
    ? (store.state.integrationCredentials ?? []).find(
        (c) => c.id === route.authCredentialId && c.ownerId === delivery.ownerId
      )
    : undefined;
  const authHeaders = buildHeadersFromCredential(authCred);

  const payloadString = JSON.stringify(delivery.transformedPayload);
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'User-Agent': 'ApiGrade-Router/1.0',
    'x-webhook-id': delivery.idempotencyKey,
    'x-apigrade-event': delivery.eventName,
    'x-apigrade-delivery-id': delivery.id,
    'x-apigrade-trace-id': delivery.traceId,
    'x-apigrade-trace': delivery.traceIntegrationIds.join(','),
    'x-apigrade-hop': String(delivery.hopCount),
    'x-apigrade-source-integration': delivery.sourceIntegrationId,
    ...(attemptNo > 1 ? { 'x-webhook-redelivery': 'true' } : {}),
    ...(route.headers ?? {}),
    ...authHeaders,
  };

  // Sign outbound payload with route signing secret or target webhook's signing secret or source hmac secret
  let signingCredId = route.signingCredentialId;
  if (!signingCredId && route.targetWebhookId) {
    const wh = (store.state.integrationWebhooks ?? []).find((w) => w.id === route.targetWebhookId);
    signingCredId = wh?.signingCredentialId ?? null;
  }
  if (signingCredId) {
    const signCred = (store.state.integrationCredentials ?? []).find(
      (c) => c.id === signingCredId && c.ownerId === delivery.ownerId
    );
    const secret = signCred ? getActiveCredentialSecrets(signCred)[0] : '';
    if (secret) {
      const signed = signHmacPayload(secret, payloadString);
      headers['x-apigrade-timestamp'] = String(signed.timestamp);
      headers['x-apigrade-signature'] = signed.signatureHeader;
      headers['x-webhook-signature'] = signed.signatureHeader;
    }
  }

  delivery.requestHeadersMasked = redactHeaders(headers);
  const started = Date.now();
  try {
    const res = await safeExternalFetch(delivery.targetUrl, {
      method: route.method || 'POST',
      headers,
      body: ['GET', 'HEAD'].includes(route.method) ? undefined : payloadString,
      signal: AbortSignal.timeout(Math.min(25_000, Math.max(1000, route.timeoutMs || 8000))),
    }, { requireHttps });
    const latencyMs = Date.now() - started;
    const preview = (await readResponsePreview(res, 64 * 1024)).slice(0, 1000);
    delivery.httpStatus = res.status;
    delivery.latencyMs = latencyMs;
    delivery.responsePreview = preview;
    const attemptEntry: IntegrationDeliveryAttempt = {
      attempt: attemptNo,
      at: now,
      httpStatus: res.status,
      latencyMs,
      responsePreview: preview,
      error: res.status >= 200 && res.status < 300 ? null : `HTTP ${res.status}`,
    };
    delivery.attempts.unshift(attemptEntry);

    if (res.status >= 200 && res.status < 300) {
      delivery.status = 'delivered';
      delivery.nextRetryAt = null;
      delivery.errorMessage = null;
      if (route.targetWebhookId) {
        const wh = (store.state.integrationWebhooks ?? []).find((w) => w.id === route.targetWebhookId);
        if (wh) {
          wh.deliveredCount += 1;
          wh.lastTriggeredAt = now;
        }
      }
      appendIntegrationLog({
        ownerId: delivery.ownerId,
        integrationId: delivery.sourceIntegrationId,
        level: 'info',
        category: 'delivery',
        message: `Entrega ${delivery.eventName} -> HTTP ${res.status} (${latencyMs}ms)`,
        httpStatus: res.status,
        latencyMs,
        traceId: delivery.traceId,
        metadata: { deliveryId: delivery.id, targetUrl: delivery.targetUrl },
      });
    } else {
      finalizeFailedDelivery(delivery, route, `HTTP ${res.status}: ${preview.slice(0, 160)}`);
    }
  } catch (err) {
    const latencyMs = Date.now() - started;
    const msg = err instanceof Error ? err.message : 'Erro de rede na entrega.';
    delivery.httpStatus = null;
    delivery.latencyMs = latencyMs;
    delivery.attempts.unshift({
      attempt: attemptNo,
      at: now,
      httpStatus: null,
      latencyMs,
      responsePreview: '',
      error: msg,
    });
    finalizeFailedDelivery(delivery, route, msg);
  }
}

function finalizeFailedDelivery(
  delivery: IntegrationDeliveryPublic,
  route: IntegrationRouteTargetPublic,
  errorMessage: string
): void {
  delivery.errorMessage = errorMessage.slice(0, 400);
  if (route.targetWebhookId) {
    const wh = (store.state.integrationWebhooks ?? []).find((w) => w.id === route.targetWebhookId);
    if (wh) {
      wh.failedCount += 1;
      wh.lastTriggeredAt = new Date().toISOString();
    }
  }

  if (delivery.attemptCount < delivery.maxRetries) {
    const baseMs = calculateBackoffMs(route.retryBackoffMs || 1500, delivery.attemptCount);
    const jitter = Math.floor(Math.random() * 400);
    delivery.status = 'retrying';
    delivery.nextRetryAt = new Date(Date.now() + baseMs + jitter).toISOString();
    appendIntegrationLog({
      ownerId: delivery.ownerId,
      integrationId: delivery.sourceIntegrationId,
      level: 'warn',
      category: 'delivery',
      message: `Falha na tentativa ${delivery.attemptCount}/${delivery.maxRetries} para ${delivery.eventName}. Retry agendado.`,
      httpStatus: delivery.httpStatus,
      latencyMs: delivery.latencyMs,
      traceId: delivery.traceId,
      metadata: { deliveryId: delivery.id, error: delivery.errorMessage, nextRetryAt: delivery.nextRetryAt },
    });
  } else {
    delivery.status = 'dlq';
    delivery.nextRetryAt = null;
    appendIntegrationLog({
      ownerId: delivery.ownerId,
      integrationId: delivery.sourceIntegrationId,
      level: 'error',
      category: 'delivery',
      message: `Entrega ${delivery.eventName} movida para DLQ após ${delivery.attemptCount} tentativas.`,
      httpStatus: delivery.httpStatus,
      latencyMs: delivery.latencyMs,
      traceId: delivery.traceId,
      metadata: { deliveryId: delivery.id, error: delivery.errorMessage },
    });
  }
}

export async function dispatchIntegrationEvent(params: {
  ownerId: string;
  sourceIntegrationId: string;
  eventName: string;
  payload: Record<string, unknown>;
  source: IntegrationEventPublic['source'];
  environment?: IntegrationEnvironment;
  idempotencyKey?: string;
  traceId?: string;
  incomingTraceIds?: string[];
  hopCount?: number;
}): Promise<{
  event: IntegrationEventPublic;
  deduplicated: boolean;
  loopBlocked: boolean;
  deliveries: IntegrationDeliveryPublic[];
}> {
  store.ensureIntegrationCollections();
  const now = new Date().toISOString();
  const sourceInt = (store.state.integrations ?? []).find(
    (i) => i.id === params.sourceIntegrationId && i.ownerId === params.ownerId
  );
  if (!sourceInt) {
    throw new Error('Integração de origem não encontrada.');
  }

  const environment = params.environment ?? sourceInt.environment;
  const traceId = params.traceId?.trim() || `trc_${crypto.randomBytes(8).toString('hex')}`;
  const incomingTrace = Array.isArray(params.incomingTraceIds)
    ? params.incomingTraceIds.filter(Boolean)
    : [];
  const hopCount = (params.hopCount ?? incomingTrace.length) + 1;
  const maxHops = sourceInt.securityConfig.maxHops || DEFAULT_MAX_HOPS;
  const idempotencyKey =
    params.idempotencyKey?.trim() || `evt_${crypto.randomBytes(10).toString('hex')}`;

  // Idempotency / duplicate check inside the owner scope
  const existingEvent = (store.state.integrationEvents ?? []).find(
    (e) =>
      !e.isCatalogEntry &&
      e.ownerId === params.ownerId &&
      e.integrationId === sourceInt.id &&
      e.idempotencyKey === idempotencyKey
  );
  if (existingEvent) {
    appendIntegrationLog({
      ownerId: params.ownerId,
      integrationId: sourceInt.id,
      level: 'info',
      category: 'event',
      message: `Evento duplicado ignorado por idempotência (${params.eventName}, key=${idempotencyKey}).`,
      traceId: existingEvent.traceId,
    });
    return { event: existingEvent, deduplicated: true, loopBlocked: false, deliveries: [] };
  }

  // Anti-loop protection: re-entering an already visited integration OR exceeding max hops
  const loopDetected =
    incomingTrace.includes(sourceInt.id) || hopCount > maxHops;
  const nextTrace = incomingTrace.includes(sourceInt.id)
    ? [...incomingTrace]
    : [...incomingTrace, sourceInt.id];

  const eventRecord: IntegrationEventPublic = {
    id: `ievt_${crypto.randomBytes(8).toString('hex')}`,
    integrationId: sourceInt.id,
    ownerId: params.ownerId,
    eventName: params.eventName.trim(),
    category: 'Recebido',
    description: `Evento ${params.eventName} recebido via ${params.source}`,
    source: params.source,
    environment,
    samplePayload: {},
    isCatalogEntry: false,
    idempotencyKey,
    traceId,
    traceIntegrationIds: nextTrace,
    hopCount,
    payload: params.payload,
    receivedStatus: loopDetected ? 'loop_blocked' : 'accepted',
    receivedAt: now,
    createdAt: now,
    updatedAt: now,
  };
  store.state.integrationEvents!.unshift(eventRecord);
  if (store.state.integrationEvents!.length > 1500) {
    store.state.integrationEvents!.length = 1500;
  }

  if (loopDetected) {
    appendIntegrationLog({
      ownerId: params.ownerId,
      integrationId: sourceInt.id,
      level: 'warn',
      category: 'security',
      message: `Loop detectado e bloqueado para ${params.eventName} (hop ${hopCount}/${maxHops}).`,
      traceId,
      metadata: { traceIntegrationIds: nextTrace },
    });
    store.schedulePersist();
    return { event: eventRecord, deduplicated: false, loopBlocked: true, deliveries: [] };
  }

  // Find active connections from this source integration matching environment & trigger event
  const connections = (store.state.integrationConnections ?? []).filter(
    (c) =>
      c.ownerId === params.ownerId &&
      c.sourceIntegrationId === sourceInt.id &&
      c.status === 'active' &&
      c.environment === environment &&
      matchesEventSubscription(c.triggerEvents, eventRecord.eventName)
  );

  const createdDeliveries: IntegrationDeliveryPublic[] = [];

  for (const conn of connections) {
    if (!evaluateFilters(params.payload, conn.filters)) {
      appendIntegrationLog({
        ownerId: params.ownerId,
        integrationId: sourceInt.id,
        level: 'info',
        category: 'route',
        message: `Evento ${eventRecord.eventName} filtrado na ligação "${conn.name}".`,
        traceId,
      });
      continue;
    }

    const connTransformed = applyDeclarativeTransform(params.payload, conn.transform);
    const routes = (store.state.integrationRoutes ?? []).filter(
      (r) => r.connectionId === conn.id && r.status === 'active'
    );

    // Execute routes independently (a failure in one destination never blocks another)
    await Promise.all(
      routes.map(async (route) => {
        const deliveryBaseId = `idel_${crypto.randomBytes(8).toString('hex')}`;
        const perRouteKey = `${idempotencyKey}:${route.id}`;

        // Route-level loop protection against target integration already in trace
        if (route.targetIntegrationId && nextTrace.includes(route.targetIntegrationId)) {
          const blockedDelivery: IntegrationDeliveryPublic = {
            id: deliveryBaseId,
            ownerId: params.ownerId,
            eventRecordId: eventRecord.id,
            eventName: eventRecord.eventName,
            connectionId: conn.id,
            routeId: route.id,
            sourceIntegrationId: sourceInt.id,
            targetIntegrationId: route.targetIntegrationId,
            targetUrl: route.targetUrl,
            environment,
            idempotencyKey: perRouteKey,
            traceId,
            traceIntegrationIds: [...nextTrace, route.targetIntegrationId],
            hopCount: hopCount + 1,
            status: 'loop_blocked',
            attemptCount: 0,
            maxRetries: route.maxRetries,
            nextRetryAt: null,
            httpStatus: null,
            latencyMs: 0,
            requestHeadersMasked: {},
            originalPayload: params.payload,
            transformedPayload: connTransformed,
            responsePreview: '',
            errorMessage: 'Loop de encaminhamento bloqueado: integração de destino já consta no rastro.',
            attempts: [],
            createdAt: now,
            updatedAt: now,
          };
          store.state.integrationDeliveries!.unshift(blockedDelivery);
          createdDeliveries.push(blockedDelivery);
          return;
        }

        if (!evaluateFilters(connTransformed, route.filters)) {
          return;
        }

        const finalPayload = applyDeclarativeTransform(connTransformed, route.transform);
        let resolvedUrl = route.targetUrl.trim();
        if (!resolvedUrl && route.targetWebhookId) {
          const wh = (store.state.integrationWebhooks ?? []).find((w) => w.id === route.targetWebhookId);
          resolvedUrl = wh?.url ?? '';
        }

        const delivery: IntegrationDeliveryPublic = {
          id: deliveryBaseId,
          ownerId: params.ownerId,
          eventRecordId: eventRecord.id,
          eventName: eventRecord.eventName,
          connectionId: conn.id,
          routeId: route.id,
          sourceIntegrationId: sourceInt.id,
          targetIntegrationId: route.targetIntegrationId,
          targetUrl: resolvedUrl,
          environment,
          idempotencyKey: perRouteKey,
          traceId,
          traceIntegrationIds: route.targetIntegrationId
            ? [...nextTrace, route.targetIntegrationId]
            : [...nextTrace],
          hopCount,
          status: 'pending',
          attemptCount: 0,
          maxRetries: Math.max(1, Math.min(10, route.maxRetries || conn.maxRetries || 3)),
          nextRetryAt: null,
          httpStatus: null,
          latencyMs: null,
          requestHeadersMasked: {},
          originalPayload: params.payload,
          transformedPayload: finalPayload,
          responsePreview: '',
          errorMessage: null,
          attempts: [],
          createdAt: now,
          updatedAt: now,
        };
        store.state.integrationDeliveries!.unshift(delivery);
        createdDeliveries.push(delivery);

        if (!resolvedUrl) {
          // Internal integration-to-integration hop when no external URL is configured
          if (route.targetIntegrationId) {
            delivery.status = 'delivered';
            delivery.httpStatus = 200;
            delivery.latencyMs = 0;
            delivery.responsePreview = 'Encaminhado internamente para a integração de destino.';
            delivery.attempts.unshift({
              attempt: 1,
              at: now,
              httpStatus: 200,
              latencyMs: 0,
              responsePreview: delivery.responsePreview,
              error: null,
            });
            await dispatchIntegrationEvent({
              ownerId: params.ownerId,
              sourceIntegrationId: route.targetIntegrationId,
              eventName: eventRecord.eventName,
              payload: finalPayload,
              source: 'webhook',
              environment,
              idempotencyKey: perRouteKey,
              traceId,
              incomingTraceIds: nextTrace,
              hopCount,
            });
          } else {
            delivery.status = 'failed';
            delivery.errorMessage = 'URL de destino não configurado nesta rota.';
          }
          return;
        }

        const mergedRoute: IntegrationRouteTargetPublic = {
          ...route,
          headers: { ...(conn.headers ?? {}), ...(route.headers ?? {}) },
        };
        await executeRouteDelivery(delivery, mergedRoute);
      })
    );
  }

  if (connections.length > 0) {
    eventRecord.receivedStatus = 'routed';
  }
  if (store.state.integrationDeliveries!.length > 1500) {
    store.state.integrationDeliveries!.length = 1500;
  }
  sourceInt.lastActivityAt = now;
  store.schedulePersist();

  return {
    event: eventRecord,
    deduplicated: false,
    loopBlocked: false,
    deliveries: createdDeliveries,
  };
}

export async function retryIntegrationDelivery(
  deliveryId: string,
  ownerId: string,
  manual = true
): Promise<IntegrationDeliveryPublic | null> {
  store.ensureIntegrationCollections();
  const delivery = (store.state.integrationDeliveries ?? []).find(
    (d) => d.id === deliveryId && d.ownerId === ownerId
  );
  if (!delivery) return null;

  const route = (store.state.integrationRoutes ?? []).find((r) => r.id === delivery.routeId);
  const conn = (store.state.integrationConnections ?? []).find((c) => c.id === delivery.connectionId);
  if (!route) {
    delivery.errorMessage = 'Rota de destino já não existe.';
    return delivery;
  }
  if (manual && delivery.attemptCount >= delivery.maxRetries) {
    delivery.maxRetries = delivery.attemptCount + 1;
  }
  const mergedRoute: IntegrationRouteTargetPublic = {
    ...route,
    headers: { ...(conn?.headers ?? {}), ...(route.headers ?? {}) },
  };
  await executeRouteDelivery(delivery, mergedRoute);
  store.schedulePersist();
  return delivery;
}

export async function processDueIntegrationRetries(limit = 15): Promise<number> {
  store.ensureIntegrationCollections();
  const now = Date.now();
  const due = (store.state.integrationDeliveries ?? [])
    .filter(
      (d) =>
        d.status === 'retrying' &&
        d.nextRetryAt &&
        Date.parse(d.nextRetryAt) <= now
    )
    .slice(0, limit);

  for (const delivery of due) {
    await retryIntegrationDelivery(delivery.id, delivery.ownerId, false);
  }
  return due.length;
}

export function computeIntegrationMonitoring(ownerId: string): IntegrationMonitoringSummary {
  store.ensureIntegrationCollections();
  const ints = (store.state.integrations ?? []).filter((i) => i.ownerId === ownerId);
  const apis = (store.state.integrationApis ?? []).filter((a) => a.ownerId === ownerId);
  const eps = (store.state.integrationEndpoints ?? []).filter((e) => e.ownerId === ownerId);
  const whs = (store.state.integrationWebhooks ?? []).filter((w) => w.ownerId === ownerId);
  const conns = (store.state.integrationConnections ?? []).filter((c) => c.ownerId === ownerId);
  const evts = (store.state.integrationEvents ?? []).filter((e) => e.ownerId === ownerId && !e.isCatalogEntry);
  const dels = (store.state.integrationDeliveries ?? []).filter((d) => d.ownerId === ownerId);

  const delivered = dels.filter((d) => d.status === 'delivered').length;
  const pending = dels.filter((d) => d.status === 'pending' || d.status === 'retrying').length;
  const failed = dels.filter((d) => d.status === 'failed').length;
  const dlq = dels.filter((d) => d.status === 'dlq').length;
  const loopsBlocked =
    evts.filter((e) => e.receivedStatus === 'loop_blocked').length +
    dels.filter((d) => d.status === 'loop_blocked').length;

  const latencies = dels.map((d) => d.latencyMs).filter((v): v is number => typeof v === 'number' && v >= 0);
  const avgLatencyMs =
    latencies.length > 0 ? Math.round(latencies.reduce((a, b) => a + b, 0) / latencies.length) : 0;
  const completed = delivered + failed + dlq;
  const successRate = completed > 0 ? Math.round((delivered / completed) * 1000) / 10 : 100;

  return {
    totalIntegrations: ints.length,
    activeIntegrations: ints.filter((i) => i.status === 'active').length,
    suspendedIntegrations: ints.filter((i) => i.status === 'suspended').length,
    totalApis: apis.length,
    totalEndpoints: eps.length,
    totalWebhooks: whs.length,
    totalConnections: conns.length,
    eventsReceived: evts.length,
    eventsDeduplicated: evts.filter((e) => e.receivedStatus === 'deduplicated').length,
    eventsRouted: evts.filter((e) => e.receivedStatus === 'routed').length,
    loopsBlocked,
    deliveriesTotal: dels.length,
    deliveriesDelivered: delivered,
    deliveriesPending: pending,
    deliveriesFailed: failed,
    deliveriesDlq: dlq,
    avgLatencyMs,
    successRate,
  };
}

export type { IntegrationApiPublic, IntegrationEndpointPublic };
