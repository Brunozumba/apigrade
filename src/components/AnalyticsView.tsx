import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  BarChart3,
  Calendar,
  Clock,
  Download,
  RefreshCw,
  Search,
  Server,
  Webhook,
  Zap,
} from 'lucide-react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { apiRequest } from '../lib/apiClient';
import { useI18n } from '../lib/i18n';

type AnalyticsRange = '24h' | '7d' | '30d' | 'all';
type ActivityFilter = 'all' | 'api_request' | 'webhook_inbound' | 'webhook_delivery' | 'errors';

interface AnalyticsResponse {
  range: AnalyticsRange;
  dateFrom: string | null;
  dateTo: string | null;
  generatedAt: string;
  summary: {
    totalOps: number;
    successRate: number;
    apiRequestsTotal: number;
    apiRequestsOk: number;
    apiRequestsFailed: number;
    inboundTotal: number;
    inboundAccepted: number;
    inboundDeduplicated: number;
    inboundRejected: number;
    deliveriesTotal: number;
    deliveriesOk: number;
    deliveriesRetrying: number;
    deliveriesDlq: number;
    retryAttemptsTotal: number;
    avgLatencyMs: number;
    p50LatencyMs: number;
    p95LatencyMs: number;
    maxLatencyMs: number;
    peakHour: { hour: string; total: number } | null;
  };
  timeline: Array<{
    label: string;
    sortKey: number;
    requests: number;
    inbound: number;
    delivered: number;
    failed: number;
  }>;
  hourlyDistribution: Array<{
    hour: string;
    hourNum: number;
    requests: number;
    events: number;
    failed: number;
    total: number;
  }>;
  statusBreakdown: Array<{ label: string; code: string; count: number }>;
  byApi: Array<{
    id: string;
    name: string;
    origin: 'managed' | 'external';
    accentColor: string | null;
    requests: number;
    success: number;
    failed: number;
    successRate: number;
    avgLatencyMs: number;
    lastAt: string | null;
  }>;
  byWebhook: Array<{
    id: string;
    name: string;
    direction: 'inbound' | 'outbound';
    accentColor: string | null;
    received: number;
    delivered: number;
    failed: number;
    total: number;
    successRate: number;
    avgLatencyMs: number;
    lastAt: string | null;
  }>;
  byEvent: Array<{
    eventName: string;
    total: number;
    delivered: number;
    failed: number;
    lastAt: string;
  }>;
  recentActivity: Array<{
    id: string;
    kind: 'api_request' | 'webhook_inbound' | 'webhook_delivery';
    timestamp: string;
    sourceName: string;
    accentColor: string | null;
    detail: string;
    httpStatus: number;
    latencyMs: number;
    outcome: string;
    errorMessage: string | null;
  }>;
}

const STATUS_BAR_COLORS: Record<string, string> = {
  '2xx': '#059669',
  '3xx': '#0284c7',
  '4xx': '#d97706',
  '5xx': '#dc2626',
  erro: '#64748b',
};

