import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  BarChart3,
  BookOpen,
  CreditCard,
  FileText,
  HelpCircle,
  KeyRound,
  Layers,
  LayoutDashboard,
  LogOut,
  Menu,
  Pause,
  Radio,
  RefreshCw,
  Server,
  User,
  Webhook,
  X,
  Zap,
} from 'lucide-react';
import type {
  AlertRulePublic,
  AuditLogPublic,
  DashboardMetrics,
  DeliveryLogPublic,
  EventDefinitionPublic,
  InboundWebhookAttemptPublic,
  OnboardingProvisionBundle,
  PrimaryApiPublic,
  RequestLogPublic,
  SecondaryApiPublic,
  UserNotificationPublic,
  UserPublic,
  WebhookPublic,
  WorkspaceBaseUrls,
} from '../shared/types';
import { apiRequest, ApiError } from '../lib/apiClient';
import { DashboardOverview } from './OverviewAndAnalytics';
import { AnalyticsView } from './AnalyticsView';
import { PrimaryApisView } from './PrimaryApisView';
import { IntegrationsView } from './IntegrationsView';
import { SecondaryApisView } from './SecondaryApisView';
import { EventsView, LogsAndDlqView, WebhooksView } from './WebhooksAndEventsView';
import {
  BillingView,
  DocumentationView,
  ProfileSecurityView,
  SupportView,
} from './DocsBillingSupportProfile';
import { LanguageSwitcher, useI18n } from '../lib/i18n';

interface UserWorkspaceProps {
  user: UserPublic;
  onboardingBundle?: OnboardingProvisionBundle | null;
  onDismissOnboarding?: () => void;
  onUserUpdated: (user: UserPublic) => void;
  onLogout: () => void;
}

type NavTab =
  | 'dashboard'
  | 'primary-apis'
  | 'secondary-apis'
  | 'webhooks'
  | 'events'
  | 'logs'
  | 'stats'
  | 'api-keys'
  | 'integrations'
  | 'docs'
  | 'billing'
  | 'profile'
  | 'support';

interface NavItemDef {
  id: NavTab;
  labelPt: string;
  labelEn: string;
  hintPt: string;
  hintEn: string;
  icon: React.ComponentType<{ className?: string }>;
  iconBoxClass: string;
  activeClass: string;
  headerIconClass: string;
}

