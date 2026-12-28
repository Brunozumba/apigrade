import React, { useState } from 'react';
import {
  Check,
  Copy,
  Edit3,
  Layers,
  Pause,
  Play,
  Plus,
  RefreshCw,
  Search,
  Send,
  Trash2,
  X,
} from 'lucide-react';
import type { HttpMethod, PrimaryApiPublic, PrimaryAuthType } from '../shared/types';
import { apiRequest, ApiError, copyToClipboard, formatDateTime } from '../lib/apiClient';
import { syncPrimaryApiToFirestore } from '../lib/firebase';

interface PrimaryApisViewProps {
  primaryApis: PrimaryApiPublic[];
  events: string[];
  onRefresh: () => Promise<void>;
  onOpenGenerator: (primary: PrimaryApiPublic) => void;
}

const ALL_METHODS: HttpMethod[] = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'];

export const PrimaryApisView: React.FC<PrimaryApisViewProps> = ({
  primaryApis,
  events,
  onRefresh,
  onOpenGenerator,
}) => {
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'suspended'>('all');
  const [modalOpen, setModalOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);

  // Form state
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [baseUrl, setBaseUrl] = useState('');
  const [authType, setAuthType] = useState<PrimaryAuthType>('bearer');
  const [authHeaderName, setAuthHeaderName] = useState('X-API-Key');
  const [secret, setSecret] = useState('');
  const [webhookSigningSecret, setWebhookSigningSecret] = useState('');
  const [customHeadersText, setCustomHeadersText] = useState('{\n  "Accept": "application/json"\n}');
  const [allowedMethods, setAllowedMethods] = useState<HttpMethod[]>(['GET', 'POST']);
  const [defaultPayload, setDefaultPayload] = useState('');
  const [pollingEnabled, setPollingEnabled] = useState(false);
  const [pollingIntervalSec, setPollingIntervalSec] = useState(60);
  const [pollingEventName, setPollingEventName] = useState('payment.created');

  // Probe state
  const [probing, setProbing] = useState(false);
  const [probeResult, setProbeResult] = useState<{
    ok: boolean;
    httpStatus: number;
    latencyMs: number;
    bodyPreview: string;
    error?: string;
  } | null>(null);

  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [actionMessage, setActionMessage] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [pollingId, setPollingId] = useState<string | null>(null);

  const openCreateModal = () => {
    setEditingId(null);
    setName('');
    setDescription('');
    setBaseUrl('');
    setAuthType('bearer');
    setAuthHeaderName('X-API-Key');
    setSecret('');
    setWebhookSigningSecret('');
    setCustomHeadersText('{\n  "Accept": "application/json"\n}');
    setAllowedMethods(['GET', 'POST']);
    setDefaultPayload('');
    setPollingEnabled(false);
    setPollingIntervalSec(60);
    setPollingEventName(events[0] || 'payment.created');
    setProbeResult(null);
    setFormError(null);
    setModalOpen(true);
  };

  const openEditModal = (api: PrimaryApiPublic) => {
    setEditingId(api.id);
    setName(api.name);
    setDescription(api.description);
    setBaseUrl(api.baseUrl);
    setAuthType(api.authType);
    setAuthHeaderName(api.authHeaderName || 'X-API-Key');
    setSecret('');
    setWebhookSigningSecret('');
    setCustomHeadersText(JSON.stringify(api.customHeaders || {}, null, 2));
    setAllowedMethods(api.allowedMethods);
    setDefaultPayload(api.defaultPayload || '');
    setPollingEnabled(api.pollingEnabled);
    setPollingIntervalSec(api.pollingIntervalSec || 60);
    setPollingEventName(api.pollingEventName || 'payment.created');
    setProbeResult(null);
    setFormError(null);
    setModalOpen(true);
  };

  const parseCustomHeaders = (): Record<string, string> | null => {
    if (!customHeadersText.trim()) return {};
    try {
      const parsed = JSON.parse(customHeadersText);
      if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return null;
      return parsed as Record<string, string>;
    } catch {
      return null;
    }
  };

  const handleTestConnection = async () => {
    setFormError(null);
    setProbeResult(null);
    const headers = parseCustomHeaders();
    if (!headers) {
      setFormError('Headers personalizados devem ser um objecto JSON válido.');
      return;
    }
    if (!baseUrl.trim()) {
      setFormError('Introduza o endereço URL da API principal antes de testar.');
      return;
    }
    setProbing(true);
    try {
      const res = await apiRequest<{
        probe: {
          ok: boolean;
          httpStatus: number;
          latencyMs: number;
          bodyPreview: string;
          error?: string;
        };
      }>('/api/primary-apis/test', {
        method: 'POST',
        body: {
          baseUrl: baseUrl.trim(),
          method: allowedMethods[0] || 'GET',
          authType,
          authHeaderName,
          secret,
          customHeaders: headers,
          defaultPayload,
        },
      });
      setProbeResult(res.probe);
    } catch (err) {
      setFormError(err instanceof ApiError ? err.message : 'Erro ao testar ligação HTTP.');
    } finally {
      setProbing(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    const headers = parseCustomHeaders();
    if (!headers) {
      setFormError('Headers personalizados devem ser um objecto JSON válido.');
      return;
    }
    setSaving(true);
    try {
      const body = {
        name: name.trim(),
        description: description.trim(),
        baseUrl: baseUrl.trim(),
        authType,
        authHeaderName,
        secret: secret.trim() || undefined,
        webhookSigningSecret: webhookSigningSecret.trim() || undefined,
        customHeaders: headers,
        allowedMethods,
        defaultPayload,
        pollingEnabled,
        pollingIntervalSec: Number(pollingIntervalSec) || 60,
        pollingEventName,
      };
      if (editingId) {
        await apiRequest(`/api/primary-apis/${editingId}`, { method: 'PATCH', body });
        setActionMessage('API principal actualizada com sucesso.');
      } else {
        const res = await apiRequest<{ primaryApi: PrimaryApiPublic }>('/api/primary-apis', {
          method: 'POST',
          body,
        });
        void syncPrimaryApiToFirestore({
          id: res.primaryApi.id,
          name: res.primaryApi.name,
          baseUrl: res.primaryApi.baseUrl,
          authType: res.primaryApi.authType,
          status: res.primaryApi.status,
          pollingEnabled: res.primaryApi.pollingEnabled,
          pollingIntervalSec: res.primaryApi.pollingIntervalSec,
        });
        setActionMessage('API principal registada com credenciais encriptadas no servidor.');
      }
      setModalOpen(false);
      await onRefresh();
    } catch (err) {
      setFormError(err instanceof ApiError ? err.message : 'Não foi possível guardar a API principal.');
    } finally {
      setSaving(false);
    }
  };

  const handleToggleStatus = async (api: PrimaryApiPublic) => {
    try {
      const next = api.status === 'active' ? 'suspended' : 'active';
      await apiRequest(`/api/primary-apis/${api.id}`, {
        method: 'PATCH',
        body: { status: next },
      });
      await onRefresh();
    } catch (err) {
      setActionMessage(err instanceof ApiError ? err.message : 'Erro ao alterar estado.');
    }
  };

  const handleRunPolling = async (api: PrimaryApiPublic) => {
    setPollingId(api.id);
    setActionMessage(null);
    try {
      const res = await apiRequest<{
        result: { ok: boolean; changed: boolean; httpStatus: number; latencyMs: number; dispatchedCount: number; error?: string };
      }>(`/api/primary-apis/${api.id}/poll`, { method: 'POST' });
      if (res.result.ok) {
        setActionMessage(
          `Polling concluído (${res.result.httpStatus}, ${res.result.latencyMs}ms): ${
            res.result.changed
              ? `Novos dados detectados — ${res.result.dispatchedCount} entrega(s) disparada(s).`
              : 'Sem alterações desde a última verificação.'
          }`
        );
      } else {
        setActionMessage(`Falha no polling: ${res.result.error || 'Erro desconhecido'}`);
      }
      await onRefresh();
    } catch (err) {
      setActionMessage(err instanceof ApiError ? err.message : 'Erro ao executar polling.');
    } finally {
      setPollingId(null);
    }
  };

  const handleDelete = async (api: PrimaryApiPublic) => {
    try {
      await apiRequest(`/api/primary-apis/${api.id}`, { method: 'DELETE' });
      setActionMessage(`API principal "${api.name}" eliminada.`);
      await onRefresh();
    } catch (err) {
      setActionMessage(err instanceof ApiError ? err.message : 'Erro ao eliminar API.');
    }
  };

  const filtered = primaryApis.filter((api) => {
    if (statusFilter !== 'all' && api.status !== statusFilter) return false;
    if (!search.trim()) return true;
    const q = search.toLowerCase();
    return api.name.toLowerCase().includes(q) || api.baseUrl.toLowerCase().includes(q);
  });

  const toggleMethod = (m: HttpMethod) => {
    setAllowedMethods((prev) =>
      prev.includes(m) ? (prev.length > 1 ? prev.filter((x) => x !== m) : prev) : [...prev, m]
    );
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-slate-900">Minhas APIs Principais</h1>
          <p className="text-sm text-slate-600 mt-0.5">
            Registe APIs originais com credenciais encriptadas e gere até 10 APIs secundárias por integração.
          </p>
        </div>
        <button
          type="button"
          onClick={openCreateModal}
          className="px-4 py-2 text-xs font-medium text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-lg transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0"
        >
          <Plus className="w-4 h-4" />
          <span>Adicionar API Principal</span>
        </button>
      </div>

      {actionMessage && (
        <div className="p-3.5 bg-blue-50 border border-blue-200 rounded-lg text-xs text-blue-900 flex items-center justify-between gap-4">
          <span>{actionMessage}</span>
          <button
            type="button"
            onClick={() => setActionMessage(null)}
            aria-label="Fechar aviso"
            className="text-blue-700 hover:text-blue-900"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Search & Segmented Filter */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="relative flex-1 min-w-[240px] max-w-md">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Pesquisar por nome ou endereço URL..."
            aria-label="Pesquisar APIs principais"
            className="w-full pl-9 pr-3 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]"
          />
        </div>
        <div className="flex items-center gap-1 p-1 bg-slate-200/70 rounded-lg">
          {(['all', 'active', 'suspended'] as const).map((st) => (
            <button
              key={st}
              type="button"
              onClick={() => setStatusFilter(st)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                statusFilter === st ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {st === 'all' ? 'Todas' : st === 'active' ? 'Activas' : 'Suspensas'}
            </button>
          ))}
        </div>
      </div>

      {/* Primary APIs List */}
      {filtered.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-xl p-10 text-center space-y-3">
          <h2 className="text-base font-semibold text-slate-900">Nenhuma API principal registada</h2>
          <p className="text-sm text-slate-500 max-w-md mx-auto">
            Adicione a sua primeira API original (ex: pagamentos, CRM ou faturação), teste a ligação real e gere até 10 APIs secundárias isoladas.
          </p>
          <div className="pt-2">
            <button
              type="button"
              onClick={openCreateModal}
              className="px-4 py-2 text-xs font-medium text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-lg"
            >
              Adicionar Primeira API Principal
            </button>
          </div>
        </div>
      ) : (
        <div className="space-y-4">
          {filtered.map((api) => (
            <div key={api.id} className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div className="space-y-1 min-w-0">
                  <div className="flex flex-wrap items-center gap-2.5">
                    <h2 className="text-base font-semibold text-slate-900">{api.name}</h2>
                    <span className="text-slate-300" aria-hidden="true">·</span>
                    <span
                      className={`text-xs font-medium ${
                        api.status === 'active' ? 'text-emerald-700' : 'text-amber-700'
                      }`}
                    >
                      {api.status === 'active' ? 'Activa' : 'Suspensa'}
                    </span>
                    <span className="text-slate-300" aria-hidden="true">·</span>
                    <span className="text-xs font-mono text-slate-600 tabular-nums">
                      {api.secondaryCount}/10 APIs secundárias
                    </span>
                  </div>
                  <div className="font-mono text-xs text-slate-600 break-all">{api.baseUrl}</div>
                  {api.description && <p className="text-xs text-slate-500">{api.description}</p>}
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => onOpenGenerator(api)}
                    disabled={api.secondaryCount >= 10}
                    className="px-3.5 py-2 text-xs font-medium text-white bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:opacity-50 rounded-lg transition-colors flex items-center gap-1.5 whitespace-nowrap"
                  >
                    <Layers className="w-3.5 h-3.5" />
                    <span>Gerar APIs Secundárias</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleRunPolling(api)}
                    disabled={pollingId === api.id}
                    className="px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg flex items-center gap-1.5 whitespace-nowrap"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${pollingId === api.id ? 'animate-spin' : ''}`} />
                    <span>Executar Polling</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleToggleStatus(api)}
                    aria-label={api.status === 'active' ? `Suspender ${api.name}` : `Activar ${api.name}`}
                    className="p-2 text-slate-600 hover:text-slate-900 border border-slate-300 rounded-lg hover:bg-slate-50"
                  >
                    {api.status === 'active' ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
                  </button>
                  <button
                    type="button"
                    onClick={() => openEditModal(api)}
                    aria-label={`Editar ${api.name}`}
                    className="p-2 text-slate-600 hover:text-slate-900 border border-slate-300 rounded-lg hover:bg-slate-50"
                  >
                    <Edit3 className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDelete(api)}
                    aria-label={`Eliminar ${api.name}`}
                    className="p-2 text-red-600 hover:text-red-800 border border-slate-300 rounded-lg hover:bg-red-50"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>

              <div className="pt-3 border-t border-slate-100 grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
                <div>
                  <span className="text-slate-500">Autenticação Encriptada: </span>
                  <span className="font-mono text-slate-800">
                    {api.authType} ({api.maskedSecretHint})
                  </span>
                </div>
                <div>
                  <span className="text-slate-500">Métodos: </span>
                  <span className="font-mono text-slate-800">{api.allowedMethods.join(', ')}</span>
                </div>
                <div>
                  <span className="text-slate-500">Polling: </span>
                  <span className="text-slate-800">
                    {api.pollingEnabled
                      ? `Activo (${api.pollingIntervalSec}s · ${api.pollingEventName})`
                      : 'Manual'}
                    {api.lastPolledAt ? ` · Último: ${formatDateTime(api.lastPolledAt)}` : ''}
                  </span>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 bg-slate-50 px-3 py-2 rounded-lg border border-slate-200 text-xs">
                <div className="min-w-0 truncate">
                  <span className="text-slate-500 mr-2">Webhook de Entrada (Ingestão):</span>
                  <code className="font-mono text-slate-800">{api.inboundWebhookUrl}</code>
                </div>
                <button
                  type="button"
                  onClick={async () => {
                    await copyToClipboard(api.inboundWebhookUrl);
                    setCopiedId(api.id);
                    setTimeout(() => setCopiedId(null), 1500);
                  }}
                  className="text-[#1D4ED8] hover:text-[#1E40AF] font-medium flex items-center gap-1 shrink-0"
                >
                  {copiedId === api.id ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                  <span>{copiedId === api.id ? 'Copiado' : 'Copiar URL'}</span>
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Modal: Register / Edit Primary API */}
      {modalOpen && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4 overflow-y-auto"
          role="dialog"
          aria-modal="true"
          aria-labelledby="primary-api-modal-title"
        >
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-2xl max-h-[90vh] overflow-y-auto">
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
              <h2 id="primary-api-modal-title" className="text-base font-semibold text-slate-900">
                {editingId ? 'Editar API Principal' : 'Registar Nova API Principal'}
              </h2>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                aria-label="Fechar modal"
                className="text-slate-400 hover:text-slate-700"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSubmit} className="p-6 space-y-5">
              {formError && (
                <div role="alert" className="p-3 bg-red-50 border border-red-200 rounded-lg text-xs text-red-800">
                  {formError}
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label htmlFor="pri-name" className="block text-xs font-medium text-slate-700 mb-1">
                    Nome da Integração *
                  </label>
                  <input
                    id="pri-name"
                    type="text"
                    required
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="Ex: API de Pagamentos"
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]"
                  />
                </div>
                <div>
                  <label htmlFor="pri-auth-type" className="block text-xs font-medium text-slate-700 mb-1">
                    Método de Autenticação
                  </label>
                  <select
                    id="pri-auth-type"
                    value={authType}
                    onChange={(e) => setAuthType(e.target.value as PrimaryAuthType)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]"
                  >
                    <option value="bearer">Bearer Token</option>
                    <option value="api_key">API Key (Header)</option>
                    <option value="basic">Basic Auth (user:pass)</option>
                    <option value="custom_header">Header Personalizado</option>
                    <option value="none">Sem Autenticação</option>
                  </select>
                </div>
              </div>

              <div>
                <label htmlFor="pri-url" className="block text-xs font-medium text-slate-700 mb-1">
                  Endereço URL da API Original (HTTPS) *
                </label>
                <div className="flex gap-2">
                  <input
                    id="pri-url"
                    type="url"
                    required
                    value={baseUrl}
                    onChange={(e) => setBaseUrl(e.target.value)}
                    placeholder="https://jsonplaceholder.typicode.com/posts"
                    className="flex-1 px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]"
                  />
                  <button
                    type="button"
                    onClick={handleTestConnection}
                    disabled={probing}
                    className="px-3.5 py-2 text-xs font-medium text-[#1D4ED8] bg-blue-50 hover:bg-blue-100 border border-blue-200 rounded-lg flex items-center gap-1.5 whitespace-nowrap shrink-0"
                  >
                    <Send className="w-3.5 h-3.5" />
                    <span>{probing ? 'A testar...' : 'Testar Ligação'}</span>
                  </button>
                </div>
                <p className="mt-1 text-[11px] text-slate-500">
                  Endereços internos ou IPs privados são bloqueados automaticamente por protecção SSRF.
                </p>
              </div>

              {probeResult && (
                <div
                  className={`p-3.5 rounded-lg border text-xs space-y-2 ${
                    probeResult.ok
                      ? 'bg-emerald-50 border-emerald-200 text-emerald-950'
                      : 'bg-red-50 border-red-200 text-red-950'
                  }`}
                >
                  <div className="flex items-center justify-between font-mono font-medium">
                    <span>
                      {probeResult.ok
                        ? `Ligação confirmada — HTTP ${probeResult.httpStatus}`
                        : `Falha no teste — HTTP ${probeResult.httpStatus || 'Erro de rede'}`}
                    </span>
                    <span className="tabular-nums">{probeResult.latencyMs} ms</span>
                  </div>
                  {probeResult.error && <div className="text-red-800">{probeResult.error}</div>}
                  {probeResult.bodyPreview && (
                    <pre className="p-2 bg-white/80 rounded border border-slate-200 text-[11px] font-mono overflow-x-auto max-h-32 text-slate-800">
                      {probeResult.bodyPreview}
                    </pre>
                  )}
                </div>
              )}

              {authType !== 'none' && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  {(authType === 'api_key' || authType === 'custom_header') && (
                    <div>
                      <label htmlFor="pri-auth-header" className="block text-xs font-medium text-slate-700 mb-1">
                        Nome do Header de Autenticação
                      </label>
                      <input
                        id="pri-auth-header"
                        type="text"
                        value={authHeaderName}
                        onChange={(e) => setAuthHeaderName(e.target.value)}
                        className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
                      />
                    </div>
                  )}
                  <div className={authType === 'bearer' || authType === 'basic' ? 'sm:col-span-2' : ''}>
                    <label htmlFor="pri-secret" className="block text-xs font-medium text-slate-700 mb-1">
                      Credencial Secreta (Encriptada AES-256-GCM no Servidor)
                    </label>
                    <input
                      id="pri-secret"
                      type="password"
                      value={secret}
                      onChange={(e) => setSecret(e.target.value)}
                      placeholder={
                        editingId ? 'Deixe vazio para manter a credencial actual' : 'sk_live_... ou Bearer token'
                      }
                      className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
                    />
                  </div>
                </div>
              )}

              <div>
                <span className="block text-xs font-medium text-slate-700 mb-1.5">Métodos HTTP Permitidos</span>
                <div className="flex flex-wrap gap-2">
                  {ALL_METHODS.map((m) => (
                    <button
                      key={m}
                      type="button"
                      onClick={() => toggleMethod(m)}
                      className={`px-3 py-1.5 text-xs font-mono font-medium rounded-md border transition-colors ${
                        allowedMethods.includes(m)
                          ? 'bg-[#0F172A] text-white border-[#0F172A]'
                          : 'bg-white text-slate-600 border-slate-300 hover:bg-slate-50'
                      }`}
                    >
                      {m}
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label htmlFor="pri-headers" className="block text-xs font-medium text-slate-700 mb-1">
                    Headers Personalizados (JSON)
                  </label>
                  <textarea
                    id="pri-headers"
                    rows={3}
                    value={customHeadersText}
                    onChange={(e) => setCustomHeadersText(e.target.value)}
                    className="w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label htmlFor="pri-wh-secret" className="block text-xs font-medium text-slate-700 mb-1">
                    Segredo HMAC para Webhooks Recebidos (opcional)
                  </label>
                  <input
                    id="pri-wh-secret"
                    type="password"
                    value={webhookSigningSecret}
                    onChange={(e) => setWebhookSigningSecret(e.target.value)}
                    placeholder="whsec_..."
                    className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg mb-2"
                  />
                  <label htmlFor="pri-desc" className="block text-xs font-medium text-slate-700 mb-1">
                    Descrição
                  </label>
                  <input
                    id="pri-desc"
                    type="text"
                    value={description}
                    onChange={(e) => setDescription(e.target.value)}
                    placeholder="Notas internas da integração"
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
              </div>

              {/* Polling Configuration */}
              <div className="p-4 bg-slate-50 border border-slate-200 rounded-lg space-y-3">
                <div className="flex items-center justify-between">
                  <div>
                    <div className="text-xs font-semibold text-slate-900">
                      Polling Automático (para APIs sem Webhooks nativos)
                    </div>
                    <p className="text-[11px] text-slate-500">
                      Consulta periodicamente a API principal, detecta novos dados e distribui eventos automaticamente.
                    </p>
                  </div>
                  <input
                    id="pri-polling-toggle"
                    type="checkbox"
                    checked={pollingEnabled}
                    onChange={(e) => setPollingEnabled(e.target.checked)}
                    aria-label="Activar polling automático"
                    className="w-4 h-4 accent-[#1D4ED8]"
                  />
                </div>
                {pollingEnabled && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 border-t border-slate-200">
                    <div>
                      <label htmlFor="pri-poll-int" className="block text-xs font-medium text-slate-700 mb-1">
                        Intervalo (segundos)
                      </label>
                      <input
                        id="pri-poll-int"
                        type="number"
                        min={15}
                        max={86400}
                        value={pollingIntervalSec}
                        onChange={(e) => setPollingIntervalSec(Number(e.target.value))}
                        className="w-full px-3 py-1.5 text-sm font-mono border border-slate-300 rounded-lg bg-white"
                      />
                    </div>
                    <div>
                      <label htmlFor="pri-poll-evt" className="block text-xs font-medium text-slate-700 mb-1">
                        Evento a Emitir
                      </label>
                      <select
                        id="pri-poll-evt"
                        value={pollingEventName}
                        onChange={(e) => setPollingEventName(e.target.value)}
                        className="w-full px-3 py-1.5 text-sm border border-slate-300 rounded-lg bg-white"
                      >
                        {events.map((ev) => (
                          <option key={ev} value={ev}>
                            {ev}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>
                )}
              </div>

              <div className="flex items-center justify-end gap-2.5 pt-2 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="px-4 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-4 py-2 text-xs font-medium text-white bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:opacity-60 rounded-lg"
                >
                  {saving ? 'A guardar...' : editingId ? 'Guardar Alterações' : 'Guardar API Principal'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
