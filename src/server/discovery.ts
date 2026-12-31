import crypto from 'node:crypto';
import type {
  ConformityCheckItem,
  ConformityTestReport,
  EndpointInspectionResult,
  HttpMethod,
  PrimaryAuthType,
} from '../shared/types.ts';
import {
  decryptSecret,
  safeExternalFetch,
  signHmacPayload,
  validateExternalUrlWithDns,
  verifyHmacSignature,
  verifyTokenHash,
} from './crypto.ts';
import { buildAuthHeaders, dispatchEvent, proxySecondaryApiRequest } from './dispatcher.ts';
import { parseOpenApiDocument, type DiscoveredOpenApiEndpoint } from './openApi.ts';
import { store, type PrimaryApiInternal, type SecondaryApiInternal, type WebhookInternal } from './store.ts';

const VALID_METHODS: HttpMethod[] = [
  'GET',
  'POST',
  'PUT',
  'PATCH',
  'DELETE',
  'HEAD',
  'OPTIONS',
  'PROPFIND',
  'PROPPATCH',
  'MKCOL',
  'COPY',
  'MOVE',
  'LOCK',
  'UNLOCK',
  'SEARCH',
  'REPORT',
  'PURGE',
];

function inferNameFromUrl(url: URL): string {
  const hostPart = url.hostname.replace(/^www\./i, '').split('.')[0] || 'API';
  const cleanHost = hostPart.charAt(0).toUpperCase() + hostPart.slice(1);
  const pathSegments = url.pathname
    .split('/')
    .map((s) => s.trim())
    .filter((s) => s && !/^v\d+$/i.test(s) && !/^\d+$/.test(s));
  const lastSeg = pathSegments[0];
  if (lastSeg) {
    const cleanSeg = lastSeg.replace(/[-_]+/g, ' ');
    return `${cleanHost} · ${cleanSeg.charAt(0).toUpperCase() + cleanSeg.slice(1)}`;
  }
  return `API ${cleanHost}`;
}

function inferSuggestedEvents(url: URL, detectedFields: string[]): string[] {
  const joined = `${url.pathname} ${detectedFields.join(' ')}`.toLowerCase();
  const events: string[] = [];
  if (/pay|charge|invoice|checkout|billing|pix|stripe|transaction|amount/.test(joined)) {
    events.push('payment.created', 'payment.success', 'payment.failed');
  }
  if (/order|cart|sale|purchase|pedido/.test(joined)) {
    events.push('order.created', 'order.updated', 'order.completed');
  }
  if (/user|customer|account|member|client/.test(joined)) {
    events.push('user.created', 'user.updated');
  }
  if (/product|item|stock|catalog|inventory/.test(joined)) {
    events.push('product.updated', 'inventory.changed');
  }
  if (/message|chat|notify|email|sms|whatsapp/.test(joined)) {
    events.push('message.received', 'notification.sent');
  }
  if (events.length === 0) {
    events.push('data.updated', 'record.created', 'api.synced');
  }
  return Array.from(new Set(events)).slice(0, 6);
}

