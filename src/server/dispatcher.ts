import crypto from 'node:crypto';
import type { DeliveryLogPublic, HttpMethod, PrimaryAuthType, RequestLogPublic } from '../shared/types.ts';
import {
  decryptSecret,
  redactHeaders,
  redactSensitiveData,
  safeExternalFetch,
  signHmacPayload,
  validateExternalUrlWithDns,
} from './crypto.ts';
import { calculateBackoffMs, matchesEventSubscription } from './engine.ts';
import { executeManagedPrimaryApiRequest, findManagedPrimaryApi } from './managedRuntime.ts';
import { store, type PrimaryApiInternal, type SecondaryApiInternal, type WebhookInternal } from './store.ts';
import {
  classifyOutboundError,
  outboundCircuitBreaker,
  type ProviderErrorCategory,
} from './reliability.ts';
import { logger } from './logger.ts';
import { claimDueRetryJobsInPostgres, isDatabaseConfigured } from '../db/index.ts';

const RETRYABLE_HTTP_STATUSES = new Set([408, 425, 429, 500, 502, 503, 504]);

export function isRetryableDeliveryFailure(httpStatus: number): boolean {
  return httpStatus === 0 || RETRYABLE_HTTP_STATUSES.has(httpStatus) || httpStatus >= 500;
}

async function safeFetchWithTransientRetry(
  url: string,
  init: RequestInit,
  requireHttps: boolean
): Promise<Response> {
  const method = String(init.method || 'GET').toUpperCase();
  const canRetry = ['GET', 'HEAD', 'OPTIONS'].includes(method);
  const attempts = canRetry ? 3 : 1;
  let lastError: unknown;
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    try {
      const response = await safeExternalFetch(url, {
        ...init,
        signal: AbortSignal.timeout(store.state.settings.webhookTimeoutMs || 8000),
      }, { requireHttps });
      if (!canRetry || !isRetryableDeliveryFailure(response.status) || attempt === attempts - 1) return response;
      try { await response.body?.cancel(); } catch { /* ignore response cleanup errors */ }
    } catch (error) {
      lastError = error;
      if (!canRetry || attempt === attempts - 1) throw error;
    }
    await new Promise((resolve) => setTimeout(resolve, 250 * (2 ** attempt)));
  }
  throw lastError instanceof Error ? lastError : new Error('Falha após tentativas automáticas.');
}

const pollingInFlight = new Set<string>();

export function calculatePollingBackoffSeconds(failureCount: number, intervalSeconds: number): number {
  const failures = Math.max(1, Math.floor(failureCount));
  const baseSeconds = Math.max(15, intervalSeconds || 60);
  return Math.min(3600, baseSeconds * (2 ** Math.min(failures, 6)));
}

function markPollingFailure(primary: PrimaryApiInternal, error: string, now = new Date()): void {
  primary.pollingFailureCount = (primary.pollingFailureCount ?? 0) + 1;
  const backoffSeconds = calculatePollingBackoffSeconds(primary.pollingFailureCount, primary.pollingIntervalSec);
  primary.pollingBackoffUntil = new Date(now.getTime() + backoffSeconds * 1000).toISOString();
  primary.lastPollingError = error.slice(0, 500);
  primary.lastPolledAt = now.toISOString();
}

export interface HttpProbeParams {
  url: string;
  method: HttpMethod;
  authType: PrimaryAuthType;
  authHeaderName?: string;
  rawSecret?: string;
  customHeaders?: Record<string, string>;
  queryParams?: Record<string, string>;
  payload?: string;
  requireHttps?: boolean;
}

export interface HttpProbeResult {
  ok: boolean;
  httpStatus: number;
  latencyMs: number;
  headers: Record<string, string>;
  bodyPreview: string;
  error?: string;
  errorCategory?: ProviderErrorCategory;
}

export function buildAuthHeaders(
  authType: PrimaryAuthType,
  authHeaderName: string,
  rawSecret: string
): Record<string, string> {
  if (!rawSecret || authType === 'none') return {};
  switch (authType) {
    case 'bearer':
      return { Authorization: `Bearer ${rawSecret}` };
    case 'basic': {
      const encoded = rawSecret.includes(':')
        ? Buffer.from(rawSecret, 'utf8').toString('base64')
        : rawSecret;
      return { Authorization: `Basic ${encoded}` };
    }
    case 'api_key':
      return { [authHeaderName || 'X-API-Key']: rawSecret };
    case 'custom_header':
      return { [authHeaderName || 'X-Auth-Token']: rawSecret };
    default:
      return {};
  }
}

