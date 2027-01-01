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
  ArrowRight,
  Boxes,
  Check,
  CheckCircle2,
  ChevronDown,
  Copy,
  GitBranch,
  Play,
  Plus,
  Send,
  ShieldCheck,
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
  const [showDetails, setShowDetails] = useState(false);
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
      setQuickTestError(
        err instanceof ApiError ? err.message : t('Não foi possível fazer o teste rápido.', 'Could not run the quick check.')
      );
    } finally {
      setQuickTesting(false);
    }
  };

  if (loading && !metrics) {
    return (
      <div className="space-y-6">
        <div className="h-44 bg-white border border-slate-200 rounded-3xl animate-pulse" />
        <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
          {[1, 2, 3].map((i) => (
            <div key={i} className="h-44 bg-white border border-slate-200 rounded-3xl animate-pulse" />
          ))}
        </div>
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          {[1, 2, 3, 4].map((i) => (
            <div key={i} className="h-28 bg-white border border-slate-200 rounded-2xl animate-pulse" />
          ))}
        </div>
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

  const primaryById = new Map(primaryApis.map((p) => [p.id, p]));
  const totalErrors = m.failedDeliveries + m.deadLetterCount;

  const hasPrimary = primaryApis.length > 0;
  const hasSecondary = secondaryApis.length > 0;
  const hasDelivered =
    webhooks.some((w) => w.lastTestStatus === 'passed') || m.successfulDeliveries > 0;

  const steps = [
    {
      num: '1',
      done: hasPrimary,
      icon: Boxes,
      title: t('Adicionar App', 'Add an App'),
      desc: t(
        'Crie uma app aqui ou ligue a sua loja, site ou sistema.',
        'Create an app here or connect your store or website.'
      ),
      action: hasPrimary ? t('Ver apps', 'View apps') : t('Começar', 'Start'),
      target: 'integrations-hub',
      iconBg: 'bg-blue-100 text-[#1D4ED8]',
      hoverBorder: 'hover:border-blue-300',
      actionText: 'text-[#1D4ED8]',
    },
    {
      num: '2',
      done: hasSecondary || webhooks.length > 0,
      icon: GitBranch,
      title: t('Ligar Apps', 'Connect Apps'),
      desc: t(
        'Escolha de onde sai o aviso e quem deve recebê-lo.',
        'Choose who sends each alert and who receives it.'
      ),
      action: t('Criar regra', 'Create rule'),
      target: 'connections',
      iconBg: 'bg-emerald-100 text-emerald-700',
      hoverBorder: 'hover:border-emerald-300',
      actionText: 'text-emerald-700',
    },
    {
      num: '3',
      done: hasDelivered,
      icon: CheckCircle2,
      title: t('Ver se chegou', 'Check results'),
      desc: t(
        'Confira tudo o que chegou bem e reenvie o que falhou.',
        'See every successful delivery and retry any error.'
      ),
      action: t('Abrir histórico', 'Open history'),
      target: 'logs',
      iconBg: 'bg-violet-100 text-violet-700',
      hoverBorder: 'hover:border-violet-300',
      actionText: 'text-violet-700',
    },
  ];

  const sampleEndpoint = secondaryApis[0]?.endpointUrl || `${baseUrls.apiBaseUrl}/my-endpoint`;
  const sampleWebhook = webhooks[0]?.brandedWebhookUrl || `${baseUrls.webhookReceiveBaseUrl}/my-webhook`;
  const curlSnippet = `curl -X GET "${sampleEndpoint}" \\\n  -H "X-ApiGrade-Key: ag_live_YOUR_KEY" \\\n  -H "Accept: application/json"`;
  const hmacSnippet = `// Node.js HMAC-SHA256 Verification\nimport crypto from "node:crypto";\nexport function verify(rawBody, sigHeader, secret) {\n  const parts = Object.fromEntries(sigHeader.split(",").map(p => p.split("=")));\n  const expected = crypto.createHmac("sha256", secret).update(\`\${parts.t}.\${rawBody}\`).digest("hex");\n  return crypto.timingSafeEqual(Buffer.from(parts.v1, "hex"), Buffer.from(expected, "hex"));\n}`;

  return (
    <div className="space-y-8">
      {/* Joyful Vibrant Hero Banner */}
      <section className="rounded-3xl bg-gradient-to-r from-[#2563EB] via-[#3B82F6] to-[#6366F1] text-white p-6 sm:p-8 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-6 border-b-[6px] border-[#1D4ED8] shadow-lg">
        <div className="space-y-2 max-w-xl">
          <h2 className="font-display text-2xl sm:text-4xl font-bold !text-white tracking-tight text-balance">
            {t('Olá! Tudo simples e no mesmo lugar.', 'Hi! Everything simple, in one place.')}
          </h2>
          <p className="text-sm sm:text-base text-blue-50 font-semibold leading-relaxed">
            {t(
              'Escolha um dos 3 passos abaixo para ligar as suas apps e ver os avisos a chegar sem complicações.',
              'Pick one of the 3 steps below to connect your apps and watch alerts arrive effortlessly.'
            )}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3 shrink-0">
          <button
            type="button"
            onClick={() => onNavigate('integrations-hub')}
            className="kid-btn-white !border-white/70 text-blue-700 text-sm sm:text-base py-3 px-5 whitespace-nowrap"
          >
            <Plus className="w-5 h-5 stroke-[2.5]" />
            <span>{t('Adicionar App', 'Add App')}</span>
          </button>
          <button
            type="button"
            onClick={handleQuickTest}
            disabled={quickTesting}
            className="kid-btn-green text-sm sm:text-base py-3 px-5 whitespace-nowrap"
          >
            <Play className="w-5 h-5 fill-current" />
            <span>{quickTesting ? t('A testar...', 'Checking...') : t('Testar tudo', 'Test all')}</span>
          </button>
        </div>
      </section>

      {/* Auto-Provisioned Starter Kit Banner (right after signup) */}
      {onboardingBundle && (
        <section className="bg-white border border-emerald-200 rounded-3xl p-6 space-y-4">
          <div className="flex items-start justify-between gap-4">
            <div className="flex items-start gap-3">
              <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0 mt-0.5" />
              <div>
                <h3 className="text-base font-bold text-slate-900">
                  {t('A sua primeira app já está pronta!', 'Your first app is ready!')}
                </h3>
                <p className="text-sm text-slate-600 mt-0.5">
                  {t(
                    'Guarde estas senhas num lugar seguro — só aparecem completas agora.',
                    'Save these keys safely — they are shown in full only once.'
                  )}
                </p>
              </div>
            </div>
            {onDismissOnboarding && (
              <button
                type="button"
                onClick={onDismissOnboarding}
                aria-label={t('Fechar resumo', 'Close summary')}
                className="p-1.5 text-slate-400 hover:text-slate-800 rounded-lg cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 text-xs">
            <div className="p-4 bg-emerald-50/60 border border-emerald-100 rounded-2xl space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold text-emerald-900">{t('API criada', 'API created')}</span>
                <span className={`font-mono font-semibold tabular-nums ${onboardingBundle.conformity.api.ok ? 'text-emerald-700' : 'text-red-700'}`}>
                  {onboardingBundle.conformity.api.ok
                    ? `OK · HTTP ${onboardingBundle.conformity.api.httpStatus}`
                    : `HTTP ${onboardingBundle.conformity.api.httpStatus}`}
                </span>
              </div>
              <div className="flex items-center justify-between gap-2 bg-white border border-slate-200 rounded-xl px-3 py-2">
                <code className="font-mono text-[11px] text-slate-800 truncate">{onboardingBundle.secondaryApi.endpointUrl}</code>
                <button
                  type="button"
                  onClick={() => copyText('onb-api-url', onboardingBundle.secondaryApi.endpointUrl)}
                  className="text-slate-500 hover:text-slate-900 shrink-0 cursor-pointer"
                >
                  {copiedKey === 'onb-api-url' ? <Check className="w-4 h-4 text-emerald-600" /> : <Copy className="w-4 h-4" />}
                </button>
              </div>
              <div className="flex items-center justify-between gap-2 bg-white border border-slate-200 rounded-xl px-3 py-2">
                <span className="text-[11px] text-slate-500 shrink-0">{t('Chave:', 'Key:')}</span>
                <code className="font-mono text-[11px] text-slate-900 truncate flex-1">{onboardingBundle.plainApiKey}</code>
                <button
                  type="button"
                  onClick={() => copyText('onb-api-key', onboardingBundle.plainApiKey)}
                  className="text-slate-500 hover:text-slate-900 shrink-0 cursor-pointer"
                >
                  {copiedKey === 'onb-api-key' ? <Check className="w-4 h-4 text-emerald-600" /> : <Copy className="w-4 h-4" />}
                </button>
              </div>
            </div>

            <div className="p-4 bg-blue-50/60 border border-blue-100 rounded-2xl space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold text-blue-900">{t('Aviso (Webhook) criado', 'Alert (Webhook) created')}</span>
                <span className={`font-mono font-semibold tabular-nums ${onboardingBundle.conformity.webhook.ok ? 'text-emerald-700' : 'text-red-700'}`}>
                  {onboardingBundle.conformity.webhook.ok
                    ? `OK · HTTP ${onboardingBundle.conformity.webhook.httpStatus}`
                    : `HTTP ${onboardingBundle.conformity.webhook.httpStatus}`}
                </span>
              </div>
              <div className="flex items-center justify-between gap-2 bg-white border border-slate-200 rounded-xl px-3 py-2">
                <code className="font-mono text-[11px] text-slate-800 truncate">{onboardingBundle.webhook.brandedWebhookUrl}</code>
                <button
                  type="button"
                  onClick={() => copyText('onb-wh-url', onboardingBundle.webhook.brandedWebhookUrl)}
                  className="text-slate-500 hover:text-slate-900 shrink-0 cursor-pointer"
                >
                  {copiedKey === 'onb-wh-url' ? <Check className="w-4 h-4 text-emerald-600" /> : <Copy className="w-4 h-4" />}
                </button>
              </div>
              <div className="flex items-center justify-between gap-2 bg-white border border-slate-200 rounded-xl px-3 py-2">
                <span className="text-[11px] text-slate-500 shrink-0">{t('Senha:', 'Secret:')}</span>
                <code className="font-mono text-[11px] text-slate-900 truncate flex-1">{onboardingBundle.plainSigningSecret}</code>
                <button
                  type="button"
                  onClick={() => copyText('onb-wh-sec', onboardingBundle.plainSigningSecret)}
                  className="text-slate-500 hover:text-slate-900 shrink-0 cursor-pointer"
                >
                  {copiedKey === 'onb-wh-sec' ? <Check className="w-4 h-4 text-emerald-600" /> : <Copy className="w-4 h-4" />}
                </button>
              </div>
            </div>
          </div>
        </section>
      )}

      {/* Quick Test Results (only visible after clicking "Testar tudo") */}
      {(quickTestResult || quickTestError) && (
        <section className="bg-white border border-slate-200 rounded-3xl p-6 space-y-4">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <ShieldCheck className="w-5 h-5 text-emerald-600" />
              <h3 className="text-base font-bold text-slate-900">
                {t('Resultado do teste rápido', 'Quick check results')}
              </h3>
            </div>
            <button
              type="button"
              onClick={() => {
                setQuickTestResult(null);
                setQuickTestError(null);
              }}
              className="text-xs font-medium text-slate-500 hover:text-slate-900 cursor-pointer"
            >
              {t('Fechar', 'Close')}
            </button>
          </div>
          {quickTestError && (
            <div className="p-3.5 rounded-2xl bg-red-50 border border-red-200 text-sm text-red-800">{quickTestError}</div>
          )}
          {quickTestResult && (
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-sm">
              {[
                { label: t('API Principal', 'Primary API'), item: quickTestResult.primary },
                { label: t('Cópia Segura', 'Safe Copy'), item: quickTestResult.secondary },
                { label: t('Aviso (Webhook)', 'Alert (Webhook)'), item: quickTestResult.webhook },
              ].map(({ label, item }) => (
                <div key={label} className="p-4 bg-slate-50 rounded-2xl space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-slate-900">{label}</span>
                    {item ? (
                      <span className={`inline-flex items-center gap-1 font-mono text-xs font-semibold tabular-nums ${item.report.ok ? 'text-emerald-700' : 'text-red-700'}`}>
                        {item.report.ok ? <CheckCircle2 className="w-4 h-4" /> : <XCircle className="w-4 h-4" />}
                        {item.report.ok ? 'OK' : 'Erro'} · {item.report.latencyMs}ms
                      </span>
                    ) : (
                      <span className="text-xs text-slate-400">{t('Por criar', 'Not created')}</span>
                    )}
                  </div>
                  {item && <div className="text-xs text-slate-600 truncate">{item.name}</div>}
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      {/* 3 Giant Joyful Step Cards */}
      <section aria-label={t('3 passos simples', '3 simple steps')} className="grid grid-cols-1 md:grid-cols-3 gap-5">
        {steps.map((step) => {
          const Icon = step.icon;
          const borderColor = step.num === '1' ? 'border-blue-200 hover:border-blue-400' : step.num === '2' ? 'border-emerald-200 hover:border-emerald-400' : 'border-violet-200 hover:border-violet-400';
          const badgeBg = step.num === '1' ? 'bg-blue-600' : step.num === '2' ? 'bg-emerald-600' : 'bg-violet-600';
          const pillBg = step.num === '1' ? 'bg-blue-50 text-blue-700' : step.num === '2' ? 'bg-emerald-50 text-emerald-700' : 'bg-violet-50 text-violet-700';
          return (
            <button
              key={step.num}
              type="button"
              onClick={() => onNavigate(step.target)}
              className={`group text-left bg-white border-2 border-b-[6px] ${borderColor} rounded-3xl p-6 flex flex-col justify-between gap-5 transition-all hover:-translate-y-0.5 cursor-pointer shadow-sm`}
            >
              <div className="space-y-4">
                <div className="flex items-center justify-between gap-3">
                  <div className="flex items-center gap-3">
                    <span className={`w-10 h-10 rounded-full ${badgeBg} text-white font-display text-lg font-bold flex items-center justify-center shrink-0 shadow-sm`}>
                      {step.num}
                    </span>
                    <span className={`w-12 h-12 rounded-2xl flex items-center justify-center shrink-0 ${step.iconBg}`}>
                      <Icon className="w-6 h-6" />
                    </span>
                  </div>
                  <span className={`px-3 py-1 rounded-full text-xs font-extrabold flex items-center gap-1 ${step.done ? 'bg-emerald-100 text-emerald-700' : pillBg}`}>
                    {step.done ? (
                      <>
                        <Check className="w-3.5 h-3.5" />
                        <span>{t('Feito!', 'Done!')}</span>
                      </>
                    ) : (
                      <span className="font-mono tabular-nums">{step.num}/3</span>
                    )}
                  </span>
                </div>

                <div className="space-y-1.5">
                  <h3 className="font-display text-xl font-bold text-slate-900">
                    {step.title}
                  </h3>
                  <p className="text-sm font-semibold text-slate-600 leading-relaxed">{step.desc}</p>
                </div>
              </div>

              <span className={`inline-flex items-center justify-center gap-2 w-full py-2.5 px-4 rounded-2xl text-sm font-display font-bold ${pillBg} group-hover:brightness-95 transition`}>
                <span>{step.action}</span>
                <ArrowRight className="w-4 h-4 transition-transform group-hover:translate-x-1" />
              </span>
            </button>
          );
        })}
      </section>

      {/* 4 Big Colorful Number Tiles */}
      <section aria-label={t('Resumo em números', 'Summary numbers')} className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <button
          type="button"
          onClick={() => onNavigate('primary-apis')}
          className="text-left bg-white border-2 border-b-[5px] border-blue-200 hover:border-blue-400 rounded-3xl p-5 transition-all hover:-translate-y-0.5 cursor-pointer space-y-2"
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-extrabold uppercase tracking-wide text-slate-500">{t('Apps e APIs', 'Apps & APIs')}</span>
            <span className="w-9 h-9 rounded-xl bg-blue-100 text-blue-600 flex items-center justify-center"><Boxes className="w-5 h-5" /></span>
          </div>
          <div className="font-display text-4xl font-bold text-blue-700 tabular-nums">
            {m.totalPrimaryApis}
          </div>
          <div className="text-xs font-bold text-slate-500 tabular-nums">
            {m.totalSecondaryApis} {t('cópias seguras', 'safe copies')}
          </div>
        </button>

        <button
          type="button"
          onClick={() => onNavigate('webhooks')}
          className="text-left bg-white border-2 border-b-[5px] border-violet-200 hover:border-violet-400 rounded-3xl p-5 transition-all hover:-translate-y-0.5 cursor-pointer space-y-2"
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-extrabold uppercase tracking-wide text-slate-500">{t('Avisos', 'Alerts')}</span>
            <span className="w-9 h-9 rounded-xl bg-violet-100 text-violet-600 flex items-center justify-center"><Send className="w-5 h-5" /></span>
          </div>
          <div className="font-display text-4xl font-bold text-violet-700 tabular-nums">
            {m.totalWebhooks}
          </div>
          <div className="text-xs font-bold text-slate-500 tabular-nums">
            {m.totalEventsProcessed} {t('recebidos', 'received')}
          </div>
        </button>

        <button
          type="button"
          onClick={() => onNavigate('logs')}
          className="text-left bg-white border-2 border-b-[5px] border-emerald-200 hover:border-emerald-400 rounded-3xl p-5 transition-all hover:-translate-y-0.5 cursor-pointer space-y-2"
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-extrabold uppercase tracking-wide text-slate-500">{t('Entregas OK', 'Success Rate')}</span>
            <span className="w-9 h-9 rounded-xl bg-emerald-100 text-emerald-600 flex items-center justify-center"><CheckCircle2 className="w-5 h-5" /></span>
          </div>
          <div className="font-display text-4xl font-bold text-emerald-600 tabular-nums">
            {m.successRate.toFixed(0)}%
          </div>
          <div className="text-xs font-bold text-slate-500 tabular-nums">
            {m.successfulDeliveries} {t('entregues', 'delivered')}
          </div>
        </button>

        <button
          type="button"
          onClick={() => onNavigate('logs')}
          className={`text-left bg-white border-2 border-b-[5px] rounded-3xl p-5 transition-all hover:-translate-y-0.5 cursor-pointer space-y-2 ${totalErrors > 0 ? 'border-rose-200 hover:border-rose-400' : 'border-amber-200 hover:border-amber-400'}`}
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-extrabold uppercase tracking-wide text-slate-500">{t('Com erro', 'Errors')}</span>
            <span className={`w-9 h-9 rounded-xl flex items-center justify-center ${totalErrors > 0 ? 'bg-rose-100 text-rose-600' : 'bg-amber-100 text-amber-600'}`}>
              <Zap className="w-5 h-5" />
            </span>
          </div>
          <div className={`font-display text-4xl font-bold tabular-nums ${totalErrors > 0 ? 'text-rose-600' : 'text-slate-900'}`}>
            {totalErrors}
          </div>
          <div className="text-xs font-bold text-slate-500">
            {totalErrors === 0 ? t('Tudo certo!', 'All clear!') : t('Clique para rever', 'Click to review')}
          </div>
        </button>
      </section>

      {/* Expandable Details (Charts, Links, Guide & Copies Table) */}
      <div className="space-y-6">
        <button
          type="button"
          onClick={() => setShowDetails((v) => !v)}
          aria-expanded={showDetails}
          className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-2xl bg-white border border-slate-200 hover:bg-slate-50 text-sm font-semibold text-slate-700 transition-colors cursor-pointer"
        >
          <ChevronDown
            className={`w-4 h-4 transition-transform duration-150 ${showDetails ? 'rotate-180' : ''}`}
          />
          <span>
            {showDetails
              ? t('Esconder gráficos e detalhes', 'Hide charts & details')
              : t('Ver gráficos, links e detalhes', 'Show charts, links & details')}
          </span>
        </button>

        {showDetails && (
          <div className="space-y-6">
            <GeneratedBaseUrlsBar baseUrls={baseUrls} />

            {/* Charts Row */}
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
              <div className="lg:col-span-8 bg-white border border-slate-200 rounded-3xl p-6">
                <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
                  <div>
                    <h3 className="text-base font-bold text-slate-900">
                      {t('Movimento nas últimas 7 horas', 'Last 7 hours activity')}
                    </h3>
                    <p className="text-xs text-slate-500">
                      {t('Pedidos, entregas OK e erros', 'Calls, successful deliveries, and errors')}
                    </p>
                  </div>
                  <div className="flex items-center gap-4 text-xs text-slate-600">
                    <span>{t('Azul: Pedidos', 'Blue: Calls')}</span>
                    <span className="text-emerald-700">{t('Verde: OK', 'Green: OK')}</span>
                    <span className="text-red-700">{t('Vermelho: Erros', 'Red: Errors')}</span>
                  </div>
                </div>
                <div className="h-64 w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={m.activitySeries} barGap={4}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" vertical={false} />
                      <XAxis dataKey="label" tick={{ fontSize: 12, fill: '#64748B' }} />
                      <YAxis allowDecimals={false} tick={{ fontSize: 12, fill: '#64748B' }} />
                      <Tooltip />
                      <Bar dataKey="requests" name="Pedidos" fill="#1D4ED8" radius={[4, 4, 0, 0]} maxBarSize={24} />
                      <Bar dataKey="delivered" name="Entregues OK" fill="#059669" radius={[4, 4, 0, 0]} maxBarSize={24} />
                      <Bar dataKey="failed" name="Erros" fill="#DC2626" radius={[4, 4, 0, 0]} maxBarSize={24} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </div>

              <div className="lg:col-span-4 bg-white border border-slate-200 rounded-3xl p-6 flex flex-col justify-between">
                <div>
                  <h3 className="text-base font-bold text-slate-900">
                    {t('Avisos mais usados', 'Top events')}
                  </h3>
                  <p className="text-xs text-slate-500 mt-0.5">
                    {t('Frequência por tipo', 'Frequency by type')}
                  </p>
                </div>
                {m.eventBreakdown.length === 0 ? (
                  <div className="py-10 text-center space-y-3">
                    <p className="text-xs text-slate-500">
                      {t('Ainda não chegou nenhum evento.', 'No events yet.')}
                    </p>
                    <button
                      type="button"
                      onClick={() => onNavigate('events')}
                      className="px-4 py-2 text-xs font-semibold text-slate-800 bg-slate-100 hover:bg-slate-200 rounded-xl cursor-pointer"
                    >
                      {t('Enviar teste', 'Send test')}
                    </button>
                  </div>
                ) : (
                  <div className="h-52 w-full mt-4">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart data={m.eventBreakdown} layout="vertical" margin={{ left: 10, right: 12 }}>
                        <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                        <XAxis type="number" allowDecimals={false} tick={{ fontSize: 11, fill: '#64748B' }} />
                        <YAxis type="category" dataKey="eventName" width={110} tick={{ fontSize: 11, fill: '#334155' }} />
                        <Tooltip />
                        <Bar dataKey="count" name="Entregas" fill="#7C3AED" radius={[0, 4, 4, 0]} />
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                )}
                <div className="pt-4 mt-4 border-t border-slate-100 grid grid-cols-2 gap-2 text-xs text-slate-600">
                  <span>{t('Velocidade média', 'Avg speed')}</span>
                  <span className="text-right font-mono font-semibold text-slate-900 tabular-nums">{m.avgLatencyMs} ms</span>
                  <span>{t('Fila com erro', 'Failed queue')}</span>
                  <span className={`text-right font-mono font-semibold tabular-nums ${m.deadLetterCount > 0 ? 'text-amber-700' : 'text-slate-900'}`}>
                    {m.deadLetterCount}
                  </span>
                </div>
              </div>
            </div>

            {/* Optional Developer Snippet Toggle */}
            <section className="bg-white border border-slate-200 rounded-3xl p-6 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <h3 className="text-base font-bold text-slate-900">
                  {t('Como usar no seu código', 'How to use in code')}
                </h3>
                <div role="tablist" className="inline-flex rounded-xl bg-slate-100 p-1 text-xs">
                  <button
                    type="button"
                    role="tab"
                    aria-selected={guideMode === 'simple'}
                    onClick={() => setGuideMode('simple')}
                    className={`px-3 py-1.5 rounded-lg font-medium transition-colors cursor-pointer ${
                      guideMode === 'simple' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
                    }`}
                  >
                    {t('Simples', 'Simple')}
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={guideMode === 'developer'}
                    onClick={() => setGuideMode('developer')}
                    className={`px-3 py-1.5 rounded-lg font-medium transition-colors cursor-pointer ${
                      guideMode === 'developer' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
                    }`}
                  >
                    {t('Código', 'Code')}
                  </button>
                </div>
              </div>

              {guideMode === 'simple' ? (
                <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-sm text-slate-600">
                  <p>{t('1. Copie o endereço da sua app em "Minhas Apps".', '1. Copy your app link inside "My Apps".')}</p>
                  <p>{t('2. Cole esse endereço no site ou loja que envia os avisos.', '2. Paste that link into the store or service sending alerts.')}</p>
                  <p>{t('3. Veja cada aviso aparecer na hora no "Histórico".', '3. Watch every alert arrive immediately in "History".')}</p>
                </div>
              ) : (
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 text-xs">
                  <div className="space-y-2">
                    <div className="flex items-center justify-between text-slate-600 font-medium">
                      <span>cURL</span>
                      <button type="button" onClick={() => copyText('dev-curl', curlSnippet)} className="text-[#1D4ED8] hover:underline cursor-pointer">
                        {copiedKey === 'dev-curl' ? t('Copiado', 'Copied') : t('Copiar', 'Copy')}
                      </button>
                    </div>
                    <pre className="p-3.5 bg-slate-950 text-sky-200 rounded-2xl font-mono text-[11px] overflow-x-auto leading-relaxed">
                      {curlSnippet}
                    </pre>
                  </div>
                  <div className="space-y-2">
                    <div className="flex items-center justify-between text-slate-600 font-medium">
                      <span>Node.js</span>
                      <button type="button" onClick={() => copyText('dev-hmac', hmacSnippet)} className="text-[#1D4ED8] hover:underline cursor-pointer">
                        {copiedKey === 'dev-hmac' ? t('Copiado', 'Copied') : t('Copiar', 'Copy')}
                      </button>
                    </div>
                    <pre className="p-3.5 bg-slate-950 text-emerald-200 rounded-2xl font-mono text-[11px] overflow-x-auto leading-relaxed">
                      {hmacSnippet}
                    </pre>
                    <div className="text-[11px] text-slate-500 font-mono truncate">{sampleWebhook}</div>
                  </div>
                </div>
              )}
            </section>

            {/* Recent Secondary APIs Table */}
            <div className="bg-white border border-slate-200 rounded-3xl overflow-hidden">
              <div className="px-6 py-4 border-b border-slate-100 flex flex-wrap items-center justify-between gap-3">
                <h3 className="text-base font-bold text-slate-900">
                  {t('Cópias de API recentes', 'Recent safe copies')}
                </h3>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => onNavigate('secondary-apis')}
                    className="px-3.5 py-2 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-xl flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                  >
                    <Zap className="w-3.5 h-3.5" />
                    <span>{t('Ver todas', 'View all')}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => onNavigate('events')}
                    className="px-3.5 py-2 text-xs font-semibold text-slate-700 border border-slate-200 hover:bg-slate-50 rounded-xl flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                  >
                    <Send className="w-3.5 h-3.5" />
                    <span>{t('Testar evento', 'Test event')}</span>
                  </button>
                </div>
              </div>

              {secondaryApis.length === 0 ? (
                <div className="p-8 text-center text-sm text-slate-500">
                  {t('Ainda não tem cópias seguras criadas.', 'No safe copies created yet.')}
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-sm">
                    <thead>
                      <tr className="border-b border-slate-100 text-xs font-medium text-slate-500">
                        <th className="py-3 px-6">{t('Nome', 'Name')}</th>
                        <th className="py-3 px-6">{t('Endereço', 'Link')}</th>
                        <th className="py-3 px-6">{t('Estado', 'Status')}</th>
                        <th className="py-3 px-6 text-right">{t('Pedidos', 'Calls')}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {secondaryApis.slice(0, 6).map((s) => {
                        const parentManaged = primaryById.get(s.primaryApiId)?.isManaged ?? false;
                        return (
                          <tr key={s.id} className="hover:bg-slate-50/70">
                            <td className="py-3.5 px-6">
                              <div className="font-semibold text-slate-900">{s.name}</div>
                              <div className="text-xs text-slate-500">
                                {parentManaged ? t('Criada aqui', 'Built here') : t('De outro app', 'External')} · {s.primaryApiName}
                              </div>
                            </td>
                            <td className="py-3.5 px-6 font-mono text-xs text-slate-600">
                              <span className="block max-w-[280px] truncate" title={s.endpointUrl}>
                                {s.endpointUrl}
                              </span>
                            </td>
                            <td className="py-3.5 px-6 text-xs font-semibold">
                              <span className={s.status === 'active' ? 'text-emerald-700' : 'text-slate-500'}>
                                {s.status === 'active' ? t('Ligada', 'Active') : t('Pausada', 'Paused')}
                              </span>
                            </td>
                            <td className="py-3.5 px-6 font-mono text-xs text-right tabular-nums text-slate-800">
                              {s.totalRequests}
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
        )}
      </div>
    </div>
  );
};
