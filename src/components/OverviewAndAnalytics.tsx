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

  const hasPrimary = primaryApis.length > 0;
  const hasSecondary = secondaryApis.length > 0;
  const hasVerifiedWebhook =
    webhooks.some((w) => w.lastTestStatus === 'passed') || m.successfulDeliveries > 0;
  const readinessSteps = [
    {
      done: hasPrimary,
      title: t('1. API Principal conectada', '1. Primary API connected'),
      desc: t(
        'Adicione a sua API externa ou use a API gerida com credenciais encriptadas.',
        'Connect your external API or use the managed API with encrypted credentials.'
      ),
      actionLabel: hasPrimary ? t('Gerir APIs', 'Manage APIs') : t('Conectar API', 'Connect API'),
      target: 'primary-apis',
    },
    {
      done: hasSecondary,
      title: t('2. API Secundária & Chave isolada', '2. Secondary API & isolated key'),
      desc: t(
        'Gere até 10 endpoints independentes sem expor a chave original.',
        'Generate up to 10 independent endpoints without exposing the original key.'
      ),
      actionLabel: hasSecondary ? t('Ver Endpoints', 'View Endpoints') : t('Gerar API', 'Generate API'),
      target: 'secondary-apis',
    },
    {
      done: hasVerifiedWebhook,
      title: t('3. Webhook testado e verificado', '3. Webhook tested & verified'),
      desc: t(
        'Valide entregas HMAC-SHA256 com resposta HTTP 2xx e retry automático.',
        'Verify HMAC-SHA256 deliveries with HTTP 2xx response and automatic retry.'
      ),
      actionLabel: hasVerifiedWebhook ? t('Ver Logs', 'View Logs') : t('Configurar Webhook', 'Setup Webhook'),
      target: hasVerifiedWebhook ? 'logs' : 'webhooks',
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
            {t('Painel Operacional', 'Operations Dashboard')}
          </h1>
          <p className="text-sm text-slate-600 mt-0.5">
            {t(
              'Gira, teste e monitore as suas APIs principais, até 10 APIs secundárias e Webhooks em tempo real.',
              'Manage, test, and monitor your primary APIs, up to 10 secondary APIs, and webhooks in real time.'
            )}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={handleQuickTest}
            disabled={quickTesting}
            className="px-3.5 py-2 text-xs font-medium text-emerald-800 bg-emerald-50 border border-emerald-200 hover:bg-emerald-100 disabled:opacity-60 rounded-lg transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Play className="w-3.5 h-3.5" />
            <span>{quickTesting ? t('A testar...', 'Testing...') : t('Testar Tudo Agora', 'Run Health Check')}</span>
          </button>
          <button
            type="button"
            onClick={onRefresh}
            className="px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>{t('Actualizar', 'Refresh')}</span>
          </button>
          <button
            type="button"
            onClick={() => onNavigate('primary-apis')}
            className="px-4 py-2 text-xs font-medium text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-lg transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>{t('Nova API Principal', 'New Primary API')}</span>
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

      {/* Guided Readiness Checklist + Simple / Developer Toggle */}
      <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-0.5">
            <h2 className="text-sm font-semibold text-slate-900">
              {t('Guia Rápido de Configuração', 'Quick Setup Guide')} ·{' '}
              <span className="font-mono text-[#1D4ED8] tabular-nums">{completedSteps}/3</span>
            </h2>
            <p className="text-xs text-slate-500">
              {completedSteps === 3
                ? t('Tudo pronto e verificado em produção.', 'Everything is configured and verified.')
                : t('Complete os passos abaixo para colocar a sua integração no ar.', 'Complete the steps below to go live.')}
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
              {t('Modo Simples', 'Simple Mode')}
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
              {t('Programador', 'Developer')}
            </button>
          </div>
        </div>

        <div className="h-1.5 w-full rounded-full bg-slate-100 overflow-hidden">
          <div
            className="h-full bg-[#1D4ED8] transition-all duration-300"
            style={{ width: `${Math.round((completedSteps / 3) * 100)}%` }}
          />
        </div>

        {guideMode === 'simple' ? (
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3.5">
            {readinessSteps.map((step) => (
              <div
                key={step.title}
                className="flex flex-col justify-between gap-3 rounded-lg border border-slate-200 bg-slate-50/70 p-4"
              >
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2 text-xs font-semibold text-slate-900">
                    <span>{step.title}</span>
                    {step.done && <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" />}
                  </div>
                  <p className="text-xs text-slate-600 leading-relaxed">{step.desc}</p>
                </div>
                <button
                  type="button"
                  onClick={() => onNavigate(step.target)}
                  className="self-start text-xs font-medium text-[#1D4ED8] hover:underline cursor-pointer"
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

      {/* Primary KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs text-slate-500">{t('APIs Principais', 'Primary APIs')}</div>
          <div className="mt-2 font-mono text-2xl font-semibold text-slate-900 tabular-nums">
            {m.totalPrimaryApis}
          </div>
          <div className="mt-1 text-xs text-slate-500">{t('Origens encriptadas', 'Encrypted origins')}</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs text-slate-500">{t('APIs Secundárias', 'Secondary APIs')}</div>
          <div className="mt-2 font-mono text-2xl font-semibold text-[#1D4ED8] tabular-nums">
            {m.totalSecondaryApis}
          </div>
          <div className="mt-1 text-xs text-slate-500">{t('Endpoints distribuídos', 'Distributed endpoints')}</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs text-slate-500">{t('Webhooks Activos', 'Active Webhooks')}</div>
          <div className="mt-2 font-mono text-2xl font-semibold text-slate-900 tabular-nums">
            {m.totalWebhooks}
          </div>
          <div className="mt-1 text-xs text-slate-500">{t('Assinatura HMAC', 'HMAC signed')}</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs text-slate-500">{t('Taxa de Sucesso', 'Success Rate')}</div>
          <div className="mt-2 font-mono text-2xl font-semibold text-emerald-700 tabular-nums">
            {m.successRate.toFixed(1)}%
          </div>
          <div className="mt-1 text-xs text-slate-500 tabular-nums">
            {m.successfulDeliveries} OK · {m.failedDeliveries} {t('falhas', 'failed')}
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4 col-span-2 lg:col-span-1">
          <div className="text-xs text-slate-500">{t('Latência Média', 'Avg Latency')}</div>
          <div className="mt-2 font-mono text-2xl font-semibold text-slate-900 tabular-nums">
            {m.avgLatencyMs} ms
          </div>
          <div className="mt-1 text-xs text-slate-500 tabular-nums">
            {m.totalRequests} {t('pedidos', 'requests')} · {m.totalEventsProcessed} {t('eventos', 'events')}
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
