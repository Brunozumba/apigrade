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
  BookOpen,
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
import { IntegrationGuides } from './IntegrationGuides';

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
  | 'documentation'
  | 'settings';

const DETAIL_TABS: Array<{ id: DetailTab; label: string; icon: React.ComponentType<{ className?: string }> }> = [
  { id: 'overview', label: 'Visão geral', icon: LayoutDashboard },
  { id: 'apis', label: 'APIs', icon: Server },
  { id: 'webhooks', label: 'Webhooks', icon: Webhook },
  { id: 'credentials', label: 'Credenciais e Secrets', icon: KeyRound },
  { id: 'endpoints', label: 'URLs e Endpoints', icon: Link2 },
  { id: 'events', label: 'Eventos', icon: Zap },
  { id: 'connections', label: 'Ligações', icon: GitBranch },
  { id: 'logs', label: 'Logs e Histórico', icon: FileText },
  { id: 'tests', label: 'Testes', icon: FlaskConical },
  { id: 'documentation', label: 'Guias de integração', icon: BookOpen },
  { id: 'settings', label: 'Configurações', icon: Settings },
];

export function IntegrationDetail({ integrationId, onBack, onOpenConnections }: IntegrationDetailProps) {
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
      setError(err instanceof Error ? err.message : 'Erro ao carregar detalhes da integração.');
    } finally {
      setLoading(false);
    }
  }, [integrationId]);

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
      body: JSON.stringify({ status: integration.status === 'active' ? 'suspended' : 'active' }),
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
        { method: 'POST', body: JSON.stringify(credForm) }
      );
      if (res.revealedSecret) {
        setRevealedSecret({ label: res.credential.name, value: res.revealedSecret });
      }
      setCredForm({ name: '', type: 'api_key', origin: 'apigrade', direction: 'both', value: '', headerName: '' });
      await loadDetail();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao adicionar credencial.');
    }
  };

  const handleRotateCred = async (cred: IntegrationCredentialPublic) => {
    const res = await apiRequest<{ revealedSecret: string }>(
      `/api/integrations/${integrationId}/credentials/${cred.id}/rotate`,
      { method: 'POST', body: JSON.stringify({ graceMinutes: 60 }) }
    );
    setRevealedSecret({ label: `${cred.name} (novo valor — tolerância 60 min)`, value: res.revealedSecret });
    await loadDetail();
  };

  const handleCredStatus = async (cred: IntegrationCredentialPublic, status: 'active' | 'suspended' | 'revoked') => {
    await apiRequest(`/api/integrations/${integrationId}/credentials/${cred.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ status }),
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
        body: JSON.stringify({ ...apiForm, authCredentialId: apiForm.authCredentialId || null }),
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
        { method: 'POST', body: JSON.stringify({}) }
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
        body: JSON.stringify({
          ...whForm,
          events: whForm.events.split(',').map((s) => s.trim()).filter(Boolean),
          authCredentialId: whForm.authCredentialId || null,
          signingCredentialId: whForm.signingCredentialId || null,
        }),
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
        { method: 'POST', body: JSON.stringify({}) }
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
      body: JSON.stringify({ eventName: customEventName.trim() }),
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
        body: JSON.stringify({ eventName: emitForm.eventName, payload }),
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
      body: JSON.stringify({
        ...editForm,
        tags: editForm.tags.split(',').map((t) => t.trim()).filter(Boolean),
      }),
    });
    await loadDetail();
  };

  if (loading && !integration) {
    return <div className="p-10 bg-white border border-slate-200 rounded-2xl text-center text-sm text-slate-500">A carregar integração...</div>;
  }
  if (!integration) {
    return (
      <div className="p-10 bg-white border border-slate-200 rounded-2xl text-center space-y-3">
        <p className="text-sm text-rose-600">{error ?? 'Integração não encontrada.'}</p>
        <button type="button" onClick={onBack} className="px-4 py-2 text-xs font-medium bg-slate-900 text-white rounded-lg cursor-pointer">
          Voltar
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
              <span className={`text-[11px] px-2 py-0.5 rounded border font-medium ${integration.status === 'active' ? 'bg-emerald-50 text-emerald-700 border-emerald-200' : 'bg-slate-100 text-slate-600 border-slate-200'}`}>
                {integration.status === 'active' ? 'Activa' : 'Suspensa'}
              </span>
              <span className="text-[11px] px-2 py-0.5 rounded bg-slate-100 text-slate-600">
                {integration.environment}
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
            Actualizar
          </button>
          <button
            type="button"
            onClick={() => void handleToggleStatus()}
            className="px-3 py-2 text-xs font-medium bg-white border border-slate-200 hover:bg-slate-50 rounded-lg flex items-center gap-1.5 cursor-pointer"
          >
            {integration.status === 'active' ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
            {integration.status === 'active' ? 'Suspender' : 'Activar'}
          </button>
        </div>
      </div>

      {/* Revealed secret banner (shown only on creation or rotation) */}
      {revealedSecret && (
        <div className="p-4 bg-slate-900 text-white rounded-2xl space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-amber-300 flex items-center gap-1.5">
              <Shield className="w-4 h-4" />
              Guarde agora — {revealedSecret.label} (não será mostrado novamente)
            </span>
            <button type="button" onClick={() => setRevealedSecret(null)} className="text-xs text-slate-300 hover:text-white cursor-pointer">
              Fechar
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
        {DETAIL_TABS.map((t) => {
          const Icon = t.icon;
          const active = tab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id)}
              className={`px-3 py-2 text-xs font-medium rounded-t-lg whitespace-nowrap flex items-center gap-1.5 border-b-2 transition cursor-pointer ${
                active
                  ? 'border-[#1D4ED8] text-[#1D4ED8] bg-blue-50/50'
                  : 'border-transparent text-slate-600 hover:text-slate-900 hover:bg-slate-50'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              {t.label}
            </button>
          );
        })}
      </div>

      {/* Context-aware documentation for each API, endpoint and webhook */}
      {tab === 'documentation' && (
        <IntegrationGuides
          integration={integration}
          credentials={credentials}
          apis={apis}
          endpoints={endpoints}
          webhooks={webhooks}
        />
      )}

      {/* Tab 1: Overview */}
      {tab === 'overview' && (
        <div className="space-y-4">
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            {[
              { label: 'Credenciais', val: integration.counts?.credentials ?? credentials.length },
              { label: 'APIs', val: integration.counts?.apis ?? apis.length },
              { label: 'Webhooks', val: integration.counts?.webhooks ?? webhooks.length },
              { label: 'Eventos recebidos', val: integration.counts?.events ?? 0 },
              { label: 'Ligações saída', val: integration.counts?.connectionsOut ?? 0 },
              { label: 'Entregas OK', val: integration.counts?.deliveriesDelivered ?? 0 },
              { label: 'Falhadas / DLQ', val: integration.counts?.deliveriesFailed ?? 0 },
              { label: 'Pendentes', val: integration.counts?.deliveriesPending ?? 0 },
            ].map((m) => (
              <div key={m.label} className="bg-white border border-slate-200 rounded-xl p-4">
                <div className="text-xs text-slate-500">{m.label}</div>
                <div className="text-2xl font-semibold text-slate-900 mt-1">{m.val}</div>
              </div>
            ))}
          </div>
          <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-3 text-xs">
            <h3 className="text-sm font-semibold text-slate-900">Identidade e Endpoints Principais</h3>
            <p className="text-slate-600">{integration.description || 'Sem descrição configurada.'}</p>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2">
              <div className="p-3 bg-slate-50 rounded-xl">
                <div className="text-slate-500 mb-1">Webhook de Entrada (Receber eventos)</div>
                <div className="font-mono text-[11px] break-all flex items-center justify-between gap-2">
                  <span>{integration.inboundWebhookUrl}</span>
                  <button type="button" onClick={() => copyText('ov-in', integration.inboundWebhookUrl)} className="shrink-0 cursor-pointer">
                    {copiedKey === 'ov-in' ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5 text-slate-500" />}
                  </button>
                </div>
              </div>
              <div className="p-3 bg-slate-50 rounded-xl">
                <div className="text-slate-500 mb-1">Endpoint Público da API</div>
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
              <label className="block text-[11px] font-medium text-slate-600 mb-1">Nome da API</label>
              <input required value={apiForm.name} onChange={(e) => setApiForm({ ...apiForm, name: e.target.value })} placeholder="Ex.: API de Pagamentos" className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg" />
            </div>
            <div>
              <label className="block text-[11px] font-medium text-slate-600 mb-1">Tipo</label>
              <select value={apiForm.kind} onChange={(e) => setApiForm({ ...apiForm, kind: e.target.value as 'managed' | 'external' })} className="w-full px-2.5 py-2 text-xs border border-slate-200 rounded-lg bg-white">
                <option value="external">Externa</option>
                <option value="managed">Gerida ApiGrade</option>
              </select>
            </div>
            <div className="sm:col-span-2">
              <label className="block text-[11px] font-medium text-slate-600 mb-1">Base URL</label>
              <input value={apiForm.baseUrl} onChange={(e) => setApiForm({ ...apiForm, baseUrl: e.target.value })} placeholder="https://api.exemplo.com" className="w-full px-3 py-2 text-xs font-mono border border-slate-200 rounded-lg" />
            </div>
            <button type="submit" className="px-4 py-2 text-xs font-medium bg-[#0F172A] text-white rounded-lg flex items-center justify-center gap-1.5 cursor-pointer">
              <Plus className="w-3.5 h-3.5" /> Adicionar
            </button>
          </form>

          <div className="space-y-2">
            {apis.length === 0 ? (
              <div className="p-8 bg-white border border-slate-200 rounded-2xl text-center text-xs text-slate-400">Nenhuma API configurada nesta integração.</div>
            ) : (
              apis.map((a) => (
                <div key={a.id} className="bg-white border border-slate-200 rounded-xl p-4 flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="text-sm font-semibold text-slate-900">{a.name}</span>
                      <span className="text-[10px] px-2 py-0.5 rounded bg-slate-100 text-slate-600 font-medium">
                        {a.kind === 'managed' ? 'Gerida' : 'Externa'}
                      </span>
                      <span className="text-[10px] px-2 py-0.5 rounded bg-slate-100 text-slate-600 font-mono">{a.defaultMethod}</span>
                    </div>
                    <div className="text-xs font-mono text-slate-500 mt-1">{a.baseUrl || '(sem URL base)'}</div>
                    {a.lastTestedAt && (
                      <div className="text-[11px] text-slate-400 mt-1">
                        Último teste: HTTP {a.lastTestStatus ?? '-'} · {a.lastTestLatencyMs ?? 0} ms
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
                      Testar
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
              <label className="block text-[11px] font-medium text-slate-600 mb-1">Nome do webhook</label>
              <input required value={whForm.name} onChange={(e) => setWhForm({ ...whForm, name: e.target.value })} placeholder="Ex.: Notificar ERP" className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg" />
            </div>
            <div>
              <label className="block text-[11px] font-medium text-slate-600 mb-1">Direcção</label>
              <select value={whForm.direction} onChange={(e) => setWhForm({ ...whForm, direction: e.target.value as 'inbound' | 'outbound' })} className="w-full px-2.5 py-2 text-xs border border-slate-200 rounded-lg bg-white">
                <option value="outbound">Saída (Outbound)</option>
                <option value="inbound">Entrada (Inbound)</option>
              </select>
            </div>
            <div className="sm:col-span-2">
              <label className="block text-[11px] font-medium text-slate-600 mb-1">{whForm.direction === 'outbound' ? 'URL de destino' : 'Eventos aceites'}</label>
              {whForm.direction === 'outbound' ? (
                <input required value={whForm.url} onChange={(e) => setWhForm({ ...whForm, url: e.target.value })} placeholder="https://erp.exemplo.com/webhook" className="w-full px-3 py-2 text-xs font-mono border border-slate-200 rounded-lg" />
              ) : (
                <input value={whForm.events} onChange={(e) => setWhForm({ ...whForm, events: e.target.value })} placeholder="*" className="w-full px-3 py-2 text-xs font-mono border border-slate-200 rounded-lg" />
              )}
            </div>
            <button type="submit" className="px-4 py-2 text-xs font-medium bg-[#0F172A] text-white rounded-lg flex items-center justify-center gap-1.5 cursor-pointer">
              <Plus className="w-3.5 h-3.5" /> Criar
            </button>
          </form>

          <div className="space-y-2">
            {webhooks.map((w) => (
              <div key={w.id} className="bg-white border border-slate-200 rounded-xl p-4 flex flex-wrap items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="text-sm font-semibold text-slate-900">{w.name}</span>
                    <span className="text-[10px] px-2 py-0.5 rounded bg-slate-100 text-slate-600 font-medium">
                      {w.direction === 'inbound' ? 'Entrada' : 'Saída'}
                    </span>
                    {w.requireHmac && <span className="text-[10px] px-2 py-0.5 rounded bg-emerald-50 text-emerald-700 border border-emerald-200">HMAC</span>}
                  </div>
                  <div className="text-xs font-mono text-slate-500 mt-1 break-all">
                    {w.direction === 'inbound' ? w.ingestUrl : w.url}
                  </div>
                  <div className="text-[11px] text-slate-400 mt-1">
                    Entregues: {w.deliveredCount} · Falhadas: {w.failedCount}
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  {w.direction === 'inbound' ? (
                    <button type="button" onClick={() => copyText(w.id, w.ingestUrl)} className="px-3 py-1.5 text-xs bg-white border border-slate-200 rounded-lg flex items-center gap-1 cursor-pointer">
                      {copiedKey === w.id ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />} Copiar URL
                    </button>
                  ) : (
                    <button type="button" disabled={testing} onClick={() => void handleTestWebhook(w.id)} className="px-3 py-1.5 text-xs bg-white border border-slate-200 rounded-lg cursor-pointer">
                      Testar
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
            <h3 className="text-sm font-semibold text-slate-900">Credenciais e autenticação (ApiGrade + Externas em simultâneo)</h3>
            <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
              <input required value={credForm.name} onChange={(e) => setCredForm({ ...credForm, name: e.target.value })} placeholder="Nome identificativo" className="px-3 py-2 text-xs border border-slate-200 rounded-lg" />
              <select value={credForm.type} onChange={(e) => setCredForm({ ...credForm, type: e.target.value as IntegrationCredentialType })} className="px-2.5 py-2 text-xs border border-slate-200 rounded-lg bg-white">
                <option value="api_key">API Key</option>
                <option value="api_secret">API Secret</option>
                <option value="bearer_token">Bearer Token</option>
                <option value="oauth2_client_id">OAuth 2.0 Client ID</option>
                <option value="oauth2_client_secret">OAuth 2.0 Client Secret</option>
                <option value="webhook_secret">Webhook Secret</option>
                <option value="hmac_secret">HMAC Secret</option>
                <option value="basic_auth">Basic Authentication</option>
                <option value="custom_header">Custom Header</option>
                <option value="custom_token">Token personalizado</option>
              </select>
              <select value={credForm.origin} onChange={(e) => setCredForm({ ...credForm, origin: e.target.value as 'apigrade' | 'external' })} className="px-2.5 py-2 text-xs border border-slate-200 rounded-lg bg-white">
                <option value="apigrade">Gerar pelo ApiGrade</option>
                <option value="external">Credencial externa</option>
              </select>
              <select value={credForm.direction} onChange={(e) => setCredForm({ ...credForm, direction: e.target.value as 'inbound' | 'outbound' | 'both' })} className="px-2.5 py-2 text-xs border border-slate-200 rounded-lg bg-white">
                <option value="both">Entrada e Saída</option>
                <option value="inbound">Apenas Entrada</option>
                <option value="outbound">Apenas Saída</option>
              </select>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              {credForm.origin === 'external' && (
                <input required type="password" value={credForm.value} onChange={(e) => setCredForm({ ...credForm, value: e.target.value })} placeholder="Valor secreto (será encriptado AES-256-GCM)" className="px-3 py-2 text-xs border border-slate-200 rounded-lg" />
              )}
              <input value={credForm.headerName} onChange={(e) => setCredForm({ ...credForm, headerName: e.target.value })} placeholder="Header opcional (ex. X-API-Key)" className="px-3 py-2 text-xs font-mono border border-slate-200 rounded-lg" />
              <button type="submit" className="px-4 py-2 text-xs font-medium bg-[#0F172A] text-white rounded-lg flex items-center justify-center gap-1.5 cursor-pointer">
                <Plus className="w-3.5 h-3.5" /> Adicionar credencial
              </button>
            </div>
          </form>

          <div className="space-y-2">
            {credentials.map((c) => (
              <div key={c.id} className="bg-white border border-slate-200 rounded-xl p-4 flex flex-wrap items-center justify-between gap-3">
                <div>
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="text-sm font-semibold text-slate-900">{c.name}</span>
                    <span className="text-[10px] px-2 py-0.5 rounded bg-slate-100 text-slate-600">{c.origin === 'apigrade' ? 'ApiGrade' : 'Externa'}</span>
                    <span className="text-[10px] px-2 py-0.5 rounded bg-slate-100 text-slate-600 font-mono">{c.type}</span>
                    <span className={`text-[10px] px-2 py-0.5 rounded border font-medium ${c.status === 'active' ? 'bg-emerald-50 text-emerald-700 border-emerald-200' : 'bg-rose-50 text-rose-700 border-rose-200'}`}>
                      {c.status}
                    </span>
                    {c.hasPreviousSecret && (
                      <span className="text-[10px] px-2 py-0.5 rounded bg-amber-50 text-amber-800 border border-amber-200">
                        Tolerância activa
                      </span>
                    )}
                  </div>
                  <div className="text-xs font-mono text-slate-500 mt-1">
                    {c.valueHint} · direcção: {c.direction} · criado: {new Date(c.createdAt).toLocaleDateString()}
                  </div>
                </div>
                <div className="flex items-center gap-1.5 flex-wrap">
                  <button type="button" onClick={() => void handleRotateCred(c)} className="px-2.5 py-1.5 text-xs bg-white border border-slate-200 hover:bg-slate-50 rounded-lg flex items-center gap-1 cursor-pointer">
                    <RotateCcw className="w-3 h-3" /> Rodar
                  </button>
                  {c.status === 'active' ? (
                    <button type="button" onClick={() => void handleCredStatus(c, 'suspended')} className="px-2.5 py-1.5 text-xs bg-white border border-slate-200 hover:bg-slate-50 rounded-lg cursor-pointer">
                      Suspender
                    </button>
                  ) : (
                    <button type="button" onClick={() => void handleCredStatus(c, 'active')} className="px-2.5 py-1.5 text-xs bg-white border border-slate-200 hover:bg-slate-50 rounded-lg cursor-pointer">
                      Activar
                    </button>
                  )}
                  <button type="button" onClick={() => void handleCredStatus(c, 'revoked')} className="px-2.5 py-1.5 text-xs text-rose-700 bg-white border border-slate-200 hover:bg-rose-50 rounded-lg cursor-pointer">
                    Revogar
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
            <h3 className="text-sm font-semibold text-slate-900">URLs Prontas a Integrar</h3>
            <div className="space-y-2 text-xs">
              {[
                { key: 'in-url', label: 'Receber Webhooks (POST)', val: integration.inboundWebhookUrl },
                { key: 'api-url', label: 'API Pública da Integração', val: integration.apiEndpointUrl },
                { key: 'evt-url', label: 'Registar Evento via API (POST)', val: integration.apiEndpointUrl.replace(/\/api\/v1\/integrations\/.+$/, '/api/v1/integrations/events') },
              ].map((row) => (
                <div key={row.key} className="p-3 bg-slate-50 border border-slate-200 rounded-xl flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <div className="text-slate-500 text-[11px]">{row.label}</div>
                    <div className="font-mono text-slate-900 break-all">{row.val}</div>
                  </div>
                  <button type="button" onClick={() => copyText(row.key, row.val)} className="px-3 py-1.5 text-xs bg-white border border-slate-200 rounded-lg flex items-center gap-1 shrink-0 cursor-pointer">
                    {copiedKey === row.key ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />} Copiar
                  </button>
                </div>
              ))}
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-semibold text-slate-900">Exemplos de Integração</h3>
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
                {copiedKey === 'snippet' ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />} Copiar
              </button>
            </div>
          </div>
          {endpoints.length > 0 && (
            <div className="bg-white border border-slate-200 rounded-2xl p-5">
              <h3 className="text-sm font-semibold text-slate-900 mb-3">Endpoints personalizados ({endpoints.length})</h3>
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
            <h3 className="text-sm font-semibold text-slate-900">Emitir / Simular Evento</h3>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <input value={emitForm.eventName} onChange={(e) => setEmitForm({ ...emitForm, eventName: e.target.value })} placeholder="payment.completed" className="sm:col-span-2 px-3 py-2 text-xs font-mono border border-slate-200 rounded-lg" />
              <button type="submit" className="px-4 py-2 text-xs font-medium bg-[#0F172A] text-white rounded-lg flex items-center justify-center gap-1.5 cursor-pointer">
                <Send className="w-3.5 h-3.5" /> Emitir e encaminhar
              </button>
            </div>
            <textarea rows={4} value={emitForm.payload} onChange={(e) => setEmitForm({ ...emitForm, payload: e.target.value })} className="w-full px-3 py-2 text-xs font-mono border border-slate-200 rounded-lg" />
          </form>

          <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-semibold text-slate-900">Catálogo de Eventos</h3>
              <div className="flex items-center gap-2">
                <input value={customEventName} onChange={(e) => setCustomEventName(e.target.value)} placeholder="ex.: stock.updated" className="px-3 py-1.5 text-xs font-mono border border-slate-200 rounded-lg" />
                <button type="button" onClick={() => void handleAddCustomEvent()} className="px-3 py-1.5 text-xs font-medium bg-slate-900 text-white rounded-lg cursor-pointer">
                  Adicionar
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
              Histórico de Eventos ({events.filter((e) => !e.isCatalogEntry).length})
            </div>
            <div className="divide-y divide-slate-100 text-xs">
              {events.filter((e) => !e.isCatalogEntry).slice(0, 30).map((e) => (
                <div key={e.id} className="px-5 py-3 flex items-center justify-between gap-3">
                  <div>
                    <span className="font-mono font-medium text-slate-900">{e.eventName}</span>
                    <span className="ml-2 text-slate-400">via {e.source}</span>
                  </div>
                  <div className="flex items-center gap-3 text-slate-500">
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
            <h3 className="text-sm font-semibold text-slate-900">Ligações que envolvem {integration.name}</h3>
            <button type="button" onClick={onOpenConnections} className="px-3.5 py-2 text-xs font-medium bg-[#0F172A] text-white rounded-lg cursor-pointer">
              Abrir construtor de Ligações
            </button>
          </div>
          {connections.length === 0 ? (
            <div className="p-8 bg-white border border-slate-200 rounded-2xl text-center text-xs text-slate-400">
              Sem ligações configuradas ainda.
            </div>
          ) : (
            connections.map((c) => (
              <div key={c.id} className="bg-white border border-slate-200 rounded-xl p-4 text-xs flex justify-between items-center">
                <div>
                  <div className="font-semibold text-slate-900">{c.name}</div>
                  <div className="text-slate-500 font-mono mt-0.5">{c.triggerEvents.join(', ')} → {c.targets.length} destino(s)</div>
                </div>
                <span className="px-2 py-0.5 rounded bg-slate-100 text-slate-700">{c.status}</span>
              </div>
            ))
          )}
        </div>
      )}

      {/* Tab 8: Logs & Audit */}
      {tab === 'logs' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-3">
            <h3 className="text-sm font-semibold text-slate-900">Logs Operacionais ({logs.length})</h3>
            <div className="space-y-2 max-h-[420px] overflow-y-auto text-xs">
              {logs.map((l) => (
                <div key={l.id} className="p-3 bg-slate-50 border border-slate-100 rounded-lg">
                  <div className="flex items-center justify-between text-[11px] text-slate-400 mb-1">
                    <span className="font-mono uppercase">{l.level} · {l.category}</span>
                    <span>{new Date(l.createdAt).toLocaleString()}</span>
                  </div>
                  <div className="text-slate-800">{l.message}</div>
                </div>
              ))}
              {logs.length === 0 && <div className="text-slate-400 text-center py-6">Sem logs ainda.</div>}
            </div>
          </div>
          <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-3">
            <h3 className="text-sm font-semibold text-slate-900">Auditoria ({auditLogs.length})</h3>
            <div className="space-y-2 max-h-[420px] overflow-y-auto text-xs">
              {auditLogs.map((a) => (
                <div key={a.id} className="p-3 bg-slate-50 border border-slate-100 rounded-lg">
                  <div className="flex items-center justify-between text-[11px] text-slate-400 mb-1">
                    <span className="font-mono">{a.action}</span>
                    <span>{new Date(a.createdAt).toLocaleString()}</span>
                  </div>
                  <div className="text-slate-700">{a.actorEmail}</div>
                </div>
              ))}
              {auditLogs.length === 0 && <div className="text-slate-400 text-center py-6">Sem registos de auditoria.</div>}
            </div>
          </div>
        </div>
      )}

      {/* Tab 9: Tests */}
      {tab === 'tests' && (
        <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-slate-900">Resultados de Testes ao Vivo</h3>
            <span className="text-xs text-slate-500">Entregas registadas: {deliveries.length}</span>
          </div>
          {testResult ? (
            <div className="space-y-3 text-xs">
              <div className={`p-3 rounded-xl border ${testResult.ok ? 'bg-emerald-50 border-emerald-200 text-emerald-800' : 'bg-rose-50 border-rose-200 text-rose-800'}`}>
                <strong>{testResult.method}</strong> {testResult.url} → HTTP {testResult.httpStatus ?? 'ERRO'} ({testResult.latencyMs} ms)
                {testResult.error && <div className="mt-1">{testResult.error}</div>}
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <div className="font-medium text-slate-700 mb-1">Cabeçalhos enviados (mascarados)</div>
                  <pre className="p-3 bg-slate-900 text-slate-100 rounded-lg overflow-auto max-h-48 text-[11px]">
                    {JSON.stringify(testResult.requestHeadersMasked, null, 2)}
                  </pre>
                </div>
                <div>
                  <div className="font-medium text-slate-700 mb-1">Resposta recebida</div>
                  <pre className="p-3 bg-slate-900 text-slate-100 rounded-lg overflow-auto max-h-48 text-[11px]">
                    {testResult.responsePreview || '(vazio)'}
                  </pre>
                </div>
              </div>
            </div>
          ) : (
            <p className="text-xs text-slate-500">
              Use o botão &quot;Testar&quot; nas abas <strong>APIs</strong> ou <strong>Webhooks</strong> para executar um pedido real e inspeccionar cabeçalhos, latência e resposta aqui.
            </p>
          )}
        </div>
      )}

      {/* Tab 10: Settings */}
      {tab === 'settings' && (
        <div className="space-y-4">
          <form onSubmit={(e) => void handleSaveSettings(e)} className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4">
            <h3 className="text-sm font-semibold text-slate-900">Configurações da Integração</h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Nome</label>
                <input value={editForm.name} onChange={(e) => setEditForm({ ...editForm, name: e.target.value })} className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg" />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Domínio</label>
                <input value={editForm.domain} onChange={(e) => setEditForm({ ...editForm, domain: e.target.value })} className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg" />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">URL principal</label>
                <input value={editForm.mainUrl} onChange={(e) => setEditForm({ ...editForm, mainUrl: e.target.value })} className="w-full px-3 py-2 text-sm font-mono border border-slate-200 rounded-lg" />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Etiquetas (vírgula)</label>
                <input value={editForm.tags} onChange={(e) => setEditForm({ ...editForm, tags: e.target.value })} className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg" />
              </div>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Descrição</label>
              <textarea rows={2} value={editForm.description} onChange={(e) => setEditForm({ ...editForm, description: e.target.value })} className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg" />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-2">Cor identificadora</label>
              <div className="flex flex-wrap gap-2">
                {INTEGRATION_COLOR_PRESETS.map((c) => (
                  <button
                    key={c}
                    type="button"
                    onClick={() => setEditForm({ ...editForm, color: c })}
                    className={`w-7 h-7 rounded-full border-2 cursor-pointer ${editForm.color === c ? 'border-slate-900 scale-110' : 'border-transparent'}`}
                    style={{ backgroundColor: c }}
                  />
                ))}
              </div>
            </div>
            <div className="flex justify-end">
              <button type="submit" className="px-5 py-2 text-xs font-medium bg-[#0F172A] text-white rounded-lg cursor-pointer">
                Guardar alterações
              </button>
            </div>
          </form>

          <div className="bg-rose-50 border border-rose-200 rounded-2xl p-5 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h4 className="text-sm font-semibold text-rose-900">Eliminar integração</h4>
              <p className="text-xs text-rose-700 mt-0.5">Remove a integração, credenciais, webhooks e ligações de origem associadas.</p>
            </div>
            <button type="button" onClick={() => void handleDeleteIntegration()} className="px-4 py-2 text-xs font-medium bg-rose-600 hover:bg-rose-700 text-white rounded-lg cursor-pointer">
              Eliminar definitivamente
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
