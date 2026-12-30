import React, { useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  Check,
  CheckCircle2,
  Copy,
  Layers,
  Play,
  Plus,
  RefreshCw,
  Send,
  Server,
  ShieldCheck,
  Webhook,
  X,
  XCircle,
  Zap,
} from 'lucide-react';
import type {
  ConformityTestReport,
  DashboardMetrics,
  OnboardingProvisionBundle,
  PrimaryApiPublic,
  SecondaryApiPublic,
  WebhookPublic,
  WorkspaceBaseUrls,
} from '../shared/types';
import { apiRequest, ApiError } from '../lib/apiClient';
import { GeneratedBaseUrlsBar } from './GeneratedBaseUrlsBar';

interface OverviewProps {
  metrics: DashboardMetrics | null;
  primaryApis?: PrimaryApiPublic[];
  secondaryApis: SecondaryApiPublic[];
  webhooks?: WebhookPublic[];
  baseUrls: WorkspaceBaseUrls;
  onboardingBundle?: OnboardingProvisionBundle | null;
  onDismissOnboarding?: () => void;
  loading: boolean;
  onRefresh: () => void;
  onNavigate: (tab: string) => void;
}

interface QuickTestResponse {
  ok: boolean;
  testedAt: string;
  primary: { id: string; name: string; report: ConformityTestReport } | null;
  secondary: { id: string; name: string; report: ConformityTestReport } | null;
  webhook: { id: string; name: string; report: ConformityTestReport } | null;
}

