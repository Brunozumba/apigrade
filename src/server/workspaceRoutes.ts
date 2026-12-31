import crypto from 'node:crypto';
import type { Express } from 'express';
import type {
  ConformityTestReport,
  DashboardMetrics,
  EventDefinitionPublic,
  HttpMethod,
  PrimaryAuthType,
  RequestLogPublic,
  SupportTicketPublic,
} from '../shared/types.ts';
import { getBaseOrigin, getClientIp, requireUserAuth, verifyCsrf, type AuthedRequest } from './authRoutes.ts';
import {
  decryptSecret,
  encryptSecret,
  generateOpaqueToken,
  generatePrefixedKey,
  maskSecretHint,
  signHmacPayload,
  validateExternalUrl,
  validateExternalUrlWithDns,
} from './crypto.ts';
import {
  inspectExternalEndpoint,
  runSecondaryApiConformityTest,
  runWebhookConformityTest,
} from './discovery.ts';
import {
  dispatchEvent,
  executeHttpProbe,
  proxySecondaryApiRequest,
  retryDeliveryManually,
  runPollingForPrimaryApi,
} from './dispatcher.ts';
import {
  buildUniqueWebhookSlug,
  buildWorkspaceBaseUrls,
  hasPermission,
  normalizePrimaryAuthConfig,
  slugifyEndpointName,
  slugifyWebhookSlug,
} from './engine.ts';
import {
  createManagedPrimaryApi,
  executeManagedPrimaryApiRequest,
  findManagedPrimaryApi,
} from './managedRuntime.ts';
import { store, type PrimaryApiInternal, type SecondaryApiInternal, type WebhookInternal } from './store.ts';
import { buildUrlDerivedIdentifier } from './urlIdentity.ts';

const VALID_METHODS: HttpMethod[] = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS', 'PROPFIND', 'PROPPATCH', 'MKCOL', 'COPY', 'MOVE', 'LOCK', 'UNLOCK', 'SEARCH', 'REPORT', 'PURGE'];
const VALID_AUTH_TYPES: PrimaryAuthType[] = ['none', 'api_key', 'bearer', 'basic', 'custom_header'];
const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;

function normalizeAccentColor(input: unknown): string | null | undefined | 'invalid' {
  if (input === undefined) return undefined;
  if (input === null || input === '') return null;
  if (typeof input !== 'string') return 'invalid';
  const trimmed = input.trim();
  if (!trimmed) return null;
  if (!HEX_COLOR_RE.test(trimmed)) return 'invalid';
  return trimmed.toLowerCase();
}

function parseStringRecord(input: unknown): Record<string, string> {
  if (!input || typeof input !== 'object') return {};
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(input as Record<string, unknown>)) {
    const key = k.trim();
    if (key && typeof v === 'string') {
      out[key] = v.trim();
    }
  }
  return out;
}

function hasUnsafeOrSecretHeaders(headers: Record<string, string>): boolean {
  return Object.entries(headers).some(([name, value]) =>
    !/^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/.test(name) ||
    /^(authorization|proxy-authorization|cookie|set-cookie|x-api-key|api-key|x-auth-token|x-webhook-signature|x-apigrade-signature)$/i.test(name) ||
    /[\r\n]/.test(value) ||
    value.length > 4096
  );
}

