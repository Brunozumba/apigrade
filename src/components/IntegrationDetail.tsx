import React, { useCallback, useEffect, useState } from 'react';
import {
  ArrowLeft,
  Check,
  Copy,
  KeyRound,
  Pause,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  Send,
  Shield,
  Trash2,
  Webhook,
  Server,
  Zap,
  GitBranch,
  FileText,
  FlaskConical,
  Settings,
  Link2,
  LayoutDashboard,
} from 'lucide-react';
import {
  INTEGRATION_COLOR_PRESETS,
  type IntegrationApiPublic,
  type IntegrationAuditLogPublic,
  type IntegrationConnectionPublic,
  type IntegrationCredentialPublic,
  type IntegrationCredentialType,
  type IntegrationDeliveryPublic,
  type IntegrationEndpointPublic,
  type IntegrationEventPublic,
  type IntegrationHttpMethod,
  type IntegrationLogPublic,
  type IntegrationPublic,
  type IntegrationTestResult,
  type IntegrationWebhookPublic,
} from '../shared/integrations';
import { apiRequest } from '../lib/apiClient';
import { useI18n } from '../lib/i18n';

interface IntegrationDetailProps {
  integrationId: string;
  onBack: () => void;
  onOpenConnections: () => void;
}

type DetailTab =
  | 'overview'
  | 'apis'
  | 'webhooks'
  | 'credentials'
  | 'endpoints'
  | 'events'
  | 'connections'
  | 'logs'
  | 'tests'
  | 'settings';