export async function executeHttpProbe(params: HttpProbeParams): Promise<HttpProbeResult> {
  const urlCheck = await validateExternalUrlWithDns(params.url, {
    requireHttps: params.requireHttps ?? store.state.settings.enforceHttpsOutbound,
  });
  if (!urlCheck.ok) {
    return {
      ok: false,
      httpStatus: 0,
      latencyMs: 0,
      headers: {},
      bodyPreview: '',
      error: urlCheck.error,
    };
  }

  const targetUrl = new URL(urlCheck.url.toString());
  if (params.queryParams) {
    for (const [k, v] of Object.entries(params.queryParams)) {
      if (k.trim()) targetUrl.searchParams.set(k.trim(), v);
    }
  }

  const headers: Record<string, string> = {
    Accept: 'application/json, text/plain;q=0.9, */*;q=0.8',
    'User-Agent': 'ApiGrade-Gateway/1.0',
    ...(params.customHeaders ?? {}),
    ...buildAuthHeaders(params.authType, params.authHeaderName || 'X-API-Key', params.rawSecret || ''),
  };

  const init: RequestInit = {
    method: params.method,
    headers,
    signal: AbortSignal.timeout(store.state.settings.webhookTimeoutMs || 8000),
  };

  if (!['GET', 'HEAD', 'OPTIONS'].includes(params.method) && params.payload && params.payload.trim().length > 0) {
    if (!Object.keys(headers).some((k) => k.toLowerCase() === 'content-type')) {
      headers['Content-Type'] = 'application/json';
    }
    init.body = params.payload;
  }

  const circuitKey = `host:${urlCheck.url.host.toLowerCase()}`;
  const circuitCheck = outboundCircuitBreaker.canExecute(circuitKey);
  if (!circuitCheck.allowed) {
    return {
      ok: false,
      httpStatus: 503,
      latencyMs: 0,
      headers: {},
      bodyPreview: '',
      error: `Provedor temporariamente em circuito aberto (${circuitKey}). Tente novamente em ${Math.ceil(circuitCheck.retryAfterMs / 1000)}s.`,
      errorCategory: 'provider_unavailable',
    };
  }

  const startedAt = Date.now();
  try {
    const response = await safeFetchWithTransientRetry(targetUrl.toString(), init, params.requireHttps ?? store.state.settings.enforceHttpsOutbound);
    const latencyMs = Date.now() - startedAt;
    const text = await response.text();
    const responseHeaders: Record<string, string> = {};
    response.headers.forEach((value, key) => {
      responseHeaders[key] = value;
    });
    const redactedText = String(redactSensitiveData(text)).slice(0, 2000);
    if (response.ok) {
      outboundCircuitBreaker.recordSuccess(circuitKey);
      return {
        ok: true,
        httpStatus: response.status,
        latencyMs,
        headers: redactHeaders(responseHeaders),
        bodyPreview: redactedText,
      };
    }
    const category = classifyOutboundError({ httpStatus: response.status });
    outboundCircuitBreaker.recordFailure(circuitKey, category);
    return {
      ok: false,
      httpStatus: response.status,
      latencyMs,
      headers: redactHeaders(responseHeaders),
      bodyPreview: redactedText,
      error: `HTTP ${response.status}`,
      errorCategory: category,
    };
  } catch (err) {
    const latencyMs = Date.now() - startedAt;
    const category = classifyOutboundError({ error: err });
    outboundCircuitBreaker.recordFailure(circuitKey, category);
    logger.warn('Outbound HTTP probe failed', {
      endpoint: urlCheck.url.host,
      durationMs: latencyMs,
      errorCategory: category,
    });
    return {
      ok: false,
      httpStatus: 0,
      latencyMs,
      headers: {},
      bodyPreview: '',
      error: err instanceof Error ? err.message : 'Falha de ligação ao servidor de destino.',
      errorCategory: category,
    };
  }
}

