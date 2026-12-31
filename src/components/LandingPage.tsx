import React, { useEffect, useState } from 'react';
import {
  ArrowRight,
  Check,
  ChevronDown,
  Cpu,
  KeyRound,
  Layers,
  Menu,
  Radar,
  RefreshCw,
  ShieldCheck,
  Terminal,
  Webhook,
  X,
  Zap,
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
      label: t('API Principal', 'Primary API'),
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
        'As credenciais originais ficam encriptadas no servidor. Nenhuma aplicação externa vê a chave real.',
        'Origin credentials stay encrypted on the server. No consumer app ever sees your raw secret.'
      ),
    },
    secondary: {
      label: t('10 Secundárias', '10 Secondary'),
      method: 'GET',
      endpoint: '/v1/checkout-01 · /v1/erp-02',
      status: '200 OK',
      latency: '28 ms',
      headers: [
        'X-API-Key: ag_live_••••8f3a (SHA-256)',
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
        'Cada app ligada recebe URL, chave e limite próprios. Revogue uma sem derrubar as outras.',
        'Every connected app gets its own URL, API key, and rate limit. Revoke one without breaking the rest.'
      ),
    },
    webhook: {
      label: t('Webhook HMAC', 'HMAC Webhook'),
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
  "signatureVerified": true,
  "replayProtection": "active",
  "retryPolicy": "up to 3 attempts"
}`,
      caption: t(
        'Assinatura HMAC-SHA256 automática com protecção anti-repetição, cURL e reenvio de falhas.',
        'Automatic HMAC-SHA256 signatures with replay protection, cURL inspection, and bulk replay.'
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
        'Ao concluir o registo, o ApiGrade cria automaticamente o seu URL base, uma API principal gerida, uma API secundária funcional e um Webhook seguro com assinatura HMAC-SHA256, testando tudo na hora.',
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
        'Preciso de cartão de crédito ou pagamento para começar?',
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
      {/* Top Bar — 3 clean zones */}
      <header className="sticky top-0 z-40 w-full bg-[#090E1A]/90 backdrop-blur-md border-b border-white/10">
        <div className="max-w-7xl mx-auto px-5 sm:px-6 h-16 flex items-center justify-between gap-6">
          <button
            type="button"
            onClick={() => window.scrollTo({ top: 0, behavior: 'smooth' })}
            className="flex items-center gap-2.5 text-white whitespace-nowrap shrink-0 cursor-pointer"
          >
            <img src="/icon.svg" alt="" className="w-7 h-7 rounded-md shrink-0" />
            <span className="font-display text-lg font-bold tracking-tight">ApiGrade</span>
          </button>

          <nav
            aria-label={t('Navegação principal', 'Primary navigation')}
            className="hidden md:flex items-center gap-7 text-sm font-medium text-slate-300"
          >
            <button type="button" onClick={() => scrollTo('funcionalidades')} className="hover:text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer">
              {t('Funcionalidades', 'Features')}
            </button>
            <button type="button" onClick={() => scrollTo('como-funciona')} className="hover:text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer">
              {t('Como Funciona', 'How It Works')}
            </button>
            <button type="button" onClick={() => scrollTo('planos')} className="hover:text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer">
              {t('Planos', 'Plans')}
            </button>
            <button type="button" onClick={() => scrollTo('seguranca')} className="hover:text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer">
              {t('Segurança', 'Security')}
            </button>
            <button type="button" onClick={() => scrollTo('faq')} className="hover:text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer">
              FAQ
            </button>
          </nav>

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
              className="cta-gloss px-4 py-2 text-sm font-semibold text-white bg-[#1D4ED8] hover:bg-[#2563EB] rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer shadow-lg shadow-blue-950/50"
            >
              {t('Criar Conta', 'Create Account')}
            </button>
          </div>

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

        {mobileMenuOpen && (
          <div className="md:hidden bg-[#090E1A] border-t border-slate-800 px-5 py-4 space-y-3">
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
                {t('Criar Conta', 'Create Account')}
              </button>
              <button
                type="button"
                onClick={() => {
                  setMobileMenuOpen(false);
                  onLogin();
                }}
                className="w-full py-2.5 text-sm font-medium text-slate-200 border border-slate-700 rounded-lg hover:bg-slate-800"
              >
                {t('Entrar', 'Sign In')}
              </button>
            </div>
          </div>
        )}
      </header>

      {/* High-Impact Hero with Lightweight Pure CSS 3D Stage */}
      <section className="relative bg-[#090E1A] text-white overflow-hidden border-b border-slate-800/80">
        {/* Subtle depth lighting + masked grid (compositor-friendly) */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_65%_55%_at_75%_30%,rgba(29,78,216,0.38),transparent_65%),radial-gradient(ellipse_50%_45%_at_15%_85%,rgba(14,165,233,0.16),transparent_60%)]"
        />
        <div aria-hidden="true" className="pointer-events-none absolute inset-0 hero-mesh-grid" />

        <div className="relative max-w-7xl mx-auto px-5 sm:px-6 pt-12 pb-16 lg:pt-20 lg:pb-24 grid grid-cols-1 lg:grid-cols-12 gap-12 lg:gap-10 items-center">
          {/* Left Copy & Aggressive CTA */}
          <div className="lg:col-span-6 space-y-6">
            <p className="text-xs sm:text-sm font-semibold tracking-wide text-sky-400">
              {t('Infraestrutura de APIs, Webhooks e Eventos em tempo real', 'Real-time API, Webhook & Event Infrastructure')}
            </p>
            <h1 className="font-display text-[clamp(2.25rem,4.5vw,3.95rem)] font-extrabold tracking-tight text-white leading-[1.03]">
              {t(
                'Pare de perder integrações. Lance APIs e Webhooks agora.',
                'Stop losing integrations. Launch APIs and webhooks now.'
              )}
            </h1>
            <p className="text-base sm:text-lg text-slate-300 leading-relaxed max-w-xl">
              {t(
                'Crie a conta e receba na hora o seu URL base, 1 API pronta, 1 Webhook assinado com HMAC-SHA256 e até 10 ligações secundárias — sem expor nenhuma chave original.',
                'Sign up and instantly get your base URL, 1 working API, 1 HMAC-SHA256 webhook, and up to 10 isolated secondary endpoints — without exposing a single origin secret.'
              )}
            </p>

            {/* Bold Primary Conversion Pair */}
            <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3.5 pt-2">
              <button
                type="button"
                onClick={onGetStarted}
                className="cta-gloss px-7 py-4 text-sm sm:text-base font-bold text-white bg-[#1D4ED8] hover:bg-[#2563EB] rounded-xl transition-all flex items-center justify-center gap-2.5 whitespace-nowrap cursor-pointer shadow-xl shadow-blue-950/60 hover:-translate-y-0.5"
              >
                <span>{t('Criar Conta', 'Create Account')}</span>
                <ArrowRight className="w-4 h-4 shrink-0" />
              </button>
              <button
                type="button"
                onClick={onLogin}
                className="px-6 py-4 text-sm sm:text-base font-semibold text-slate-100 bg-white/5 hover:bg-white/10 border border-white/15 hover:border-white/30 rounded-xl transition-colors whitespace-nowrap cursor-pointer"
              >
                {t('Entrar no Painel', 'Sign In to Workspace')}
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-x-6 gap-y-2 pt-3 text-xs sm:text-sm text-slate-300">
              <span className="inline-flex items-center gap-1.5">
                <Check className="w-4 h-4 text-emerald-400 shrink-0" />
                {t('Pronto em segundos', 'Ready in seconds')}
              </span>
              <span className="inline-flex items-center gap-1.5">
                <Check className="w-4 h-4 text-emerald-400 shrink-0" />
                {t('Sem cartão de crédito', 'No credit card')}
              </span>
              <span className="inline-flex items-center gap-1.5">
                <Check className="w-4 h-4 text-emerald-400 shrink-0" />
                {t('Testes em 1 clique', 'One-click live tests')}
              </span>
            </div>
          </div>

          {/* Right Lightweight Pure-CSS 3D Layered Architecture Stage */}
          <div className="lg:col-span-6 stage-3d">
            <div className="scene-3d max-w-xl mx-auto lg:ml-auto">
              {/* Back Depth Plane (CSS 3D Shadow Wireframe) */}
              <div
                aria-hidden="true"
                className="hidden lg:block plane-3d-back absolute inset-0 rounded-2xl border border-blue-500/25 bg-gradient-to-br from-blue-950/60 to-slate-950/80 shadow-2xl shadow-blue-950/50"
              />

              {/* Main Elevated Console Plane */}
              <div className="plane-3d-main relative rounded-2xl border border-slate-700/80 bg-[#050A15]/95 backdrop-blur-sm overflow-hidden shadow-2xl shadow-black/70">
                <div
                  className="grid grid-cols-3 border-b border-slate-800 bg-slate-900/80"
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
                        className={`px-3 py-3.5 text-xs font-semibold transition-colors whitespace-nowrap border-b-2 cursor-pointer ${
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
                    <span className="text-slate-100 truncate">{preview.endpoint}</span>
                  </div>
                  <div className="flex items-center gap-3 font-mono text-xs tabular-nums shrink-0">
                    <span className="text-emerald-400 font-semibold">{preview.status}</span>
                    <span className="text-slate-500">{preview.latency}</span>
                  </div>
                </div>

                <div className="px-5 py-3.5 border-b border-slate-800/80 space-y-1.5 font-mono text-xs">
                  <div className="text-[11px] font-sans font-semibold text-slate-500 mb-1">
                    {t('Protecções activas automaticamente', 'Active security headers')}
                  </div>
                  {preview.headers.map((h) => (
                    <div key={h} className="text-slate-300 truncate">
                      {h}
                    </div>
                  ))}
                </div>

                <pre className="px-5 py-4 font-mono text-xs leading-relaxed text-sky-200 overflow-x-auto bg-[#030712]">
                  {preview.body}
                </pre>

                <div className="px-5 py-3.5 border-t border-slate-800 bg-slate-900/60 text-xs text-slate-300 leading-relaxed">
                  {preview.caption}
                </div>
              </div>

              {/* Floating Front 3D Card A (Top-Right) */}
              <div
                aria-hidden="true"
                className="hidden lg:flex plane-3d-front-a absolute -top-6 -right-6 items-center gap-2.5 rounded-xl border border-slate-700 bg-slate-900/95 px-3.5 py-2.5 shadow-xl shadow-black/50 backdrop-blur"
              >
                <div className="w-8 h-8 rounded-lg bg-emerald-500/15 text-emerald-400 flex items-center justify-center shrink-0">
                  <ShieldCheck className="w-4 h-4" />
                </div>
                <div className="text-left leading-tight">
                  <div className="text-[11px] font-semibold text-white">HMAC-SHA256</div>
                  <div className="text-[10px] font-mono text-emerald-400 tabular-nums">
                    {t('Assinatura verificada', 'Signature verified')}
                  </div>
                </div>
              </div>

              {/* Floating Front 3D Card B (Bottom-Left) */}
              <div
                aria-hidden="true"
                className="hidden lg:flex plane-3d-front-b absolute -bottom-6 -left-7 items-center gap-2.5 rounded-xl border border-slate-700 bg-slate-900/95 px-3.5 py-2.5 shadow-xl shadow-black/50 backdrop-blur"
              >
                <div className="w-8 h-8 rounded-lg bg-blue-500/20 text-sky-400 flex items-center justify-center shrink-0">
                  <Cpu className="w-4 h-4" />
                </div>
                <div className="text-left leading-tight">
                  <div className="text-[11px] font-semibold text-white">
                    {t('1 → 10 APIs & MCP', '1 → 10 APIs & MCP')}
                  </div>
                  <div className="text-[10px] font-mono text-slate-400 tabular-nums">
                    {t('AES-256-GCM · Isolado', 'AES-256-GCM · Isolated')}
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Crisp Spec Strip */}
      <section className="bg-white border-b border-slate-200">
        <div className="max-w-7xl mx-auto px-5 sm:px-6 py-8 grid grid-cols-2 lg:grid-cols-4 gap-6 lg:gap-8">
          <div className="space-y-1">
            <div className="font-display text-2xl sm:text-3xl font-extrabold text-[#0F172A] tabular-nums">
              {t('Até 10', 'Up to 10')}
            </div>
            <p className="text-xs sm:text-sm text-slate-600 leading-snug">
              {t(
                'APIs secundárias e webhooks isolados por cada API principal',
                'Isolated secondary APIs and webhooks per primary API'
              )}
            </p>
          </div>
          <div className="space-y-1">
            <div className="font-display text-2xl sm:text-3xl font-extrabold text-[#0F172A] tabular-nums">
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
            <div className="font-display text-2xl sm:text-3xl font-extrabold text-[#0F172A] tabular-nums">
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
            <div className="font-display text-2xl sm:text-3xl font-extrabold text-[#0F172A] tabular-nums">
              {t('MCP + REST', 'MCP + REST')}
            </div>
            <p className="text-xs sm:text-sm text-slate-600 leading-snug">
              {t(
                'Integre sistemas tradicionais, webhooks e agentes num só painel',
                'Connect traditional apps, webhooks, and agents in one workspace'
              )}
            </p>
          </div>
        </div>
      </section>

      {/* Bento Capabilities */}
      <section id="funcionalidades" className="max-w-7xl mx-auto px-5 sm:px-6 py-16 lg:py-22 space-y-10">
        <div className="flex flex-col md:flex-row md:items-end justify-between gap-6">
          <div className="max-w-2xl space-y-3">
            <p className="text-xs font-semibold text-[#1D4ED8] uppercase tracking-wider">
              {t('Tudo num único painel', 'Everything in one workspace')}
            </p>
            <h2 className="font-display text-3xl sm:text-4xl font-extrabold tracking-tight text-[#0F172A]">
              {t(
                'Fácil para começar. Forte o suficiente para produção.',
                'Easy to start. Strong enough for production.'
              )}
            </h2>
            <p className="text-base text-slate-600 leading-relaxed">
              {t(
                'Linguagem clara para quem não é programador e ferramentas completas — cURL, JavaScript, Node.js, Python e MCP — para equipas técnicas.',
                'Clear copy for non-technical teams alongside full cURL, JavaScript, Node.js, Python, and MCP tooling for developers.'
              )}
            </p>
          </div>
          <button
            type="button"
            onClick={onGetStarted}
            className="self-start md:self-auto px-5 py-3 text-sm font-semibold text-white bg-[#0F172A] hover:bg-slate-800 rounded-xl transition-colors flex items-center gap-2 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <span>{t('Criar Conta', 'Create Account')}</span>
            <ArrowRight className="w-4 h-4" />
          </button>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          <article className="lg:col-span-7 bg-white border border-slate-200 rounded-2xl p-6 sm:p-8 flex flex-col justify-between gap-6 transition-colors hover:border-slate-300">
            <div className="space-y-3">
              <div className="w-10 h-10 rounded-xl bg-blue-50 text-[#1D4ED8] flex items-center justify-center">
                <Terminal className="w-5 h-5" />
              </div>
              <h3 className="font-display text-xl sm:text-2xl font-bold text-[#0F172A]">
                {t('Pronto a usar no instante do registo', 'Ready to run the moment you sign up')}
              </h3>
              <p className="text-sm sm:text-base text-slate-600 leading-relaxed max-w-xl">
                {t(
                  'Esqueça ecrãs vazios. Ao criar conta, o ApiGrade gera o seu URL base, a primeira API principal, uma cópia secundária e um Webhook HMAC já verificado.',
                  'Skip blank dashboards. Registration automatically creates your base URL, primary API, secondary endpoint, and verified HMAC webhook.'
                )}
              </p>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-4 border-t border-slate-100 text-xs font-medium text-slate-700">
              <div className="bg-slate-50 border border-slate-200 rounded-xl p-3">
                {t('URL Base Gerado', 'Generated Base URL')}
                <div className="font-mono text-[11px] text-slate-500 mt-1 truncate">/v1/… & /webhooks/…</div>
              </div>
              <div className="bg-slate-50 border border-slate-200 rounded-xl p-3">
                {t('Chave Protegida', 'Protected Key')}
                <div className="font-mono text-[11px] text-slate-500 mt-1 truncate">Hash SHA-256</div>
              </div>
              <div className="bg-slate-50 border border-slate-200 rounded-xl p-3">
                {t('Teste Automático', 'Automatic Check')}
                <div className="font-mono text-[11px] text-emerald-700 mt-1 truncate">
                  {t('Individual e em lote', 'Single & batch test')}
                </div>
              </div>
            </div>
          </article>

          <article className="lg:col-span-5 bg-white border border-slate-200 rounded-2xl p-6 sm:p-8 flex flex-col justify-between gap-6 transition-colors hover:border-slate-300">
            <div className="space-y-3">
              <div className="w-10 h-10 rounded-xl bg-slate-100 text-slate-900 flex items-center justify-center">
                <Layers className="w-5 h-5" />
              </div>
              <h3 className="font-display text-xl sm:text-2xl font-bold text-[#0F172A]">
                {t('Até 10 APIs secundárias por origem', 'Up to 10 secondary APIs per source')}
              </h3>
              <p className="text-sm sm:text-base text-slate-600 leading-relaxed">
                {t(
                  'Partilhe a mesma API com Checkout, ERP, Mobile, CRM e parceiros usando chaves, nomes, cores e webhooks independentes.',
                  'Share one primary API with Checkout, ERP, Mobile, CRM, and partners using separate keys, names, tags, and webhooks.'
                )}
              </p>
            </div>
            <div className="pt-4 border-t border-slate-100 flex items-center justify-between text-xs font-medium text-slate-600">
              <span>{t('Rotação e revogação individual', 'Individual rotation & revocation')}</span>
              <span className="font-mono font-bold text-[#1D4ED8] tabular-nums">01..10</span>
            </div>
          </article>

          <article className="lg:col-span-5 bg-white border border-slate-200 rounded-2xl p-6 sm:p-8 flex flex-col justify-between gap-6 transition-colors hover:border-slate-300">
            <div className="space-y-3">
              <div className="w-10 h-10 rounded-xl bg-slate-100 text-slate-900 flex items-center justify-center">
                <RefreshCw className="w-5 h-5" />
              </div>
              <h3 className="font-display text-xl sm:text-2xl font-bold text-[#0F172A]">
                {t('Eventos ao vivo, estatísticas e DLQ', 'Live events, analytics & DLQ')}
              </h3>
              <p className="text-sm sm:text-base text-slate-600 leading-relaxed">
                {t(
                  'Veja data, hora, origem, latência e código HTTP de cada evento em tempo real. Reenvie falhas num único clique e exporte relatórios CSV.',
                  'Track date, time, source, latency, and HTTP status in real time. Replay failed deliveries in one click and export CSV reports.'
                )}
              </p>
            </div>
            <div className="pt-4 border-t border-slate-100 flex items-center gap-2 text-xs font-mono text-slate-600">
              <Webhook className="w-4 h-4 text-[#1D4ED8] shrink-0" />
              <span>x-webhook-redelivery: true</span>
            </div>
          </article>

          <article className="lg:col-span-7 bg-[#090E1A] text-white rounded-2xl p-6 sm:p-8 flex flex-col justify-between gap-6 border border-slate-800">
            <div className="space-y-3">
              <div className="w-10 h-10 rounded-xl bg-blue-500/20 text-sky-400 flex items-center justify-center">
                <Radar className="w-5 h-5" />
              </div>
              <h3 className="font-display text-xl sm:text-2xl font-bold text-white">
                {t('Ligue APIs de outras apps e gere secrets', 'Connect external APIs and generate secrets')}
              </h3>
              <p className="text-sm sm:text-base text-slate-300 leading-relaxed max-w-xl">
                {t(
                  'Adicione o URL de gateways de pagamento, CRMs ou serviços próprios. Gere secrets de API e Webhook opcionais para cada ligação e teste todas de uma só vez.',
                  'Add payment gateways, CRMs, or custom services. Generate optional API and webhook secrets per variation and run batch health tests anytime.'
                )}
              </p>
            </div>
            <div className="pt-4 border-t border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <span className="text-xs sm:text-sm text-slate-300 flex items-center gap-2">
                <Zap className="w-4 h-4 text-sky-400 shrink-0" />
                {t('REST, Webhooks HMAC e integração MCP.', 'REST, HMAC webhooks, and MCP integration.')}
              </span>
              <button
                type="button"
                onClick={onGetStarted}
                className="inline-flex items-center justify-center gap-1.5 px-5 py-2.5 text-xs sm:text-sm font-bold text-[#0F172A] bg-white hover:bg-slate-100 rounded-xl transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <span>{t('Criar Conta', 'Create Account')}</span>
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
              <p className="text-xs font-semibold text-[#1D4ED8] uppercase tracking-wider">
                {t('Fluxo directo em 3 passos', 'Direct 3-step flow')}
              </p>
              <h2 className="font-display text-3xl sm:text-4xl font-extrabold tracking-tight text-[#0F172A]">
                {t(
                  'Do registo ao webhook verificado em menos de dois minutos.',
                  'From signup to a verified webhook in under two minutes.'
                )}
              </h2>
            </div>
            <button
              type="button"
              onClick={onGetStarted}
              className="self-start md:self-auto px-5 py-2.5 text-sm font-semibold text-white bg-[#1D4ED8] hover:bg-[#2563EB] rounded-xl transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              {t('Criar Conta', 'Create Account')}
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-8">
            <div className="border-t-2 border-[#1D4ED8] pt-5 space-y-3">
              <div className="font-mono text-sm font-bold text-[#1D4ED8] tabular-nums">01</div>
              <h3 className="font-display text-xl font-bold text-[#0F172A]">
                {t('Crie a sua conta', 'Create your account')}
              </h3>
              <p className="text-sm text-slate-600 leading-relaxed">
                {t(
                  'O ApiGrade gera automaticamente o seu URL base, a primeira API e um Webhook assinado prontos para usar.',
                  'ApiGrade automatically creates your base URL, initial API, and signed webhook ready to use.'
                )}
              </p>
            </div>

            <div className="border-t-2 border-slate-300 pt-5 space-y-3">
              <div className="font-mono text-sm font-bold text-slate-500 tabular-nums">02</div>
              <h3 className="font-display text-xl font-bold text-[#0F172A]">
                {t('Ligue apps e multiplique APIs', 'Connect apps and scale APIs')}
              </h3>
              <p className="text-sm text-slate-600 leading-relaxed">
                {t(
                  'Crie até 10 APIs secundárias, adicione serviços externos com secrets opcionais e teste tudo individualmente ou em lote.',
                  'Create up to 10 secondary APIs, add external services with optional secrets, and test one by one or all at once.'
                )}
              </p>
            </div>

            <div className="border-t-2 border-slate-300 pt-5 space-y-3">
              <div className="font-mono text-sm font-bold text-slate-500 tabular-nums">03</div>
              <h3 className="font-display text-xl font-bold text-[#0F172A]">
                {t('Controle tudo com dados reais', 'Control everything with real data')}
              </h3>
              <p className="text-sm text-slate-600 leading-relaxed">
                {t(
                  'Acompanhe gráficos reais, horários de pico, respostas HTTP, latência e faça replay de qualquer erro sem perder dados.',
                  'Monitor live charts, peak hours, HTTP responses, latency, and replay failures without losing a single event.'
                )}
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* Plans from Live Database */}
      {plans.length > 0 && (
        <section id="planos" className="max-w-7xl mx-auto w-full px-5 sm:px-6 py-16 lg:py-20 space-y-10">
          <div className="max-w-2xl space-y-3">
            <p className="text-xs font-semibold text-[#1D4ED8] uppercase tracking-wider">
              {t('Planos e limites disponíveis', 'Available plans & quotas')}
            </p>
            <h2 className="font-display text-3xl sm:text-4xl font-extrabold tracking-tight text-[#0F172A]">
              {t('Comece agora sem cobrança online.', 'Start now with zero online billing.')}
            </h2>
            <p className="text-base text-slate-600 leading-relaxed">
              {t(
                'Nesta fase de acesso antecipado pode criar conta, testar integrações e validar os seus fluxos com limites reais.',
                'During early access you can create an account, connect integrations, and test real quotas freely.'
              )}
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
            {plans.map((plan) => (
              <div
                key={plan.id}
                className="bg-white border border-slate-200 hover:border-slate-300 rounded-2xl p-6 flex flex-col justify-between gap-6 transition-colors"
              >
                <div className="space-y-4">
                  <div>
                    <div className="text-xs font-medium text-slate-500">
                      {plan.audience || t('Acesso antecipado', 'Early access')}
                    </div>
                    <h3 className="font-display text-xl font-bold text-[#0F172A] mt-0.5">{plan.name}</h3>
                  </div>
                  <div className="text-sm font-semibold text-slate-700">
                    {t('Sem pagamento online por agora', 'No online payment yet')}
                  </div>
                  <ul className="space-y-2.5 text-xs sm:text-sm text-slate-600 pt-3 border-t border-slate-100">
                    <li className="flex items-center gap-2">
                      <Check className="w-4 h-4 text-emerald-600 shrink-0" />
                      <span className="tabular-nums">
                        {t(`Até ${plan.maxPrimaryApis} APIs principais`, `Up to ${plan.maxPrimaryApis} primary APIs`)}
                      </span>
                    </li>
                    <li className="flex items-center gap-2">
                      <Check className="w-4 h-4 text-emerald-600 shrink-0" />
                      <span className="tabular-nums">
                        {t(
                          `Até ${plan.maxSecondaryPerPrimary} secundárias por API`,
                          `Up to ${plan.maxSecondaryPerPrimary} secondary per API`
                        )}
                      </span>
                    </li>
                    <li className="flex items-center gap-2">
                      <Check className="w-4 h-4 text-emerald-600 shrink-0" />
                      <span className="tabular-nums">
                        {t(`Até ${plan.maxWebhooks} webhooks activos`, `Up to ${plan.maxWebhooks} active webhooks`)}
                      </span>
                    </li>
                    <li className="flex items-center gap-2">
                      <Check className="w-4 h-4 text-emerald-600 shrink-0" />
                      <span className="tabular-nums">
                        {plan.maxRequestsPerMonth.toLocaleString(numLocale)} {t('pedidos / mês', 'requests / mo')}
                      </span>
                    </li>
                  </ul>
                </div>
                <button
                  type="button"
                  onClick={onGetStarted}
                  className="w-full py-2.5 px-4 text-sm font-semibold text-white bg-[#0F172A] hover:bg-slate-800 rounded-xl transition-colors cursor-pointer"
                >
                  {t('Criar Conta', 'Create Account')}
                </button>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Security Section */}
      <section id="seguranca" className="max-w-7xl mx-auto w-full px-5 sm:px-6 pb-16 lg:pb-20">
        <div className="rounded-3xl bg-[#090E1A] text-white p-7 sm:p-10 lg:p-12 border border-slate-800 grid grid-cols-1 lg:grid-cols-12 gap-10 items-center">
          <div className="lg:col-span-5 space-y-4">
            <div className="w-11 h-11 rounded-xl bg-blue-500/20 text-sky-400 flex items-center justify-center">
              <ShieldCheck className="w-6 h-6" />
            </div>
            <h2 className="font-display text-3xl sm:text-4xl font-extrabold tracking-tight">
              {t(
                'Segurança real desde o primeiro pedido.',
                'Real security from the very first request.'
              )}
            </h2>
            <p className="text-sm sm:text-base text-slate-300 leading-relaxed">
              {t(
                'Todas as regras críticas correm no servidor com base de dados PostgreSQL persistente. Nenhuma credencial ou segredo HMAC é exposto no navegador.',
                'Every critical rule runs server-side backed by persistent PostgreSQL. Zero credentials or HMAC secrets ever touch the browser.'
              )}
            </p>
          </div>

          <div className="lg:col-span-7 grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-5 space-y-1.5">
              <div className="flex items-center gap-2 text-sm font-semibold text-white">
                <KeyRound className="w-4 h-4 text-sky-400 shrink-0" />
                {t('Encriptação AES-256-GCM', 'AES-256-GCM Encryption')}
              </div>
              <p className="text-xs sm:text-sm text-slate-400 leading-relaxed">
                {t(
                  'Tokens de origem e segredos de assinatura guardados com chave fora do código.',
                  'Origin tokens and signing secrets encrypted with a key managed outside the codebase.'
                )}
              </p>
            </div>
            <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-5 space-y-1.5">
              <div className="flex items-center gap-2 text-sm font-semibold text-white">
                <ShieldCheck className="w-4 h-4 text-sky-400 shrink-0" />
                {t('Bloqueio SSRF e DNS', 'SSRF & DNS Protection')}
              </div>
              <p className="text-xs sm:text-sm text-slate-400 leading-relaxed">
                {t(
                  'Validação rigorosa de URLs e IPs privados impede chamadas indevidas à rede interna.',
                  'Strict URL and private IP blocking prevents unauthorized internal network calls.'
                )}
              </p>
            </div>
            <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-5 space-y-1.5">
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
            <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-5 space-y-1.5">
              <div className="flex items-center gap-2 text-sm font-semibold text-white">
                <Layers className="w-4 h-4 text-sky-400 shrink-0" />
                {t('RBAC e Sessões HttpOnly', 'RBAC & HttpOnly Sessions')}
              </div>
              <p className="text-xs sm:text-sm text-slate-400 leading-relaxed">
                {t(
                  'Protecção CSRF, rate limiting, auditoria de acções e Super Admin blindado.',
                  'CSRF protection, rate limiting, audit logging, and protected Super Admin access.'
                )}
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* FAQ */}
      <section id="faq" className="max-w-4xl mx-auto w-full px-5 sm:px-6 pb-16 lg:pb-20 space-y-8">
        <div className="space-y-2 text-center">
          <p className="text-xs font-semibold text-[#1D4ED8] uppercase tracking-wider">
            {t('Perguntas frequentes', 'Frequently asked questions')}
          </p>
          <h2 className="font-display text-3xl sm:text-4xl font-extrabold tracking-tight text-[#0F172A]">
            {t('Respostas directas antes de começar', 'Direct answers before you start')}
          </h2>
        </div>

        <div className="divide-y divide-slate-200 border border-slate-200 bg-white rounded-2xl overflow-hidden">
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

      {/* Aggressive High-Conversion Final Banner */}
      <section className="relative bg-[#1D4ED8] text-white overflow-hidden">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_top_right,rgba(255,255,255,0.18),transparent_55%)]"
        />
        <div className="relative max-w-7xl mx-auto px-5 sm:px-6 py-16 lg:py-20 flex flex-col lg:flex-row lg:items-center justify-between gap-8">
          <div className="max-w-2xl space-y-3">
            <h2 className="font-display text-3xl sm:text-4xl lg:text-5xl font-extrabold tracking-tight leading-[1.06]">
              {t(
                'Não adie a sua próxima integração. Coloque tudo no ar hoje.',
                'Stop delaying your next integration. Put it live today.'
              )}
            </h2>
            <p className="text-base sm:text-lg text-blue-100 leading-relaxed">
              {t(
                'Entre em segundos com URL base, API principal, cópia secundária e Webhook HMAC já prontos e testados.',
                'Start in seconds with a tested base URL, primary API, secondary copy, and HMAC webhook.'
              )}
            </p>
          </div>
          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={onGetStarted}
              className="px-8 py-4 text-sm sm:text-base font-bold text-[#0F172A] bg-white hover:bg-slate-100 rounded-xl transition-all flex items-center justify-center gap-2 whitespace-nowrap cursor-pointer shadow-xl shadow-blue-950/30 hover:-translate-y-0.5"
            >
              <span>{t('Criar Conta', 'Create Account')}</span>
              <ArrowRight className="w-4 h-4 shrink-0" />
            </button>
          </div>
        </div>
      </section>

      {/* Quiet Footer — Site Logo Icon acts as discreet Admin Entry */}
      <footer className="bg-[#090E1A] text-slate-400 border-t border-slate-800">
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
