import React, { useEffect, useState } from 'react';
import {
  ArrowRight,
  Bell,
  Boxes,
  Check,
  CheckCircle2,
  ChevronDown,
  GitBranch,
  KeyRound,
  Menu,
  RefreshCw,
  ShieldCheck,
  ShoppingBag,
  Smartphone,
  Store,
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

type StoryStep = 'receive' | 'protect' | 'send';

export const LandingPage: React.FC<LandingPageProps> = ({
  onGetStarted,
  onLogin,
  onNavigate,
  onAdminAccess,
}) => {
  const { locale, t } = useI18n();
  const [storyStep, setStoryStep] = useState<StoryStep>('receive');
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

  const storyContent: Record<
    StoryStep,
    {
      tab: string;
      badge: string;
      headline: string;
      detail: string;
      fromLabel: string;
      fromSub: string;
      middleLabel: string;
      middleSub: string;
      toLabel: string;
      toSub: string;
      statusText: string;
    }
  > = {
    receive: {
      tab: t('1. Receber', '1. Receive'),
      badge: t('Chegou um aviso', 'Message arrived'),
      headline: t('Alguém pagou na sua loja', 'Someone paid in your store'),
      detail: t(
        'A sua loja avisa o ApiGrade no mesmo instante. Tudo fica guardado com data e hora.',
        'Your store notifies ApiGrade immediately. Everything is saved with date and time.'
      ),
      fromLabel: t('Loja Online', 'Online Store'),
      fromSub: t('Pagamento feito', 'Payment done'),
      middleLabel: 'ApiGrade',
      middleSub: t('Guarda e confere', 'Saves & checks'),
      toLabel: t('Seu Painel', 'Your Panel'),
      toSub: t('Vê na hora', 'See instantly'),
      statusText: t('Aviso recebido e guardado', 'Alert received and saved'),
    },
    protect: {
      tab: t('2. Proteger', '2. Protect'),
      badge: t('Tudo trancado', 'All locked'),
      headline: t('As suas senhas ficam escondidas', 'Your passwords stay hidden'),
      detail: t(
        'Ninguém vê a chave original. Cada app ganha a sua própria senha segura e pode ser pausada quando quiser.',
        'Nobody sees your main key. Every app gets its own safe password and can be paused anytime.'
      ),
      fromLabel: t('App Externa', 'External App'),
      fromSub: t('Usa chave própria', 'Uses its own key'),
      middleLabel: 'ApiGrade',
      middleSub: t('Cofre seguro', 'Safe vault'),
      toLabel: t('Chave Original', 'Main Key'),
      toSub: t('Sempre protegida', 'Always protected'),
      statusText: t('Acesso validado sem expor segredos', 'Access checked without exposing secrets'),
    },
    send: {
      tab: t('3. Enviar', '3. Send'),
      badge: t('Entregue', 'Delivered'),
      headline: t('Envia para outras apps por si', 'Sends to other apps for you'),
      detail: t(
        'Um único aviso pode seguir para o seu CRM, contabilidade ou app móvel. Se falhar, o ApiGrade tenta outra vez.',
        'One alert can go to your CRM, accounting, or mobile app. If one fails, ApiGrade tries again.'
      ),
      fromLabel: 'ApiGrade',
      fromSub: t('Distribui sozinho', 'Routes automatically'),
      middleLabel: t('Suas Regras', 'Your Rules'),
      middleSub: t('Para quem enviar', 'Who gets it'),
      toLabel: t('CRM · App · ERP', 'CRM · App · ERP'),
      toSub: t('Todos actualizados', 'All updated'),
      statusText: t('Entregue para 3 apps sem perder nada', 'Delivered to 3 apps with nothing lost'),
    },
  };

  const currentStory = storyContent[storyStep];

  const faqItems = [
    {
      q: t('Preciso saber programar para usar?', 'Do I need to know how to code?'),
      a: t(
        'Não para começar. Escreve o nome da sua app, escolhe uma cor e o ApiGrade cria os links e as chaves sozinho.',
        'Not to get started. Give your app a name, pick a color, and ApiGrade creates the links and keys for you.'
      ),
    },
    {
      q: t('O que é um Webhook explicado de forma simples?', 'What is a Webhook in simple words?'),
      a: t(
        'É um aviso automático entre apps. Em vez de perguntar de minuto em minuto "já pagaram?", a loja manda uma mensagem na hora em que acontece.',
        'It is an automatic message between apps. Instead of asking every minute "did they pay?", the store sends a message the instant it happens.'
      ),
    },
    {
      q: t('Posso ligar várias apps ao mesmo tempo?', 'Can I connect several apps at once?'),
      a: t(
        'Sim. Cada app fica no seu próprio cartão com a sua cor. Pode receber dados de uma app e enviar para várias outras.',
        'Yes. Every app lives in its own card with its own color. You can receive data from one app and send it to many others.'
      ),
    },
    {
      q: t('Preciso de pagar ou pôr cartão agora?', 'Do I need to pay or add a card now?'),
      a: t(
        'Não. Nesta fase de acesso antecipado não há pagamentos online. Pode criar conta e experimentar tudo livremente dentro dos limites disponíveis.',
        'No. During early access there are no online payments. You can create an account and test freely within the available limits.'
      ),
    },
  ];

  const scrollTo = (id: string) => {
    setMobileMenuOpen(false);
    const el = document.getElementById(id);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  };

  const numLocale = locale === 'en' ? 'en-US' : 'pt-PT';

  return (
    <div className="min-h-screen text-[#0F172A] flex flex-col">
      {/* Top Bar — clean 3 zones */}
      <header className="sticky top-0 z-40 w-full bg-white/95 backdrop-blur-md border-b border-slate-200">
        <div className="max-w-6xl mx-auto px-5 sm:px-6 h-16 flex items-center justify-between gap-6">
          <button
            type="button"
            onClick={() => window.scrollTo({ top: 0, behavior: 'smooth' })}
            className="flex items-center gap-2.5 text-[#0F172A] whitespace-nowrap shrink-0 cursor-pointer"
          >
            <img src="/icon.svg" alt="" className="w-7 h-7 rounded-md shrink-0" />
            <span className="font-display text-lg font-bold tracking-tight">ApiGrade</span>
          </button>

          <nav
            aria-label={t('Navegação principal', 'Primary navigation')}
            className="hidden md:flex items-center gap-7 text-sm font-medium text-slate-600"
          >
            <button
              type="button"
              onClick={() => scrollTo('como-funciona')}
              className="hover:text-[#0F172A] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              {t('Como funciona', 'How it works')}
            </button>
            <button
              type="button"
              onClick={() => scrollTo('vantagens')}
              className="hover:text-[#0F172A] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              {t('Porque usar', 'Why use it')}
            </button>
            <button
              type="button"
              onClick={() => scrollTo('planos')}
              className="hover:text-[#0F172A] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              {t('Planos', 'Plans')}
            </button>
            <button
              type="button"
              onClick={() => scrollTo('perguntas')}
              className="hover:text-[#0F172A] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              {t('Perguntas', 'FAQ')}
            </button>
          </nav>

          <div className="hidden md:flex items-center gap-3 shrink-0">
            <LanguageSwitcher compact />
            <button
              type="button"
              onClick={onLogin}
              className="px-3.5 py-2 text-sm font-medium text-slate-700 hover:text-[#0F172A] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              {t('Entrar', 'Sign In')}
            </button>
            <button
              type="button"
              onClick={onGetStarted}
              className="kid-btn-blue text-sm py-2 px-5 whitespace-nowrap shrink-0"
            >
              {t('Criar Conta', 'Create Account')}
            </button>
          </div>

          <div className="md:hidden flex items-center gap-2">
            <LanguageSwitcher compact />
            <button
              type="button"
              onClick={() => setMobileMenuOpen((v) => !v)}
              aria-label={t('Abrir menu', 'Open menu')}
              className="p-2 text-slate-700 hover:bg-slate-100 rounded-lg cursor-pointer"
            >
              {mobileMenuOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
            </button>
          </div>
        </div>

        {mobileMenuOpen && (
          <div className="md:hidden border-t border-slate-200 bg-white px-5 py-4 space-y-3">
            <div className="flex flex-col space-y-2 text-sm font-medium text-slate-700">
              <button type="button" onClick={() => scrollTo('como-funciona')} className="text-left py-1.5">
                {t('Como funciona', 'How it works')}
              </button>
              <button type="button" onClick={() => scrollTo('vantagens')} className="text-left py-1.5">
                {t('Porque usar', 'Why use it')}
              </button>
              <button type="button" onClick={() => scrollTo('planos')} className="text-left py-1.5">
                {t('Planos', 'Plans')}
              </button>
              <button type="button" onClick={() => scrollTo('perguntas')} className="text-left py-1.5">
                {t('Perguntas', 'FAQ')}
              </button>
            </div>
            <div className="flex items-center gap-2 pt-2 border-t border-slate-100">
              <button
                type="button"
                onClick={() => {
                  setMobileMenuOpen(false);
                  onLogin();
                }}
                className="flex-1 py-2.5 text-sm font-medium text-slate-700 border border-slate-200 rounded-xl"
              >
                {t('Entrar', 'Sign In')}
              </button>
              <button
                type="button"
                onClick={() => {
                  setMobileMenuOpen(false);
                  onGetStarted();
                }}
                className="flex-1 py-2.5 text-sm font-semibold text-white bg-[#1D4ED8] rounded-xl"
              >
                {t('Criar Conta', 'Create Account')}
              </button>
            </div>
          </div>
        )}
      </header>

      {/* Hero — Super clear, warm, direct, visual */}
      <section className="max-w-6xl mx-auto w-full px-5 sm:px-6 pt-12 pb-16 lg:pt-20 lg:pb-24">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-12 items-center">
          <div className="lg:col-span-6 space-y-6">
            <h1
              className="font-display font-extrabold tracking-tight text-[#0F172A] leading-[1.06]"
              style={{ fontSize: 'clamp(2.35rem, 4.5vw, 3.75rem)', textWrap: 'balance' }}
            >
              {t(
                'Ligue as suas apps de forma fácil e direta.',
                'Connect your apps the simple way.'
              )}
            </h1>
            <p className="text-lg text-slate-600 leading-relaxed max-w-xl">
              {t(
                'Receba avisos quando acontece um pagamento ou pedido e envie logo para as suas outras apps. Tudo num só lugar, sem complicação.',
                'Get notified when a payment or order happens and pass it straight to your other apps. All in one easy place.'
              )}
            </p>
            <div className="flex flex-wrap items-center gap-3 pt-1">
              <button
                type="button"
                onClick={onGetStarted}
                className="px-7 py-3.5 text-base font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-xl transition-colors flex items-center gap-2 whitespace-nowrap cursor-pointer"
              >
                <span>{t('Criar Conta', 'Create Account')}</span>
                <ArrowRight className="w-4 h-4 shrink-0" />
              </button>
              <button
                type="button"
                onClick={() => scrollTo('como-funciona')}
                className="px-5 py-3.5 text-base font-medium text-slate-700 hover:text-[#0F172A] hover:bg-slate-100 rounded-xl transition-colors whitespace-nowrap cursor-pointer"
              >
                {t('Ver como funciona', 'See how it works')}
              </button>
            </div>
            <p className="text-sm text-slate-500">
              {t('Grátis para testar agora', 'Free to try right now')}
              <span className="mx-2 text-slate-300" aria-hidden="true">·</span>
              {t('Sem cartão', 'No card needed')}
              <span className="mx-2 text-slate-300" aria-hidden="true">·</span>
              {t('Pronto em segundos', 'Ready in seconds')}
            </p>
          </div>

          {/* Interactive Simple Visual Diagram */}
          <div className="lg:col-span-6">
            <div className="bg-white border border-slate-200 rounded-3xl p-5 sm:p-7 space-y-6">
              <div className="flex items-center gap-1.5 bg-slate-100 p-1 rounded-xl">
                {(['receive', 'protect', 'send'] as StoryStep[]).map((step) => (
                  <button
                    key={step}
                    type="button"
                    onClick={() => setStoryStep(step)}
                    className={`flex-1 py-2 px-3 text-xs sm:text-sm font-semibold rounded-lg transition-colors whitespace-nowrap cursor-pointer ${
                      storyStep === step
                        ? 'bg-[#0F172A] text-white'
                        : 'text-slate-600 hover:text-[#0F172A]'
                    }`}
                  >
                    {storyContent[step].tab}
                  </button>
                ))}
              </div>

              <div className="space-y-1.5">
                <div className="text-xs font-semibold text-[#1D4ED8]">{currentStory.badge}</div>
                <h2 className="font-display text-xl sm:text-2xl font-bold text-[#0F172A]">
                  {currentStory.headline}
                </h2>
                <p className="text-sm text-slate-600 leading-relaxed">{currentStory.detail}</p>
              </div>

              {/* 3-box visual story */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-center pt-1">
                <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200 text-center space-y-2">
                  <div className="w-10 h-10 rounded-xl bg-white border border-slate-200 text-slate-700 flex items-center justify-center mx-auto">
                    {storyStep === 'receive' ? (
                      <Store className="w-5 h-5" />
                    ) : storyStep === 'protect' ? (
                      <ShoppingBag className="w-5 h-5" />
                    ) : (
                      <Boxes className="w-5 h-5" />
                    )}
                  </div>
                  <div className="text-sm font-semibold text-[#0F172A]">{currentStory.fromLabel}</div>
                  <div className="text-xs text-slate-500">{currentStory.fromSub}</div>
                </div>

                <div className="p-4 rounded-2xl bg-[#1D4ED8] text-white text-center space-y-2">
                  <div className="w-10 h-10 rounded-xl bg-white/15 flex items-center justify-center mx-auto">
                    {storyStep === 'receive' ? (
                      <Bell className="w-5 h-5" />
                    ) : storyStep === 'protect' ? (
                      <KeyRound className="w-5 h-5" />
                    ) : (
                      <GitBranch className="w-5 h-5" />
                    )}
                  </div>
                  <div className="text-sm font-bold">{currentStory.middleLabel}</div>
                  <div className="text-xs text-blue-100">{currentStory.middleSub}</div>
                </div>

                <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200 text-center space-y-2">
                  <div className="w-10 h-10 rounded-xl bg-white border border-slate-200 text-emerald-700 flex items-center justify-center mx-auto">
                    {storyStep === 'receive' ? (
                      <CheckCircle2 className="w-5 h-5" />
                    ) : storyStep === 'protect' ? (
                      <ShieldCheck className="w-5 h-5" />
                    ) : (
                      <Smartphone className="w-5 h-5" />
                    )}
                  </div>
                  <div className="text-sm font-semibold text-[#0F172A]">{currentStory.toLabel}</div>
                  <div className="text-xs text-slate-500">{currentStory.toSub}</div>
                </div>
              </div>

              <div className="flex items-center gap-2 pt-3 border-t border-slate-100 text-sm font-medium text-emerald-700">
                <CheckCircle2 className="w-4 h-4 shrink-0" />
                <span>{currentStory.statusText}</span>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* 3 Simple Steps */}
      <section id="como-funciona" className="bg-white border-y border-slate-200">
        <div className="max-w-6xl mx-auto px-5 sm:px-6 py-16 lg:py-20 space-y-10">
          <div className="max-w-2xl space-y-2">
            <h2 className="font-display text-3xl sm:text-4xl font-extrabold tracking-tight text-[#0F172A]">
              {t('Funciona em 3 passos simples', 'It works in 3 simple steps')}
            </h2>
            <p className="text-base text-slate-600">
              {t(
                'Feito para qualquer pessoa perceber logo à primeira vista.',
                'Built so anyone understands it at first glance.'
              )}
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
            <div className="p-6 rounded-3xl bg-blue-50/70 border-2 border-b-[5px] border-blue-200 space-y-3">
              <div className="w-10 h-10 rounded-full bg-[#1D4ED8] text-white font-display font-bold text-lg flex items-center justify-center tabular-nums">
                1
              </div>
              <h3 className="font-display text-xl font-bold text-[#0F172A]">
                {t('Adicione a sua app', 'Add your app')}
              </h3>
              <p className="text-sm text-slate-600 leading-relaxed">
                {t(
                  'Escreva o nome (ex.: Minha Loja) e escolha uma cor. O ApiGrade cria os links e as senhas automaticamente.',
                  'Write a name (e.g. My Store) and pick a color. ApiGrade creates the links and keys automatically.'
                )}
              </p>
            </div>

            <div className="p-6 rounded-3xl bg-emerald-50/70 border-2 border-b-[5px] border-emerald-200 space-y-3">
              <div className="w-10 h-10 rounded-full bg-[#0F172A] text-white font-display font-bold text-lg flex items-center justify-center tabular-nums">
                2
              </div>
              <h3 className="font-display text-xl font-bold text-[#0F172A]">
                {t('Receba avisos na hora', 'Get instant alerts')}
              </h3>
              <p className="text-sm text-slate-600 leading-relaxed">
                {t(
                  'Quando acontece um pagamento ou novo pedido, ele aparece logo no seu painel com todos os detalhes.',
                  'When a payment or new order happens, it shows up right in your panel with every detail.'
                )}
              </p>
            </div>

            <div className="p-6 rounded-3xl bg-violet-50/70 border-2 border-b-[5px] border-violet-200 space-y-3">
              <div className="w-10 h-10 rounded-full bg-emerald-600 text-white font-display font-bold text-lg flex items-center justify-center tabular-nums">
                3
              </div>
              <h3 className="font-display text-xl font-bold text-[#0F172A]">
                {t('Envie para onde quiser', 'Send it anywhere')}
              </h3>
              <p className="text-sm text-slate-600 leading-relaxed">
                {t(
                  'Escolha que outras apps recebem o aviso. Se alguma estiver desligada, o ApiGrade tenta enviar outra vez.',
                  'Pick which other apps get the alert. If one is offline, ApiGrade tries sending it again.'
                )}
              </p>
            </div>
          </div>

          <div className="rounded-2xl bg-blue-50 border border-blue-200 px-5 py-4 flex flex-wrap items-center justify-center gap-3 text-sm font-medium text-slate-800">
            <span className="text-[#1D4ED8] font-semibold">{t('Exemplo real:', 'Real example:')}</span>
            <span>{t('Cliente paga na sua loja', 'Customer pays in your store')}</span>
            <ArrowRight className="w-4 h-4 text-[#1D4ED8] shrink-0" aria-hidden="true" />
            <span>{t('O ApiGrade recebe o aviso', 'ApiGrade receives the alert')}</span>
            <ArrowRight className="w-4 h-4 text-[#1D4ED8] shrink-0" aria-hidden="true" />
            <span className="text-emerald-700 font-semibold">{t('As suas outras apps sabem na hora', 'Your other apps know instantly')}</span>
          </div>
        </div>
      </section>

      {/* Why Use It — Asymmetric Bento, plain language */}
      <section id="vantagens" className="max-w-6xl mx-auto w-full px-5 sm:px-6 py-16 lg:py-20 space-y-10">
        <div className="max-w-2xl space-y-2">
          <h2 className="font-display text-3xl sm:text-4xl font-extrabold tracking-tight text-[#0F172A]">
            {t('Tudo organizado, sem confusão', 'Everything organized, zero confusion')}
          </h2>
          <p className="text-base text-slate-600">
            {t(
              'O trabalho difícil fica escondido atrás do ecrã. Para si, tudo é simples e claro.',
              'The hard work stays behind the scenes. For you, everything is simple and clear.'
            )}
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
          <div className="md:col-span-2 bg-white border border-slate-200 rounded-2xl p-6 sm:p-8 flex flex-col justify-between gap-5">
            <div className="space-y-3">
              <div className="w-11 h-11 rounded-xl bg-blue-50 text-[#1D4ED8] flex items-center justify-center">
                <Boxes className="w-5 h-5" />
              </div>
              <h3 className="font-display text-2xl font-bold text-[#0F172A]">
                {t('Cada app com a sua cor e espaço', 'Every app has its own color and space')}
              </h3>
              <p className="text-sm sm:text-base text-slate-600 leading-relaxed max-w-xl">
                {t(
                  'Separe a sua loja, o seu sistema de pagamentos e a sua app móvel. Num segundo sabe de onde veio cada aviso e para onde foi.',
                  'Keep your store, payments, and mobile app neatly apart. See in one second where every alert came from and where it went.'
                )}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-4 text-sm font-medium text-slate-700 pt-2 border-t border-slate-100">
              <span className="inline-flex items-center gap-2">
                <span className="w-3 h-3 rounded-full bg-blue-600" aria-hidden="true" />
                {t('Loja Online', 'Online Store')}
              </span>
              <span className="inline-flex items-center gap-2">
                <span className="w-3 h-3 rounded-full bg-emerald-600" aria-hidden="true" />
                {t('Pagamentos', 'Payments')}
              </span>
              <span className="inline-flex items-center gap-2">
                <span className="w-3 h-3 rounded-full bg-violet-600" aria-hidden="true" />
                {t('App Móvel', 'Mobile App')}
              </span>
            </div>
          </div>

          <div className="bg-[#0F172A] text-white rounded-2xl p-6 sm:p-8 flex flex-col justify-between gap-4">
            <div className="w-11 h-11 rounded-xl bg-white/10 text-emerald-300 flex items-center justify-center">
              <ShieldCheck className="w-5 h-5" />
            </div>
            <div className="space-y-2">
              <h3 className="font-display text-xl font-bold">
                {t('Seguro por defeito', 'Safe by default')}
              </h3>
              <p className="text-sm text-slate-300 leading-relaxed">
                {t(
                  'As suas chaves ficam trancadas no servidor. Pode pausar ou trocar uma chave a qualquer momento sem desligar tudo.',
                  'Your keys stay locked on the server. Pause or change a key anytime without shutting everything down.'
                )}
              </p>
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-2xl p-6 space-y-3">
            <div className="w-11 h-11 rounded-xl bg-emerald-50 text-emerald-700 flex items-center justify-center">
              <RefreshCw className="w-5 h-5" />
            </div>
            <h3 className="font-display text-lg font-bold text-[#0F172A]">
              {t('Não perde avisos', 'Never lose an alert')}
            </h3>
            <p className="text-sm text-slate-600 leading-relaxed">
              {t(
                'Se a app de destino falhar, o ApiGrade guarda o aviso e tenta entregar de novo por si.',
                'If a target app goes down, ApiGrade saves the alert and tries sending it again.'
              )}
            </p>
          </div>

          <div className="md:col-span-2 bg-white border border-slate-200 rounded-2xl p-6 sm:p-8 flex flex-col sm:flex-row sm:items-center justify-between gap-6">
            <div className="space-y-2 max-w-lg">
              <div className="w-11 h-11 rounded-xl bg-slate-100 text-slate-800 flex items-center justify-center">
                <CheckCircle2 className="w-5 h-5" />
              </div>
              <h3 className="font-display text-xl font-bold text-[#0F172A]">
                {t('Veja num instante se funcionou', 'See right away if it worked')}
              </h3>
              <p className="text-sm text-slate-600 leading-relaxed">
                {t(
                  'Cada pedido mostra a hora certa, o tempo que demorou e se foi entregue bem. Sem adivinhar.',
                  'Every request shows the exact time, speed, and whether it arrived safely. No guessing.'
                )}
              </p>
            </div>
            <button
              type="button"
              onClick={onGetStarted}
              className="px-5 py-3 text-sm font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-xl transition-colors whitespace-nowrap shrink-0 cursor-pointer self-start sm:self-center"
            >
              {t('Criar Conta', 'Create Account')}
            </button>
          </div>
        </div>
      </section>

      {/* Live Plans from /api/public/config */}
      {plans.length > 0 && (
        <section id="planos" className="bg-white border-y border-slate-200">
          <div className="max-w-6xl mx-auto px-5 sm:px-6 py-16 lg:py-20 space-y-10">
            <div className="max-w-2xl space-y-2">
              <h2 className="font-display text-3xl sm:text-4xl font-extrabold tracking-tight text-[#0F172A]">
                {t('Planos disponíveis', 'Available plans')}
              </h2>
              <p className="text-base text-slate-600">
                {t(
                  'Comece agora sem pagar nada online nesta fase inicial.',
                  'Start now with no online payments during early access.'
                )}
              </p>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
              {plans.map((plan) => (
                <div
                  key={plan.id}
                  className="bg-white border-2 border-b-[5px] border-blue-200 rounded-3xl p-6 flex flex-col justify-between gap-6 shadow-sm"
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
                    <ul className="space-y-2.5 text-sm text-slate-600 pt-3 border-t border-slate-200">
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
                            `Até ${plan.maxSecondaryPerPrimary} cópias por API`,
                            `Up to ${plan.maxSecondaryPerPrimary} copies per API`
                          )}
                        </span>
                      </li>
                      <li className="flex items-center gap-2">
                        <Check className="w-4 h-4 text-emerald-600 shrink-0" />
                        <span className="tabular-nums">
                          {t(`Até ${plan.maxWebhooks} avisos activos`, `Up to ${plan.maxWebhooks} active webhooks`)}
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
          </div>
        </section>
      )}

      {/* Simple FAQ */}
      <section id="perguntas" className="max-w-4xl mx-auto w-full px-5 sm:px-6 py-16 lg:py-20 space-y-8">
        <div className="text-center space-y-2">
          <h2 className="font-display text-3xl sm:text-4xl font-extrabold tracking-tight text-[#0F172A]">
            {t('Dúvidas comuns', 'Common questions')}
          </h2>
          <p className="text-base text-slate-600">
            {t('Respostas curtas e fáceis de entender.', 'Short and easy answers.')}
          </p>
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

      {/* Final Call to Action */}
      <section className="bg-[#1D4ED8] text-white">
        <div className="max-w-6xl mx-auto px-5 sm:px-6 py-14 lg:py-16 flex flex-col md:flex-row md:items-center justify-between gap-6">
          <div className="max-w-xl space-y-2">
            <h2 className="font-display text-3xl sm:text-4xl font-extrabold tracking-tight">
              {t('Pronto para ligar as suas apps?', 'Ready to connect your apps?')}
            </h2>
            <p className="text-base text-blue-100">
              {t(
                'Crie a sua conta grátis e veja tudo a funcionar em poucos segundos.',
                'Create your free account and see it working in seconds.'
              )}
            </p>
          </div>
          <button
            type="button"
            onClick={onGetStarted}
            className="px-8 py-3.5 text-base font-bold text-[#0F172A] bg-white hover:bg-slate-100 rounded-xl transition-colors flex items-center justify-center gap-2 whitespace-nowrap cursor-pointer shrink-0 self-start md:self-center"
          >
            <span>{t('Criar Conta', 'Create Account')}</span>
            <ArrowRight className="w-4 h-4 shrink-0" />
          </button>
        </div>
      </section>

      {/* Quiet Footer */}
      <footer className="bg-[#090E1A] text-slate-400 border-t border-slate-800">
        <div className="max-w-6xl mx-auto px-5 sm:px-6 py-8 flex flex-col md:flex-row md:items-center justify-between gap-6">
          <div className="space-y-1">
            <div className="font-display text-base font-bold text-white tracking-tight">ApiGrade</div>
            <p className="text-xs text-slate-500">
              © {new Date().getFullYear()} ApiGrade.{' '}
              {t('Ligue as suas apps com facilidade.', 'Connect your apps with ease.')}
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