export async function proxySecondaryApiRequest(args: {
  secondary: SecondaryApiInternal;
  primary: PrimaryApiInternal;
  method: HttpMethod;
  subPath: string;
  queryParams: Record<string, string>;
  bodyString: string;
  incomingHeaders: Record<string, string>;
  skipWebhookFanout?: boolean;
}): Promise<{
  status: number;
  latencyMs: number;
  headers: Record<string, string>;
  body: string;
  error?: string;
}> {
  const { secondary, primary, method, subPath, queryParams, bodyString, skipWebhookFanout = false } = args;

  const targetBase = primary.baseUrl.replace(/\/+$/, '');
  const cleanSub = subPath ? `/${subPath.replace(/^\/+/, '')}` : '';
  const fullTargetUrl = `${targetBase}${cleanSub}`;

  const mergedParams = { ...primary.defaultParams, ...queryParams };
  let probe: HttpProbeResult;

  const managedTarget = primary.isManaged ? primary : findManagedPrimaryApi(fullTargetUrl);
  if (managedTarget) {
    const managedRes = executeManagedPrimaryApiRequest({
      primary: managedTarget,
      method,
      subPath,
      queryParams: mergedParams,
      bodyString: bodyString || (method !== 'GET' ? primary.defaultPayload : ''),
      emitEvents: false,
    });
    probe = {
      ok: managedRes.status >= 200 && managedRes.status < 400,
      httpStatus: managedRes.status,
      latencyMs: managedRes.latencyMs,
      headers: managedRes.headers,
      bodyPreview: managedRes.body,
    };
  } else {
    let rawPrimarySecret = '';
    if (primary.secretEncrypted) {
      try {
        rawPrimarySecret = decryptSecret(primary.secretEncrypted);
      } catch {
        return {
          status: 503,
          latencyMs: 0,
          headers: {},
          body: JSON.stringify({
            error: 'As credenciais desta API principal precisam de ser reintroduzidas no painel ApiGrade.',
            code: 'PRIMARY_SECRET_REENTRY_REQUIRED',
          }),
          error: 'Credential re-entry required',
        };
      }
    }

    probe = await executeHttpProbe({
      url: fullTargetUrl,
      method,
      authType: primary.authType,
      authHeaderName: primary.authHeaderName,
      rawSecret: rawPrimarySecret,
      customHeaders: primary.customHeaders,
      queryParams: mergedParams,
      payload: bodyString || (method !== 'GET' ? primary.defaultPayload : ''),
      requireHttps: store.state.settings.enforceHttpsOutbound,
    });
  }

  const now = new Date().toISOString();
  primary.totalRequests += 1;
  primary.totalLatencyMs += probe.latencyMs;

  secondary.totalRequests += 1;
  secondary.totalLatencyMs += probe.latencyMs;
  secondary.lastUsedAt = now;
  if (probe.ok) {
    secondary.successCount += 1;
  } else {
    secondary.failureCount += 1;
  }

  const reqLog: RequestLogPublic = {
    id: `req_${crypto.randomBytes(6).toString('hex')}`,
    ownerId: primary.ownerId,
    primaryApiId: primary.id,
    secondaryApiId: secondary.id,
    method,
    path: `/v1/${secondary.slug}${cleanSub}`,
    httpStatus: probe.httpStatus || 502,
    latencyMs: probe.latencyMs,
    requestHeaders: redactHeaders(args.incomingHeaders),
    responsePreview: probe.bodyPreview.slice(0, 600),
    errorMessage: probe.error ?? null,
    createdAt: now,
  };
  store.state.requestLogs.unshift(reqLog);
  if (store.state.requestLogs.length > 400) {
    store.state.requestLogs.length = 400;
  }
  store.save();

  // Trigger real-time event fanout to webhooks subscribed to this secondary API or primary API
  if (probe.ok && !skipWebhookFanout) {
    const inferredEvent = secondary.subscribedEvents[0] || primary.pollingEventName || 'api.response';
    let parsedPayload: Record<string, unknown>;
    try {
      const parsed = JSON.parse(probe.bodyPreview);
      parsedPayload =
        typeof parsed === 'object' && parsed !== null
          ? (parsed as Record<string, unknown>)
          : { data: parsed };
    } catch {
      parsedPayload = { preview: probe.bodyPreview.slice(0, 400) };
    }
    void dispatchEvent({
      ownerId: primary.ownerId,
      eventName: inferredEvent,
      payload: {
        source_secondary_api: secondary.slug,
        http_status: probe.httpStatus,
        data: parsedPayload,
      },
      sourceType: 'api_proxy',
      sourceId: secondary.id,
      secondaryApiId: secondary.id,
    });
  }

  return {
    status: probe.httpStatus || 502,
    latencyMs: probe.latencyMs,
    headers: probe.headers,
    body: probe.error ? JSON.stringify({ error: probe.error }) : probe.bodyPreview,
    error: probe.error,
  };
}

async function deliverToWebhookOnce(
  webhook: WebhookInternal,
  delivery: DeliveryLogPublic,
  maxRedirects = 3
): Promise<{ ok: boolean; httpStatus: number; latencyMs: number; responseBody: string; error?: string }> {
  const check = await validateExternalUrlWithDns(webhook.targetUrl, {
    requireHttps: store.state.settings.enforceHttpsOutbound,
  });
  if (!check.ok) {
    return {
      ok: false,
      httpStatus: 0,
      latencyMs: 0,
      responseBody: '',
      error: check.error,
    };
  }

  const envelope = {
    id: delivery.id,
    event: delivery.eventName,
    idempotency_key: delivery.idempotencyKey,
    timestamp: new Date().toISOString(),
    data: delivery.requestPayload,
  };
  const bodyStr = JSON.stringify(envelope);

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'User-Agent': 'ApiGrade-Webhook-Engine/1.0',
    'X-ApiGrade-Event': delivery.eventName,
    'X-ApiGrade-Delivery-Id': delivery.id,
    'X-ApiGrade-Idempotency-Key': delivery.idempotencyKey,
    ...webhook.customHeaders,
  };

  if (webhook.authType === 'hmac' && webhook.signingSecretEncrypted) {
    try {
      const secret = decryptSecret(webhook.signingSecretEncrypted);
      const { signatureHeader, timestamp } = signHmacPayload(secret, bodyStr);
      headers['X-ApiGrade-Signature'] = signatureHeader;
      headers['X-ApiGrade-Timestamp'] = String(timestamp);
    } catch {
      return {
        ok: false,
        httpStatus: 0,
        latencyMs: 0,
        responseBody: '',
        error: 'O segredo HMAC deste webhook precisa de ser reintroduzido antes de enviar entregas assinadas.',
      };
    }
  } else if (webhook.authType !== 'none' && webhook.authType !== 'hmac' && webhook.signingSecretEncrypted) {
    try {
      const credential = decryptSecret(webhook.signingSecretEncrypted);
      if (webhook.authType === 'bearer') headers['Authorization'] = `Bearer ${credential}`;
      else if (webhook.authType === 'basic') headers['Authorization'] = `Basic ${Buffer.from(credential, 'utf8').toString('base64')}`;
      else headers[webhook.authHeaderName || 'X-API-Key'] = credential;
    } catch {
      return {
        ok: false,
        httpStatus: 0,
        latencyMs: 0,
        responseBody: '',
        error: 'A credencial de autenticação deste webhook precisa de ser reintroduzida antes de enviar entregas.',
      };
    }
  }

  const startedAt = Date.now();
  try {
    const deliveryMethod = webhook.method ?? 'POST';
    const deliveryUrl = new URL(check.url.toString());
    if (deliveryMethod === 'GET') {
      deliveryUrl.searchParams.set('event', delivery.eventName);
      deliveryUrl.searchParams.set('delivery_id', delivery.id);
      deliveryUrl.searchParams.set('payload', bodyStr);
    }
    const res = await safeExternalFetch(
      deliveryUrl.toString(),
      {
        method: deliveryMethod,
        headers,
        ...((deliveryMethod === 'GET' || deliveryMethod === 'HEAD' || deliveryMethod === 'OPTIONS') ? {} : { body: bodyStr }),
        signal: AbortSignal.timeout(store.state.settings.webhookTimeoutMs || 8000),
      },
      { requireHttps: store.state.settings.enforceHttpsOutbound, maxRedirects }
    );
    const latencyMs = Date.now() - startedAt;
    const text = (await res.text()).slice(0, 1000);
    return {
      ok: res.ok,
      httpStatus: res.status,
      latencyMs,
      responseBody: String(redactSensitiveData(text)),
      error: res.ok ? undefined : `HTTP ${res.status}`,
    };
  } catch (err) {
    return {
      ok: false,
      httpStatus: 0,
      latencyMs: Date.now() - startedAt,
      responseBody: '',
      error: err instanceof Error ? err.message : 'Timeout ou erro de rede ao entregar Webhook.',
    };
  }
}

