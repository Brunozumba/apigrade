import React, { useMemo, useState } from 'react';
import {
  Activity,
  ArrowDownLeft,
  ArrowUpRight,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Copy,
  Check,
  Filter,
  Pause,
  Radio,
  RefreshCw,
  RotateCcw,
  Search,
  Server,
  ShieldAlert,
  X,
} from 'lucide-react';
import type {
  DeliveryLogPublic,
  InboundWebhookAttemptPublic,
  PrimaryApiPublic,
  RequestLogPublic,
  SecondaryApiPublic,
  WebhookPublic,
} from '../shared/types';
import { apiRequest, ApiError, copyToClipboard, formatDateTime } from '../lib/apiClient';
import { hexToRgba, resolveAccentHex } from '../lib/colorPalette';

type EventKind = 'inbound' | 'delivery' | 'request';
type EventOutcome = 'success' | 'duplicate' | 'error';
type EventSort = 'newest' | 'oldest' | 'api' | 'webhook' | 'errors' | 'slowest';

interface UnifiedLiveEvent {
  id: string;
  kind: EventKind;
  timestamp: string;
  timestampMs: number;
  eventName: string;
  outcome: EventOutcome;
  outcomeLabel: string;
  httpStatus: number;
  latencyMs: number;
  originLabel: string;
  originDetail: string;
  apiId: string | null;
  apiName: string;
  apiColor: string;
  secondaryApiName: string | null;
  webhookId: string | null;
  webhookName: string;
  webhookColor: string;
  webhookSlug: string | null;
  summary: string;
  errorReason: string | null;
  safeHeaders?: Record<string, string>;
  payloadPreview?: unknown;
  responsePreview?: string | null;
  rawDelivery?: DeliveryLogPublic;
  rawInbound?: InboundWebhookAttemptPublic;
  isRedelivery?: boolean;
}

interface LiveEventsPanelProps {
  inboundAttempts: InboundWebhookAttemptPublic[];
  deliveries: DeliveryLogPublic[];
  requestLogs: RequestLogPublic[];
  primaryApis: PrimaryApiPublic[];
  secondaryApis: SecondaryApiPublic[];
  webhooks: WebhookPublic[];
  liveMode: boolean;
  onToggleLive: () => void;
  onRefresh: () => Promise<void>;
  lastRefreshedAt?: Date | null;
  defaultKind?: 'all' | EventKind;
  title?: string;
  subtitle?: string;
  compact?: boolean;
}

function formatRelativeTime(timestampMs: number): string {
  const diffSec = Math.max(0, Math.floor((Date.now() - timestampMs) / 1000));
  if (diffSec < 10) return 'agora mesmo';
  if (diffSec < 60) return `há ${diffSec}s`;
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `há ${diffMin} min`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `há ${diffHr} h`;
  const diffDays = Math.floor(diffHr / 24);
  return `há ${diffDays} d`;
}

function formatSourceTypeLabel(sourceType: DeliveryLogPublic['sourceType']): string {
  if (sourceType === 'webhook_ingest') return 'Webhook recebido';
  if (sourceType === 'api_proxy') return 'Chamada de API';
  if (sourceType === 'polling') return 'Verificação automática';
  if (sourceType === 'webhook_test') return 'Teste HTTPS';
  return 'Disparo manual';
}

function safeHostFromUrl(url: string): string {
  try {
    return new URL(url).hostname;
  } catch {
    return url || 'Destino externo';
  }
}

