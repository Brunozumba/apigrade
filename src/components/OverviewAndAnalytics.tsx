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
  Activity,
  ArrowRight,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Globe,
  Layers,
  Play,
  Plus,
  RefreshCw,
  Send,
  Server,
  ShieldCheck,
  Sparkles,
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
import { useI18n } from '../lib/i18n';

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
  const { t } = useI18n();
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [quickTesting, setQuickTesting] = useState(false);
  const [quickTestResult, setQuickTestResult] = useState<QuickTestResponse | null>(null);
  const [quickTestError, setQuickTestError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [refreshNotice, setRefreshNotice] = useState<string | null>(null);
  const [guideMode, setGuideMode] = useState<'simple' | 'developer'>('simple');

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
      setQuickTestError(err instanceof ApiError ? err.message : t('Não foi possível executar o teste rápido.', 'Could not run the quick check.'));
    } finally {
      setQuickTesting(false);
    }
  };

  const handleRefresh = async () => {
    setRefreshing(true);
    setRefreshNotice(null);
    try {
      await onRefresh();
      setRefreshNotice(
        t(`Actualizado às ${new Date().toLocaleTimeString()}.`, `Updated at ${new Date().toLocaleTimeString()}.`)
      );
    } catch (err) {
      setRefreshNotice(
        err instanceof ApiError ? err.message : t('Erro ao actualizar os dados.', 'Failed to refresh data.')
      );
    } finally {
      setRefreshing(false);
    }
  };

  if (loading && !metrics) {
    return (
      <div className="space-y-6">
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {[1, 2].map((i) => (
            <div key={i} className="h-28 bg-white border border-slate-200 rounded-2xl animate-pulse" />
          ))}
        </div>
        <div className="grid grid-cols-2 lg:grid-cols-5 gap-4">
          {[1, 2, 3, 4, 5].map((i) => (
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

  // Origin breakdown (clear colors for beginners: Emerald = Created by ApiGrade, Violet = From another app)
  const managedPrimaryCount = primaryApis.filter((p) => p.isManaged).length;
  const externalPrimaryCount = primaryApis.filter((p) => !p.isManaged).length;
  const generatedWebhooksCount = webhooks.filter((w) => !w.parentWebhookId && w.direction === 'inbound').length;
  const externalWebhooksCount = webhooks.filter((w) => !w.parentWebhookId && w.direction !== 'inbound').length;
  const primaryById = new Map(primaryApis.map((p) => [p.id, p]));

  const hasPrimary = primaryApis.length > 0;
  const hasSecondary = secondaryApis.length > 0;
  const hasVerifiedWebhook =
    webhooks.some((w) => w.lastTestStatus === 'passed') || m.successfulDeliveries > 0;

  const readinessSteps = [
    {
      done: hasPrimary,
      number: '1',
      title: t('Criar ou ligar a primeira API', 'Create or connect your first API'),
      desc: t(
        'Escolha entre criar uma API nova aqui no ApiGrade (verde) ou ligar uma API de outro site/app (roxo).',
        'Choose between creating an API inside ApiGrade (green) or connecting one from another app (purple).'
      ),
      actionLabel: hasPrimary ? t('Ver Minhas APIs', 'View My APIs') : t('Começar agora', 'Get started'),
      target: 'primary-apis',
      accentBox: 'bg-emerald-50 border-emerald-200',
      numClass: 'bg-emerald-600 text-white',
      btnClass: 'text-emerald-800',
    },
    {
      done: hasSecondary,
      number: '2',
      title: t('Gerar cópias seguras (até 10)', 'Generate safe copies (up to 10)'),
      desc: t(
        'Cada cópia tem o seu próprio endereço e senha, sem nunca mostrar a chave da sua API original.',
        'Each copy gets its own link and key so your main secret stays hidden.'
      ),
      actionLabel: hasSecondary ? t('Gerir cópias', 'Manage copies') : t('Gerar cópias', 'Generate copies'),
      target: 'secondary-apis',
      accentBox: 'bg-violet-50 border-violet-200',
      numClass: 'bg-violet-600 text-white',
      btnClass: 'text-violet-800',
    },
    {
      done: hasVerifiedWebhook,
      number: '3',
      title: t('Activar avisos (Webhooks)', 'Turn on alerts (Webhooks)'),
      desc: t(
        'Receba avisos automáticos quando acontece um pagamento ou evento e veja tudo no Registo e Erros.',
        'Get notified automatically when a payment or event happens and inspect everything in Logs.'
      ),
      actionLabel: hasVerifiedWebhook ? t('Ver registos', 'View logs') : t('Abrir Webhooks', 'Open Webhooks'),
      target: hasVerifiedWebhook ? 'logs' : 'webhooks',
      accentBox: 'bg-sky-50 border-sky-200',
      numClass: 'bg-sky-600 text-white',
      btnClass: 'text-sky-800',
    },
  ];

  const completedSteps = readinessSteps.filter((s) => s.done).length;
  const sampleEndpoint = secondaryApis[0]?.endpointUrl || `${baseUrls.apiBaseUrl}/my-endpoint`;
  const sampleWebhook = webhooks[0]?.brandedWebhookUrl || `${baseUrls.webhookReceiveBaseUrl}/my-webhook`;
  const curlSnippet = `curl -X GET "${sampleEndpoint}" \\\n  -H "X-ApiGrade-Key: ag_live_YOUR_KEY" \\\n  -H "Accept: application/json"`;
  const hmacSnippet = `// Node.js HMAC-SHA256 Verification\nimport crypto from "node:crypto";\nexport function verify(rawBody, sigHeader, secret) {\n  const parts = Object.fromEntries(sigHeader.split(",").map(p => p.split("=")));\n  const expected = crypto.createHmac("sha256", secret).update(\`\${parts.t}.\${rawBody}\`).digest("hex");\n  return crypto.timingSafeEqual(Buffer.from(parts.v1, "hex"), Buffer.from(expected, "hex"));\n}`;

  return (
    <div className="space-y-6">
      {/* Header Row */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-slate-900">
            {t('Resumo da sua conta', 'Your workspace overview')}
          </h1>
          <p className="text-sm text-slate-600 mt-0.5">
            {t(
              'Veja rapidamente as suas APIs, os seus avisos (Webhooks) e o que foi criado aqui ou ligado de outros apps.',
              'Quickly see your APIs, webhooks, and whether each came from ApiGrade or another app.'
            )}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleQuickTest}
            disabled={quickTesting}
            className="px-3.5 py-2 text-xs font-medium text-emerald-800 bg-emerald-50 border border-emerald-200 hover:bg-emerald-100 disabled:opacity-60 rounded-lg transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Play className="w-3.5 h-3.5" />
            <span>{quickTesting ? t('A verificar...', 'Checking...') : t('Testar se está tudo OK', 'Run health check')}</span>
          </button>
          <button
            type="button"
            onClick={handleRefresh}
            disabled={refreshing}
            className="px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 disabled:opacity-60 rounded-lg transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
            <span>{refreshing ? t('A actualizar...', 'Refreshing...') : t('Actualizar', 'Refresh')}</span>
          </button>
          <button
            type="button"
            onClick={() => onNavigate('primary-apis')}
            className="px-4 py-2 text-xs font-medium text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-lg transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>{t('Adicionar ou criar API', 'Add or create API')}</span>
          </button>
        </div>
      </div>

      {refreshNotice && (
        <div className="p-3 bg-blue-50 border border-blue-200 rounded-xl text-xs text-blue-900">
          {refreshNotice}
        </div>
      )}

      {/* Clear Color Distinction: System-Generated (Emerald) vs Added from Other Apps (Violet) */}
      <section aria-label={t('Tipos de API por origem', 'API types by origin')} className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <button
          type="button"
          onClick={() => onNavigate('primary-apis')}
          className="text-left bg-emerald-50/70 border border-emerald-200 hover:border-emerald-300 rounded-2xl p-5 transition-colors flex items-start justify-between gap-4 cursor-pointer"
        >
          <div className="flex items-start gap-3.5 min-w-0">
            <div className="w-11 h-11 rounded-xl bg-emerald-600 text-white flex items-center justify-center shrink-0">
              <Sparkles className="w-5 h-5" />
            </div>
            <div className="min-w-0 space-y-1">
              <div className="text-xs font-semibold text-emerald-800">
                {t('Cor Verde · Criadas pelo ApiGrade', 'Green · Created by ApiGrade')}
              </div>
              <div className="font-mono text-2xl font-bold text-slate-900 tabular-nums leading-tight">
                {managedPrimaryCount}{' '}
                <span className="font-sans text-sm font-medium text-slate-600">
                  {managedPrimaryCount === 1 ? t('API criada aqui', 'API built here') : t('APIs criadas aqui', 'APIs built here')}
                </span>
                <span className="text-emerald-300 mx-2 font-sans" aria-hidden="true">·</span>
                {generatedWebhooksCount}{' '}
                <span className="font-sans text-sm font-medium text-slate-600">
                  {generatedWebhooksCount === 1 ? t('webhook', 'webhook') : t('webhooks', 'webhooks')}
                </span>
              </div>
              <p className="text-xs text-slate-600 leading-relaxed">
                {t(
                  'São as ligações novas que o próprio sistema criou e guardou para si, prontas a usar.',
                  'Fresh endpoints and webhooks created and hosted for you right inside ApiGrade.'
                )}
              </p>
            </div>
          </div>
          <ArrowRight className="w-4 h-4 text-emerald-700 shrink-0 mt-1" />
        </button>

        <button
          type="button"
          onClick={() => onNavigate('primary-apis')}
          className="text-left bg-violet-50/70 border border-violet-200 hover:border-violet-300 rounded-2xl p-5 transition-colors flex items-start justify-between gap-4 cursor-pointer"
        >
          <div className="flex items-start gap-3.5 min-w-0">
            <div className="w-11 h-11 rounded-xl bg-violet-600 text-white flex items-center justify-center shrink-0">
              <Globe className="w-5 h-5" />
            </div>
            <div className="min-w-0 space-y-1">
              <div className="text-xs font-semibold text-violet-800">
                {t('Cor Roxa · Vindas de outros apps', 'Purple · Added from other apps')}
              </div>
              <div className="font-mono text-2xl font-bold text-slate-900 tabular-nums leading-tight">
                {externalPrimaryCount}{' '}
                <span className="font-sans text-sm font-medium text-slate-600">
                  {externalPrimaryCount === 1 ? t('API de fora', 'external API') : t('APIs de fora', 'external APIs')}
                </span>
                <span className="text-violet-300 mx-2 font-sans" aria-hidden="true">·</span>
                {externalWebhooksCount}{' '}
                <span className="font-sans text-sm font-medium text-slate-600">
                  {externalWebhooksCount === 1 ? t('webhook', 'webhook') : t('webhooks', 'webhooks')}
                </span>
              </div>
              <p className="text-xs text-slate-600 leading-relaxed">
                {t(
                  'São endereços de outros sites ou sistemas (ex.: lojas, pagamentos) que trouxe para ligar aqui.',
                  'Endpoints from external apps or websites (e.g. stores, payments) connected here.'
                )}
              </p>
            </div>
          </div>
          <ArrowRight className="w-4 h-4 text-violet-700 shrink-0 mt-1" />
        </button>
      </section>

      {/* Auto-Provisioned Starter Kit Banner (shown right after signup with one-time keys) */}
      {onboardingBundle && (
        <section className="bg-white border border-emerald-300 rounded-xl p-5 space-y-4">
          <div className="flex items-start justify-between gap-4">
            <div className="flex items-start gap-2.5">
              <CheckCircle2 className="w-5 h-5 text-emerald-700 shrink-0 mt-0.5" />
              <div>
                <h2 className="text-sm font-semibold text-slate-900">
                  {t(
                    'Tudo pronto! A sua primeira API e Webhook foram criados e testados',
                    'All set! Your first API and Webhook were created and tested'
                  )}
                </h2>
                <p className="text-xs text-slate-600 mt-0.5">
                  {t(
                    'Guarde a chave e o segredo abaixo num lugar seguro — só aparecem por completo agora.',
                    'Save the key and secret below safely — they are shown in full only once.'
                  )}
                </p>
              </div>
            </div>
            {onDismissOnboarding && (
              <button
                type="button"
                onClick={onDismissOnboarding}
                aria-label={t('Fechar resumo inicial', 'Close starter summary')}
                className="p-1 text-slate-400 hover:text-slate-700"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-3 text-xs">
            <div className="p-3.5 bg-emerald-50/60 border border-emerald-200 rounded-lg space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold text-emerald-900">API criada pelo ApiGrade</span>
                <span className={`font-mono font-medium tabular-nums ${onboardingBundle.conformity.api.ok ? 'text-emerald-700' : 'text-red-700'}`}>
                  {onboardingBundle.conformity.api.ok
                    ? `OK · HTTP ${onboardingBundle.conformity.api.httpStatus} · ${onboardingBundle.conformity.api.latencyMs} ms`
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

            <div className="p-3.5 bg-sky-50/60 border border-sky-200 rounded-lg space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold text-sky-900">Webhook criado pelo ApiGrade</span>
                <span className={`font-mono font-medium tabular-nums ${onboardingBundle.conformity.webhook.ok ? 'text-emerald-700' : 'text-red-700'}`}>
                  {onboardingBundle.conformity.webhook.ok
                    ? `OK · HTTP ${onboardingBundle.conformity.webhook.httpStatus} · ${onboardingBundle.conformity.webhook.latencyMs} ms`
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

          <div className="flex flex-wrap items-center justify-end gap-2 pt-1 text-xs">
            <button
              type="button"
              onClick={() => onNavigate('secondary-apis')}
              className="px-3 py-1.5 font-medium text-white bg-emerald-600 hover:bg-emerald-700 rounded-lg cursor-pointer"
            >
              Gerar mais APIs aqui
            </button>
            <button
              type="button"
              onClick={() => onNavigate('primary-apis')}
              className="px-3 py-1.5 font-medium text-violet-800 bg-violet-50 border border-violet-200 hover:bg-violet-100 rounded-lg cursor-pointer"
            >
              Ligar API de outro app
            </button>
          </div>
        </section>
      )}

      {/* Live Quick Conformity Test Results */}
      {(quickTestResult || quickTestError) && (
        <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-emerald-700" />
              <h2 className="text-sm font-semibold text-slate-900">
                {t('Resultado da verificação rápida', 'Quick health check results')}
              </h2>
            </div>
            <button
              type="button"
              onClick={() => {
                setQuickTestResult(null);
                setQuickTestError(null);
              }}
              className="text-xs text-slate-500 hover:text-slate-900"
            >
              {t('Fechar', 'Close')}
            </button>
          </div>
          {quickTestError && (
            <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-800">{quickTestError}</div>
          )}
          {quickTestResult && (
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
              {[
                { label: t('API Principal', 'Primary API'), item: quickTestResult.primary },
                { label: t('API Secundária', 'Secondary API'), item: quickTestResult.secondary },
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
                      <span className="text-slate-400">{t('Ainda não criado', 'Not set up')}</span>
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

      {/* Primary KPI Strip with Feature Colors */}
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-4">
        <button
          type="button"
          onClick={() => onNavigate('primary-apis')}
          className="text-left bg-white border border-slate-200 hover:border-emerald-300 rounded-xl p-4 transition-colors cursor-pointer"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-slate-600">{t('APIs Principais', 'Primary APIs')}</span>
            <span className="w-7 h-7 rounded-lg bg-emerald-100 text-emerald-700 flex items-center justify-center shrink-0">
              <Server className="w-3.5 h-3.5" />
            </span>
          </div>
          <div className="mt-2 font-mono text-2xl font-bold text-slate-900 tabular-nums">
            {m.totalPrimaryApis}
          </div>
          <div className="mt-1 text-[11px] text-slate-500 tabular-nums">
            <span className="text-emerald-700 font-medium">{managedPrimaryCount} {t('aqui', 'here')}</span>
            <span className="mx-1 text-slate-300">·</span>
            <span className="text-violet-700 font-medium">{externalPrimaryCount} {t('de fora', 'ext.')}</span>
          </div>
        </button>

        <button
          type="button"
          onClick={() => onNavigate('secondary-apis')}
          className="text-left bg-white border border-slate-200 hover:border-violet-300 rounded-xl p-4 transition-colors cursor-pointer"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-slate-600">{t('Cópias Seguras', 'Safe Copies')}</span>
            <span className="w-7 h-7 rounded-lg bg-violet-100 text-violet-700 flex items-center justify-center shrink-0">
              <Layers className="w-3.5 h-3.5" />
            </span>
          </div>
          <div className="mt-2 font-mono text-2xl font-bold text-slate-900 tabular-nums">
            {m.totalSecondaryApis}
          </div>
          <div className="mt-1 text-[11px] text-slate-500">{t('APIs secundárias activas', 'Active secondary APIs')}</div>
        </button>

        <button
          type="button"
          onClick={() => onNavigate('webhooks')}
          className="text-left bg-white border border-slate-200 hover:border-sky-300 rounded-xl p-4 transition-colors cursor-pointer"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-slate-600">Webhooks</span>
            <span className="w-7 h-7 rounded-lg bg-sky-100 text-sky-700 flex items-center justify-center shrink-0">
              <Webhook className="w-3.5 h-3.5" />
            </span>
          </div>
          <div className="mt-2 font-mono text-2xl font-bold text-slate-900 tabular-nums">
            {m.totalWebhooks}
          </div>
          <div className="mt-1 text-[11px] text-slate-500">{t('Avisos automáticos', 'Automatic alerts')}</div>
        </button>

        <button
          type="button"
          onClick={() => onNavigate('logs')}
          className="text-left bg-white border border-slate-200 hover:border-teal-300 rounded-xl p-4 transition-colors cursor-pointer"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-slate-600">{t('Entregas OK', 'Success Rate')}</span>
            <span className="w-7 h-7 rounded-lg bg-teal-100 text-teal-700 flex items-center justify-center shrink-0">
              <Activity className="w-3.5 h-3.5" />
            </span>
          </div>
          <div className="mt-2 font-mono text-2xl font-bold text-emerald-700 tabular-nums">
            {m.successRate.toFixed(1)}%
          </div>
          <div className="mt-1 text-[11px] text-slate-500 tabular-nums">
            {m.successfulDeliveries} OK · {m.failedDeliveries} {t('erros', 'errors')}
          </div>
        </button>

        <div className="bg-white border border-slate-200 rounded-xl p-4 col-span-2 lg:col-span-1">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-slate-600">{t('Velocidade Média', 'Avg Speed')}</span>
            <span className="w-7 h-7 rounded-lg bg-amber-100 text-amber-700 flex items-center justify-center shrink-0">
              <Clock className="w-3.5 h-3.5" />
            </span>
          </div>
          <div className="mt-2 font-mono text-2xl font-bold text-slate-900 tabular-nums">
            {m.avgLatencyMs} ms
          </div>
          <div className="mt-1 text-[11px] text-slate-500 tabular-nums">
            {m.totalRequests} {t('pedidos', 'calls')} · {m.totalEventsProcessed} {t('avisos', 'events')}
          </div>
        </div>
      </div>

      {/* Generated System Base URLs */}
      <GeneratedBaseUrlsBar baseUrls={baseUrls} />

      {/* Beginner-Friendly 3-Step Guide + Simple / Developer Toggle */}
      <section className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-0.5">
            <h2 className="text-sm font-semibold text-slate-900">
              {t('Primeiros passos (simples e rápido)', 'First steps (simple & fast)')} ·{' '}
              <span className="font-mono text-[#1D4ED8] tabular-nums">{completedSteps}/3</span>
            </h2>
            <p className="text-xs text-slate-500">
              {completedSteps === 3
                ? t('Tudo configurado! Já pode receber e enviar pedidos normalmente.', 'All set! You are ready to send and receive requests.')
                : t('Siga estes 3 passos simples para começar sem complicações.', 'Follow these 3 simple steps to get going.')}
            </p>
          </div>
          <div role="tablist" aria-label={t('Modo de visualização', 'View mode')} className="inline-flex rounded-lg bg-slate-100 p-0.5 text-xs">
            <button
              type="button"
              role="tab"
              aria-selected={guideMode === 'simple'}
              onClick={() => setGuideMode('simple')}
              className={`px-3 py-1 rounded-md font-medium transition-colors cursor-pointer ${
                guideMode === 'simple' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {t('Explicação simples', 'Simple guide')}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={guideMode === 'developer'}
              onClick={() => setGuideMode('developer')}
              className={`px-3 py-1 rounded-md font-medium transition-colors cursor-pointer ${
                guideMode === 'developer' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {t('Código (técnico)', 'Code (dev)')}
            </button>
          </div>
        </div>

        <div className="h-2 w-full rounded-full bg-slate-100 overflow-hidden">
          <div
            className="h-full bg-gradient-to-r from-emerald-500 via-violet-500 to-sky-500 transition-all duration-300"
            style={{ width: `${Math.round((completedSteps / 3) * 100)}%` }}
          />
        </div>

        {guideMode === 'simple' ? (
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3.5">
            {readinessSteps.map((step) => (
              <div
                key={step.number}
                className={`flex flex-col justify-between gap-3 rounded-xl border p-4 ${step.accentBox}`}
              >
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className={`w-6 h-6 rounded-full text-xs font-bold flex items-center justify-center shrink-0 ${step.numClass}`}>
                      {step.done ? <Check className="w-3.5 h-3.5" /> : step.number}
                    </span>
                    {step.done && (
                      <span className="text-[11px] font-medium text-emerald-800">{t('Feito', 'Done')}</span>
                    )}
                  </div>
                  <div className="text-xs font-semibold text-slate-900">{step.title}</div>
                  <p className="text-xs text-slate-600 leading-relaxed">{step.desc}</p>
                </div>
                <button
                  type="button"
                  onClick={() => onNavigate(step.target)}
                  className={`self-start text-xs font-semibold hover:underline cursor-pointer ${step.btnClass}`}
                >
                  {step.actionLabel} →
                </button>
              </div>
            ))}
          </div>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 text-xs">
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-slate-600 font-medium">
                <span>cURL ({t('Endpoint Activo', 'Active Endpoint')})</span>
                <button
                  type="button"
                  onClick={() => copyText('dev-curl', curlSnippet)}
                  className="text-[#1D4ED8] hover:underline cursor-pointer"
                >
                  {copiedKey === 'dev-curl' ? t('Copiado', 'Copied') : t('Copiar', 'Copy')}
                </button>
              </div>
              <pre className="p-3 bg-slate-950 text-sky-200 rounded-lg font-mono text-[11px] overflow-x-auto leading-relaxed">
                {curlSnippet}
              </pre>
            </div>
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-slate-600 font-medium">
                <span>Node.js ({t('Validar Assinatura HMAC', 'Verify HMAC Signature')})</span>
                <button
                  type="button"
                  onClick={() => copyText('dev-hmac', hmacSnippet)}
                  className="text-[#1D4ED8] hover:underline cursor-pointer"
                >
                  {copiedKey === 'dev-hmac' ? t('Copiado', 'Copied') : t('Copiar', 'Copy')}
                </button>
              </div>
              <pre className="p-3 bg-slate-950 text-emerald-200 rounded-lg font-mono text-[11px] overflow-x-auto leading-relaxed">
                {hmacSnippet}
              </pre>
              <div className="text-[11px] text-slate-500 font-mono truncate">
                Webhook URL: {sampleWebhook}
              </div>
            </div>
          </div>
        )}
      </section>

      {/* Charts Row */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-8 bg-white border border-slate-200 rounded-2xl p-5">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 mb-4">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">
                {t('Movimento nas últimas 7 horas', 'Activity in the last 7 hours')}
              </h2>
              <p className="text-xs text-slate-500">
                {t('Quantos pedidos chegaram, entregaram bem ou deram erro.', 'Requests received, delivered safely, or failed.')}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-3 text-xs text-slate-600 shrink-0">
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-sm bg-[#1D4ED8]" aria-hidden="true" />
                <span>{t('Pedidos', 'Calls')}</span>
              </span>
              <span className="inline-flex items-center gap-1.5 text-emerald-700">
                <span className="w-2.5 h-2.5 rounded-sm bg-[#059669]" aria-hidden="true" />
                <span>{t('Entregues OK', 'Delivered')}</span>
              </span>
              <span className="inline-flex items-center gap-1.5 text-red-700">
                <span className="w-2.5 h-2.5 rounded-sm bg-[#DC2626]" aria-hidden="true" />
                <span>{t('Com erro', 'Errors')}</span>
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
                <Bar dataKey="delivered" name="Entregas OK" fill="#059669" radius={[4, 4, 0, 0]} maxBarSize={24} />
                <Bar dataKey="failed" name="Falhas" fill="#DC2626" radius={[4, 4, 0, 0]} maxBarSize={24} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="lg:col-span-4 bg-white border border-slate-200 rounded-2xl p-5 flex flex-col justify-between">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">
              {t('Tipos de aviso mais usados', 'Most frequent events')}
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              {t('Quais eventos acontecem com mais frequência', 'Which events happen most often')}
            </p>
          </div>
          {m.eventBreakdown.length === 0 ? (
            <div className="py-10 text-center space-y-3">
              <p className="text-xs text-slate-500">
                {t('Ainda não chegou nenhum evento na sua conta.', 'No events processed yet.')}
              </p>
              <button
                type="button"
                onClick={() => onNavigate('events')}
                className="px-3.5 py-2 text-xs font-medium text-amber-800 bg-amber-50 border border-amber-200 hover:bg-amber-100 rounded-lg transition-colors cursor-pointer"
              >
                {t('Enviar primeiro teste', 'Send first event')}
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
                  <Bar dataKey="count" name="Entregas" fill="#7C3AED" radius={[0, 4, 4, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}

          {/* Simple System Summary */}
          <div className="pt-4 mt-4 border-t border-slate-100 space-y-2">
            <div className="text-xs font-semibold text-slate-700">
              {t('Tudo a funcionar?', 'Is everything working?')}
            </div>
            <div className="grid grid-cols-2 gap-2 text-xs">
              <div className="flex items-center justify-between text-slate-600">
                <span>{t('Entradas API', 'API Gateway')}</span>
                <span className="font-medium text-emerald-700">{t('Normal', 'OK')}</span>
              </div>
              <div className="flex items-center justify-between text-slate-600">
                <span>{t('Eventos', 'Events')}</span>
                <span className="font-medium text-emerald-700">{t('Normal', 'OK')}</span>
              </div>
              <div className="flex items-center justify-between text-slate-600">
                <span>Webhooks</span>
                <span className="font-medium text-emerald-700">
                  {m.services.webhookDispatcher === 'operational' ? t('Normal', 'OK') : t('Lento', 'Degraded')}
                </span>
              </div>
              <div className="flex items-center justify-between text-slate-600">
                <span>{t('Fila com erro', 'Failed queue')}</span>
                <span className={`font-mono font-semibold tabular-nums ${m.deadLetterCount > 0 ? 'text-amber-700' : 'text-slate-700'}`}>
                  {m.deadLetterCount}
                </span>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Recent Secondary APIs Table with Origin Color Coding */}
      <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">
              {t('As suas cópias de API recentes', 'Recent secondary APIs')}
            </h2>
            <p className="text-xs text-slate-500">
              <span className="text-emerald-700 font-medium">{t('Verde = criada aqui', 'Green = built here')}</span>
              <span className="mx-1.5 text-slate-300">·</span>
              <span className="text-violet-700 font-medium">{t('Roxo = vinda de outro app', 'Purple = from another app')}</span>
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => onNavigate('secondary-apis')}
              className="px-3 py-1.5 text-xs font-medium text-violet-800 bg-violet-50 border border-violet-200 hover:bg-violet-100 rounded-lg flex items-center gap-1.5 cursor-pointer"
            >
              <Zap className="w-3.5 h-3.5" />
              <span>{t('Ver todas as cópias', 'Manage copies')}</span>
            </button>
            <button
              type="button"
              onClick={() => onNavigate('events')}
              className="px-3 py-1.5 text-xs font-medium text-slate-700 border border-slate-300 hover:bg-slate-50 rounded-lg flex items-center gap-1.5 cursor-pointer"
            >
              <Send className="w-3.5 h-3.5 text-sky-600" />
              <span>{t('Testar evento', 'Send event')}</span>
            </button>
          </div>
        </div>

        {secondaryApis.length === 0 ? (
          <div className="p-8 text-center space-y-2">
            <p className="text-sm font-medium text-slate-800">
              {t('Ainda não tem cópias de API criadas', 'No secondary APIs yet')}
            </p>
            <p className="text-xs text-slate-500 max-w-md mx-auto">
              {t(
                'Crie ou ligue primeiro uma API principal e depois gere até 10 cópias seguras com um clique.',
                'Create or connect a primary API first, then generate up to 10 safe copies in one click.'
              )}
            </p>
            <div className="pt-2">
              <button
                type="button"
                onClick={() => onNavigate('primary-apis')}
                className="px-4 py-2 text-xs font-medium text-white bg-emerald-600 hover:bg-emerald-700 rounded-lg cursor-pointer"
              >
                {t('Ir para APIs Principais', 'Go to Primary APIs')}
              </button>
            </div>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-sm">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-xs font-medium text-slate-500">
                  <th className="py-2.5 px-4">{t('Nome e Origem', 'Name & Origin')}</th>
                  <th className="py-2.5 px-4">{t('Endereço (Link)', 'Endpoint URL')}</th>
                  <th className="py-2.5 px-4">{t('Estado', 'Status')}</th>
                  <th className="py-2.5 px-4 text-right">{t('Pedidos', 'Calls')}</th>
                  <th className="py-2.5 px-4 text-right">{t('Velocidade', 'Speed')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {secondaryApis.slice(0, 6).map((s) => {
                  const parentManaged = primaryById.get(s.primaryApiId)?.isManaged ?? false;
                  return (
                    <tr key={s.id} className="hover:bg-slate-50/70">
                      <td className="py-3 px-4">
                        <div className="flex items-center gap-2.5">
                          <span
                            className={`w-7 h-7 rounded-lg flex items-center justify-center shrink-0 ${
                              parentManaged
                                ? 'bg-emerald-100 text-emerald-700'
                                : 'bg-violet-100 text-violet-700'
                            }`}
                          >
                            {parentManaged ? <Sparkles className="w-3.5 h-3.5" /> : <Globe className="w-3.5 h-3.5" />}
                          </span>
                          <div className="min-w-0">
                            <div className="font-medium text-slate-900 truncate">{s.name}</div>
                            <div
                              className={`text-xs font-medium truncate ${
                                parentManaged ? 'text-emerald-700' : 'text-violet-700'
                              }`}
                            >
                              {parentManaged ? t('Criada pelo ApiGrade', 'Created by ApiGrade') : t('Vinda de outro app', 'From another app')}
                              <span className="text-slate-300 mx-1">·</span>
                              <span className="font-normal text-slate-500">{s.primaryApiName}</span>
                            </div>
                          </div>
                        </div>
                      </td>
                      <td className="py-3 px-4 font-mono text-xs text-slate-700">
                        <span className="block max-w-[300px] truncate" title={s.endpointUrl}>
                          {s.endpointUrl}
                        </span>
                      </td>
                      <td className="py-3 px-4 text-xs font-medium">
                        <span className={s.status === 'active' ? 'text-emerald-700' : 'text-slate-500'}>
                          {s.status === 'active' ? t('Ligada', 'Active') : t('Pausada', 'Paused')}
                        </span>
                      </td>
                      <td className="py-3 px-4 font-mono text-xs text-right tabular-nums text-slate-800">
                        {s.totalRequests}
                      </td>
                      <td className="py-3 px-4 font-mono text-xs text-right tabular-nums text-slate-600">
                        {s.avgLatencyMs} ms
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};