const NAV_GROUPS: Array<{
  titlePt: string;
  titleEn: string;
  items: NavItemDef[];
}> = [
  {
    titlePt: 'Início',
    titleEn: 'Start',
    items: [
      {
        id: 'dashboard',
        labelPt: 'Visão Geral',
        labelEn: 'Overview',
        hintPt: 'Resumo e atalhos',
        hintEn: 'Summary & shortcuts',
        icon: LayoutDashboard,
        iconBoxClass: 'bg-slate-800 text-slate-300',
        activeClass: 'bg-[#1D4ED8] text-white shadow-sm',
        headerIconClass: 'bg-slate-100 text-slate-700',
      },
    ],
  },
  {
    titlePt: 'As minhas ligações',
    titleEn: 'My connections',
    items: [
      {
        id: 'integrations',
        labelPt: 'Integrações',
        labelEn: 'Integrations',
        hintPt: 'Aplicações, credenciais e ligações',
        hintEn: 'Apps, credentials & connections',
        icon: Layers,
        iconBoxClass: 'bg-slate-800 text-slate-300',
        activeClass: 'bg-[#1D4ED8] text-white shadow-sm',
        headerIconClass: 'bg-slate-100 text-slate-700',
      },
      {
        id: 'primary-apis',
        labelPt: 'APIs principais',
        labelEn: 'Primary APIs',
        hintPt: 'REST, MCP e endpoints geridos',
        hintEn: 'REST, MCP & managed endpoints',
        icon: Server,
        iconBoxClass: 'bg-slate-800 text-slate-300',
        activeClass: 'bg-[#1D4ED8] text-white shadow-sm',
        headerIconClass: 'bg-slate-100 text-slate-700',
      },
      {
        id: 'secondary-apis',
        labelPt: 'APIs Secundárias',
        labelEn: 'Secondary APIs',
        hintPt: 'Cópias seguras (1–10)',
        hintEn: 'Safe copies (1–10)',
        icon: Layers,
        iconBoxClass: 'bg-slate-800 text-slate-300',
        activeClass: 'bg-[#1D4ED8] text-white shadow-sm',
        headerIconClass: 'bg-slate-100 text-slate-700',
      },
      {
        id: 'webhooks',
        labelPt: 'Webhooks',
        labelEn: 'Webhooks',
        hintPt: 'Avisos automáticos',
        hintEn: 'Automatic alerts',
        icon: Webhook,
        iconBoxClass: 'bg-slate-800 text-slate-300',
        activeClass: 'bg-[#1D4ED8] text-white shadow-sm',
        headerIconClass: 'bg-slate-100 text-slate-700',
      },
      {
        id: 'events',
        labelPt: 'Eventos',
        labelEn: 'Events',
        hintPt: 'Tipos de aviso',
        hintEn: 'Alert types',
        icon: Zap,
        iconBoxClass: 'bg-slate-800 text-slate-300',
        activeClass: 'bg-[#1D4ED8] text-white shadow-sm',
        headerIconClass: 'bg-slate-100 text-slate-700',
      },
      {
        id: 'api-keys',
        labelPt: 'Chaves de Acesso',
        labelEn: 'Access Keys',
        hintPt: 'Senhas das suas APIs',
        hintEn: 'Passwords for APIs',
        icon: KeyRound,
        iconBoxClass: 'bg-slate-800 text-slate-300',
        activeClass: 'bg-[#1D4ED8] text-white shadow-sm',
        headerIconClass: 'bg-slate-100 text-slate-700',
      },
    ],
  },
  {
    titlePt: 'Acompanhar',
    titleEn: 'Monitor',
    items: [
      {
        id: 'logs',
        labelPt: 'Registo e Erros',
        labelEn: 'Logs & Errors',
        hintPt: 'Ver o que chegou',
        hintEn: 'Inspect activity',
        icon: FileText,
        iconBoxClass: 'bg-slate-800 text-slate-300',
        activeClass: 'bg-[#1D4ED8] text-white shadow-sm',
        headerIconClass: 'bg-slate-100 text-slate-700',
      },
      {
        id: 'stats',
        labelPt: 'Estatísticas',
        labelEn: 'Analytics',
        hintPt: 'Gráficos e rapidez',
        hintEn: 'Charts & speed',
        icon: BarChart3,
        iconBoxClass: 'bg-slate-800 text-slate-300',
        activeClass: 'bg-[#1D4ED8] text-white shadow-sm',
        headerIconClass: 'bg-slate-100 text-slate-700',
      },
    ],
  },
  {
    titlePt: 'Conta e ajuda',
    titleEn: 'Account & help',
    items: [
      {
        id: 'docs',
        labelPt: 'Guia Fácil',
        labelEn: 'Easy Guide',
        hintPt: 'Como usar passo a passo',
        hintEn: 'Step-by-step guide',
        icon: BookOpen,
        iconBoxClass: 'bg-slate-800 text-slate-300',
        activeClass: 'bg-[#1D4ED8] text-white shadow-sm',
        headerIconClass: 'bg-slate-100 text-slate-700',
      },
      {
        id: 'billing',
        labelPt: 'Plano e Limites',
        labelEn: 'Plan & Limits',
        hintPt: 'O que está incluído',
        hintEn: 'What is included',
        icon: CreditCard,
        iconBoxClass: 'bg-slate-800 text-slate-300',
        activeClass: 'bg-[#1D4ED8] text-white shadow-sm',
        headerIconClass: 'bg-slate-100 text-slate-700',
      },
      {
        id: 'profile',
        labelPt: 'Meu Perfil',
        labelEn: 'My Profile',
        hintPt: 'Dados básicos e contactos',
        hintEn: 'Basic info & contacts',
        icon: User,
        iconBoxClass: 'bg-slate-800 text-slate-300',
        activeClass: 'bg-[#1D4ED8] text-white shadow-sm',
        headerIconClass: 'bg-slate-100 text-slate-700',
      },
      {
        id: 'support',
        labelPt: 'Ajuda e Suporte',
        labelEn: 'Help & Support',
        hintPt: 'Falar connosco',
        hintEn: 'Contact our team',
        icon: HelpCircle,
        iconBoxClass: 'bg-slate-800 text-slate-300',
        activeClass: 'bg-[#1D4ED8] text-white shadow-sm',
        headerIconClass: 'bg-slate-100 text-slate-700',
      },
    ],
  },
];