export const LiveEventsPanel: React.FC<LiveEventsPanelProps> = ({
  inboundAttempts,
  deliveries,
  requestLogs,
  primaryApis,
  secondaryApis,
  webhooks,
  liveMode,
  onToggleLive,
  onRefresh,
  lastRefreshedAt = null,
  defaultKind = 'all',
  title = 'Eventos em Tempo Real',
  subtitle = 'Veja tudo o que chega e sai com data, hora, de onde veio, qual API mandou e estado da resposta.',
  compact = false,
}) => {
  const [search, setSearch] = useState('');
  const [kindFilter, setKindFilter] = useState<'all' | EventKind>(defaultKind);
  const [outcomeFilter, setOutcomeFilter] = useState<'all' | EventOutcome>('all');
  const [apiFilter, setApiFilter] = useState('all');
  const [webhookFilter, setWebhookFilter] = useState('all');
  const [sortBy, setSortBy] = useState<EventSort>('newest');
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [actionBusyId, setActionBusyId] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const primaryById = useMemo(() => new Map(primaryApis.map((p) => [p.id, p])), [primaryApis]);
  const secondaryById = useMemo(() => new Map(secondaryApis.map((s) => [s.id, s])), [secondaryApis]);
  const webhookById = useMemo(() => new Map(webhooks.map((w) => [w.id, w])), [webhooks]);

  const unifiedEvents = useMemo<UnifiedLiveEvent[]>(() => {
    const items: UnifiedLiveEvent[] = [];

    // 1. Inbound Webhook Attempts
    for (const a of inboundAttempts) {
      const wh = a.webhookId ? webhookById.get(a.webhookId) : undefined;
      const parentWh = wh?.parentWebhookId ? webhookById.get(wh.parentWebhookId) : undefined;
      const pri = wh?.primaryApiId ? primaryById.get(wh.primaryApiId) : undefined;
      const sec = wh?.secondaryApiId ? secondaryById.get(wh.secondaryApiId) : undefined;
      const whColor = resolveAccentHex(
        wh?.accentColor,
        wh?.direction === 'inbound',
        parentWh?.accentColor ?? pri?.accentColor ?? null
      );
      const apiColor = pri ? resolveAccentHex(pri.accentColor, Boolean(pri.isManaged)) : whColor;
      const tsMs = new Date(a.createdAt).getTime() || 0;
      const outcome: EventOutcome =
        a.outcome === 'accepted' ? 'success' : a.outcome === 'deduplicated' ? 'duplicate' : 'error';

      items.push({
        id: `inb:${a.id}`,
        kind: 'inbound',
        timestamp: a.createdAt,
        timestampMs: tsMs,
        eventName: a.eventName || 'webhook.received',
        outcome,
        outcomeLabel:
          outcome === 'success' ? 'Recebido OK' : outcome === 'duplicate' ? 'Duplicado (ignorado)' : 'Rejeitado',
        httpStatus: a.httpStatus,
        latencyMs: a.latencyMs,
        originLabel: a.ipAddress ? `App externo (${a.ipAddress})` : 'App externo',
        originDetail: `${a.method} ${a.endpointPath}${a.isRedelivery ? ' · Reenvio' : ''}`,
        apiId: pri?.id ?? null,
        apiName: pri?.name ?? (a.slug ? `Webhook /${a.slug}` : 'Sem API ligada'),
        apiColor,
        secondaryApiName: sec?.name ?? null,
        webhookId: wh?.id ?? a.webhookId,
        webhookName: wh?.name ?? a.webhookName ?? a.slug,
        webhookColor: whColor,
        webhookSlug: a.slug || wh?.slug || null,
        summary: a.errorReason
          ? a.errorReason
          : a.isRedelivery
            ? 'Reenvio recebido com idempotência verificada.'
            : 'Evento recebido e validado com sucesso.',
        errorReason: a.errorReason,
        safeHeaders: a.safeHeaders,
        payloadPreview: a.payloadPreview,
        responsePreview: null,
        rawInbound: a,
        isRedelivery: a.isRedelivery,
      });
    }

    // 2. Outbound / Dispatched Deliveries
    for (const d of deliveries) {
      const wh = d.webhookId ? webhookById.get(d.webhookId) : undefined;
      const parentWh = wh?.parentWebhookId ? webhookById.get(wh.parentWebhookId) : undefined;
      const sec = d.secondaryApiId
        ? secondaryById.get(d.secondaryApiId)
        : wh?.secondaryApiId
          ? secondaryById.get(wh.secondaryApiId)
          : undefined;
      const pri = wh?.primaryApiId
        ? primaryById.get(wh.primaryApiId)
        : sec?.primaryApiId
          ? primaryById.get(sec.primaryApiId)
          : d.sourceType === 'polling' || d.sourceType === 'api_proxy'
            ? primaryById.get(d.sourceId)
            : undefined;
      const apiColor = pri
        ? resolveAccentHex(pri.accentColor, Boolean(pri.isManaged))
        : sec
          ? resolveAccentHex(sec.accentColor, false)
          : '#64748b';
      const whColor = resolveAccentHex(
        wh?.accentColor,
        wh?.direction === 'inbound',
        parentWh?.accentColor ?? pri?.accentColor ?? null
      );
      const tsMs = new Date(d.createdAt).getTime() || 0;
      const outcome: EventOutcome =
        d.status === 'delivered' && d.httpStatus >= 200 && d.httpStatus < 400 ? 'success' : 'error';

      items.push({
        id: `dlv:${d.id}`,
        kind: 'delivery',
        timestamp: d.createdAt,
        timestampMs: tsMs,
        eventName: d.eventName,
        outcome,
        outcomeLabel:
          d.status === 'delivered'
            ? 'Entregue'
            : d.status === 'retrying'
              ? 'A tentar de novo'
              : 'Falhou (DLQ)',
        httpStatus: d.httpStatus,
        latencyMs: d.latencyMs,
        originLabel: formatSourceTypeLabel(d.sourceType),
        originDetail: d.targetUrl ? `Enviado para ${safeHostFromUrl(d.targetUrl)}` : 'Registo interno',
        apiId: pri?.id ?? null,
        apiName: pri?.name ?? (sec ? sec.primaryApiName : 'Motor de Eventos'),
        apiColor,
        secondaryApiName: sec?.name ?? null,
        webhookId: wh?.id ?? d.webhookId,
        webhookName: wh?.name ?? d.webhookName ?? 'Webhook',
        webhookColor: whColor,
        webhookSlug: wh?.slug ?? null,
        summary: d.errorMessage
          ? d.errorMessage
          : `Tentativa ${d.attempts}/${d.maxAttempts} concluída${d.targetUrl ? ` → ${safeHostFromUrl(d.targetUrl)}` : ''}.`,
        errorReason: d.errorMessage,
        payloadPreview: d.requestPayload,
        responsePreview: d.responseBody || null,
        rawDelivery: d,
      });
    }

    // 3. API Gateway Request Logs
    for (const r of requestLogs) {
      const pri = primaryById.get(r.primaryApiId);
      const sec = r.secondaryApiId ? secondaryById.get(r.secondaryApiId) : undefined;
      const apiColor = pri
        ? resolveAccentHex(pri.accentColor, Boolean(pri.isManaged))
        : sec
          ? resolveAccentHex(sec.accentColor, false)
          : '#2563eb';
      const tsMs = new Date(r.createdAt).getTime() || 0;
      const outcome: EventOutcome = r.httpStatus >= 200 && r.httpStatus < 400 ? 'success' : 'error';

      items.push({
        id: `req:${r.id}`,
        kind: 'request',
        timestamp: r.createdAt,
        timestampMs: tsMs,
        eventName: `${r.method} ${r.path}`,
        outcome,
        outcomeLabel: outcome === 'success' ? 'Pedido OK' : 'Erro HTTP',
        httpStatus: r.httpStatus,
        latencyMs: r.latencyMs,
        originLabel: sec ? `API Secundária (${sec.name})` : 'Gateway ApiGrade',
        originDetail: pri ? `Destino: ${safeHostFromUrl(pri.baseUrl)}` : 'Chamada via API',
        apiId: pri?.id ?? r.primaryApiId,
        apiName: pri?.name ?? 'API Principal',
        apiColor,
        secondaryApiName: sec?.name ?? null,
        webhookId: null,
        webhookName: '—',
        webhookColor: '#94a3b8',
        webhookSlug: null,
        summary: r.errorMessage || `Chamada ${r.method} respondida com HTTP ${r.httpStatus}.`,
        errorReason: r.errorMessage,
        safeHeaders: r.requestHeaders,
        responsePreview: r.responsePreview || null,
      });
    }

    return items;
  }, [inboundAttempts, deliveries, requestLogs, primaryById, secondaryById, webhookById]);

  const counts = useMemo(() => {
    let inbound = 0;
    let delivery = 0;
    let request = 0;
    let success = 0;
    let error = 0;
    for (const item of unifiedEvents) {
      if (item.kind === 'inbound') inbound += 1;
      else if (item.kind === 'delivery') delivery += 1;
      else request += 1;
      if (item.outcome === 'success') success += 1;
      else if (item.outcome === 'error') error += 1;
    }
    return { total: unifiedEvents.length, inbound, delivery, request, success, error };
  }, [unifiedEvents]);

  const visibleEvents = useMemo(() => {
    const q = search.trim().toLowerCase();
    const filtered = unifiedEvents.filter((item) => {
      if (kindFilter !== 'all' && item.kind !== kindFilter) return false;
      if (outcomeFilter !== 'all' && item.outcome !== outcomeFilter) return false;
      if (apiFilter !== 'all' && item.apiId !== apiFilter) return false;
      if (webhookFilter !== 'all' && item.webhookId !== webhookFilter) return false;
      if (!q) return true;
      return [
        item.eventName,
        item.apiName,
        item.secondaryApiName,
        item.webhookName,
        item.webhookSlug,
        item.originLabel,
        item.originDetail,
        item.httpStatus,
        item.summary,
        item.outcomeLabel,
      ].some((part) => String(part ?? '').toLowerCase().includes(q));
    });

    filtered.sort((a, b) => {
      if (sortBy === 'oldest') return a.timestampMs - b.timestampMs;
      if (sortBy === 'api') return a.apiName.localeCompare(b.apiName) || b.timestampMs - a.timestampMs;
      if (sortBy === 'webhook') return a.webhookName.localeCompare(b.webhookName) || b.timestampMs - a.timestampMs;
      if (sortBy === 'errors') {
        const score = (o: EventOutcome) => (o === 'error' ? 0 : o === 'duplicate' ? 1 : 2);
        return score(a.outcome) - score(b.outcome) || b.timestampMs - a.timestampMs;
      }
      if (sortBy === 'slowest') return b.latencyMs - a.latencyMs || b.timestampMs - a.timestampMs;
      return b.timestampMs - a.timestampMs;
    });

    return compact ? filtered.slice(0, 40) : filtered.slice(0, 150);
  }, [unifiedEvents, search, kindFilter, outcomeFilter, apiFilter, webhookFilter, sortBy, compact]);

  const hasFilters =
    Boolean(search.trim()) ||
    kindFilter !== defaultKind ||
    outcomeFilter !== 'all' ||
    apiFilter !== 'all' ||
    webhookFilter !== 'all';

  const handleManualRefresh = async () => {
    setRefreshing(true);
    setNotice(null);
    try {
      await onRefresh();
      setNotice(`Eventos actualizados às ${new Date().toLocaleTimeString()}.`);
    } catch (err) {
      setNotice(err instanceof ApiError ? err.message : 'Não foi possível actualizar os eventos.');
    } finally {
      setRefreshing(false);
    }
  };

  const handleRetryDelivery = async (delivery: DeliveryLogPublic) => {
    setActionBusyId(`dlv:${delivery.id}`);
    setNotice(null);
    try {
      await apiRequest(`/api/deliveries/${delivery.id}/retry`, { method: 'POST' });
      setNotice(`Reenvio disparado para "${delivery.webhookName}" (${delivery.eventName}).`);
      await onRefresh();
    } catch (err) {
      setNotice(err instanceof ApiError ? err.message : 'Não foi possível reenviar o evento.');
    } finally {
      setActionBusyId(null);
    }
  };

  const handleReplayInbound = async (attempt: InboundWebhookAttemptPublic) => {
    setActionBusyId(`inb:${attempt.id}`);
    setNotice(null);
    try {
      const res = await apiRequest<{ ok: boolean; matchedWebhooks: number }>(
        `/api/inbound-attempts/${attempt.id}/replay`,
        {
          method: 'POST',
          body: attempt.outcome === 'rejected' ? { allowRejected: true } : {},
        }
      );
      setNotice(`Evento reenviado para ${res.matchedWebhooks} destino(s).`);
      await onRefresh();
    } catch (err) {
      setNotice(err instanceof ApiError ? err.message : 'Não foi possível reenviar o webhook recebido.');
    } finally {
      setActionBusyId(null);
    }
  };

  const handleCopy = async (id: string, text: string) => {
    await copyToClipboard(text);
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 1500);
  };

  return (
    <section className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
      {/* Header */}
      <div className="p-4 sm:p-5 border-b border-slate-200 bg-slate-50/70 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-start gap-3 min-w-0">
          <div className="w-9 h-9 rounded-xl bg-sky-100 text-sky-700 flex items-center justify-center shrink-0">
            <Activity className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-base font-semibold text-slate-900">{title}</h2>
              <span className="text-xs font-mono text-slate-500 tabular-nums">
                {visibleEvents.length} de {counts.total}
              </span>
              {liveMode && (
                <span className="inline-flex items-center gap-1 text-[11px] font-medium text-emerald-700">
                  <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" aria-hidden="true" />
                  <span>Em directo</span>
                </span>
              )}
            </div>
            <p className="text-xs text-slate-500 mt-0.5">{subtitle}</p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {lastRefreshedAt && (
            <span className="text-[11px] text-slate-500 font-mono hidden sm:inline tabular-nums">
              Actualizado às {lastRefreshedAt.toLocaleTimeString()}
            </span>
          )}
          <button
            type="button"
            onClick={onToggleLive}
            className={`px-3 py-1.5 text-xs font-medium rounded-lg border flex items-center gap-1.5 cursor-pointer transition-colors ${
              liveMode
                ? 'bg-emerald-600 border-emerald-600 text-white hover:bg-emerald-700'
                : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-50'
            }`}
          >
            {liveMode ? <Radio className="w-3.5 h-3.5" /> : <Pause className="w-3.5 h-3.5" />}
            <span>{liveMode ? 'Ao vivo (5s)' : 'Ligar Ao Vivo'}</span>
          </button>
          <button
            type="button"
            onClick={handleManualRefresh}
            disabled={refreshing}
            className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg flex items-center gap-1.5 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
            <span>Actualizar</span>
          </button>
        </div>
      </div>

      {/* Classification Summary Strip */}
      <div className="px-4 sm:px-5 py-3 border-b border-slate-200 bg-white grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2 text-xs">
        <button
          type="button"
          onClick={() => {
            setKindFilter('all');
            setOutcomeFilter('all');
          }}
          className={`rounded-lg px-3 py-2 text-left border transition-colors cursor-pointer ${
            kindFilter === 'all' && outcomeFilter === 'all'
              ? 'bg-slate-900 text-white border-slate-900'
              : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
          }`}
        >
          <span className="block text-[11px] opacity-80">Total</span>
          <span className="font-mono font-bold text-sm tabular-nums">{counts.total}</span>
        </button>

        <button
          type="button"
          onClick={() => setKindFilter(kindFilter === 'inbound' ? 'all' : 'inbound')}
          className={`rounded-lg px-3 py-2 text-left border transition-colors cursor-pointer ${
            kindFilter === 'inbound'
              ? 'bg-sky-600 text-white border-sky-600'
              : 'bg-sky-50/70 text-sky-900 border-sky-200 hover:bg-sky-100/70'
          }`}
        >
          <span className="block text-[11px] opacity-80">Recebidos</span>
          <span className="font-mono font-bold text-sm tabular-nums">{counts.inbound}</span>
        </button>

        <button
          type="button"
          onClick={() => setKindFilter(kindFilter === 'delivery' ? 'all' : 'delivery')}
          className={`rounded-lg px-3 py-2 text-left border transition-colors cursor-pointer ${
            kindFilter === 'delivery'
              ? 'bg-violet-600 text-white border-violet-600'
              : 'bg-violet-50/70 text-violet-900 border-violet-200 hover:bg-violet-100/70'
          }`}
        >
          <span className="block text-[11px] opacity-80">Enviados</span>
          <span className="font-mono font-bold text-sm tabular-nums">{counts.delivery}</span>
        </button>

        <button
          type="button"
          onClick={() => setKindFilter(kindFilter === 'request' ? 'all' : 'request')}
          className={`rounded-lg px-3 py-2 text-left border transition-colors cursor-pointer ${
            kindFilter === 'request'
              ? 'bg-blue-600 text-white border-blue-600'
              : 'bg-blue-50/70 text-blue-900 border-blue-200 hover:bg-blue-100/70'
          }`}
        >
          <span className="block text-[11px] opacity-80">Pedidos API</span>
          <span className="font-mono font-bold text-sm tabular-nums">{counts.request}</span>
        </button>

        <button
          type="button"
          onClick={() => setOutcomeFilter(outcomeFilter === 'success' ? 'all' : 'success')}
          className={`rounded-lg px-3 py-2 text-left border transition-colors cursor-pointer ${
            outcomeFilter === 'success'
              ? 'bg-emerald-600 text-white border-emerald-600'
              : 'bg-emerald-50/70 text-emerald-900 border-emerald-200 hover:bg-emerald-100/70'
          }`}
        >
          <span className="block text-[11px] opacity-80">Sucesso</span>
          <span className="font-mono font-bold text-sm tabular-nums">{counts.success}</span>
        </button>

        <button
          type="button"
          onClick={() => setOutcomeFilter(outcomeFilter === 'error' ? 'all' : 'error')}
          className={`rounded-lg px-3 py-2 text-left border transition-colors cursor-pointer ${
            outcomeFilter === 'error'
              ? 'bg-rose-600 text-white border-rose-600'
              : 'bg-rose-50/70 text-rose-900 border-rose-200 hover:bg-rose-100/70'
          }`}
        >
          <span className="block text-[11px] opacity-80">Falhas / Erros</span>
          <span className="font-mono font-bold text-sm tabular-nums">{counts.error}</span>
        </button>
      </div>

      {/* Filter & Ordering Controls */}
      <div className="px-4 sm:px-5 py-3 border-b border-slate-200 bg-slate-50/40 flex flex-wrap items-center gap-2 text-xs">
        <div className="relative flex-1 min-w-[200px]">
          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Procurar evento, API, webhook, IP ou erro..."
            aria-label="Pesquisar eventos em tempo real"
            className="w-full pl-8 pr-3 py-1.5 bg-white border border-slate-300 rounded-lg text-xs"
          />
        </div>

        <select
          value={apiFilter}
          onChange={(e) => setApiFilter(e.target.value)}
          aria-label="Filtrar por API"
          className="px-2.5 py-1.5 bg-white border border-slate-300 rounded-lg text-xs text-slate-700 max-w-[190px]"
        >
          <option value="all">API: Todas</option>
          {primaryApis.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>

        <select
          value={webhookFilter}
          onChange={(e) => setWebhookFilter(e.target.value)}
          aria-label="Filtrar por Webhook"
          className="px-2.5 py-1.5 bg-white border border-slate-300 rounded-lg text-xs text-slate-700 max-w-[190px]"
        >
          <option value="all">Webhook: Todos</option>
          {webhooks.map((w) => (
            <option key={w.id} value={w.id}>
              {w.name}
            </option>
          ))}
        </select>

        <select
          value={sortBy}
          onChange={(e) => setSortBy(e.target.value as EventSort)}
          aria-label="Ordenar eventos"
          className="px-2.5 py-1.5 bg-white border border-slate-300 rounded-lg text-xs text-slate-700 font-medium"
        >
          <option value="newest">Ordenar: Mais recentes</option>
          <option value="oldest">Ordenar: Mais antigos</option>
          <option value="errors">Ordenar: Erros primeiro</option>
          <option value="api">Ordenar: Por API (A–Z)</option>
          <option value="webhook">Ordenar: Por Webhook (A–Z)</option>
          <option value="slowest">Ordenar: Mais lentos</option>
        </select>

        {hasFilters && (
          <button
            type="button"
            onClick={() => {
              setSearch('');
              setKindFilter(defaultKind);
              setOutcomeFilter('all');
              setApiFilter('all');
              setWebhookFilter('all');
            }}
            className="px-2.5 py-1.5 text-xs text-slate-600 hover:text-slate-900 border border-slate-200 bg-white rounded-lg inline-flex items-center gap-1 cursor-pointer"
          >
            <X className="w-3 h-3" />
            <span>Limpar</span>
          </button>
        )}
      </div>

      {notice && (
        <div className="mx-4 sm:mx-5 mt-3 p-3 bg-blue-50 border border-blue-200 rounded-lg text-xs text-blue-900 flex items-center justify-between gap-3">
          <span>{notice}</span>
          <button type="button" onClick={() => setNotice(null)} aria-label="Fechar aviso">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Events List */}
      {visibleEvents.length === 0 ? (
        <div className="p-10 text-center space-y-2">
          <Filter className="w-6 h-6 text-slate-300 mx-auto" />
          <p className="text-sm font-medium text-slate-800">Sem eventos para mostrar ainda</p>
          <p className="text-xs text-slate-500 max-w-md mx-auto">
            {hasFilters
              ? 'Tente limpar os filtros acima para ver todos os registos.'
              : 'Quando um webhook chegar, for enviado ou uma API for chamada, aparece aqui em tempo real.'}
          </p>
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-semibold text-slate-500 uppercase tracking-wide">
                <th className="py-2.5 px-4 whitespace-nowrap">Data e Hora</th>
                <th className="py-2.5 px-3 whitespace-nowrap">Tipo / De onde veio</th>
                <th className="py-2.5 px-3 whitespace-nowrap">API que mandou / ligada</th>
                <th className="py-2.5 px-3 whitespace-nowrap">Webhook</th>
                <th className="py-2.5 px-3 whitespace-nowrap">Evento</th>
                <th className="py-2.5 px-3 whitespace-nowrap text-right">Estado / Tempo</th>
                <th className="py-2.5 px-4 whitespace-nowrap text-right">Detalhes</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {visibleEvents.map((ev) => {
                const isExpanded = expandedId === ev.id;
                const rowColor = ev.kind === 'inbound' ? ev.webhookColor : ev.apiColor;
                return (
                  <React.Fragment key={ev.id}>
                    <tr
                      className="hover:bg-slate-50/80 transition-colors align-top"
                      style={{
                        borderLeft: `3px solid ${rowColor}`,
                      }}
                    >
                      <td className="py-3 px-4 whitespace-nowrap">
                        <div className="font-mono text-slate-800 tabular-nums">
                          {formatDateTime(ev.timestamp)}
                        </div>
                        <div className="inline-flex items-center gap-1 text-[11px] text-slate-500 mt-0.5">
                          <Clock className="w-3 h-3" />
                          <span>{formatRelativeTime(ev.timestampMs)}</span>
                        </div>
                      </td>

                      <td className="py-3 px-3 min-w-[170px]">
                        <div className="inline-flex items-center gap-1.5 font-medium text-slate-900">
                          {ev.kind === 'inbound' ? (
                            <ArrowDownLeft className="w-3.5 h-3.5 text-sky-600 shrink-0" />
                          ) : ev.kind === 'delivery' ? (
                            <ArrowUpRight className="w-3.5 h-3.5 text-violet-600 shrink-0" />
                          ) : (
                            <Server className="w-3.5 h-3.5 text-blue-600 shrink-0" />
                          )}
                          <span>{ev.originLabel}</span>
                        </div>
                        <div className="text-[11px] text-slate-500 mt-0.5 break-all">{ev.originDetail}</div>
                      </td>

                      <td className="py-3 px-3 min-w-[150px]">
                        <div className="inline-flex items-center gap-1.5 font-medium text-slate-900">
                          <span
                            className="w-2.5 h-2.5 rounded-full shrink-0"
                            style={{ backgroundColor: ev.apiColor }}
                            aria-hidden="true"
                          />
                          <span className="truncate max-w-[160px]" title={ev.apiName}>
                            {ev.apiName}
                          </span>
                        </div>
                        {ev.secondaryApiName && (
                          <div className="text-[11px] text-slate-500 mt-0.5 truncate max-w-[160px]">
                            Cópia: {ev.secondaryApiName}
                          </div>
                        )}
                      </td>

                      <td className="py-3 px-3 min-w-[140px]">
                        {ev.webhookId || ev.webhookSlug ? (
                          <div>
                            <div className="inline-flex items-center gap-1.5 font-medium text-slate-800">
                              <span
                                className="w-2.5 h-2.5 rounded-sm shrink-0"
                                style={{ backgroundColor: ev.webhookColor }}
                                aria-hidden="true"
                              />
                              <span className="truncate max-w-[150px]" title={ev.webhookName}>
                                {ev.webhookName}
                              </span>
                            </div>
                            {ev.webhookSlug && (
                              <div className="text-[11px] font-mono text-slate-500 mt-0.5 truncate max-w-[150px]">
                                /{ev.webhookSlug}
                              </div>
                            )}
                          </div>
                        ) : (
                          <span className="text-slate-400">—</span>
                        )}
                      </td>

                      <td className="py-3 px-3 min-w-[140px]">
                        <div className="font-mono font-medium text-slate-900 break-all">{ev.eventName}</div>
                        <div className="text-[11px] text-slate-500 mt-0.5 line-clamp-1" title={ev.summary}>
                          {ev.summary}
                        </div>
                      </td>

                      <td className="py-3 px-3 text-right whitespace-nowrap">
                        <span
                          className="inline-flex items-center gap-1 font-semibold px-2 py-0.5 rounded-full border"
                          style={
                            ev.outcome === 'success'
                              ? {
                                  backgroundColor: hexToRgba('#10b981', 0.1),
                                  borderColor: hexToRgba('#10b981', 0.35),
                                  color: '#047857',
                                }
                              : ev.outcome === 'duplicate'
                                ? {
                                    backgroundColor: hexToRgba('#f59e0b', 0.12),
                                    borderColor: hexToRgba('#f59e0b', 0.35),
                                    color: '#b45309',
                                  }
                                : {
                                    backgroundColor: hexToRgba('#ef4444', 0.1),
                                    borderColor: hexToRgba('#ef4444', 0.35),
                                    color: '#b91c1c',
                                  }
                          }
                        >
                          {ev.outcome === 'success' ? (
                            <CheckCircle2 className="w-3 h-3" />
                          ) : (
                            <ShieldAlert className="w-3 h-3" />
                          )}
                          <span>{ev.outcomeLabel}</span>
                        </span>
                        <div className="font-mono text-[11px] text-slate-500 tabular-nums mt-1">
                          HTTP {ev.httpStatus || '—'} · {ev.latencyMs} ms
                        </div>
                      </td>

                      <td className="py-3 px-4 text-right whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => setExpandedId(isExpanded ? null : ev.id)}
                          className="px-2.5 py-1 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-md inline-flex items-center gap-1 cursor-pointer"
                        >
                          <span>{isExpanded ? 'Fechar' : 'Ver'}</span>
                          {isExpanded ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
                        </button>
                      </td>
                    </tr>

                    {isExpanded && (
                      <tr className="bg-slate-50/90">
                        <td colSpan={7} className="p-4 space-y-3">
                          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                            <div className="text-slate-700">
                              <span className="font-semibold">Resumo:</span> {ev.summary}
                            </div>
                            <div className="flex flex-wrap items-center gap-2">
                              {ev.rawDelivery && (
                                <button
                                  type="button"
                                  onClick={() => handleRetryDelivery(ev.rawDelivery!)}
                                  disabled={actionBusyId === ev.id}
                                  className="px-3 py-1.5 text-xs font-medium text-white bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:opacity-50 rounded-md inline-flex items-center gap-1 cursor-pointer"
                                >
                                  <RotateCcw className="w-3 h-3" />
                                  <span>{actionBusyId === ev.id ? 'A reenviar...' : 'Reenviar evento'}</span>
                                </button>
                              )}
                              {ev.rawInbound && (
                                <button
                                  type="button"
                                  onClick={() => handleReplayInbound(ev.rawInbound!)}
                                  disabled={actionBusyId === ev.id}
                                  className="px-3 py-1.5 text-xs font-medium text-white bg-sky-600 hover:bg-sky-700 disabled:opacity-50 rounded-md inline-flex items-center gap-1 cursor-pointer"
                                >
                                  <RotateCcw className="w-3 h-3" />
                                  <span>{actionBusyId === ev.id ? 'A reenviar...' : 'Reprocessar'}</span>
                                </button>
                              )}
                              {ev.payloadPreview !== undefined && ev.payloadPreview !== null && (
                                <button
                                  type="button"
                                  onClick={() => handleCopy(ev.id, JSON.stringify(ev.payloadPreview, null, 2))}
                                  className="px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md inline-flex items-center gap-1 cursor-pointer"
                                >
                                  {copiedId === ev.id ? <Check className="w-3 h-3 text-emerald-600" /> : <Copy className="w-3 h-3" />}
                                  <span>{copiedId === ev.id ? 'Copiado' : 'Copiar dados'}</span>
                                </button>
                              )}
                            </div>
                          </div>

                          <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
                            {ev.safeHeaders && Object.keys(ev.safeHeaders).length > 0 && (
                              <div className="space-y-1">
                                <div className="text-[11px] font-semibold text-slate-600">
                                  Cabeçalhos seguros (chaves ocultas)
                                </div>
                                <pre className="p-2.5 bg-[#0F172A] text-slate-100 rounded-lg text-[11px] font-mono overflow-x-auto max-h-48">
                                  {JSON.stringify(ev.safeHeaders, null, 2)}
                                </pre>
                              </div>
                            )}

                            {ev.payloadPreview !== undefined && ev.payloadPreview !== null && (
                              <div className="space-y-1">
                                <div className="text-[11px] font-semibold text-slate-600">
                                  Dados enviados / recebidos (JSON)
                                </div>
                                <pre className="p-2.5 bg-[#0F172A] text-slate-100 rounded-lg text-[11px] font-mono overflow-x-auto max-h-48">
                                  {JSON.stringify(ev.payloadPreview, null, 2)}
                                </pre>
                              </div>
                            )}

                            {ev.responsePreview && (
                              <div className="space-y-1 lg:col-span-2">
                                <div className="text-[11px] font-semibold text-slate-600">Resposta do servidor</div>
                                <pre className="p-2.5 bg-white border border-slate-200 text-slate-800 rounded-lg text-[11px] font-mono overflow-x-auto max-h-36">
                                  {ev.responsePreview}
                                </pre>
                              </div>
                            )}
                          </div>
                        </td>
                      </tr>
                    )}
                  </React.Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
};
