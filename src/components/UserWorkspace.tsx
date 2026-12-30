import React, { useCallback, useEffect, useState } from 'react';
import {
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
  Server,
  Shield,
  Webhook,
  X,
  Zap,
} from 'lucide-react';
import type {
  AuditLogPublic,
  DashboardMetrics,
  DeliveryLogPublic,
  EventDefinitionPublic,
  OnboardingProvisionBundle,
  PrimaryApiPublic,
  RequestLogPublic,
  SecondaryApiPublic,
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

const NAV_ITEMS: Array<{ id: NavTab; label: string; icon: React.ComponentType<{ className?: string }> }> = [
  { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { id: 'primary-apis', label: 'Minhas APIs', icon: Server },
  { id: 'secondary-apis', label: 'APIs Secundárias', icon: Layers },
  { id: 'webhooks', label: 'Webhooks', icon: Webhook },
  { id: 'events', label: 'Eventos', icon: Zap },
  { id: 'logs', label: 'Logs & DLQ', icon: FileText },
  { id: 'stats', label: 'Estatísticas', icon: BarChart3 },
  { id: 'api-keys', label: 'Chaves de API', icon: KeyRound },
  { id: 'integrations', label: 'Integrações', icon: Link2 },
  { id: 'docs', label: 'Documentação', icon: BookOpen },
  { id: 'billing', label: 'Plano e Facturação', icon: CreditCard },
  { id: 'profile', label: 'Perfil e Segurança', icon: Shield },
  { id: 'support', label: 'Suporte', icon: HelpCircle },
];

export const UserWorkspace: React.FC<UserWorkspaceProps> = ({
  user,
  onboardingBundle = null,
  onDismissOnboarding,
  onUserUpdated,
  onLogout,
}) => {
  const [activeTab, setActiveTab] = useState<NavTab>('dashboard');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const [metrics, setMetrics] = useState<DashboardMetrics | null>(null);
  const [primaryApis, setPrimaryApis] = useState<PrimaryApiPublic[]>([]);
  const [secondaryApis, setSecondaryApis] = useState<SecondaryApiPublic[]>([]);
  const [webhooks, setWebhooks] = useState<WebhookPublic[]>([]);
  const [events, setEvents] = useState<EventDefinitionPublic[]>([]);
  const [deliveries, setDeliveries] = useState<DeliveryLogPublic[]>([]);
  const [requestLogs, setRequestLogs] = useState<RequestLogPublic[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLogPublic[]>([]);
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

  const refreshData = useCallback(async () => {
    setLoading(true);
    try {
      const [dash, pri, sec, wh, ev, dlv, reqs, aud, urls] = await Promise.all([
        apiRequest<{ metrics: DashboardMetrics }>('/api/dashboard'),
        apiRequest<{ primaryApis: PrimaryApiPublic[] }>('/api/primary-apis'),
        apiRequest<{ secondaryApis: SecondaryApiPublic[] }>('/api/secondary-apis'),
        apiRequest<{ webhooks: WebhookPublic[] }>('/api/webhooks'),
        apiRequest<{ events: EventDefinitionPublic[] }>('/api/events'),
        apiRequest<{ deliveries: DeliveryLogPublic[] }>('/api/deliveries'),
        apiRequest<{ requestLogs: RequestLogPublic[] }>('/api/request-logs'),
        apiRequest<{ auditLogs: AuditLogPublic[] }>('/api/audit-logs'),
        apiRequest<WorkspaceBaseUrls>('/api/workspace/base-urls'),
      ]);
      setMetrics(dash.metrics);
      setPrimaryApis(pri.primaryApis);
      setSecondaryApis(sec.secondaryApis);
      setWebhooks(wh.webhooks);
      setEvents(ev.events);
      setDeliveries(dlv.deliveries);
      setRequestLogs(reqs.requestLogs);
      setAuditLogs(aud.auditLogs);
      if (urls?.apiBaseUrl && urls?.webhookReceiveBaseUrl) {
        setBaseUrls(urls);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refreshData();
  }, [refreshData]);

  const currentNavLabel = NAV_ITEMS.find((n) => n.id === activeTab)?.label ?? 'Dashboard';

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
            aria-label="Fechar menu"
            className="lg:hidden text-slate-400 hover:text-white"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <nav aria-label="Navegação principal" className="space-y-0.5">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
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
                <span>{item.label}</span>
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
          <span>Terminar Sessão</span>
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
              aria-label="Abrir menu de navegação"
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

          <div className="flex items-center gap-4 text-xs text-slate-600 shrink-0">
            <span className="hidden sm:inline font-mono">Plano: {user.planId}</span>
            <span className="hidden sm:inline text-slate-300" aria-hidden="true">·</span>
            <button
              type="button"
              onClick={() => setActiveTab('profile')}
              className="font-medium text-slate-800 hover:text-[#1D4ED8] whitespace-nowrap"
            >
              {user.fullName}
            </button>
          </div>
        </header>

        <main className="flex-1 p-4 sm:p-6 lg:p-8 max-w-[1280px] w-full mx-auto">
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
              onRefresh={refreshData}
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