export function IntegrationDetail({ integrationId, onBack, onOpenConnections }: IntegrationDetailProps) {
  const { t } = useI18n();
  const detailTabs: Array<{ id: DetailTab; label: string; icon: React.ComponentType<{ className?: string }> }> = [
    { id: 'overview', label: t('Resumo', 'Overview'), icon: LayoutDashboard },
    { id: 'apis', label: 'APIs', icon: Server },
    { id: 'webhooks', label: t('Avisos', 'Alerts'), icon: Webhook },
    { id: 'credentials', label: t('Chaves', 'Keys'), icon: KeyRound },
    { id: 'endpoints', label: t('Links e Código', 'Links & Code'), icon: Link2 },
    { id: 'events', label: t('Eventos', 'Events'), icon: Zap },
    { id: 'connections', label: t('Regras', 'Rules'), icon: GitBranch },
    { id: 'logs', label: t('Histórico', 'History'), icon: FileText },
    { id: 'tests', label: t('Testes', 'Tests'), icon: FlaskConical },
    { id: 'settings', label: t('Definições', 'Settings'), icon: Settings },
  ];

  const [tab, setTab] = useState<DetailTab>('overview');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [revealedSecret, setRevealedSecret] = useState<{ label: string; value: string } | null>(null);
  const [snippetLang, setSnippetLang] = useState<'curl' | 'js' | 'python' | 'php'>('curl');

  const [integration, setIntegration] = useState<IntegrationPublic | null>(null);
  const [credentials, setCredentials] = useState<IntegrationCredentialPublic[]>([]);
  const [apis, setApis] = useState<IntegrationApiPublic[]>([]);
  const [endpoints, setEndpoints] = useState<IntegrationEndpointPublic[]>([]);
  const [webhooks, setWebhooks] = useState<IntegrationWebhookPublic[]>([]);
  const [events, setEvents] = useState<IntegrationEventPublic[]>([]);
  const [suggestedEvents, setSuggestedEvents] = useState<Array<{ eventName: string; category: string; description: string; samplePayload: Record<string, unknown> }>>([]);
  const [connections, setConnections] = useState<IntegrationConnectionPublic[]>([]);
  const [deliveries, setDeliveries] = useState<IntegrationDeliveryPublic[]>([]);
  const [logs, setLogs] = useState<IntegrationLogPublic[]>([]);
  const [auditLogs, setAuditLogs] = useState<IntegrationAuditLogPublic[]>([]);
  const [testResult, setTestResult] = useState<IntegrationTestResult | null>(null);
  const [testing, setTesting] = useState(false);

  // Forms
  const [credForm, setCredForm] = useState({ name: '', type: 'api_key' as IntegrationCredentialType, origin: 'apigrade' as 'apigrade' | 'external', direction: 'both' as 'inbound' | 'outbound' | 'both', value: '', headerName: '' });
  const [apiForm, setApiForm] = useState({ name: '', kind: 'external' as 'managed' | 'external', baseUrl: '', version: 'v1', defaultMethod: 'GET' as IntegrationHttpMethod, authCredentialId: '' });
  const [whForm, setWhForm] = useState({ name: '', direction: 'outbound' as 'inbound' | 'outbound', url: '', events: '*', authCredentialId: '', signingCredentialId: '', requireHmac: true });
  const [emitForm, setEmitForm] = useState({ eventName: 'payment.completed', payload: '{\n  "amount": 15000,\n  "currency": "AOA",\n  "status": "paid"\n}' });
  const [customEventName, setCustomEventName] = useState('');
  const [editForm, setEditForm] = useState({ name: '', description: '', color: '#1D4ED8', mainUrl: '', domain: '', tags: '' });

  const loadDetail = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await apiRequest<{
        integration: IntegrationPublic;
        credentials: IntegrationCredentialPublic[];
        apis: IntegrationApiPublic[];
        endpoints: IntegrationEndpointPublic[];
        webhooks: IntegrationWebhookPublic[];
        events: IntegrationEventPublic[];
        suggestedEvents: typeof suggestedEvents;
        connections: IntegrationConnectionPublic[];
        deliveries: IntegrationDeliveryPublic[];
        logs: IntegrationLogPublic[];
        auditLogs: IntegrationAuditLogPublic[];
      }>(`/api/integrations/${integrationId}`);
      setIntegration(res.integration);
      setCredentials(res.credentials);
      setApis(res.apis);
      setEndpoints(res.endpoints);
      setWebhooks(res.webhooks);
      setEvents(res.events);
      setSuggestedEvents(res.suggestedEvents ?? []);
      setConnections(res.connections);
      setDeliveries(res.deliveries);
      setLogs(res.logs);
      setAuditLogs(res.auditLogs);
      setEditForm({
        name: res.integration.name,
        description: res.integration.description,
        color: res.integration.color,
        mainUrl: res.integration.mainUrl,
        domain: res.integration.domain,
        tags: res.integration.tags.join(', '),
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : t('Erro ao carregar dados da app.', 'Could not load app details.'));
    } finally {
      setLoading(false);
    }
  }, [integrationId, t]);

  useEffect(() => {
    void loadDetail();
  }, [loadDetail]);

  const copyText = (key: string, text: string) => {
    void navigator.clipboard.writeText(text);
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(null), 1800);
  };

  const handleToggleStatus = async () => {
    if (!integration) return;
    await apiRequest(`/api/integrations/${integration.id}/status`, {
      method: 'POST',
      body: { status: integration.status === 'active' ? 'suspended' : 'active' },
    });
    await loadDetail();
  };

  const handleDeleteIntegration = async () => {
    if (!integration) return;
    await apiRequest(`/api/integrations/${integration.id}`, { method: 'DELETE' });
    onBack();
  };

  const handleAddCredential = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      const res = await apiRequest<{ credential: IntegrationCredentialPublic; revealedSecret: string | null }>(
        `/api/integrations/${integrationId}/credentials`,
        { method: 'POST', body: credForm }
      );
      if (res.revealedSecret) {
        setRevealedSecret({ label: res.credential.name, value: res.revealedSecret });
      }
      setCredForm({ name: '', type: 'api_key', origin: 'apigrade', direction: 'both', value: '', headerName: '' });
      await loadDetail();
    } catch (err) {
      setError(err instanceof Error ? err.message : t('Erro ao adicionar chave.', 'Could not add key.'));
    }
  };

  const handleRotateCred = async (cred: IntegrationCredentialPublic) => {
    const res = await apiRequest<{ revealedSecret: string }>(
      `/api/integrations/${integrationId}/credentials/${cred.id}/rotate`,
      { method: 'POST', body: { graceMinutes: 60 } }
    );
    setRevealedSecret({ label: t(`${cred.name} (novo valor — antigo funciona 60 min)`, `${cred.name} (new value — old works 60 min)`), value: res.revealedSecret });
    await loadDetail();
  };

  const handleCredStatus = async (cred: IntegrationCredentialPublic, status: 'active' | 'suspended' | 'revoked') => {
    await apiRequest(`/api/integrations/${integrationId}/credentials/${cred.id}`, {
      method: 'PATCH',
      body: { status },
    });
    await loadDetail();
  };

  const handleDeleteCred = async (credId: string) => {
    await apiRequest(`/api/integrations/${integrationId}/credentials/${credId}`, { method: 'DELETE' });
    await loadDetail();
  };

  const handleAddApi = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      await apiRequest(`/api/integrations/${integrationId}/apis`, {
        method: 'POST',
        body: { ...apiForm, authCredentialId: apiForm.authCredentialId || null },
      });
      setApiForm({ name: '', kind: 'external', baseUrl: '', version: 'v1', defaultMethod: 'GET', authCredentialId: '' });
      await loadDetail();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao criar API.');
    }
  };

  const handleTestApi = async (apiId: string) => {
    setTesting(true);
    setTestResult(null);
    try {
      const res = await apiRequest<{ result: IntegrationTestResult }>(
        `/api/integrations/${integrationId}/apis/${apiId}/test`,
        { method: 'POST', body: {} }
      );
      setTestResult(res.result);
      setTab('tests');
      await loadDetail();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao testar API.');
    } finally {
      setTesting(false);
    }
  };

  const handleAddWebhook = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      await apiRequest(`/api/integrations/${integrationId}/webhooks`, {
        method: 'POST',
        body: {
          ...whForm,
          events: whForm.events.split(',').map((s) => s.trim()).filter(Boolean),
          authCredentialId: whForm.authCredentialId || null,
          signingCredentialId: whForm.signingCredentialId || null,
        },
      });
      setWhForm({ name: '', direction: 'outbound', url: '', events: '*', authCredentialId: '', signingCredentialId: '', requireHmac: true });
      await loadDetail();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao criar webhook.');
    }
  };

  const handleTestWebhook = async (whId: string) => {
    setTesting(true);
    setTestResult(null);
    try {
      const res = await apiRequest<{ result: IntegrationTestResult }>(
        `/api/integrations/${integrationId}/webhooks/${whId}/test`,
        { method: 'POST', body: {} }
      );
      setTestResult(res.result);
      setTab('tests');
      await loadDetail();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao testar webhook.');
    } finally {
      setTesting(false);
    }
  };

  const handleAddCustomEvent = async () => {
    if (!customEventName.trim()) return;
    await apiRequest(`/api/integrations/${integrationId}/events`, {
      method: 'POST',
      body: { eventName: customEventName.trim() },
    });
    setCustomEventName('');
    await loadDetail();
  };

  const handleEmitEvent = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      const payload = JSON.parse(emitForm.payload) as Record<string, unknown>;
      await apiRequest(`/api/integrations/${integrationId}/events/emit`, {
        method: 'POST',
        body: { eventName: emitForm.eventName, payload },
      });
      await loadDetail();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao emitir evento.');
    }
  };

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    await apiRequest(`/api/integrations/${integrationId}`, {
      method: 'PATCH',
      body: {
        ...editForm,
        tags: editForm.tags.split(',').map((t) => t.trim()).filter(Boolean),
      },
    });
    await loadDetail();
  };

  if (loading && !integration) {
    return <div className="p-10 bg-white border border-slate-200 rounded-2xl text-center text-sm text-slate-500">{t('A carregar app...', 'Loading app...')}</div>;
  }
  if (!integration) {
    return (
      <div className="p-10 bg-white border border-slate-200 rounded-2xl text-center space-y-3">
        <p className="text-sm text-rose-600">{error ?? t('App não encontrada.', 'App not found.')}</p>
        <button type="button" onClick={onBack} className="px-4 py-2 text-xs font-medium bg-slate-900 text-white rounded-lg cursor-pointer">
          {t('Voltar', 'Back')}
        </button>
      </div>
    );
  }

  const snippets: Record<typeof snippetLang, string> = {
    curl: `curl -X POST "${integration.apiEndpointUrl.replace(/\/api\/v1\/integrations\/.+$/, '/api/v1/integrations/events')}" \\
  -H "Content-Type: application/json" \\
  -H "X-ApiGrade-Key: <SUA_API_KEY>" \\
  -d '{"event":"payment.completed","payload":{"amount":15000,"currency":"AOA"}}'`,
    js: `await fetch("${integration.apiEndpointUrl.replace(/\/api\/v1\/integrations\/.+$/, '/api/v1/integrations/events')}", {
  method: "POST",
  headers: {
    "Content-Type": "application/json",
    "X-ApiGrade-Key": process.env.APIGRADE_KEY,
  },
  body: JSON.stringify({
    event: "payment.completed",
    payload: { amount: 15000, currency: "AOA" },
  }),
});`,
    python: `import os, requests

requests.post(
    "${integration.apiEndpointUrl.replace(/\/api\/v1\/integrations\/.+$/, '/api/v1/integrations/events')}",
    headers={"X-ApiGrade-Key": os.environ["APIGRADE_KEY"]},
    json={"event": "payment.completed", "payload": {"amount": 15000, "currency": "AOA"}},
    timeout=10,
)`,
    php: `<?php
$ch = curl_init("${integration.apiEndpointUrl.replace(/\/api\/v1\/integrations\/.+$/, '/api/v1/integrations/events')}");
curl_setopt_array($ch, [
  CURLOPT_POST => true,
  CURLOPT_HTTPHEADER => ["Content-Type: application/json", "X-ApiGrade-Key: " . getenv("APIGRADE_KEY")],
  CURLOPT_POSTFIELDS => json_encode(["event" => "payment.completed", "payload" => ["amount" => 15000]]),
  CURLOPT_RETURNTRANSFER => true,
]);
$res = curl_exec($ch);`,
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="bg-white border border-slate-200 rounded-2xl p-5 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-4 min-w-0">
          <button
            type="button"
            onClick={onBack}
            className="p-2 text-slate-600 hover:bg-slate-100 border border-slate-200 rounded-lg cursor-pointer"
          >
            <ArrowLeft className="w-4 h-4" />
          </button>
          <div
            className="w-11 h-11 rounded-xl flex items-center justify-center text-white font-bold text-base shrink-0"
            style={{ backgroundColor: integration.color }}
          >
            {integration.name.slice(0, 2).toUpperCase()}
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <h2 className="text-lg font-semibold text-slate-900 truncate">{integration.name}</h2>
              <span className={`text-xs font-semibold ${integration.status === 'active' ? 'text-emerald-700' : 'text-slate-500'}`}>
                {integration.status === 'active' ? t('Ligada', 'Active') : t('Pausada', 'Paused')}
              </span>
              <span className="text-slate-300" aria-hidden="true">·</span>
              <span className="text-xs text-slate-500">
                {integration.environment === 'production'
                  ? t('Produção', 'Production')
                  : integration.environment === 'development'
                    ? t('Desenvolvimento', 'Development')
                    : t('Testes', 'Testing')}
              </span>
            </div>
            <p className="text-xs text-slate-500 font-mono mt-0.5">{integration.id} · {integration.slug}</p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void loadDetail()}
            className="px-3 py-2 text-xs font-medium bg-white border border-slate-200 hover:bg-slate-50 rounded-lg flex items-center gap-1.5 cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            {t('Actualizar', 'Refresh')}
          </button>
          <button
            type="button"
            onClick={() => void handleToggleStatus()}
            className="px-3 py-2 text-xs font-medium bg-white border border-slate-200 hover:bg-slate-50 rounded-lg flex items-center gap-1.5 cursor-pointer"
          >
            {integration.status === 'active' ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
            {integration.status === 'active' ? t('Pausar', 'Pause') : t('Ligar', 'Enable')}
          </button>
        </div>
      </div>

      {/* Revealed secret banner (shown only on creation or rotation) */}
      {revealedSecret && (
        <div className="p-4 bg-slate-900 text-white rounded-2xl space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-amber-300 flex items-center gap-1.5">
              <Shield className="w-4 h-4" />
              {t(`Guarde agora — ${revealedSecret.label} (fica escondido depois)`, `Save now — ${revealedSecret.label} (hidden afterwards)`)}
            </span>
            <button type="button" onClick={() => setRevealedSecret(null)} className="text-xs text-slate-300 hover:text-white cursor-pointer">
              {t('Fechar', 'Close')}
            </button>
          </div>
          <div className="flex items-center gap-2 bg-slate-800 px-3 py-2 rounded-lg font-mono text-xs break-all">
            <span className="flex-1">{revealedSecret.value}</span>
            <button type="button" onClick={() => copyText('revealed', revealedSecret.value)} className="text-slate-200 hover:text-white cursor-pointer">
              {copiedKey === 'revealed' ? <Check className="w-4 h-4 text-emerald-400" /> : <Copy className="w-4 h-4" />}
            </button>
          </div>
        </div>
      )}

      {error && (
        <div className="p-3 bg-rose-50 border border-rose-200 rounded-xl text-xs text-rose-800">{error}</div>
      )}

      {/* 10 Tabs Navigation */}
      <div className="flex overflow-x-auto gap-1 pb-1 border-b border-slate-200">
        {detailTabs.map((item) => {
          const Icon = item.icon;
          const active = tab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id)}
              className={`px-3 py-2 text-xs font-medium rounded-t-lg whitespace-nowrap flex items-center gap-1.5 border-b-2 transition cursor-pointer ${
                active
                  ? 'border-[#1D4ED8] text-[#1D4ED8] bg-blue-50/50'
                  : 'border-transparent text-slate-600 hover:text-slate-900 hover:bg-slate-50'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              {item.label}
            </button>
          );
        })}
      </div>

      {/* Tab 1: Overview */}
      {tab === 'overview' && (
        <div className="space-y-4">
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            {[
              { label: t('Chaves', 'Keys'), val: integration.counts?.credentials ?? credentials.length },
              { label: 'APIs', val: integration.counts?.apis ?? apis.length },
              { label: t('Avisos', 'Alerts'), val: integration.counts?.webhooks ?? webhooks.length },
              { label: t('Eventos recebidos', 'Events received'), val: integration.counts?.events ?? 0 },
              { label: t('Regras de saída', 'Outgoing rules'), val: integration.counts?.connectionsOut ?? 0 },
              { label: t('Entregues OK', 'Delivered OK'), val: integration.counts?.deliveriesDelivered ?? 0 },
              { label: t('Com erro', 'With errors'), val: integration.counts?.deliveriesFailed ?? 0 },
              { label: t('A aguardar', 'Waiting'), val: integration.counts?.deliveriesPending ?? 0 },
            ].map((m) => (
              <div key={m.label} className="bg-white border border-slate-200 rounded-xl p-4">
                <div className="text-xs text-slate-500">{m.label}</div>
                <div className="text-2xl font-semibold text-slate-900 mt-1 tabular-nums">{m.val}</div>
              </div>
            ))}
          </div>
          <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-3 text-xs">
            <h3 className="text-sm font-semibold text-slate-900">{t('Links principais desta app', 'Main links for this app')}</h3>
            <p className="text-slate-600">{integration.description || t('Sem descrição.', 'No description yet.')}</p>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2">
              <div className="p-3 bg-slate-50 rounded-xl">
                <div className="text-slate-500 mb-1">{t('Link para receber avisos', 'Link to receive alerts')}</div>
                <div className="font-mono text-[11px] break-all flex items-center justify-between gap-2">
                  <span>{integration.inboundWebhookUrl}</span>
                  <button type="button" onClick={() => copyText('ov-in', integration.inboundWebhookUrl)} className="shrink-0 cursor-pointer">
                    {copiedKey === 'ov-in' ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5 text-slate-500" />}
                  </button>
                </div>
              </div>
              <div className="p-3 bg-slate-50 rounded-xl">
                <div className="text-slate-500 mb-1">{t('Link da sua API', 'Your API link')}</div>
                <div className="font-mono text-[11px] break-all flex items-center justify-between gap-2">
                  <span>{integration.apiEndpointUrl}</span>
                  <button type="button" onClick={() => copyText('ov-api', integration.apiEndpointUrl)} className="shrink-0 cursor-pointer">
                    {copiedKey === 'ov-api' ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5 text-slate-500" />}
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Tab 2: APIs */}
      {tab === 'apis' && (
        <div className="space-y-4">
          <form onSubmit={(e) => void handleAddApi(e)} className="bg-white border border-slate-200 rounded-2xl p-5 grid grid-cols-1 sm:grid-cols-6 gap-3 items-end">
            <div className="sm:col-span-2">
              <label className="block text-[11px] font-medium text-slate-600 mb-1">{t('Nome da API', 'API name')}</label>
              <input required value={apiForm.name} onChange={(e) => setApiForm({ ...apiForm, name: e.target.value })} placeholder={t('Ex.: API de Pagamentos', 'E.g. Payments API')} className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg" />
            </div>
            <div>
              <label className="block text-[11px] font-medium text-slate-600 mb-1">{t('Tipo', 'Type')}</label>
              <select value={apiForm.kind} onChange={(e) => setApiForm({ ...apiForm, kind: e.target.value as 'managed' | 'external' })} className="w-full px-2.5 py-2 text-xs border border-slate-200 rounded-lg bg-white">
                <option value="external">{t('De fora (Externa)', 'External')}</option>
                <option value="managed">{t('Cópia ApiGrade', 'ApiGrade Managed')}</option>
              </select>
            </div>
            <div className="sm:col-span-2">
              <label className="block text-[11px] font-medium text-slate-600 mb-1">{t('Link base', 'Base URL')}</label>
              <input value={apiForm.baseUrl} onChange={(e) => setApiForm({ ...apiForm, baseUrl: e.target.value })} placeholder="https://api.exemplo.com" className="w-full px-3 py-2 text-xs font-mono border border-slate-200 rounded-lg" />
            </div>
            <button type="submit" className="px-4 py-2 text-xs font-medium bg-[#1D4ED8] hover:bg-[#1E40AF] text-white rounded-lg flex items-center justify-center gap-1.5 cursor-pointer">
              <Plus className="w-3.5 h-3.5" /> {t('Adicionar', 'Add')}
            </button>
          </form>

          <div className="space-y-2">
            {apis.length === 0 ? (
              <div className="p-8 bg-white border border-slate-200 rounded-2xl text-center text-xs text-slate-400">{t('Ainda não adicionou nenhuma API aqui.', 'No APIs added here yet.')}</div>
            ) : (
              apis.map((a) => (
                <div key={a.id} className="bg-white border border-slate-200 rounded-xl p-4 flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="text-sm font-semibold text-slate-900">{a.name}</span>
                      <span className="text-[11px] text-slate-500">
                        {a.kind === 'managed' ? t('ApiGrade', 'Managed') : t('Externa', 'External')} · <span className="font-mono">{a.defaultMethod}</span>
                      </span>
                    </div>
                    <div className="text-xs font-mono text-slate-500 mt-1">{a.baseUrl || t('(sem link base)', '(no base URL)')}</div>
                    {a.lastTestedAt && (
                      <div className="text-[11px] text-slate-400 mt-1 tabular-nums">
                        {t('Último teste', 'Last test')}: HTTP {a.lastTestStatus ?? '—'} · {a.lastTestLatencyMs ?? 0} ms
                      </div>
                    )}
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={testing || !a.baseUrl}
                      onClick={() => void handleTestApi(a.id)}
                      className="px-3 py-1.5 text-xs font-medium bg-white border border-slate-200 hover:bg-slate-50 rounded-lg cursor-pointer disabled:opacity-50"
                    >
                      {t('Testar', 'Test')}
                    </button>
                    <button
                      type="button"
                      onClick={async () => {
                        await apiRequest(`/api/integrations/${integrationId}/apis/${a.id}`, { method: 'DELETE' });
                        await loadDetail();
                      }}
                      className="p-1.5 text-slate-400 hover:text-rose-600 border border-slate-200 rounded-lg cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {/* Tab 3: Webhooks */}
      {tab === 'webhooks' && (
        <div className="space-y-4">
          <form onSubmit={(e) => void handleAddWebhook(e)} className="bg-white border border-slate-200 rounded-2xl p-5 grid grid-cols-1 sm:grid-cols-6 gap-3 items-end">
            <div className="sm:col-span-2">
              <label className="block text-[11px] font-medium text-slate-600 mb-1">{t('Nome do aviso', 'Alert name')}</label>
              <input required value={whForm.name} onChange={(e) => setWhForm({ ...whForm, name: e.target.value })} placeholder={t('Ex.: Avisar ERP', 'E.g. Notify ERP')} className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg" />
            </div>
            <div>
              <label className="block text-[11px] font-medium text-slate-600 mb-1">{t('Direcção', 'Direction')}</label>
              <select value={whForm.direction} onChange={(e) => setWhForm({ ...whForm, direction: e.target.value as 'inbound' | 'outbound' })} className="w-full px-2.5 py-2 text-xs border border-slate-200 rounded-lg bg-white">
                <option value="outbound">{t('Enviar para fora', 'Send out')}</option>
                <option value="inbound">{t('Receber aqui', 'Receive here')}</option>
              </select>
            </div>
            <div className="sm:col-span-2">
              <label className="block text-[11px] font-medium text-slate-600 mb-1">{whForm.direction === 'outbound' ? t('Link de destino', 'Destination link') : t('Quais avisos aceitar', 'Accepted alerts')}</label>
              {whForm.direction === 'outbound' ? (
                <input required value={whForm.url} onChange={(e) => setWhForm({ ...whForm, url: e.target.value })} placeholder="https://erp.exemplo.com/webhook" className="w-full px-3 py-2 text-xs font-mono border border-slate-200 rounded-lg" />
              ) : (
                <input value={whForm.events} onChange={(e) => setWhForm({ ...whForm, events: e.target.value })} placeholder="*" className="w-full px-3 py-2 text-xs font-mono border border-slate-200 rounded-lg" />
              )}
            </div>
            <button type="submit" className="px-4 py-2 text-xs font-medium bg-[#1D4ED8] hover:bg-[#1E40AF] text-white rounded-lg flex items-center justify-center gap-1.5 cursor-pointer">
              <Plus className="w-3.5 h-3.5" /> {t('Criar', 'Create')}
            </button>
          </form>

          <div className="space-y-2">
            {webhooks.map((w) => (
              <div key={w.id} className="bg-white border border-slate-200 rounded-xl p-4 flex flex-wrap items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="text-sm font-semibold text-slate-900">{w.name}</span>
                    <span className="text-[11px] text-slate-500">
                      {w.direction === 'inbound' ? t('Receber', 'Inbound') : t('Enviar', 'Outbound')}
                      {w.requireHmac ? ` · ${t('Protegido', 'Signed')}` : ''}
                    </span>
                  </div>
                  <div className="text-xs font-mono text-slate-500 mt-1 break-all">
                    {w.direction === 'inbound' ? w.ingestUrl : w.url}
                  </div>
                  <div className="text-[11px] text-slate-400 mt-1 tabular-nums">
                    {t('Entregues', 'Delivered')}: {w.deliveredCount} · {t('Com erro', 'Errors')}: {w.failedCount}
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  {w.direction === 'inbound' ? (
                    <button type="button" onClick={() => copyText(w.id, w.ingestUrl)} className="px-3 py-1.5 text-xs bg-white border border-slate-200 rounded-lg flex items-center gap-1 cursor-pointer">
                      {copiedKey === w.id ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />} {t('Copiar link', 'Copy link')}
                    </button>
                  ) : (
                    <button type="button" disabled={testing} onClick={() => void handleTestWebhook(w.id)} className="px-3 py-1.5 text-xs bg-white border border-slate-200 rounded-lg cursor-pointer">
                      {t('Testar', 'Test')}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={async () => {
                      await apiRequest(`/api/integrations/${integrationId}/webhooks/${w.id}`, { method: 'DELETE' });
                      await loadDetail();
                    }}
                    className="p-1.5 text-slate-400 hover:text-rose-600 border border-slate-200 rounded-lg cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Tab 4: Credentials & Secrets */}
      {tab === 'credentials' && (
        <div className="space-y-4">
          <form onSubmit={(e) => void handleAddCredential(e)} className="bg-white border border-slate-200 rounded-2xl p-5 space-y-3">
            <h3 className="text-sm font-semibold text-slate-900">{t('Chaves e senhas (ApiGrade e externas)', 'Keys and secrets (ApiGrade & external)')}</h3>
            <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
              <input required value={credForm.name} onChange={(e) => setCredForm({ ...credForm, name: e.target.value })} placeholder={t('Nome da chave', 'Key name')} className="px-3 py-2 text-xs border border-slate-200 rounded-lg" />
              <select value={credForm.type} onChange={(e) => setCredForm({ ...credForm, type: e.target.value as IntegrationCredentialType })} className="px-2.5 py-2 text-xs border border-slate-200 rounded-lg bg-white">
                <option value="api_key">{t('Chave de acesso (API Key)', 'API Key')}</option>
                <option value="api_secret">{t('Senha secreta (API Secret)', 'API Secret')}</option>
                <option value="bearer_token">{t('Senha de acesso (Token)', 'Access Token')}</option>
                <option value="oauth2_client_id">{t('ID da App (OAuth)', 'App ID (OAuth)')}</option>
                <option value="oauth2_client_secret">{t('Senha da App (OAuth)', 'App Secret (OAuth)')}</option>
                <option value="webhook_secret">{t('Senha do aviso (Webhook)', 'Webhook Secret')}</option>
                <option value="hmac_secret">{t('Senha dos avisos', 'Alert Secret')}</option>
                <option value="basic_auth">{t('Nome e senha', 'Username & password')}</option>
                <option value="custom_header">{t('Cabeçalho próprio', 'Custom Header')}</option>
                <option value="custom_token">{t('Outro token', 'Custom Token')}</option>
              </select>
              <select value={credForm.origin} onChange={(e) => setCredForm({ ...credForm, origin: e.target.value as 'apigrade' | 'external' })} className="px-2.5 py-2 text-xs border border-slate-200 rounded-lg bg-white">
                <option value="apigrade">{t('Criar automaticamente', 'Generate for me')}</option>
                <option value="external">{t('Colar minha chave', 'Use my own key')}</option>
              </select>
              <select value={credForm.direction} onChange={(e) => setCredForm({ ...credForm, direction: e.target.value as 'inbound' | 'outbound' | 'both' })} className="px-2.5 py-2 text-xs border border-slate-200 rounded-lg bg-white">
                <option value="both">{t('Entrar e sair', 'Both ways')}</option>
                <option value="inbound">{t('Só entrar', 'Inbound only')}</option>
                <option value="outbound">{t('Só sair', 'Outbound only')}</option>
              </select>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              {credForm.origin === 'external' && (
                <input required type="password" value={credForm.value} onChange={(e) => setCredForm({ ...credForm, value: e.target.value })} placeholder={t('Senha secreta (fica escondida com segurança)', 'Secret value (stored safely)')} className="px-3 py-2 text-xs border border-slate-200 rounded-lg" />
              )}
              <input value={credForm.headerName} onChange={(e) => setCredForm({ ...credForm, headerName: e.target.value })} placeholder={t('Cabeçalho opcional (ex. X-API-Key)', 'Optional header (e.g. X-API-Key)')} className="px-3 py-2 text-xs font-mono border border-slate-200 rounded-lg" />
              <button type="submit" className="px-4 py-2 text-xs font-medium bg-[#1D4ED8] hover:bg-[#1E40AF] text-white rounded-lg flex items-center justify-center gap-1.5 cursor-pointer">
                <Plus className="w-3.5 h-3.5" /> {t('Adicionar chave', 'Add key')}
              </button>
            </div>
          </form>

          <div className="space-y-2">
            {credentials.map((c) => (
              <div key={c.id} className="bg-white border border-slate-200 rounded-xl p-4 flex flex-wrap items-center justify-between gap-3">
                <div>
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="text-sm font-semibold text-slate-900">{c.name}</span>
                    <span className={`text-xs font-semibold ${c.status === 'active' ? 'text-emerald-700' : 'text-rose-700'}`}>
                      {c.status === 'active' ? t('Ligada', 'Active') : c.status === 'suspended' ? t('Pausada', 'Paused') : t('Cancelada', 'Revoked')}
                    </span>
                    <span className="text-slate-300" aria-hidden="true">·</span>
                    <span className="text-xs text-slate-500">
                      {c.origin === 'apigrade' ? 'ApiGrade' : t('Externa', 'External')} · <span className="font-mono">{c.type}</span>
                    </span>
                    {c.hasPreviousSecret && (
                      <>
                        <span className="text-slate-300" aria-hidden="true">·</span>
                        <span className="text-xs font-medium text-amber-700">
                          {t('Troca em curso', 'Grace period')}
                        </span>
                      </>
                    )}
                  </div>
                  <div className="text-xs font-mono text-slate-500 mt-1">
                    {c.valueHint} · {c.direction === 'both' ? t('entrar e sair', 'both') : c.direction === 'inbound' ? t('só entrar', 'in') : t('só sair', 'out')} · {new Date(c.createdAt).toLocaleDateString()}
                  </div>
                </div>
                <div className="flex items-center gap-1.5 flex-wrap">
                  <button type="button" onClick={() => void handleRotateCred(c)} className="px-2.5 py-1.5 text-xs bg-white border border-slate-200 hover:bg-slate-50 rounded-lg flex items-center gap-1 cursor-pointer">
                    <RotateCcw className="w-3 h-3" /> {t('Trocar senha', 'Rotate')}
                  </button>
                  {c.status === 'active' ? (
                    <button type="button" onClick={() => void handleCredStatus(c, 'suspended')} className="px-2.5 py-1.5 text-xs bg-white border border-slate-200 hover:bg-slate-50 rounded-lg cursor-pointer">
                      {t('Pausar', 'Pause')}
                    </button>
                  ) : (
                    <button type="button" onClick={() => void handleCredStatus(c, 'active')} className="px-2.5 py-1.5 text-xs bg-white border border-slate-200 hover:bg-slate-50 rounded-lg cursor-pointer">
                      {t('Ligar', 'Enable')}
                    </button>
                  )}
                  <button type="button" onClick={() => void handleCredStatus(c, 'revoked')} className="px-2.5 py-1.5 text-xs text-rose-700 bg-white border border-slate-200 hover:bg-rose-50 rounded-lg cursor-pointer">
                    {t('Cancelar', 'Revoke')}
                  </button>
                  <button type="button" onClick={() => void handleDeleteCred(c.id)} className="p-1.5 text-slate-400 hover:text-rose-600 border border-slate-200 rounded-lg cursor-pointer">
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Tab 5: URLs, Endpoints & Code Docs */}
      {tab === 'endpoints' && (
        <div className="space-y-4">
          <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-3">
            <h3 className="text-sm font-semibold text-slate-900">{t('Links prontos a usar', 'Ready-to-use links')}</h3>
            <div className="space-y-2 text-xs">
              {[
                { key: 'in-url', label: t('Receber avisos (POST)', 'Receive alerts (POST)'), val: integration.inboundWebhookUrl },
                { key: 'api-url', label: t('Link da sua API', 'Your API link'), val: integration.apiEndpointUrl },
                { key: 'evt-url', label: t('Enviar evento pela API (POST)', 'Send event via API (POST)'), val: integration.apiEndpointUrl.replace(/\/api\/v1\/integrations\/.+$/, '/api/v1/integrations/events') },
              ].map((row) => (
                <div key={row.key} className="p-3 bg-slate-50 border border-slate-200 rounded-xl flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <div className="text-slate-500 text-[11px]">{row.label}</div>
                    <div className="font-mono text-slate-900 break-all">{row.val}</div>
                  </div>
                  <button type="button" onClick={() => copyText(row.key, row.val)} className="px-3 py-1.5 text-xs bg-white border border-slate-200 rounded-lg flex items-center gap-1 shrink-0 cursor-pointer">
                    {copiedKey === row.key ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />} {t('Copiar', 'Copy')}
                  </button>
                </div>
              ))}
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-semibold text-slate-900">{t('Exemplos de código para copiar', 'Code examples to copy')}</h3>
              <div className="flex items-center gap-1">
                {(['curl', 'js', 'python', 'php'] as const).map((lang) => (
                  <button
                    key={lang}
                    type="button"
                    onClick={() => setSnippetLang(lang)}
                    className={`px-2.5 py-1 text-xs font-medium rounded-lg cursor-pointer ${
                      snippetLang === lang ? 'bg-[#0F172A] text-white' : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                    }`}
                  >
                    {lang === 'curl' ? 'cURL' : lang === 'js' ? 'JavaScript' : lang === 'python' ? 'Python' : 'PHP'}
                  </button>
                ))}
              </div>
            </div>
            <div className="relative">
              <pre className="p-4 bg-slate-900 text-slate-100 rounded-xl text-xs font-mono overflow-x-auto">
                {snippets[snippetLang]}
              </pre>
              <button
                type="button"
                onClick={() => copyText('snippet', snippets[snippetLang])}
                className="absolute top-3 right-3 px-2.5 py-1 text-[11px] bg-slate-800 hover:bg-slate-700 text-slate-200 rounded-md flex items-center gap-1 cursor-pointer"
              >
                {copiedKey === 'snippet' ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />} {t('Copiar', 'Copy')}
              </button>
            </div>
          </div>
          {endpoints.length > 0 && (
            <div className="bg-white border border-slate-200 rounded-2xl p-5">
              <h3 className="text-sm font-semibold text-slate-900 mb-3">{t('Links personalizados', 'Custom links')} ({endpoints.length})</h3>
              <div className="space-y-2 text-xs">
                {endpoints.map((ep) => (
                  <div key={ep.id} className="p-2.5 bg-slate-50 rounded-lg font-mono">
                    {ep.method} {ep.path} — {ep.name}
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Tab 6: Events */}
      {tab === 'events' && (
        <div className="space-y-4">
          <form onSubmit={(e) => void handleEmitEvent(e)} className="bg-white border border-slate-200 rounded-2xl p-5 space-y-3">
            <h3 className="text-sm font-semibold text-slate-900">{t('Simular um aviso agora', 'Send a test event')}</h3>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <input value={emitForm.eventName} onChange={(e) => setEmitForm({ ...emitForm, eventName: e.target.value })} placeholder="payment.completed" className="sm:col-span-2 px-3 py-2 text-xs font-mono border border-slate-200 rounded-lg" />
              <button type="submit" className="px-4 py-2 text-xs font-medium bg-[#1D4ED8] hover:bg-[#1E40AF] text-white rounded-lg flex items-center justify-center gap-1.5 cursor-pointer">
                <Send className="w-3.5 h-3.5" /> {t('Enviar teste', 'Send test')}
              </button>
            </div>
            <textarea rows={4} value={emitForm.payload} onChange={(e) => setEmitForm({ ...emitForm, payload: e.target.value })} className="w-full px-3 py-2 text-xs font-mono border border-slate-200 rounded-lg" />
          </form>

          <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-semibold text-slate-900">{t('Lista de tipos de aviso', 'Event types')}</h3>
              <div className="flex items-center gap-2">
                <input value={customEventName} onChange={(e) => setCustomEventName(e.target.value)} placeholder="ex.: stock.updated" className="px-3 py-1.5 text-xs font-mono border border-slate-200 rounded-lg" />
                <button type="button" onClick={() => void handleAddCustomEvent()} className="px-3 py-1.5 text-xs font-medium bg-slate-900 text-white rounded-lg cursor-pointer">
                  {t('Adicionar', 'Add')}
                </button>
              </div>
            </div>
            <div className="flex flex-wrap gap-2">
              {suggestedEvents.map((se) => (
                <button
                  key={se.eventName}
                  type="button"
                  onClick={() => setEmitForm({ eventName: se.eventName, payload: JSON.stringify(se.samplePayload, null, 2) })}
                  className="px-2.5 py-1 text-[11px] font-mono bg-slate-50 hover:bg-slate-100 border border-slate-200 rounded-lg text-slate-700 cursor-pointer"
                >
                  {se.eventName}
                </button>
              ))}
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
            <div className="px-5 py-3 border-b border-slate-100 text-sm font-semibold text-slate-900">
              {t('Últimos avisos', 'Recent events')} ({events.filter((e) => !e.isCatalogEntry).length})
            </div>
            <div className="divide-y divide-slate-100 text-xs">
              {events.filter((e) => !e.isCatalogEntry).slice(0, 30).map((e) => (
                <div key={e.id} className="px-5 py-3 flex items-center justify-between gap-3">
                  <div>
                    <span className="font-mono font-medium text-slate-900">{e.eventName}</span>
                    <span className="ml-2 text-slate-400">{t('via', 'via')} {e.source}</span>
                  </div>
                  <div className="flex items-center gap-3 text-slate-500 tabular-nums">
                    <span>{e.receivedStatus}</span>
                    <span>{new Date(e.createdAt).toLocaleString()}</span>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Tab 7: Connections */}
      {tab === 'connections' && (
        <div className="space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-slate-900">{t(`Regras que usam ${integration.name}`, `Rules using ${integration.name}`)}</h3>
            <button type="button" onClick={onOpenConnections} className="px-3.5 py-2 text-xs font-medium bg-[#1D4ED8] hover:bg-[#1E40AF] text-white rounded-lg cursor-pointer">
              {t('Gerir regras de envio', 'Manage routing rules')}
            </button>
          </div>
          {connections.length === 0 ? (
            <div className="p-8 bg-white border border-slate-200 rounded-2xl text-center text-xs text-slate-400">
              {t('Ainda não tem regras criadas.', 'No rules created yet.')}
            </div>
          ) : (
            connections.map((c) => (
              <div key={c.id} className="bg-white border border-slate-200 rounded-xl p-4 text-xs flex justify-between items-center">
                <div>
                  <div className="font-semibold text-slate-900">{c.name}</div>
                  <div className="text-slate-500 font-mono mt-0.5">{c.triggerEvents.join(', ')} → {c.targets.length} {t('destino(s)', 'target(s)')}</div>
                </div>
                <span className={`font-semibold ${c.status === 'active' ? 'text-emerald-700' : 'text-slate-500'}`}>
                  {c.status === 'active' ? t('Ligada', 'Active') : t('Pausada', 'Paused')}
                </span>
              </div>
            ))
          )}
        </div>
      )}

      {/* Tab 8: Logs & Audit */}
      {tab === 'logs' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-3">
            <h3 className="text-sm font-semibold text-slate-900">{t('O que aconteceu', 'Activity log')} ({logs.length})</h3>
            <div className="space-y-2 max-h-[420px] overflow-y-auto text-xs">
              {logs.map((l) => (
                <div key={l.id} className="p-3 bg-slate-50 border border-slate-100 rounded-lg">
                  <div className="flex items-center justify-between text-[11px] text-slate-400 mb-1 tabular-nums">
                    <span className="font-mono uppercase">{l.level} · {l.category}</span>
                    <span>{new Date(l.createdAt).toLocaleString()}</span>
                  </div>
                  <div className="text-slate-800">{l.message}</div>
                </div>
              ))}
              {logs.length === 0 && <div className="text-slate-400 text-center py-6">{t('Nada registado ainda.', 'Nothing logged yet.')}</div>}
            </div>
          </div>
          <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-3">
            <h3 className="text-sm font-semibold text-slate-900">{t('Alterações feitas', 'Changes history')} ({auditLogs.length})</h3>
            <div className="space-y-2 max-h-[420px] overflow-y-auto text-xs">
              {auditLogs.map((a) => (
                <div key={a.id} className="p-3 bg-slate-50 border border-slate-100 rounded-lg">
                  <div className="flex items-center justify-between text-[11px] text-slate-400 mb-1 tabular-nums">
                    <span className="font-mono">{a.action}</span>
                    <span>{new Date(a.createdAt).toLocaleString()}</span>
                  </div>
                  <div className="text-slate-700">{a.actorEmail}</div>
                </div>
              ))}
              {auditLogs.length === 0 && <div className="text-slate-400 text-center py-6">{t('Sem alterações ainda.', 'No changes yet.')}</div>}
            </div>
          </div>
        </div>
      )}

      {/* Tab 9: Tests */}
      {tab === 'tests' && (
        <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-slate-900">{t('Resultado do último teste', 'Latest test result')}</h3>
            <span className="text-xs text-slate-500 tabular-nums">{t('Entregas feitas', 'Deliveries')}: {deliveries.length}</span>
          </div>
          {testResult ? (
            <div className="space-y-3 text-xs">
              <div className={`p-3 rounded-xl border ${testResult.ok ? 'bg-emerald-50 border-emerald-200 text-emerald-800' : 'bg-rose-50 border-rose-200 text-rose-800'}`}>
                <strong>{testResult.method}</strong> {testResult.url} → HTTP {testResult.httpStatus ?? t('ERRO', 'ERROR')} ({testResult.latencyMs} ms)
                {testResult.error && <div className="mt-1">{testResult.error}</div>}
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <div className="font-medium text-slate-700 mb-1">{t('Cabeçalhos enviados (escondidos)', 'Sent headers (masked)')}</div>
                  <pre className="p-3 bg-slate-900 text-slate-100 rounded-lg overflow-auto max-h-48 text-[11px]">
                    {JSON.stringify(testResult.requestHeadersMasked, null, 2)}
                  </pre>
                </div>
                <div>
                  <div className="font-medium text-slate-700 mb-1">{t('Resposta recebida', 'Response received')}</div>
                  <pre className="p-3 bg-slate-900 text-slate-100 rounded-lg overflow-auto max-h-48 text-[11px]">
                    {testResult.responsePreview || t('(vazio)', '(empty)')}
                  </pre>
                </div>
              </div>
            </div>
          ) : (
            <p className="text-xs text-slate-500">
              {t(
                'Clique em "Testar" nas abas APIs ou Avisos para ver aqui se funcionou.',
                'Click "Test" inside the APIs or Alerts tabs to see the result here.'
              )}
            </p>
          )}
        </div>
      )}

      {/* Tab 10: Settings */}
      {tab === 'settings' && (
        <div className="space-y-4">
          <form onSubmit={(e) => void handleSaveSettings(e)} className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4">
            <h3 className="text-sm font-semibold text-slate-900">{t('Definições da app', 'App settings')}</h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">{t('Nome', 'Name')}</label>
                <input value={editForm.name} onChange={(e) => setEditForm({ ...editForm, name: e.target.value })} className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg" />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">{t('Domínio', 'Domain')}</label>
                <input value={editForm.domain} onChange={(e) => setEditForm({ ...editForm, domain: e.target.value })} className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg" />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">{t('Link principal', 'Main URL')}</label>
                <input value={editForm.mainUrl} onChange={(e) => setEditForm({ ...editForm, mainUrl: e.target.value })} className="w-full px-3 py-2 text-sm font-mono border border-slate-200 rounded-lg" />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">{t('Etiquetas (vírgula)', 'Tags (comma)')}</label>
                <input value={editForm.tags} onChange={(e) => setEditForm({ ...editForm, tags: e.target.value })} className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg" />
              </div>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">{t('Descrição', 'Description')}</label>
              <textarea rows={2} value={editForm.description} onChange={(e) => setEditForm({ ...editForm, description: e.target.value })} className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg" />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-2">{t('Cor da app', 'App color')}</label>
              <div className="flex flex-wrap gap-2">
                {INTEGRATION_COLOR_PRESETS.map((c) => (
                  <button
                    key={c}
                    type="button"
                    onClick={() => setEditForm({ ...editForm, color: c })}
                    aria-label={c}
                    className={`w-7 h-7 rounded-full border-2 cursor-pointer ${editForm.color === c ? 'border-slate-900 scale-110' : 'border-transparent'}`}
                    style={{ backgroundColor: c }}
                  />
                ))}
              </div>
            </div>
            <div className="flex justify-end">
              <button type="submit" className="px-5 py-2 text-xs font-medium bg-[#1D4ED8] hover:bg-[#1E40AF] text-white rounded-lg cursor-pointer">
                {t('Guardar alterações', 'Save changes')}
              </button>
            </div>
          </form>

          <div className="bg-rose-50 border border-rose-200 rounded-2xl p-5 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h4 className="text-sm font-semibold text-rose-900">{t('Apagar esta app', 'Delete this app')}</h4>
              <p className="text-xs text-rose-700 mt-0.5">{t('Remove a app, as chaves, os avisos e as regras ligadas a ela.', 'Removes this app along with its keys, alerts, and outgoing rules.')}</p>
            </div>
            <button type="button" onClick={() => void handleDeleteIntegration()} className="px-4 py-2 text-xs font-medium bg-rose-600 hover:bg-rose-700 text-white rounded-lg cursor-pointer">
              {t('Apagar para sempre', 'Delete permanently')}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
