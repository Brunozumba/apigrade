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
import { store, type PrimaryApiInternal, type SecondaryApiInternal, type WebhookInternal } from './store.ts';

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
}

function buildAuthHeaders(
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

  if (params.method !== 'GET' && params.payload && params.payload.trim().length > 0) {
    if (!Object.keys(headers).some((k) => k.toLowerCase() === 'content-type')) {
      headers['Content-Type'] = 'application/json';
    }
    init.body = params.payload;
  }

  const startedAt = Date.now();
  try {
    const response = await safeExternalFetch(targetUrl.toString(), init, {
      requireHttps: params.requireHttps ?? store.state.settings.enforceHttpsOutbound,
    });
    const latencyMs = Date.now() - startedAt;
    const text = await response.text();
    const responseHeaders: Record<string, string> = {};
    response.headers.forEach((value, key) => {
      responseHeaders[key] = value;
    });
    const redactedText = String(redactSensitiveData(text)).slice(0, 2000);
    return {
      ok: response.ok,
      httpStatus: response.status,
      latencyMs,
      headers: redactHeaders(responseHeaders),
      bodyPreview: redactedText,
    };
  } catch (err) {
    const latencyMs = Date.now() - startedAt;
    return {
      ok: false,
      httpStatus: 0,
      latencyMs,
      headers: {},
      bodyPreview: '',
      error: err instanceof Error ? err.message : 'Falha de ligação ao servidor de destino.',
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
}): Promise<{
  status: number;
  latencyMs: number;
  headers: Record<string, string>;
  body: string;
  error?: string;
}> {
  const { secondary, primary, method, subPath, queryParams, bodyString } = args;

  let targetBase = primary.baseUrl.replace(/\/+$/, '');
  const cleanSub = subPath ? `/${subPath.replace(/^\/+/, '')}` : '';
  const fullTargetUrl = `${targetBase}${cleanSub}`;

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

  const mergedParams = { ...primary.defaultParams, ...queryParams };
  const probe = await executeHttpProbe({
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
  if (probe.ok) {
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
  delivery: DeliveryLogPublic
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
  } else if (webhook.authType === 'bearer' && webhook.signingSecretEncrypted) {
    try {
      const token = decryptSecret(webhook.signingSecretEncrypted);
      headers['Authorization'] = `Bearer ${token}`;
    } catch {
      return {
        ok: false,
        httpStatus: 0,
        latencyMs: 0,
        responseBody: '',
        error: 'O token Bearer deste webhook precisa de ser reintroduzido antes de enviar entregas.',
      };
    }
  }

  const startedAt = Date.now();
  try {
    const res = await safeExternalFetch(
      check.url.toString(),
      {
        method: 'POST',
        headers,
        body: bodyStr,
        signal: AbortSignal.timeout(store.state.settings.webhookTimeoutMs || 8000),
      },
      { requireHttps: store.state.settings.enforceHttpsOutbound }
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

function scheduleRetry(deliveryId: string, webhookId: string, delayMs: number): void {
  const boundedDelay = Math.min(delayMs, 30_000);
  setTimeout(async () => {
    const delivery = store.state.deliveryLogs.find((d) => d.id === deliveryId);
    const webhook = store.state.webhooks.find((w) => w.id === webhookId);
    if (!delivery || !webhook || delivery.status !== 'retrying') return;
    await executeDeliveryAttempt(delivery, webhook, true);
  }, boundedDelay);
}

async function executeDeliveryAttempt(
  delivery: DeliveryLogPublic,
  webhook: WebhookInternal,
  scheduleNextIfFailed: boolean
): Promise<DeliveryLogPublic> {
  const result = await deliverToWebhookOnce(webhook, delivery);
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
  } else if (delivery.attempts < delivery.maxAttempts) {
    const backoff = calculateBackoffMs(delivery.attempts, webhook.retryBackoffMs || 1500, 30_000);
    delivery.status = 'retrying';
    delivery.attempts += 1;
    delivery.nextRetryAt = new Date(Date.now() + backoff).toISOString();
    webhook.failedCount += 1;
    if (scheduleNextIfFailed) {
      scheduleRetry(delivery.id, webhook.id, backoff);
    }
  } else {
    delivery.status = 'dead_letter';
    delivery.nextRetryAt = null;
    webhook.failedCount += 1;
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
    const brandedUrl = `https://api.apigrade.com/webhooks/${webhook.slug || webhook.ingestToken}`;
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
      targetUrl: hasExternalTarget ? webhook.targetUrl : brandedUrl,
      status: hasExternalTarget ? 'retrying' : 'delivered',
      httpStatus: hasExternalTarget ? 0 : 200,
      latencyMs: hasExternalTarget ? 0 : 1,
      attempts: 1,
      maxAttempts: hasExternalTarget
        ? Math.max(1, webhook.maxRetries || store.state.settings.defaultWebhookRetries || 3)
        : 1,
      nextRetryAt: null,
      requestPayload: redactedPayload,
      responseBody: hasExternalTarget
        ? ''
        : JSON.stringify({
            received_by: webhook.name,
            apigrade_webhook_url: brandedUrl,
            variant_index: webhook.variantIndex ?? null,
            parent_webhook_id: webhook.parentWebhookId ?? null,
            mode: 'apigrade_webhook_endpoint',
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
      await executeDeliveryAttempt(delivery, webhook, true);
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

export async function runPollingForPrimaryApi(primary: PrimaryApiInternal): Promise<{
  ok: boolean;
  changed: boolean;
  httpStatus: number;
  latencyMs: number;
  dispatchedCount: number;
  error?: string;
}> {
  let rawSecret = '';
  if (primary.secretEncrypted) {
    try {
      rawSecret = decryptSecret(primary.secretEncrypted);
    } catch {
      return {
        ok: false,
        changed: false,
        httpStatus: 0,
        latencyMs: 0,
        dispatchedCount: 0,
        error: 'Erro ao desencriptar credenciais da API principal.',
      };
    }
  }

  const probe = await executeHttpProbe({
    url: primary.baseUrl,
    method: 'GET',
    authType: primary.authType,
    authHeaderName: primary.authHeaderName,
    rawSecret,
    customHeaders: primary.customHeaders,
    queryParams: primary.defaultParams,
    requireHttps: store.state.settings.enforceHttpsOutbound,
  });

  const now = new Date().toISOString();
  primary.lastPolledAt = now;

  if (!probe.ok) {
    store.save();
    return {
      ok: false,
      changed: false,
      httpStatus: probe.httpStatus,
      latencyMs: probe.latencyMs,
      dispatchedCount: 0,
      error: probe.error ?? `HTTP ${probe.httpStatus}`,
    };
  }

  const contentHash = crypto.createHash('sha256').update(probe.bodyPreview).digest('hex');
  const changed = primary.lastPollHash !== contentHash;
  primary.lastPollHash = contentHash;
  store.save();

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

  return {
    ok: true,
    changed,
    httpStatus: probe.httpStatus,
    latencyMs: probe.latencyMs,
    dispatchedCount,
  };
}
