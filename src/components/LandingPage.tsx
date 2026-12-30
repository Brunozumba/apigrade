import React, { useState } from 'react';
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
import { PWAInstallButton } from './PWAInstallButton';

interface LandingPageProps {
  onGetStarted: () => void;
  onLogin: () => void;
  onNavigate: (path: string) => void;
  onAdminAccess: () => void;
}

type PreviewTab = 'primary' | 'secondary' | 'webhook';

const PREVIEW_TABS: Record<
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
    label: '1. API Principal',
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
  "source": "cofre-encriptado",
  "autoTest": "passed",
  "secondarySlots": 10
}`,
    caption: 'Credenciais originais ficam sempre encriptadas no servidor. Nenhuma aplicação consumidora vê a chave real.',
  },
  secondary: {
    label: '2. Até 10 Secundárias',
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
    caption: 'Cada aplicação externa recebe URL, chave e limite próprios. Revogue uma sem derrubar as outras nove.',
  },
  webhook: {
    label: '3. Webhook HMAC',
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
    caption: 'Teste disparado automaticamente ao gerar cada webhook. Suporta reenvio idempotente e fila Dead Letter.',
  },
};

const FAQ_ITEMS = [
  {
    q: 'Como funciona a geração automática de APIs e Webhooks no ApiGrade?',
    a: 'Ao concluir o registo, o ApiGrade cria automaticamente o seu URL base, uma API principal gerida, uma API secundária funcional e um Webhook seguro com assinatura HMAC-SHA256, testando todos os endpoints em tempo real.',
  },
  {
    q: 'Como os Webhooks são protegidos contra acessos indevidos?',
    a: 'Os webhooks suportam assinatura HMAC-SHA256 com verificação de timestamp contra ataques de repetição, além de autenticação Bearer, Basic ou API Key e bloqueio SSRF por validação DNS.',
  },
  {
    q: 'Quantas APIs secundárias posso gerar a partir de uma API principal?',
    a: 'É possível gerar até 10 APIs secundárias independentes por cada API principal, cada uma com chave própria em hash SHA-256, limite de requisições e webhook associado opcional.',
  },
  {
    q: 'Posso ligar APIs e webhooks que já existem noutras aplicações?',
    a: 'Sim. Adicione o URL base e os dados da sua integração externa. O motor analisa automaticamente métodos HTTP, autenticação e assinaturas e permite gerar novos endpoints e webhooks que consomem dados directamente dessa fonte.',
  },
];

export const LandingPage: React.FC<LandingPageProps> = ({
  onGetStarted,
  onLogin,
  onNavigate,
  onAdminAccess,
}) => {
  const [activeTab, setActiveTab] = useState<PreviewTab>('primary');
  const [openFaq, setOpenFaq] = useState<number>(0);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const preview = PREVIEW_TABS[activeTab];

  const scrollTo = (id: string) => {
    setMobileMenuOpen(false);
    const el = document.getElementById(id);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  };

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
            aria-label="Navegação principal"
            className="hidden md:flex items-center gap-7 text-sm font-medium text-slate-300"
          >
            <button
              type="button"
              onClick={() => scrollTo('funcionalidades')}
              className="hover:text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              Funcionalidades
            </button>
            <button
              type="button"
              onClick={() => scrollTo('como-funciona')}
              className="hover:text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              Como Funciona
            </button>
            <button
              type="button"
              onClick={() => scrollTo('seguranca')}
              className="hover:text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              Segurança
            </button>
            <button
              type="button"
              onClick={() => scrollTo('faq')}
              className="hover:text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              FAQ
            </button>
          </nav>

          {/* Zone 3: Action Pair (1 subtle secondary + 1 primary CTA) */}
          <div className="hidden md:flex items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={onLogin}
              className="px-3.5 py-2 text-sm font-medium text-slate-200 hover:text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              Entrar
            </button>
            <button
              type="button"
              onClick={onGetStarted}
              className="px-4 py-2 text-sm font-semibold text-white bg-[#1D4ED8] hover:bg-[#2563EB] rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              Criar Conta Grátis
            </button>
          </div>

          {/* Mobile Toggle */}
          <button
            type="button"
            onClick={() => setMobileMenuOpen((v) => !v)}
            aria-label={mobileMenuOpen ? 'Fechar menu' : 'Abrir menu'}
            aria-expanded={mobileMenuOpen}
            className="md:hidden p-2 text-slate-200 hover:text-white rounded-lg border border-slate-700"
          >
            {mobileMenuOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
          </button>
        </div>

        {/* Mobile Drawer */}
        {mobileMenuOpen && (
          <div className="md:hidden bg-[#0F172A] border-t border-slate-800 px-5 py-4 space-y-3">
            <div className="flex flex-col gap-2 text-sm font-medium text-slate-200">
              <button
                type="button"
                onClick={() => scrollTo('funcionalidades')}
                className="text-left py-1.5 hover:text-white"
              >
                Funcionalidades
              </button>
              <button
                type="button"
                onClick={() => scrollTo('como-funciona')}
                className="text-left py-1.5 hover:text-white"
              >
                Como Funciona
              </button>
              <button
                type="button"
                onClick={() => scrollTo('seguranca')}
                className="text-left py-1.5 hover:text-white"
              >
                Segurança
              </button>
              <button
                type="button"
                onClick={() => scrollTo('faq')}
                className="text-left py-1.5 hover:text-white"
              >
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
                Criar Conta Grátis
              </button>
              <button
                type="button"
                onClick={() => {
                  setMobileMenuOpen(false);
                  onLogin();
                }}
                className="w-full py-2.5 text-sm font-medium text-slate-200 border border-slate-700 rounded-lg hover:bg-slate-800"
              >
                Entrar no Painel
              </button>
            </div>
          </div>
        )}
      </header>

      {/* Aggressive High-Contrast Hero */}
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
          {/* Left Copy & Aggressive CTA */}
          <div className="lg:col-span-6 space-y-6">
            <p className="text-xs sm:text-sm font-semibold tracking-wide uppercase text-sky-400">
              Infraestrutura de APIs, Webhooks e Eventos
            </p>
            <h1
              className="font-display font-bold tracking-tight text-white leading-[1.06]"
              style={{ fontSize: 'clamp(2.25rem, 4.4vw, 3.85rem)' }}
            >
              Pare de quebrar integrações. Gere APIs e Webhooks em segundos.
            </h1>
            <p className="text-base sm:text-lg text-slate-300 leading-relaxed max-w-xl">
              Conclua o registo e receba imediatamente o seu URL base, 1 API funcional e 1 Webhook
              assinado com HMAC-SHA256 e testado na hora. Crie até 10 APIs secundárias sem expor
              uma única credencial original.
            </p>

            <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3 pt-1">
              <button
                type="button"
                onClick={onGetStarted}
                className="px-6 py-3.5 text-sm sm:text-base font-semibold text-white bg-[#1D4ED8] hover:bg-[#2563EB] rounded-lg transition-colors flex items-center justify-center gap-2 whitespace-nowrap cursor-pointer"
              >
                <span>Gerar Minha API Agora</span>
                <ArrowRight className="w-4 h-4 shrink-0" />
              </button>
              <button
                type="button"
                onClick={onLogin}
                className="px-5 py-3.5 text-sm sm:text-base font-medium text-slate-200 border border-slate-700 hover:border-slate-500 hover:text-white rounded-lg transition-colors whitespace-nowrap cursor-pointer"
              >
                Já tenho conta
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-x-5 gap-y-2 pt-2 text-xs sm:text-sm text-slate-400">
              <span className="inline-flex items-center gap-1.5">
                <Check className="w-4 h-4 text-emerald-400 shrink-0" />
                Provisionamento imediato
              </span>
              <span className="inline-flex items-center gap-1.5">
                <Check className="w-4 h-4 text-emerald-400 shrink-0" />
                Teste automático de conformidade
              </span>
              <span className="inline-flex items-center gap-1.5">
                <Check className="w-4 h-4 text-emerald-400 shrink-0" />
                Sem configurar servidores
              </span>
            </div>
          </div>

          {/* Right Interactive Live Flow Console */}
          <div className="lg:col-span-6">
            <div className="rounded-xl border border-slate-700/80 bg-[#020617] overflow-hidden shadow-2xl shadow-black/40">
              {/* Interactive Selector Bar */}
              <div
                className="grid grid-cols-3 border-b border-slate-800 bg-slate-900/70"
                role="tablist"
                aria-label="Fluxo de geração ApiGrade"
              >
                {(Object.keys(PREVIEW_TABS) as PreviewTab[]).map((key) => {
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
                      {PREVIEW_TABS[key].label}
                    </button>
                  );
                })}
              </div>

              {/* Endpoint Header */}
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

              {/* Security Headers */}
              <div className="px-5 py-3.5 border-b border-slate-800/80 space-y-1.5 font-mono text-xs">
                <div className="text-[11px] font-sans font-semibold uppercase tracking-wide text-slate-500 mb-1">
                  Cabeçalhos de segurança aplicados
                </div>
                {preview.headers.map((h) => (
                  <div key={h} className="text-slate-300 truncate">
                    {h}
                  </div>
                ))}
              </div>

              {/* JSON Output */}
              <pre className="px-5 py-4 font-mono text-xs leading-relaxed text-sky-200 overflow-x-auto bg-[#020617]">
                {preview.body}
              </pre>

              {/* Caption */}
              <div className="px-5 py-3.5 border-t border-slate-800 bg-slate-900/50 text-xs text-slate-400 leading-relaxed">
                {preview.caption}
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Factual Proof / Capability Strip */}
      <section className="bg-white border-b border-slate-200">
        <div className="max-w-7xl mx-auto px-5 sm:px-6 py-8 grid grid-cols-2 lg:grid-cols-4 gap-6 lg:gap-8">
          <div className="space-y-1">
            <div className="font-display text-2xl sm:text-3xl font-bold text-[#0F172A] tabular-nums">
              Até 10
            </div>
            <p className="text-xs sm:text-sm text-slate-600 leading-snug">
              APIs secundárias e webhooks independentes por cada API principal
            </p>
          </div>
          <div className="space-y-1">
            <div className="font-display text-2xl sm:text-3xl font-bold text-[#0F172A] tabular-nums">
              HMAC-SHA256
            </div>
            <p className="text-xs sm:text-sm text-slate-600 leading-snug">
              Assinatura criptográfica com timestamp anti-replay em cada evento
            </p>
          </div>
          <div className="space-y-1">
            <div className="font-display text-2xl sm:text-3xl font-bold text-[#0F172A] tabular-nums">
              AES-256-GCM
            </div>
            <p className="text-xs sm:text-sm text-slate-600 leading-snug">
              Encriptação real de tokens, segredos e credenciais em repouso
            </p>
          </div>
          <div className="space-y-1">
            <div className="font-display text-2xl sm:text-3xl font-bold text-[#0F172A] tabular-nums">
              3 tentativas
            </div>
            <p className="text-xs sm:text-sm text-slate-600 leading-snug">
              Reenvio automático com fila Dead Letter e disparo manual idempotente
            </p>
          </div>
        </div>
      </section>

      {/* Asymmetric Bento-Grid: Core Capabilities */}
      <section id="funcionalidades" className="max-w-7xl mx-auto px-5 sm:px-6 py-16 lg:py-20 space-y-10">
        <div className="max-w-2xl space-y-3">
          <p className="text-xs font-semibold uppercase tracking-wide text-[#1D4ED8]">
            Plataforma completa de ponta a ponta
          </p>
          <h2 className="font-display text-3xl sm:text-4xl font-bold tracking-tight text-[#0F172A]">
            Tudo o que precisa para controlar APIs, eventos e URLs sem depender de código complexo.
          </h2>
          <p className="text-base text-slate-600 leading-relaxed">
            Concebido para ser directo para quem está a começar e rigoroso o suficiente para equipas
            em produção real.
          </p>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          {/* Marquee Card 1 */}
          <article className="lg:col-span-7 bg-white border border-slate-200 rounded-xl p-6 sm:p-8 flex flex-col justify-between gap-6">
            <div className="space-y-3">
              <div className="w-10 h-10 rounded-lg bg-blue-50 text-[#1D4ED8] flex items-center justify-center">
                <Terminal className="w-5 h-5" />
              </div>
              <h3 className="font-display text-xl sm:text-2xl font-bold text-[#0F172A]">
                Auto-provisionamento no instante do registo
              </h3>
              <p className="text-sm sm:text-base text-slate-600 leading-relaxed max-w-xl">
                Não começa com ecrãs vazios. Assim que cria a conta, o ApiGrade gera o seu URL base,
                provisiona a primeira API principal, cria uma API secundária pronta a consumir e
                dispara o primeiro teste automático ao webhook gerado.
              </p>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-4 border-t border-slate-100 text-xs font-medium text-slate-700">
              <div className="bg-slate-50 border border-slate-200 rounded-lg p-3">
                URL Base Gerado
                <div className="font-mono text-[11px] text-slate-500 mt-1 truncate">/v1/… & /webhooks/…</div>
              </div>
              <div className="bg-slate-50 border border-slate-200 rounded-lg p-3">
                Chave Isolada
                <div className="font-mono text-[11px] text-slate-500 mt-1 truncate">Hash SHA-256</div>
              </div>
              <div className="bg-slate-50 border border-slate-200 rounded-lg p-3">
                Teste de Saúde
                <div className="font-mono text-[11px] text-emerald-700 mt-1 truncate">Automático ao gerar</div>
              </div>
            </div>
          </article>

          {/* Compact Card 2 */}
          <article className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-6 sm:p-8 flex flex-col justify-between gap-6">
            <div className="space-y-3">
              <div className="w-10 h-10 rounded-lg bg-slate-100 text-slate-900 flex items-center justify-center">
                <Layers className="w-5 h-5" />
              </div>
              <h3 className="font-display text-xl sm:text-2xl font-bold text-[#0F172A]">
                Até 10 APIs secundárias por origem
              </h3>
              <p className="text-sm sm:text-base text-slate-600 leading-relaxed">
                Distribua dados da mesma API principal para Checkout, ERP, Mobile, CRM e parceiros
                com chaves, limites de requisições e webhooks separados.
              </p>
            </div>
            <div className="pt-4 border-t border-slate-100 flex items-center justify-between text-xs font-medium text-slate-600">
              <span>Rotação e revogação individual</span>
              <span className="font-mono font-semibold text-[#1D4ED8] tabular-nums">01..10</span>
            </div>
          </article>

          {/* Compact Card 3 */}
          <article className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-6 sm:p-8 flex flex-col justify-between gap-6">
            <div className="space-y-3">
              <div className="w-10 h-10 rounded-lg bg-slate-100 text-slate-900 flex items-center justify-center">
                <RefreshCw className="w-5 h-5" />
              </div>
              <h3 className="font-display text-xl sm:text-2xl font-bold text-[#0F172A]">
                Webhooks resilientes com diagnóstico real
              </h3>
              <p className="text-sm sm:text-base text-slate-600 leading-relaxed">
                Inspeccione códigos HTTP, tempo de resposta, corpo devolvido e motivos de falha
                (incluindo redireccionamentos 302 ou timeouts). Reenvie qualquer evento num clique.
              </p>
            </div>
            <div className="pt-4 border-t border-slate-100 flex items-center gap-2 text-xs font-mono text-slate-600">
              <Webhook className="w-4 h-4 text-[#1D4ED8] shrink-0" />
              <span>x-webhook-redelivery: true</span>
            </div>
          </article>

          {/* Marquee Card 4 */}
          <article className="lg:col-span-7 bg-[#0F172A] text-white rounded-xl p-6 sm:p-8 flex flex-col justify-between gap-6 border border-slate-800">
            <div className="space-y-3">
              <div className="w-10 h-10 rounded-lg bg-blue-500/20 text-sky-400 flex items-center justify-center">
                <Radar className="w-5 h-5" />
              </div>
              <h3 className="font-display text-xl sm:text-2xl font-bold text-white">
                Detecção automática de APIs e webhooks externos
              </h3>
              <p className="text-sm sm:text-base text-slate-300 leading-relaxed max-w-xl">
                Adicione o URL base de gateways de pagamento, CRMs ou serviços próprios. O sistema
                detecta métodos HTTP, autenticação (Bearer, Basic, API Key), assinaturas e segurança
                antes de gerar os endpoints consumidores.
              </p>
            </div>
            <div className="pt-4 border-t border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <span className="text-xs sm:text-sm text-slate-300">
                Compatível com qualquer API REST / JSON e gateways com assinatura HMAC.
              </span>
              <button
                type="button"
                onClick={onGetStarted}
                className="inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs sm:text-sm font-semibold text-[#0F172A] bg-white hover:bg-slate-100 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <span>Testar Agora</span>
                <ArrowRight className="w-4 h-4" />
              </button>
            </div>
          </article>
        </div>
      </section>

      {/* How It Works — Clean Editorial Numbering */}
      <section id="como-funciona" className="bg-white border-y border-slate-200">
        <div className="max-w-7xl mx-auto px-5 sm:px-6 py-16 lg:py-20 space-y-12">
          <div className="flex flex-col md:flex-row md:items-end justify-between gap-6">
            <div className="max-w-2xl space-y-3">
              <p className="text-xs font-semibold uppercase tracking-wide text-[#1D4ED8]">
                Fluxo directo em 3 passos
              </p>
              <h2 className="font-display text-3xl sm:text-4xl font-bold tracking-tight text-[#0F172A]">
                Da criação de conta ao webhook verificado em menos de dois minutos.
              </h2>
            </div>
            <button
              type="button"
              onClick={onGetStarted}
              className="self-start md:self-auto px-5 py-2.5 text-sm font-semibold text-white bg-[#0F172A] hover:bg-slate-800 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              Começar Passo 01
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-8">
            <div className="border-t-2 border-[#1D4ED8] pt-5 space-y-3">
              <div className="font-mono text-sm font-semibold text-[#1D4ED8] tabular-nums">01</div>
              <h3 className="font-display text-xl font-bold text-[#0F172A]">
                Crie a sua conta gratuita
              </h3>
              <p className="text-sm text-slate-600 leading-relaxed">
                O ApiGrade gera e testa automaticamente o seu URL base, a primeira API e um Webhook
                assinado para começar imediatamente a integrar.
              </p>
            </div>

            <div className="border-t-2 border-slate-300 pt-5 space-y-3">
              <div className="font-mono text-sm font-semibold text-slate-500 tabular-nums">02</div>
              <h3 className="font-display text-xl font-bold text-[#0F172A]">
                Gere até 10 APIs ou ligue apps externas
              </h3>
              <p className="text-sm text-slate-600 leading-relaxed">
                Multiplique a sua API principal em endpoints independentes ou importe APIs externas
                com detecção automática de autenticação e segurança.
              </p>
            </div>

            <div className="border-t-2 border-slate-300 pt-5 space-y-3">
              <div className="font-mono text-sm font-semibold text-slate-500 tabular-nums">03</div>
              <h3 className="font-display text-xl font-bold text-[#0F172A]">
                Monitorize entregas e reenvie falhas
              </h3>
              <p className="text-sm text-slate-600 leading-relaxed">
                Acompanhe cada evento, latência, resposta HTTP e assinatura HMAC. Corrija o destino
                e reenvie sem perder nenhuma transacção.
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* Security Section — High Contrast */}
      <section id="seguranca" className="max-w-7xl mx-auto px-5 sm:px-6 py-16 lg:py-20">
        <div className="rounded-2xl bg-[#0F172A] text-white p-7 sm:p-10 lg:p-12 border border-slate-800 grid grid-cols-1 lg:grid-cols-12 gap-10 items-center">
          <div className="lg:col-span-5 space-y-4">
            <div className="w-11 h-11 rounded-lg bg-blue-500/20 text-sky-400 flex items-center justify-center">
              <ShieldCheck className="w-6 h-6" />
            </div>
            <h2 className="font-display text-3xl sm:text-4xl font-bold tracking-tight">
              Segurança de produção desde a primeira requisição.
            </h2>
            <p className="text-sm sm:text-base text-slate-300 leading-relaxed">
              Todas as regras críticas correm exclusivamente no servidor. Nenhuma credencial, token
              ou segredo HMAC é exposto no cliente.
            </p>
          </div>

          <div className="lg:col-span-7 grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-5 space-y-1.5">
              <div className="flex items-center gap-2 text-sm font-semibold text-white">
                <KeyRound className="w-4 h-4 text-sky-400 shrink-0" />
                Encriptação AES-256-GCM
              </div>
              <p className="text-xs sm:text-sm text-slate-400 leading-relaxed">
                Tokens de origem e segredos de assinatura guardados com chave mestra fora do código.
              </p>
            </div>
            <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-5 space-y-1.5">
              <div className="flex items-center gap-2 text-sm font-semibold text-white">
                <ShieldCheck className="w-4 h-4 text-sky-400 shrink-0" />
                Bloqueio SSRF e DNS
              </div>
              <p className="text-xs sm:text-sm text-slate-400 leading-relaxed">
                Validação rigorosa de URLs e IPs privados impede pedidos indevidos à rede interna.
              </p>
            </div>
            <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-5 space-y-1.5">
              <div className="flex items-center gap-2 text-sm font-semibold text-white">
                <Webhook className="w-4 h-4 text-sky-400 shrink-0" />
                HMAC + Timestamp
              </div>
              <p className="text-xs sm:text-sm text-slate-400 leading-relaxed">
                Cada webhook inclui assinatura verificável e janela anti-replay para travar fraudes.
              </p>
            </div>
            <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-5 space-y-1.5">
              <div className="flex items-center gap-2 text-sm font-semibold text-white">
                <Layers className="w-4 h-4 text-sky-400 shrink-0" />
                RBAC e Sessões HttpOnly
              </div>
              <p className="text-xs sm:text-sm text-slate-400 leading-relaxed">
                Protecção CSRF, rate limiting, auditoria de acções e preparação para 2FA e Better Auth.
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* FAQ Section */}
      <section id="faq" className="max-w-4xl mx-auto w-full px-5 sm:px-6 pb-16 lg:pb-20 space-y-8">
        <div className="space-y-2 text-center">
          <p className="text-xs font-semibold uppercase tracking-wide text-[#1D4ED8]">
            Perguntas frequentes
          </p>
          <h2 className="font-display text-3xl sm:text-4xl font-bold tracking-tight text-[#0F172A]">
            Respostas directas antes de começar
          </h2>
        </div>

        <div className="divide-y divide-slate-200 border-y border-slate-200 bg-white rounded-xl overflow-hidden">
          {FAQ_ITEMS.map((item, idx) => {
            const isOpen = openFaq === idx;
            return (
              <div key={item.q}>
                <button
                  type="button"
                  onClick={() => setOpenFaq(isOpen ? -1 : idx)}
                  aria-expanded={isOpen}
                  className="w-full px-5 sm:px-6 py-4 text-left flex items-center justify-between gap-4 hover:bg-slate-50 transition-colors cursor-pointer"
                >
                  <span className="text-sm sm:text-base font-semibold text-[#0F172A]">
                    {item.q}
                  </span>
                  <ChevronDown
                    className={`w-4 h-4 text-slate-500 shrink-0 transition-transform ${
                      isOpen ? 'rotate-180' : ''
                    }`}
                  />
                </button>
                {isOpen && (
                  <div className="px-5 sm:px-6 pb-5 text-sm text-slate-600 leading-relaxed">
                    {item.a}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </section>

      {/* Aggressive Final Conversion Band */}
      <section className="bg-[#1D4ED8] text-white">
        <div className="max-w-7xl mx-auto px-5 sm:px-6 py-14 lg:py-16 flex flex-col lg:flex-row lg:items-center justify-between gap-8">
          <div className="max-w-2xl space-y-3">
            <h2 className="font-display text-3xl sm:text-4xl font-bold tracking-tight">
              A sua próxima integração não precisa de semanas. Coloque no ar agora.
            </h2>
            <p className="text-base text-blue-100 leading-relaxed">
              Crie a sua conta em segundos e receba URL Base, API principal, endpoint secundário e
              Webhook HMAC já testados.
            </p>
          </div>
          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={onGetStarted}
              className="px-7 py-4 text-sm sm:text-base font-bold text-[#0F172A] bg-white hover:bg-slate-100 rounded-lg transition-colors flex items-center justify-center gap-2 whitespace-nowrap cursor-pointer"
            >
              <span>Criar Conta e Gerar Minha API</span>
              <ArrowRight className="w-4 h-4 shrink-0" />
            </button>
          </div>
        </div>
      </section>

      {/* Quiet Footer — Site Logo Icon acts as discreet Admin Entry (no "Admin" text or lock icon) */}
      <footer className="bg-[#0F172A] text-slate-400 border-t border-slate-800">
        <div className="max-w-7xl mx-auto px-5 sm:px-6 py-8 flex flex-col md:flex-row md:items-center justify-between gap-6">
          <div className="space-y-1">
            <div className="font-display text-base font-bold text-white tracking-tight">
              ApiGrade
            </div>
            <p className="text-xs text-slate-500">
              © {new Date().getFullYear()} ApiGrade. Gestão segura de APIs, Webhooks e Eventos.
            </p>
          </div>

          <nav
            aria-label="Links legais e preferências"
            className="flex flex-wrap items-center gap-x-5 gap-y-2 text-xs text-slate-400"
          >
            <button
              type="button"
              onClick={() => onNavigate('/sobre')}
              className="hover:text-white transition-colors cursor-pointer"
            >
              Sobre
            </button>
            <button
              type="button"
              onClick={() => onNavigate('/privacidade')}
              className="hover:text-white transition-colors cursor-pointer"
            >
              Privacidade
            </button>
            <button
              type="button"
              onClick={() => onNavigate('/termos')}
              className="hover:text-white transition-colors cursor-pointer"
            >
              Termos
            </button>
            <button
              type="button"
              onClick={() => onNavigate('/cookies')}
              className="hover:text-white transition-colors cursor-pointer"
            >
              Cookies
            </button>
            <button
              type="button"
              onClick={() => window.dispatchEvent(new Event('apigrade:open-cookie-prefs'))}
              className="hover:text-white transition-colors cursor-pointer"
            >
              Preferências de cookies
            </button>
            <PWAInstallButton />
          </nav>

          <div className="flex items-center md:justify-end">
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