function upsertPersistentRetryJob(
  delivery: DeliveryLogPublic,
  webhook: WebhookInternal,
  nextRetryAt: string,
  lastError: string | null
): void {
  const now = new Date().toISOString();
  const existing = store.state.retryJobs.find(
    (j) => j.deliveryId === delivery.id && (j.status === 'pending' || j.status === 'processing')
  );
  if (existing) {
    existing.attempt = delivery.attempts;
    existing.maxAttempts = delivery.maxAttempts;
    existing.nextRetryAt = nextRetryAt;
    existing.status = 'pending';
    existing.lastError = lastError;
    existing.updatedAt = now;
  } else {
    store.state.retryJobs.unshift({
      id: `rjob_${crypto.randomBytes(6).toString('hex')}`,
      ownerId: delivery.ownerId,
      deliveryId: delivery.id,
      webhookId: webhook.id,
      attempt: delivery.attempts,
      maxAttempts: delivery.maxAttempts,
      nextRetryAt,
      status: 'pending',
      lastError,
      createdAt: now,
      updatedAt: now,
    });
    if (store.state.retryJobs.length > 300) {
      store.state.retryJobs.length = 300;
    }
  }
}

function finalizePersistentRetryJob(deliveryId: string, status: 'done' | 'dead_letter', lastError: string | null): void {
  const now = new Date().toISOString();
  for (const job of store.state.retryJobs) {
    if (job.deliveryId === deliveryId && (job.status === 'pending' || job.status === 'processing')) {
      job.status = status;
      job.lastError = lastError;
      job.updatedAt = now;
    }
  }
}

function scheduleRetry(deliveryId: string, webhookId: string, delayMs: number): void {
  const boundedDelay = Math.min(delayMs, 15_000);
  // Best-effort fast retry while container is awake; persisted retryJobs guarantee execution via /api/internal/cron-tick after restart/spin-down
  setTimeout(async () => {
    const delivery = store.state.deliveryLogs.find((d) => d.id === deliveryId);
    const webhook = store.state.webhooks.find((w) => w.id === webhookId);
    const job = store.state.retryJobs.find((j) => j.deliveryId === deliveryId && j.status === 'pending');
    if (!delivery || !webhook || delivery.status !== 'retrying') return;
    if (job) job.status = 'processing';
    await executeDeliveryAttempt(delivery, webhook, true);
  }, boundedDelay).unref();
}

