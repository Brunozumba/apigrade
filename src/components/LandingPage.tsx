import React, { useEffect, useState } from 'react';
import {
  ArrowRight,
  Check,
  ChevronDown,
  KeyRound,
  Layers,
  Menu,
  Radar,
  RefreshCw,
  ShieldCheck,
  Terminal,
  Webhook,
  X,
} from 'lucide-react';
import type { PlanRecord } from '../shared/types';
import { PWAInstallButton } from './PWAInstallButton';
import { LanguageSwitcher, useI18n } from '../lib/i18n';

interface LandingPageProps {
  onGetStarted: () => void;
  onLogin: () => void;
  onNavigate: (path: string) => void;
  onAdminAccess: () => void;
}

type PreviewTab = 'primary' | 'secondary' | 'webhook';

export const LandingPage: React.FC<LandingPageProps> = ({
  onGetStarted,
  onLogin,
  onNavigate,
  onAdminAccess,
}) => {
  const { locale, t } = useI18n();
  const [activeTab, setActiveTab] = useState<PreviewTab>('primary');
  const [openFaq, setOpenFaq] = useState<number>(0);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [plans, setPlans] = useState<PlanRecord[]>([]);

  useEffect(() => {
    let cancelled = false;
    void fetch('/api/public/config')
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { plans?: PlanRecord[] } | null) => {
        if (!cancelled && data && Array.isArray(data.plans)) {
          setPlans(data.plans);
        }
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);

  const previewTabs: Record<
    PreviewTab,
    {
      label: string;
      endpoint: string;
      method: string;
      status: string;
      latency: string;
      headers: string[];
      body: string;
      caption: string;
    }
  > = {
    primary: {
      label: t('1. API Principal', '1. Primary API'),
      method: 'POST',
      endpoint: '/v1/pagamentos-principal',
      status: '200 OK',
      latency: '42 ms',
      headers: [
        'Authorization: Bearer •••••••• (AES-256-GCM)',
        'X-ApiGrade-Mode: managed-vault',
        'X-Content-Type-Options: nosniff',
      ],
      body: `{
  "ok": true,
  "baseUrl": "https://api.apigrade.app/v1",
  "source": "${t('cofre-encriptado', 'encrypted-vault')}",
  "autoTest": "passed",
  "secondarySlots": 10
}`,
      caption: t(
        'Credenciais originais ficam sempre encriptadas no servidor. Nenhuma aplicação consumidora vê a chave real.',
        'Origin credentials remain encrypted on the server at all times. No consumer app ever sees your raw secret.'
      ),
    },
    secondary: {
      label: t('2. Até 10 Secundárias', '2. Up to 10 Secondary'),
      method: 'GET',
      endpoint: '/v1/checkout-01 · /v1/erp-02 · /v1/app-10',
      status: '200 OK',
      latency: '28 ms',
      headers: [
        'X-API-Key: ag_live_••••8f3a (hash SHA-256)',
        'X-RateLimit-Limit: 120/min',
        'X-ApiGrade-Isolation: enabled',
      ],
      body: `{
  "endpoint": "checkout-01",
  "parent": "pagamentos-principal",
  "keyStatus": "active",
  "revokableIndividually": true,
  "webhookBound": true
}`,
      caption: t(
        'Cada aplicação externa recebe URL, chave e limite próprios. Revogue uma sem derrubar as outras nove.',
        'Every external app receives its own URL, API key, and rate limit. Revoke one without affecting the others.'
      ),
    },
    webhook: {
      label: t('3. Webhook HMAC', '3. HMAC Webhook'),
      method: 'POST',
      endpoint: '/webhooks/wh-pagamentos-01',
      status: '202 Accepted',
      latency: '36 ms',
      headers: [
        'x-webhook-id: evt_9f2a4c18',
        'x-webhook-timestamp: 1798537392',
        'x-webhook-signature: sha256=7c4e…b91d',
      ],
      body: `{
  "ok": true,
  "event": "webhook.test",
  "test": true,
  "signatureVerified": true,
  "replayProtection": "active",
  "retryPolicy": "up to 3 attempts"
}`,
      caption: t(
        'Teste disparado automaticamente ao gerar cada webhook. Suporta reenvio idempotente, cURL e fila Dead Letter.',
        'Automatically verified on creation. Includes idempotent bulk replay, cURL inspection, and a Dead Letter Queue.'
      ),
    },
  };

  const faqItems = [
    {
      q: t(
        'Como funciona a geração automática de APIs e Webhooks no ApiGrade?',
        'How does automatic API and webhook provisioning work?'
      ),
      a: t(
        'Ao concluir o registo, o ApiGrade cria automaticamente o seu URL base, uma API principal gerida, uma API secundária funcional e um Webhook seguro com assinatura HMAC-SHA256, testando todos os endpoints em tempo real.',
        'Right after signup, ApiGrade provisions your base URL, a managed primary API, a working secondary API, and a signed HMAC-SHA256 webhook — automatically tested end to end.'
      ),
    },
    {
      q: t(
        'Como os Webhooks são protegidos contra acessos indevidos?',
        'How are webhooks protected against tampering and abuse?'
      ),
      a: t(
        'Os webhooks suportam assinatura HMAC-SHA256 com verificação de timestamp contra ataques de repetição, além de autenticação Bearer, Basic ou API Key e bloqueio SSRF por validação DNS.',
        'Webhooks use HMAC-SHA256 signatures with timestamp replay protection, Bearer/Basic/API Key auth options, and strict DNS-level SSRF blocking.'
      ),
    },
    {
      q: t(
        'Quantas APIs secundárias posso gerar a partir de uma API principal?',
        'How many secondary APIs can I create per primary API?'
      ),
      a: t(
        'É possível gerar até 10 APIs secundárias independentes por cada API principal, cada uma com chave própria em hash SHA-256, limite de requisições e webhook associado opcional.',
        'Up to 10 independent secondary APIs per primary API — each with its own SHA-256 hashed key, rate limit, and optional linked webhook.'
      ),
    },
    {
      q: t(
        'Preciso de cartão de crédito ou pagamento para testar?',
        'Do I need a credit card or payment to get started?'
      ),
      a: t(
        'Não. Os pagamentos online ainda não estão activos nesta fase de acesso antecipado. Pode criar conta, ligar APIs e testar webhooks livremente dentro dos limites disponíveis.',
        'No. Online payments are not enabled during this early access phase. You can sign up, connect APIs, and verify webhooks freely within the available plan quotas.'
      ),
    },
  ];

  const preview = previewTabs[activeTab];

  const scrollTo = (id: string) => {
    setMobileMenuOpen(false);
    const el = document.getElementById(id);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  };

  const numLocale = locale === 'en' ? 'en-US' : 'pt-PT';

  return (
    <div className="min-h-screen bg-[#F8FAFC] text-[#0F172A] flex flex-col">
      {/* Top Bar Contract: 3 zones */}
      <header className="sticky top-0 z-40 w-full bg-[#0F172A]/95 backdrop-blur border-b border-slate-800">
        <div className="max-w-7xl mx-auto px-5 sm:px-6 h-16 flex items-center justify-between gap-6">
          {/* Zone 1: Clean Brand Wordmark */}
          <button
            type="button"
            onClick={() => window.scrollTo({ top: 0, behavior: 'smooth' })}
            className="flex items-center gap-2.5 text-white whitespace-nowrap shrink-0 cursor-pointer"
          >
            <img src="/icon.svg" alt="" className="w-7 h-7 rounded-md shrink-0" />
            <span className="font-display text-lg font-bold tracking-tight">ApiGrade</span>
          </button>

          {/* Zone 2: Concise Single-Line Nav Links */}
          <nav
            aria-label={t('Navegação principal', 'Primary navigation')}
            className="hidden md:flex items-center gap-7 text-sm font-medium text-slate-300"
          >
            <button
              type="button"
              onClick={() => scrollTo('funcionalidades')}
              className="hover:text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              {t('Funcionalidades', 'Features')}
            </button>
            <button
              type="button"
              onClick={() => scrollTo('como-funciona')}
              className="hover:text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              {t('Como Funciona', 'How It Works')}
            </button>
            <button
              type="button"
              onClick={() => scrollTo('planos')}
              className="hover:text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              {t('Planos', 'Plans')}
            </button>
            <button
              type="button"
              onClick={() => scrollTo('seguranca')}
              className="hover:text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              {t('Segurança', 'Security')}
            </button>
            <button
              type="button"
              onClick={() => scrollTo('faq')}
              className="hover:text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              FAQ
            </button>
          </nav>

          {/* Zone 3: Language Switcher + Action Pair */}
          <div className="hidden md:flex items-center gap-3 shrink-0">
            <LanguageSwitcher variant="dark" compact />
            <button
              type="button"
              onClick={onLogin}
              className="px-3.5 py-2 text-sm font-medium text-slate-200 hover:text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              {t('Entrar', 'Sign In')}
            </button>
            <button
              type="button"
              onClick={onGetStarted}
              className="px-4 py-2 text-sm font-semibold text-white bg-[#1D4ED8] hover:bg-[#2563EB] rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              {t('Criar Conta Grátis', 'Start Free')}
            </button>
          </div>

          {/* Mobile Controls */}
          <div className="md:hidden flex items-center gap-2">
            <LanguageSwitcher variant="dark" compact />
            <button
              type="button"
              onClick={() => setMobileMenuOpen((v) => !v)}
              aria-label={mobileMenuOpen ? t('Fechar menu', 'Close menu') : t('Abrir menu', 'Open menu')}
              aria-expanded={mobileMenuOpen}
              className="p-2 text-slate-200 hover:text-white rounded-lg border border-slate-700"
            >
              {mobileMenuOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
            </button>
          </div>
        </div>

        {/* Mobile Drawer */}
        {mobileMenuOpen && (
          <div className="md:hidden bg-[#0F172A] border-t border-slate-800 px-5 py-4 space-y-3">
            <div className="flex flex-col gap-2 text-sm font-medium text-slate-200">
              <button type="button" onClick={() => scrollTo('funcionalidades')} className="text-left py-1.5 hover:text-white">
                {t('Funcionalidades', 'Features')}
              </button>
              <button type="button" onClick={() => scrollTo('como-funciona')} className="text-left py-1.5 hover:text-white">
                {t('Como Funciona', 'How It Works')}
              </button>
              <button type="button" onClick={() => scrollTo('planos')} className="text-left py-1.5 hover:text-white">
                {t('Planos', 'Plans')}
              </button>
              <button type="button" onClick={() => scrollTo('seguranca')} className="text-left py-1.5 hover:text-white">
                {t('Segurança', 'Security')}
              </button>
              <button type="button" onClick={() => scrollTo('faq')} className="text-left py-1.5 hover:text-white">
                FAQ
              </button>
            </div>
            <div className="pt-3 border-t border-slate-800 flex flex-col gap-2">
              <button
                type="button"
                onClick={() => {
                  setMobileMenuOpen(false);
                  onGetStarted();
                }}
                className="w-full py-2.5 text-sm font-semibold text-white bg-[#1D4ED8] hover:bg-[#2563EB] rounded-lg"
              >
                {t('Criar Conta Grátis', 'Start Free')}
              </button>
              <button
                type="button"
                onClick={() => {
                  setMobileMenuOpen(false);
                  onLogin();
                }}
                className="w-full py-2.5 text-sm font-medium text-slate-200 border border-slate-700 rounded-lg hover:bg-slate-800"
              >
                {t('Entrar no Painel', 'Sign In to Workspace')}
              </button>
            </div>
          </div>
        )}
      </header>

      {/* High-Contrast Hero */}
      <section className="relative bg-[#0F172A] text-white overflow-hidden border-b border-slate-800">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_top_right,rgba(29,78,216,0.34),transparent_55%)]"
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 opacity-20 [background-image:linear-gradient(to_right,#334155_1px,transparent_1px),linear-gradient(to_bottom,#334155_1px,transparent_1px)] [background-size:48px_48px]"
        />

        <div className="relative max-w-7xl mx-auto px-5 sm:px-6 pt-12 pb-16 lg:pt-16 lg:pb-20 grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-12 items-center">
          <div className="lg:col-span-6 space-y-6">
            <p className="text-xs sm:text-sm font-semibold tracking-wide text-sky-400">
              {t('Infraestrutura de APIs, Webhooks e Eventos', 'API, Webhook & Event Infrastructure')}
            </p>
            <h1
              className="font-display font-bold tracking-tight text-white leading-[1.06]"
              style={{ fontSize: 'clamp(2.25rem, 4.4vw, 3.85rem)' }}
            >
              {t(
                'Pare de quebrar integrações. Gere APIs e Webhooks em segundos.',
                'Stop breaking integrations. Ship APIs and webhooks in seconds.'
              )}
            </h1>
            <p className="text-base sm:text-lg text-slate-300 leading-relaxed max-w-xl">
              {t(
                'Conclua o registo e receba imediatamente o seu URL base, 1 API funcional e 1 Webhook assinado com HMAC-SHA256 e testado na hora. Crie até 10 APIs secundárias sem expor uma única credencial original.',
                'Sign up and instantly get your base URL, 1 working API, and 1 HMAC-SHA256 webhook tested live. Spin up to 10 secondary APIs without ever exposing an origin secret.'
              )}
            </p>

            <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3 pt-1">
              <button
                type="button"
                onClick={onGetStarted}
                className="px-6 py-3.5 text-sm sm:text-base font-semibold text-white bg-[#1D4ED8] hover:bg-[#2563EB] rounded-lg transition-colors flex items-center justify-center gap-2 whitespace-nowrap cursor-pointer"
              >
                <span>{t('Gerar Minha API Agora', 'Generate My API Now')}</span>
                <ArrowRight className="w-4 h-4 shrink-0" />
              </button>
              <button
                type="button"
                onClick={onLogin}
                className="px-5 py-3.5 text-sm sm:text-base font-medium text-slate-200 border border-slate-700 hover:border-slate-500 hover:text-white rounded-lg transition-colors whitespace-nowrap cursor-pointer"
              >
                {t('Já tenho conta', 'I already have an account')}
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-x-5 gap-y-2 pt-2 text-xs sm:text-sm text-slate-400">
              <span className="inline-flex items-center gap-1.5">
                <Check className="w-4 h-4 text-emerald-400 shrink-0" />
                {t('Provisionamento imediato', 'Instant provisioning')}
              </span>
              <span className="inline-flex items-center gap-1.5">
                <Check className="w-4 h-4 text-emerald-400 shrink-0" />
                {t('Sem cartão de crédito', 'No credit card required')}
              </span>
              <span className="inline-flex items-center gap-1.5">
                <Check className="w-4 h-4 text-emerald-400 shrink-0" />
                {t('Modo simples + ferramentas dev', 'Simple mode + dev tools')}
              </span>
            </div>
          </div>

          {/* Right Interactive Live Flow Console */}
          <div className="lg:col-span-6">
            <div className="rounded-xl border border-slate-700/80 bg-[#020617] overflow-hidden shadow-2xl shadow-black/40">
              <div
                className="grid grid-cols-3 border-b border-slate-800 bg-slate-900/70"
                role="tablist"
                aria-label={t('Fluxo de geração ApiGrade', 'ApiGrade provisioning flow')}
              >
                {(Object.keys(previewTabs) as PreviewTab[]).map((key) => {
                  const selected = activeTab === key;
                  return (
                    <button
                      key={key}
                      type="button"
                      role="tab"
                      aria-selected={selected}
                      onClick={() => setActiveTab(key)}
                      className={`px-3 py-3 text-xs font-semibold transition-colors whitespace-nowrap border-b-2 cursor-pointer ${
                        selected
                          ? 'border-[#3B82F6] text-white bg-slate-900'
                          : 'border-transparent text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      {previewTabs[key].label}
                    </button>
                  );
                })}
              </div>

              <div className="px-5 py-4 border-b border-slate-800 flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2.5 min-w-0 font-mono text-xs sm:text-sm">
                  <span className="px-2 py-0.5 rounded bg-blue-500/20 text-sky-300 font-semibold shrink-0">
                    {preview.method}
                  </span>
                  <span className="text-slate-200 truncate">{preview.endpoint}</span>
                </div>
                <div className="flex items-center gap-3 font-mono text-xs tabular-nums shrink-0">
                  <span className="text-emerald-400 font-semibold">{preview.status}</span>
                  <span className="text-slate-500">{preview.latency}</span>
                </div>
              </div>

              <div className="px-5 py-3.5 border-b border-slate-800/80 space-y-1.5 font-mono text-xs">
                <div className="text-[11px] font-sans font-semibold text-slate-500 mb-1">
                  {t('Cabeçalhos de segurança aplicados', 'Security headers applied')}
                </div>
                {preview.headers.map((h) => (
                  <div key={h} className="text-slate-300 truncate">
                    {h}
                  </div>
                ))}
              </div>

              <pre className="px-5 py-4 font-mono text-xs leading-relaxed text-sky-200 overflow-x-auto bg-[#020617]">
                {preview.body}
              </pre>

              <div className="px-5 py-3.5 border-t border-slate-800 bg-slate-900/50 text-xs text-slate-400 leading-relaxed">
                {preview.caption}
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Capability Strip */}
      <section className="bg-white border-b border-slate-200">
        <div className="max-w-7xl mx-auto px-5 sm:px-6 py-8 grid grid-cols-2 lg:grid-cols-4 gap-6 lg:gap-8">
          <div className="space-y-1">
            <div className="font-display text-2xl sm:text-3xl font-bold text-[#0F172A] tabular-nums">
              {t('Até 10', 'Up to 10')}
            </div>
            <p className="text-xs sm:text-sm text-slate-600 leading-snug">
              {t(
                'APIs secundárias e webhooks independentes por cada API principal',
                'Independent secondary APIs and webhooks per primary API'
              )}
            </p>
          </div>
          <div className="space-y-1">
            <div className="font-display text-2xl sm:text-3xl font-bold text-[#0F172A] tabular-nums">
              HMAC-SHA256
            </div>
            <p className="text-xs sm:text-sm text-slate-600 leading-snug">
              {t(
                'Assinatura criptográfica com timestamp anti-replay em cada evento',
                'Cryptographic signatures with timestamp replay protection'
              )}
            </p>
          </div>
          <div className="space-y-1">
            <div className="font-display text-2xl sm:text-3xl font-bold text-[#0F172A] tabular-nums">
              AES-256-GCM
            </div>
            <p className="text-xs sm:text-sm text-slate-600 leading-snug">
              {t(
                'Encriptação real de tokens, segredos e credenciais em repouso',
                'Authenticated encryption for tokens, secrets, and credentials at rest'
              )}
            </p>
          </div>
          <div className="space-y-1">
            <div className="font-display text-2xl sm:text-3xl font-bold text-[#0F172A] tabular-nums">
              {t('Ao vivo + DLQ', 'Live + DLQ')}
            </div>
            <p className="text-xs sm:text-sm text-slate-600 leading-snug">
              {t(
                'Monitorização em tempo real, inspecção cURL e reenvio em lote',
                'Live auto-refresh monitoring, cURL inspector, and bulk replay'
              )}
            </p>
          </div>
        </div>
      </section>

      {/* Bento Capabilities */}
      <section id="funcionalidades" className="max-w-7xl mx-auto px-5 sm:px-6 py-16 lg:py-20 space-y-10">
        <div className="max-w-2xl space-y-3">
          <p className="text-xs font-semibold text-[#1D4ED8]">
            {t('Plataforma completa de ponta a ponta', 'End-to-end platform')}
          </p>
          <h2 className="font-display text-3xl sm:text-4xl font-bold tracking-tight text-[#0F172A]">
            {t(
              'Simples para quem está a começar. Completo para equipas em produção.',
              'Simple for non-technical teams. Complete for production engineers.'
            )}
          </h2>
          <p className="text-base text-slate-600 leading-relaxed">
            {t(
              'Alterne entre o modo guiado e exemplos prontos em cURL, JavaScript, Node.js e Python dentro do mesmo painel.',
              'Switch smoothly between guided checklists and copy-ready cURL, JavaScript, Node.js, and Python snippets.'
            )}
          </p>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          <article className="lg:col-span-7 bg-white border border-slate-200 rounded-xl p-6 sm:p-8 flex flex-col justify-between gap-6">
            <div className="space-y-3">
              <div className="w-10 h-10 rounded-lg bg-blue-50 text-[#1D4ED8] flex items-center justify-center">
                <Terminal className="w-5 h-5" />
              </div>
              <h3 className="font-display text-xl sm:text-2xl font-bold text-[#0F172A]">
                {t('Auto-provisionamento no instante do registo', 'Instant provisioning at signup')}
              </h3>
              <p className="text-sm sm:text-base text-slate-600 leading-relaxed max-w-xl">
                {t(
                  'Não começa com ecrãs vazios. Assim que cria a conta, o ApiGrade gera o seu URL base, provisiona a primeira API principal, cria uma API secundária pronta a consumir e testa o webhook na hora.',
                  'No blank dashboards. The moment you register, ApiGrade creates your base URL, provisions your primary API, generates a ready-to-use secondary endpoint, and verifies your webhook.'
                )}
              </p>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-4 border-t border-slate-100 text-xs font-medium text-slate-700">
              <div className="bg-slate-50 border border-slate-200 rounded-lg p-3">
                {t('URL Base Gerado', 'Generated Base URL')}
                <div className="font-mono text-[11px] text-slate-500 mt-1 truncate">/v1/… & /webhooks/…</div>
              </div>
              <div className="bg-slate-50 border border-slate-200 rounded-lg p-3">
                {t('Chave Isolada', 'Isolated Key')}
                <div className="font-mono text-[11px] text-slate-500 mt-1 truncate">Hash SHA-256</div>
              </div>
              <div className="bg-slate-50 border border-slate-200 rounded-lg p-3">
                {t('Teste de Saúde', 'Health Verification')}
                <div className="font-mono text-[11px] text-emerald-700 mt-1 truncate">
                  {t('Automático ao gerar', 'Verified on creation')}
                </div>
              </div>
            </div>
          </article>

          <article className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-6 sm:p-8 flex flex-col justify-between gap-6">
            <div className="space-y-3">
              <div className="w-10 h-10 rounded-lg bg-slate-100 text-slate-900 flex items-center justify-center">
                <Layers className="w-5 h-5" />
              </div>
              <h3 className="font-display text-xl sm:text-2xl font-bold text-[#0F172A]">
                {t('Até 10 APIs secundárias por origem', 'Up to 10 secondary APIs per source')}
              </h3>
              <p className="text-sm sm:text-base text-slate-600 leading-relaxed">
                {t(
                  'Distribua dados da mesma API principal para Checkout, ERP, Mobile, CRM e parceiros com chaves, limites e webhooks separados.',
                  'Distribute a single primary API to Checkout, ERP, Mobile, CRM, and partners with separate keys, quotas, and webhooks.'
                )}
              </p>
            </div>
            <div className="pt-4 border-t border-slate-100 flex items-center justify-between text-xs font-medium text-slate-600">
              <span>{t('Rotação e revogação individual', 'Individual rotation & revocation')}</span>
              <span className="font-mono font-semibold text-[#1D4ED8] tabular-nums">01..10</span>
            </div>
          </article>

          <article className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-6 sm:p-8 flex flex-col justify-between gap-6">
            <div className="space-y-3">
              <div className="w-10 h-10 rounded-lg bg-slate-100 text-slate-900 flex items-center justify-center">
                <RefreshCw className="w-5 h-5" />
              </div>
              <h3 className="font-display text-xl sm:text-2xl font-bold text-[#0F172A]">
                {t('Logs ao vivo e replay em lote', 'Live logs & bulk replay')}
              </h3>
              <p className="text-sm sm:text-base text-slate-600 leading-relaxed">
                {t(
                  'Filtre eventos, inspeccione respostas HTTP, copie comandos cURL exactos e reenvie todas as falhas da Dead Letter Queue num clique.',
                  'Filter deliveries, inspect HTTP responses, copy exact cURL commands, and replay failed events from the DLQ in one click.'
                )}
              </p>
            </div>
            <div className="pt-4 border-t border-slate-100 flex items-center gap-2 text-xs font-mono text-slate-600">
              <Webhook className="w-4 h-4 text-[#1D4ED8] shrink-0" />
              <span>x-webhook-redelivery: true</span>
            </div>
          </article>

          <article className="lg:col-span-7 bg-[#0F172A] text-white rounded-xl p-6 sm:p-8 flex flex-col justify-between gap-6 border border-slate-800">
            <div className="space-y-3">
              <div className="w-10 h-10 rounded-lg bg-blue-500/20 text-sky-400 flex items-center justify-center">
                <Radar className="w-5 h-5" />
              </div>
              <h3 className="font-display text-xl sm:text-2xl font-bold text-white">
                {t('Detecção automática de APIs externas', 'Automatic external API discovery')}
              </h3>
              <p className="text-sm sm:text-base text-slate-300 leading-relaxed max-w-xl">
                {t(
                  'Adicione o URL base de gateways de pagamento, CRMs ou serviços próprios. O sistema detecta métodos HTTP, autenticação e segurança antes de gerar os endpoints consumidores.',
                  'Paste the base URL of any payment gateway, CRM, or internal service. ApiGrade inspects HTTP methods, auth schemes, and security before generating consumers.'
                )}
              </p>
            </div>
            <div className="pt-4 border-t border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <span className="text-xs sm:text-sm text-slate-300">
                {t(
                  'Compatível com qualquer API REST / JSON e webhooks HMAC.',
                  'Works with any REST / JSON API and HMAC webhooks.'
                )}
              </span>
              <button
                type="button"
                onClick={onGetStarted}
                className="inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs sm:text-sm font-semibold text-[#0F172A] bg-white hover:bg-slate-100 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <span>{t('Testar Agora', 'Try It Now')}</span>
                <ArrowRight className="w-4 h-4" />
              </button>
            </div>
          </article>
        </div>
      </section>

      {/* How It Works */}
      <section id="como-funciona" className="bg-white border-y border-slate-200">
        <div className="max-w-7xl mx-auto px-5 sm:px-6 py-16 lg:py-20 space-y-12">
          <div className="flex flex-col md:flex-row md:items-end justify-between gap-6">
            <div className="max-w-2xl space-y-3">
              <p className="text-xs font-semibold text-[#1D4ED8]">
                {t('Fluxo directo em 3 passos', 'Simple 3-step flow')}
              </p>
              <h2 className="font-display text-3xl sm:text-4xl font-bold tracking-tight text-[#0F172A]">
                {t(
                  'Da criação de conta ao webhook verificado em menos de dois minutos.',
                  'From signup to a verified webhook in under two minutes.'
                )}
              </h2>
            </div>
            <button
              type="button"
              onClick={onGetStarted}
              className="self-start md:self-auto px-5 py-2.5 text-sm font-semibold text-white bg-[#0F172A] hover:bg-slate-800 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              {t('Começar Passo 01', 'Start Step 01')}
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-8">
            <div className="border-t-2 border-[#1D4ED8] pt-5 space-y-3">
              <div className="font-mono text-sm font-semibold text-[#1D4ED8] tabular-nums">01</div>
              <h3 className="font-display text-xl font-bold text-[#0F172A]">
                {t('Crie a sua conta gratuita', 'Create your free account')}
              </h3>
              <p className="text-sm text-slate-600 leading-relaxed">
                {t(
                  'O ApiGrade gera e testa automaticamente o seu URL base, a primeira API e um Webhook assinado para começar imediatamente.',
                  'ApiGrade automatically generates and verifies your base URL, initial API, and signed webhook right away.'
                )}
              </p>
            </div>

            <div className="border-t-2 border-slate-300 pt-5 space-y-3">
              <div className="font-mono text-sm font-semibold text-slate-500 tabular-nums">02</div>
              <h3 className="font-display text-xl font-bold text-[#0F172A]">
                {t('Gere até 10 APIs ou ligue apps externas', 'Generate up to 10 APIs or connect external apps')}
              </h3>
              <p className="text-sm text-slate-600 leading-relaxed">
                {t(
                  'Multiplique a sua API principal em endpoints independentes ou importe APIs externas com detecção automática de autenticação.',
                  'Split a primary API into isolated endpoints or inspect external APIs with automatic auth detection.'
                )}
              </p>
            </div>

            <div className="border-t-2 border-slate-300 pt-5 space-y-3">
              <div className="font-mono text-sm font-semibold text-slate-500 tabular-nums">03</div>
              <h3 className="font-display text-xl font-bold text-[#0F172A]">
                {t('Monitorize ao vivo e reenvie falhas', 'Monitor live and replay failures')}
              </h3>
              <p className="text-sm text-slate-600 leading-relaxed">
                {t(
                  'Acompanhe entregas, latência, resposta HTTP e assinatura HMAC. Corrija o destino e faça replay sem perder eventos.',
                  'Track deliveries, latency, HTTP responses, and HMAC signatures. Fix endpoints and replay without losing events.'
                )}
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* Live Plans Section from Neon Postgres (No Payments Yet) */}
      {plans.length > 0 && (
        <section id="planos" className="max-w-7xl mx-auto w-full px-5 sm:px-6 py-16 lg:py-20 space-y-10">
          <div className="max-w-2xl space-y-3">
            <p className="text-xs font-semibold text-[#1D4ED8]">
              {t('Planos e limites disponíveis', 'Available plans & quotas')}
            </p>
            <h2 className="font-display text-3xl sm:text-4xl font-bold tracking-tight text-[#0F172A]">
              {t('Comece sem pagamentos nesta fase.', 'Start without payments during early access.')}
            </h2>
            <p className="text-base text-slate-600 leading-relaxed">
              {t(
                'A cobrança online ainda não está activa. Escolha o nível de limites que precisa para testar e operar os seus fluxos.',
                'Online billing is not active yet. Explore the quota tiers available to test and operate your workflows.'
              )}
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
            {plans.map((plan) => (
              <div
                key={plan.id}
                className="bg-white border border-slate-200 rounded-xl p-6 flex flex-col justify-between gap-6"
              >
                <div className="space-y-4">
                  <div>
                    <div className="text-xs text-slate-500">{plan.audience || t('Acesso antecipado', 'Early access')}</div>
                    <h3 className="font-display text-xl font-bold text-[#0F172A] mt-0.5">{plan.name}</h3>
                  </div>
                  <div className="text-sm font-medium text-slate-700">
                    {t('Sem cobrança online por agora', 'No online payment yet')}
                  </div>
                  <ul className="space-y-2 text-xs sm:text-sm text-slate-600 pt-3 border-t border-slate-100">
                    <li className="flex items-center gap-2">
                      <Check className="w-4 h-4 text-emerald-600 shrink-0" />
                      <span>
                        {t(`Até ${plan.maxPrimaryApis} APIs principais`, `Up to ${plan.maxPrimaryApis} primary APIs`)}
                      </span>
                    </li>
                    <li className="flex items-center gap-2">
                      <Check className="w-4 h-4 text-emerald-600 shrink-0" />
                      <span>
                        {t(
                          `Até ${plan.maxSecondaryPerPrimary} secundárias por API`,
                          `Up to ${plan.maxSecondaryPerPrimary} secondary per API`
                        )}
                      </span>
                    </li>
                    <li className="flex items-center gap-2">
                      <Check className="w-4 h-4 text-emerald-600 shrink-0" />
                      <span>
                        {t(`Até ${plan.maxWebhooks} webhooks activos`, `Up to ${plan.maxWebhooks} active webhooks`)}
                      </span>
                    </li>
                    <li className="flex items-center gap-2">
                      <Check className="w-4 h-4 text-emerald-600 shrink-0" />
                      <span>
                        {plan.maxRequestsPerMonth.toLocaleString(numLocale)} {t('pedidos / mês', 'requests / mo')}
                      </span>
                    </li>
                  </ul>
                </div>
                <button
                  type="button"
                  onClick={onGetStarted}
                  className="w-full py-2.5 px-4 text-sm font-semibold text-white bg-[#0F172A] hover:bg-slate-800 rounded-lg transition-colors cursor-pointer"
                >
                  {t('Começar com', 'Start with')} {plan.name}
                </button>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Security Section */}
      <section id="seguranca" className="max-w-7xl mx-auto w-full px-5 sm:px-6 pb-16 lg:pb-20">
        <div className="rounded-2xl bg-[#0F172A] text-white p-7 sm:p-10 lg:p-12 border border-slate-800 grid grid-cols-1 lg:grid-cols-12 gap-10 items-center">
          <div className="lg:col-span-5 space-y-4">
            <div className="w-11 h-11 rounded-lg bg-blue-500/20 text-sky-400 flex items-center justify-center">
              <ShieldCheck className="w-6 h-6" />
            </div>
            <h2 className="font-display text-3xl sm:text-4xl font-bold tracking-tight">
              {t(
                'Segurança de produção desde a primeira requisição.',
                'Production security from the very first request.'
              )}
            </h2>
            <p className="text-sm sm:text-base text-slate-300 leading-relaxed">
              {t(
                'Todas as regras críticas correm exclusivamente no servidor com persistência real em PostgreSQL. Nenhuma credencial ou segredo HMAC é exposto no cliente.',
                'Every critical rule executes server-side with live PostgreSQL persistence. Zero credentials or HMAC secrets are ever leaked to the browser.'
              )}
            </p>
          </div>

          <div className="lg:col-span-7 grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-5 space-y-1.5">
              <div className="flex items-center gap-2 text-sm font-semibold text-white">
                <KeyRound className="w-4 h-4 text-sky-400 shrink-0" />
                {t('Encriptação AES-256-GCM', 'AES-256-GCM Encryption')}
              </div>
              <p className="text-xs sm:text-sm text-slate-400 leading-relaxed">
                {t(
                  'Tokens de origem e segredos de assinatura guardados com chave mestra fora do código.',
                  'Origin tokens and signing secrets encrypted with a key managed outside the codebase.'
                )}
              </p>
            </div>
            <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-5 space-y-1.5">
              <div className="flex items-center gap-2 text-sm font-semibold text-white">
                <ShieldCheck className="w-4 h-4 text-sky-400 shrink-0" />
                {t('Bloqueio SSRF e DNS', 'SSRF & DNS Protection')}
              </div>
              <p className="text-xs sm:text-sm text-slate-400 leading-relaxed">
                {t(
                  'Validação rigorosa de URLs e IPs privados impede pedidos indevidos à rede interna.',
                  'Strict URL and private IP blocking prevents unauthorized internal network calls.'
                )}
              </p>
            </div>
            <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-5 space-y-1.5">
              <div className="flex items-center gap-2 text-sm font-semibold text-white">
                <Webhook className="w-4 h-4 text-sky-400 shrink-0" />
                HMAC + Timestamp
              </div>
              <p className="text-xs sm:text-sm text-slate-400 leading-relaxed">
                {t(
                  'Cada webhook inclui assinatura verificável e janela anti-replay para travar fraudes.',
                  'Every webhook includes verifiable signatures and a replay-prevention window.'
                )}
              </p>
            </div>
            <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-5 space-y-1.5">
              <div className="flex items-center gap-2 text-sm font-semibold text-white">
                <Layers className="w-4 h-4 text-sky-400 shrink-0" />
                {t('RBAC e Sessões HttpOnly', 'RBAC & HttpOnly Sessions')}
              </div>
              <p className="text-xs sm:text-sm text-slate-400 leading-relaxed">
                {t(
                  'Protecção CSRF, rate limiting, auditoria de acções e suporte a 2FA TOTP.',
                  'CSRF protection, rate limiting, audit logging, and TOTP 2FA support.'
                )}
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* FAQ */}
      <section id="faq" className="max-w-4xl mx-auto w-full px-5 sm:px-6 pb-16 lg:pb-20 space-y-8">
        <div className="space-y-2 text-center">
          <p className="text-xs font-semibold text-[#1D4ED8]">
            {t('Perguntas frequentes', 'Frequently asked questions')}
          </p>
          <h2 className="font-display text-3xl sm:text-4xl font-bold tracking-tight text-[#0F172A]">
            {t('Respostas directas antes de começar', 'Direct answers before you start')}
          </h2>
        </div>

        <div className="divide-y divide-slate-200 border-y border-slate-200 bg-white rounded-xl overflow-hidden">
          {faqItems.map((item, idx) => {
            const isOpen = openFaq === idx;
            return (
              <div key={item.q}>
                <button
                  type="button"
                  onClick={() => setOpenFaq(isOpen ? -1 : idx)}
                  aria-expanded={isOpen}
                  className="w-full px-5 sm:px-6 py-4 text-left flex items-center justify-between gap-4 hover:bg-slate-50 transition-colors cursor-pointer"
                >
                  <span className="text-sm sm:text-base font-semibold text-[#0F172A]">{item.q}</span>
                  <ChevronDown
                    className={`w-4 h-4 text-slate-500 shrink-0 transition-transform ${isOpen ? 'rotate-180' : ''}`}
                  />
                </button>
                {isOpen && (
                  <div className="px-5 sm:px-6 pb-5 text-sm text-slate-600 leading-relaxed">{item.a}</div>
                )}
              </div>
            );
          })}
        </div>
      </section>

      {/* Final Conversion Band */}
      <section className="bg-[#1D4ED8] text-white">
        <div className="max-w-7xl mx-auto px-5 sm:px-6 py-14 lg:py-16 flex flex-col lg:flex-row lg:items-center justify-between gap-8">
          <div className="max-w-2xl space-y-3">
            <h2 className="font-display text-3xl sm:text-4xl font-bold tracking-tight">
              {t(
                'A sua próxima integração não precisa de semanas. Coloque no ar agora.',
                'Your next integration should not take weeks. Launch it now.'
              )}
            </h2>
            <p className="text-base text-blue-100 leading-relaxed">
              {t(
                'Crie a sua conta em segundos e receba URL Base, API principal, endpoint secundário e Webhook HMAC já testados.',
                'Create your account in seconds and receive a tested Base URL, primary API, secondary endpoint, and HMAC webhook.'
              )}
            </p>
          </div>
          <button
            type="button"
            onClick={onGetStarted}
            className="px-7 py-4 text-sm sm:text-base font-bold text-[#0F172A] bg-white hover:bg-slate-100 rounded-lg transition-colors flex items-center justify-center gap-2 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <span>{t('Criar Conta e Gerar Minha API', 'Create Account & Generate API')}</span>
            <ArrowRight className="w-4 h-4 shrink-0" />
          </button>
        </div>
      </section>

      {/* Quiet Footer — Site Logo Icon acts as discreet Admin Entry */}
      <footer className="bg-[#0F172A] text-slate-400 border-t border-slate-800">
        <div className="max-w-7xl mx-auto px-5 sm:px-6 py-8 flex flex-col md:flex-row md:items-center justify-between gap-6">
          <div className="space-y-1">
            <div className="font-display text-base font-bold text-white tracking-tight">ApiGrade</div>
            <p className="text-xs text-slate-500">
              © {new Date().getFullYear()} ApiGrade.{' '}
              {t('Gestão segura de APIs, Webhooks e Eventos.', 'Secure API, Webhook & Event Management.')}
            </p>
          </div>

          <nav
            aria-label={t('Links legais e preferências', 'Legal links and preferences')}
            className="flex flex-wrap items-center gap-x-5 gap-y-2 text-xs text-slate-400"
          >
            <button type="button" onClick={() => onNavigate('/sobre')} className="hover:text-white transition-colors cursor-pointer">
              {t('Sobre', 'About')}
            </button>
            <button type="button" onClick={() => onNavigate('/privacidade')} className="hover:text-white transition-colors cursor-pointer">
              {t('Privacidade', 'Privacy')}
            </button>
            <button type="button" onClick={() => onNavigate('/termos')} className="hover:text-white transition-colors cursor-pointer">
              {t('Termos', 'Terms')}
            </button>
            <button type="button" onClick={() => onNavigate('/cookies')} className="hover:text-white transition-colors cursor-pointer">
              Cookies
            </button>
            <button
              type="button"
              onClick={() => window.dispatchEvent(new Event('apigrade:open-cookie-prefs'))}
              className="hover:text-white transition-colors cursor-pointer"
            >
              {t('Preferências de cookies', 'Cookie preferences')}
            </button>
            <PWAInstallButton />
          </nav>

          <div className="flex items-center gap-3 md:justify-end">
            <LanguageSwitcher variant="dark" compact />
            <button
              type="button"
              onClick={onAdminAccess}
              aria-label="ApiGrade"
              title="ApiGrade"
              className="p-1.5 rounded-lg opacity-80 hover:opacity-100 hover:bg-slate-800/80 transition-all cursor-pointer"
            >
              <img src="/icon.svg" alt="ApiGrade" className="w-6 h-6 rounded" />
            </button>
          </div>
        </div>
      </footer>
    </div>
  );
};
