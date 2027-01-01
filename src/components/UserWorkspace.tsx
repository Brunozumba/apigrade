import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  BarChart3,
  BookOpen,
  Boxes,
  ChevronDown,
  CreditCard,
  FileText,
  GitBranch,
  HelpCircle,
  KeyRound,
  Layers,
  LayoutDashboard,
  LogOut,
  Menu,
  Pause,
  Plus,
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
import { SecondaryApisView } from './SecondaryApisView';
import { EventsView, LogsAndDlqView, WebhooksView } from './WebhooksAndEventsView';
import {
  BillingView,
  DocumentationView,
  ProfileSecurityView,
  SupportView,
} from './DocsBillingSupportProfile';
import { IntegrationsModule } from './IntegrationsModule';
import { ConnectionsView } from './ConnectionsView';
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
  | 'integrations-hub'
  | 'connections'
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
  icon: React.ComponentType<{ className?: string }>;
  tileBg: string;
  tileActive: string;
}

const PRIMARY_NAV: NavItemDef[] = [
  { id: 'dashboard', labelPt: 'Início', labelEn: 'Home', icon: LayoutDashboard, tileBg: 'bg-blue-100 text-blue-600', tileActive: 'bg-blue-600 text-white' },
  { id: 'integrations-hub', labelPt: 'Minhas Apps', labelEn: 'My Apps', icon: Boxes, tileBg: 'bg-emerald-100 text-emerald-600', tileActive: 'bg-emerald-600 text-white' },
  { id: 'connections', labelPt: 'Regras de Envio', labelEn: 'Routing Rules', icon: GitBranch, tileBg: 'bg-violet-100 text-violet-600', tileActive: 'bg-violet-600 text-white' },
  { id: 'logs', labelPt: 'Histórico', labelEn: 'History', icon: FileText, tileBg: 'bg-amber-100 text-amber-600', tileActive: 'bg-amber-500 text-white' },
  { id: 'support', labelPt: 'Ajuda', labelEn: 'Help', icon: HelpCircle, tileBg: 'bg-rose-100 text-rose-600', tileActive: 'bg-rose-500 text-white' },
];

const MORE_NAV: NavItemDef[] = [
  { id: 'primary-apis', labelPt: 'APIs', labelEn: 'APIs', icon: Server, tileBg: 'bg-sky-100 text-sky-600', tileActive: 'bg-sky-600 text-white' },
  { id: 'secondary-apis', labelPt: 'Cópias Seguras', labelEn: 'Safe Copies', icon: Layers, tileBg: 'bg-indigo-100 text-indigo-600', tileActive: 'bg-indigo-600 text-white' },
  { id: 'webhooks', labelPt: 'Avisos (Webhooks)', labelEn: 'Alerts (Webhooks)', icon: Webhook, tileBg: 'bg-teal-100 text-teal-600', tileActive: 'bg-teal-600 text-white' },
  { id: 'events', labelPt: 'Eventos', labelEn: 'Events', icon: Zap, tileBg: 'bg-orange-100 text-orange-600', tileActive: 'bg-orange-500 text-white' },
  { id: 'api-keys', labelPt: 'Chaves', labelEn: 'Access Keys', icon: KeyRound, tileBg: 'bg-yellow-100 text-yellow-700', tileActive: 'bg-yellow-500 text-white' },
  { id: 'stats', labelPt: 'Estatísticas', labelEn: 'Analytics', icon: BarChart3, tileBg: 'bg-cyan-100 text-cyan-600', tileActive: 'bg-cyan-600 text-white' },
  { id: 'docs', labelPt: 'Guia Fácil', labelEn: 'Easy Guide', icon: BookOpen, tileBg: 'bg-pink-100 text-pink-600', tileActive: 'bg-pink-600 text-white' },
  { id: 'billing', labelPt: 'Plano e Limites', labelEn: 'Plan & Limits', icon: CreditCard, tileBg: 'bg-lime-100 text-lime-700', tileActive: 'bg-lime-600 text-white' },
  { id: 'profile', labelPt: 'Meu Perfil', labelEn: 'My Profile', icon: User, tileBg: 'bg-slate-200 text-slate-700', tileActive: 'bg-slate-700 text-white' },
];