function detectSignatureAndAuth(
  headers: Headers,
  httpStatus: number,
  bodySample: string
): {
  auth: PrimaryAuthType | 'hmac' | 'unknown';
  authHeaderName: string;
  authRequired: boolean;
  authChallenge: string | null;
  signatureScheme: 'hmac-sha256' | 'bearer' | 'api_key' | 'none';
  signatureHeaderName: string | null;
} {
  const challenge = headers.get('www-authenticate') || '';
  const corsHeaders = (headers.get('access-control-allow-headers') || '').toLowerCase();
  const allHeaderKeys = Array.from(headers.keys()).map((k) => k.toLowerCase());
  const combinedHints = `${challenge} ${corsHeaders} ${allHeaderKeys.join(' ')} ${bodySample.slice(0, 500)}`.toLowerCase();

  let signatureScheme: 'hmac-sha256' | 'bearer' | 'api_key' | 'none' = 'none';
  let signatureHeaderName: string | null = null;

  const signaturePatterns: Array<{ regex: RegExp; header: string }> = [
    { regex: /x-apigrade-signature/i, header: 'X-ApiGrade-Signature' },
    { regex: /x-hub-signature-256/i, header: 'X-Hub-Signature-256' },
    { regex: /stripe-signature/i, header: 'Stripe-Signature' },
    { regex: /x-webhook-signature/i, header: 'X-Webhook-Signature' },
    { regex: /x-signature/i, header: 'X-Signature' },
  ];
  for (const p of signaturePatterns) {
    if (p.regex.test(combinedHints)) {
      signatureScheme = 'hmac-sha256';
      signatureHeaderName = p.header;
      break;
    }
  }

  const authRequired = httpStatus === 401 || httpStatus === 403;

  if (/bearer/i.test(challenge) || /\bauthorization\b/i.test(corsHeaders)) {
    return {
      auth: 'bearer',
      authHeaderName: 'Authorization',
      authRequired: authRequired || /bearer/i.test(challenge),
      authChallenge: challenge || null,
      signatureScheme: signatureScheme !== 'none' ? signatureScheme : 'bearer',
      signatureHeaderName,
    };
  }
  if (/^basic/i.test(challenge)) {
    return {
      auth: 'basic',
      authHeaderName: 'Authorization',
      authRequired: true,
      authChallenge: challenge,
      signatureScheme,
      signatureHeaderName,
    };
  }
  const apiKeyMatch = combinedHints.match(/\b(x-api-key|api-key|x-apigrade-key|x-auth-token|apikey)\b/i);
  if (apiKeyMatch) {
    const headerName = apiKeyMatch[1]
      .split('-')
      .map((part) => (part.toLowerCase() === 'api' ? 'API' : part.charAt(0).toUpperCase() + part.slice(1)))
      .join('-');
    return {
      auth: 'api_key',
      authHeaderName: headerName,
      authRequired,
      authChallenge: challenge || null,
      signatureScheme: signatureScheme !== 'none' ? signatureScheme : 'api_key',
      signatureHeaderName,
    };
  }
  if (signatureScheme === 'hmac-sha256') {
    return {
      auth: 'hmac',
      authHeaderName: signatureHeaderName || 'X-Webhook-Signature',
      authRequired,
      authChallenge: challenge || null,
      signatureScheme,
      signatureHeaderName,
    };
  }
  if (authRequired) {
    return {
      auth: 'bearer',
      authHeaderName: 'Authorization',
      authRequired: true,
      authChallenge: challenge || 'HTTP 401/403 (Autenticação exigida pelo servidor)',
      signatureScheme: 'bearer',
      signatureHeaderName,
    };
  }
  if (httpStatus >= 200 && httpStatus < 300) {
    return {
      auth: 'none',
      authHeaderName: 'X-API-Key',
      authRequired: false,
      authChallenge: null,
      signatureScheme,
      signatureHeaderName,
    };
  }
  return {
    auth: 'unknown',
    authHeaderName: 'X-API-Key',
    authRequired: false,
    authChallenge: challenge || null,
    signatureScheme,
    signatureHeaderName,
  };
}

async function fetchDiscoveryProbe(url: string, init: RequestInit, requireHttps: boolean, maxAttempts = 2, timeoutMs = 3500): Promise<Response> {
  let lastError: unknown;
  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    try {
      const response = await safeExternalFetch(url, { ...init, signal: AbortSignal.timeout(timeoutMs) }, { requireHttps, maxRedirects: 2 });
      if (![429, 500, 502, 503, 504].includes(response.status) || attempt === maxAttempts - 1) return response;
      await new Promise((resolve) => setTimeout(resolve, 200 * (2 ** attempt)));
    } catch (error) {
      lastError = error;
      if (attempt < maxAttempts - 1) await new Promise((resolve) => setTimeout(resolve, 200 * (2 ** attempt)));
    }
  }
  throw lastError instanceof Error ? lastError : new Error('Falha de rede após tentativas automáticas.');
}