export const DashboardOverview: React.FC<OverviewProps> = ({
  metrics,
  primaryApis = [],
  secondaryApis,
  webhooks = [],
  baseUrls,
  onboardingBundle = null,
  onDismissOnboarding,
  loading,
  onRefresh,
  onNavigate,
}) => {
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [quickTesting, setQuickTesting] = useState(false);
  const [quickTestResult, setQuickTestResult] = useState<QuickTestResponse | null>(null);
  const [quickTestError, setQuickTestError] = useState<string | null>(null);

  const copyText = (id: string, value: string) => {
    void navigator.clipboard.writeText(value);
    setCopiedKey(id);
    setTimeout(() => setCopiedKey(null), 1800);
  };

  const handleQuickTest = async () => {
    setQuickTesting(true);
    setQuickTestError(null);
    try {
      const res = await apiRequest<QuickTestResponse>('/api/workspace/quick-test', { method: 'POST' });
      setQuickTestResult(res);
      onRefresh();
    } catch (err) {
      setQuickTestError(err instanceof ApiError ? err.message : 'Não foi possível executar o teste rápido.');
    } finally {
      setQuickTesting(false);
    }
  };

  if (loading && !metrics) {
    return (
      <div className="space-y-6">
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          {[1, 2, 3, 4].map((i) => (
            <div key={i} className="h-24 bg-white border border-slate-200 rounded-xl animate-pulse" />
          ))}
        </div>
        <div className="h-72 bg-white border border-slate-200 rounded-xl animate-pulse" />
      </div>
    );
  }

  const m = metrics ?? {
    totalPrimaryApis: primaryApis.length,
    totalSecondaryApis: secondaryApis.length,
    totalWebhooks: webhooks.length,
    totalEventsProcessed: 0,
    totalRequests: 0,
    successfulDeliveries: 0,
    failedDeliveries: 0,
    deadLetterCount: 0,
    successRate: 100,
    avgLatencyMs: 0,
    services: {
      apiGateway: 'operational',
      eventEngine: 'operational',
      webhookDispatcher: 'operational',
      pollingWorker: 'operational',
    },
    activitySeries: [],
    eventBreakdown: [],
  };

  return (
    <div className="space-y-6">
      {/* Header Row */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-slate-900">Painel Operacional</h1>
          <p className="text-sm text-slate-600 mt-0.5">
            Gira, teste e monitore as suas APIs principais, até 10 APIs secundárias e Webhooks em tempo real.
          </p>
        </div>
        <div className="flex items-center gap-2.5">
          <button
            type="button"
            onClick={handleQuickTest}
            disabled={quickTesting}
            className="px-3.5 py-2 text-xs font-medium text-emerald-800 bg-emerald-50 border border-emerald-200 hover:bg-emerald-100 disabled:opacity-60 rounded-lg transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0"
          >
            <Play className="w-3.5 h-3.5" />
            <span>{quickTesting ? 'A testar...' : 'Testar Tudo Agora'}</span>
          </button>
          <button
            type="button"
            onClick={onRefresh}
            className="px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>Actualizar</span>
          </button>
          <button
            type="button"
            onClick={() => onNavigate('primary-apis')}
            className="px-4 py-2 text-xs font-medium text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-lg transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Nova API Principal</span>
          </button>
        </div>
      </div>

      {/* Auto-Provisioned Starter Kit Banner (shown right after signup with one-time keys) */}
      {onboardingBundle && (
        <section className="bg-white border border-emerald-300 rounded-xl p-5 space-y-4">
          <div className="flex items-start justify-between gap-4">
            <div className="flex items-start gap-2.5">
              <CheckCircle2 className="w-5 h-5 text-emerald-700 shrink-0 mt-0.5" />
              <div>
                <h2 className="text-sm font-semibold text-slate-900">
                  Tudo pronto! A sua API, Webhook e URL Base já foram gerados e testados
                </h2>
                <p className="text-xs text-slate-600 mt-0.5">
                  Guarde a Chave API e o Segredo HMAC abaixo — por segurança, são exibidos por extenso apenas agora.
                </p>
              </div>
            </div>
            {onDismissOnboarding && (
              <button
                type="button"
                onClick={onDismissOnboarding}
                aria-label="Fechar resumo inicial"
                className="p-1 text-slate-400 hover:text-slate-700"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-3 text-xs">
            <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-lg space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold text-slate-900">API Inicial Funcional</span>
                <span className={`font-mono font-medium tabular-nums ${onboardingBundle.conformity.api.ok ? 'text-emerald-700' : 'text-red-700'}`}>
                  {onboardingBundle.conformity.api.ok
                    ? `Testada OK · HTTP ${onboardingBundle.conformity.api.httpStatus} · ${onboardingBundle.conformity.api.latencyMs} ms`
                    : `Atenção · HTTP ${onboardingBundle.conformity.api.httpStatus}`}
                </span>
              </div>
              <div className="flex items-center justify-between gap-2 bg-white border border-slate-200 rounded px-2.5 py-1.5">
                <code className="font-mono text-[11px] text-slate-800 truncate">{onboardingBundle.secondaryApi.endpointUrl}</code>
                <button
                  type="button"
                  onClick={() => copyText('onb-api-url', onboardingBundle.secondaryApi.endpointUrl)}
                  className="text-slate-500 hover:text-slate-900 shrink-0"
                  title="Copiar URL da API"
                >
                  {copiedKey === 'onb-api-url' ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                </button>
              </div>
              <div className="flex items-center justify-between gap-2 bg-white border border-slate-200 rounded px-2.5 py-1.5">
                <span className="text-[11px] text-slate-500 shrink-0">X-ApiGrade-Key:</span>
                <code className="font-mono text-[11px] text-slate-900 truncate flex-1">{onboardingBundle.plainApiKey}</code>
                <button
                  type="button"
                  onClick={() => copyText('onb-api-key', onboardingBundle.plainApiKey)}
                  className="text-slate-500 hover:text-slate-900 shrink-0"
                  title="Copiar API Key"
                >
                  {copiedKey === 'onb-api-key' ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                </button>
              </div>
            </div>

            <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-lg space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold text-slate-900">Webhook Inicial (HMAC-SHA256)</span>
                <span className={`font-mono font-medium tabular-nums ${onboardingBundle.conformity.webhook.ok ? 'text-emerald-700' : 'text-red-700'}`}>
                  {onboardingBundle.conformity.webhook.ok
                    ? `Testado OK · HTTP ${onboardingBundle.conformity.webhook.httpStatus} · ${onboardingBundle.conformity.webhook.latencyMs} ms`
                    : `Atenção · HTTP ${onboardingBundle.conformity.webhook.httpStatus}`}
                </span>
              </div>
              <div className="flex items-center justify-between gap-2 bg-white border border-slate-200 rounded px-2.5 py-1.5">
                <code className="font-mono text-[11px] text-slate-800 truncate">{onboardingBundle.webhook.brandedWebhookUrl}</code>
                <button
                  type="button"
                  onClick={() => copyText('onb-wh-url', onboardingBundle.webhook.brandedWebhookUrl)}
                  className="text-slate-500 hover:text-slate-900 shrink-0"
                  title="Copiar URL do Webhook"
                >
                  {copiedKey === 'onb-wh-url' ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                </button>
              </div>
              <div className="flex items-center justify-between gap-2 bg-white border border-slate-200 rounded px-2.5 py-1.5">
                <span className="text-[11px] text-slate-500 shrink-0">Segredo HMAC:</span>
                <code className="font-mono text-[11px] text-slate-900 truncate flex-1">{onboardingBundle.plainSigningSecret}</code>
                <button
                  type="button"
                  onClick={() => copyText('onb-wh-sec', onboardingBundle.plainSigningSecret)}
                  className="text-slate-500 hover:text-slate-900 shrink-0"
                  title="Copiar Segredo HMAC"
                >
                  {copiedKey === 'onb-wh-sec' ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                </button>
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-1 text-xs text-slate-600">
            <span>Pode gerar mais 9 APIs secundárias e webhooks a partir desta API ou ligar APIs de outras aplicações.</span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => onNavigate('secondary-apis')}
                className="px-3 py-1.5 font-medium text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-lg"
              >
                Gerar até 10 APIs & Webhooks
              </button>
              <button
                type="button"
                onClick={() => onNavigate('primary-apis')}
                className="px-3 py-1.5 font-medium text-slate-700 border border-slate-300 hover:bg-slate-50 rounded-lg"
              >
                Conectar API Externa
              </button>
            </div>
          </div>
        </section>
      )}

      {/* Live Quick Conformity Test Results */}
      {(quickTestResult || quickTestError) && (
        <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-[#1D4ED8]" />
              <h2 className="text-sm font-semibold text-slate-900">Resultado do Teste Rápido de Conformidade</h2>
            </div>
            <button
              type="button"
              onClick={() => {
                setQuickTestResult(null);
                setQuickTestError(null);
              }}
              className="text-xs text-slate-500 hover:text-slate-900"
            >
              Fechar
            </button>
          </div>
          {quickTestError && (
            <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-800">{quickTestError}</div>
          )}
          {quickTestResult && (
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
              {[
                { label: 'API Principal', item: quickTestResult.primary },
                { label: 'API Secundária', item: quickTestResult.secondary },
                { label: 'Webhook', item: quickTestResult.webhook },
              ].map(({ label, item }) => (
                <div key={label} className="p-3.5 bg-slate-50 border border-slate-200 rounded-lg space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-slate-900">{label}</span>
                    {item ? (
                      <span className={`inline-flex items-center gap-1 font-mono font-medium tabular-nums ${item.report.ok ? 'text-emerald-700' : 'text-red-700'}`}>
                        {item.report.ok ? <CheckCircle2 className="w-3.5 h-3.5" /> : <XCircle className="w-3.5 h-3.5" />}
                        HTTP {item.report.httpStatus || 'ERR'} · {item.report.latencyMs} ms
                      </span>
                    ) : (
                      <span className="text-slate-400">Não configurado</span>
                    )}
                  </div>
                  {item && (
                    <>
                      <div className="text-slate-700 font-medium truncate">{item.name}</div>
                      <ul className="space-y-1 text-[11px] text-slate-600">
                        {item.report.checks.map((c, idx) => (
                          <li key={idx} className="flex items-start gap-1.5">
                            <span className={c.ok ? 'text-emerald-700' : 'text-red-700'}>{c.ok ? '✓' : '✕'}</span>
                            <span>{c.detail}</span>
                          </li>
                        ))}
                      </ul>
                    </>
                  )}
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      {/* Generated System Base URLs */}
      <GeneratedBaseUrlsBar baseUrls={baseUrls} />

      {/* Beginner-Friendly Quick Guide Strip */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <button
          type="button"
          onClick={() => onNavigate('primary-apis')}
          className="text-left bg-white border border-slate-200 hover:border-[#1D4ED8] rounded-xl p-4 transition-colors"
        >
          <div className="flex items-center gap-2 text-slate-900 font-semibold text-sm">
            <Server className="w-4 h-4 text-[#1D4ED8]" />
            <span>1. Conectar API de Outra App</span>
          </div>
          <p className="mt-1.5 text-xs text-slate-600 leading-relaxed">
            Cole o URL de qualquer app externa — o sistema detecta métodos, autenticação e assinaturas automaticamente.
          </p>
        </button>
        <button
          type="button"
          onClick={() => onNavigate('secondary-apis')}
          className="text-left bg-white border border-slate-200 hover:border-[#1D4ED8] rounded-xl p-4 transition-colors"
        >
          <div className="flex items-center gap-2 text-slate-900 font-semibold text-sm">
            <Layers className="w-4 h-4 text-[#1D4ED8]" />
            <span>2. Gerar até 10 APIs & Webhooks</span>
          </div>
          <p className="mt-1.5 text-xs text-slate-600 leading-relaxed">
            Crie endpoints secundários com chaves individuais e webhooks associados, todos pré-testados ao vivo.
          </p>
        </button>
        <button
          type="button"
          onClick={() => onNavigate('webhooks')}
          className="text-left bg-white border border-slate-200 hover:border-[#1D4ED8] rounded-xl p-4 transition-colors"
        >
          <div className="flex items-center gap-2 text-slate-900 font-semibold text-sm">
            <Webhook className="w-4 h-4 text-[#1D4ED8]" />
            <span>3. Webhooks & Eventos em Tempo Real</span>
          </div>
          <p className="mt-1.5 text-xs text-slate-600 leading-relaxed">
            Receba ou envie eventos com assinatura HMAC-SHA256, reenvio automático e validação imediata.
          </p>
        </button>
      </div>

      {/* Primary KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs text-slate-500">APIs Principais</div>
          <div className="mt-2 font-mono text-2xl font-semibold text-slate-900 tabular-nums">
            {m.totalPrimaryApis}
          </div>
          <div className="mt-1 text-xs text-slate-500">Origens encriptadas</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs text-slate-500">APIs Secundárias</div>
          <div className="mt-2 font-mono text-2xl font-semibold text-[#1D4ED8] tabular-nums">
            {m.totalSecondaryApis}
          </div>
          <div className="mt-1 text-xs text-slate-500">Endpoints distribuídos</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs text-slate-500">Webhooks Activos</div>
          <div className="mt-2 font-mono text-2xl font-semibold text-slate-900 tabular-nums">
            {m.totalWebhooks}
          </div>
          <div className="mt-1 text-xs text-slate-500">Assinatura HMAC</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs text-slate-500">Taxa de Sucesso</div>
          <div className="mt-2 font-mono text-2xl font-semibold text-emerald-700 tabular-nums">
            {m.successRate.toFixed(1)}%
          </div>
          <div className="mt-1 text-xs text-slate-500 tabular-nums">
            {m.successfulDeliveries} OK · {m.failedDeliveries} falhas
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4 col-span-2 lg:col-span-1">
          <div className="text-xs text-slate-500">Latência Média</div>
          <div className="mt-2 font-mono text-2xl font-semibold text-slate-900 tabular-nums">
            {m.avgLatencyMs} ms
          </div>
          <div className="mt-1 text-xs text-slate-500 tabular-nums">
            {m.totalRequests} {m.totalRequests === 1 ? 'pedido' : 'pedidos'} · {m.totalEventsProcessed}{' '}
            {m.totalEventsProcessed === 1 ? 'evento' : 'eventos'}
          </div>
        </div>
      </div>

      {/* Charts Row */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-8 bg-white border border-slate-200 rounded-xl p-5">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 mb-4">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">Actividade de Pedidos e Entregas (7h)</h2>
              <p className="text-xs text-slate-500">Registo real de requisições de gateway e entregas de eventos</p>
            </div>
            <div className="flex flex-wrap items-center gap-3 text-xs text-slate-500 shrink-0">
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-sm bg-[#1D4ED8]" aria-hidden="true" />
                <span>Pedidos</span>
              </span>
              <span className="inline-flex items-center gap-1.5 text-emerald-700">
                <span className="w-2.5 h-2.5 rounded-sm bg-[#15803D]" aria-hidden="true" />
                <span>Entregues</span>
              </span>
              <span className="inline-flex items-center gap-1.5 text-red-700">
                <span className="w-2.5 h-2.5 rounded-sm bg-[#B91C1C]" aria-hidden="true" />
                <span>Falhadas</span>
              </span>
            </div>
          </div>
          <div className="h-64 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={m.activitySeries} barGap={4}>
                <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" vertical={false} />
                <XAxis dataKey="label" tick={{ fontSize: 12, fill: '#64748B' }} />
                <YAxis allowDecimals={false} tick={{ fontSize: 12, fill: '#64748B' }} />
                <Tooltip />
                <Bar dataKey="requests" name="Pedidos API" fill="#1D4ED8" radius={[4, 4, 0, 0]} maxBarSize={24} />
                <Bar dataKey="delivered" name="Entregas OK" fill="#15803D" radius={[4, 4, 0, 0]} maxBarSize={24} />
                <Bar dataKey="failed" name="Falhas" fill="#B91C1C" radius={[4, 4, 0, 0]} maxBarSize={24} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="lg:col-span-4 bg-white border border-slate-200 rounded-xl p-5 flex flex-col justify-between">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">Distribuição por Evento</h2>
            <p className="text-xs text-slate-500 mt-0.5">Eventos mais processados no motor central</p>
          </div>
          {m.eventBreakdown.length === 0 ? (
            <div className="py-10 text-center space-y-3">
              <p className="text-xs text-slate-500">
                Ainda não foram processados eventos na sua conta.
              </p>
              <button
                type="button"
                onClick={() => onNavigate('events')}
                className="px-3.5 py-2 text-xs font-medium text-[#1D4ED8] bg-blue-50 hover:bg-blue-100 rounded-lg transition-colors"
              >
                Disparar Primeiro Evento
              </button>
            </div>
          ) : (
            <div className="h-52 w-full mt-4">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={m.eventBreakdown} layout="vertical" margin={{ left: 10, right: 12 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                  <XAxis type="number" allowDecimals={false} tick={{ fontSize: 11, fill: '#64748B' }} />
                  <YAxis
                    type="category"
                    dataKey="eventName"
                    width={110}
                    tick={{ fontSize: 11, fill: '#334155' }}
                  />
                  <Tooltip />
                  <Bar dataKey="count" name="Entregas" fill="#1D4ED8" radius={[0, 4, 4, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}

          {/* Service Health Summary */}
          <div className="pt-4 mt-4 border-t border-slate-100 space-y-2">
            <div className="text-xs font-medium text-slate-700">Estado dos Serviços</div>
            <div className="grid grid-cols-2 gap-2 text-xs">
              <div className="flex items-center justify-between text-slate-600">
                <span>API Gateway</span>
                <span className="font-medium text-emerald-700">Operacional</span>
              </div>
              <div className="flex items-center justify-between text-slate-600">
                <span>Motor Eventos</span>
                <span className="font-medium text-emerald-700">Operacional</span>
              </div>
              <div className="flex items-center justify-between text-slate-600">
                <span>Webhooks</span>
                <span className="font-medium text-emerald-700">
                  {m.services.webhookDispatcher === 'operational' ? 'Operacional' : 'Degradado'}
                </span>
              </div>
              <div className="flex items-center justify-between text-slate-600">
                <span>DLQ Pendentes</span>
                <span className={`font-mono font-medium tabular-nums ${m.deadLetterCount > 0 ? 'text-amber-700' : 'text-slate-700'}`}>
                  {m.deadLetterCount}
                </span>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Quick Actions & Active Secondary APIs Table */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">APIs Secundárias Recentes</h2>
            <p className="text-xs text-slate-500">Resumo de utilização por endpoint distribuído</p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => onNavigate('secondary-apis')}
              className="px-3 py-1.5 text-xs font-medium text-slate-700 border border-slate-300 hover:bg-slate-50 rounded-lg flex items-center gap-1.5"
            >
              <Zap className="w-3.5 h-3.5 text-[#1D4ED8]" />
              <span>Gerir APIs Secundárias</span>
            </button>
            <button
              type="button"
              onClick={() => onNavigate('events')}
              className="px-3 py-1.5 text-xs font-medium text-slate-700 border border-slate-300 hover:bg-slate-50 rounded-lg flex items-center gap-1.5"
            >
              <Send className="w-3.5 h-3.5 text-[#1D4ED8]" />
              <span>Disparar Evento</span>
            </button>
          </div>
        </div>

        {secondaryApis.length === 0 ? (
          <div className="p-8 text-center space-y-2">
            <p className="text-sm font-medium text-slate-800">Nenhuma API secundária gerada ainda</p>
            <p className="text-xs text-slate-500 max-w-md mx-auto">
              Registe primeiro uma API principal e utilize o gerador para criar até 10 endpoints independentes com chaves próprias.
            </p>
            <div className="pt-2">
              <button
                type="button"
                onClick={() => onNavigate('primary-apis')}
                className="px-4 py-2 text-xs font-medium text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-lg"
              >
                Registar API Principal
              </button>
            </div>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-sm">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-xs font-medium text-slate-500">
                  <th className="py-2.5 px-4">API Secundária</th>
                  <th className="py-2.5 px-4">Endpoint</th>
                  <th className="py-2.5 px-4">Estado</th>
                  <th className="py-2.5 px-4 text-right">Pedidos</th>
                  <th className="py-2.5 px-4 text-right">Latência</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {secondaryApis.slice(0, 6).map((s) => (
                  <tr key={s.id} className="hover:bg-slate-50/70">
                    <td className="py-2.5 px-4 font-medium text-slate-900">
                      <div>{s.name}</div>
                      <div className="text-xs text-slate-500">{s.primaryApiName}</div>
                    </td>
                    <td className="py-2.5 px-4 font-mono text-xs text-slate-700">
                      <span className="block max-w-[300px] truncate" title={s.endpointUrl}>
                        {s.endpointUrl}
                      </span>
                    </td>
                    <td className="py-2.5 px-4 text-xs font-medium">
                      <span className={s.status === 'active' ? 'text-emerald-700' : 'text-slate-500'}>
                        {s.status === 'active' ? 'Activa' : 'Inactiva'}
                      </span>
                    </td>
                    <td className="py-2.5 px-4 font-mono text-xs text-right tabular-nums text-slate-800">
                      {s.totalRequests}
                    </td>
                    <td className="py-2.5 px-4 font-mono text-xs text-right tabular-nums text-slate-600">
                      {s.avgLatencyMs} ms
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};