async function executeDeliveryAttempt(
  delivery: DeliveryLogPublic,
  webhook: WebhookInternal,
  scheduleNextIfFailed: boolean,
  maxRedirects = 3
): Promise<DeliveryLogPublic> {
  const result = await deliverToWebhookOnce(webhook, delivery, maxRedirects);
  const now = new Date().toISOString();

  delivery.httpStatus = result.httpStatus;
  delivery.latencyMs = result.latencyMs;
  delivery.responseBody = result.responseBody;
  delivery.errorMessage = result.error ?? null;
  delivery.updatedAt = now;
  webhook.lastTriggeredAt = now;

  if (result.ok) {
    delivery.status = 'delivered';
    delivery.nextRetryAt = null;
    webhook.deliveredCount += 1;
    finalizePersistentRetryJob(delivery.id, 'done', null);
  } else if (isRetryableDeliveryFailure(result.httpStatus) && delivery.attempts < delivery.maxAttempts) {
    const backoff = calculateBackoffMs(delivery.attempts, webhook.retryBackoffMs || 1500, 30_000);
    const nextRetryAt = new Date(Date.now() + backoff).toISOString();
    delivery.status = 'retrying';
    delivery.attempts += 1;
    delivery.nextRetryAt = nextRetryAt;
    webhook.failedCount += 1;
    upsertPersistentRetryJob(delivery, webhook, nextRetryAt, result.error ?? null);
    store.checkOutboundFailureAlert(
      webhook.ownerId,
      webhook.id,
      webhook.name,
      result.httpStatus,
      result.error ?? null
    );
    if (scheduleNextIfFailed) {
      scheduleRetry(delivery.id, webhook.id, backoff);
    }
  } else {
    delivery.status = 'dead_letter';
    delivery.nextRetryAt = null;
    webhook.failedCount += 1;
    finalizePersistentRetryJob(delivery.id, 'dead_letter', result.error ?? null);
    store.checkOutboundFailureAlert(
      webhook.ownerId,
      webhook.id,
      webhook.name,
      result.httpStatus,
      result.error ?? null
    );
  }

  store.save();
  return delivery;
}