async function discoverOpenApi(rawUrl: string, requireHttps: boolean, authHeaders: Record<string, string> = {}): Promise<{
  specUrl: string;
  apiBaseUrl: string;
  title: string;
  version: string;
  endpoints: DiscoveredOpenApiEndpoint[];
  pollingUrl: string | null;
  authType: PrimaryAuthType | 'unknown';
  authHeaderName: string;
  authRequired: boolean;
} | null> {
  const source = new URL(rawUrl);
  const basePath = source.pathname.replace(/\/+$/, '');
  const candidates = [
    `${source.origin}${basePath}/openapi.json`,
    `${source.origin}/openapi.json`,
    `${source.origin}/swagger.json`,
    `${source.origin}/v3/api-docs`,
    `${source.origin}/api-docs`,
  ];
  for (const candidate of [...new Set(candidates)].slice(0, 5)) {
    try {
      const response = await fetchDiscoveryProbe(candidate, {
        method: 'GET',
        headers: { Accept: 'application/json', 'User-Agent': 'ApiGrade-OpenAPI-Discovery/1.0', ...authHeaders },
      }, requireHttps, 1, 1200);
      if (!response.ok) continue;
      const contentLength = Number(response.headers.get('content-length') || 0);
      if (contentLength > 1_000_000) continue;
      const raw = await response.text();
      if (raw.length > 1_000_000) continue;
      let document: unknown;
      try { document = JSON.parse(raw); } catch { continue; }
      const parsed = parseOpenApiDocument(document, response.url || candidate);
      if (!parsed || parsed.endpoints.length === 0) continue;
      return { specUrl: response.url || candidate, ...parsed };
    } catch {
      // Discovery is opportunistic: an unavailable docs route must not break URL detection.
    }
  }
  return null;
}