export function registerWorkspaceRoutes(app: Express): void {
  app.get('/api/notifications', requireUserAuth, (req: AuthedRequest, res) => {
    const now = Date.now();
    const audience = req.currentUser?.isStaff ? ['all','staff'] : ['all','users'];
    const notifications = store.state.notifications.filter(n => n.active && audience.includes(n.audience) && (!n.startsAt || Date.parse(n.startsAt) <= now) && (!n.endsAt || Date.parse(n.endsAt) >= now));
    res.json({ notifications });
  });

  // Workspace Base URLs (API Base URL + Webhook Ingest Base URL)
  app.get('/api/workspace/base-urls', requireUserAuth, (req: AuthedRequest, res) => {
    const liveOrigin = getBaseOrigin(req).replace(/\/+$/, '');
    const customOrigin = (process.env['PUBLIC_WEBHOOK_ORIGIN'] ?? '').trim().replace(/\/+$/, '');
    const effectiveOrigin = customOrigin && /^https?:\/\//i.test(customOrigin) ? customOrigin : liveOrigin;
    res.json({
      origin: effectiveOrigin,
      ...buildWorkspaceBaseUrls(effectiveOrigin),
    });
  });

  // Auto-discover methods, auth schemes, signatures, headers, JSON fields, and conformity checks
  const handleInspectEndpoint = async (req: AuthedRequest, res: import('express').Response) => {
    const rawUrl = String(req.body?.url ?? '').trim();
    if (!rawUrl) {
      res.status(400).json({ error: 'Introduza um URL para detectar métodos, segurança e assinaturas.' });
      return;
    }
    const inspected = await inspectExternalEndpoint(rawUrl, {
      requireHttps: store.state.settings.enforceHttpsOutbound,
      authType: VALID_AUTH_TYPES.includes(req.body?.authType) ? req.body.authType as PrimaryAuthType : undefined,
      authHeaderName: typeof req.body?.authHeaderName === 'string' ? req.body.authHeaderName.slice(0, 64) : undefined,
      secret: typeof req.body?.secret === 'string' ? req.body.secret.slice(0, 2000) : undefined,
    });
    if (!inspected.ok) {
      res.status(400).json({ error: inspected.error });
      return;
    }
    res.json(inspected.result);
  };

  app.post('/api/webhooks/discover', verifyCsrf, requireUserAuth, handleInspectEndpoint);
  app.post('/api/discover/inspect', verifyCsrf, requireUserAuth, handleInspectEndpoint);

  // Fast 1-click end-to-end conformity check for the user's workspace (Primary API + Secondary API + Webhook)
  app.post('/api/workspace/quick-test', verifyCsrf, requireUserAuth, async (req: AuthedRequest, res) => {
    const user = req.currentUser!;
    const origin = getBaseOrigin(req);

    const primary = store.state.primaryApis.find((p) => p.ownerId === user.id && p.status === 'active');
    const secondary = store.state.secondaryApis.find((s) => s.ownerId === user.id && s.status === 'active');
    const webhook = store.state.webhooks.find((w) => w.ownerId === user.id && w.status === 'active');

    let primaryReport: ConformityTestReport | null = null;
    if (primary) {
      const startedAt = Date.now();
      if (primary.isManaged) {
        const managedRes = executeManagedPrimaryApiRequest({
          primary,
          method: 'GET',
          subPath: '',
          queryParams: {},
          bodyString: '',
          emitEvents: false,
        });
        const ok = managedRes.status >= 200 && managedRes.status < 400;
        primary.lastTestAt = new Date().toISOString();
        primary.lastTestStatus = ok ? 'passed' : 'failed';
        primary.lastTestHttpStatus = managedRes.status;
        primary.lastTestLatencyMs = managedRes.latencyMs;
        primary.lastTestError = ok ? null : `HTTP ${managedRes.status}`;
        primaryReport = {
          ok,
          httpStatus: managedRes.status,
          latencyMs: managedRes.latencyMs,
          testedUrl: primary.baseUrl,
          checks: [
            {
              label: 'API Principal Activa',
              ok,
              detail: `GET ${primary.baseUrl} → HTTP ${managedRes.status} (${managedRes.latencyMs} ms)`,
            },
          ],
        };
      } else {
        let rawSecret = '';
        if (primary.secretEncrypted) {
          try {
            rawSecret = decryptSecret(primary.secretEncrypted);
          } catch {
            rawSecret = '';
          }
        }
        const probe = await executeHttpProbe({
          url: primary.baseUrl,
          method: primary.allowedMethods.includes('GET') ? 'GET' : primary.allowedMethods[0] || 'GET',
          authType: primary.authType,
          authHeaderName: primary.authHeaderName,
          rawSecret,
          customHeaders: primary.customHeaders,
          queryParams: primary.defaultParams,
          requireHttps: store.state.settings.enforceHttpsOutbound,
        });
        const latencyMs = probe.latencyMs || Date.now() - startedAt;
        const ok = probe.ok || (probe.httpStatus >= 200 && probe.httpStatus < 400);
        primary.lastTestAt = new Date().toISOString();
        primary.lastTestStatus = ok ? 'passed' : probe.httpStatus > 0 ? 'warning' : 'failed';
        primary.lastTestHttpStatus = probe.httpStatus;
        primary.lastTestLatencyMs = latencyMs;
        primary.lastTestError = ok ? null : probe.error || `HTTP ${probe.httpStatus}`;
        primaryReport = {
          ok,
          httpStatus: probe.httpStatus,
          latencyMs,
          testedUrl: primary.baseUrl,
          checks: [
            {
              label: 'Ligação à API Principal',
              ok,
              detail: probe.httpStatus > 0
                ? `HTTP ${probe.httpStatus} em ${latencyMs} ms`
                : probe.error || 'Sem resposta do servidor remoto',
            },
          ],
          ...(ok ? {} : { error: primary.lastTestError || undefined }),
        };
      }
      store.save();
    }

    let secondaryReport: ConformityTestReport | null = null;
    if (secondary) {
      const parentPrimary = store.state.primaryApis.find(
        (p) => p.id === secondary.primaryApiId && p.ownerId === user.id
      );
      if (parentPrimary) {
        secondaryReport = await runSecondaryApiConformityTest({
          secondary,
          primary: parentPrimary,
          origin,
        });
      }
    }

    let webhookReport: ConformityTestReport | null = null;
    if (webhook) {
      webhookReport = await runWebhookConformityTest({
        webhook,
        ownerId: user.id,
        origin,
      });
    }

    const reports = [primaryReport, secondaryReport, webhookReport].filter(
      (r): r is ConformityTestReport => Boolean(r)
    );
    const allOk = reports.length > 0 && reports.every((r) => r.ok);

    res.json({
      ok: allOk,
      testedAt: new Date().toISOString(),
      primary: primary && primaryReport ? { id: primary.id, name: primary.name, report: primaryReport } : null,
      secondary: secondary && secondaryReport ? { id: secondary.id, name: secondary.name, report: secondaryReport } : null,
      webhook: webhook && webhookReport ? { id: webhook.id, name: webhook.name, report: webhookReport } : null,
    });
  });

  // Dashboard KPIs & Real Charts
  app.get('/api/dashboard', requireUserAuth, (req: AuthedRequest, res) => {
    const uid = req.currentUser!.id;
    const primaries = store.state.primaryApis.filter((p) => p.ownerId === uid);
    const secondaries = store.state.secondaryApis.filter((s) => s.ownerId === uid);
    const webhooks = store.state.webhooks.filter((w) => w.ownerId === uid);
    const deliveries = store.state.deliveryLogs.filter((d) => d.ownerId === uid);
    const requests = store.state.requestLogs.filter((r) => r.ownerId === uid);

    const successfulDeliveries = deliveries.filter((d) => d.status === 'delivered').length;
    const failedDeliveries = deliveries.filter((d) => d.status !== 'delivered').length;
    const deadLetterCount = deliveries.filter((d) => d.status === 'dead_letter').length;
    const totalDeliveries = deliveries.length;
    const successRate =
      totalDeliveries > 0 ? Math.round((successfulDeliveries / totalDeliveries) * 1000) / 10 : 100;

    const allLatencies = [
      ...requests.map((r) => r.latencyMs),
      ...deliveries.filter((d) => d.latencyMs > 0).map((d) => d.latencyMs),
    ];
    const avgLatencyMs =
      allLatencies.length > 0
        ? Math.round(allLatencies.reduce((acc, v) => acc + v, 0) / allLatencies.length)
        : 0;

    // 7-hour real activity series bucketed from actual logs
    const now = Date.now();
    const activitySeries = Array.from({ length: 7 }, (_, i) => {
      const slotEnd = now - (6 - i) * 3_600_000;
      const slotStart = slotEnd - 3_600_000;
      const d = new Date(slotEnd);
      const label = `${String(d.getHours()).padStart(2, '0')}h`;
      const slotRequests = requests.filter((r) => {
        const ts = Date.parse(r.createdAt);
        return ts > slotStart && ts <= slotEnd;
      }).length;
      const slotDelivered = deliveries.filter((x) => {
        const ts = Date.parse(x.createdAt);
        return ts > slotStart && ts <= slotEnd && x.status === 'delivered';
      }).length;
      const slotFailed = deliveries.filter((x) => {
        const ts = Date.parse(x.createdAt);
        return ts > slotStart && ts <= slotEnd && x.status !== 'delivered';
      }).length;
      return { label, requests: slotRequests, delivered: slotDelivered, failed: slotFailed };
    });

    const eventCounts = new Map<string, number>();
    for (const d of deliveries) {
      eventCounts.set(d.eventName, (eventCounts.get(d.eventName) ?? 0) + 1);
    }
    const eventBreakdown = Array.from(eventCounts.entries())
      .map(([eventName, count]) => ({ eventName, count }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 6);

    const metrics: DashboardMetrics = {
      totalPrimaryApis: primaries.length,
      totalSecondaryApis: secondaries.length,
      totalWebhooks: webhooks.length,
      totalEventsProcessed: deliveries.length,
      totalRequests: requests.length,
      successfulDeliveries,
      failedDeliveries,
      deadLetterCount,
      successRate,
      avgLatencyMs,
      services: {
        apiGateway: 'operational',
        eventEngine: 'operational',
        webhookDispatcher: deadLetterCount > 10 ? 'degraded' : 'operational',
        pollingWorker: 'operational',
      },
      activitySeries,
      eventBreakdown,
    };

    res.json({ metrics });
  });

  // Real, tenant-scoped Analytics & Statistics endpoint with exact date/hour breakdowns
  app.get('/api/analytics', requireUserAuth, (req: AuthedRequest, res) => {
    const uid = req.currentUser!.id;
    const rawRange = String(req.query.range ?? '7d').trim();
    const range: '24h' | '7d' | '30d' | 'all' =
      rawRange === '24h' || rawRange === '7d' || rawRange === '30d' || rawRange === 'all'
        ? rawRange
        : '7d';

    const nowMs = Date.now();
    let startMs = 0;
    let endMs = nowMs;

    const dateFromRaw = typeof req.query.dateFrom === 'string' ? req.query.dateFrom.trim() : '';
    const dateToRaw = typeof req.query.dateTo === 'string' ? req.query.dateTo.trim() : '';
    const customFrom = dateFromRaw ? Date.parse(`${dateFromRaw}T00:00:00.000Z`) : NaN;
    const customTo = dateToRaw ? Date.parse(`${dateToRaw}T23:59:59.999Z`) : NaN;

    if (Number.isFinite(customFrom)) {
      startMs = customFrom;
      endMs = Number.isFinite(customTo) ? customTo : nowMs;
    } else if (range === '24h') {
      startMs = nowMs - 24 * 3_600_000;
    } else if (range === '7d') {
      startMs = nowMs - 7 * 86_400_000;
    } else if (range === '30d') {
      startMs = nowMs - 30 * 86_400_000;
    } else {
      startMs = 0;
    }

    const inWindow = (iso: string | undefined | null): boolean => {
      if (!iso) return false;
      const t = Date.parse(iso);
      if (!Number.isFinite(t)) return false;
      return t >= startMs && t <= endMs;
    };

    const primaries = store.state.primaryApis.filter((p) => p.ownerId === uid);
    const secondaries = store.state.secondaryApis.filter((s) => s.ownerId === uid);
    const webhooks = store.state.webhooks.filter((w) => w.ownerId === uid);
    const primaryMap = new Map(primaries.map((p) => [p.id, p]));
    const secondaryMap = new Map(secondaries.map((s) => [s.id, s]));
    const webhookMap = new Map(webhooks.map((w) => [w.id, w]));

    const requests = store.state.requestLogs.filter((r) => r.ownerId === uid && inWindow(r.createdAt));
    const deliveries = store.state.deliveryLogs.filter((d) => d.ownerId === uid && inWindow(d.createdAt));
    const inbound = (store.state.inboundWebhookAttempts ?? []).filter(
      (a) => a.ownerId === uid && inWindow(a.createdAt)
    );

    // Core separated counts
    const apiOk = requests.filter((r) => r.httpStatus >= 200 && r.httpStatus < 400).length;
    const apiFailed = requests.length - apiOk;
    const inboundAccepted = inbound.filter((a) => a.outcome === 'accepted').length;
    const inboundDeduplicated = inbound.filter((a) => a.outcome === 'deduplicated').length;
    const inboundRejected = inbound.filter((a) => a.outcome === 'rejected').length;
    const deliveriesOk = deliveries.filter((d) => d.status === 'delivered').length;
    const deliveriesRetrying = deliveries.filter((d) => d.status === 'retrying').length;
    const deliveriesDlq = deliveries.filter((d) => d.status === 'dead_letter').length;
    const retryAttemptsTotal = deliveries.reduce(
      (sum, d) => sum + Math.max(0, (d.attempts || 1) - 1),
      0
    );

    const totalOps = requests.length + deliveries.length + inbound.length;
    const totalSuccessOps = apiOk + deliveriesOk + inboundAccepted + inboundDeduplicated;
    const successRate =
      totalOps > 0 ? Math.round((totalSuccessOps / totalOps) * 1000) / 10 : 0;

    // Real latency percentiles
    const latencies = [
      ...requests.map((r) => r.latencyMs),
      ...deliveries.map((d) => d.latencyMs),
      ...inbound.map((a) => a.latencyMs),
    ]
      .filter((v) => typeof v === 'number' && Number.isFinite(v) && v >= 0)
      .sort((a, b) => a - b);

    const pct = (p: number): number => {
      if (!latencies.length) return 0;
      const idx = Math.min(latencies.length - 1, Math.max(0, Math.ceil((p / 100) * latencies.length) - 1));
      return Math.round(latencies[idx]);
    };
    const avgLatencyMs = latencies.length
      ? Math.round(latencies.reduce((s, v) => s + v, 0) / latencies.length)
      : 0;

    // Timeline series (hourly for 24h, daily for 7d/30d/all)
    const isHourly = !Number.isFinite(customFrom) && range === '24h';
    const timelineMap = new Map<
      string,
      { label: string; sortKey: number; requests: number; inbound: number; delivered: number; failed: number }
    >();

    const formatHourKey = (d: Date) => {
      const dd = String(d.getDate()).padStart(2, '0');
      const mm = String(d.getMonth() + 1).padStart(2, '0');
      const hh = String(d.getHours()).padStart(2, '0');
      return { key: `${d.getFullYear()}-${mm}-${dd}-${hh}`, label: `${hh}:00` };
    };
    const formatDayKey = (d: Date) => {
      const dd = String(d.getDate()).padStart(2, '0');
      const mm = String(d.getMonth() + 1).padStart(2, '0');
      return { key: `${d.getFullYear()}-${mm}-${dd}`, label: `${dd}/${mm}` };
    };

    if (isHourly) {
      for (let i = 23; i >= 0; i--) {
        const dt = new Date(nowMs - i * 3_600_000);
        const { key, label } = formatHourKey(dt);
        timelineMap.set(key, { label, sortKey: dt.getTime(), requests: 0, inbound: 0, delivered: 0, failed: 0 });
      }
    } else if (!Number.isFinite(customFrom) && (range === '7d' || range === '30d')) {
      const days = range === '7d' ? 7 : 30;
      for (let i = days - 1; i >= 0; i--) {
        const dt = new Date(nowMs - i * 86_400_000);
        const { key, label } = formatDayKey(dt);
        timelineMap.set(key, { label, sortKey: dt.getTime(), requests: 0, inbound: 0, delivered: 0, failed: 0 });
      }
    }

    const ensureBucket = (iso: string) => {
      const dt = new Date(iso);
      const { key, label } = isHourly ? formatHourKey(dt) : formatDayKey(dt);
      let b = timelineMap.get(key);
      if (!b) {
        b = { label, sortKey: dt.getTime(), requests: 0, inbound: 0, delivered: 0, failed: 0 };
        timelineMap.set(key, b);
      }
      return b;
    };

    for (const r of requests) {
      const b = ensureBucket(r.createdAt);
      b.requests += 1;
      if (r.httpStatus >= 400 || r.httpStatus === 0) b.failed += 1;
    }
    for (const a of inbound) {
      const b = ensureBucket(a.createdAt);
      b.inbound += 1;
      if (a.outcome === 'rejected') b.failed += 1;
    }
    for (const d of deliveries) {
      const b = ensureBucket(d.createdAt);
      if (d.status === 'delivered') b.delivered += 1;
      else b.failed += 1;
    }

    const timeline = Array.from(timelineMap.values()).sort((a, b) => a.sortKey - b.sortKey);

    // Hourly distribution 00h..23h (real time-of-day usage pattern)
    const hourlyDistribution = Array.from({ length: 24 }, (_, hour) => ({
      hour: `${String(hour).padStart(2, '0')}h`,
      hourNum: hour,
      requests: 0,
      events: 0,
      failed: 0,
      total: 0,
    }));

    for (const r of requests) {
      const h = new Date(r.createdAt).getHours();
      hourlyDistribution[h].requests += 1;
      hourlyDistribution[h].total += 1;
      if (r.httpStatus >= 400 || r.httpStatus === 0) hourlyDistribution[h].failed += 1;
    }
    for (const a of inbound) {
      const h = new Date(a.createdAt).getHours();
      hourlyDistribution[h].events += 1;
      hourlyDistribution[h].total += 1;
      if (a.outcome === 'rejected') hourlyDistribution[h].failed += 1;
    }
    for (const d of deliveries) {
      const h = new Date(d.createdAt).getHours();
      hourlyDistribution[h].events += 1;
      hourlyDistribution[h].total += 1;
      if (d.status !== 'delivered') hourlyDistribution[h].failed += 1;
    }

    let peakHour: { hour: string; total: number } | null = null;
    for (const slot of hourlyDistribution) {
      if (slot.total > 0 && (!peakHour || slot.total > peakHour.total)) {
        peakHour = { hour: slot.hour, total: slot.total };
      }
    }

    // HTTP status breakdown
    const statusBuckets = { '2xx': 0, '3xx': 0, '4xx': 0, '5xx': 0, erro: 0 };
    const countStatus = (code: number) => {
      if (code >= 200 && code < 300) statusBuckets['2xx'] += 1;
      else if (code >= 300 && code < 400) statusBuckets['3xx'] += 1;
      else if (code >= 400 && code < 500) statusBuckets['4xx'] += 1;
      else if (code >= 500) statusBuckets['5xx'] += 1;
      else statusBuckets.erro += 1;
    };
    for (const r of requests) countStatus(r.httpStatus);
    for (const d of deliveries) countStatus(d.httpStatus);
    for (const a of inbound) countStatus(a.httpStatus);
    const statusBreakdown = [
      { label: '2xx (Sucesso)', code: '2xx', count: statusBuckets['2xx'] },
      { label: '3xx (Redirect)', code: '3xx', count: statusBuckets['3xx'] },
      { label: '4xx (Cliente)', code: '4xx', count: statusBuckets['4xx'] },
      { label: '5xx (Servidor)', code: '5xx', count: statusBuckets['5xx'] },
      { label: 'Timeout / Erro', code: 'erro', count: statusBuckets.erro },
    ];

    // Per-API performance
    const apiStatsMap = new Map<
      string,
      {
        id: string;
        name: string;
        origin: 'managed' | 'external';
        accentColor: string | null;
        requests: number;
        success: number;
        failed: number;
        latencySum: number;
        lastAt: string | null;
      }
    >();
    for (const p of primaries) {
      apiStatsMap.set(p.id, {
        id: p.id,
        name: p.name,
        origin: p.isManaged ? 'managed' : 'external',
        accentColor: p.accentColor ?? null,
        requests: 0,
        success: 0,
        failed: 0,
        latencySum: 0,
        lastAt: null,
      });
    }
    for (const r of requests) {
      const existing = apiStatsMap.get(r.primaryApiId);
      if (!existing) continue;
      existing.requests += 1;
      if (r.httpStatus >= 200 && r.httpStatus < 400) existing.success += 1;
      else existing.failed += 1;
      existing.latencySum += r.latencyMs || 0;
      if (!existing.lastAt || r.createdAt > existing.lastAt) existing.lastAt = r.createdAt;
    }
    const byApi = Array.from(apiStatsMap.values())
      .map((item) => ({
        id: item.id,
        name: item.name,
        origin: item.origin,
        accentColor: item.accentColor,
        requests: item.requests,
        success: item.success,
        failed: item.failed,
        successRate: item.requests > 0 ? Math.round((item.success / item.requests) * 1000) / 10 : 0,
        avgLatencyMs: item.requests > 0 ? Math.round(item.latencySum / item.requests) : 0,
        lastAt: item.lastAt,
      }))
      .sort((a, b) => b.requests - a.requests || a.name.localeCompare(b.name));

    // Per-Webhook performance
    const whStatsMap = new Map<
      string,
      {
        id: string;
        name: string;
        direction: 'inbound' | 'outbound';
        accentColor: string | null;
        received: number;
        delivered: number;
        failed: number;
        latencySum: number;
        latencyCount: number;
        lastAt: string | null;
      }
    >();
    for (const w of webhooks) {
      whStatsMap.set(w.id, {
        id: w.id,
        name: w.name,
        direction: w.direction,
        accentColor: w.accentColor ?? null,
        received: 0,
        delivered: 0,
        failed: 0,
        latencySum: 0,
        latencyCount: 0,
        lastAt: null,
      });
    }
    for (const d of deliveries) {
      if (!d.webhookId) continue;
      const item = whStatsMap.get(d.webhookId);
      if (!item) continue;
      if (d.status === 'delivered') item.delivered += 1;
      else item.failed += 1;
      if (d.latencyMs > 0) {
        item.latencySum += d.latencyMs;
        item.latencyCount += 1;
      }
      if (!item.lastAt || d.createdAt > item.lastAt) item.lastAt = d.createdAt;
    }
    for (const a of inbound) {
      if (!a.webhookId) continue;
      const item = whStatsMap.get(a.webhookId);
      if (!item) continue;
      item.received += 1;
      if (a.outcome === 'rejected') item.failed += 1;
      if (a.latencyMs > 0) {
        item.latencySum += a.latencyMs;
        item.latencyCount += 1;
      }
      if (!item.lastAt || a.createdAt > item.lastAt) item.lastAt = a.createdAt;
    }
    const byWebhook = Array.from(whStatsMap.values())
      .map((item) => {
        const total = item.delivered + item.received + item.failed;
        const ok = item.delivered + item.received;
        return {
          id: item.id,
          name: item.name,
          direction: item.direction,
          accentColor: item.accentColor,
          received: item.received,
          delivered: item.delivered,
          failed: item.failed,
          total,
          successRate: total > 0 ? Math.round((ok / total) * 1000) / 10 : 0,
          avgLatencyMs: item.latencyCount > 0 ? Math.round(item.latencySum / item.latencyCount) : 0,
          lastAt: item.lastAt,
        };
      })
      .sort((a, b) => b.total - a.total || a.name.localeCompare(b.name));

    // Top events
    const evtMap = new Map<
      string,
      { eventName: string; total: number; delivered: number; failed: number; lastAt: string }
    >();
    for (const d of deliveries) {
      const existing = evtMap.get(d.eventName) ?? {
        eventName: d.eventName,
        total: 0,
        delivered: 0,
        failed: 0,
        lastAt: d.createdAt,
      };
      existing.total += 1;
      if (d.status === 'delivered') existing.delivered += 1;
      else existing.failed += 1;
      if (d.createdAt > existing.lastAt) existing.lastAt = d.createdAt;
      evtMap.set(d.eventName, existing);
    }
    for (const a of inbound) {
      const name = a.eventName || 'webhook.inbound';
      const existing = evtMap.get(name) ?? {
        eventName: name,
        total: 0,
        delivered: 0,
        failed: 0,
        lastAt: a.createdAt,
      };
      existing.total += 1;
      if (a.outcome === 'rejected') existing.failed += 1;
      else existing.delivered += 1;
      if (a.createdAt > existing.lastAt) existing.lastAt = a.createdAt;
      evtMap.set(name, existing);
    }
    const byEvent = Array.from(evtMap.values())
      .sort((a, b) => b.total - a.total)
      .slice(0, 15);

    // Unified timestamped activity log (latest 150 real events with exact date & time)
    const recentActivity = [
      ...requests.map((r) => ({
        id: r.id,
        kind: 'api_request' as const,
        timestamp: r.createdAt,
        sourceName: r.secondaryApiId
          ? secondaryMap.get(r.secondaryApiId)?.name ?? primaryMap.get(r.primaryApiId)?.name ?? 'API'
          : primaryMap.get(r.primaryApiId)?.name ?? 'API',
        accentColor:
          (r.secondaryApiId ? secondaryMap.get(r.secondaryApiId)?.accentColor : null) ??
          primaryMap.get(r.primaryApiId)?.accentColor ??
          null,
        detail: `${r.method} ${r.path || '/'}`,
        httpStatus: r.httpStatus,
        latencyMs: r.latencyMs,
        outcome: r.httpStatus >= 200 && r.httpStatus < 400 ? 'ok' : 'error',
        errorMessage: r.errorMessage,
      })),
      ...inbound.map((a) => ({
        id: a.id,
        kind: 'webhook_inbound' as const,
        timestamp: a.createdAt,
        sourceName: a.webhookName || (a.webhookId ? webhookMap.get(a.webhookId)?.name : null) || a.slug,
        accentColor: a.webhookId ? webhookMap.get(a.webhookId)?.accentColor ?? null : null,
        detail: a.eventName || `${a.method} /webhooks/${a.slug}`,
        httpStatus: a.httpStatus,
        latencyMs: a.latencyMs,
        outcome: a.outcome,
        errorMessage: a.errorReason,
      })),
      ...deliveries.map((d) => ({
        id: d.id,
        kind: 'webhook_delivery' as const,
        timestamp: d.createdAt,
        sourceName: d.webhookName || (d.webhookId ? webhookMap.get(d.webhookId)?.name : null) || 'Webhook',
        accentColor: d.webhookId ? webhookMap.get(d.webhookId)?.accentColor ?? null : null,
        detail: `${d.eventName} (tentativa ${d.attempts}/${d.maxAttempts})`,
        httpStatus: d.httpStatus,
        latencyMs: d.latencyMs,
        outcome: d.status,
        errorMessage: d.errorMessage,
      })),
    ]
      .sort((a, b) => Date.parse(b.timestamp) - Date.parse(a.timestamp))
      .slice(0, 150);

    res.json({
      range,
      dateFrom: Number.isFinite(customFrom) ? dateFromRaw : null,
      dateTo: Number.isFinite(customTo) ? dateToRaw : null,
      generatedAt: new Date().toISOString(),
      summary: {
        totalOps,
        successRate,
        apiRequestsTotal: requests.length,
        apiRequestsOk: apiOk,
        apiRequestsFailed: apiFailed,
        inboundTotal: inbound.length,
        inboundAccepted,
        inboundDeduplicated,
        inboundRejected,
        deliveriesTotal: deliveries.length,
        deliveriesOk,
        deliveriesRetrying,
        deliveriesDlq,
        retryAttemptsTotal,
        avgLatencyMs,
        p50LatencyMs: pct(50),
        p95LatencyMs: pct(95),
        maxLatencyMs: latencies.length ? Math.round(latencies[latencies.length - 1]) : 0,
        peakHour,
      },
      timeline,
      hourlyDistribution,
      statusBreakdown,
      byApi,
      byWebhook,
      byEvent,
      recentActivity,
    });
  });

  // Test Primary API Connection before saving (Real HTTP Request or Managed Runtime)
  app.post('/api/primary-apis/test', verifyCsrf, requireUserAuth, async (req: AuthedRequest, res) => {
    const user = req.currentUser!;
    const baseUrl = String(req.body?.baseUrl ?? '').trim();
    const method = (VALID_METHODS.includes(req.body?.method) ? req.body.method : 'GET') as HttpMethod;
    const authType = (VALID_AUTH_TYPES.includes(req.body?.authType) ? req.body.authType : 'none') as PrimaryAuthType;
    const authHeaderName = String(req.body?.authHeaderName ?? 'X-API-Key').trim();
    const rawSecret = String(req.body?.secret ?? '').trim();
    const customHeaders = parseStringRecord(req.body?.customHeaders);
    const queryParams = parseStringRecord(req.body?.defaultParams);
    const payload = typeof req.body?.defaultPayload === 'string' ? req.body.defaultPayload : '';

    const managed = findManagedPrimaryApi(baseUrl);
    if (managed && managed.ownerId === user.id) {
      const managedRes = executeManagedPrimaryApiRequest({
        primary: managed,
        method,
        subPath: '',
        queryParams,
        bodyString: payload,
        emitEvents: false,
      });
      res.json({
        probe: {
          ok: managedRes.status >= 200 && managedRes.status < 400,
          httpStatus: managedRes.status,
          latencyMs: managedRes.latencyMs,
          headers: managedRes.headers,
          bodyPreview: managedRes.body,
        },
      });
      return;
    }

    const probe = await executeHttpProbe({
      url: baseUrl,
      method,
      authType,
      authHeaderName,
      rawSecret,
      customHeaders,
      queryParams,
      payload,
      requireHttps: store.state.settings.enforceHttpsOutbound,
    });

    res.json({ probe });
  });

  // Batch test ALL active Primary APIs owned by the user in one click
  app.post('/api/primary-apis/test-all', verifyCsrf, requireUserAuth, async (req: AuthedRequest, res) => {
    const user = req.currentUser!;
    const origin = getBaseOrigin(req);
    const emitTestEvent = req.body?.emitTestEvent !== false;
    const apis = store.state.primaryApis.filter((p) => p.ownerId === user.id);
    const results: Array<{
      id: string;
      name: string;
      isManaged: boolean;
      ok: boolean;
      skipped: boolean;
      httpStatus: number;
      latencyMs: number;
      dispatchedCount: number;
      error?: string;
    }> = [];

    for (const primary of apis) {
      if (primary.status !== 'active') {
        results.push({
          id: primary.id,
          name: primary.name,
          isManaged: Boolean(primary.isManaged),
          ok: false,
          skipped: true,
          httpStatus: 0,
          latencyMs: 0,
          dispatchedCount: 0,
          error: 'API pausada',
        });
        continue;
      }

      const now = new Date().toISOString();
      const method: HttpMethod = primary.allowedMethods.includes('GET')
        ? 'GET'
        : primary.allowedMethods[0] || 'GET';
      let probeOk = false;
      let httpStatus = 0;
      let latencyMs = 0;
      let bodyPreview = '';
      let probeError: string | undefined;

      if (primary.isManaged) {
        const managedRes = executeManagedPrimaryApiRequest({
          primary,
          method,
          subPath: '',
          queryParams: primary.defaultParams ?? {},
          bodyString: '',
          emitEvents: false,
        });
        probeOk = managedRes.status >= 200 && managedRes.status < 400;
        httpStatus = managedRes.status;
        latencyMs = managedRes.latencyMs;
        bodyPreview = managedRes.body;
        if (!probeOk) probeError = `HTTP ${managedRes.status}`;
      } else {
        const dnsCheck = await validateExternalUrlWithDns(primary.baseUrl, {
          requireHttps: store.state.settings.enforceHttpsOutbound,
        });
        if (!dnsCheck.ok) {
          probeOk = false;
          probeError = `DNS/URL: ${dnsCheck.error}`;
        } else {
          let rawSecret = '';
          if (primary.secretEncrypted) {
            try {
              rawSecret = decryptSecret(primary.secretEncrypted);
            } catch {
              rawSecret = '';
            }
          }
          const probe = await executeHttpProbe({
            url: primary.baseUrl,
            method,
            authType: primary.authType,
            authHeaderName: primary.authHeaderName,
            rawSecret,
            customHeaders: primary.customHeaders,
            queryParams: primary.defaultParams,
            payload: '',
            requireHttps: store.state.settings.enforceHttpsOutbound,
          });
          probeOk = probe.ok || (probe.httpStatus >= 200 && probe.httpStatus < 400);
          httpStatus = probe.httpStatus;
          latencyMs = probe.latencyMs;
          bodyPreview = probe.bodyPreview;
          probeError = probe.error;
        }
      }

      primary.totalRequests += 1;
      primary.totalLatencyMs += latencyMs;
      primary.lastTestAt = now;
      primary.lastTestStatus = probeOk ? 'passed' : httpStatus > 0 ? 'warning' : 'failed';
      primary.lastTestHttpStatus = httpStatus;
      primary.lastTestLatencyMs = latencyMs;
      primary.lastTestError = probeOk ? null : probeError || `HTTP ${httpStatus}`;
      primary.updatedAt = now;

      store.state.requestLogs.unshift({
        id: `req_${crypto.randomBytes(6).toString('hex')}`,
        ownerId: user.id,
        primaryApiId: primary.id,
        secondaryApiId: null,
        method,
        path: primary.isManaged ? `/managed/${primary.id}` : primary.baseUrl,
        httpStatus: httpStatus || 502,
        latencyMs,
        requestHeaders: {
          'User-Agent': 'ApiGrade-Batch-Tester',
          'X-ApiGrade-Test': 'true',
        },
        responsePreview: bodyPreview.slice(0, 600),
        errorMessage: probeError ?? null,
        createdAt: now,
      });
      if (store.state.requestLogs.length > 400) store.state.requestLogs.length = 400;

      let dispatchedCount = 0;
      if (emitTestEvent) {
        const dispatchRes = await dispatchEvent({
          ownerId: user.id,
          eventName: 'api.test',
          payload: {
            test: true,
            batch: true,
            primary_api_id: primary.id,
            primary_api_name: primary.name,
            http_status: httpStatus,
            latency_ms: latencyMs,
            ok: probeOk,
            timestamp: now,
          },
          sourceType: 'manual_dispatch',
          sourceId: primary.id,
          publicOrigin: origin,
        });
        dispatchedCount = dispatchRes.matchedWebhooks;
      }

      results.push({
        id: primary.id,
        name: primary.name,
        isManaged: Boolean(primary.isManaged),
        ok: probeOk,
        skipped: false,
        httpStatus,
        latencyMs,
        dispatchedCount,
        ...(probeError ? { error: probeError } : {}),
      });
    }

    store.save();
    await store.flush();

    const passed = results.filter((r) => r.ok && !r.skipped).length;
    const failed = results.filter((r) => !r.ok && !r.skipped).length;
    const skipped = results.filter((r) => r.skipped).length;

    res.json({
      total: results.length,
      passed,
      failed,
      skipped,
      results,
    });
  });

  // Real MCP (Model Context Protocol) server configuration generated from user's active APIs (zero secrets exposed)
  app.get('/api/mcp/config', requireUserAuth, (req: AuthedRequest, res) => {
    const uid = req.currentUser!.id;
    const origin = getBaseOrigin(req);
    const activeApis = store.state.primaryApis.filter((p) => p.ownerId === uid && p.status === 'active');
    const activeWebhooks = store.state.webhooks.filter((w) => w.ownerId === uid && w.status === 'active');

    const tools = [
      ...activeApis.map((api) => ({
        name: `apigrade_call_${api.name.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 32) || api.id}`,
        description: `Executa pedidos HTTP (${api.allowedMethods.join(', ')}) na API "${api.name}" (${api.isManaged ? 'ApiGrade' : 'Externa'}).`,
        inputSchema: {
          type: 'object',
          properties: {
            method: { type: 'string', enum: api.allowedMethods },
            path: { type: 'string', description: 'Subcaminho opcional da API' },
            payload: { type: 'object', description: 'Corpo JSON opcional' },
          },
          required: ['method'],
        },
        sourceType: 'primary_api',
        sourceId: api.id,
      })),
      ...activeWebhooks.slice(0, 20).map((wh) => ({
        name: `apigrade_webhook_test_${(wh.slug || wh.id).toLowerCase().replace(/[^a-z0-9]+/g, '_').slice(0, 28)}`,
        description: `Dispara um evento de teste para o Webhook "${wh.name}" (${wh.direction === 'inbound' ? 'Recepção' : 'Saída'}).`,
        inputSchema: {
          type: 'object',
          properties: {
            eventName: { type: 'string', default: wh.subscribedEvents[0] || 'webhook.test' },
          },
        },
        sourceType: 'webhook',
        sourceId: wh.id,
      })),
    ];

    const mcpClientConfig = {
      mcpServers: {
        apigrade: {
          url: `${origin}/api/mcp/rpc`,
          transport: 'streamable-http',
          headers: {
            'X-ApiGrade-Key': '<INSIRA_SUA_API_KEY_AQUI>',
          },
        },
      },
    };

    res.json({
      serverUrl: `${origin}/api/mcp/rpc`,
      protocolVersion: '2025-03-26',
      activeApisCount: activeApis.length,
      activeWebhooksCount: activeWebhooks.length,
      tools,
      mcpClientConfig,
    });
  });

  // List Primary APIs (strict tenant isolation)
  app.get('/api/primary-apis', requireUserAuth, (req: AuthedRequest, res) => {
    const uid = req.currentUser!.id;
    const origin = getBaseOrigin(req);
    const apis = store.state.primaryApis
      .filter((p) => p.ownerId === uid)
      .map((p) => store.toPublicPrimaryApi(p, origin));
    res.json({ primaryApis: apis });
  });

  // Create Primary API (External App OR ApiGrade Managed API + Automatic Conformity Test)
  app.post('/api/primary-apis', verifyCsrf, requireUserAuth, async (req: AuthedRequest, res) => {
    const user = req.currentUser!;
    if (!hasPermission(user.role, 'user:manage_own_apis', user.adminPermissions)) {
      res.status(403).json({ error: 'A sua conta está em modo apenas de leitura.' });
      return;
    }

    const currentCount = store.state.primaryApis.filter((p) => p.ownerId === user.id).length;
    if (currentCount >= user.quotas.maxPrimaryApis) {
      res.status(403).json({
        error: `Limite de ${user.quotas.maxPrimaryApis} APIs principais atingido no seu plano actual.`,
      });
      return;
    }

    const mode = req.body?.mode === 'managed' ? 'managed' : 'external';
    const name = String(req.body?.name ?? '').trim();
    const description = String(req.body?.description ?? '').trim().slice(0, 300);
    const parsedAccentColor = normalizeAccentColor(req.body?.accentColor);
    if (parsedAccentColor === 'invalid') {
      res.status(400).json({ error: 'Cor de identificação inválida. Use um código hexadecimal (ex: #10b981).' });
      return;
    }
    const allowedMethods = Array.isArray(req.body?.allowedMethods)
      ? (req.body.allowedMethods.filter((m: unknown) => VALID_METHODS.includes(m as HttpMethod)) as HttpMethod[])
      : (['GET', 'POST', 'PUT', 'PATCH', 'DELETE'] as HttpMethod[]);
    const pollingEventName = String(req.body?.pollingEventName ?? 'data.updated').trim() || 'data.updated';
    const origin = getBaseOrigin(req);

    if (name.length < 2 || name.length > 120) {
      res.status(400).json({ error: 'Nome da API principal deve ter entre 2 e 120 caracteres.' });
      return;
    }

    if (mode === 'managed') {
      const { primary, rawPrimaryKey, rawWebhookSecret } = createManagedPrimaryApi({
        owner: user,
        name,
        description,
        origin,
        allowedMethods: allowedMethods.length > 0 ? allowedMethods : ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'],
        pollingEventName,
      });
      if (parsedAccentColor !== undefined) {
        primary.accentColor = parsedAccentColor;
      }

      const liveCheck = executeManagedPrimaryApiRequest({
        primary,
        method: 'GET',
        subPath: '',
        queryParams: {},
        bodyString: '',
        emitEvents: false,
      });
      const conformityTest: ConformityTestReport = {
        ok: liveCheck.status >= 200 && liveCheck.status < 300,
        httpStatus: liveCheck.status,
        latencyMs: liveCheck.latencyMs,
        testedUrl: primary.baseUrl,
        checks: [
          {
            label: 'Endpoint Gerido Criado',
            ok: true,
            detail: `URL Base pronto: ${primary.baseUrl}`,
          },
          {
            label: 'Segurança & Chave API',
            ok: true,
            detail: 'Chave protegida com encriptação AES-256-GCM e cabeçalho X-API-Key',
          },
          {
            label: 'Teste Funcional Imediato',
            ok: liveCheck.status >= 200 && liveCheck.status < 300,
            detail: `GET ${primary.baseUrl} → HTTP ${liveCheck.status} (${liveCheck.latencyMs} ms)`,
          },
        ],
      };

      store.addAudit({
        actorId: user.id,
        actorEmail: user.email,
        actorRole: user.role,
        scope: 'user',
        action: 'primary_api.created_managed',
        targetType: 'primary_api',
        targetId: primary.id,
        metadata: { name: primary.name, managedSlug: primary.managedSlug },
        ipAddress: getClientIp(req),
      });

      await store.flush();
      res.status(201).json({
        primaryApi: store.toPublicPrimaryApi(primary, origin),
        rawPrimaryKey,
        rawWebhookSecret,
        conformityTest,
      });
      return;
    }

    const baseUrl = String(req.body?.baseUrl ?? '').trim();
    const requestedAuthType = (
      VALID_AUTH_TYPES.includes(req.body?.authType) ? req.body.authType : 'api_key'
    ) as PrimaryAuthType;
    const authHeaderName = String(req.body?.authHeaderName ?? 'X-API-Key').trim().slice(0, 64);
    const shouldGenerateApiSecret = req.body?.generateApiSecret === true;
    const shouldGenerateWebhookSecret = req.body?.generateWebhookSecret === true;
    const providedSecret = String(req.body?.secret ?? '').trim();
    const generatedApiSecret = !providedSecret && shouldGenerateApiSecret ? generatePrefixedKey('ag_api').rawKey : '';
    const generatedWebhookSecret =
      !String(req.body?.webhookSigningSecret ?? '').trim() && shouldGenerateWebhookSecret
        ? generatePrefixedKey('whsec').rawKey
        : '';
    const normalizedAuth = normalizePrimaryAuthConfig(
      requestedAuthType,
      providedSecret || generatedApiSecret
    );
    const authType = normalizedAuth.authType;
    const rawSecret = normalizedAuth.secret;
    // Do not send a brand-new locally generated secret to the remote host during pre-flight probe
    const probeSecret = providedSecret ? rawSecret : '';
    const rawWebhookSecret = String(req.body?.webhookSigningSecret ?? '').trim() || generatedWebhookSecret;
    const customHeaders = parseStringRecord(req.body?.customHeaders);
    const defaultParams = parseStringRecord(req.body?.defaultParams);
    const defaultPayload = typeof req.body?.defaultPayload === 'string' ? req.body.defaultPayload.slice(0, 4000) : '';
    const pollingEnabled = Boolean(req.body?.pollingEnabled) && (allowedMethods.includes('GET') || Boolean(req.body?.pollingUrl));
    const pollingIntervalSec = Math.max(0, Math.min(86400, Number(req.body?.pollingIntervalSec) || 60));

    const urlCheck = await validateExternalUrlWithDns(baseUrl, {
      requireHttps: store.state.settings.enforceHttpsOutbound,
    });
    if (!urlCheck.ok) {
      res.status(400).json({ error: urlCheck.error });
      return;
    }

    const canonicalBaseUrl = urlCheck.url.toString().replace(/\/+$/, '');
    const existingPrimary = store.state.primaryApis.find((api) => {
      if (api.ownerId !== user.id) return false;
      try { return new URL(api.baseUrl).toString().replace(/\/+$/, '') === canonicalBaseUrl; }
      catch { return false; }
    });
    if (existingPrimary) {
      res.status(409).json({ error: 'Esta origem já está ligada. Abra a integração existente para actualizar ou gerir os endpoints.', primaryApiId: existingPrimary.id });
      return;
    }

    let validatedPollingUrl: string | null = null;
    if (typeof req.body?.pollingUrl === 'string' && req.body.pollingUrl.trim()) {
      const pollingCheck = await validateExternalUrlWithDns(req.body.pollingUrl.trim(), {
        requireHttps: store.state.settings.enforceHttpsOutbound,
      });
      if (!pollingCheck.ok || pollingCheck.url.origin !== urlCheck.url.origin) {
        res.status(400).json({ error: 'O endereço de consulta automática é inválido ou pertence a outro domínio da origem.' });
        return;
      }
      validatedPollingUrl = pollingCheck.url.toString();
    }

    // Fast live pre-flight / conformity probe before saving
    const probeMethod: HttpMethod = allowedMethods.includes('GET') ? 'GET' : allowedMethods[0] || 'GET';
    const probe = await executeHttpProbe({
      url: probeMethod === 'GET' && validatedPollingUrl ? validatedPollingUrl : urlCheck.url.toString(),
      method: probeMethod,
      authType: probeSecret ? authType : 'none',
      authHeaderName,
      rawSecret: probeSecret,
      customHeaders,
      queryParams: defaultParams,
      payload: probeMethod === 'GET' ? '' : defaultPayload,
      requireHttps: store.state.settings.enforceHttpsOutbound,
    });

    const probePassed = probe.ok || (probe.httpStatus >= 200 && probe.httpStatus < 400);
    const conformityTest: ConformityTestReport = {
      ok: probePassed,
      httpStatus: probe.httpStatus,
      latencyMs: probe.latencyMs,
      testedUrl: urlCheck.url.toString(),
      checks: [
        {
          label: 'Validação de URL & DNS',
          ok: true,
          detail: `${urlCheck.url.hostname} verificado contra SSRF`,
        },
        {
          label: 'Segurança da Ligação',
          ok: urlCheck.url.protocol === 'https:',
          detail: urlCheck.url.protocol === 'https:' ? 'HTTPS / TLS activo' : 'Sem HTTPS (HTTP simples)',
        },
        {
          label: 'Teste Rápido de Resposta',
          ok: probePassed,
          detail:
            probe.httpStatus > 0
              ? `${probeMethod} respondeu HTTP ${probe.httpStatus} em ${probe.latencyMs} ms`
              : probe.error || 'Sem resposta do servidor remoto',
        },
      ],
      ...(probePassed ? {} : { error: probe.error || `HTTP ${probe.httpStatus}` }),
    };

    const endpoints = Array.isArray(req.body?.endpoints)
      ? req.body.endpoints.slice(0, 100).map((e: Record<string, unknown>, idx: number) => ({
          id: `ep_${idx + 1}_${crypto.randomBytes(3).toString('hex')}`,
          path: String(e?.path ?? '/').trim() || '/',
          method: (VALID_METHODS.includes(e?.method as HttpMethod) ? e.method : 'GET') as HttpMethod,
          description: String(e?.description ?? '').trim().slice(0, 140),
        }))
      : [{ id: `ep_${crypto.randomBytes(3).toString('hex')}`, path: '/', method: 'GET' as HttpMethod, description: 'Endpoint principal' }];

    const now = new Date().toISOString();
    const primary: PrimaryApiInternal = {
      id: `pri_${crypto.randomBytes(8).toString('hex')}`,
      ownerId: user.id,
      name,
      accentColor: parsedAccentColor ?? null,
      description,
      baseUrl: urlCheck.url.toString(),
      authType,
      authHeaderName,
      secretEncrypted: rawSecret ? encryptSecret(rawSecret) : '',
      maskedSecretHint: maskSecretHint(rawSecret),
      customHeaders,
      allowedMethods: allowedMethods.length > 0 ? allowedMethods : ['GET'],
      defaultParams,
      defaultPayload,
      endpoints,
      inboundWebhookToken: `ing_${generateOpaqueToken(16)}`,
      webhookSigningSecretEncrypted: rawWebhookSecret ? encryptSecret(rawWebhookSecret) : '',
      pollingEnabled,
      pollingIntervalSec,
      pollingEventName,
      pollingUrl: validatedPollingUrl,
      pollingFailureCount: 0,
      pollingBackoffUntil: null,
      lastPollingError: null,
      lastPolledAt: null,
      lastPollHash: null,
      status: 'active',
      isManaged: false,
      totalRequests: 0,
      totalLatencyMs: 0,
      lastTestAt: now,
      lastTestStatus: probePassed ? 'passed' : probe.httpStatus > 0 ? 'warning' : 'failed',
      lastTestHttpStatus: probe.httpStatus,
      lastTestLatencyMs: probe.latencyMs,
      lastTestError: probePassed ? null : probe.error || `HTTP ${probe.httpStatus}`,
      createdAt: now,
      updatedAt: now,
    };

    store.state.primaryApis.unshift(primary);
    store.addAudit({
      actorId: user.id,
      actorEmail: user.email,
      actorRole: user.role,
      scope: 'user',
      action: 'primary_api.created',
      targetType: 'primary_api',
      targetId: primary.id,
      metadata: {
        name: primary.name,
        authType: primary.authType,
        pollingEnabled,
        testStatus: primary.lastTestStatus,
        httpStatus: probe.httpStatus,
      },
      ipAddress: getClientIp(req),
    });

    await store.flush();
    res.status(201).json({
      primaryApi: store.toPublicPrimaryApi(primary, origin),
      conformityTest,
      ...(generatedApiSecret ? { plainApiSecret: generatedApiSecret } : {}),
      ...(generatedWebhookSecret ? { plainWebhookSecret: generatedWebhookSecret } : {}),
    });
  });

  // Optional one-click secret generator for any Primary API (external or managed)
  app.post('/api/primary-apis/:id/generate-secrets', verifyCsrf, requireUserAuth, async (req: AuthedRequest, res) => {
    const user = req.currentUser!;
    if (!hasPermission(user.role, 'user:manage_own_apis', user.adminPermissions)) {
      res.status(403).json({ error: 'Sem permissão para gerar secrets nesta API.' });
      return;
    }
    const primary = store.state.primaryApis.find((p) => p.id === req.params.id && p.ownerId === user.id);
    if (!primary) {
      res.status(404).json({ error: 'API principal não encontrada.' });
      return;
    }
    const generateApiSecret = req.body?.generateApiSecret !== false;
    const generateWebhookSecret = req.body?.generateWebhookSecret !== false;
    if (!generateApiSecret && !generateWebhookSecret) {
      res.status(400).json({ error: 'Seleccione pelo menos um tipo de secret para gerar.' });
      return;
    }
    let plainApiSecret: string | undefined;
    let plainWebhookSecret: string | undefined;
    if (generateApiSecret) {
      plainApiSecret = generatePrefixedKey('ag_api').rawKey;
      primary.secretEncrypted = encryptSecret(plainApiSecret);
      primary.maskedSecretHint = maskSecretHint(plainApiSecret);
      if (primary.authType === 'none') {
        primary.authType = 'api_key';
        primary.authHeaderName = primary.authHeaderName || 'X-API-Key';
      }
    }
    if (generateWebhookSecret) {
      plainWebhookSecret = generatePrefixedKey('whsec').rawKey;
      primary.webhookSigningSecretEncrypted = encryptSecret(plainWebhookSecret);
    }
    primary.updatedAt = new Date().toISOString();
    store.addAudit({
      actorId: user.id,
      actorEmail: user.email,
      actorRole: user.role,
      scope: 'security',
      action: 'primary_api.secrets_generated',
      targetType: 'primary_api',
      targetId: primary.id,
      metadata: {
        name: primary.name,
        generatedApiSecret: generateApiSecret,
        generatedWebhookSecret: generateWebhookSecret,
      },
      ipAddress: getClientIp(req),
    });
    await store.flush();
    res.json({
      primaryApi: store.toPublicPrimaryApi(primary, getBaseOrigin(req)),
      ...(plainApiSecret ? { plainApiSecret } : {}),
      ...(plainWebhookSecret ? { plainWebhookSecret } : {}),
    });
  });

  // Update Primary API
  app.patch('/api/primary-apis/:id', verifyCsrf, requireUserAuth, async (req: AuthedRequest, res) => {
    const user = req.currentUser!;
    if (!hasPermission(user.role, 'user:manage_own_apis', user.adminPermissions)) {
      res.status(403).json({ error: 'Sem permissão para alterar APIs.' });
      return;
    }
    const primary = store.state.primaryApis.find((p) => p.id === req.params.id && p.ownerId === user.id);
    if (!primary) {
      res.status(404).json({ error: 'API principal não encontrada.' });
      return;
    }
    if (typeof req.body?.name === 'string' && req.body.name.trim().length >= 2) {
      primary.name = req.body.name.trim().slice(0, 120);
    }
    if (typeof req.body?.description === 'string') {
      primary.description = req.body.description.trim().slice(0, 300);
    }
    const nextColor = normalizeAccentColor(req.body?.accentColor);
    if (nextColor === 'invalid') {
      res.status(400).json({ error: 'Cor de identificação inválida. Use um código hexadecimal (ex: #10b981).' });
      return;
    }
    if (nextColor !== undefined) {
      primary.accentColor = nextColor;
    }
    if (typeof req.body?.baseUrl === 'string') {
      const check = validateExternalUrl(req.body.baseUrl, { requireHttps: store.state.settings.enforceHttpsOutbound });
      if (!check.ok) {
        res.status(400).json({ error: check.error });
        return;
      }
      primary.baseUrl = check.url.toString();
    }
    if (VALID_AUTH_TYPES.includes(req.body?.authType)) {
      primary.authType = req.body.authType;
    }
    if (typeof req.body?.authHeaderName === 'string') {
      primary.authHeaderName = req.body.authHeaderName.trim().slice(0, 64);
    }
    let updatedSecret = false;
    let updatedWebhookSecret = false;
    if (typeof req.body?.secret === 'string' && req.body.secret.trim()) {
      store.updatePrimarySecret(primary, req.body.secret.trim());
      updatedSecret = true;
    }
    if (typeof req.body?.webhookSigningSecret === 'string' && req.body.webhookSigningSecret.trim()) {
      store.updatePrimaryWebhookSecret(primary, req.body.webhookSigningSecret.trim());
      updatedWebhookSecret = true;
    }
    if (req.body?.customHeaders) {
      primary.customHeaders = parseStringRecord(req.body.customHeaders);
    }
    if (req.body?.status === 'active' || req.body?.status === 'suspended') {
      primary.status = req.body.status;
    }
    if (typeof req.body?.pollingEnabled === 'boolean') {
      primary.pollingEnabled = req.body.pollingEnabled;
    }
    if (typeof req.body?.pollingIntervalSec === 'number') {
      primary.pollingIntervalSec = Math.max(15, Math.min(86400, req.body.pollingIntervalSec));
    }
    if (typeof req.body?.pollingEventName === 'string' && req.body.pollingEventName.trim()) {
      primary.pollingEventName = req.body.pollingEventName.trim().slice(0, 80);
    }
    primary.updatedAt = new Date().toISOString();
    if (updatedSecret || updatedWebhookSecret) {
      store.addAudit({
        actorId: user.id,
        actorEmail: user.email,
        actorRole: user.role,
        scope: 'security',
        action: 'primary_api.credentials_updated',
        targetType: 'primary_api',
        targetId: primary.id,
        metadata: {
          name: primary.name,
          updatedSecret,
          updatedWebhookSecret,
        },
        ipAddress: getClientIp(req),
      });
    } else {
      store.save();
    }
    await store.flush();

    res.json({ primaryApi: store.toPublicPrimaryApi(primary, getBaseOrigin(req)) });
  });

  // Delete Primary API (and cascade secondary APIs)
  app.delete('/api/primary-apis/:id', verifyCsrf, requireUserAuth, async (req: AuthedRequest, res) => {
    const user = req.currentUser!;
    const idx = store.state.primaryApis.findIndex((p) => p.id === req.params.id && p.ownerId === user.id);
    if (idx === -1) {
      res.status(404).json({ error: 'API principal não encontrada.' });
      return;
    }
    const [removed] = store.state.primaryApis.splice(idx, 1);
    store.markDeleted('primaryApis', removed.id);
    for (const s of store.state.secondaryApis) {
      if (s.primaryApiId === removed.id) store.markDeleted('secondaryApis', s.id);
    }
    store.state.secondaryApis = store.state.secondaryApis.filter((s) => s.primaryApiId !== removed.id);
    store.addAudit({
      actorId: user.id,
      actorEmail: user.email,
      actorRole: user.role,
      scope: 'user',
      action: 'primary_api.deleted',
      targetType: 'primary_api',
      targetId: removed.id,
      metadata: { name: removed.name },
      ipAddress: getClientIp(req),
    });
    await store.flush();
    res.json({ ok: true });
  });

  // Trigger Polling Now on a Primary API
  app.post('/api/primary-apis/:id/poll', verifyCsrf, requireUserAuth, async (req: AuthedRequest, res) => {
    const user = req.currentUser!;
    const primary = store.state.primaryApis.find((p) => p.id === req.params.id && p.ownerId === user.id);
    if (!primary) {
      res.status(404).json({ error: 'API principal não encontrada.' });
      return;
    }
    const result = await runPollingForPrimaryApi(primary);
    await store.flush();
    res.json({ result, primaryApi: store.toPublicPrimaryApi(primary, getBaseOrigin(req)) });
  });

  // Test a saved Primary API directly (Managed or External) + optionally send real `api.test` event to subscribed webhooks
  app.post('/api/primary-apis/:id/test', verifyCsrf, requireUserAuth, async (req: AuthedRequest, res) => {
    const user = req.currentUser!;
    const primary = store.state.primaryApis.find((p) => p.id === req.params.id && p.ownerId === user.id);
    if (!primary) {
      res.status(404).json({ error: 'API principal não encontrada.' });
      return;
    }
    if (primary.status !== 'active') {
      res.status(400).json({ error: 'Active esta API principal antes de enviar um teste.' });
      return;
    }

    const origin = getBaseOrigin(req);
    const requestedMethod = req.body?.method;
    const defaultMethod: HttpMethod = primary.allowedMethods.includes('GET')
      ? 'GET'
      : primary.allowedMethods[0] || 'GET';
    const method: HttpMethod = VALID_METHODS.includes(requestedMethod) ? requestedMethod : defaultMethod;
    const subPath = typeof req.body?.path === 'string' ? req.body.path.trim() : '';
    const emitTestEvent = req.body?.emitTestEvent !== false;
    const payload = typeof req.body?.payload === 'string' ? req.body.payload : primary.defaultPayload || '';
    const now = new Date().toISOString();

    let probeOk = false;
    let httpStatus = 0;
    let latencyMs = 0;
    let bodyPreview = '';
    let probeError: string | undefined;

    if (primary.isManaged) {
      const managedRes = executeManagedPrimaryApiRequest({
        primary,
        method,
        subPath,
        queryParams: primary.defaultParams ?? {},
        bodyString: method === 'GET' || method === 'HEAD' ? '' : payload,
        emitEvents: false,
      });
      probeOk = managedRes.status >= 200 && managedRes.status < 400;
      httpStatus = managedRes.status;
      latencyMs = managedRes.latencyMs;
      bodyPreview = managedRes.body;
      if (!probeOk) probeError = `HTTP ${managedRes.status}`;
    } else {
      const targetUrl = subPath
        ? `${primary.baseUrl.replace(/\/+$/, '')}/${subPath.replace(/^\/+/, '')}`
        : primary.baseUrl;
      const dnsCheck = await validateExternalUrlWithDns(targetUrl, {
        requireHttps: store.state.settings.enforceHttpsOutbound,
      });
      if (!dnsCheck.ok) {
        probeOk = false;
        httpStatus = 0;
        latencyMs = 0;
        probeError = `Validação DNS/URL falhou: ${dnsCheck.error}`;
      } else {
        let rawSecret = '';
        if (primary.secretEncrypted) {
          try {
            rawSecret = decryptSecret(primary.secretEncrypted);
          } catch {
            res.status(503).json({
              error: 'O segredo desta API não pôde ser desencriptado com a chave actual. Gere ou actualize o secret antes de testar.',
            });
            return;
          }
        }
        const probe = await executeHttpProbe({
          url: targetUrl,
          method,
          authType: primary.authType,
          authHeaderName: primary.authHeaderName,
          rawSecret,
          customHeaders: primary.customHeaders,
          queryParams: primary.defaultParams,
          payload: method === 'GET' || method === 'HEAD' ? '' : payload,
          requireHttps: store.state.settings.enforceHttpsOutbound,
        });
        probeOk = probe.ok || (probe.httpStatus >= 200 && probe.httpStatus < 400);
        httpStatus = probe.httpStatus;
        latencyMs = probe.latencyMs;
        bodyPreview = probe.bodyPreview;
        probeError = probe.error;
      }
    }

    primary.totalRequests += 1;
    primary.totalLatencyMs += latencyMs;
    primary.lastTestAt = now;
    primary.lastTestStatus = probeOk ? 'passed' : httpStatus > 0 ? 'warning' : 'failed';
    primary.lastTestHttpStatus = httpStatus;
    primary.lastTestLatencyMs = latencyMs;
    primary.lastTestError = probeOk ? null : probeError || `HTTP ${httpStatus}`;
    primary.updatedAt = now;

    const reqLog: RequestLogPublic = {
      id: `req_${crypto.randomBytes(6).toString('hex')}`,
      ownerId: user.id,
      primaryApiId: primary.id,
      secondaryApiId: null,
      method,
      path: primary.isManaged
        ? `/managed/${primary.id}${subPath ? `/${subPath.replace(/^\/+/, '')}` : ''}`
        : primary.baseUrl,
      httpStatus: httpStatus || 502,
      latencyMs,
      requestHeaders: {
        'User-Agent': 'ApiGrade-Console-Tester',
        'X-ApiGrade-Test': 'true',
      },
      responsePreview: bodyPreview.slice(0, 600),
      errorMessage: probeError ?? null,
      createdAt: now,
    };
    store.state.requestLogs.unshift(reqLog);
    if (store.state.requestLogs.length > 400) {
      store.state.requestLogs.length = 400;
    }

    let dispatchedCount = 0;
    let testDeliveries: typeof store.state.deliveryLogs = [];
    if (emitTestEvent) {
      const dispatchRes = await dispatchEvent({
        ownerId: user.id,
        eventName: 'api.test',
        payload: {
          test: true,
          primary_api_id: primary.id,
          primary_api_name: primary.name,
          is_managed: Boolean(primary.isManaged),
          method,
          http_status: httpStatus,
          latency_ms: latencyMs,
          ok: probeOk,
          timestamp: now,
          message: `Evento de teste enviado a partir da API "${primary.name}".`,
        },
        sourceType: 'manual_dispatch',
        sourceId: primary.id,
        publicOrigin: origin,
      });
      dispatchedCount = dispatchRes.matchedWebhooks;
      testDeliveries = dispatchRes.deliveries;
    }

    store.save();
    await store.flush();

    res.json({
      ok: probeOk,
      primaryApi: store.toPublicPrimaryApi(primary, origin),
      probe: {
        ok: probeOk,
        method,
        httpStatus,
        latencyMs,
        bodyPreview: bodyPreview.slice(0, 800),
        error: probeError,
      },
      dispatchedCount,
      deliveries: testDeliveries,
    });
  });

  // CORE FEATURE: Generate 1 to 10 Secondary APIs (+ optional paired Webhooks) with Pre-flight & Post-Generation Conformity Tests
  app.post('/api/primary-apis/:id/generate-secondary', verifyCsrf, requireUserAuth, async (req: AuthedRequest, res) => {
    const user = req.currentUser!;
    if (!hasPermission(user.role, 'user:manage_own_apis', user.adminPermissions)) {
      res.status(403).json({ error: 'Sem permissão para gerar APIs secundárias.' });
      return;
    }
    const primary = store.state.primaryApis.find((p) => p.id === req.params.id && p.ownerId === user.id);
    if (!primary) {
      res.status(404).json({ error: 'API principal não encontrada.' });
      return;
    }

    const existingForPrimary = store.state.secondaryApis.filter((s) => s.primaryApiId === primary.id);
    const maxPerPrimary = Math.min(10, user.quotas.maxSecondaryPerPrimary || 10);
    const remainingSlots = maxPerPrimary - existingForPrimary.length;
    const requestedCount = Math.max(1, Math.min(10, Math.floor(Number(req.body?.count) || 1)));

    if (remainingSlots <= 0) {
      res.status(400).json({ error: `Esta API principal já atingiu o limite máximo de ${maxPerPrimary} APIs secundárias.` });
      return;
    }
    if (requestedCount > remainingSlots) {
      res.status(400).json({
        error: `Apenas pode gerar mais ${remainingSlots} API(s) secundária(s) para esta integração (limite: ${maxPerPrimary}).`,
      });
      return;
    }

    // Step 1: Fast Pre-flight Conformity Check on the Primary API before generating
    let preflight: ConformityTestReport;
    if (primary.isManaged) {
      const managedCheck = executeManagedPrimaryApiRequest({
        primary,
        method: 'GET',
        subPath: '',
        queryParams: {},
        bodyString: '',
        emitEvents: false,
      });
      const ok = managedCheck.status >= 200 && managedCheck.status < 400;
      primary.lastTestAt = new Date().toISOString();
      primary.lastTestStatus = ok ? 'passed' : 'failed';
      primary.lastTestHttpStatus = managedCheck.status;
      primary.lastTestLatencyMs = managedCheck.latencyMs;
      primary.lastTestError = ok ? null : `HTTP ${managedCheck.status}`;
      preflight = {
        ok,
        httpStatus: managedCheck.status,
        latencyMs: managedCheck.latencyMs,
        testedUrl: primary.baseUrl,
        checks: [
          {
            label: 'Pré-teste da API Principal',
            ok,
            detail: `API gerida activa · HTTP ${managedCheck.status} (${managedCheck.latencyMs} ms)`,
          },
        ],
      };
    } else {
      let rawPrimarySecret = '';
      if (primary.secretEncrypted) {
        try {
          rawPrimarySecret = decryptSecret(primary.secretEncrypted);
        } catch {
          rawPrimarySecret = '';
        }
      }
      const probeMethod: HttpMethod = primary.allowedMethods.includes('GET') ? 'GET' : primary.allowedMethods[0] || 'GET';
      const probe = await executeHttpProbe({
        url: probeMethod === 'GET' ? (primary.pollingUrl || primary.baseUrl) : primary.baseUrl,
        method: probeMethod,
        authType: primary.authType,
        authHeaderName: primary.authHeaderName,
        rawSecret: rawPrimarySecret,
        customHeaders: primary.customHeaders,
        queryParams: primary.defaultParams,
        payload: probeMethod === 'GET' ? '' : primary.defaultPayload,
        requireHttps: store.state.settings.enforceHttpsOutbound,
      });
      const ok = probe.ok || (probe.httpStatus >= 200 && probe.httpStatus < 400);
      primary.lastTestAt = new Date().toISOString();
      primary.lastTestStatus = ok ? 'passed' : probe.httpStatus > 0 ? 'warning' : 'failed';
      primary.lastTestHttpStatus = probe.httpStatus;
      primary.lastTestLatencyMs = probe.latencyMs;
      primary.lastTestError = ok ? null : probe.error || `HTTP ${probe.httpStatus}`;
      preflight = {
        ok,
        httpStatus: probe.httpStatus,
        latencyMs: probe.latencyMs,
        testedUrl: primary.baseUrl,
        checks: [
          {
            label: 'Pré-teste da API Principal',
            ok,
            detail:
              probe.httpStatus > 0
                ? `${probeMethod} ${primary.baseUrl} → HTTP ${probe.httpStatus} (${probe.latencyMs} ms)`
                : probe.error || 'Falha de ligação ao servidor principal',
          },
        ],
        ...(ok ? {} : { error: primary.lastTestError || undefined }),
      };
    }

    // Generated API/webhook identifiers must come from the source URL, never a personal display name.
    const customPrefix = buildUrlDerivedIdentifier(primary.baseUrl);
    const subscribedEvents = Array.isArray(req.body?.subscribedEvents)
      ? (req.body.subscribedEvents.filter((e: unknown) => typeof e === 'string' && e.trim()).slice(0, 25) as string[])
      : ['*'];
    const rateLimitPerMin = Math.max(10, Math.min(10_000, Number(req.body?.rateLimitPerMin) || store.state.settings.defaultRateLimitPerMin));
    const alsoCreateWebhooks = req.body?.alsoCreateWebhooks !== false;

    const origin = getBaseOrigin(req);
    const existingWebhookSlugs = new Set(
      store.state.webhooks.map((w) => (w.slug || w.ingestToken || '').toLowerCase()).filter(Boolean)
    );

    const created: Array<{
      secondaryApi: ReturnType<typeof store.toPublicSecondaryApi>;
      plainApiKey: string;
      apiConformity: ConformityTestReport;
      pairedWebhook?: ReturnType<typeof store.toPublicWebhook>;
      plainWebhookSecret?: string;
      webhookConformity?: ConformityTestReport;
    }> = [];

    for (let i = 1; i <= requestedCount; i++) {
      const seqNum = existingForPrimary.length + i;
      const baseSlug = slugifyEndpointName(customPrefix, seqNum);
      let uniqueSlug = baseSlug;
      let suffix = 1;
      while (store.state.secondaryApis.some((s) => s.slug === uniqueSlug)) {
        uniqueSlug = `${baseSlug}-${crypto.randomBytes(2).toString('hex')}`;
        suffix += 1;
        if (suffix > 10) break;
      }

      const generated = generatePrefixedKey('ag_live');
      const now = new Date().toISOString();
      const sec: SecondaryApiInternal = {
        id: `sec_${crypto.randomBytes(8).toString('hex')}`,
        ownerId: user.id,
        primaryApiId: primary.id,
        name: `${customPrefix} — API ${String(seqNum).padStart(2, '0')}`,
        slug: uniqueSlug,
        webhookIngestToken: `ing_${generateOpaqueToken(16)}`,
        linkedWebhookId: null,
        apiKeyHash: generated.keyHash,
        keyPrefix: generated.keyPrefix,
        status: 'active',
        subscribedEvents: subscribedEvents.length > 0 ? [...subscribedEvents] : ['*'],
        allowedMethods: [...primary.allowedMethods],
        rateLimitPerMin,
        totalRequests: 0,
        successCount: 0,
        failureCount: 0,
        totalLatencyMs: 0,
        lastUsedAt: null,
        createdAt: now,
        updatedAt: now,
      };
      store.state.secondaryApis.unshift(sec);

      let pairedWh: WebhookInternal | null = null;
      let plainWebhookSecret: string | undefined;
      if (alsoCreateWebhooks) {
        const whSlug = buildUniqueWebhookSlug(`${uniqueSlug}-wh`, existingWebhookSlugs);
        existingWebhookSlugs.add(whSlug);
        const generatedWhSec = generatePrefixedKey('whsec');
        plainWebhookSecret = generatedWhSec.rawKey;
        pairedWh = {
          id: `wh_${crypto.randomBytes(8).toString('hex')}`,
          ownerId: user.id,
          name: `${customPrefix} — Webhook ${String(seqNum).padStart(2, '0')}`,
          slug: whSlug,
          direction: 'inbound',
          targetUrl: '',
          ingestToken: whSlug,
          primaryApiId: primary.id,
          secondaryApiId: sec.id,
          parentWebhookId: null,
          variantIndex: null,
          subscribedEvents: subscribedEvents.length > 0 ? [...subscribedEvents] : ['*'],
          customHeaders: {},
          authType: 'hmac',
          authHeaderName: 'X-ApiGrade-Signature',
          method: 'POST',
          signingSecretEncrypted: encryptSecret(plainWebhookSecret),
          signingSecretHint: maskSecretHint(plainWebhookSecret),
          maxRetries: 3,
          retryBackoffMs: 1500,
          status: 'active',
          deliveredCount: 0,
          failedCount: 0,
          lastTriggeredAt: null,
          createdAt: now,
          updatedAt: now,
        };
        sec.linkedWebhookId = pairedWh.id;
        store.state.webhooks.unshift(pairedWh);
      }

      // Step 2: Immediate Post-Generation Conformity Tests (API + Paired Webhook)
      const apiConformity = await runSecondaryApiConformityTest({
        secondary: sec,
        primary,
        rawApiKey: generated.rawKey,
        origin,
      });

      let webhookConformity: ConformityTestReport | undefined;
      if (pairedWh) {
        webhookConformity = await runWebhookConformityTest({
          webhook: pairedWh,
          ownerId: user.id,
          origin,
        });
      }

      created.push({
        secondaryApi: store.toPublicSecondaryApi(sec, origin),
        plainApiKey: generated.rawKey,
        apiConformity,
        ...(pairedWh
          ? {
              pairedWebhook: store.toPublicWebhook(pairedWh, origin),
              plainWebhookSecret,
              webhookConformity,
            }
          : {}),
      });
    }

    store.addAudit({
      actorId: user.id,
      actorEmail: user.email,
      actorRole: user.role,
      scope: 'user',
      action: 'secondary_api.batch_generated',
      targetType: 'primary_api',
      targetId: primary.id,
      metadata: {
        count: created.length,
        withPairedWebhooks: alsoCreateWebhooks,
        preflightOk: preflight.ok,
        slugs: created.map((c) => c.secondaryApi.slug),
      },
      ipAddress: getClientIp(req),
    });

    await store.flush();
    res.status(201).json({ preflight, created });
  });

  // List Secondary APIs
  app.get('/api/secondary-apis', requireUserAuth, (req: AuthedRequest, res) => {
    const uid = req.currentUser!.id;
    const origin = getBaseOrigin(req);
    const list = store.state.secondaryApis
      .filter((s) => s.ownerId === uid)
      .map((s) => store.toPublicSecondaryApi(s, origin));
    res.json({ secondaryApis: list });
  });

  // Update Secondary API
  app.patch('/api/secondary-apis/:id', verifyCsrf, requireUserAuth, async (req: AuthedRequest, res) => {
    const user = req.currentUser!;
    const sec = store.state.secondaryApis.find((s) => s.id === req.params.id && s.ownerId === user.id);
    if (!sec) {
      res.status(404).json({ error: 'API secundária não encontrada.' });
      return;
    }
    if (typeof req.body?.name === 'string' && req.body.name.trim().length >= 2) {
      sec.name = req.body.name.trim().slice(0, 120);
    }
    const nextColor = normalizeAccentColor(req.body?.accentColor);
    if (nextColor === 'invalid') {
      res.status(400).json({ error: 'Cor de identificação inválida. Use um código hexadecimal (ex: #8b5cf6).' });
      return;
    }
    if (nextColor !== undefined) {
      sec.accentColor = nextColor;
    }
    if (req.body?.status === 'active' || req.body?.status === 'inactive') {
      sec.status = req.body.status;
    }
    if (Array.isArray(req.body?.subscribedEvents)) {
      sec.subscribedEvents = req.body.subscribedEvents
        .filter((e: unknown) => typeof e === 'string' && e.trim())
        .slice(0, 25);
    }
    if (typeof req.body?.rateLimitPerMin === 'number') {
      sec.rateLimitPerMin = Math.max(10, Math.min(10_000, req.body.rateLimitPerMin));
    }
    sec.updatedAt = new Date().toISOString();
    await store.flush();
    res.json({ secondaryApi: store.toPublicSecondaryApi(sec, getBaseOrigin(req)) });
  });

  // Rotate Secondary API Key
  app.post('/api/secondary-apis/:id/rotate-key', verifyCsrf, requireUserAuth, async (req: AuthedRequest, res) => {
    const user = req.currentUser!;
    const sec = store.state.secondaryApis.find((s) => s.id === req.params.id && s.ownerId === user.id);
    if (!sec) {
      res.status(404).json({ error: 'API secundária não encontrada.' });
      return;
    }
    const generated = generatePrefixedKey('ag_live');
    sec.apiKeyHash = generated.keyHash;
    sec.keyPrefix = generated.keyPrefix;
    sec.updatedAt = new Date().toISOString();
    store.addAudit({
      actorId: user.id,
      actorEmail: user.email,
      actorRole: user.role,
      scope: 'security',
      action: 'secondary_api.key_rotated',
      targetType: 'secondary_api',
      targetId: sec.id,
      metadata: { slug: sec.slug },
      ipAddress: getClientIp(req),
    });
    await store.flush();
    res.json({
      secondaryApi: store.toPublicSecondaryApi(sec, getBaseOrigin(req)),
      plainApiKey: generated.rawKey,
    });
  });

  // Execute a real live call through the Secondary API Gateway from the dashboard tester
  app.post('/api/secondary-apis/:id/test', verifyCsrf, requireUserAuth, async (req: AuthedRequest, res) => {
    const user = req.currentUser!;
    const sec = store.state.secondaryApis.find((s) => s.id === req.params.id && s.ownerId === user.id);
    if (!sec) {
      res.status(404).json({ error: 'API secundária não encontrada.' });
      return;
    }
    if (sec.status !== 'active') {
      res.status(400).json({ error: 'Esta API secundária está inactiva.' });
      return;
    }
    const primary = store.state.primaryApis.find((p) => p.id === sec.primaryApiId && p.ownerId === user.id);
    if (!primary || primary.status !== 'active') {
      res.status(400).json({ error: 'A API principal associada encontra-se suspensa ou indisponível.' });
      return;
    }
    const method = (VALID_METHODS.includes(req.body?.method) ? req.body.method : 'GET') as HttpMethod;
    const subPath = typeof req.body?.subPath === 'string' ? req.body.subPath : '';
    const payload = typeof req.body?.payload === 'string' ? req.body.payload : '';

    const result = await proxySecondaryApiRequest({
      secondary: sec,
      primary,
      method,
      subPath,
      queryParams: parseStringRecord(req.body?.queryParams),
      bodyString: payload,
      incomingHeaders: { 'X-ApiGrade-Key': sec.keyPrefix, 'User-Agent': 'ApiGrade-Console-Tester' },
    });

    await store.flush();
    res.json({
      result,
      secondaryApi: store.toPublicSecondaryApi(sec, getBaseOrigin(req)),
    });
  });

  app.delete('/api/secondary-apis/:id', verifyCsrf, requireUserAuth, async (req: AuthedRequest, res) => {
    const user = req.currentUser!;
    const idx = store.state.secondaryApis.findIndex((s) => s.id === req.params.id && s.ownerId === user.id);
    if (idx === -1) {
      res.status(404).json({ error: 'API secundária não encontrada.' });
      return;
    }
    const [removed] = store.state.secondaryApis.splice(idx, 1);
    store.markDeleted('secondaryApis', removed.id);
    store.addAudit({
      actorId: user.id,
      actorEmail: user.email,
      actorRole: user.role,
      scope: 'user',
      action: 'secondary_api.deleted',
      targetType: 'secondary_api',
      targetId: removed.id,
      metadata: { slug: removed.slug },
      ipAddress: getClientIp(req),
    });
    await store.flush();
    res.json({ ok: true });
  });

  // Webhooks CRUD + Real Test
  app.get('/api/webhooks', requireUserAuth, (req: AuthedRequest, res) => {
    const uid = req.currentUser!.id;
    const origin = getBaseOrigin(req);
    const list = store.state.webhooks
      .filter((w) => w.ownerId === uid)
      .map((w) => store.toPublicWebhook(w, origin));
    res.json({ webhooks: list });
  });

  app.post('/api/webhooks', verifyCsrf, requireUserAuth, async (req: AuthedRequest, res) => {
    const user = req.currentUser!;
    if (!hasPermission(user.role, 'user:manage_own_apis', user.adminPermissions)) {
      res.status(403).json({ error: 'Sem permissão para criar Webhooks.' });
      return;
    }
    const principalCount = store.state.webhooks.filter(
      (w) => w.ownerId === user.id && !w.parentWebhookId && !w.secondaryApiId
    ).length;
    if (principalCount >= user.quotas.maxWebhooks) {
      res.status(403).json({
        error: `Limite de ${user.quotas.maxWebhooks} Webhooks principais atingido no seu plano.`,
      });
      return;
    }
    const name = String(req.body?.name ?? '').trim();
    const customSlugInput = String(req.body?.slug ?? '').trim();
    const targetUrl = String(req.body?.targetUrl ?? '').trim();
    const direction = req.body?.direction === 'inbound' ? 'inbound' : 'outbound';
    const authType = ['bearer', 'basic', 'api_key', 'custom_header', 'none'].includes(req.body?.authType) ? req.body.authType : 'hmac';
    const authHeaderName = String(req.body?.authHeaderName ?? 'X-API-Key').trim().slice(0, 120) || 'X-API-Key';
    const method = VALID_METHODS.includes(req.body?.method) ? req.body.method as HttpMethod : 'POST';
    const primaryApiId = typeof req.body?.primaryApiId === 'string' && req.body.primaryApiId ? req.body.primaryApiId : null;
    const secondaryApiId = typeof req.body?.secondaryApiId === 'string' && req.body.secondaryApiId ? req.body.secondaryApiId : null;
    const subscribedEvents = Array.isArray(req.body?.subscribedEvents)
      ? (req.body.subscribedEvents.filter((e: unknown) => typeof e === 'string' && e.trim()).slice(0, 25) as string[])
      : ['payment.created'];
    const customHeaders = parseStringRecord(req.body?.customHeaders);
    if (hasUnsafeOrSecretHeaders(customHeaders)) {
      res.status(400).json({ error: 'Cabeçalhos inválidos ou credenciais detectadas. Configure a autenticação no campo Segurança para guardar segredos cifrados.' });
      return;
    }
    if (!/^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/.test(authHeaderName)) {
      res.status(400).json({ error: 'Nome do cabeçalho de autenticação inválido.' });
      return;
    }
    const maxRetries = Math.max(1, Math.min(10, Number(req.body?.maxRetries) || 3));
    const retryBackoffMs = Math.max(500, Math.min(30_000, Number(req.body?.retryBackoffMs) || 1500));

    if (name.length < 2 || name.length > 120) {
      res.status(400).json({ error: 'O nome do Webhook deve ter entre 2 e 120 caracteres.' });
      return;
    }
    let validatedTargetUrl = '';
    if (direction === 'outbound') {
      const check = await validateExternalUrlWithDns(targetUrl, {
        requireHttps: store.state.settings.enforceHttpsOutbound,
      });
      if (!check.ok) {
        res.status(400).json({
          error: `Domínio de webhook inválido ou sem resposta DNS: ${check.error}`,
        });
        return;
      }
      validatedTargetUrl = check.url.toString();
    } else if (targetUrl) {
      // Optional direct forwarding destination on a generated ApiGrade webhook
      const check = await validateExternalUrlWithDns(targetUrl, {
        requireHttps: store.state.settings.enforceHttpsOutbound,
      });
      if (!check.ok) {
        res.status(400).json({
          error: `Endereço de reencaminhamento inválido ou sem resposta DNS: ${check.error}`,
        });
        return;
      }
      validatedTargetUrl = check.url.toString();
    }

    const existingSlugs = new Set(
      store.state.webhooks
        .map((w) => (w.slug || w.ingestToken || '').toLowerCase())
        .filter(Boolean)
    );
    const cleanSlug = buildUniqueWebhookSlug(customSlugInput || name, existingSlugs);

    const generatedSecret = generatePrefixedKey('whsec');
    const rawSigningSecret = String(req.body?.signingSecret ?? '').trim() || (authType === 'basic' ? `basic_${crypto.randomBytes(8).toString('hex')}:${crypto.randomBytes(16).toString('hex')}` : generatedSecret.rawKey);
    const now = new Date().toISOString();

    const parsedWhColor = normalizeAccentColor(req.body?.accentColor);
    if (parsedWhColor === 'invalid') {
      res.status(400).json({ error: 'Cor de identificação inválida. Use um código hexadecimal (ex: #0ea5e9).' });
      return;
    }
    const wh: WebhookInternal = {
      id: `wh_${crypto.randomBytes(8).toString('hex')}`,
      ownerId: user.id,
      name,
      accentColor: parsedWhColor ?? null,
      slug: cleanSlug,
      direction,
      targetUrl: validatedTargetUrl,
      ingestToken: cleanSlug,
      primaryApiId,
      secondaryApiId,
      parentWebhookId: null,
      variantIndex: null,
      subscribedEvents: subscribedEvents.length > 0 ? subscribedEvents : ['*'],
      customHeaders,
      authType,
      authHeaderName,
      method,
      signingSecretEncrypted: encryptSecret(rawSigningSecret),
      signingSecretHint: maskSecretHint(rawSigningSecret),
      maxRetries,
      retryBackoffMs,
      status: 'active',
      deliveredCount: 0,
      failedCount: 0,
      lastTriggeredAt: null,
      createdAt: now,
      updatedAt: now,
    };

    store.state.webhooks.unshift(wh);
    store.addAudit({
      actorId: user.id,
      actorEmail: user.email,
      actorRole: user.role,
      scope: 'user',
      action: 'webhook.created',
      targetType: 'webhook',
      targetId: wh.id,
      metadata: { name: wh.name, slug: wh.slug, direction: wh.direction, events: wh.subscribedEvents },
      ipAddress: getClientIp(req),
    });

    // Automatic live verification: creation succeeds independently, but the endpoint is
    // explicitly marked as verified only after a real HTTP 2xx response.
    let automaticTest: {
      ok: boolean;
      httpStatus: number;
      latencyMs: number;
      testedUrl: string;
      error?: string;
    };
    const testEventName = 'webhook.test';
    const testPayload = {
      event: testEventName,
      test: true,
      webhookId: wh.id,
      webhookSlug: wh.slug,
      message: 'Teste automático ApiGrade. Não representa um pagamento nem deve gerar movimentos financeiros.',
      sentAt: new Date().toISOString(),
    };

    try {
      if (wh.targetUrl) {
        const dispatched = await dispatchEvent({
          ownerId: user.id,
          eventName: testEventName,
          payload: testPayload,
          sourceType: 'webhook_test',
          sourceId: wh.id,
          explicitWebhookId: wh.id,
          publicOrigin: getBaseOrigin(req),
          testMode: true,
          rejectRedirects: true,
        });
        const delivery = dispatched.deliveries[0];
        automaticTest = {
          ok: delivery?.status === 'delivered' && delivery.httpStatus >= 200 && delivery.httpStatus < 300,
          httpStatus: delivery?.httpStatus ?? 0,
          latencyMs: delivery?.latencyMs ?? 0,
          testedUrl: wh.targetUrl,
          ...(delivery?.errorMessage ? { error: delivery.errorMessage } : {}),
        };
      } else {
        // Test the externally advertised URL, not a loopback-only route. Redirects are
        // deliberately not followed: a 3xx is not a verified webhook endpoint.
        const configuredPublicOrigin = process.env['PUBLIC_WEBHOOK_ORIGIN'] || process.env['APP_URL'];
        if (process.env['NODE_ENV'] === 'production' && !configuredPublicOrigin) throw new Error('Configure PUBLIC_WEBHOOK_ORIGIN ou APP_URL no servidor para testar o URL público real.');
        const publicOrigin = new URL(configuredPublicOrigin || getBaseOrigin(req)).origin;
        const liveUrl = `${publicOrigin}/webhooks/${encodeURIComponent(wh.slug || wh.ingestToken)}`;
        const bodyString = JSON.stringify({ ...testPayload, webhookUrl: liveUrl });
        const headers: Record<string, string> = {
          'Content-Type': 'application/json',
          'X-ApiGrade-Event': testEventName,
          'X-ApiGrade-Idempotency-Key': `create_test_${crypto.randomBytes(10).toString('hex')}`,
        };
        if (wh.authType !== 'none') {
          const secret = decryptSecret(wh.signingSecretEncrypted);
          if (wh.authType === 'hmac') headers['X-ApiGrade-Signature'] = signHmacPayload(secret, bodyString).signatureHeader;
          else if (wh.authType === 'bearer') headers.Authorization = `Bearer ${secret}`;
          else if (wh.authType === 'basic') headers.Authorization = `Basic ${Buffer.from(secret, 'utf8').toString('base64')}`;
          else headers[wh.authHeaderName || 'X-API-Key'] = secret;
        }
        const startedAt = Date.now();
        const response = await fetch(liveUrl, {
          method: 'POST', headers, body: bodyString, redirect: 'manual',
          signal: AbortSignal.timeout(10000),
        });
        const isRedirect = response.status >= 300 && response.status < 400;
        const isPrivatePreview = /^https?:\/\/ais-dev-/i.test(publicOrigin);
        automaticTest = {
          ok: response.status >= 200 && response.status < 300,
          httpStatus: response.status,
          latencyMs: Date.now() - startedAt,
          testedUrl: liveUrl,
          ...((response.status < 200 || response.status >= 300)
            ? {
                error: isRedirect && isPrivatePreview
                  ? `HTTP ${response.status}: o domínio ais-dev é privado da pré-visualização e redirecciona chamadas externas (ex.: MoMenu/paguei.ao). Publique a aplicação ou defina PUBLIC_WEBHOOK_ORIGIN com um URL público HTTPS e use o endereço completo ${liveUrl}.`
                  : isRedirect
                  ? `O endpoint devolveu redireccionamento HTTP ${response.status}; configure o URL final sem redireccionamento.`
                  : `O endpoint respondeu HTTP ${response.status}.`,
              }
            : {}),
        };
      }
    } catch (error) {
      automaticTest = {
        ok: false,
        httpStatus: 0,
        latencyMs: 0,
        testedUrl: wh.targetUrl || `${getBaseOrigin(req)}/webhooks/${wh.slug}`,
        error: error instanceof Error ? error.message : 'Falha no teste automático do webhook.',
      };
    }

    wh.lastTestAt = new Date().toISOString();
    wh.lastTestStatus = automaticTest.ok ? 'passed' : 'failed';
    wh.lastTestHttpStatus = automaticTest.httpStatus;
    wh.lastTestLatencyMs = automaticTest.latencyMs;
    wh.lastTestError = automaticTest.error ?? null;
    store.save();

    store.addAudit({
      actorId: user.id,
      actorEmail: user.email,
      actorRole: user.role,
      scope: 'user',
      action: automaticTest.ok ? 'webhook.auto_test_passed' : 'webhook.auto_test_failed',
      targetType: 'webhook',
      targetId: wh.id,
      metadata: automaticTest,
      ipAddress: getClientIp(req),
    });

    await store.flush();
    res.status(201).json({
      webhook: store.toPublicWebhook(wh, getBaseOrigin(req)),
      plainSigningSecret: rawSigningSecret,
      automaticTest,
    });
  });

  // Generate up to 10 live ApiGrade variant webhooks from ANY principal webhook (generated OR inserted)
  app.post('/api/webhooks/:id/generate-variants', verifyCsrf, requireUserAuth, async (req: AuthedRequest, res) => {
    const user = req.currentUser!;
    if (!hasPermission(user.role, 'user:manage_own_apis', user.adminPermissions)) {
      res.status(403).json({ error: 'Sem permissão para gerar variantes de Webhook.' });
      return;
    }

    const parent = store.state.webhooks.find((w) => w.id === req.params.id && w.ownerId === user.id);
    if (!parent) {
      res.status(404).json({ error: 'Webhook principal não encontrado.' });
      return;
    }
    if (parent.parentWebhookId) {
      res.status(400).json({
        error: 'Apenas um Webhook principal (gerado ou inserido) pode gerar variantes. Seleccione o Webhook principal.',
      });
      return;
    }

    const existingVariants = store.state.webhooks.filter((w) => w.parentWebhookId === parent.id);
    const maxVariants = 10;
    const requestedCount = Math.max(1, Math.min(maxVariants, Math.floor(Number(req.body?.count) || 1)));
    const remainingSlots = maxVariants - existingVariants.length;

    if (remainingSlots <= 0) {
      res.status(400).json({
        error: 'Este Webhook principal já atingiu o limite máximo de 10 variantes.',
      });
      return;
    }
    if (requestedCount > remainingSlots) {
      res.status(400).json({
        error: `Só pode gerar mais ${remainingSlots} variante(s) neste Webhook (máximo 10 variantes por Webhook principal).`,
      });
      return;
    }

    const prefixBase = slugifyWebhookSlug(String(req.body?.prefix ?? parent.slug ?? parent.name));
    const authType =
      ['bearer', 'basic', 'api_key', 'custom_header', 'none', 'hmac'].includes(req.body?.authType)
        ? req.body.authType
        : parent.authType;
    const subscribedEvents =
      Array.isArray(req.body?.subscribedEvents) && req.body.subscribedEvents.length > 0
        ? (req.body.subscribedEvents.filter((e: unknown) => typeof e === 'string' && e.trim()).slice(0, 25) as string[])
        : [...parent.subscribedEvents];

    const rawTargetUrls: string[] = Array.isArray(req.body?.targetUrls)
      ? req.body.targetUrls.map((u: unknown) => (typeof u === 'string' ? u.trim() : ''))
      : [];

    const validatedTargets: string[] = [];
    for (let i = 0; i < requestedCount; i++) {
      const candidateUrl = rawTargetUrls[i] ?? '';
      if (!candidateUrl) {
        validatedTargets.push('');
        continue;
      }
      const check = await validateExternalUrlWithDns(candidateUrl, {
        requireHttps: store.state.settings.enforceHttpsOutbound,
      });
      if (!check.ok) {
        res.status(400).json({
          error: `URL de destino inválido ou domínio inexistente na variante #${i + 1}: ${check.error}`,
        });
        return;
      }
      validatedTargets.push(check.url.toString());
    }

    const existingSlugs = new Set(
      store.state.webhooks
        .map((w) => (w.slug || w.ingestToken || '').toLowerCase())
        .filter(Boolean)
    );
    const usedIndexes = new Set(existingVariants.map((v) => v.variantIndex ?? 0));
    const origin = getBaseOrigin(req);
    const now = new Date().toISOString();

    const created: Array<{ webhook: ReturnType<typeof store.toPublicWebhook>; plainSigningSecret: string }> = [];

    const generateSecrets = req.body?.generateSecrets !== false;
    let nextIndex = 1;
    for (let i = 0; i < requestedCount; i++) {
      while (usedIndexes.has(nextIndex) && nextIndex <= maxVariants) {
        nextIndex += 1;
      }
      usedIndexes.add(nextIndex);

      const padded = String(nextIndex).padStart(2, '0');
      const variantSlug = buildUniqueWebhookSlug(`${prefixBase}-${padded}`, existingSlugs);
      existingSlugs.add(variantSlug);

      const targetUrl = validatedTargets[i] || '';
      const generatedSecret = generateSecrets ? generatePrefixedKey('whsec') : null;
      const variantSecret = !generateSecrets
        ? ''
        : authType === 'basic'
          ? `basic_${crypto.randomBytes(8).toString('hex')}:${crypto.randomBytes(16).toString('hex')}`
          : generatedSecret!.rawKey;

      const variant: WebhookInternal = {
        id: `wh_${crypto.randomBytes(8).toString('hex')}`,
        ownerId: user.id,
        name: `${parent.name} — Variante ${padded}`,
        slug: variantSlug,
        direction: targetUrl ? 'outbound' : 'inbound',
        targetUrl,
        ingestToken: variantSlug,
        primaryApiId: parent.primaryApiId,
        secondaryApiId: parent.secondaryApiId,
        parentWebhookId: parent.id,
        variantIndex: nextIndex,
        subscribedEvents: subscribedEvents.length > 0 ? subscribedEvents : ['*'],
        customHeaders: { ...parent.customHeaders },
        authType: generateSecrets ? authType : 'none',
        authHeaderName: parent.authHeaderName || 'X-API-Key',
        signingSecretEncrypted: variantSecret ? encryptSecret(variantSecret) : '',
        signingSecretHint: variantSecret ? maskSecretHint(variantSecret) : '',
        maxRetries: parent.maxRetries,
        retryBackoffMs: parent.retryBackoffMs,
        status: 'active',
        deliveredCount: 0,
        failedCount: 0,
        lastTriggeredAt: null,
        createdAt: now,
        updatedAt: now,
      };

      store.state.webhooks.push(variant);
      created.push({
        webhook: store.toPublicWebhook(variant, origin),
        plainSigningSecret: variantSecret,
      });
    }

    store.addAudit({
      actorId: user.id,
      actorEmail: user.email,
      actorRole: user.role,
      scope: 'user',
      action: 'webhook.variants_generated',
      targetType: 'webhook',
      targetId: parent.id,
      metadata: {
        parentName: parent.name,
        parentDirection: parent.direction,
        generatedCount: created.length,
        generateSecrets,
        slugs: created.map((c) => c.webhook.slug),
      },
      ipAddress: getClientIp(req),
    });

    await store.flush();
    res.status(201).json({
      parentWebhook: store.toPublicWebhook(parent, origin),
      created,
    });
  });

  app.patch('/api/webhooks/:id', verifyCsrf, requireUserAuth, async (req: AuthedRequest, res) => {
    const user = req.currentUser!;
    const wh = store.state.webhooks.find((w) => w.id === req.params.id && w.ownerId === user.id);
    if (!wh) {
      res.status(404).json({ error: 'Webhook não encontrado.' });
      return;
    }
    if (typeof req.body?.name === 'string' && req.body.name.trim().length >= 2) {
      wh.name = req.body.name.trim().slice(0, 120);
    }
    const nextWhColor = normalizeAccentColor(req.body?.accentColor);
    if (nextWhColor === 'invalid') {
      res.status(400).json({ error: 'Cor de identificação inválida. Use um código hexadecimal (ex: #0ea5e9).' });
      return;
    }
    if (nextWhColor !== undefined) {
      wh.accentColor = nextWhColor;
    }
    if (typeof req.body?.slug === 'string' && req.body.slug.trim()) {
      const desiredSlug = slugifyWebhookSlug(req.body.slug.trim());
      const collision = store.state.webhooks.find(
        (other) => other.id !== wh.id && (other.slug === desiredSlug || other.ingestToken === desiredSlug)
      );
      if (collision) {
        res.status(409).json({
          error: `O endereço /webhooks/${desiredSlug} já está a ser utilizado. Escolha outro nome.`,
        });
        return;
      }
      wh.slug = desiredSlug;
      wh.ingestToken = desiredSlug;
    }
    if (typeof req.body?.targetUrl === 'string') {
      const trimmedUrl = req.body.targetUrl.trim();
      if (!trimmedUrl) {
        if (wh.direction === 'outbound' && !wh.parentWebhookId) {
          res.status(400).json({ error: 'Um Webhook externo inserido precisa de um endereço HTTPS de destino.' });
          return;
        }
        wh.targetUrl = '';
        if (wh.parentWebhookId) {
          wh.direction = 'inbound';
        }
      } else {
        const check = await validateExternalUrlWithDns(trimmedUrl, {
          requireHttps: store.state.settings.enforceHttpsOutbound,
        });
        if (!check.ok) {
          res.status(400).json({
            error: `Domínio de destino inválido ou sem resposta DNS: ${check.error}`,
          });
          return;
        }
        wh.targetUrl = check.url.toString();
        if (wh.parentWebhookId) {
          wh.direction = 'outbound';
        }
      }
    }
    if (['hmac', 'bearer', 'basic', 'api_key', 'custom_header', 'none'].includes(req.body?.authType)) wh.authType = req.body.authType;
    if (typeof req.body?.authHeaderName === 'string' && req.body.authHeaderName.trim()) wh.authHeaderName = req.body.authHeaderName.trim().slice(0, 120);
    if (VALID_METHODS.includes(req.body?.method)) wh.method = req.body.method as HttpMethod;
    if (req.body?.status === 'active' || req.body?.status === 'inactive') {
      wh.status = req.body.status;
    }
    if (Array.isArray(req.body?.subscribedEvents)) {
      wh.subscribedEvents = req.body.subscribedEvents.filter((e: unknown) => typeof e === 'string').slice(0, 25);
    }
    let rotatedPlainSecret: string | undefined;
    if (req.body?.rotateSigningSecret === true) {
      const generated = generatePrefixedKey('whsec');
      wh.signingSecretEncrypted = encryptSecret(generated.rawKey);
      wh.signingSecretHint = maskSecretHint(generated.rawKey);
      if (wh.authType === 'none') {
        wh.authType = 'hmac';
      }
      rotatedPlainSecret = generated.rawKey;
      store.addAudit({
        actorId: user.id,
        actorEmail: user.email,
        actorRole: user.role,
        scope: 'security',
        action: 'webhook.signing_secret_rotated',
        targetType: 'webhook',
        targetId: wh.id,
        metadata: { slug: wh.slug },
        ipAddress: getClientIp(req),
      });
    } else if (typeof req.body?.signingSecret === 'string' && req.body.signingSecret.trim()) {
      const nextSecret = req.body.signingSecret.trim();
      if (nextSecret.length < 8 || nextSecret.length > 512) {
        res.status(400).json({ error: 'O segredo de assinatura deve ter entre 8 e 512 caracteres.' });
        return;
      }
      wh.signingSecretEncrypted = encryptSecret(nextSecret);
      wh.signingSecretHint = maskSecretHint(nextSecret);
      store.addAudit({
        actorId: user.id,
        actorEmail: user.email,
        actorRole: user.role,
        scope: 'security',
        action: 'webhook.signing_secret_updated',
        targetType: 'webhook',
        targetId: wh.id,
        metadata: { slug: wh.slug },
        ipAddress: getClientIp(req),
      });
    }
    wh.updatedAt = new Date().toISOString();
    await store.flush();
    res.json({
      webhook: store.toPublicWebhook(wh, getBaseOrigin(req)),
      ...(rotatedPlainSecret ? { plainSigningSecret: rotatedPlainSecret } : {}),
    });
  });

  // Batch test ALL active Webhooks & Variants owned by the user in one click
  app.post('/api/webhooks/test-all', verifyCsrf, requireUserAuth, async (req: AuthedRequest, res) => {
    const user = req.currentUser!;
    const origin = getBaseOrigin(req);
    const localPort = Number(process.env['PORT']) || 3000;
    const list = store.state.webhooks.filter((w) => w.ownerId === user.id);
    const results: Array<{
      id: string;
      name: string;
      direction: 'inbound' | 'outbound';
      isVariant: boolean;
      ok: boolean;
      skipped: boolean;
      httpStatus: number;
      latencyMs: number;
      error?: string;
    }> = [];

    for (const wh of list) {
      if (wh.status !== 'active') {
        results.push({
          id: wh.id,
          name: wh.name,
          direction: wh.direction,
          isVariant: Boolean(wh.parentWebhookId),
          ok: false,
          skipped: true,
          httpStatus: 0,
          latencyMs: 0,
          error: 'Webhook inactivo',
        });
        continue;
      }

      const eventName = wh.subscribedEvents.find((e) => e !== '*') ?? 'webhook.test';
      const activeSlug = wh.slug || wh.ingestToken;

      if (wh.targetUrl && wh.targetUrl.trim()) {
        const dnsCheck = await validateExternalUrlWithDns(wh.targetUrl, {
          requireHttps: store.state.settings.enforceHttpsOutbound,
        });
        if (!dnsCheck.ok) {
          wh.lastTestAt = new Date().toISOString();
          wh.lastTestStatus = 'failed';
          wh.lastTestHttpStatus = 0;
          wh.lastTestLatencyMs = 0;
          wh.lastTestError = `DNS/URL: ${dnsCheck.error}`;
          results.push({
            id: wh.id,
            name: wh.name,
            direction: wh.direction,
            isVariant: Boolean(wh.parentWebhookId),
            ok: false,
            skipped: false,
            httpStatus: 0,
            latencyMs: 0,
            error: wh.lastTestError,
          });
          continue;
        }
        const dispatchRes = await dispatchEvent({
          ownerId: user.id,
          eventName,
          payload: {
            test: true,
            batch: true,
            webhook_id: wh.id,
            webhook_name: wh.name,
            timestamp: new Date().toISOString(),
          },
          sourceType: 'webhook_test',
          sourceId: wh.id,
          explicitWebhookId: wh.id,
          publicOrigin: origin,
        });
        const first = dispatchRes.deliveries[0];
        const ok = first?.status === 'delivered';
        wh.lastTestAt = new Date().toISOString();
        wh.lastTestStatus = ok ? 'passed' : 'failed';
        wh.lastTestHttpStatus = first?.httpStatus ?? 0;
        wh.lastTestLatencyMs = first?.latencyMs ?? 0;
        wh.lastTestError = ok ? null : first?.errorMessage ?? 'Falha na entrega';
        results.push({
          id: wh.id,
          name: wh.name,
          direction: wh.direction,
          isVariant: Boolean(wh.parentWebhookId),
          ok,
          skipped: false,
          httpStatus: first?.httpStatus ?? 0,
          latencyMs: first?.latencyMs ?? 0,
          ...(wh.lastTestError ? { error: wh.lastTestError } : {}),
        });
      } else {
        const localEndpoint = `http://127.0.0.1:${localPort}/webhooks/${encodeURIComponent(activeSlug)}`;
        const idempotencyKey = `btest_${crypto.randomBytes(8).toString('hex')}`;
        const bodyString = JSON.stringify({
          test: true,
          batch: true,
          webhook_id: wh.id,
          webhook_name: wh.name,
          event: eventName,
          timestamp: new Date().toISOString(),
        });
        const signedHeaders: Record<string, string> = {
          'Content-Type': 'application/json',
          'X-ApiGrade-Event': eventName,
          'X-ApiGrade-Idempotency-Key': idempotencyKey,
        };
        let secretError: string | null = null;
        if (wh.signingSecretEncrypted && wh.authType !== 'none') {
          try {
            const secret = decryptSecret(wh.signingSecretEncrypted);
            if (wh.authType === 'hmac') {
              signedHeaders['X-ApiGrade-Signature'] = signHmacPayload(secret, bodyString).signatureHeader;
            } else if (wh.authType === 'bearer') {
              signedHeaders['Authorization'] = `Bearer ${secret}`;
            } else if (wh.authType === 'basic') {
              signedHeaders['Authorization'] = `Basic ${Buffer.from(secret, 'utf8').toString('base64')}`;
            } else {
              signedHeaders[wh.authHeaderName || 'X-API-Key'] = secret;
            }
          } catch {
            secretError = 'Falha ao desencriptar segredo.';
          }
        }
        if (secretError) {
          wh.lastTestAt = new Date().toISOString();
          wh.lastTestStatus = 'failed';
          wh.lastTestHttpStatus = 0;
          wh.lastTestLatencyMs = 0;
          wh.lastTestError = secretError;
          results.push({
            id: wh.id,
            name: wh.name,
            direction: wh.direction,
            isVariant: Boolean(wh.parentWebhookId),
            ok: false,
            skipped: false,
            httpStatus: 0,
            latencyMs: 0,
            error: secretError,
          });
          continue;
        }
        const startedAt = Date.now();
        try {
          const livePostRes = await fetch(localEndpoint, {
            method: 'POST',
            headers: signedHeaders,
            body: bodyString,
          });
          const latencyMs = Date.now() - startedAt;
          const ok = livePostRes.status >= 200 && livePostRes.status < 300;
          wh.lastTestAt = new Date().toISOString();
          wh.lastTestStatus = ok ? 'passed' : 'failed';
          wh.lastTestHttpStatus = livePostRes.status;
          wh.lastTestLatencyMs = latencyMs;
          wh.lastTestError = ok ? null : `HTTP ${livePostRes.status}`;
          results.push({
            id: wh.id,
            name: wh.name,
            direction: wh.direction,
            isVariant: Boolean(wh.parentWebhookId),
            ok,
            skipped: false,
            httpStatus: livePostRes.status,
            latencyMs,
            ...(wh.lastTestError ? { error: wh.lastTestError } : {}),
          });
        } catch (err) {
          const latencyMs = Date.now() - startedAt;
          const msg = err instanceof Error ? err.message : 'Erro de ligação local';
          wh.lastTestAt = new Date().toISOString();
          wh.lastTestStatus = 'failed';
          wh.lastTestHttpStatus = 0;
          wh.lastTestLatencyMs = latencyMs;
          wh.lastTestError = msg;
          results.push({
            id: wh.id,
            name: wh.name,
            direction: wh.direction,
            isVariant: Boolean(wh.parentWebhookId),
            ok: false,
            skipped: false,
            httpStatus: 0,
            latencyMs,
            error: msg,
          });
        }
      }
    }

    store.save();
    await store.flush();

    res.json({
      total: results.length,
      passed: results.filter((r) => r.ok && !r.skipped).length,
      failed: results.filter((r) => !r.ok && !r.skipped).length,
      skipped: results.filter((r) => r.skipped).length,
      results,
    });
  });

  app.post('/api/webhooks/:id/test', verifyCsrf, requireUserAuth, async (req: AuthedRequest, res) => {
    const user = req.currentUser!;
    const wh = store.state.webhooks.find((w) => w.id === req.params.id && w.ownerId === user.id);
    if (!wh) {
      res.status(404).json({ error: 'Webhook não encontrado.' });
      return;
    }
    if (wh.status !== 'active') {
      res.status(400).json({ error: 'Active este Webhook antes de executar testes.' });
      return;
    }
    const eventName = String(req.body?.eventName ?? wh.subscribedEvents.find((e) => e !== '*') ?? 'webhook.test');
    const origin = getBaseOrigin(req);
    const activeSlug = wh.slug || wh.ingestToken;
    const verifiedLiveUrl = `${origin}/webhooks/${activeSlug}`;

    // External target webhook: verify DNS & SSRF BEFORE testing (never test broken/non-existent domains)
    if (wh.targetUrl && wh.targetUrl.trim()) {
      const dnsCheck = await validateExternalUrlWithDns(wh.targetUrl, {
        requireHttps: store.state.settings.enforceHttpsOutbound,
      });
      if (!dnsCheck.ok) {
        res.status(400).json({
          error: `Teste bloqueado: o domínio de destino "${wh.targetUrl}" não existe ou não funciona (${dnsCheck.error}). Actualize para um URL HTTPS válido e activo.`,
        });
        return;
      }
      const result = await dispatchEvent({
        ownerId: user.id,
        eventName,
        payload: {
          test: true,
          webhook_id: wh.id,
          webhook_name: wh.name,
          webhook_slug: activeSlug,
          verified_url: wh.targetUrl,
          message: 'Evento de teste assinado disparado a partir do painel ApiGrade.',
        },
        sourceType: 'webhook_test',
        sourceId: wh.id,
        explicitWebhookId: wh.id,
        publicOrigin: origin,
      });
      const firstDelivery = result.deliveries[0];
      const accepted = firstDelivery?.status === 'delivered';
      wh.lastTestAt = new Date().toISOString();
      wh.lastTestStatus = accepted ? 'passed' : 'failed';
      wh.lastTestHttpStatus = firstDelivery?.httpStatus ?? 0;
      wh.lastTestLatencyMs = firstDelivery?.latencyMs ?? 0;
      wh.lastTestError = accepted ? null : firstDelivery?.errorMessage ?? 'Falha na entrega de teste';
      store.save();
      await store.flush();
      res.json({
        verifiedUrl: wh.targetUrl,
        securityCheck: {
          authType: wh.authType,
          dnsValidated: true,
          signedRequestAccepted: accepted,
          signedStatus: firstDelivery?.httpStatus ?? 0,
        },
        result,
      });
      return;
    }

    // Generated ApiGrade Webhook: perform REAL live HTTP security + signed event delivery test against /webhooks/:slug
    const localPort = Number(process.env['PORT']) || 3000;
    const localEndpoint = `http://127.0.0.1:${localPort}/webhooks/${encodeURIComponent(activeSlug)}`;
    const idempotencyKey = `test_${crypto.randomBytes(8).toString('hex')}`;
    const testPayload = {
      test: true,
      webhook_id: wh.id,
      webhook_name: wh.name,
      webhook_slug: activeSlug,
      webhook_url: verifiedLiveUrl,
      event: eventName,
      timestamp: new Date().toISOString(),
      message: 'Teste real de evento e segurança executado no endpoint activo ApiGrade.',
    };
    const bodyString = JSON.stringify(testPayload);

    // 1. Verify liveness via GET /webhooks/:slug
    const livenessRes = await fetch(localEndpoint, { method: 'GET' });
    const livenessOk = livenessRes.ok;

    // 2. Verify security enforcement (unauthorized POST must be rejected with 401 when authType !== 'none')
    let unauthorizedRejected = false;
    let unauthorizedStatus = 0;
    if (wh.authType !== 'none') {
      const unauthRes = await fetch(localEndpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-ApiGrade-Event': eventName,
        },
        body: bodyString,
      });
      unauthorizedStatus = unauthRes.status;
      unauthorizedRejected = unauthRes.status === 401;
    }

    // 3. Send real authenticated/signed POST event to /webhooks/:slug
    const signedHeaders: Record<string, string> = {
      'Content-Type': 'application/json',
      'X-ApiGrade-Event': eventName,
      'X-ApiGrade-Idempotency-Key': idempotencyKey,
    };

    if (wh.signingSecretEncrypted && wh.authType !== 'none') {
      let secret: string;
      try {
        secret = decryptSecret(wh.signingSecretEncrypted);
      } catch {
        res.status(503).json({
          error:
            'O segredo criptográfico deste Webhook não pôde ser desencriptado com a chave actual. Crie um novo segredo antes de testar.',
        });
        return;
      }
      if (wh.authType === 'hmac') {
        const signed = signHmacPayload(secret, bodyString);
        signedHeaders['X-ApiGrade-Signature'] = signed.signatureHeader;
      } else if (wh.authType === 'bearer') {
        signedHeaders['Authorization'] = `Bearer ${secret}`;
      } else if (wh.authType === 'basic') {
        signedHeaders['Authorization'] = `Basic ${Buffer.from(secret, 'utf8').toString('base64')}`;
      } else {
        signedHeaders[wh.authHeaderName || 'X-API-Key'] = secret;
      }
    }

    const startedAt = Date.now();
    const livePostRes = await fetch(localEndpoint, {
      method: 'POST',
      headers: signedHeaders,
      body: bodyString,
    });
    const latencyMs = Date.now() - startedAt;
    const signedAccepted = livePostRes.status >= 200 && livePostRes.status < 300;
    const postJson = (await livePostRes.json().catch(() => ({}))) as {
      matchedWebhooks?: number;
      idempotencyKey?: string;
    };

    const recordedDeliveries = store.state.deliveryLogs.filter(
      (d) => d.ownerId === user.id && d.idempotencyKey === (postJson.idempotencyKey || idempotencyKey)
    );

    wh.lastTestAt = new Date().toISOString();
    wh.lastTestStatus = signedAccepted ? 'passed' : 'failed';
    wh.lastTestHttpStatus = livePostRes.status;
    wh.lastTestLatencyMs = latencyMs;
    wh.lastTestError = signedAccepted ? null : `HTTP ${livePostRes.status}`;
    store.save();
    await store.flush();

    res.json({
      verifiedUrl: verifiedLiveUrl,
      securityCheck: {
        authType: wh.authType,
        livenessOk,
        unauthorizedRejected,
        unauthorizedStatus,
        signedAccepted,
        signedStatus: livePostRes.status,
        latencyMs,
      },
      result: {
        idempotencyKey: postJson.idempotencyKey || idempotencyKey,
        deduplicated: false,
        matchedWebhooks: postJson.matchedWebhooks ?? recordedDeliveries.length,
        deliveries: recordedDeliveries,
      },
    });
  });

  // Simulate receiving an event on a Generated or Inserted Webhook and distributing it to all linked variants
  app.post('/api/webhooks/:id/simulate-inbound', verifyCsrf, requireUserAuth, async (req: AuthedRequest, res) => {
    const user = req.currentUser!;
    const wh = store.state.webhooks.find((w) => w.id === req.params.id && w.ownerId === user.id);
    if (!wh) {
      res.status(404).json({ error: 'Webhook não encontrado.' });
      return;
    }
    const origin = getBaseOrigin(req);
    const activeSlug = wh.slug || wh.ingestToken;
    const liveUrl = `${origin}/webhooks/${activeSlug}`;
    const eventName =
      String(req.body?.eventName ?? wh.subscribedEvents.find((e) => e !== '*') ?? 'payment.created').trim() ||
      'payment.created';
    let payload: Record<string, unknown> = {
      simulacao: true,
      origem_webhook: wh.name,
      webhook_url: liveUrl,
      evento: eventName,
      recebido_em: new Date().toISOString(),
      exemplo_dados: { pedido_id: 'ped_2026_01', valor: 49.9, moeda: 'EUR', estado: 'pago' },
    };
    if (typeof req.body?.payload === 'string' && req.body.payload.trim()) {
      try {
        payload = JSON.parse(req.body.payload) as Record<string, unknown>;
      } catch {
        res.status(400).json({ error: 'Os dados de simulação devem estar em formato JSON válido.' });
        return;
      }
    }
    wh.lastTriggeredAt = new Date().toISOString();
    const result = await dispatchEvent({
      ownerId: user.id,
      eventName,
      payload,
      sourceType: 'webhook_ingest',
      sourceId: wh.id,
      sourceWebhookId: wh.id,
      publicOrigin: origin,
    });
    await store.flush();
    res.json({
      received: true,
      eventName,
      liveUrl,
      forwardedCount: result.matchedWebhooks,
      result,
    });
  });

  app.delete('/api/webhooks/:id', verifyCsrf, requireUserAuth, async (req: AuthedRequest, res) => {
    const user = req.currentUser!;
    const idx = store.state.webhooks.findIndex((w) => w.id === req.params.id && w.ownerId === user.id);
    if (idx === -1) {
      res.status(404).json({ error: 'Webhook não encontrado.' });
      return;
    }
    const [removed] = store.state.webhooks.splice(idx, 1);
    store.markDeleted('webhooks', removed.id);
    const variantIds = store.state.webhooks.filter((w) => w.parentWebhookId === removed.id).map((w) => w.id);
    const removedVariants = variantIds.length;
    if (removedVariants > 0) {
      for (const vid of variantIds) store.markDeleted('webhooks', vid);
      store.state.webhooks = store.state.webhooks.filter((w) => w.parentWebhookId !== removed.id);
    }
    store.addAudit({
      actorId: user.id,
      actorEmail: user.email,
      actorRole: user.role,
      scope: 'user',
      action: 'webhook.deleted',
      targetType: 'webhook',
      targetId: removed.id,
      metadata: { name: removed.name, removedVariants },
      ipAddress: getClientIp(req),
    });
    await store.flush();
    res.json({ ok: true, removedVariants });
  });

  // Events Catalog & Live Event Dispatch
  app.get('/api/events', requireUserAuth, (req: AuthedRequest, res) => {
    const uid = req.currentUser!.id;
    const events = store.state.eventDefinitions.filter((e) => e.isSystem || e.ownerId === uid);
    res.json({ events });
  });

  app.post('/api/events', verifyCsrf, requireUserAuth, async (req: AuthedRequest, res) => {
    const user = req.currentUser!;
    const eventName = String(req.body?.eventName ?? '').trim().toLowerCase();
    const category = String(req.body?.category ?? 'Personalizado').trim().slice(0, 60);
    const description = String(req.body?.description ?? '').trim().slice(0, 300);

    if (!/^[a-z0-9_.-]{3,80}$/.test(eventName)) {
      res.status(400).json({
        error: 'Nome do evento inválido. Utilize letras minúsculas, números, ponto ou hífen (ex: invoice.paid).',
      });
      return;
    }
    if (store.state.eventDefinitions.some((e) => e.eventName === eventName && (e.isSystem || e.ownerId === user.id))) {
      res.status(409).json({ error: 'Este evento já existe no catálogo.' });
      return;
    }

    let samplePayload: Record<string, unknown> = { id: 'evt_sample_01', status: 'ok' };
    if (typeof req.body?.samplePayload === 'string' && req.body.samplePayload.trim()) {
      try {
        samplePayload = JSON.parse(req.body.samplePayload) as Record<string, unknown>;
      } catch {
        res.status(400).json({ error: 'Payload de exemplo deve ser JSON válido.' });
        return;
      }
    }

    const def: EventDefinitionPublic = {
      id: `evt_${crypto.randomBytes(6).toString('hex')}`,
      ownerId: user.id,
      eventName,
      category,
      description,
      isSystem: false,
      samplePayload,
      createdAt: new Date().toISOString(),
    };
    store.state.eventDefinitions.push(def);
    store.save();
    await store.flush();
    res.status(201).json({ event: def });
  });

  app.delete('/api/events/:id', verifyCsrf, requireUserAuth, async (req: AuthedRequest, res) => {
    const user = req.currentUser!;
    const idx = store.state.eventDefinitions.findIndex(
      (e) => e.id === req.params.id && !e.isSystem && e.ownerId === user.id
    );
    if (idx === -1) {
      res.status(404).json({ error: 'Evento personalizado não encontrado.' });
      return;
    }
    const [removed] = store.state.eventDefinitions.splice(idx, 1);
    store.markDeleted('eventDefinitions', removed.id);
    store.save();
    await store.flush();
    res.json({ ok: true });
  });

  app.post('/api/events/dispatch', verifyCsrf, requireUserAuth, async (req: AuthedRequest, res) => {
    const user = req.currentUser!;
    const eventName = String(req.body?.eventName ?? '').trim();
    const idempotencyKey = typeof req.body?.idempotencyKey === 'string' ? req.body.idempotencyKey.trim() : undefined;
    if (!eventName) {
      res.status(400).json({ error: 'Seleccione um evento para distribuir.' });
      return;
    }
    let payload: Record<string, unknown> = {};
    if (typeof req.body?.payload === 'string') {
      try {
        payload = JSON.parse(req.body.payload) as Record<string, unknown>;
      } catch {
        res.status(400).json({ error: 'O payload do evento deve ser JSON válido.' });
        return;
      }
    } else if (req.body?.payload && typeof req.body.payload === 'object') {
      payload = req.body.payload as Record<string, unknown>;
    }

    const result = await dispatchEvent({
      ownerId: user.id,
      eventName,
      payload,
      sourceType: 'manual_dispatch',
      sourceId: user.id,
      idempotencyKey,
    });
    await store.flush();
    res.json({ result });
  });

  // Delivery Logs, DLQ, Request Logs, Audit Logs
  app.get('/api/deliveries', requireUserAuth, (req: AuthedRequest, res) => {
    const uid = req.currentUser!.id;
    const statusFilter = typeof req.query.status === 'string' ? req.query.status : '';
    let list = store.state.deliveryLogs.filter((d) => d.ownerId === uid);
    if (statusFilter && statusFilter !== 'all') {
      list = list.filter((d) => d.status === statusFilter);
    }
    res.json({ deliveries: list.slice(0, 150) });
  });

  app.post('/api/deliveries/retry-failed', verifyCsrf, requireUserAuth, async (req: AuthedRequest, res) => {
    const user = req.currentUser!;
    const maxBatch = Math.max(1, Math.min(25, Number(req.body?.limit ?? 15) || 15));
    const candidates = store.state.deliveryLogs
      .filter(
        (d) =>
          d.ownerId === user.id &&
          Boolean(d.webhookId) &&
          (d.status === 'dead_letter' || d.status === 'retrying' || (d.httpStatus > 0 && d.httpStatus >= 400))
      )
      .slice(0, maxBatch);

    const results: Array<{ id: string; ok: boolean; httpStatus?: number; error?: string }> = [];
    let succeededCount = 0;
    let failedCount = 0;

    for (const candidate of candidates) {
      const outcome = await retryDeliveryManually(user.id, candidate.id, false);
      if (outcome.ok && outcome.delivery) {
        const delivered = outcome.delivery.status === 'delivered';
        if (delivered) succeededCount += 1;
        else failedCount += 1;
        results.push({
          id: candidate.id,
          ok: delivered,
          httpStatus: outcome.delivery.httpStatus,
          error: outcome.delivery.errorMessage ?? undefined,
        });
      } else {
        failedCount += 1;
        results.push({ id: candidate.id, ok: false, error: outcome.error });
      }
    }

    if (candidates.length > 0) {
      await store.flush();
    }

    res.json({
      retriedCount: candidates.length,
      succeededCount,
      failedCount,
      results,
    });
  });

  app.post('/api/deliveries/:id/retry', verifyCsrf, requireUserAuth, async (req: AuthedRequest, res) => {
    const user = req.currentUser!;
    const result = await retryDeliveryManually(user.id, String(req.params.id), false);
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }
    await store.flush();
    res.json({ delivery: result.delivery });
  });

  // Forward (Reencaminhar) any previously recorded event to a chosen App Webhook or all subscribed apps
  app.post('/api/deliveries/:id/forward', verifyCsrf, requireUserAuth, async (req: AuthedRequest, res) => {
    const user = req.currentUser!;
    const delivery = store.state.deliveryLogs.find((d) => d.id === req.params.id && d.ownerId === user.id);
    if (!delivery) {
      res.status(404).json({ error: 'Registo de evento não encontrado.' });
      return;
    }
    const targetWebhookId =
      typeof req.body?.targetWebhookId === 'string' && req.body.targetWebhookId.trim()
        ? req.body.targetWebhookId.trim()
        : null;
    if (targetWebhookId) {
      const targetWh = store.state.webhooks.find((w) => w.id === targetWebhookId && w.ownerId === user.id);
      if (!targetWh || !targetWh.targetUrl) {
        res.status(404).json({ error: 'Webhook de destino não encontrado ou sem endereço de destino.' });
        return;
      }
    }
    const result = await dispatchEvent({
      ownerId: user.id,
      eventName: delivery.eventName,
      payload: {
        ...delivery.requestPayload,
        reencaminhado_de: delivery.id,
      },
      sourceType: 'manual_dispatch',
      sourceId: delivery.id,
      explicitWebhookId: targetWebhookId,
    });
    await store.flush();
    res.json({
      forwardedCount: result.matchedWebhooks,
      deliveries: result.deliveries,
    });
  });

  app.get('/api/request-logs', requireUserAuth, (req: AuthedRequest, res) => {
    const uid = req.currentUser!.id;
    const logs = store.state.requestLogs.filter((r) => r.ownerId === uid).slice(0, 150);
    res.json({ requestLogs: logs });
  });

  // Live Inbound Webhook Inspector (includes accepted, deduplicated, and rejected 401/403/429 attempts)
  app.get('/api/inbound-attempts', requireUserAuth, (req: AuthedRequest, res) => {
    const uid = req.currentUser!.id;
    const outcomeFilter = typeof req.query.outcome === 'string' ? req.query.outcome.trim() : 'all';
    const slugFilter = typeof req.query.slug === 'string' ? req.query.slug.trim().toLowerCase() : '';
    const owned = (store.state.inboundWebhookAttempts ?? []).filter((a) => a.ownerId === uid);
    const summary = {
      total: owned.length,
      accepted: owned.filter((a) => a.outcome === 'accepted').length,
      deduplicated: owned.filter((a) => a.outcome === 'deduplicated').length,
      rejected: owned.filter((a) => a.outcome === 'rejected').length,
    };
    let filtered = owned;
    if (outcomeFilter && outcomeFilter !== 'all') {
      filtered = filtered.filter((a) => a.outcome === outcomeFilter);
    }
    if (slugFilter) {
      filtered = filtered.filter((a) => a.slug.toLowerCase().includes(slugFilter));
    }
    res.json({ attempts: filtered.slice(0, 150), summary });
  });

  app.post('/api/inbound-attempts/:id/replay', verifyCsrf, requireUserAuth, async (req: AuthedRequest, res) => {
    const user = req.currentUser!;
    const attempt = (store.state.inboundWebhookAttempts ?? []).find(
      (a) => a.id === req.params.id && a.ownerId === user.id
    );
    if (!attempt) {
      res.status(404).json({ error: 'Registo de entrada não encontrado.' });
      return;
    }
    if (attempt.outcome === 'rejected' && req.body?.allowRejected !== true) {
      res.status(400).json({
        error: 'Este pedido foi rejeitado na validação de segurança. Confirme explicitamente o reenvio para destinos.',
      });
      return;
    }
    const payload: Record<string, unknown> = {
      ...(attempt.payloadPreview ?? {}),
      replayedFromAttemptId: attempt.id,
    };
    const result = await dispatchEvent({
      ownerId: user.id,
      eventName: attempt.eventName || 'webhook.replayed',
      payload,
      sourceType: 'manual_dispatch',
      sourceId: attempt.id,
      sourceWebhookId: attempt.webhookId,
    });
    store.addAudit({
      actorId: user.id,
      actorEmail: user.email,
      actorRole: user.role,
      scope: 'user',
      action: 'webhook.inbound_replayed',
      targetType: 'inbound_attempt',
      targetId: attempt.id,
      metadata: {
        slug: attempt.slug,
        eventName: attempt.eventName,
        matchedWebhooks: result.matchedWebhooks,
        originalOutcome: attempt.outcome,
      },
      ipAddress: getClientIp(req),
    });
    await store.flush();
    res.json({
      ok: true,
      matchedWebhooks: result.matchedWebhooks,
      deliveries: result.deliveries,
    });
  });

  // Automatic In-App Failure Alert Rules
  app.get('/api/alert-rules', requireUserAuth, (req: AuthedRequest, res) => {
    const uid = req.currentUser!.id;
    const rule = store.getAlertRule(uid);
    const notifications = (store.state.userNotifications ?? [])
      .filter((n) => n.userId === uid)
      .slice(0, 30);
    const unreadCount = notifications.filter((n) => !n.read).length;
    res.json({ rule, notifications, unreadCount });
  });

  app.put('/api/alert-rules', verifyCsrf, requireUserAuth, async (req: AuthedRequest, res) => {
    const user = req.currentUser!;
    const body = (req.body ?? {}) as Record<string, unknown>;
    const clampInt = (val: unknown, fallback: number, min: number, max: number) => {
      const n = Number(val);
      return Number.isFinite(n) ? Math.max(min, Math.min(max, Math.round(n))) : fallback;
    };
    const nextRule = {
      enabled: body.enabled !== undefined ? Boolean(body.enabled) : true,
      inboundAuthFailureThreshold: clampInt(body.inboundAuthFailureThreshold, 3, 1, 50),
      outboundFailureThreshold: clampInt(body.outboundFailureThreshold, 3, 1, 50),
      windowMinutes: clampInt(body.windowMinutes, 15, 5, 1440),
    };
    store.state.alertRules ??= {};
    store.state.alertRules[user.id] = nextRule;
    user.preferences.webhookFailureAlerts = nextRule.enabled;
    store.addAudit({
      actorId: user.id,
      actorEmail: user.email,
      actorRole: user.role,
      scope: 'user',
      action: 'alerts.rule_updated',
      targetType: 'alert_rule',
      targetId: user.id,
      metadata: nextRule,
      ipAddress: getClientIp(req),
    });
    await store.flush();
    res.json({ rule: nextRule });
  });

  app.post('/api/alert-rules/acknowledge', verifyCsrf, requireUserAuth, async (req: AuthedRequest, res) => {
    const uid = req.currentUser!.id;
    let marked = 0;
    for (const n of store.state.userNotifications ?? []) {
      if (n.userId === uid && !n.read) {
        n.read = true;
        marked += 1;
      }
    }
    if (marked > 0) await store.flush();
    res.json({ ok: true, markedRead: marked });
  });

  app.get('/api/audit-logs', requireUserAuth, (req: AuthedRequest, res) => {
    const uid = req.currentUser!.id;
    const logs = store.state.auditLogs.filter((a) => a.actorId === uid).slice(0, 100);
    res.json({ auditLogs: logs });
  });

  // Billing & Plans
  app.get('/api/billing', requireUserAuth, (req: AuthedRequest, res) => {
    const user = req.currentUser!;
    const plans = store.state.plans.filter((p) => p.active);
    const currentPlan = store.state.plans.find((p) => p.id === user.planId) ?? plans[0];
    const invoices = store.state.invoices.filter((i) => i.userId === user.id);
    const usage = {
      primaryApis: store.state.primaryApis.filter((p) => p.ownerId === user.id).length,
      secondaryApis: store.state.secondaryApis.filter((s) => s.ownerId === user.id).length,
      webhooks: store.state.webhooks.filter((w) => w.ownerId === user.id).length,
      events: store.state.deliveryLogs.filter((d) => d.ownerId === user.id).length,
      requests: store.state.requestLogs.filter((r) => r.ownerId === user.id).length,
    };
    res.json({ plans, currentPlan, quotas: user.quotas, usage, invoices, paymentsConfigured: false });
  });

  app.post('/api/billing/subscribe', verifyCsrf, requireUserAuth, async (req: AuthedRequest, res) => {
    const user = req.currentUser!;
    const planId = String(req.body?.planId ?? '').trim();
    const promoCodeInput = String(req.body?.promoCode ?? '').trim().toUpperCase();
    const plan = store.state.plans.find((p) => p.id === planId && p.active);
    if (!plan) {
      res.status(404).json({ error: 'Plano seleccionado não existe.' });
      return;
    }

    let finalPrice = plan.priceMonthlyEur;
    let appliedPromo: string | null = null;
    if (promoCodeInput) {
      const promo = store.state.promoCodes.find(
        (c) => c.code === promoCodeInput && c.active && c.usesCount < c.maxUses
      );
      if (!promo) {
        res.status(400).json({ error: 'Código promocional inválido ou esgotado.' });
        return;
      }
      finalPrice = Math.round(finalPrice * (1 - promo.discountPercent / 100) * 100) / 100;
      promo.usesCount += 1;
      appliedPromo = promo.code;
    }

    user.planId = plan.id;
    user.quotas = {
      maxPrimaryApis: plan.maxPrimaryApis,
      maxSecondaryPerPrimary: plan.maxSecondaryPerPrimary,
      maxWebhooks: plan.maxWebhooks,
      maxEventsPerMonth: plan.maxEventsPerMonth,
      maxRequestsPerMonth: plan.maxRequestsPerMonth,
    };

    const invoiceStatus: 'paid' | 'trial' | 'pending' =
      finalPrice === 0 ? 'paid' : plan.trialDays > 0 ? 'trial' : 'pending';

    store.state.invoices.unshift({
      id: `inv_${crypto.randomBytes(6).toString('hex')}`,
      userId: user.id,
      planId: plan.id,
      planName: plan.name,
      amountEur: finalPrice,
      promoCode: appliedPromo,
      status: invoiceStatus,
      createdAt: new Date().toISOString(),
    });

    store.addAudit({
      actorId: user.id,
      actorEmail: user.email,
      actorRole: user.role,
      scope: 'user',
      action: 'billing.plan_changed',
      targetType: 'plan',
      targetId: plan.id,
      metadata: { planName: plan.name, amountEur: finalPrice, promoCode: appliedPromo, status: invoiceStatus },
      ipAddress: getClientIp(req),
    });

    await store.flush();
    res.json({
      user: store.toPublicUser(user),
      invoiceStatus,
      message:
        finalPrice > 0
          ? `Plano seleccionado: ${plan.name} (registo ${invoiceStatus === 'trial' ? 'em período de teste' : 'pendente'}). Nenhuma cobrança real foi efectuada porque os pagamentos online ainda não estão activos.`
          : `Plano actualizado para ${plan.name}.`,
    });
  });

  // Support Tickets
  app.get('/api/support/tickets', requireUserAuth, (req: AuthedRequest, res) => {
    const uid = req.currentUser!.id;
    const tickets = store.state.supportTickets.filter((t) => t.ownerId === uid);
    res.json({ tickets });
  });

  app.post('/api/support/tickets', verifyCsrf, requireUserAuth, async (req: AuthedRequest, res) => {
    const user = req.currentUser!;
    const subject = String(req.body?.subject ?? '').trim();
    const message = String(req.body?.message ?? '').trim();
    const category = ['tecnico', 'facturacao', 'seguranca', 'geral'].includes(req.body?.category)
      ? req.body.category
      : 'tecnico';
    if (subject.length < 3 || message.length < 10) {
      res.status(400).json({ error: 'Preencha o assunto (mín. 3 caracteres) e a descrição (mín. 10 caracteres).' });
      return;
    }
    const now = new Date().toISOString();
    const ticket: SupportTicketPublic = {
      id: `tkt_${crypto.randomBytes(6).toString('hex')}`,
      ownerId: user.id,
      ownerEmail: user.email,
      subject: subject.slice(0, 160),
      category,
      message: message.slice(0, 2000),
      status: 'open',
      adminReply: null,
      createdAt: now,
      updatedAt: now,
    };
    store.state.supportTickets.unshift(ticket);
    store.save();
    await store.flush();
    res.status(201).json({ ticket });
  });
}