const ALL_NAV_ITEMS: NavItemDef[] = [...PRIMARY_NAV, ...MORE_NAV];
const MORE_TAB_IDS = new Set<NavTab>(MORE_NAV.map((item) => item.id));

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
  const [moreOpen, setMoreOpen] = useState(false);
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

  const navigateTo = (tab: NavTab) => {
    setActiveTab(tab);
    if (MORE_TAB_IDS.has(tab)) setMoreOpen(true);
    setMobileMenuOpen(false);
  };

  const currentNavItem = ALL_NAV_ITEMS.find((n) => n.id === activeTab) ?? ALL_NAV_ITEMS[0];
  const currentNavLabel = locale === 'en' ? currentNavItem.labelEn : currentNavItem.labelPt;

  const userInitials = (user.fullName || user.email || 'U')
    .split(/\s+/)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() || '')
    .join('');

  const handleOpenGenerator = (primary: PrimaryApiPublic) => {
    setPreselectedPrimary(primary);
    navigateTo('secondary-apis');
  };

  const handleOpenDocs = (sec: SecondaryApiPublic) => {
    setDocsSecondaryId(sec.id);
    navigateTo('docs');
  };

  const eventNames = events.map((e) => e.eventName);
  const moreSectionExpanded = moreOpen || MORE_TAB_IDS.has(activeTab);

  const sidebarContent = (
    <div className="flex flex-col h-full justify-between bg-white">
      <div className="p-4 space-y-5 overflow-y-auto">
        {/* Brand */}
        <div className="flex items-center justify-between px-1">
          <button
            type="button"
            onClick={() => navigateTo('dashboard')}
            className="flex items-center gap-3 cursor-pointer text-left"
          >
            <img src="/icon.svg" alt="" className="w-11 h-11 rounded-2xl shrink-0 shadow-sm" />
            <div>
              <span className="font-display text-xl font-bold tracking-tight text-slate-900 block leading-none">
                ApiGrade
              </span>
              <span className="text-[11px] font-bold text-blue-600">
                {t('Painel fácil', 'Easy hub')}
              </span>
            </div>
          </button>
          <button
            type="button"
            onClick={() => setMobileMenuOpen(false)}
            aria-label={t('Fechar menu', 'Close menu')}
            className="lg:hidden p-2 text-slate-500 hover:text-slate-800 rounded-xl bg-slate-100 cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Simple 5-item colorful primary nav */}
        <nav aria-label={t('Navegação principal', 'Primary navigation')} className="space-y-2">
          {PRIMARY_NAV.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            const label = locale === 'en' ? item.labelEn : item.labelPt;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => navigateTo(item.id)}
                className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-2xl text-[15px] font-bold transition-all duration-150 text-left cursor-pointer whitespace-nowrap border-2 ${
                  active
                    ? 'bg-blue-50 border-blue-300 border-b-[4px] text-blue-900'
                    : 'bg-white border-transparent text-slate-700 hover:bg-slate-50 hover:border-slate-200'
                }`}
              >
                <span className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${active ? item.tileActive : item.tileBg}`}>
                  <Icon className="w-5 h-5" />
                </span>
                <span className="flex-1 truncate font-display">{label}</span>
                {item.id === 'logs' && unreadAlertCount > 0 && (
                  <span className="px-2 py-0.5 rounded-full bg-amber-400 text-amber-950 font-mono text-xs font-extrabold tabular-nums">
                    {unreadAlertCount > 9 ? '9+' : unreadAlertCount}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        {/* Collapsible advanced tools */}
        <div className="pt-4 border-t-2 border-slate-100">
          <button
            type="button"
            onClick={() => setMoreOpen((v) => !v)}
            aria-expanded={moreSectionExpanded}
            className="w-full flex items-center justify-between px-3.5 py-2.5 text-xs font-extrabold uppercase tracking-wider text-slate-500 hover:text-blue-700 bg-slate-50 hover:bg-blue-50 rounded-2xl transition-colors cursor-pointer"
          >
            <span>{t('Mais ferramentas', 'More tools')}</span>
            <ChevronDown
              className={`w-4 h-4 transition-transform duration-150 ${moreSectionExpanded ? 'rotate-180' : ''}`}
            />
          </button>

          {moreSectionExpanded && (
            <div className="mt-2 space-y-1">
              {MORE_NAV.map((item) => {
                const Icon = item.icon;
                const active = activeTab === item.id;
                const label = locale === 'en' ? item.labelEn : item.labelPt;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => navigateTo(item.id)}
                    className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-2xl text-sm font-bold transition-all duration-150 text-left cursor-pointer whitespace-nowrap border-2 ${
                      active
                        ? 'bg-blue-50 border-blue-300 text-blue-900'
                        : 'border-transparent text-slate-600 hover:bg-slate-50 hover:text-slate-900'
                    }`}
                  >
                    <span className={`w-7 h-7 rounded-lg flex items-center justify-center shrink-0 ${active ? item.tileActive : item.tileBg}`}>
                      <Icon className="w-4 h-4" />
                    </span>
                    <span className="truncate">{label}</span>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* Account footer */}
      <div className="p-4 border-t-2 border-slate-100 space-y-2">
        <button
          type="button"
          onClick={() => navigateTo('profile')}
          className="w-full flex items-center gap-3 px-3 py-2.5 rounded-2xl bg-slate-50 hover:bg-blue-50 border-2 border-slate-100 text-left transition-colors cursor-pointer"
        >
          <div className="w-10 h-10 rounded-2xl bg-gradient-to-br from-blue-500 to-indigo-600 text-white font-display font-bold text-sm flex items-center justify-center shrink-0 shadow-sm">
            {userInitials}
          </div>
          <div className="min-w-0 flex-1">
            <div className="text-sm font-bold text-slate-900 truncate">{user.fullName}</div>
            <div className="text-xs font-semibold text-blue-600 truncate capitalize">{user.planId}</div>
          </div>
        </button>
        <button
          type="button"
          onClick={onLogout}
          className="w-full px-3.5 py-2.5 text-left text-sm font-bold text-slate-600 hover:text-rose-700 hover:bg-rose-50 rounded-2xl flex items-center gap-2 transition-colors cursor-pointer"
        >
          <LogOut className="w-4 h-4" />
          <span>{t('Sair da conta', 'Sign Out')}</span>
        </button>
      </div>
    </div>
  );

  const CurrentIcon = currentNavItem.icon;

  return (
    <div className="min-h-screen flex">
      {/* Desktop Bright Sidebar */}
      <aside className="hidden lg:block w-[268px] shrink-0 sticky top-0 h-screen border-r-2 border-blue-100 bg-white shadow-[4px_0_24px_rgba(30,64,175,0.04)]">
        {sidebarContent}
      </aside>

      {/* Mobile Sidebar Overlay */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div className="w-[280px] h-full shadow-2xl bg-white border-r-2 border-blue-100">
            {sidebarContent}
          </div>
          <div
            className="flex-1 bg-slate-900/40 backdrop-blur-[1px]"
            onClick={() => setMobileMenuOpen(false)}
            aria-hidden="true"
          />
        </div>
      )}

      {/* Main Viewport */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Clean Playful Header */}
        <header className="h-[72px] bg-white/90 backdrop-blur-md border-b-2 border-blue-100 px-4 sm:px-6 lg:px-8 flex items-center justify-between gap-4 sticky top-0 z-20">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              aria-label={t('Abrir menu', 'Open menu')}
              className="lg:hidden p-2.5 text-slate-700 hover:text-slate-900 rounded-2xl bg-blue-50 border-2 border-blue-100 cursor-pointer"
            >
              <Menu className="w-5 h-5" />
            </button>
            <span className={`hidden sm:flex w-10 h-10 rounded-2xl items-center justify-center shrink-0 ${currentNavItem.tileBg}`}>
              <CurrentIcon className="w-5 h-5" />
            </span>
            <h1 className="font-display text-xl sm:text-2xl font-bold text-slate-900 truncate whitespace-nowrap">
              {currentNavLabel}
            </h1>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={() => void handleSilentRefresh().catch(() => undefined)}
              disabled={refreshing}
              title={
                lastRefreshedAt
                  ? `${t('Actualizado', 'Updated')}: ${lastRefreshedAt.toLocaleTimeString()}`
                  : t('Actualizar dados', 'Refresh data')
              }
              aria-label={t('Actualizar dados', 'Refresh data')}
              className="p-2.5 rounded-2xl border-2 border-slate-200 border-b-[4px] bg-white text-slate-600 hover:text-blue-700 hover:bg-blue-50 disabled:opacity-50 transition-all cursor-pointer"
            >
              <RefreshCw className={`w-4 h-4 ${refreshing ? 'animate-spin' : ''}`} />
            </button>
            {(activeTab === 'logs' || activeTab === 'webhooks' || activeTab === 'events') && (
              <button
                type="button"
                onClick={() => setLiveMode((v) => !v)}
                className={`hidden sm:inline-flex items-center gap-1.5 px-3.5 py-2 rounded-2xl border-2 border-b-[4px] text-xs font-bold transition-all cursor-pointer whitespace-nowrap ${
                  liveMode
                    ? 'bg-emerald-50 border-emerald-300 text-emerald-800'
                    : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
                }`}
              >
                {liveMode ? <Radio className="w-3.5 h-3.5" /> : <Pause className="w-3.5 h-3.5" />}
                <span>{liveMode ? t('Ao vivo', 'Live') : t('Auto', 'Auto')}</span>
              </button>
            )}
            <LanguageSwitcher compact />
            <button
              type="button"
              onClick={() => navigateTo('integrations-hub')}
              className="kid-btn-blue text-sm py-2 px-4 whitespace-nowrap shrink-0"
            >
              <Plus className="w-4 h-4 stroke-[2.5]" />
              <span className="hidden sm:inline">{t('Nova App', 'New App')}</span>
              <span className="sm:hidden">{t('Nova', 'New')}</span>
            </button>
          </div>
        </header>

        <main className="flex-1 p-4 sm:p-6 lg:p-8 max-w-[1280px] w-full mx-auto">
          {refreshError && (
            <div className="mb-6 p-4 bg-red-50 border border-red-200 rounded-2xl flex flex-wrap items-center justify-between gap-3 text-sm text-red-900">
              <span>{refreshError}</span>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => void handleSilentRefresh().catch(() => undefined)}
                  className="px-3.5 py-1.5 bg-red-600 hover:bg-red-700 text-white text-xs font-semibold rounded-xl cursor-pointer whitespace-nowrap"
                >
                  {t('Tentar de novo', 'Retry')}
                </button>
                <button
                  type="button"
                  onClick={() => setRefreshError(null)}
                  aria-label={t('Fechar aviso', 'Dismiss error')}
                  className="p-1 text-red-700 hover:text-red-900 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>
          )}

          {unreadAlertCount > 0 && activeTab !== 'logs' && (
            <div className="mb-6 p-4 bg-amber-50 border border-amber-200 rounded-2xl flex flex-wrap items-center justify-between gap-3 text-sm text-amber-950">
              <div className="flex items-center gap-2.5 min-w-0">
                <AlertTriangle className="w-5 h-5 text-amber-600 shrink-0" />
                <span className="font-medium">
                  {t(
                    `Há ${unreadAlertCount} aviso(s) para ver nas suas ligações.`,
                    `${unreadAlertCount} alert(s) need your attention.`
                  )}
                </span>
              </div>
              <button
                type="button"
                onClick={() => {
                  setLogsInitialSubTab('alerts');
                  navigateTo('logs');
                }}
                className="px-4 py-2 bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold rounded-xl whitespace-nowrap cursor-pointer"
              >
                {t('Ver agora', 'View now')}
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
              onNavigate={(tab) => navigateTo(tab as NavTab)}
            />
          )}

          {activeTab === 'stats' && <AnalyticsView />}

          {activeTab === 'integrations-hub' && (
            <IntegrationsModule onOpenConnections={() => navigateTo('connections')} />
          )}

          {activeTab === 'connections' && (
            <ConnectionsView onRefresh={() => void handleSilentRefresh().catch(() => undefined)} />
          )}

          {(activeTab === 'primary-apis' || activeTab === 'integrations') && (
            <PrimaryApisView
              primaryApis={primaryApis}
              baseUrls={baseUrls}
              events={eventNames}
              onRefresh={handleSilentRefresh}
              onOpenGenerator={handleOpenGenerator}
              onNavigate={(tab) => navigateTo(tab as NavTab)}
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