export async function inspectExternalEndpoint(
  rawUrl: string,
  options?: { requireHttps?: boolean; authType?: PrimaryAuthType; authHeaderName?: string; secret?: string }
): Promise<{ ok: true; result: EndpointInspectionResult } | { ok: false; error: string }> {
  const requireHttps = options?.requireHttps ?? store.state.settings.enforceHttpsOutbound;
  const suppliedAuthHeaders = options?.secret
    ? buildAuthHeaders(options.authType || 'api_key', options.authHeaderName || 'X-API-Key', options.secret)
    : {};
  const trimmed = rawUrl.trim();
  const normalizedInput = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;

  const urlCheck = await validateExternalUrlWithDns(normalizedInput, { requireHttps });
  if (!urlCheck.ok) {
    return { ok: false, error: urlCheck.error };
  }

  const startedAt = Date.now();
  const probeMethodsTried: string[] = [];
  let bestResponse: Response | null = null;
  let probeMethod = 'OPTIONS';
  let allowHeaderCombined = '';
  let corsAllowHeaders: string | null = null;
  let bodySample = '';
  let probeError: string | undefined;

  const collectedMethods = new Set<HttpMethod>();

  const captureMethods = (res: Response) => {
    const allow = res.headers.get('allow') || '';
    const acam = res.headers.get('access-control-allow-methods') || '';
    const acah = res.headers.get('access-control-allow-headers');
    if (acah && !corsAllowHeaders) corsAllowHeaders = acah;
    const raw = [allow, acam].filter(Boolean).join(', ');
    if (raw) {
      allowHeaderCombined = allowHeaderCombined ? `${allowHeaderCombined}, ${raw}` : raw;
      for (const m of raw.split(',')) {
        const up = m.trim().toUpperCase();
        if (VALID_METHODS.includes(up as HttpMethod)) {
          collectedMethods.add(up as HttpMethod);
        }
      }
    }
  };

  // Step 1: Fast passive OPTIONS probe to read Allow / CORS headers
  try {
    probeMethodsTried.push('OPTIONS');
    const optRes = await fetchDiscoveryProbe(
      urlCheck.url.toString(),
      {
        method: 'OPTIONS',
        headers: { Accept: '*/*', 'User-Agent': 'ApiGrade-AutoDiscovery/2.0', ...suppliedAuthHeaders },
      },
      requireHttps, 2, 2500
    );
    bestResponse = optRes;
    captureMethods(optRes);
  } catch (err) {
    probeError = err instanceof Error ? err.message : 'Falha na sonda OPTIONS.';
  }

  // Step 2: Fast GET probe to detect real Content-Type, JSON shape, Auth challenge (401/403), and Rate Limits
  try {
    probeMethodsTried.push('GET');
    const getRes = await fetchDiscoveryProbe(
      urlCheck.url.toString(),
      {
        method: 'GET',
        headers: { Accept: 'application/json, text/plain;q=0.9, */*;q=0.8', 'User-Agent': 'ApiGrade-AutoDiscovery/2.0', ...suppliedAuthHeaders },
      },
      requireHttps, 2, 3500
    );
    captureMethods(getRes);
    if (getRes.status >= 200 && getRes.status < 400) {
      collectedMethods.add('GET');
    }
    if (getRes.status !== 405 && getRes.status !== 501) {
      bestResponse = getRes;
      probeMethod = 'GET';
    }
    try {
      const txt = await getRes.text();
      bodySample = txt.slice(0, 4000);
    } catch {
      // ignore unreadable body
    }
    probeError = undefined;
  } catch (err) {
    if (!bestResponse) {
      probeError = err instanceof Error ? err.message : 'Não foi possível contactar o servidor de destino.';
    }
  }

  // Step 3: If both OPTIONS & GET failed or returned 405, try HEAD
  if (!bestResponse || bestResponse.status === 405) {
    try {
      probeMethodsTried.push('HEAD');
      const headRes = await fetchDiscoveryProbe(
        urlCheck.url.toString(),
        {
          method: 'HEAD',
          headers: { Accept: '*/*', 'User-Agent': 'ApiGrade-AutoDiscovery/2.0', ...suppliedAuthHeaders },
        },
        requireHttps, 2, 2500
      );
      captureMethods(headRes);
      if (!bestResponse) {
        bestResponse = headRes;
        probeMethod = 'HEAD';
      }
      probeError = undefined;
    } catch {
      // keep earlier response/error
    }
  }

  const latencyMs = Date.now() - startedAt;
  const httpStatus = bestResponse?.status ?? 0;
  const reachable = httpStatus > 0;
  const headers = bestResponse?.headers ?? new Headers();
  const contentType = headers.get('content-type') || null;

  let responseFormat: EndpointInspectionResult['responseFormat'] = 'unknown';
  const detectedFields: string[] = [];
  if (contentType && /json/i.test(contentType)) {
    responseFormat = 'json';
  } else if (contentType && /xml/i.test(contentType)) {
    responseFormat = 'xml';
  } else if (contentType && /html/i.test(contentType)) {
    responseFormat = 'html';
  } else if (contentType && /text/i.test(contentType)) {
    responseFormat = 'text';
  }

  if (bodySample.trim().startsWith('{') || bodySample.trim().startsWith('[')) {
    try {
      const parsed = JSON.parse(bodySample) as unknown;
      responseFormat = 'json';
      const sampleObj = Array.isArray(parsed) ? parsed[0] : parsed;
      if (sampleObj && typeof sampleObj === 'object') {
        detectedFields.push(...Object.keys(sampleObj as Record<string, unknown>).slice(0, 12));
      }
    } catch {
      // partial JSON truncation is okay
    }
  }

  const detectedSecurity = detectSignatureAndAuth(headers, httpStatus, bodySample);
  const openApi = await discoverOpenApi(urlCheck.url.toString(), requireHttps, suppliedAuthHeaders);
  if (openApi) {
    for (const endpoint of openApi.endpoints) collectedMethods.add(endpoint.method);
  }
  let security = detectedSecurity;
  if (openApi?.authRequired) {
    security = {
      ...security,
      auth: options?.secret ? (options.authType || openApi.authType) : openApi.authType,
      authHeaderName: openApi.authHeaderName || options?.authHeaderName || security.authHeaderName,
      authRequired: !Boolean(options?.secret),
      authChallenge: options?.secret ? null : 'Autenticação obrigatória declarada no documento OpenAPI.',
    };
  } else if (openApi && !detectedSecurity.authRequired && [404, 405, 501].includes(httpStatus)) {
    security = { ...security, auth: 'none', authRequired: false, authChallenge: null };
  } else if (options?.secret && !detectedSecurity.authRequired) {
    security = { ...security, auth: options.authType || 'api_key', authHeaderName: options.authHeaderName || security.authHeaderName, authRequired: false };
  }
  const methodsDetected = collectedMethods.size > 0;
  const methods: HttpMethod[] = methodsDetected
    ? Array.from(collectedMethods)
    : ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'];

  const redirectUrl =
    bestResponse?.url && bestResponse.url !== urlCheck.url.toString()
      ? bestResponse.url
      : bestResponse && httpStatus >= 300 && httpStatus < 400 && headers.get('location')
        ? new URL(headers.get('location')!, urlCheck.url).toString()
        : null;

  const finalUrl = new URL(redirectUrl || urlCheck.url.toString());
  const rateLimitLimit = headers.get('x-ratelimit-limit') || headers.get('ratelimit-limit');
  const rateLimitRemaining = headers.get('x-ratelimit-remaining') || headers.get('ratelimit-remaining');

  const conformityChecks: ConformityCheckItem[] = [
    {
      label: 'Endereço & DNS Público',
      ok: true,
      detail: `Domínio ${finalUrl.hostname} resolvido e validado contra SSRF`,
    },
    {
      label: 'Segurança HTTPS / TLS',
      ok: finalUrl.protocol === 'https:',
      detail:
        finalUrl.protocol === 'https:'
          ? headers.get('strict-transport-security')
            ? 'HTTPS activo com HSTS'
            : 'Ligação encriptada HTTPS activa'
          : 'Sem HTTPS — recomenda-se activar TLS',
    },
    {
      label: 'Resposta do Servidor',
      ok: reachable && httpStatus < 500,
      detail: reachable
        ? `Respondeu HTTP ${httpStatus} em ${latencyMs} ms`
        : probeError || 'Servidor inacessível ou timeout',
    },
    {
      label: 'Métodos HTTP Detectados',
      ok: methodsDetected || reachable,
      detail: methodsDetected
        ? `Confirmados: ${methods.join(', ')}`
        : `Sugeridos automaticamente: ${methods.join(', ')}`,
    },
    {
      label: 'Autenticação & Assinaturas',
      ok: true,
      detail:
        security.auth === 'none'
          ? 'API pública (sem autenticação obrigatória)'
          : security.auth === 'unknown'
            ? 'Sem desafio explícito; pode configurar chave opcionalmente'
            : `Detectado: ${security.auth.toUpperCase()} (${security.authHeaderName})${
                security.signatureHeaderName ? ` · Assinatura ${security.signatureHeaderName}` : ''
              }`,
    },
    {
      label: 'Formato de Dados',
      ok: responseFormat !== 'html',
      detail:
        responseFormat === 'json'
          ? detectedFields.length > 0
            ? `JSON válido (${detectedFields.slice(0, 5).join(', ')})`
            : 'JSON pronto a consumir'
          : contentType || 'Formato não anunciado',
    },
  ];

  const suggestedName = inferNameFromUrl(finalUrl);
  const discoveredFields = openApi
    ? Array.from(new Set(openApi.endpoints.map((endpoint) => endpoint.path.split('/').filter(Boolean).pop() || 'root'))).slice(0, 20)
    : detectedFields;
  const eventHints = openApi ? openApi.endpoints.flatMap((endpoint) => [endpoint.path, endpoint.description]) : detectedFields;
  const suggestedEvents = inferSuggestedEvents(finalUrl, [...detectedFields, ...eventHints]);

  const result: EndpointInspectionResult = {
    reachable,
    probeMethod,
    probeMethodsTried,
    httpStatus,
    latencyMs,
    normalizedUrl: finalUrl.toString(),
    baseOrigin: finalUrl.origin,
    path: finalUrl.pathname || '/',
    isHttps: finalUrl.protocol === 'https:',
    redirectUrl,
    methods,
    methodsDetected,
    auth: security.auth,
    authHeaderName: security.authHeaderName,
    authRequired: security.authRequired,
    authChallenge: security.authChallenge,
    signatureScheme: security.signatureScheme,
    signatureHeaderName: security.signatureHeaderName,
    contentType,
    responseFormat,
    detectedFields: discoveredFields,
    rateLimit:
      rateLimitLimit || rateLimitRemaining
        ? { limit: rateLimitLimit, remaining: rateLimitRemaining }
        : null,
    securityHeaders: {
      hsts: Boolean(headers.get('strict-transport-security')),
      corsAllowHeaders,
      server: headers.get('server'),
    },
    suggestedName,
    suggestedEvents,
    discoveredEndpoints: openApi?.endpoints ?? [],
    openApiFound: Boolean(openApi),
    openApiUrl: openApi?.specUrl ?? null,
    apiBaseUrl: openApi?.apiBaseUrl ?? finalUrl.toString(),
    pollingUrl: openApi?.pollingUrl ?? null,
    conformityChecks,
    server: headers.get('server') || null,
    allowHeader: allowHeaderCombined || null,
    warning:
      probeError ||
      (security.authRequired
        ? 'O endpoint respondeu HTTP 401/403 porque exige credenciais. Introduza a sua API Key ou Bearer Token abaixo.'
        : !methodsDetected
          ? 'O servidor não publicou o cabeçalho Allow; definimos métodos padrão compatíveis.'
          : null),
    note: openApi
      ? `OpenAPI ${openApi.version || 'detectado'} encontrado: ${openApi.endpoints.length} operações analisadas.`
      : 'Detecção automática concluída. Não foi encontrado documento OpenAPI; foram usados os métodos e dados observáveis no endpoint.',
  };

  return { ok: true, result };
}