export async function dispatchEvent(args: {
  ownerId: string;
  eventName: string;
  payload: Record<string, unknown>;
  sourceType: DeliveryLogPublic['sourceType'];
  sourceId: string;
  idempotencyKey?: string;
  secondaryApiId?: string | null;
  explicitWebhookId?: string | null;
  sourceWebhookId?: string | null;
  publicOrigin?: string;
  testMode?: boolean;
  rejectRedirects?: boolean;
}): Promise<{
  idempotencyKey: string;
  deduplicated: boolean;
  matchedWebhooks: number;
  deliveries: DeliveryLogPublic[];
}> {
  const idempotencyKey = args.idempotencyKey?.trim() || `idem_${crypto.randomBytes(10).toString('hex')}`;
  const scopedKey = `${args.ownerId}:${idempotencyKey}`;

  if (store.state.idempotencyKeys[scopedKey]) {
    const existingDeliveries = store.state.deliveryLogs.filter(
      (d) => d.ownerId === args.ownerId && d.idempotencyKey === idempotencyKey
    );
    return {
      idempotencyKey,
      deduplicated: true,
      matchedWebhooks: existingDeliveries.length,
      deliveries: existingDeliveries,
    };
  }
  store.state.idempotencyKeys[scopedKey] = new Date().toISOString();

  const candidateWebhooks: WebhookInternal[] = [];
  const seenIds = new Set<string>();
  const addCandidate = (wh: WebhookInternal) => {
    if (wh.ownerId !== args.ownerId || wh.status !== 'active' || seenIds.has(wh.id)) return;
    seenIds.add(wh.id);
    candidateWebhooks.push(wh);
  };
  const addActiveVariantsOf = (parentId: string, checkSubscription: boolean) => {
    const variants = store.state.webhooks
      .filter((w) => w.ownerId === args.ownerId && w.status === 'active' && w.parentWebhookId === parentId)
      .sort((a, b) => (a.variantIndex ?? 99) - (b.variantIndex ?? 99));
    for (const variant of variants) {
      if (!checkSubscription || matchesEventSubscription(variant.subscribedEvents, args.eventName)) {
        addCandidate(variant);
      }
    }
  };

  if (args.explicitWebhookId) {
    const target = store.state.webhooks.find(
      (w) => w.id === args.explicitWebhookId && w.ownerId === args.ownerId && w.status === 'active'
    );
    if (target) {
      addCandidate(target);
      addActiveVariantsOf(target.id, false);
    }
  } else if (args.sourceWebhookId) {
    const source = store.state.webhooks.find(
      (w) => w.id === args.sourceWebhookId && w.ownerId === args.ownerId && w.status === 'active'
    );
    if (source) {
      addCandidate(source);
      addActiveVariantsOf(source.id, false);
    }
    // Also forward to any other active subscribed webhooks for this owner
    for (const w of store.state.webhooks) {
      if (w.ownerId !== args.ownerId || w.status !== 'active') continue;
      if (w.parentWebhookId) continue;
      if (args.secondaryApiId && w.secondaryApiId && w.secondaryApiId !== args.secondaryApiId) continue;
      if (w.id === args.sourceWebhookId) continue;
      if (w.direction === 'outbound' || Boolean(w.targetUrl)) {
        if (matchesEventSubscription(w.subscribedEvents, args.eventName)) {
          addCandidate(w);
          addActiveVariantsOf(w.id, false);
        }
      }
    }
  } else {
    for (const w of store.state.webhooks) {
      if (w.ownerId !== args.ownerId || w.status !== 'active') continue;
      if (args.secondaryApiId && w.secondaryApiId && w.secondaryApiId !== args.secondaryApiId) continue;
      if (!matchesEventSubscription(w.subscribedEvents, args.eventName)) continue;

      if (!w.parentWebhookId) {
        addCandidate(w);
        addActiveVariantsOf(w.id, false);
      } else {
        addCandidate(w);
      }
    }
  }

  const redactedPayload = redactSensitiveData(args.payload) as Record<string, unknown>;
  const deliveries: DeliveryLogPublic[] = [];

  for (const webhook of candidateWebhooks) {
    const now = new Date().toISOString();
    const fallbackOrigin = (
      args.publicOrigin ||
      process.env['PUBLIC_WEBHOOK_ORIGIN'] ||
      process.env['APP_URL'] ||
      ''
    )
      .trim()
      .replace(/\/+$/, '');
    const activeSlug = webhook.slug || webhook.ingestToken;
    const liveEndpointUrl =
      fallbackOrigin && /^https?:\/\//i.test(fallbackOrigin) && !fallbackOrigin.includes('MY_APP_URL')
        ? `${fallbackOrigin}/webhooks/${activeSlug}`
        : `/webhooks/${activeSlug}`;
    const hasExternalTarget = Boolean(webhook.targetUrl && webhook.targetUrl.trim());

    const delivery: DeliveryLogPublic = {
      id: `dlv_${crypto.randomBytes(6).toString('hex')}`,
      ownerId: args.ownerId,
      eventName: args.eventName,
      idempotencyKey,
      sourceType: args.sourceType,
      sourceId: args.sourceId,
      webhookId: webhook.id,
      webhookName: webhook.name,
      secondaryApiId: args.secondaryApiId ?? webhook.secondaryApiId ?? null,
      targetUrl: hasExternalTarget ? webhook.targetUrl : liveEndpointUrl,
      status: hasExternalTarget ? 'retrying' : 'delivered',
      httpStatus: hasExternalTarget ? 0 : 200,
      latencyMs: hasExternalTarget ? 0 : 1,
      attempts: 1,
      maxAttempts: hasExternalTarget && !args.testMode
        ? Math.max(1, webhook.maxRetries || store.state.settings.defaultWebhookRetries || 3)
        : 1,
      nextRetryAt: null,
      requestPayload: redactedPayload,
      responseBody: hasExternalTarget
        ? ''
        : JSON.stringify({
            received_by: webhook.name,
            webhook_url: liveEndpointUrl,
            variant_index: webhook.variantIndex ?? null,
            parent_webhook_id: webhook.parentWebhookId ?? null,
            mode: 'apigrade_live_webhook',
          }),
      errorMessage: null,
      createdAt: now,
      updatedAt: now,
    };

    store.state.deliveryLogs.unshift(delivery);
    if (store.state.deliveryLogs.length > 500) {
      store.state.deliveryLogs.length = 500;
    }

    if (hasExternalTarget) {
      await executeDeliveryAttempt(delivery, webhook, !args.testMode, args.rejectRedirects ? 0 : 3);
    } else {
      webhook.deliveredCount += 1;
      webhook.lastTriggeredAt = now;
      store.save();
    }
    deliveries.push(delivery);
  }

  // Record internal event trace even if no webhook is attached yet
  if (candidateWebhooks.length === 0) {
    const now = new Date().toISOString();
    const matchedSecondaries = store.state.secondaryApis.filter(
      (s) =>
        s.ownerId === args.ownerId &&
        s.status === 'active' &&
        matchesEventSubscription(s.subscribedEvents, args.eventName)
    );
    const trace: DeliveryLogPublic = {
      id: `dlv_${crypto.randomBytes(6).toString('hex')}`,
      ownerId: args.ownerId,
      eventName: args.eventName,
      idempotencyKey,
      sourceType: args.sourceType,
      sourceId: args.sourceId,
      webhookId: null,
      webhookName:
        matchedSecondaries.length > 0
          ? `Distribuição interna (${matchedSecondaries.length} APIs secundárias)`
          : 'Sem webhooks subscritos',
      secondaryApiId: matchedSecondaries[0]?.id ?? null,
      targetUrl: matchedSecondaries[0] ? `/v1/${matchedSecondaries[0].slug}` : 'internal://queue',
      status: 'delivered',
      httpStatus: 200,
      latencyMs: 2,
      attempts: 1,
      maxAttempts: 1,
      nextRetryAt: null,
      requestPayload: redactedPayload,
      responseBody: JSON.stringify({
        distributed_to_secondary_apis: matchedSecondaries.map((s) => s.slug),
      }),
      errorMessage: null,
      createdAt: now,
      updatedAt: now,
    };
    store.state.deliveryLogs.unshift(trace);
    deliveries.push(trace);
    store.save();
  }

  return {
    idempotencyKey,
    deduplicated: false,
    matchedWebhooks: candidateWebhooks.length,
    deliveries,
  };
}