function formatDateTime(iso: string | null | undefined, locale: string): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (!Number.isFinite(d.getTime())) return '—';
  return d.toLocaleString(locale === 'en' ? 'en-GB' : 'pt-PT', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

function csvCell(value: string | number | null | undefined): string {
  const s = String(value ?? '');
  if (s.includes(',') || s.includes('"') || s.includes('\n')) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

export const AnalyticsView: React.FC = () => {
  const { locale, t } = useI18n();
  const [range, setRange] = useState<AnalyticsRange>('7d');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [data, setData] = useState<AnalyticsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [detailTab, setDetailTab] = useState<'apis' | 'webhooks' | 'events'>('apis');
  const [activityFilter, setActivityFilter] = useState<ActivityFilter>('all');
  const [search, setSearch] = useState('');

  const loadAnalytics = useCallback(
    async (opts: { silent?: boolean; targetRange?: AnalyticsRange; from?: string; to?: string } = {}) => {
      const activeRange = opts.targetRange ?? range;
      const fromVal = opts.from !== undefined ? opts.from : dateFrom;
      const toVal = opts.to !== undefined ? opts.to : dateTo;
      if (opts.silent) setRefreshing(true);
      else setLoading(true);
      setError(null);
      try {
        const params = new URLSearchParams({ range: activeRange });
        if (fromVal) params.set('dateFrom', fromVal);
        if (toVal) params.set('dateTo', toVal);
        const res = await apiRequest<AnalyticsResponse>(`/api/analytics?${params.toString()}`);
        setData(res);
      } catch (err) {
        setError(
          err instanceof Error
            ? err.message
            : t('Não foi possível carregar as estatísticas.', 'Failed to load analytics.')
        );
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [range, dateFrom, dateTo, t]
  );

  useEffect(() => {
    void loadAnalytics();
  }, [loadAnalytics]);

  const filteredActivity = useMemo(() => {
    const list = data?.recentActivity ?? [];
    const q = search.trim().toLowerCase();
    return list.filter((item) => {
      if (activityFilter === 'errors') {
        const isErr =
          item.outcome === 'error' ||
          item.outcome === 'rejected' ||
          item.outcome === 'dead_letter' ||
          item.outcome === 'retrying' ||
          item.httpStatus >= 400 ||
          item.httpStatus === 0;
        if (!isErr) return false;
      } else if (activityFilter !== 'all' && item.kind !== activityFilter) {
        return false;
      }
      if (!q) return true;
      return (
        item.sourceName.toLowerCase().includes(q) ||
        item.detail.toLowerCase().includes(q) ||
        item.outcome.toLowerCase().includes(q) ||
        (item.errorMessage ?? '').toLowerCase().includes(q) ||
        String(item.httpStatus).includes(q)
      );
    });
  }, [data, activityFilter, search]);

  const handleExportCsv = () => {
    if (!filteredActivity.length) return;
    const header = [
      'Data e Hora',
      'Tipo',
      'Origem',
      'Detalhe',
      'HTTP',
      'Latência (ms)',
      'Estado',
      'Erro',
    ];
    const rows = filteredActivity.map((item) => {
      const kindLabel =
        item.kind === 'api_request'
          ? 'Pedido API'
          : item.kind === 'webhook_inbound'
          ? 'Webhook Recebido'
          : 'Entrega Webhook';
      return [
        formatDateTime(item.timestamp, locale),
        kindLabel,
        item.sourceName,
        item.detail,
        item.httpStatus,
        item.latencyMs,
        item.outcome,
        item.errorMessage ?? '',
      ]
        .map(csvCell)
        .join(',');
    });
    const csv = [header.join(','), ...rows].join('\n');
    const blob = new Blob([`\uFEFF${csv}`], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `apigrade-estatisticas-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleClearDates = () => {
    setDateFrom('');
    setDateTo('');
  };

  const summary = data?.summary;
  const hasAnyOps = (summary?.totalOps ?? 0) > 0;

  return (
    <div className="space-y-6">
      {/* Header & Real Time Window Controls */}
      <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold text-slate-900 flex items-center gap-2">
            <BarChart3 className="w-5 h-5 text-slate-700" />
            <span>{t('Estatísticas Reais & Histórico Detalhado', 'Real Statistics & Detailed History')}</span>
          </h2>
          <p className="text-xs text-slate-500 mt-1">
            {t(
              'Métricas reais separadas por pedidos API, eventos recebidos, entregas de webhook, repetições, latência e horários.',
              'Real metrics separated by API requests, inbound events, webhook deliveries, retries, latency, and timestamps.'
            )}
            {data?.generatedAt && (
              <span className="ml-2 text-slate-400">
                · {t('Actualizado em', 'Updated at')} {formatDateTime(data.generatedAt, locale)}
              </span>
            )}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-lg border border-slate-300 bg-white p-0.5 text-xs">
            {(
              [
                { id: '24h', label: t('24h', '24h') },
                { id: '7d', label: t('7 dias', '7 days') },
                { id: '30d', label: t('30 dias', '30 days') },
                { id: 'all', label: t('Tudo', 'All') },
              ] as const
            ).map((opt) => {
              const active = !dateFrom && !dateTo && range === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => {
                    setDateFrom('');
                    setDateTo('');
                    setRange(opt.id);
                  }}
                  className={`px-3 py-1.5 rounded-md font-medium transition-colors cursor-pointer ${
                    active ? 'bg-[#0F172A] text-white' : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>

          <button
            type="button"
            onClick={() => void loadAnalytics({ silent: true })}
            disabled={refreshing || loading}
            className="px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 disabled:opacity-60 rounded-lg flex items-center gap-1.5 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
            <span>{refreshing ? t('A actualizar...', 'Refreshing...') : t('Actualizar', 'Refresh')}</span>
          </button>

          <button
            type="button"
            onClick={handleExportCsv}
            disabled={!filteredActivity.length}
            className="px-3.5 py-2 text-xs font-medium text-white bg-[#0F172A] hover:bg-slate-800 disabled:opacity-50 rounded-lg flex items-center gap-1.5 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            <span>{t('Exportar CSV', 'Export CSV')}</span>
          </button>
        </div>
      </div>

      {/* Custom Date Range Filter */}
      <div className="bg-white border border-slate-200 rounded-xl p-3.5 flex flex-wrap items-center gap-3 text-xs">
        <div className="flex items-center gap-1.5 font-medium text-slate-700">
          <Calendar className="w-3.5 h-3.5 text-slate-500" />
          <span>{t('Filtrar por data:', 'Filter by date:')}</span>
        </div>
        <label className="flex items-center gap-1.5 text-slate-600">
          <span>{t('De', 'From')}</span>
          <input
            type="date"
            value={dateFrom}
            onChange={(e) => setDateFrom(e.target.value)}
            className="px-2.5 py-1 border border-slate-300 rounded-md bg-white text-slate-800"
          />
        </label>
        <label className="flex items-center gap-1.5 text-slate-600">
          <span>{t('Até', 'To')}</span>
          <input
            type="date"
            value={dateTo}
            onChange={(e) => setDateTo(e.target.value)}
            className="px-2.5 py-1 border border-slate-300 rounded-md bg-white text-slate-800"
          />
        </label>
        {(dateFrom || dateTo) && (
          <button
            type="button"
            onClick={handleClearDates}
            className="px-2.5 py-1 text-slate-600 hover:text-slate-900 border border-slate-300 rounded-md bg-slate-50 cursor-pointer"
          >
            {t('Limpar datas', 'Clear dates')}
          </button>
        )}
        <span className="ml-auto text-slate-500 tabular-nums">
          {t('Total de registos no período:', 'Total records in period:')}{' '}
          <strong className="text-slate-900">{summary?.totalOps ?? 0}</strong>
        </span>
      </div>

      {error && (
        <div className="p-3.5 bg-red-50 border border-red-200 rounded-xl text-xs text-red-800">
          {error}
        </div>
      )}

      {loading && !data ? (
        <div className="bg-white border border-slate-200 rounded-2xl p-12 text-center text-sm text-slate-500">
          {t('A calcular estatísticas reais...', 'Computing real analytics...')}
        </div>
      ) : (
        <>
          {/* Separated Real KPI Cards */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3.5">
            <div className="bg-white border border-slate-200 rounded-xl p-4">
              <div className="flex items-center justify-between text-xs text-slate-500">
                <span>{t('Pedidos API', 'API Requests')}</span>
                <Server className="w-3.5 h-3.5 text-slate-400" />
              </div>
              <div className="text-2xl font-bold text-slate-900 mt-1 tabular-nums">
                {summary?.apiRequestsTotal ?? 0}
              </div>
              <div className="text-[11px] text-slate-500 mt-1 tabular-nums">
                <span className="text-emerald-700 font-medium">{summary?.apiRequestsOk ?? 0} OK</span>
                {' · '}
                <span className="text-red-700 font-medium">{summary?.apiRequestsFailed ?? 0} {t('erro(s)', 'err')}</span>
              </div>
            </div>

            <div className="bg-white border border-slate-200 rounded-xl p-4">
              <div className="flex items-center justify-between text-xs text-slate-500">
                <span>{t('Eventos Recebidos', 'Inbound Events')}</span>
                <Zap className="w-3.5 h-3.5 text-slate-400" />
              </div>
              <div className="text-2xl font-bold text-slate-900 mt-1 tabular-nums">
                {summary?.inboundTotal ?? 0}
              </div>
              <div className="text-[11px] text-slate-500 mt-1 tabular-nums">
                <span className="text-emerald-700 font-medium">{summary?.inboundAccepted ?? 0} {t('aceites', 'ok')}</span>
                {' · '}
                <span>{summary?.inboundDeduplicated ?? 0} dup</span>
                {' · '}
                <span className="text-red-700">{summary?.inboundRejected ?? 0} rej</span>
              </div>
            </div>

            <div className="bg-white border border-slate-200 rounded-xl p-4">
              <div className="flex items-center justify-between text-xs text-slate-500">
                <span>{t('Entregas Webhook', 'Webhook Deliveries')}</span>
                <Webhook className="w-3.5 h-3.5 text-slate-400" />
              </div>
              <div className="text-2xl font-bold text-slate-900 mt-1 tabular-nums">
                {summary?.deliveriesTotal ?? 0}
              </div>
              <div className="text-[11px] text-slate-500 mt-1 tabular-nums">
                <span className="text-emerald-700 font-medium">{summary?.deliveriesOk ?? 0} OK</span>
                {' · '}
                <span className="text-amber-700">{summary?.retryAttemptsTotal ?? 0} retries</span>
                {' · '}
                <span className="text-red-700">{summary?.deliveriesDlq ?? 0} DLQ</span>
              </div>
            </div>

            <div className="bg-white border border-slate-200 rounded-xl p-4">
              <div className="flex items-center justify-between text-xs text-slate-500">
                <span>{t('Taxa de Sucesso Real', 'Real Success Rate')}</span>
                <Activity className="w-3.5 h-3.5 text-slate-400" />
              </div>
              <div className="text-2xl font-bold text-slate-900 mt-1 tabular-nums">
                {hasAnyOps ? `${summary?.successRate ?? 0}%` : '—'}
              </div>
              <div className="text-[11px] text-slate-500 mt-1 tabular-nums">
                {summary?.peakHour
                  ? `${t('Pico:', 'Peak:')} ${summary.peakHour.hour} (${summary.peakHour.total})`
                  : t('Sem pico registado', 'No peak yet')}
              </div>
            </div>

            <div className="bg-white border border-slate-200 rounded-xl p-4">
              <div className="flex items-center justify-between text-xs text-slate-500">
                <span>{t('Latência (Rapidez)', 'Latency (Speed)')}</span>
                <Clock className="w-3.5 h-3.5 text-slate-400" />
              </div>
              <div className="text-2xl font-bold text-slate-900 mt-1 tabular-nums">
                {hasAnyOps ? `${summary?.avgLatencyMs ?? 0} ms` : '—'}
              </div>
              <div className="text-[11px] text-slate-500 mt-1 tabular-nums">
                p50: {summary?.p50LatencyMs ?? 0} · p95: {summary?.p95LatencyMs ?? 0} · máx: {summary?.maxLatencyMs ?? 0}
              </div>
            </div>
          </div>

          {/* Charts Row 1: Timeline + HTTP Status */}
          <div className="grid grid-cols-1 xl:grid-cols-3 gap-4">
            <div className="xl:col-span-2 bg-white border border-slate-200 rounded-xl p-5">
              <div className="flex items-center justify-between mb-4">
                <div>
                  <h3 className="text-sm font-semibold text-slate-900">
                    {range === '24h' && !dateFrom && !dateTo
                      ? t('Evolução Hora a Hora (Últimas 24h)', 'Hour-by-Hour Trend (Last 24h)')
                      : t('Evolução por Data', 'Trend by Date')}
                  </h3>
                  <p className="text-[11px] text-slate-500">
                    {t(
                      'Contagem real de pedidos API, eventos recebidos, entregas OK e falhas.',
                      'Real count of API requests, inbound events, successful deliveries, and failures.'
                    )}
                  </p>
                </div>
              </div>
              <div className="h-[260px]">
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={data?.timeline ?? []}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                    <XAxis dataKey="label" tick={{ fontSize: 11, fill: '#64748b' }} />
                    <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: '#64748b' }} />
                    <Tooltip
                      contentStyle={{
                        borderRadius: '10px',
                        border: '1px solid #cbd5e1',
                        fontSize: '12px',
                      }}
                    />
                    <Area
                      type="monotone"
                      dataKey="requests"
                      name={t('Pedidos API', 'API Requests')}
                      stroke="#1d4ed8"
                      fill="#dbeafe"
                      strokeWidth={2}
                    />
                    <Area
                      type="monotone"
                      dataKey="delivered"
                      name={t('Entregas OK', 'Delivered OK')}
                      stroke="#059669"
                      fill="#d1fae5"
                      strokeWidth={2}
                    />
                    <Area
                      type="monotone"
                      dataKey="inbound"
                      name={t('Recebidos', 'Inbound')}
                      stroke="#7c3aed"
                      fill="#ede9fe"
                      strokeWidth={2}
                    />
                    <Area
                      type="monotone"
                      dataKey="failed"
                      name={t('Falhas', 'Failed')}
                      stroke="#dc2626"
                      fill="#fee2e2"
                      strokeWidth={2}
                    />
                  </AreaChart>
                </ResponsiveContainer>
              </div>
            </div>

            <div className="bg-white border border-slate-200 rounded-xl p-5">
              <div className="mb-4">
                <h3 className="text-sm font-semibold text-slate-900">
                  {t('Respostas HTTP', 'HTTP Responses')}
                </h3>
                <p className="text-[11px] text-slate-500">
                  {t('Distribuição real por código de resposta.', 'Real distribution by status code.')}
                </p>
              </div>
              <div className="h-[190px]">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={data?.statusBreakdown ?? []} layout="vertical">
                    <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" horizontal={false} />
                    <XAxis type="number" allowDecimals={false} tick={{ fontSize: 11, fill: '#64748b' }} />
                    <YAxis
                      type="category"
                      dataKey="label"
                      width={100}
                      tick={{ fontSize: 11, fill: '#475569' }}
                    />
                    <Tooltip
                      contentStyle={{
                        borderRadius: '10px',
                        border: '1px solid #cbd5e1',
                        fontSize: '12px',
                      }}
                    />
                    <Bar dataKey="count" name={t('Total', 'Count')} radius={[0, 6, 6, 0]}>
                      {(data?.statusBreakdown ?? []).map((entry) => (
                        <Cell key={entry.code} fill={STATUS_BAR_COLORS[entry.code] ?? '#64748b'} />
                      ))}
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              </div>
              <div className="mt-3 pt-3 border-t border-slate-100 grid grid-cols-2 gap-2 text-[11px] text-slate-600">
                {(data?.statusBreakdown ?? []).map((s) => (
                  <div key={s.code} className="flex items-center justify-between">
                    <span className="flex items-center gap-1.5">
                      <span
                        className="w-2 h-2 rounded-full"
                        style={{ backgroundColor: STATUS_BAR_COLORS[s.code] ?? '#64748b' }}
                      />
                      <span>{s.code}</span>
                    </span>
                    <strong className="text-slate-900 tabular-nums">{s.count}</strong>
                  </div>
                ))}
              </div>
            </div>
          </div>

          {/* Chart Row 2: Hourly Usage Distribution (00h–23h) */}
          <div className="bg-white border border-slate-200 rounded-xl p-5">
            <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
              <div>
                <h3 className="text-sm font-semibold text-slate-900">
                  {t('Movimento por Hora do Dia (00h – 23h)', 'Activity by Hour of Day (00h – 23h)')}
                </h3>
                <p className="text-[11px] text-slate-500">
                  {t(
                    'Identifica exactamente a que horas do dia as suas APIs e webhooks têm mais actividade ou falhas.',
                    'Shows the exact hours of the day your APIs and webhooks receive the most traffic or failures.'
                  )}
                </p>
              </div>
              {summary?.peakHour && (
                <span className="px-2.5 py-1 text-[11px] font-medium bg-slate-100 text-slate-800 rounded-lg tabular-nums">
                  {t('Hora mais activa:', 'Busiest hour:')} {summary.peakHour.hour} ({summary.peakHour.total}{' '}
                  {t('registos', 'records')})
                </span>
              )}
            </div>
            <div className="h-[210px]">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={data?.hourlyDistribution ?? []}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                  <XAxis dataKey="hour" tick={{ fontSize: 10, fill: '#64748b' }} />
                  <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: '#64748b' }} />
                  <Tooltip
                    contentStyle={{
                      borderRadius: '10px',
                      border: '1px solid #cbd5e1',
                      fontSize: '12px',
                    }}
                  />
                  <Bar dataKey="requests" name={t('Pedidos API', 'API Requests')} stackId="a" fill="#1d4ed8" />
                  <Bar dataKey="events" name={t('Webhooks / Eventos', 'Webhooks / Events')} stackId="a" fill="#059669" />
                  <Bar dataKey="failed" name={t('Falhas', 'Failed')} stackId="a" fill="#dc2626" radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>

          {/* Performance Breakdown Tabs: APIs / Webhooks / Events */}
          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
              <h3 className="text-sm font-semibold text-slate-900">
                {t('Desempenho por Recurso', 'Performance by Resource')}
              </h3>
              <div className="inline-flex rounded-lg border border-slate-300 bg-slate-50 p-0.5 text-xs">
                {(
                  [
                    { id: 'apis', label: `${t('APIs', 'APIs')} (${data?.byApi.length ?? 0})` },
                    { id: 'webhooks', label: `${t('Webhooks', 'Webhooks')} (${data?.byWebhook.length ?? 0})` },
                    { id: 'events', label: `${t('Eventos', 'Events')} (${data?.byEvent.length ?? 0})` },
                  ] as const
                ).map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setDetailTab(tab.id)}
                    className={`px-3 py-1 rounded-md font-medium transition-colors cursor-pointer ${
                      detailTab === tab.id ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="overflow-x-auto">
              {detailTab === 'apis' && (
                <table className="w-full text-left text-xs border-collapse">
                  <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                    <tr>
                      <th className="py-2.5 px-4 font-semibold">{t('API', 'API')}</th>
                      <th className="py-2.5 px-4 font-semibold">{t('Origem', 'Origin')}</th>
                      <th className="py-2.5 px-4 font-semibold text-right">{t('Pedidos', 'Requests')}</th>
                      <th className="py-2.5 px-4 font-semibold text-right">{t('OK', 'OK')}</th>
                      <th className="py-2.5 px-4 font-semibold text-right">{t('Falhas', 'Errors')}</th>
                      <th className="py-2.5 px-4 font-semibold text-right">{t('Sucesso', 'Rate')}</th>
                      <th className="py-2.5 px-4 font-semibold text-right">{t('Latência Média', 'Avg Latency')}</th>
                      <th className="py-2.5 px-4 font-semibold">{t('Última Data / Hora', 'Last Date / Time')}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {(data?.byApi ?? []).length === 0 ? (
                      <tr>
                        <td colSpan={8} className="py-8 text-center text-slate-500">
                          {t('Nenhuma API registada.', 'No APIs registered.')}
                        </td>
                      </tr>
                    ) : (
                      (data?.byApi ?? []).map((api) => (
                        <tr key={api.id} className="hover:bg-slate-50/70">
                          <td className="py-2.5 px-4 font-medium text-slate-900">
                            <span className="inline-flex items-center gap-2">
                              <span
                                className="w-2.5 h-2.5 rounded-full shrink-0"
                                style={{
                                  backgroundColor:
                                    api.accentColor || (api.origin === 'managed' ? '#059669' : '#7c3aed'),
                                }}
                              />
                              <span>{api.name}</span>
                            </span>
                          </td>
                          <td className="py-2.5 px-4 text-slate-600">
                            {api.origin === 'managed' ? t('ApiGrade', 'ApiGrade') : t('Outro app', 'External')}
                          </td>
                          <td className="py-2.5 px-4 text-right tabular-nums font-medium">{api.requests}</td>
                          <td className="py-2.5 px-4 text-right tabular-nums text-emerald-700">{api.success}</td>
                          <td className="py-2.5 px-4 text-right tabular-nums text-red-700">{api.failed}</td>
                          <td className="py-2.5 px-4 text-right tabular-nums">
                            {api.requests > 0 ? `${api.successRate}%` : '—'}
                          </td>
                          <td className="py-2.5 px-4 text-right tabular-nums">
                            {api.requests > 0 ? `${api.avgLatencyMs} ms` : '—'}
                          </td>
                          <td className="py-2.5 px-4 text-slate-500 tabular-nums whitespace-nowrap">
                            {formatDateTime(api.lastAt, locale)}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              )}

              {detailTab === 'webhooks' && (
                <table className="w-full text-left text-xs border-collapse">
                  <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                    <tr>
                      <th className="py-2.5 px-4 font-semibold">{t('Webhook', 'Webhook')}</th>
                      <th className="py-2.5 px-4 font-semibold">{t('Tipo', 'Direction')}</th>
                      <th className="py-2.5 px-4 font-semibold text-right">{t('Recebidos', 'Inbound')}</th>
                      <th className="py-2.5 px-4 font-semibold text-right">{t('Entregues', 'Delivered')}</th>
                      <th className="py-2.5 px-4 font-semibold text-right">{t('Falhas', 'Failed')}</th>
                      <th className="py-2.5 px-4 font-semibold text-right">{t('Sucesso', 'Rate')}</th>
                      <th className="py-2.5 px-4 font-semibold text-right">{t('Latência Média', 'Avg Latency')}</th>
                      <th className="py-2.5 px-4 font-semibold">{t('Última Data / Hora', 'Last Date / Time')}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {(data?.byWebhook ?? []).length === 0 ? (
                      <tr>
                        <td colSpan={8} className="py-8 text-center text-slate-500">
                          {t('Nenhum webhook registado.', 'No webhooks registered.')}
                        </td>
                      </tr>
                    ) : (
                      (data?.byWebhook ?? []).map((wh) => (
                        <tr key={wh.id} className="hover:bg-slate-50/70">
                          <td className="py-2.5 px-4 font-medium text-slate-900">
                            <span className="inline-flex items-center gap-2">
                              <span
                                className="w-2.5 h-2.5 rounded-full shrink-0"
                                style={{
                                  backgroundColor:
                                    wh.accentColor || (wh.direction === 'inbound' ? '#059669' : '#7c3aed'),
                                }}
                              />
                              <span>{wh.name}</span>
                            </span>
                          </td>
                          <td className="py-2.5 px-4 text-slate-600">
                            {wh.direction === 'inbound' ? t('Recepção', 'Inbound') : t('Saída', 'Outbound')}
                          </td>
                          <td className="py-2.5 px-4 text-right tabular-nums">{wh.received}</td>
                          <td className="py-2.5 px-4 text-right tabular-nums text-emerald-700">{wh.delivered}</td>
                          <td className="py-2.5 px-4 text-right tabular-nums text-red-700">{wh.failed}</td>
                          <td className="py-2.5 px-4 text-right tabular-nums">
                            {wh.total > 0 ? `${wh.successRate}%` : '—'}
                          </td>
                          <td className="py-2.5 px-4 text-right tabular-nums">
                            {wh.avgLatencyMs > 0 ? `${wh.avgLatencyMs} ms` : '—'}
                          </td>
                          <td className="py-2.5 px-4 text-slate-500 tabular-nums whitespace-nowrap">
                            {formatDateTime(wh.lastAt, locale)}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              )}

              {detailTab === 'events' && (
                <table className="w-full text-left text-xs border-collapse">
                  <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                    <tr>
                      <th className="py-2.5 px-4 font-semibold">{t('Evento', 'Event')}</th>
                      <th className="py-2.5 px-4 font-semibold text-right">{t('Total', 'Total')}</th>
                      <th className="py-2.5 px-4 font-semibold text-right">{t('OK', 'OK')}</th>
                      <th className="py-2.5 px-4 font-semibold text-right">{t('Falhas', 'Failed')}</th>
                      <th className="py-2.5 px-4 font-semibold">{t('Última Data / Hora', 'Last Date / Time')}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {(data?.byEvent ?? []).length === 0 ? (
                      <tr>
                        <td colSpan={5} className="py-8 text-center text-slate-500">
                          {t('Nenhum evento registado neste período.', 'No events recorded in this period.')}
                        </td>
                      </tr>
                    ) : (
                      (data?.byEvent ?? []).map((evt) => (
                        <tr key={evt.eventName} className="hover:bg-slate-50/70">
                          <td className="py-2.5 px-4 font-mono text-slate-900">{evt.eventName}</td>
                          <td className="py-2.5 px-4 text-right tabular-nums font-medium">{evt.total}</td>
                          <td className="py-2.5 px-4 text-right tabular-nums text-emerald-700">{evt.delivered}</td>
                          <td className="py-2.5 px-4 text-right tabular-nums text-red-700">{evt.failed}</td>
                          <td className="py-2.5 px-4 text-slate-500 tabular-nums whitespace-nowrap">
                            {formatDateTime(evt.lastAt, locale)}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              )}
            </div>
          </div>

          {/* Chronological Detailed History with Date & Time */}
          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
              <div>
                <h3 className="text-sm font-semibold text-slate-900">
                  {t('Histórico Detalhado (Data e Hora)', 'Detailed History (Date & Time)')}
                </h3>
                <p className="text-[11px] text-slate-500">
                  {t(
                    'Todos os pedidos de API, eventos recebidos e entregas de webhook com data, hora exacta, estado e latência.',
                    'All API requests, inbound events, and webhook deliveries with exact date, time, status, and latency.'
                  )}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder={t('Pesquisar API, evento, HTTP...', 'Search API, event, HTTP...')}
                    className="pl-8 pr-3 py-1.5 text-xs border border-slate-300 rounded-lg bg-white text-slate-800 w-52"
                  />
                </div>
                <select
                  value={activityFilter}
                  onChange={(e) => setActivityFilter(e.target.value as ActivityFilter)}
                  className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white text-slate-800"
                >
                  <option value="all">{t('Todos os tipos', 'All types')}</option>
                  <option value="api_request">{t('Pedidos API', 'API Requests')}</option>
                  <option value="webhook_inbound">{t('Webhooks Recebidos', 'Inbound Webhooks')}</option>
                  <option value="webhook_delivery">{t('Entregas Webhook', 'Webhook Deliveries')}</option>
                  <option value="errors">{t('Apenas erros / falhas', 'Errors / failures only')}</option>
                </select>
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs border-collapse">
                <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                  <tr>
                    <th className="py-2.5 px-4 font-semibold">{t('Data e Hora', 'Date & Time')}</th>
                    <th className="py-2.5 px-4 font-semibold">{t('Tipo', 'Type')}</th>
                    <th className="py-2.5 px-4 font-semibold">{t('Origem / Nome', 'Source / Name')}</th>
                    <th className="py-2.5 px-4 font-semibold">{t('Caminho / Evento', 'Path / Event')}</th>
                    <th className="py-2.5 px-4 font-semibold text-right">{t('HTTP', 'HTTP')}</th>
                    <th className="py-2.5 px-4 font-semibold text-right">{t('Latência', 'Latency')}</th>
                    <th className="py-2.5 px-4 font-semibold">{t('Estado', 'Status')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredActivity.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="py-10 text-center text-slate-500">
                        {t(
                          'Sem registos encontrados para o período e filtro seleccionados.',
                          'No records found for the selected period and filter.'
                        )}
                      </td>
                    </tr>
                  ) : (
                    filteredActivity.map((item) => {
                      const isOk =
                        item.outcome === 'ok' ||
                        item.outcome === 'accepted' ||
                        item.outcome === 'delivered';
                      const isWarn =
                        item.outcome === 'deduplicated' || item.outcome === 'retrying';
                      const typeLabel =
                        item.kind === 'api_request'
                          ? t('Pedido API', 'API Request')
                          : item.kind === 'webhook_inbound'
                          ? t('Recebido', 'Inbound')
                          : t('Entrega WH', 'WH Delivery');
                      return (
                        <tr key={`${item.kind}-${item.id}`} className="hover:bg-slate-50/70">
                          <td className="py-2.5 px-4 font-mono text-[11px] text-slate-600 whitespace-nowrap tabular-nums">
                            {formatDateTime(item.timestamp, locale)}
                          </td>
                          <td className="py-2.5 px-4 text-slate-700 whitespace-nowrap">{typeLabel}</td>
                          <td className="py-2.5 px-4 font-medium text-slate-900">
                            <span className="inline-flex items-center gap-1.5">
                              {item.accentColor && (
                                <span
                                  className="w-2 h-2 rounded-full shrink-0"
                                  style={{ backgroundColor: item.accentColor }}
                                />
                              )}
                              <span className="truncate max-w-[180px]">{item.sourceName}</span>
                            </span>
                          </td>
                          <td className="py-2.5 px-4 font-mono text-[11px] text-slate-700">
                            <div className="truncate max-w-[260px]" title={item.detail}>
                              {item.detail}
                            </div>
                            {item.errorMessage && (
                              <div className="text-red-600 font-sans truncate max-w-[260px]" title={item.errorMessage}>
                                {item.errorMessage}
                              </div>
                            )}
                          </td>
                          <td className="py-2.5 px-4 text-right tabular-nums font-mono text-[11px]">
                            {item.httpStatus > 0 ? item.httpStatus : 'ERR'}
                          </td>
                          <td className="py-2.5 px-4 text-right tabular-nums text-slate-600 whitespace-nowrap">
                            {item.latencyMs} ms
                          </td>
                          <td className="py-2.5 px-4 whitespace-nowrap">
                            <span
                              className={`inline-block px-2 py-0.5 rounded text-[11px] font-medium ${
                                isOk
                                  ? 'bg-emerald-50 text-emerald-700'
                                  : isWarn
                                  ? 'bg-amber-50 text-amber-700'
                                  : 'bg-red-50 text-red-700'
                              }`}
                            >
                              {item.outcome}
                            </span>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}
    </div>
  );
};