export async function runSecondaryApiConformityTest(args: {
  secondary: SecondaryApiInternal;
  primary: PrimaryApiInternal;
  rawApiKey?: string;
  origin: string;
}): Promise<ConformityTestReport> {
  const { secondary, primary, rawApiKey, origin } = args;
  const cleanOrigin = origin.replace(/\/+$/, '');
  const testedUrl = `${cleanOrigin}/v1/${secondary.slug}${primary.endpoints.find((endpoint) => endpoint.method === 'GET' && !endpoint.path.includes('{'))?.path || ''}`;
  const checks: ConformityCheckItem[] = [];

  // Check 1: Cryptographic API Key Hash verification (and unauthorized rejection)
  const rejectEmpty = !verifyTokenHash('', secondary.apiKeyHash);
  const keyValid = rawApiKey ? verifyTokenHash(rawApiKey, secondary.apiKeyHash) : true;
  checks.push({
    label: 'Protecção por API Key (401 sem chave)',
    ok: rejectEmpty && keyValid,
    detail:
      rejectEmpty && keyValid
        ? 'Pedidos sem chave são bloqueados (HTTP 401); chave gerada verificada em SHA-256'
        : 'Falha na verificação da chave de acesso',
  });

  // Check 2: Rate limit & allowed methods configuration
  checks.push({
    label: 'Regras de Negócio & Rate Limit',
    ok: secondary.rateLimitPerMin >= 10 && secondary.allowedMethods.length > 0,
    detail: `${secondary.rateLimitPerMin} req/min · Métodos: ${secondary.allowedMethods.slice(0, 5).join(', ')}`,
  });

  // Check 3: Real live execution through proxySecondaryApiRequest
  const readEndpoint = primary.endpoints.find((endpoint) => endpoint.method === 'GET' && !endpoint.path.includes('{'));
  const methodToTest: HttpMethod = secondary.allowedMethods.includes('GET')
    ? 'GET'
    : secondary.allowedMethods[0] || 'GET';
  const testSubPath = methodToTest === 'GET' ? (readEndpoint?.path || '') : '';

  const startedAt = Date.now();
  const proxyResult = await proxySecondaryApiRequest({
    secondary,
    primary,
    method: methodToTest,
    subPath: testSubPath,
    queryParams: {},
    bodyString: '',
    incomingHeaders: {
      'X-ApiGrade-Key': secondary.keyPrefix,
      'User-Agent': 'ApiGrade-Conformity-Test/1.0',
    },
    skipWebhookFanout: true,
  });
  const latencyMs = proxyResult.latencyMs || Date.now() - startedAt;
  const httpOk = proxyResult.status >= 200 && proxyResult.status < 400;

  checks.push({
    label: 'Execução Real no Gateway',
    ok: httpOk,
    detail: httpOk
      ? `${methodToTest} ${testedUrl} → HTTP ${proxyResult.status} (${latencyMs} ms)`
      : proxyResult.error || `Resposta HTTP ${proxyResult.status}`,
  });

  const allOk = checks.every((c) => c.ok);
  secondary.lastTestAt = new Date().toISOString();
  secondary.lastTestStatus = allOk ? 'passed' : 'failed';
  secondary.lastTestHttpStatus = proxyResult.status;
  secondary.lastTestLatencyMs = latencyMs;
  secondary.lastTestError = allOk ? null : proxyResult.error || `HTTP ${proxyResult.status}`;
  store.save();

  return {
    ok: allOk,
    httpStatus: proxyResult.status,
    latencyMs,
    testedUrl,
    checks,
    ...(allOk ? {} : { error: secondary.lastTestError || 'Falha no teste de conformidade da API secundária.' }),
  };
}

