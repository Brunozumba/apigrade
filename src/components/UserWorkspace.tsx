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
  Link2,
  LogOut,
  Menu,
  Pause,
  Radio,
  Server,
  Shield,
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
import { apiRequest } from '../lib/apiClient';
import { DashboardOverview } from './OverviewAndAnalytics';
import { PrimaryApisView } from './PrimaryApisView';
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

const NAV_ITEMS: Array<{
  id: NavTab;
  labelPt: string;
  labelEn: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  { id: 'dashboard', labelPt: 'Dashboard', labelEn: 'Dashboard', icon: LayoutDashboard },
  { id: 'primary-apis', labelPt: 'Minhas APIs', labelEn: 'Primary APIs', icon: Server },
  { id: 'secondary-apis', labelPt: 'APIs Secundárias', labelEn: 'Secondary APIs', icon: Layers },
  { id: 'webhooks', labelPt: 'Webhooks', labelEn: 'Webhooks', icon: Webhook },
  { id: 'events', labelPt: 'Eventos', labelEn: 'Events', icon: Zap },
  { id: 'logs', labelPt: 'Logs & DLQ', labelEn: 'Logs & DLQ', icon: FileText },
  { id: 'stats', labelPt: 'Estatísticas', labelEn: 'Analytics', icon: BarChart3 },
  { id: 'api-keys', labelPt: 'Chaves de API', labelEn: 'API Keys', icon: KeyRound },
  { id: 'integrations', labelPt: 'Integrações', labelEn: 'Integrations', icon: Link2 },
  { id: 'docs', labelPt: 'Documentação', labelEn: 'Documentation', icon: BookOpen },
  { id: 'billing', labelPt: 'Planos & Limites', labelEn: 'Plans & Limits', icon: CreditCard },
  { id: 'profile', labelPt: 'Perfil e Segurança', labelEn: 'Profile & Security', icon: Shield },
  { id: 'support', labelPt: 'Suporte', labelEn: 'Support', icon: HelpCircle },
];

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

  const [preselectedPrimary, setPreselectedPrimary] = useState<PrimaryApiPublic | null>(null);
  const [docsSecondaryId, setDocsSecondaryId] = useState<string | null>(null);

  const refreshData = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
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
    } finally {
      if (!silent) setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refreshData(false);
  }, [refreshData]);

  useEffect(() => {
    if (!liveMode) return;
    const timer = window.setInterval(() => {
      if (!document.hidden) {
        void refreshData(true);
      }
    }, 5000);
    return () => window.clearInterval(timer);
  }, [liveMode, refreshData]);

  const currentNavItem = NAV_ITEMS.find((n) => n.id === activeTab);
  const currentNavLabel = currentNavItem
    ? locale === 'en'
      ? currentNavItem.labelEn
      : currentNavItem.labelPt
    : 'Dashboard';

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
        <div className="flex items-center justify-between px-2">
          <span className="font-display text-lg font-bold tracking-tight text-white">ApiGrade</span>
          <button
            type="button"
            onClick={() => setMobileMenuOpen(false)}
            aria-label={t('Fechar menu', 'Close menu')}
            className="lg:hidden text-slate-400 hover:text-white"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <nav aria-label={t('Navegação principal', 'Primary navigation')} className="space-y-0.5">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            const label = locale === 'en' ? item.labelEn : item.labelPt;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  setActiveTab(item.id);
                  setMobileMenuOpen(false);
                }}
                className={`w-full flex items-center gap-2.5 px-3 py-2 text-xs font-medium rounded-lg transition-colors text-left whitespace-nowrap ${
                  active
                    ? 'bg-[#1D4ED8] text-white'
                    : 'text-slate-300 hover:bg-slate-800 hover:text-white'
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" />
                <span className="flex-1 truncate">{label}</span>
                {item.id === 'logs' && unreadAlertCount > 0 && (
                  <span className="px-1.5 py-0.5 text-[10px] font-semibold bg-amber-500 text-slate-950 rounded-full tabular-nums">
                    {unreadAlertCount > 9 ? '9+' : unreadAlertCount}
                  </span>
                )}
              </button>
            );
          })}
        </nav>
      </div>

      <div className="p-4 border-t border-slate-800 space-y-2 text-xs">
        <div className="px-2">
          <div className="font-medium text-white truncate">{user.fullName}</div>
          <div className="text-slate-400 truncate">{user.email}</div>
        </div>
        <button
          type="button"
          onClick={onLogout}
          className="w-full px-3 py-1.5 text-left text-red-300 hover:text-red-200 hover:bg-slate-800 rounded-lg flex items-center gap-2"
        >
          <LogOut className="w-3.5 h-3.5" />
          <span>{t('Terminar Sessão', 'Sign Out')}</span>
        </button>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen bg-[#F8FAFC] flex">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:block w-[248px] bg-[#0F172A] text-slate-200 shrink-0 sticky top-0 h-screen border-r border-slate-800">
        {sidebarContent}
      </aside>

      {/* Mobile Sidebar Overlay */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div className="w-64 bg-[#0F172A] text-slate-200 h-full shadow-xl">{sidebarContent}</div>
          <div
            className="flex-1 bg-slate-900/50"
            onClick={() => setMobileMenuOpen(false)}
            aria-hidden="true"
          />
        </div>
      )}

      {/* Main Viewport */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Contextual Breadcrumb Header */}
        <header className="h-14 bg-white border-b border-slate-200 px-4 lg:px-8 flex items-center justify-between gap-4 sticky top-0 z-20">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              aria-label={t('Abrir menu de navegação', 'Open navigation menu')}
              className="lg:hidden p-1.5 text-slate-600 hover:text-slate-900"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="flex items-center gap-2 text-xs text-slate-500 truncate">
              <span className="font-medium text-slate-800">ApiGrade</span>
              <span aria-hidden="true">/</span>
              <span className="text-slate-900 font-medium truncate">{currentNavLabel}</span>
            </div>
          </div>

          <div className="flex items-center gap-3 text-xs text-slate-600 shrink-0">
            <button
              type="button"
              onClick={() => setLiveMode((v) => !v)}
              title={
                lastRefreshedAt
                  ? `${t('Última actualização', 'Last update')}: ${lastRefreshedAt.toLocaleTimeString()}`
                  : t('Actualização automática a cada 5s', 'Auto-refresh every 5s')
              }
              className={`hidden sm:inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border font-medium transition-colors cursor-pointer whitespace-nowrap ${
                liveMode
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                  : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
              }`}
            >
              {liveMode ? <Radio className="w-3.5 h-3.5" /> : <Pause className="w-3.5 h-3.5" />}
              <span>{liveMode ? t('Ao vivo (5s)', 'Live (5s)') : t('Tempo real', 'Live off')}</span>
            </button>
            <LanguageSwitcher compact />
            <span className="hidden md:inline font-mono text-slate-500">
              {t('Plano', 'Plan')}: {user.planId}
            </span>
            <span className="hidden md:inline text-slate-300" aria-hidden="true">·</span>
            <button
              type="button"
              onClick={() => setActiveTab('profile')}
              className="hidden sm:inline font-medium text-slate-800 hover:text-[#1D4ED8] whitespace-nowrap"
            >
              {user.fullName}
            </button>
          </div>
        </header>

        <main className="flex-1 p-4 sm:p-6 lg:p-8 max-w-[1280px] w-full mx-auto">
          {unreadAlertCount > 0 && activeTab !== 'logs' && (
            <div className="mb-5 p-3.5 bg-amber-50 border border-amber-200 rounded-xl flex flex-wrap items-center justify-between gap-3 text-xs text-amber-950">
              <div className="flex items-center gap-2.5 min-w-0">
                <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
                <span className="font-medium">
                  {t(
                    `${unreadAlertCount} alerta(s) automático(s) de webhook/API aguardam verificação.`,
                    `${unreadAlertCount} automatic webhook/API alert(s) need attention.`
                  )}
                </span>
              </div>
              <button
                type="button"
                onClick={() => {
                  setLogsInitialSubTab('alerts');
                  setActiveTab('logs');
                }}
                className="px-3 py-1.5 bg-amber-600 hover:bg-amber-700 text-white font-medium rounded-lg whitespace-nowrap cursor-pointer"
              >
                {t('Ver Alertas e Inspetor', 'Open Alerts & Inspector')}
              </button>
            </div>
          )}

          {(activeTab === 'dashboard' || activeTab === 'stats') && (
            <DashboardOverview
              metrics={metrics}
              primaryApis={primaryApis}
              secondaryApis={secondaryApis}
              webhooks={webhooks}
              baseUrls={baseUrls}
              onboardingBundle={onboardingBundle}
              onDismissOnboarding={onDismissOnboarding}
              loading={loading}
              onRefresh={refreshData}
              onNavigate={(t) => setActiveTab(t as NavTab)}
            />
          )}

          {(activeTab === 'primary-apis' || activeTab === 'integrations') && (
            <PrimaryApisView
              primaryApis={primaryApis}
              baseUrls={baseUrls}
              events={eventNames}
              onRefresh={refreshData}
              onOpenGenerator={handleOpenGenerator}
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
              onRefresh={refreshData}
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
              onRefresh={refreshData}
            />
          )}

          {activeTab === 'events' && <EventsView events={events} onRefresh={refreshData} />}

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
              onRefresh={() => refreshData(false)}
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