export async function retryDeliveryManually(
  ownerId: string,
  deliveryId: string,
  isAdminOverride = false
): Promise<{ ok: boolean; delivery?: DeliveryLogPublic; error?: string }> {
  const delivery = store.state.deliveryLogs.find((d) => d.id === deliveryId);
  if (!delivery) return { ok: false, error: 'Registo de entrega não encontrado.' };
  if (!isAdminOverride && delivery.ownerId !== ownerId) {
    return { ok: false, error: 'Acesso negado.' };
  }
  const webhook = store.state.webhooks.find((w) => w.id === delivery.webhookId);
  if (!webhook) {
    return { ok: false, error: 'O Webhook de destino associado já não existe.' };
  }
  delivery.attempts += 1;
  delivery.maxAttempts = Math.max(delivery.maxAttempts, delivery.attempts);
  await executeDeliveryAttempt(delivery, webhook, false);
  return { ok: true, delivery };
}

async function runPollingForPrimaryApiUnlocked(primary: PrimaryApiInternal): Promise<{
  ok: boolean;
  changed: boolean;
  httpStatus: number;
  latencyMs: number;
  dispatchedCount: number;
  error?: string;
}> {
  let probe: HttpProbeResult;
  if (primary.isManaged) {
    const managedRes = executeManagedPrimaryApiRequest({
      primary,
      method: 'GET',
      subPath: '',
      queryParams: primary.defaultParams,
      bodyString: '',
      emitEvents: false,
    });
    probe = {
      ok: managedRes.status >= 200 && managedRes.status < 400,
      httpStatus: managedRes.status,
      latencyMs: managedRes.latencyMs,
      headers: managedRes.headers,
      bodyPreview: managedRes.body,
    };
  } else {
    let rawSecret = '';
    if (primary.secretEncrypted) {
      try {
        rawSecret = decryptSecret(primary.secretEncrypted);
      } catch {
        const error = 'Erro ao desencriptar credenciais da API principal.';
        markPollingFailure(primary, error);
        store.save();
        return { ok: false, changed: false, httpStatus: 0, latencyMs: 0, dispatchedCount: 0, error };
      }
    }

    probe = await executeHttpProbe({
      url: primary.pollingUrl || primary.baseUrl,
      method: 'GET',
      authType: primary.authType,
      authHeaderName: primary.authHeaderName,
      rawSecret,
      customHeaders: primary.customHeaders,
      queryParams: primary.defaultParams,
      requireHttps: store.state.settings.enforceHttpsOutbound,
    });
  }

  const now = new Date().toISOString();
  primary.lastPolledAt = now;

  if (!probe.ok) {
    const error = probe.error ?? `HTTP ${probe.httpStatus}`;
    markPollingFailure(primary, error, new Date(now));
    store.save();
    return { ok: false, changed: false, httpStatus: probe.httpStatus, latencyMs: probe.latencyMs, dispatchedCount: 0, error };
  }

  primary.pollingFailureCount = 0;
  primary.pollingBackoffUntil = null;
  primary.lastPollingError = null;

  const contentHash = crypto.createHash('sha256').update(probe.bodyPreview).digest('hex');
  const changed = primary.lastPollHash !== contentHash;

  let dispatchedCount = 0;
  if (changed) {
    let parsed: Record<string, unknown>;
    try {
      const json = JSON.parse(probe.bodyPreview);
      parsed = typeof json === 'object' && json !== null ? (json as Record<string, unknown>) : { value: json };
    } catch {
      parsed = { raw: probe.bodyPreview.slice(0, 500) };
    }
    const result = await dispatchEvent({
      ownerId: primary.ownerId,
      eventName: primary.pollingEventName || 'data.updated',
      payload: {
        primary_api_id: primary.id,
        primary_api_name: primary.name,
        content_hash: contentHash.slice(0, 16),
        snapshot: parsed,
      },
      sourceType: 'polling',
      sourceId: primary.id,
      idempotencyKey: `poll_${primary.id}_${contentHash.slice(0, 16)}`,
    });
    dispatchedCount = result.deliveries.length;
  }

  // Advance the snapshot only after the event engine accepted the changed payload.
  // If dispatch throws, the same content is retried on the next polling attempt.
  primary.lastPollHash = contentHash;
  store.save();

  return {
    ok: true,
    changed,
    httpStatus: probe.httpStatus,
    latencyMs: probe.latencyMs,
    dispatchedCount,
  };
}

export async function runPollingForPrimaryApi(primary: PrimaryApiInternal): Promise<{
  ok: boolean; changed: boolean; httpStatus: number; latencyMs: number; dispatchedCount: number; error?: string;
}> {
  if (pollingInFlight.has(primary.id)) {
    return { ok: false, changed: false, httpStatus: 0, latencyMs: 0, dispatchedCount: 0, error: 'Consulta desta origem já está em execução.' };
  }
  pollingInFlight.add(primary.id);
  try {
    return await runPollingForPrimaryApiUnlocked(primary);
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Falha inesperada durante a consulta automática.';
    markPollingFailure(primary, message);
    store.save();
    return { ok: false, changed: false, httpStatus: 0, latencyMs: 0, dispatchedCount: 0, error: message };
  } finally {
    pollingInFlight.delete(primary.id);
  }
}

export interface CronTickSummary {
  executedAt: string;
  retriesProcessed: number;
  retriesSucceeded: number;
  retriesDeadLettered: number;
  pollingChecked: number;
  pollingTriggered: number;
  cleanedExpiredRecords: number;
}