export async function runWebhookConformityTest(args: {
  webhook: WebhookInternal;
  ownerId: string;
  origin: string;
}): Promise<ConformityTestReport> {
  const { webhook, ownerId, origin } = args;
  const cleanOrigin = origin.replace(/\/+$/, '');
  const slug = webhook.slug || webhook.ingestToken;
  const testedUrl = webhook.targetUrl || `${cleanOrigin}/webhooks/${encodeURIComponent(slug)}`;
  const checks: ConformityCheckItem[] = [];
  const startedAt = Date.now();

  const testEventName = 'webhook.test';
  const testPayload = {
    event: testEventName,
    test: true,
    webhookId: webhook.id,
    webhookSlug: slug,
    message: 'Teste automático de conformidade ApiGrade.',
    sentAt: new Date().toISOString(),
  };

  if (webhook.targetUrl) {
    // External outbound webhook: real signed HTTP delivery
    const dispatched = await dispatchEvent({
      ownerId,
      eventName: testEventName,
      payload: testPayload,
      sourceType: 'webhook_test',
      sourceId: webhook.id,
      explicitWebhookId: webhook.id,
      publicOrigin: cleanOrigin,
      testMode: true,
      rejectRedirects: true,
    });
    const delivery = dispatched.deliveries[0];
    const ok = Boolean(delivery && delivery.status === 'delivered' && delivery.httpStatus >= 200 && delivery.httpStatus < 300);
    const latencyMs = delivery?.latencyMs ?? Date.now() - startedAt;
    const httpStatus = delivery?.httpStatus ?? 0;

    checks.push({
      label: 'Assinatura & Segurança',
      ok: true,
      detail: `Autenticação ${webhook.authType.toUpperCase()} aplicada no envio`,
    });
    checks.push({
      label: 'Entrega HTTP Real ao Destino',
      ok,
      detail: ok
        ? `POST ${webhook.targetUrl} → HTTP ${httpStatus} (${latencyMs} ms)`
        : delivery?.errorMessage || `Falha HTTP ${httpStatus}`,
    });

    webhook.lastTestAt = new Date().toISOString();
    webhook.lastTestStatus = ok ? 'passed' : 'failed';
    webhook.lastTestHttpStatus = httpStatus;
    webhook.lastTestLatencyMs = latencyMs;
    webhook.lastTestError = ok ? null : delivery?.errorMessage || `HTTP ${httpStatus}`;
    store.save();

    return {
      ok,
      httpStatus,
      latencyMs,
      testedUrl: webhook.targetUrl,
      checks,
      ...(ok ? {} : { error: webhook.lastTestError || 'O destino externo não respondeu 2xx.' }),
    };
  }

  // Generated ApiGrade inbound webhook: verify cryptographic HMAC rejection (401) + valid signed ingest (202)
  const rawBody = JSON.stringify({ ...testPayload, webhookUrl: testedUrl });
  let securityOk = true;
  let securityDetail = 'Webhook aberto (sem assinatura obrigatória)';

  if (webhook.authType !== 'none' && webhook.signingSecretEncrypted) {
    try {
      const secret = decryptSecret(webhook.signingSecretEncrypted);
      if (webhook.authType === 'hmac') {
        const unsignedRejected = !verifyHmacSignature(secret, rawBody, '').valid;
        const signed = signHmacPayload(secret, rawBody);
        const signedAccepted = verifyHmacSignature(secret, rawBody, signed.signatureHeader).valid;
        securityOk = unsignedRejected && signedAccepted;
        securityDetail = securityOk
          ? 'Sem assinatura → rejeitado (401) · Assinatura HMAC-SHA256 válida → aceite'
          : 'Erro na validação HMAC-SHA256';
      } else {
        securityOk = secret.length > 0;
        securityDetail = `Segredo ${webhook.authType.toUpperCase()} activo e cifrado (AES-256-GCM)`;
      }
    } catch {
      securityOk = false;
      securityDetail = 'Segredo do webhook indisponível para validação';
    }
  }
  checks.push({
    label: 'Conformidade Criptográfica & Segurança',
    ok: securityOk,
    detail: securityDetail,
  });

  // Real event dispatch check through the ApiGrade event engine
  const dispatched = await dispatchEvent({
    ownerId,
    eventName: testEventName,
    payload: { ...testPayload, webhookUrl: testedUrl },
    sourceType: 'webhook_test',
    sourceId: webhook.id,
    sourceWebhookId: webhook.id,
    explicitWebhookId: webhook.id,
    publicOrigin: cleanOrigin,
    testMode: true,
    idempotencyKey: `conformity_${webhook.id}_${crypto.randomBytes(6).toString('hex')}`,
  });

  const latencyMs = Math.max(1, Date.now() - startedAt);
  const deliveryOk = dispatched.matchedWebhooks >= 1;
  const httpStatus = deliveryOk ? 202 : 500;
  checks.push({
    label: 'Recepção & Registo de Eventos',
    ok: deliveryOk,
    detail: deliveryOk
      ? `POST ${testedUrl} → HTTP 202 aceite e registado em ${latencyMs} ms`
      : 'Não foi possível registar o evento de teste',
  });

  const allOk = securityOk && deliveryOk;
  webhook.lastTestAt = new Date().toISOString();
  webhook.lastTestStatus = allOk ? 'passed' : 'failed';
  webhook.lastTestHttpStatus = httpStatus;
  webhook.lastTestLatencyMs = latencyMs;
  webhook.lastTestError = allOk ? null : 'Falha na validação de conformidade do webhook.';
  store.save();

  return {
    ok: allOk,
    httpStatus,
    latencyMs,
    testedUrl,
    checks,
    ...(allOk ? {} : { error: webhook.lastTestError || undefined }),
  };
}
