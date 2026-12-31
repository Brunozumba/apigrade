import React, { useEffect, useState } from 'react';
import {
  Check,
  Copy,
  Edit3,
  Globe,
  KeyRound,
  Layers,
  Play,
  Power,
  RefreshCw,
  RotateCw,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import type {
  ConformityTestReport,
  PrimaryApiPublic,
  SecondaryApiPublic,
  WebhookPublic,
  WorkspaceBaseUrls,
} from '../shared/types';
import { apiRequest, ApiError, copyToClipboard, formatDateTime } from '../lib/apiClient';
import { GeneratedBaseUrlsBar } from './GeneratedBaseUrlsBar';
import {
  ColorPicker,
  DEFAULT_EXTERNAL_COLOR,
  DEFAULT_MANAGED_COLOR,
  getColorLabel,
  hexToRgba,
  resolveAccentHex,
} from '../lib/colorPalette';

interface SecondaryApisViewProps {
  mode: 'secondary' | 'keys';
  primaryApis: PrimaryApiPublic[];
  secondaryApis: SecondaryApiPublic[];
  baseUrls?: WorkspaceBaseUrls;
  events: string[];
  preselectedPrimary: PrimaryApiPublic | null;
  onClearPreselected: () => void;
  onRefresh: () => Promise<void>;
  onOpenDocs: (sec: SecondaryApiPublic) => void;
}

export const SecondaryApisView: React.FC<SecondaryApisViewProps> = ({
  mode,
  primaryApis,
  secondaryApis,
  baseUrls,
  events,
  preselectedPrimary,
  onClearPreselected,
  onRefresh,
  onOpenDocs,
}) => {
  const [generatorOpen, setGeneratorOpen] = useState(false);
  const [selectedPrimaryId, setSelectedPrimaryId] = useState('');
  const [count, setCount] = useState(3);
  const [namePrefix, setNamePrefix] = useState('');
  const [selectedEvents, setSelectedEvents] = useState<string[]>(['payment.created', 'payment.success']);
  const [rateLimitPerMin, setRateLimitPerMin] = useState(120);
  const [alsoCreateWebhooks, setAlsoCreateWebhooks] = useState(true);
  const [generating, setGenerating] = useState(false);
  const [genError, setGenError] = useState<string | null>(null);
  const [lastPreflight, setLastPreflight] = useState<ConformityTestReport | null>(null);

  // One-time revealed keys vault after generation or rotation
  const [revealedKeys, setRevealedKeys] = useState<
    Array<{
      name: string;
      endpointUrl: string;
      webhookUrl: string;
      plainApiKey: string;
      plainWebhookSecret?: string;
      apiConformity?: ConformityTestReport;
      webhookConformity?: ConformityTestReport;
    }>
  >([]);

  // Live gateway test drawer
  const [testingSec, setTestingSec] = useState<SecondaryApiPublic | null>(null);
  const [testRunning, setTestRunning] = useState(false);
  const [testResponse, setTestResponse] = useState<{
    status: number;
    latencyMs: number;
    body: string;
    error?: string;
  } | null>(null);

  const [copiedValue, setCopiedValue] = useState<string | null>(null);
  const [filterPrimary, setFilterPrimary] = useState('all');
  const [sortBy, setSortBy] = useState<'recent' | 'name' | 'primary' | 'requests' | 'status'>('recent');

  // Edit Name & Color state
  const [editingSec, setEditingSec] = useState<SecondaryApiPublic | null>(null);
  const [editName, setEditName] = useState('');
  const [editColor, setEditColor] = useState<string | null>(null);
  const [editSaving, setEditSaving] = useState(false);
  const [editError, setEditError] = useState<string | null>(null);

  useEffect(() => {
    if (preselectedPrimary) {
      setSelectedPrimaryId(preselectedPrimary.id);
      setNamePrefix(preselectedPrimary.name);
      setCount(Math.min(3, Math.max(1, 10 - preselectedPrimary.secondaryCount)));
      setGenError(null);
      setGeneratorOpen(true);
      onClearPreselected();
    }
  }, [preselectedPrimary, onClearPreselected]);

  const openGenerator = () => {
    const first = primaryApis[0];
    setSelectedPrimaryId(first?.id || '');
    setNamePrefix(first?.name || 'Endpoint');
    setCount(3);
    setGenError(null);
    setGeneratorOpen(true);
  };

  const handleCopy = async (val: string) => {
    await copyToClipboard(val);
    setCopiedValue(val);
    setTimeout(() => setCopiedValue(null), 1500);
  };

  const handleGenerate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedPrimaryId) {
      setGenError('Seleccione uma API principal primeiro.');
      return;
    }
    setGenerating(true);
    setGenError(null);
    try {
      const res = await apiRequest<{
        preflight?: ConformityTestReport;
        created: Array<{
          secondaryApi: SecondaryApiPublic;
          plainApiKey: string;
          apiConformity?: ConformityTestReport;
          pairedWebhook?: WebhookPublic;
          plainWebhookSecret?: string;
          webhookConformity?: ConformityTestReport;
        }>;
      }>(`/api/primary-apis/${selectedPrimaryId}/generate-secondary`, {
        method: 'POST',
        body: {
          count,
          namePrefix: namePrefix.trim() || undefined,
          subscribedEvents: selectedEvents,
          rateLimitPerMin,
          alsoCreateWebhooks,
        },
      });
      setLastPreflight(res.preflight ?? null);
      setRevealedKeys(
        res.created.map((c) => ({
          name: c.secondaryApi.name,
          endpointUrl: c.secondaryApi.apiBaseUrl || c.secondaryApi.endpointUrl,
          webhookUrl: c.pairedWebhook?.brandedWebhookUrl || c.secondaryApi.generatedWebhookUrl || c.secondaryApi.webhookUrl,
          plainApiKey: c.plainApiKey,
          plainWebhookSecret: c.plainWebhookSecret,
          apiConformity: c.apiConformity,
          webhookConformity: c.webhookConformity,
        }))
      );
      setGeneratorOpen(false);
      await onRefresh();
    } catch (err) {
      setGenError(err instanceof ApiError ? err.message : 'Erro ao gerar APIs secundárias.');
    } finally {
      setGenerating(false);
    }
  };

  const handleToggleActive = async (sec: SecondaryApiPublic) => {
    await apiRequest(`/api/secondary-apis/${sec.id}`, {
      method: 'PATCH',
      body: { status: sec.status === 'active' ? 'inactive' : 'active' },
    });
    await onRefresh();
  };

  const handleRotateKey = async (sec: SecondaryApiPublic) => {
    const res = await apiRequest<{ secondaryApi: SecondaryApiPublic; plainApiKey: string }>(
      `/api/secondary-apis/${sec.id}/rotate-key`,
      { method: 'POST' }
    );
    setRevealedKeys([
      {
        name: `${res.secondaryApi.name} (Nova Chave)`,
        endpointUrl: res.secondaryApi.apiBaseUrl || res.secondaryApi.endpointUrl,
        webhookUrl: res.secondaryApi.generatedWebhookUrl || res.secondaryApi.webhookUrl,
        plainApiKey: res.plainApiKey,
      },
    ]);
    await onRefresh();
  };

  const handleRunLiveTest = async (sec: SecondaryApiPublic) => {
    setTestingSec(sec);
    setTestResponse(null);
    setTestRunning(true);
    try {
      const res = await apiRequest<{
        result: { status: number; latencyMs: number; body: string; error?: string };
      }>(`/api/secondary-apis/${sec.id}/test`, {
        method: 'POST',
        body: { method: sec.allowedMethods[0] || 'GET' },
      });
      setTestResponse(res.result);
      await onRefresh();
    } catch (err) {
      setTestResponse({
        status: 500,
        latencyMs: 0,
        body: '',
        error: err instanceof ApiError ? err.message : 'Erro ao executar pedido.',
      });
    } finally {
      setTestRunning(false);
    }
  };

  const handleDelete = async (sec: SecondaryApiPublic) => {
    await apiRequest(`/api/secondary-apis/${sec.id}`, { method: 'DELETE' });
    await onRefresh();
  };

  const [refreshing, setRefreshing] = useState(false);
  const [refreshMessage, setRefreshMessage] = useState<string | null>(null);

  const handleManualRefresh = async () => {
    setRefreshing(true);
    try {
      await onRefresh();
      setRefreshMessage(`APIs secundárias actualizadas às ${new Date().toLocaleTimeString()}.`);
    } catch (err) {
      setRefreshMessage(err instanceof ApiError ? err.message : 'Não foi possível actualizar.');
    } finally {
      setRefreshing(false);
    }
  };

  const openEditSec = (sec: SecondaryApiPublic) => {
    setEditingSec(sec);
    setEditName(sec.name);
    setEditColor(sec.accentColor ?? null);
    setEditError(null);
  };

  const handleSaveEditSec = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingSec) return;
    if (editName.trim().length < 2) {
      setEditError('O nome deve ter pelo menos 2 caracteres.');
      return;
    }
    setEditSaving(true);
    setEditError(null);
    try {
      await apiRequest(`/api/secondary-apis/${editingSec.id}`, {
        method: 'PATCH',
        body: { name: editName.trim(), accentColor: editColor },
      });
      setEditingSec(null);
      await onRefresh();
    } catch (err) {
      setEditError(err instanceof ApiError ? err.message : 'Erro ao guardar alterações.');
    } finally {
      setEditSaving(false);
    }
  };

  const toggleEvent = (ev: string) => {
    setSelectedEvents((prev) => (prev.includes(ev) ? prev.filter((x) => x !== ev) : [...prev, ev]));
  };

  const primaryById = new Map(primaryApis.map((p) => [p.id, p]));
  const visibleList = secondaryApis
    .filter((s) => filterPrimary === 'all' || s.primaryApiId === filterPrimary)
    .sort((a, b) => {
      if (sortBy === 'name') return a.name.localeCompare(b.name);
      if (sortBy === 'primary') return a.primaryApiName.localeCompare(b.primaryApiName);
      if (sortBy === 'requests') return b.totalRequests - a.totalRequests;
      if (sortBy === 'status') return a.status.localeCompare(b.status);
      return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
    });

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-slate-900">
            {mode === 'keys' ? 'Chaves de Acesso das suas APIs' : 'APIs Secundárias (Cópias Seguras)'}
          </h1>
          <p className="text-sm text-slate-600 mt-0.5">
            {mode === 'keys'
              ? 'Gira chaves independentes por aplicação consumidora com rotação imediata e isolamento total das credenciais originais.'
              : 'Crie até 10 endpoints independentes por API principal, cada um com endereço próprio, chave de acesso e Webhook.'}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={handleManualRefresh}
            disabled={refreshing}
            className="px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 disabled:opacity-60 rounded-lg transition-colors flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
            <span>{refreshing ? 'A actualizar...' : 'Actualizar'}</span>
          </button>
          <button
            type="button"
            onClick={openGenerator}
            disabled={primaryApis.length === 0}
            className="px-4 py-2 text-xs font-medium text-white bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:opacity-50 rounded-lg transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Layers className="w-4 h-4" />
            <span>Gerar APIs Secundárias</span>
          </button>
        </div>
      </div>

      {refreshMessage && (
        <div className="p-3 bg-blue-50 border border-blue-200 rounded-lg text-xs text-blue-900 flex items-center justify-between gap-3">
          <span>{refreshMessage}</span>
          <button
            type="button"
            onClick={() => setRefreshMessage(null)}
            aria-label="Fechar aviso"
            className="text-blue-700 hover:text-blue-900 cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {baseUrls && <GeneratedBaseUrlsBar baseUrls={baseUrls} />}

      {/* One-time Key Vault Reveal Banner */}
      {revealedKeys.length > 0 && (
        <div className="bg-[#0F172A] text-slate-100 rounded-xl p-5 space-y-4">
          <div className="flex items-start justify-between gap-4">
            <div>
              <h2 className="text-sm font-semibold text-white">
                APIs, Webhooks e Chaves Gerados &amp; Testados (Apresentação Única)
              </h2>
              <p className="text-xs text-slate-300 mt-0.5">
                Guarde estas chaves agora. Cada API e Webhook gerados passaram por verificação automática de segurança e funcionamento.
              </p>
              {lastPreflight && (
                <div className={`mt-1.5 text-[11px] font-mono ${lastPreflight.ok ? 'text-emerald-300' : 'text-amber-300'}`}>
                  Pré-teste da API Principal: {lastPreflight.ok ? 'APROVADO' : 'AVISO'} · HTTP {lastPreflight.httpStatus || 'ERR'} · {lastPreflight.latencyMs} ms
                </div>
              )}
            </div>
            <button
              type="button"
              onClick={() => {
                setRevealedKeys([]);
                setLastPreflight(null);
              }}
              aria-label="Fechar cofre de chaves"
              className="text-slate-400 hover:text-white"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
          <div className="space-y-2.5">
            {revealedKeys.map((item, idx) => (
              <div
                key={idx}
                className="p-3 bg-slate-800/80 border border-slate-700 rounded-lg space-y-2 text-xs"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-medium text-white">{item.name}</span>
                    {item.apiConformity && (
                      <span className={`font-mono text-[11px] ${item.apiConformity.ok ? 'text-emerald-300' : 'text-amber-300'}`}>
                        API {item.apiConformity.ok ? 'OK' : 'AVISO'} (HTTP {item.apiConformity.httpStatus} · {item.apiConformity.latencyMs} ms)
                      </span>
                    )}
                    {item.webhookConformity && (
                      <span className={`font-mono text-[11px] ${item.webhookConformity.ok ? 'text-emerald-300' : 'text-amber-300'}`}>
                        · WH {item.webhookConformity.ok ? 'OK' : 'AVISO'} (HTTP {item.webhookConformity.httpStatus} · {item.webhookConformity.latencyMs} ms)
                      </span>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => handleCopy(item.endpointUrl)}
                      className="px-2.5 py-1 bg-slate-700 hover:bg-slate-600 rounded text-white flex items-center gap-1"
                    >
                      {copiedValue === item.endpointUrl ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
                      <span>{copiedValue === item.endpointUrl ? 'API Copiada' : 'Copiar API'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleCopy(item.webhookUrl)}
                      className="px-2.5 py-1 bg-slate-700 hover:bg-slate-600 rounded text-white flex items-center gap-1"
                    >
                      {copiedValue === item.webhookUrl ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
                      <span>{copiedValue === item.webhookUrl ? 'Webhook Copiado' : 'Copiar Webhook'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleCopy(item.plainApiKey)}
                      className="px-2.5 py-1 bg-emerald-700 hover:bg-emerald-600 rounded text-white flex items-center gap-1"
                    >
                      {copiedValue === item.plainApiKey ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                      <span>{copiedValue === item.plainApiKey ? 'Copiado' : 'Copiar Key'}</span>
                    </button>
                    {item.plainWebhookSecret && (
                      <button
                        type="button"
                        onClick={() => handleCopy(item.plainWebhookSecret!)}
                        className="px-2.5 py-1 bg-indigo-700 hover:bg-indigo-600 rounded text-white flex items-center gap-1"
                      >
                        {copiedValue === item.plainWebhookSecret ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                        <span>{copiedValue === item.plainWebhookSecret ? 'Copiado' : 'Segredo WH'}</span>
                      </button>
                    )}
                  </div>
                </div>
                <div className="grid grid-cols-1 lg:grid-cols-3 gap-2 font-mono text-[11px]">
                  <div className="text-sky-300 truncate" title={item.endpointUrl}>
                    API Base: {item.endpointUrl}
                  </div>
                  <div className="text-indigo-300 truncate" title={item.webhookUrl}>
                    Webhook: {item.webhookUrl}
                  </div>
                  <div className="text-emerald-300 truncate" title={item.plainApiKey}>
                    Key: {item.plainApiKey}
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Filter bar */}
      {primaryApis.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-xs">
            <label htmlFor="sec-filter-primary" className="text-slate-600 font-medium">
              Filtrar por API Principal:
            </label>
            <select
              id="sec-filter-primary"
              value={filterPrimary}
              onChange={(e) => setFilterPrimary(e.target.value)}
              className="px-3 py-1.5 bg-white border border-slate-300 rounded-lg text-xs"
            >
              <option value="all">Todas ({secondaryApis.length})</option>
              {primaryApis.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} ({p.secondaryCount}/10)
                </option>
              ))}
            </select>
          </div>
          <div className="flex items-center gap-2 text-xs">
            <label htmlFor="sec-sort" className="text-slate-600 font-medium">
              Ordenar:
            </label>
            <select
              id="sec-sort"
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as 'recent' | 'name' | 'primary' | 'requests' | 'status')}
              className="px-3 py-1.5 bg-white border border-slate-300 rounded-lg text-xs"
            >
              <option value="recent">Mais recentes</option>
              <option value="name">Nome (A–Z)</option>
              <option value="primary">Por API Principal</option>
              <option value="requests">Mais usadas</option>
              <option value="status">Por estado</option>
            </select>
          </div>
        </div>
      )}

      {/* List */}
      {visibleList.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-xl p-10 text-center space-y-3">
          <h2 className="text-base font-semibold text-slate-900">Sem APIs secundárias geradas</h2>
          <p className="text-sm text-slate-500 max-w-md mx-auto">
            {primaryApis.length === 0
              ? 'Primeiro registe uma API principal em "Minhas APIs".'
              : 'Clique em "Gerar APIs Secundárias" para criar de 1 a 10 endpoints independentes com chaves próprias.'}
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-4 text-xs text-slate-600 px-1">
            <span className="inline-flex items-center gap-1.5 font-medium text-emerald-800">
              <span className="w-2.5 h-2.5 rounded-sm bg-emerald-500" aria-hidden="true" />
              <span>Cópia de API criada pelo ApiGrade</span>
            </span>
            <span className="inline-flex items-center gap-1.5 font-medium text-violet-800">
              <span className="w-2.5 h-2.5 rounded-sm bg-violet-500" aria-hidden="true" />
              <span>Cópia de API vinda de outro app</span>
            </span>
            <span className="inline-flex items-center gap-1.5 text-sky-800">
              <span className="w-2.5 h-2.5 rounded-sm bg-sky-500" aria-hidden="true" />
              <span>Link de Webhook (avisos)</span>
            </span>
          </div>
        <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-sm">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-xs font-medium text-slate-500">
                  <th className="py-3 px-4">API Secundária</th>
                  <th className="py-3 px-4">Endpoint & Chave</th>
                  <th className="py-3 px-4">Eventos Subscritos</th>
                  <th className="py-3 px-4">Estado</th>
                  <th className="py-3 px-4 text-right">Uso</th>
                  <th className="py-3 px-4 text-right">Acções</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {visibleList.map((sec) => {
                  const parentApi = primaryById.get(sec.primaryApiId);
                  const parentManaged = parentApi?.isManaged ?? false;
                  const accentHex = resolveAccentHex(sec.accentColor, parentManaged, parentApi?.accentColor ?? null);
                  return (
                  <tr
                    key={sec.id}
                    className="align-top transition-colors"
                    style={{
                      backgroundColor: hexToRgba(accentHex, 0.03),
                      borderLeft: `4px solid ${accentHex}`,
                    }}
                  >
                    <td className="py-3 px-4">
                      <div className="flex items-start gap-2.5">
                        <span
                          className="w-7 h-7 rounded-lg flex items-center justify-center shrink-0 mt-0.5 text-white"
                          style={{ backgroundColor: accentHex }}
                        >
                          {parentManaged ? <Sparkles className="w-3.5 h-3.5" /> : <Globe className="w-3.5 h-3.5" />}
                        </span>
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="font-medium text-slate-900">{sec.name}</span>
                            {sec.accentColor && (
                              <span
                                className="inline-flex items-center gap-1 text-[10px] font-medium px-1.5 py-0.5 rounded-full border bg-white"
                                style={{ borderColor: hexToRgba(accentHex, 0.4), color: accentHex }}
                              >
                                <span className="w-1.5 h-1.5 rounded-full" style={{ backgroundColor: accentHex }} />
                                {getColorLabel(sec.accentColor)}
                              </span>
                            )}
                          </div>
                          <div
                            className={`text-xs font-medium mt-0.5 ${
                              parentManaged ? 'text-emerald-700' : 'text-violet-700'
                            }`}
                          >
                            {parentManaged ? 'Criada pelo ApiGrade' : 'De outro app'}
                            <span className="text-slate-300 mx-1">·</span>
                            <span className="font-normal text-slate-500">
                              {sec.primaryApiName} · {sec.rateLimitPerMin} req/min
                            </span>
                          </div>
                        </div>
                      </div>
                    </td>
                    <td className="py-3 px-4 space-y-1.5">
                      <div className="flex items-center gap-1.5">
                        <span
                          className={`text-[10px] font-bold uppercase shrink-0 ${
                            parentManaged ? 'text-emerald-700' : 'text-violet-700'
                          }`}
                        >
                          API
                        </span>
                        <code
                          className="font-mono text-xs text-slate-800 block max-w-[260px] truncate"
                          title={sec.apiBaseUrl || sec.endpointUrl}
                        >
                          {sec.apiBaseUrl || sec.endpointUrl}
                        </code>
                        <button
                          type="button"
                          onClick={() => handleCopy(sec.apiBaseUrl || sec.endpointUrl)}
                          aria-label={`Copiar URL Base da API ${sec.name}`}
                          className="text-slate-400 hover:text-[#1D4ED8] shrink-0"
                        >
                          {copiedValue === (sec.apiBaseUrl || sec.endpointUrl) ? (
                            <Check className="w-3.5 h-3.5 text-emerald-700" />
                          ) : (
                            <Copy className="w-3.5 h-3.5" />
                          )}
                        </button>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <span className="text-[10px] font-bold uppercase text-sky-700 shrink-0">WH</span>
                        <code
                          className="font-mono text-[11px] text-slate-600 block max-w-[260px] truncate"
                          title={sec.generatedWebhookUrl || sec.webhookUrl}
                        >
                          {sec.generatedWebhookUrl || sec.webhookUrl}
                        </code>
                        <button
                          type="button"
                          onClick={() => handleCopy(sec.generatedWebhookUrl || sec.webhookUrl)}
                          aria-label={`Copiar Webhook de ${sec.name}`}
                          className="text-slate-400 hover:text-[#1D4ED8] shrink-0"
                        >
                          {copiedValue === (sec.generatedWebhookUrl || sec.webhookUrl) ? (
                            <Check className="w-3.5 h-3.5 text-emerald-700" />
                          ) : (
                            <Copy className="w-3.5 h-3.5" />
                          )}
                        </button>
                      </div>
                      <div className="flex items-center gap-1.5 text-xs font-mono text-slate-500 whitespace-nowrap">
                        <KeyRound className="w-3 h-3 text-slate-400 shrink-0" />
                        <span>{sec.keyPrefix}</span>
                      </div>
                    </td>
                    <td className="py-3 px-4 text-xs text-slate-600 max-w-[200px]">
                      {sec.subscribedEvents.length > 0 ? sec.subscribedEvents.join(' · ') : 'Todos'}
                    </td>
                    <td className="py-3 px-4 text-xs font-medium whitespace-nowrap">
                      <span className={sec.status === 'active' ? 'text-emerald-700' : 'text-slate-500'}>
                        {sec.status === 'active' ? 'Activa' : 'Inactiva'}
                      </span>
                      {sec.lastTestStatus && (
                        <div className={`text-[11px] font-mono tabular-nums mt-0.5 ${sec.lastTestStatus === 'passed' ? 'text-emerald-700' : 'text-amber-700'}`}>
                          {sec.lastTestStatus === 'passed' ? `OK · HTTP ${sec.lastTestHttpStatus ?? 200}` : `Aviso · HTTP ${sec.lastTestHttpStatus ?? 0}`}
                        </div>
                      )}
                      <div className="text-[11px] font-normal text-slate-400 mt-0.5">
                        {sec.lastUsedAt ? formatDateTime(sec.lastUsedAt) : 'Sem chamadas'}
                      </div>
                    </td>
                    <td className="py-3 px-4 text-right font-mono text-xs tabular-nums whitespace-nowrap">
                      <div className="text-slate-900 font-medium">{sec.totalRequests} req</div>
                      <div className="text-slate-500">{sec.avgLatencyMs} ms</div>
                    </td>
                    <td className="py-3 px-4 text-right">
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => handleRunLiveTest(sec)}
                          className="px-2.5 py-1.5 text-xs font-medium text-[#1D4ED8] bg-blue-50 hover:bg-blue-100 rounded-md flex items-center gap-1 whitespace-nowrap"
                        >
                          <Play className="w-3 h-3" />
                          <span>Testar</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => openEditSec(sec)}
                          aria-label={`Editar nome e cor de ${sec.name}`}
                          title="Editar nome e cor"
                          className="px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-md flex items-center gap-1 whitespace-nowrap cursor-pointer"
                        >
                          <Edit3 className="w-3 h-3" />
                          <span>Cor / Nome</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => onOpenDocs(sec)}
                          className="px-2.5 py-1.5 text-xs font-medium text-slate-700 border border-slate-300 hover:bg-slate-50 rounded-md whitespace-nowrap"
                        >
                          Docs
                        </button>
                        <button
                          type="button"
                          onClick={() => handleRotateKey(sec)}
                          aria-label={`Rodar chave de ${sec.name}`}
                          title="Rodar API Key"
                          className="p-1.5 text-slate-600 hover:text-slate-900 border border-slate-300 rounded-md hover:bg-slate-50"
                        >
                          <RotateCw className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleToggleActive(sec)}
                          aria-label={`Alternar estado de ${sec.name}`}
                          title={sec.status === 'active' ? 'Desactivar' : 'Activar'}
                          className="p-1.5 text-slate-600 hover:text-slate-900 border border-slate-300 rounded-md hover:bg-slate-50"
                        >
                          <Power className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDelete(sec)}
                          aria-label={`Eliminar ${sec.name}`}
                          className="p-1.5 text-red-600 hover:text-red-800 border border-slate-300 rounded-md hover:bg-red-50"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
        </div>
      )}

      {/* Modal: Edit Secondary API Name & Color */}
      {editingSec && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="edit-sec-modal-title"
        >
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-md overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
              <h2 id="edit-sec-modal-title" className="text-sm font-semibold text-slate-900">
                Editar Nome e Cor — API Secundária
              </h2>
              <button type="button" onClick={() => setEditingSec(null)} aria-label="Fechar">
                <X className="w-4 h-4 text-slate-400 hover:text-slate-700" />
              </button>
            </div>
            <form onSubmit={handleSaveEditSec} className="p-5 space-y-4">
              {editError && (
                <div role="alert" className="p-3 bg-red-50 border border-red-200 rounded-lg text-xs text-red-800">
                  {editError}
                </div>
              )}
              <div>
                <label htmlFor="edit-sec-name" className="block text-xs font-medium text-slate-700 mb-1">
                  Nome de identificação
                </label>
                <input
                  id="edit-sec-name"
                  type="text"
                  required
                  value={editName}
                  onChange={(e) => setEditName(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>
              <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg">
                <ColorPicker
                  value={editColor}
                  onChange={setEditColor}
                  defaultHex={
                    primaryById.get(editingSec.primaryApiId)?.isManaged
                      ? DEFAULT_MANAGED_COLOR
                      : DEFAULT_EXTERNAL_COLOR
                  }
                />
              </div>
              <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setEditingSec(null)}
                  className="px-3.5 py-2 text-xs font-medium text-slate-700 border border-slate-300 rounded-lg"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={editSaving}
                  className="px-4 py-2 text-xs font-medium text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-lg"
                >
                  {editSaving ? 'A guardar...' : 'Guardar alterações'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Live Secondary Gateway Test Result */}
      {testingSec && (
        <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">
                Teste em Tempo Real — {testingSec.name}
              </h2>
              <p className="text-xs font-mono text-slate-500">{testingSec.endpointUrl}</p>
            </div>
            <button
              type="button"
              onClick={() => setTestingSec(null)}
              aria-label="Fechar resultado do teste"
              className="text-slate-400 hover:text-slate-700"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
          {testRunning ? (
            <p className="text-xs text-slate-600">
              A encaminhar pedido autenticado através do Gateway ApiGrade para a API principal...
            </p>
          ) : testResponse ? (
            <div className="space-y-2">
              <div className="flex items-center gap-4 text-xs font-mono">
                <span className={testResponse.status >= 200 && testResponse.status < 300 ? 'text-emerald-700 font-semibold' : 'text-red-700 font-semibold'}>
                  HTTP {testResponse.status}
                </span>
                <span className="text-slate-500 tabular-nums">{testResponse.latencyMs} ms</span>
                <span className="text-slate-500">Credenciais originais ocultas no servidor</span>
              </div>
              {testResponse.error && <p className="text-xs text-red-700">{testResponse.error}</p>}
              <pre className="p-3 bg-[#0F172A] text-slate-100 rounded-lg text-xs font-mono overflow-x-auto max-h-56">
                {testResponse.body || '(Sem corpo de resposta)'}
              </pre>
            </div>
          ) : null}
        </div>
      )}

      {/* Generator Modal (1 to 10 Secondary APIs) */}
      {generatorOpen && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="gen-sec-title"
        >
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-lg overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
              <h2 id="gen-sec-title" className="text-base font-semibold text-slate-900">
                Gerar APIs Secundárias Independentes
              </h2>
              <button
                type="button"
                onClick={() => setGeneratorOpen(false)}
                aria-label="Fechar gerador"
                className="text-slate-400 hover:text-slate-700"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleGenerate} className="p-6 space-y-4">
              {genError && (
                <div role="alert" className="p-3 bg-red-50 border border-red-200 rounded-lg text-xs text-red-800">
                  {genError}
                </div>
              )}

              <div>
                <label htmlFor="gen-primary" className="block text-xs font-medium text-slate-700 mb-1">
                  API Principal de Origem *
                </label>
                <select
                  id="gen-primary"
                  required
                  value={selectedPrimaryId}
                  onChange={(e) => {
                    setSelectedPrimaryId(e.target.value);
                    const found = primaryApis.find((p) => p.id === e.target.value);
                    if (found) setNamePrefix(found.name);
                  }}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                >
                  {primaryApis.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} ({p.secondaryCount}/10 usadas)
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label htmlFor="gen-count" className="block text-xs font-medium text-slate-700 mb-1">
                    Quantidade (1 a 10)
                  </label>
                  <input
                    id="gen-count"
                    type="number"
                    min={1}
                    max={10}
                    required
                    value={count}
                    onChange={(e) => setCount(Math.max(1, Math.min(10, Number(e.target.value) || 1)))}
                    className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label htmlFor="gen-rate" className="block text-xs font-medium text-slate-700 mb-1">
                    Rate Limit (req/min)
                  </label>
                  <input
                    id="gen-rate"
                    type="number"
                    min={10}
                    max={10000}
                    value={rateLimitPerMin}
                    onChange={(e) => setRateLimitPerMin(Number(e.target.value) || 120)}
                    className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
                  />
                </div>
              </div>

              <div>
                <label htmlFor="gen-prefix" className="block text-xs font-medium text-slate-700 mb-1">
                  Prefixo de Nome / Endpoint
                </label>
                <input
                  id="gen-prefix"
                  type="text"
                  value={namePrefix}
                  onChange={(e) => setNamePrefix(e.target.value)}
                  placeholder="Ex: Pagamentos"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>

              <div>
                <span className="block text-xs font-medium text-slate-700 mb-1.5">
                  Eventos que estas APIs secundárias devem receber
                </span>
                <div className="grid grid-cols-2 gap-1.5 max-h-36 overflow-y-auto p-2.5 bg-slate-50 border border-slate-200 rounded-lg">
                  {events.map((ev) => (
                    <label key={ev} className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={selectedEvents.includes(ev)}
                        onChange={() => toggleEvent(ev)}
                        className="accent-[#1D4ED8]"
                      />
                      <span className="font-mono truncate">{ev}</span>
                    </label>
                  ))}
                </div>
              </div>

              <label className="flex items-start gap-2.5 p-3 bg-slate-50 border border-slate-200 rounded-lg text-xs cursor-pointer">
                <input
                  type="checkbox"
                  checked={alsoCreateWebhooks}
                  onChange={(e) => setAlsoCreateWebhooks(e.target.checked)}
                  className="mt-0.5 accent-[#1D4ED8]"
                />
                <span>
                  <strong className="font-semibold text-slate-900">Gerar também 1 Webhook HMAC activo por API</strong>
                  <span className="block text-[11px] text-slate-500 mt-0.5">
                    Cada API secundária fica pareada a um Webhook testado automaticamente antes e depois da geração.
                  </span>
                </span>
              </label>

              <div className="flex items-center justify-end gap-2.5 pt-2 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => setGeneratorOpen(false)}
                  className="px-4 py-2 text-xs font-medium text-slate-700 border border-slate-300 rounded-lg"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={generating}
                  className="px-4 py-2 text-xs font-medium text-white bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:opacity-60 rounded-lg"
                >
                  {generating
                    ? 'A pré-testar e gerar...'
                    : alsoCreateWebhooks
                      ? `Gerar ${count} API(s) + ${count} Webhook(s)`
                      : `Gerar ${count} API(s) Secundária(s)`}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