/**
 * Stateless cron worker entrypoint called by cron-job.org via POST /api/internal/cron-tick.
 * Processes persistent retryJobs, eligible primary API polling, and Spark storage TTL cleanup.
 */
export async function processCronTick(nowMs = Date.now()): Promise<CronTickSummary> {
  const executedAt = new Date(nowMs).toISOString();
  let retriesProcessed = 0;
  let retriesSucceeded = 0;
  let retriesDeadLettered = 0;
  let pollingChecked = 0;
  let pollingTriggered = 0;
  let cleanedExpiredRecords = 0;

  // 1. Process up to 15 due persistent retry jobs per tick (multi-instance claim when Postgres is active)
  const workerId = `worker_${process.pid}_${crypto.randomBytes(4).toString('hex')}`;
  let claimedIds: Set<string> | null = null;
  if (isDatabaseConfigured()) {
    try {
      const ids = await claimDueRetryJobsInPostgres(workerId, 15);
      claimedIds = new Set(ids);
    } catch {
      // Fallback to in-memory status guard only when Postgres retry table isn't migrated yet
      claimedIds = null;
    }
  }
  const dueJobs = store.state.retryJobs
    .filter((j) => {
      if (j.status !== 'pending' || Date.parse(j.nextRetryAt) > nowMs) return false;
      return claimedIds ? claimedIds.has(j.id) : true;
    })
    .slice(0, 15);

  for (const job of dueJobs) {
    const delivery = store.state.deliveryLogs.find((d) => d.id === job.deliveryId);
    const webhook = store.state.webhooks.find((w) => w.id === job.webhookId);
    if (!delivery || !webhook || delivery.status !== 'retrying' || webhook.status !== 'active') {
      job.status = 'done';
      job.updatedAt = executedAt;
      continue;
    }
    job.status = 'processing';
    job.updatedAt = executedAt;
    retriesProcessed += 1;
    await executeDeliveryAttempt(delivery, webhook, false);
    const updatedStatus: string = delivery.status;
    if (updatedStatus === 'delivered') {
      retriesSucceeded += 1;
    } else if (updatedStatus === 'dead_letter') {
      retriesDeadLettered += 1;
    }
  }

  // 2. Run eligible Primary API polling (bounded to 10 APIs per tick)
  const eligiblePolls = store.state.primaryApis
    .filter((p) => {
      if (!p.pollingEnabled || p.status !== 'active' || p.pollingIntervalSec <= 0) return false;
      const lastMs = p.lastPolledAt ? Date.parse(p.lastPolledAt) : 0;
      const backoffUntil = p.pollingBackoffUntil ? Date.parse(p.pollingBackoffUntil) : 0;
      return nowMs - lastMs >= p.pollingIntervalSec * 1000 && backoffUntil <= nowMs;
    })
    .slice(0, 10);

  for (const primary of eligiblePolls) {
    pollingChecked += 1;
    const res = await runPollingForPrimaryApi(primary);
    if (res.ok && res.changed) {
      pollingTriggered += 1;
    }
  }

  // 3. Spark-quota TTL cleanup (keeps Firestore well under 1 GiB limit)
  const beforeSessions = store.state.sessions.length;
  store.state.sessions = store.state.sessions.filter(
    (s) => !s.revokedAt && Date.parse(s.expiresAt) > nowMs
  );
  cleanedExpiredRecords += beforeSessions - store.state.sessions.length;

  const beforeVerif = store.state.verificationTokens.length;
  store.state.verificationTokens = store.state.verificationTokens.filter(
    (t) => !t.usedAt && Date.parse(t.expiresAt) > nowMs
  );
  cleanedExpiredRecords += beforeVerif - store.state.verificationTokens.length;

  const beforeResets = store.state.passwordResetTokens.length;
  store.state.passwordResetTokens = store.state.passwordResetTokens.filter(
    (t) => !t.usedAt && Date.parse(t.expiresAt) > nowMs
  );
  cleanedExpiredRecords += beforeResets - store.state.passwordResetTokens.length;

  const sevenDaysMs = 7 * 24 * 60 * 60 * 1000;
  for (const [k, createdIso] of Object.entries(store.state.idempotencyKeys)) {
    if (nowMs - Date.parse(createdIso) > sevenDaysMs) {
      delete store.state.idempotencyKeys[k];
      cleanedExpiredRecords += 1;
    }
  }

  const oneDayMs = 24 * 60 * 60 * 1000;
  const beforeJobs = store.state.retryJobs.length;
  store.state.retryJobs = store.state.retryJobs.filter(
    (j) => j.status === 'pending' || j.status === 'processing' || nowMs - Date.parse(j.updatedAt) <= oneDayMs
  );
  cleanedExpiredRecords += beforeJobs - store.state.retryJobs.length;

  if (cleanedExpiredRecords > 0 || retriesProcessed > 0 || pollingChecked > 0) {
    store.save();
  }

  return {
    executedAt,
    retriesProcessed,
    retriesSucceeded,
    retriesDeadLettered,
    pollingChecked,
    pollingTriggered,
    cleanedExpiredRecords,
  };
}