const NAV_ITEMS: NavItemDef[] = NAV_GROUPS.flatMap((g) => g.items);

export const UserWorkspace: React.FC<UserWorkspaceProps> = ({
  user,
  onboardingBundle = null,
  onDismissOnboarding,
  onUserUpdated,
  onLogout,
}) => {
  const { locale, t } = useI18n();
  const [activeTab, setActiveTab] = useState<NavTab>('dashboard');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [liveMode, setLiveMode] = useState(false);
  const [lastRefreshedAt, setLastRefreshedAt] = useState<Date | null>(null);

  const [metrics, setMetrics] = useState<DashboardMetrics | null>(null);
  const [primaryApis, setPrimaryApis] = useState<PrimaryApiPublic[]>([]);
  const [secondaryApis, setSecondaryApis] = useState<SecondaryApiPublic[]>([]);
  const [webhooks, setWebhooks] = useState<WebhookPublic[]>([]);
  const [events, setEvents] = useState<EventDefinitionPublic[]>([]);
  const [deliveries, setDeliveries] = useState<DeliveryLogPublic[]>([]);
  const [requestLogs, setRequestLogs] = useState<RequestLogPublic[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLogPublic[]>([]);
  const [inboundAttempts, setInboundAttempts] = useState<InboundWebhookAttemptPublic[]>([]);
  const [alertRule, setAlertRule] = useState<AlertRulePublic>({
    enabled: true,
    inboundAuthFailureThreshold: 3,
    outboundFailureThreshold: 3,
    windowMinutes: 15,
  });
  const [alertNotifications, setAlertNotifications] = useState<UserNotificationPublic[]>([]);
  const [unreadAlertCount, setUnreadAlertCount] = useState(0);
  const [logsInitialSubTab, setLogsInitialSubTab] = useState<'inbound' | 'deliveries' | 'alerts'>('inbound');
  const [baseUrls, setBaseUrls] = useState<WorkspaceBaseUrls>(() => {
    const envBase = (import.meta.env.VITE_API_BASE_URL as string | undefined)?.trim().replace(/\/+$/, '');
    const fallbackOrigin =
      envBase && /^https?:\/\//i.test(envBase)
        ? envBase
        : typeof window !== 'undefined' && window.location?.origin
          ? window.location.origin.replace(/\/+$/, '')
          : '';
    return {
      origin: fallbackOrigin,
      apiBaseUrl: `${fallbackOrigin}/v1`,
      webhookReceiveBaseUrl: `${fallbackOrigin}/webhooks`,
    };
  });
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [refreshError, setRefreshError] = useState<string | null>(null);

  const [preselectedPrimary, setPreselectedPrimary] = useState<PrimaryApiPublic | null>(null);
  const [docsSecondaryId, setDocsSecondaryId] = useState<string | null>(null);

  const refreshData = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    setRefreshing(true);
    setRefreshError(null);
    try {
      const [dash, pri, sec, wh, ev, dlv, reqs, aud, urls, inb, alrt] = await Promise.all([
        apiRequest<{ metrics: DashboardMetrics }>('/api/dashboard'),
        apiRequest<{ primaryApis: PrimaryApiPublic[] }>('/api/primary-apis'),
        apiRequest<{ secondaryApis: SecondaryApiPublic[] }>('/api/secondary-apis'),
        apiRequest<{ webhooks: WebhookPublic[] }>('/api/webhooks'),
        apiRequest<{ events: EventDefinitionPublic[] }>('/api/events'),
        apiRequest<{ deliveries: DeliveryLogPublic[] }>('/api/deliveries'),
        apiRequest<{ requestLogs: RequestLogPublic[] }>('/api/request-logs'),
        apiRequest<{ auditLogs: AuditLogPublic[] }>('/api/audit-logs'),
        apiRequest<WorkspaceBaseUrls>('/api/workspace/base-urls'),
        apiRequest<{ attempts: InboundWebhookAttemptPublic[] }>('/api/inbound-attempts'),
        apiRequest<{
          rule: AlertRulePublic;
          notifications: UserNotificationPublic[];
          unreadCount: number;
        }>('/api/alert-rules'),
      ]);
      setMetrics(dash.metrics);
      setPrimaryApis(pri.primaryApis);
      setSecondaryApis(sec.secondaryApis);
      setWebhooks(wh.webhooks);
      setEvents(ev.events);
      setDeliveries(dlv.deliveries);
      setRequestLogs(reqs.requestLogs);
      setAuditLogs(aud.auditLogs);
      setInboundAttempts(inb.attempts ?? []);
      if (alrt?.rule) setAlertRule(alrt.rule);
      setAlertNotifications(alrt?.notifications ?? []);
      setUnreadAlertCount(alrt?.unreadCount ?? 0);
      if (urls?.apiBaseUrl && urls?.webhookReceiveBaseUrl) {
        setBaseUrls(urls);
      }
      setLastRefreshedAt(new Date());
    } catch (err) {
      const msg =
        err instanceof ApiError
          ? err.message
          : 'Não foi possível actualizar os dados do painel. Verifique a ligação e tente novamente.';
      setRefreshError(msg);
      throw err;
    } finally {
      setRefreshing(false);
      if (!silent) setLoading(false);
    }
  }, []);

  const handleSilentRefresh = useCallback(async () => {
    await refreshData(true);
  }, [refreshData]);

  useEffect(() => {
    void refreshData(false).catch(() => undefined);
  }, [refreshData]);

  useEffect(() => {
    if (!liveMode) return;
    const timer = window.setInterval(() => {
      if (!document.hidden) {
        void refreshData(true).catch(() => undefined);
      }
    }, 5000);
    return () => window.clearInterval(timer);
  }, [liveMode, refreshData]);

  const currentNavItem = NAV_ITEMS.find((n) => n.id === activeTab) ?? NAV_ITEMS[0];
  const CurrentNavIcon = currentNavItem.icon;
  const currentNavLabel = locale === 'en' ? currentNavItem.labelEn : currentNavItem.labelPt;
  const currentNavHint = locale === 'en' ? currentNavItem.hintEn : currentNavItem.hintPt;

  const userInitials = (user.fullName || user.email || 'U')
    .split(/\s+/)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() || '')
    .join('');

  const handleOpenGenerator = (primary: PrimaryApiPublic) => {
    setPreselectedPrimary(primary);
    setActiveTab('secondary-apis');
  };

  const handleOpenDocs = (sec: SecondaryApiPublic) => {
    setDocsSecondaryId(sec.id);
    setActiveTab('docs');
  };

  const eventNames = events.map((e) => e.eventName);

  const sidebarContent = (
    <div className="flex flex-col h-full justify-between">
      <div className="p-4 space-y-5 overflow-y-auto">
        <div className="flex items-center justify-between px-1">
          <div className="flex items-center gap-2.5 min-w-0">
            <img src="/icon.svg" alt="" className="w-8 h-8 rounded-lg shrink-0" />
            <div className="min-w-0">
              <span className="font-display text-base font-bold tracking-tight text-white block leading-tight">
                ApiGrade
              </span>
              <span className="text-[11px] text-slate-400 block leading-tight truncate">
                {t('Painel do cliente', 'User panel')}
              </span>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setMobileMenuOpen(false)}
            aria-label={t('Fechar menu', 'Close menu')}
            className="lg:hidden text-slate-400 hover:text-white p-1"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Simple color key inside sidebar */}
        <div className="rounded-xl bg-slate-900/90 border border-slate-800 p-3 space-y-1.5 text-[11px]">
          <div className="font-medium text-slate-300">
            {t('Guia rápido de cores', 'Quick color guide')}
          </div>
          <div className="flex items-center gap-2 text-emerald-300">
            <span className="w-2.5 h-2.5 rounded-sm bg-emerald-400 shrink-0" aria-hidden="true" />
            <span className="truncate">{t('Criada pelo ApiGrade', 'Created by ApiGrade')}</span>
          </div>
          <div className="flex items-center gap-2 text-violet-300">
            <span className="w-2.5 h-2.5 rounded-sm bg-violet-400 shrink-0" aria-hidden="true" />
            <span className="truncate">{t('Vinda de outro app', 'From another app')}</span>
          </div>
        </div>

        <nav aria-label={t('Navegação principal', 'Primary navigation')} className="space-y-4">
          {NAV_GROUPS.map((group) => (
            <div key={group.titlePt} className="space-y-1">
              <div className="px-2.5 text-[11px] font-medium text-slate-400">
                {locale === 'en' ? group.titleEn : group.titlePt}
              </div>
              <div className="space-y-0.5">
                {group.items.map((item) => {
                  const Icon = item.icon;
                  const active = activeTab === item.id;
                  const label = locale === 'en' ? item.labelEn : item.labelPt;
                  const hint = locale === 'en' ? item.hintEn : item.hintPt;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => {
                        setActiveTab(item.id);
                        setMobileMenuOpen(false);
                      }}
                      className={`w-full flex items-center gap-2.5 px-2.5 py-2 rounded-xl transition-colors duration-150 text-left cursor-pointer ${
                        active
                          ? item.activeClass
                          : 'text-slate-200 hover:bg-slate-800/80 hover:text-white'
                      }`}
                    >
                      <span
                        className={`w-7 h-7 rounded-lg flex items-center justify-center shrink-0 transition-colors ${
                          active ? 'bg-white/20 text-white' : item.iconBoxClass
                        }`}
                      >
                        <Icon className="w-3.5 h-3.5" />
                      </span>
                      <span className="flex-1 min-w-0">
                        <span className="block text-xs font-semibold leading-tight truncate">
                          {label}
                        </span>
                        <span
                          className={`block text-[10px] leading-tight truncate mt-0.5 ${
                            active ? 'text-white/80' : 'text-slate-400'
                          }`}
                        >
                          {hint}
                        </span>
                      </span>
                      {item.id === 'logs' && unreadAlertCount > 0 && (
                        <span className="px-1.5 py-0.5 text-[10px] font-semibold bg-amber-400 text-slate-950 rounded-full tabular-nums shrink-0">
                          {unreadAlertCount > 9 ? '9+' : unreadAlertCount}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
        </nav>
      </div>

      <div className="p-3.5 border-t border-slate-800 space-y-2.5 text-xs bg-slate-950/40">
        <button
          type="button"
          onClick={() => {
            setActiveTab('profile');
            setMobileMenuOpen(false);
          }}
          className="w-full flex items-center gap-2.5 px-2 py-1.5 rounded-lg hover:bg-slate-800/80 text-left transition-colors cursor-pointer"
        >
          <div className="w-8 h-8 rounded-full bg-slate-700 text-white font-semibold text-xs flex items-center justify-center shrink-0">
            {userInitials}
          </div>
          <div className="min-w-0 flex-1">
            <div className="font-medium text-white truncate">{user.fullName}</div>
            <div className="text-[11px] text-slate-400 truncate">{user.email}</div>
          </div>
        </button>
        <button
          type="button"
          onClick={onLogout}
          className="w-full px-3 py-1.5 text-left text-rose-300 hover:text-rose-200 hover:bg-rose-500/10 rounded-lg flex items-center gap-2 transition-colors cursor-pointer"
        >
          <LogOut className="w-3.5 h-3.5" />
          <span>{t('Sair da conta', 'Sign Out')}</span>
        </button>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen bg-[#F5F7FB] flex">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:block w-[264px] bg-[#0F172A] text-slate-200 shrink-0 sticky top-0 h-screen border-r border-slate-800">
        {sidebarContent}
      </aside>

      {/* Mobile Sidebar Overlay */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div className="w-[272px] bg-[#0F172A] text-slate-200 h-full shadow-2xl">{sidebarContent}</div>
          <div
            className="flex-1 bg-slate-900/50 backdrop-blur-[1px]"
            onClick={() => setMobileMenuOpen(false)}
            aria-hidden="true"
          />
        </div>
      )}

      {/* Main Viewport */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Contextual Header */}
        <header className="h-16 bg-white/95 backdrop-blur-sm border-b border-slate-200/90 px-4 lg:px-8 flex items-center justify-between gap-4 sticky top-0 z-20">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              aria-label={t('Abrir menu de navegação', 'Open navigation menu')}
              className="lg:hidden p-2 text-slate-700 hover:text-slate-900 rounded-lg hover:bg-slate-100"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${currentNavItem.headerIconClass}`}>
              <CurrentNavIcon className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <div className="text-sm font-semibold text-slate-900 truncate leading-tight">
                {currentNavLabel}
              </div>
              <div className="text-[11px] text-slate-500 truncate leading-tight hidden sm:block">
                {currentNavHint}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2 text-xs text-slate-600 shrink-0">
            <button
              type="button"
              onClick={() => void handleSilentRefresh().catch(() => undefined)}
              disabled={refreshing}
              title={
                lastRefreshedAt
                  ? `${t('Última actualização', 'Last update')}: ${lastRefreshedAt.toLocaleTimeString()}`
                  : t('Actualizar agora todos os dados', 'Refresh all data now')
              }
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 disabled:opacity-60 font-medium transition-colors cursor-pointer whitespace-nowrap"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
              <span className="hidden sm:inline">{refreshing ? t('A actualizar...', 'Refreshing...') : t('Actualizar', 'Refresh')}</span>
            </button>
            <button
              type="button"
              onClick={() => setLiveMode((v) => !v)}
              title={
                lastRefreshedAt
                  ? `${t('Última actualização', 'Last update')}: ${lastRefreshedAt.toLocaleTimeString()}`
                  : t('Actualização automática a cada 5s', 'Auto-refresh every 5s')
              }
              className={`hidden sm:inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border font-medium transition-colors cursor-pointer whitespace-nowrap ${
                liveMode
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                  : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
              }`}
            >
              {liveMode ? <Radio className="w-3.5 h-3.5" /> : <Pause className="w-3.5 h-3.5" />}
              <span>{liveMode ? t('Ao vivo (5s)', 'Live (5s)') : t('Actualizar auto', 'Auto refresh')}</span>
            </button>
            <LanguageSwitcher compact />
            <span className="hidden md:inline text-slate-500 capitalize">
              {t('Plano', 'Plan')}: <strong className="text-slate-800">{user.planId}</strong>
            </span>
          </div>
        </header>

        <main className="flex-1 p-4 sm:p-6 lg:p-8 max-w-[1320px] w-full mx-auto">
          {refreshError && (
            <div className="mb-5 p-3.5 bg-red-50 border border-red-200 rounded-xl flex flex-wrap items-center justify-between gap-3 text-xs text-red-900">
              <span>{refreshError}</span>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => void handleSilentRefresh().catch(() => undefined)}
                  className="px-3 py-1 bg-red-600 hover:bg-red-700 text-white font-medium rounded-lg cursor-pointer"
                >
                  {t('Tentar novamente', 'Retry')}
                </button>
                <button
                  type="button"
                  onClick={() => setRefreshError(null)}
                  aria-label={t('Fechar erro', 'Dismiss error')}
                  className="p-1 text-red-700 hover:text-red-900 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>
          )}
          {unreadAlertCount > 0 && activeTab !== 'logs' && (
            <div className="mb-5 p-4 bg-amber-50 border border-amber-200 rounded-xl flex flex-wrap items-center justify-between gap-3 text-xs text-amber-950">
              <div className="flex items-center gap-2.5 min-w-0">
                <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
                <span className="font-medium">
                  {t(
                    `Atenção: há ${unreadAlertCount} aviso(s) de erro nas suas ligações para ver.`,
                    `Heads up: ${unreadAlertCount} webhook/API alert(s) need attention.`
                  )}
                </span>
              </div>
              <button
                type="button"
                onClick={() => {
                  setLogsInitialSubTab('alerts');
                  setActiveTab('logs');
                }}
                className="px-3.5 py-1.5 bg-[#0F172A] hover:bg-slate-800 text-white font-medium rounded-lg whitespace-nowrap cursor-pointer"
              >
                {t('Ver o que aconteceu', 'Open alerts')}
              </button>
            </div>
          )}

          {activeTab === 'dashboard' && (
            <DashboardOverview
              metrics={metrics}
              primaryApis={primaryApis}
              secondaryApis={secondaryApis}
              webhooks={webhooks}
              baseUrls={baseUrls}
              onboardingBundle={onboardingBundle}
              onDismissOnboarding={onDismissOnboarding}
              loading={loading}
              onRefresh={handleSilentRefresh}
              onNavigate={(tab) => setActiveTab(tab as NavTab)}
            />
          )}

          {activeTab === 'stats' && <AnalyticsView />}

          {activeTab === 'integrations' && <IntegrationsView />}

          {activeTab === 'primary-apis' && (
            <PrimaryApisView
              primaryApis={primaryApis}
              baseUrls={baseUrls}
              events={eventNames}
              onRefresh={handleSilentRefresh}
              onOpenGenerator={handleOpenGenerator}
              onNavigate={(tab) => setActiveTab(tab as NavTab)}
            />
          )}

          {(activeTab === 'secondary-apis' || activeTab === 'api-keys') && (
            <SecondaryApisView
              mode={activeTab === 'api-keys' ? 'keys' : 'secondary'}
              primaryApis={primaryApis}
              secondaryApis={secondaryApis}
              baseUrls={baseUrls}
              events={eventNames}
              preselectedPrimary={preselectedPrimary}
              onClearPreselected={() => setPreselectedPrimary(null)}
              onRefresh={handleSilentRefresh}
              onOpenDocs={handleOpenDocs}
            />
          )}

          {activeTab === 'webhooks' && (
            <WebhooksView
              webhooks={webhooks}
              primaryApis={primaryApis}
              secondaryApis={secondaryApis}
              baseUrls={baseUrls}
              events={events}
              inboundAttempts={inboundAttempts}
              deliveries={deliveries}
              requestLogs={requestLogs}
              liveMode={liveMode}
              onToggleLive={() => setLiveMode((v) => !v)}
              lastRefreshedAt={lastRefreshedAt}
              onRefresh={handleSilentRefresh}
            />
          )}

          {activeTab === 'events' && (
            <EventsView
              events={events}
              primaryApis={primaryApis}
              secondaryApis={secondaryApis}
              webhooks={webhooks}
              inboundAttempts={inboundAttempts}
              deliveries={deliveries}
              requestLogs={requestLogs}
              liveMode={liveMode}
              onToggleLive={() => setLiveMode((v) => !v)}
              lastRefreshedAt={lastRefreshedAt}
              onRefresh={handleSilentRefresh}
            />
          )}

          {activeTab === 'logs' && (
            <LogsAndDlqView
              deliveries={deliveries}
              requestLogs={requestLogs}
              auditLogs={auditLogs}
              inboundAttempts={inboundAttempts}
              alertRule={alertRule}
              alertNotifications={alertNotifications}
              unreadAlertCount={unreadAlertCount}
              initialSubTab={logsInitialSubTab}
              onRefresh={handleSilentRefresh}
              liveMode={liveMode}
              onToggleLive={() => setLiveMode((v) => !v)}
            />
          )}

          {activeTab === 'docs' && (
            <DocumentationView secondaryApis={secondaryApis} initialSecondaryId={docsSecondaryId} />
          )}

          {activeTab === 'billing' && <BillingView onUserUpdated={onUserUpdated} />}

          {activeTab === 'profile' && (
            <ProfileSecurityView
              user={user}
              onUserUpdated={onUserUpdated}
              onLoggedOut={onLogout}
            />
          )}

          {activeTab === 'support' && <SupportView />}
        </main>
      </div>
    </div>
  );
};
