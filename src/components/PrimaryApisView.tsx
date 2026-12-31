import React, { useState } from 'react';
import {
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  Edit3,
  Globe,
  KeyRound,
  Layers,
  Pause,
  Play,
  Plus,
  RefreshCw,
  Search,
  Send,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import type {
  ConformityTestReport,
  EndpointInspectionResult,
  HttpMethod,
  PrimaryApiPublic,
  PrimaryAuthType,
  WorkspaceBaseUrls,
} from '../shared/types';
import { apiRequest, ApiError, copyToClipboard, formatDateTime } from '../lib/apiClient';
import { GeneratedBaseUrlsBar } from './GeneratedBaseUrlsBar';
import { SectionGuideBanner, TermHelp } from './GlossaryAndHelp';
import {
  ColorPicker,
  DEFAULT_EXTERNAL_COLOR,
  DEFAULT_MANAGED_COLOR,
  getColorLabel,
  hexToRgba,
  resolveAccentHex,
} from '../lib/colorPalette';

interface PrimaryApisViewProps {
  primaryApis: PrimaryApiPublic[];
  baseUrls?: WorkspaceBaseUrls;
  events: string[];
  onRefresh: () => Promise<void>;
  onOpenGenerator: (primary: PrimaryApiPublic) => void;
  onOpenGlossary?: () => void;
  onNavigate?: (tab: string) => void;
}

const ALL_METHODS: HttpMethod[] = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS', 'PROPFIND', 'PROPPATCH', 'MKCOL', 'COPY', 'MOVE', 'LOCK', 'UNLOCK', 'SEARCH', 'REPORT', 'PURGE'];

export const PrimaryApisView: React.FC<PrimaryApisViewProps> = ({
  primaryApis,
  baseUrls,
  events,
  onRefresh,
  onOpenGenerator,
  onOpenGlossary,
  onNavigate,
}) => {
  const [integrationTab, setIntegrationTab] = useState<'apis' | 'mcp' | 'other'>('apis');
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'suspended'>('all');
  const [originFilter, setOriginFilter] = useState<'all' | 'managed' | 'external'>('all');
  const [sortBy, setSortBy] = useState<'recent' | 'name' | 'origin' | 'copies' | 'requests'>('recent');
  const [modalOpen, setModalOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [showAdvanced, setShowAdvanced] = useState(false);

  // Form state
  const [createMode, setCreateMode] = useState<'external' | 'managed'>('external');
  const [name, setName] = useState('');
  const [accentColor, setAccentColor] = useState<string | null>(null);
  const [description, setDescription] = useState('');
  const [baseUrl, setBaseUrl] = useState('');
  const [authType, setAuthType] = useState<PrimaryAuthType>('api_key');
  const [authHeaderName, setAuthHeaderName] = useState('X-API-Key');
  const [secret, setSecret] = useState('');
  const [webhookSigningSecret, setWebhookSigningSecret] = useState('');
  const [customHeadersText, setCustomHeadersText] = useState('{\n  "Accept": "application/json"\n}');
  const [allowedMethods, setAllowedMethods] = useState<HttpMethod[]>(['GET', 'POST']);
  const [defaultPayload, setDefaultPayload] = useState('');
  const [pollingEnabled, setPollingEnabled] = useState(false);
  const [pollingIntervalSec, setPollingIntervalSec] = useState(60);
  const [pollingEventName, setPollingEventName] = useState('data.updated');

  // Probe & Auto-discovery state
  const [probing, setProbing] = useState(false);
  const [discovering, setDiscovering] = useState(false);
  const [discoveryResult, setDiscoveryResult] = useState<EndpointInspectionResult | null>(null);
  const [probeResult, setProbeResult] = useState<{
    ok: boolean;
    httpStatus: number;
    latencyMs: number;
    bodyPreview: string;
    error?: string;
  } | null>(null);
  const [createdManagedReveal, setCreatedManagedReveal] = useState<{
    name: string;
    baseUrl: string;
    rawPrimaryKey: string;
    conformity: ConformityTestReport | null;
  } | null>(null);
  const [generateApiSecret, setGenerateApiSecret] = useState(false);
  const [generateWebhookSecret, setGenerateWebhookSecret] = useState(false);
  const [generatingSecretsId, setGeneratingSecretsId] = useState<string | null>(null);
  const [generatedSecretsReveal, setGeneratedSecretsReveal] = useState<{
    name: string;
    baseUrl?: string;
    plainApiSecret?: string;
    plainWebhookSecret?: string;
  } | null>(null);

  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [actionMessage, setActionMessage] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [pollingId, setPollingId] = useState<string | null>(null);
  const [testingApiId, setTestingApiId] = useState<string | null>(null);
  const [testingAllApis, setTestingAllApis] = useState(false);
  const [batchApiResults, setBatchApiResults] = useState<{
    total: number;
    passed: number;
    failed: number;
    skipped: number;
    results: Array<{
      id: string;
      name: string;
      isManaged: boolean;
      ok: boolean;
      skipped: boolean;
      httpStatus: number;
      latencyMs: number;
      dispatchedCount: number;
      error?: string;
    }>;
  } | null>(null);
  const [mcpLoading, setMcpLoading] = useState(false);
  const [mcpError, setMcpError] = useState<string | null>(null);
  const [mcpData, setMcpData] = useState<{
    serverUrl: string;
    protocolVersion: string;
    activeApisCount: number;
    activeWebhooksCount: number;
    tools: Array<{ name: string; description: string; sourceType: string; sourceId: string }>;
    mcpClientConfig: Record<string, unknown>;
  } | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  const openCreateModal = (initialMode: 'external' | 'managed' = 'external') => {
    setEditingId(null);
    setCreateMode(initialMode);
    setShowAdvanced(false);
    setName('');
    setAccentColor(null);
    setDescription('');
    setBaseUrl('');
    setAuthType('api_key');
    setAuthHeaderName('X-API-Key');
    setSecret('');
    setWebhookSigningSecret('');
    setGenerateApiSecret(false);
    setGenerateWebhookSecret(false);
    setCustomHeadersText('{\n  "Accept": "application/json"\n}');
    setAllowedMethods(['GET', 'POST', 'PUT', 'PATCH', 'DELETE']);
    setDefaultPayload('');
    setPollingEnabled(false);
    setPollingIntervalSec(60);
    setPollingEventName(events[0] || 'data.updated');
    setProbeResult(null);
    setDiscoveryResult(null);
    setFormError(null);
    setModalOpen(true);
  };

  const editingApi = editingId ? primaryApis.find((p) => p.id === editingId) ?? null : null;

  const openEditModal = (api: PrimaryApiPublic) => {
    setEditingId(api.id);
    setShowAdvanced(Boolean(api.pollingEnabled || api.webhookSecretNeedsReentry));
    setName(api.name);
    setAccentColor(api.accentColor ?? null);
    setDescription(api.description);
    setBaseUrl(api.baseUrl);
    setAuthType(api.authType);
    setAuthHeaderName(api.authHeaderName || 'X-API-Key');
    setSecret('');
    setWebhookSigningSecret('');
    setGenerateApiSecret(false);
    setGenerateWebhookSecret(false);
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

  const handleDiscoverApi = async () => {
    setFormError(null);
    setDiscoveryResult(null);
    setActionMessage(null);
    if (!baseUrl.trim()) {
      setFormError('Introduza primeiro o URL da API.');
      return;
    }
    setDiscovering(true);
    try {
      const result = await apiRequest<EndpointInspectionResult>('/api/discover/inspect', {
        method: 'POST',
        body: { url: baseUrl.trim() },
      });
      setDiscoveryResult(result);
      const normalizedUrl = result.normalizedUrl || baseUrl.trim();
      setBaseUrl(normalizedUrl);
      const sourceUrl = new URL(normalizedUrl);
      const sourceSlug = `${sourceUrl.hostname.replace(/^www\\./i, '').split('.').slice(0, -1).join('-') || sourceUrl.hostname.replace(/[^a-z0-9]+/gi, '-')}${sourceUrl.pathname.split('/').filter(Boolean).length ? '-' + sourceUrl.pathname.split('/').filter(Boolean).join('-') : ''}`
        .toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '').slice(0, 48) || 'external-api';
      const suggestedName = result.suggestedName || sourceUrl.hostname;
      setName(suggestedName);
      const detected = result.methods.filter((m): m is HttpMethod => ALL_METHODS.includes(m as HttpMethod));
      const methods = detected.length ? detected : (['GET'] as HttpMethod[]);
      setAllowedMethods(methods);
      const detectedAuth = result.auth === 'bearer' || result.auth === 'basic' || result.auth === 'api_key' || result.auth === 'none'
        ? result.auth
        : 'none';
      const requiresSourceCredentials = result.authRequired;
      setAuthType(detectedAuth);
      if (result.authHeaderName) setAuthHeaderName(result.authHeaderName);
      if (result.suggestedEvents.length > 0) setPollingEventName(result.suggestedEvents[0]);

      // Detect is a one-click provisioning action: create the source, polling fallback,
      // one gateway API and its inbound webhook. Reuse an existing source to avoid duplicates.
      const existing = primaryApis.find((api) => {
        try { return !api.isManaged && new URL(api.baseUrl).toString().replace(/\/$/, '') === new URL(normalizedUrl).toString().replace(/\/$/, ''); }
        catch { return false; }
      });
      let primary = existing;
      let primaryWebhookSecret: string | undefined;
      if (!primary) {
        const created = await apiRequest<{
          primaryApi: PrimaryApiPublic;
          plainWebhookSecret?: string;
          conformityTest?: ConformityTestReport;
        }>('/api/primary-apis', {
          method: 'POST',
          body: {
            mode: 'external',
            name: suggestedName,
            description: `Integração automática da origem ${sourceUrl.hostname}`,
            baseUrl: normalizedUrl,
            authType: detectedAuth,
            authHeaderName: result.authHeaderName || authHeaderName,
            customHeaders: parseCustomHeaders() || { Accept: 'application/json' },
            allowedMethods: methods,
            endpoints: (result.detectedEndpoints || []).slice(0, 20),
            pollingEnabled: !requiresSourceCredentials,
            pollingIntervalSec: 60,
            pollingEventName: result.suggestedEvents[0] || 'data.updated',
            generateWebhookSecret: true,
            autoProvision: true,
          },
        });
        primary = created.primaryApi;
        primaryWebhookSecret = created.plainWebhookSecret;
      }
      if (!primary) throw new Error('A origem foi detectada, mas não foi possível obter a integração principal.');

      let generatedApiKey: string | undefined;
      let generatedWebhookSecret: string | undefined;
      let secondaryCreated = false;
      if (primary.secondaryCount === 0) {
        const generated = await apiRequest<{
          created: Array<{
            secondaryApi: { name: string; apiBaseUrl?: string };
            plainApiKey: string;
            plainWebhookSecret?: string;
            apiConformity: ConformityTestReport;
            webhookConformity?: ConformityTestReport;
          }>;
        }>(`/api/primary-apis/${primary.id}/generate-secondary`, {
          method: 'POST',
          body: {
            count: 1,
            namePrefix: sourceSlug,
            subscribedEvents: ['*'],
            alsoCreateWebhooks: true,
            autoProvision: true,
          },
        });
        const first = generated.created[0];
        generatedApiKey = first?.plainApiKey;
        generatedWebhookSecret = first?.plainWebhookSecret;
        secondaryCreated = Boolean(first);
      }

      if (generatedApiKey || generatedWebhookSecret || primaryWebhookSecret) {
        setGeneratedSecretsReveal({
          name: suggestedName,
          baseUrl: primary.baseUrl,
          plainApiSecret: generatedApiKey,
          plainWebhookSecret: generatedWebhookSecret || primaryWebhookSecret,
        });
      }
      setPollingEnabled(!requiresSourceCredentials);
      setPollingIntervalSec(60);
      setModalOpen(false);
      await onRefresh();
      setActionMessage(
        requiresSourceCredentials
          ? `Integração ${sourceSlug} criada com API e webhook. A origem exige autenticação; o polling ficará em espera até serem fornecidas credenciais válidas.`
          : existing
            ? `Integração ${sourceSlug} reutilizada. ${secondaryCreated ? 'API e webhook criados automaticamente.' : 'Os recursos existentes foram preservados.'} Polling automático activo.`
            : `Integração ${sourceSlug} criada. API secundária e webhook gerados automaticamente; polling activo a cada 60 segundos.`
      );
    } catch (err) {
      setFormError(err instanceof ApiError ? err.message : err instanceof Error ? err.message : 'A detecção automática falhou. Verifique o URL e a autenticação da origem.');
      try { await onRefresh(); } catch { /* keep the original provisioning error visible */ }
    } finally {
      setDiscovering(false);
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
    const headers = createMode === 'managed' && !editingId ? {} : parseCustomHeaders();
    if (!headers) {
      setFormError('Headers personalizados devem ser um objecto JSON válido.');
      return;
    }
    setSaving(true);
    try {
      const body = {
        mode: editingId ? undefined : createMode,
        name: name.trim(),
        accentColor,
        description: description.trim(),
        baseUrl: createMode === 'managed' && !editingId ? undefined : baseUrl.trim(),
        authType,
        authHeaderName,
        secret: secret.trim() || undefined,
        webhookSigningSecret: webhookSigningSecret.trim() || undefined,
        generateApiSecret: !editingId && createMode === 'external' ? generateApiSecret : undefined,
        generateWebhookSecret: !editingId && createMode === 'external' ? generateWebhookSecret : undefined,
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
        const res = await apiRequest<{
          primaryApi: PrimaryApiPublic;
          rawPrimaryKey?: string;
          plainApiSecret?: string;
          plainWebhookSecret?: string;
          conformityTest?: ConformityTestReport;
        }>('/api/primary-apis', {
          method: 'POST',
          body,
        });
        if (res.rawPrimaryKey) {
          setCreatedManagedReveal({
            name: res.primaryApi.name,
            baseUrl: res.primaryApi.baseUrl,
            rawPrimaryKey: res.rawPrimaryKey,
            conformity: res.conformityTest ?? null,
          });
        }
        if (res.plainApiSecret || res.plainWebhookSecret) {
          setGeneratedSecretsReveal({
            name: res.primaryApi.name,
            baseUrl: res.primaryApi.baseUrl,
            plainApiSecret: res.plainApiSecret,
            plainWebhookSecret: res.plainWebhookSecret,
          });
        }
        const testNote = res.conformityTest
          ? res.conformityTest.ok
            ? ` Teste imediato OK (HTTP ${res.conformityTest.httpStatus} em ${res.conformityTest.latencyMs} ms).`
            : ` Aviso no teste rápido: HTTP ${res.conformityTest.httpStatus || 'sem resposta'} (${res.conformityTest.error || 'verifique o destino'}).`
          : '';
        setActionMessage(`API principal "${res.primaryApi.name}" pronta.${testNote}`);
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

  const handleTestSavedApi = async (api: PrimaryApiPublic) => {
    setTestingApiId(api.id);
    setActionMessage(null);
    try {
      const res = await apiRequest<{
        ok: boolean;
        probe: { ok: boolean; method: string; httpStatus: number; latencyMs: number; bodyPreview: string; error?: string };
        dispatchedCount: number;
      }>(`/api/primary-apis/${api.id}/test`, {
        method: 'POST',
        body: { emitTestEvent: true },
      });
      const whNote =
        res.dispatchedCount > 0
          ? ` · Evento "api.test" enviado para ${res.dispatchedCount} webhook(s).`
          : ' · Sem webhooks subscritos para receber "api.test" (crie um ou subscreva "*").';
      if (res.ok) {
        setActionMessage(
          `Teste da API "${api.name}" concluído OK (${res.probe.method} · HTTP ${res.probe.httpStatus} · ${res.probe.latencyMs}ms)${whNote}`
        );
      } else {
        setActionMessage(
          `Teste da API "${api.name}" falhou: ${res.probe.error || `HTTP ${res.probe.httpStatus}`}${whNote}`
        );
      }
      await onRefresh();
    } catch (err) {
      setActionMessage(err instanceof ApiError ? err.message : 'Erro ao testar a API.');
    } finally {
      setTestingApiId(null);
    }
  };

  const handleTestAllApis = async () => {
    setTestingAllApis(true);
    setActionMessage(null);
    setBatchApiResults(null);
    try {
      const res = await apiRequest<{
        total: number;
        passed: number;
        failed: number;
        skipped: number;
        results: Array<{
          id: string;
          name: string;
          isManaged: boolean;
          ok: boolean;
          skipped: boolean;
          httpStatus: number;
          latencyMs: number;
          dispatchedCount: number;
          error?: string;
        }>;
      }>('/api/primary-apis/test-all', {
        method: 'POST',
        body: { emitTestEvent: true },
      });
      setBatchApiResults(res);
      setActionMessage(
        `Teste de todas as APIs concluído: ${res.passed} OK · ${res.failed} falha(s) · ${res.skipped} pausada(s) (de ${res.total}).`
      );
      await onRefresh();
    } catch (err) {
      setActionMessage(err instanceof ApiError ? err.message : 'Erro ao testar todas as APIs.');
    } finally {
      setTestingAllApis(false);
    }
  };

  const loadMcpConfig = async () => {
    setMcpLoading(true);
    setMcpError(null);
    try {
      const res = await apiRequest<{
        serverUrl: string;
        protocolVersion: string;
        activeApisCount: number;
        activeWebhooksCount: number;
        tools: Array<{ name: string; description: string; sourceType: string; sourceId: string }>;
        mcpClientConfig: Record<string, unknown>;
      }>('/api/mcp/config');
      setMcpData(res);
    } catch (err) {
      setMcpError(err instanceof ApiError ? err.message : 'Não foi possível carregar a configuração MCP.');
    } finally {
      setMcpLoading(false);
    }
  };

  const handleManualRefresh = async () => {
    setRefreshing(true);
    try {
      await onRefresh();
      if (integrationTab === 'mcp') await loadMcpConfig();
      setActionMessage(`Lista de APIs e integrações actualizada às ${new Date().toLocaleTimeString()}.`);
    } catch (err) {
      setActionMessage(err instanceof ApiError ? err.message : 'Não foi possível actualizar os dados.');
    } finally {
      setRefreshing(false);
    }
  };

  const handleGenerateSecretsForApi = async (api: PrimaryApiPublic) => {
    setGeneratingSecretsId(api.id);
    setActionMessage(null);
    try {
      const res = await apiRequest<{
        primaryApi: PrimaryApiPublic;
        plainApiSecret?: string;
        plainWebhookSecret?: string;
      }>(`/api/primary-apis/${api.id}/generate-secrets`, {
        method: 'POST',
        body: { generateApiSecret: true, generateWebhookSecret: true },
      });
      setGeneratedSecretsReveal({
        name: res.primaryApi.name,
        baseUrl: res.primaryApi.baseUrl,
        plainApiSecret: res.plainApiSecret,
        plainWebhookSecret: res.plainWebhookSecret,
      });
      setActionMessage(`Novos secrets gerados para "${res.primaryApi.name}". Copie e guarde-os agora.`);
      await onRefresh();
    } catch (err) {
      setActionMessage(err instanceof ApiError ? err.message : 'Erro ao gerar secrets para a API.');
    } finally {
      setGeneratingSecretsId(null);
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

  const filtered = primaryApis
    .filter((api) => {
      if (statusFilter !== 'all' && api.status !== statusFilter) return false;
      if (originFilter === 'managed' && !api.isManaged) return false;
      if (originFilter === 'external' && api.isManaged) return false;
      if (!search.trim()) return true;
      const q = search.toLowerCase();
      return api.name.toLowerCase().includes(q) || api.baseUrl.toLowerCase().includes(q);
    })
    .sort((a, b) => {
      if (sortBy === 'name') return a.name.localeCompare(b.name);
      if (sortBy === 'origin') return Number(Boolean(b.isManaged)) - Number(Boolean(a.isManaged));
      if (sortBy === 'copies') return b.secondaryCount - a.secondaryCount;
      if (sortBy === 'requests') return b.totalRequests - a.totalRequests;
      return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
    });

  const managedCount = primaryApis.filter((a) => a.isManaged).length;
  const externalCount = primaryApis.filter((a) => !a.isManaged).length;

  const toggleMethod = (m: HttpMethod) => {
    setAllowedMethods((prev) =>
      prev.includes(m) ? (prev.length > 1 ? prev.filter((x) => x !== m) : prev) : [...prev, m]
    );
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-slate-900">
            Minhas APIs &amp; Integrações
            <TermHelp termKey="primary-api" />
          </h1>
          <p className="text-sm text-slate-600 mt-0.5">
            Tudo num só lugar: APIs <strong className="text-emerald-700">verdes</strong> (criadas no ApiGrade), <strong className="text-violet-700">roxas</strong> (de outros apps), <strong>MCP</strong> e outras formas de integração.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {integrationTab === 'apis' && (
            <button
              type="button"
              onClick={handleTestAllApis}
              disabled={testingAllApis || primaryApis.length === 0}
              title="Testar todas as APIs activas duma só vez e enviar evento api.test"
              className="px-3.5 py-2 text-xs font-medium text-sky-900 bg-sky-50 border border-sky-300 hover:bg-sky-100 disabled:opacity-50 rounded-lg transition-colors flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
            >
              <Play className={`w-3.5 h-3.5 ${testingAllApis ? 'animate-pulse' : ''}`} />
              <span>{testingAllApis ? 'A testar todas...' : `Testar Todas (${primaryApis.filter((a) => a.status === 'active').length})`}</span>
            </button>
          )}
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
            onClick={() => openCreateModal('managed')}
            className="px-4 py-2 text-xs font-medium text-white bg-[#0F172A] hover:bg-slate-800 rounded-lg transition-colors flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
          >
            <Sparkles className="w-3.5 h-3.5" />
            <span>Criar API aqui</span>
          </button>
          <button
            type="button"
            onClick={() => openCreateModal('external')}
            className="px-4 py-2 text-xs font-medium text-slate-800 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg transition-colors flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
          >
            <Globe className="w-4 h-4" />
            <span>Ligar API de outro app</span>
          </button>
        </div>
      </div>

      {/* Unified Integration Method Tabs: API / MCP / Other */}
      <div className="flex flex-wrap items-center gap-1.5 p-1 bg-slate-200/70 rounded-xl w-fit">
        <button
          type="button"
          onClick={() => setIntegrationTab('apis')}
          className={`px-3.5 py-1.5 text-xs font-semibold rounded-lg transition-colors cursor-pointer ${
            integrationTab === 'apis' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          APIs (REST / HTTP) · {primaryApis.length}
        </button>
        <button
          type="button"
          onClick={() => {
            setIntegrationTab('mcp');
            if (!mcpData) void loadMcpConfig();
          }}
          className={`px-3.5 py-1.5 text-xs font-semibold rounded-lg transition-colors cursor-pointer ${
            integrationTab === 'mcp' ? 'bg-indigo-600 text-white shadow-sm' : 'text-indigo-900 hover:bg-indigo-50'
          }`}
        >
          MCP (Agentes &amp; IA)
        </button>
        <button
          type="button"
          onClick={() => setIntegrationTab('other')}
          className={`px-3.5 py-1.5 text-xs font-semibold rounded-lg transition-colors cursor-pointer ${
            integrationTab === 'other' ? 'bg-sky-600 text-white shadow-sm' : 'text-sky-900 hover:bg-sky-50'
          }`}
        >
          Outras Integrações
        </button>
      </div>

      {batchApiResults && integrationTab === 'apis' && (
        <div className="bg-white border border-sky-200 rounded-xl p-4 space-y-2.5 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-semibold text-slate-900">
              Resultado do Teste de Todas as APIs: <span className="text-emerald-700">{batchApiResults.passed} OK</span> ·{' '}
              <span className="text-red-700">{batchApiResults.failed} falha(s)</span> ·{' '}
              <span className="text-slate-500">{batchApiResults.skipped} pausada(s)</span>
            </span>
            <button
              type="button"
              onClick={() => setBatchApiResults(null)}
              aria-label="Fechar resultados do teste em lote"
              className="text-slate-500 hover:text-slate-900 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2">
            {batchApiResults.results.map((r) => (
              <div
                key={r.id}
                className={`p-2.5 rounded-lg border flex items-center justify-between gap-2 ${
                  r.skipped
                    ? 'bg-slate-50 border-slate-200 text-slate-500'
                    : r.ok
                      ? 'bg-emerald-50/70 border-emerald-200 text-emerald-900'
                      : 'bg-red-50/70 border-red-200 text-red-900'
                }`}
              >
                <span className="truncate font-medium">{r.name}</span>
                <span className="font-mono shrink-0">
                  {r.skipped
                    ? 'Pausada'
                    : r.ok
                      ? `OK · ${r.httpStatus} · ${r.latencyMs}ms${r.dispatchedCount > 0 ? ` · ${r.dispatchedCount} WH` : ''}`
                      : r.error || `HTTP ${r.httpStatus}`}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      {baseUrls && <GeneratedBaseUrlsBar baseUrls={baseUrls} />}

      {createdManagedReveal && (
        <div className="bg-[#0F172A] text-slate-100 rounded-xl p-5 space-y-2.5 text-xs">
          <div className="flex items-center justify-between gap-3">
            <span className="font-semibold text-white">
              API Gerida Criada e Testada — {createdManagedReveal.name}
            </span>
            <button type="button" onClick={() => setCreatedManagedReveal(null)} className="text-slate-400 hover:text-white">
              <X className="w-4 h-4" />
            </button>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2 bg-slate-900/70 border border-slate-800 rounded-lg px-3 py-2">
            <span className="font-mono text-sky-300 break-all">URL Base: {createdManagedReveal.baseUrl}</span>
            <button
              type="button"
              onClick={async () => {
                await copyToClipboard(createdManagedReveal.baseUrl);
                setCopiedId('managed-url');
                setTimeout(() => setCopiedId(null), 1500);
              }}
              className="text-slate-300 hover:text-white flex items-center gap-1 shrink-0"
            >
              {copiedId === 'managed-url' ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
              <span>Copiar</span>
            </button>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2 bg-slate-900/70 border border-slate-800 rounded-lg px-3 py-2">
            <span className="font-mono text-emerald-300 break-all">X-API-Key: {createdManagedReveal.rawPrimaryKey}</span>
            <button
              type="button"
              onClick={async () => {
                await copyToClipboard(createdManagedReveal.rawPrimaryKey);
                setCopiedId('managed-key');
                setTimeout(() => setCopiedId(null), 1500);
              }}
              className="text-slate-300 hover:text-white flex items-center gap-1 shrink-0"
            >
              {copiedId === 'managed-key' ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
              <span>Copiar</span>
            </button>
          </div>
        </div>
      )}

      {generatedSecretsReveal && (
        <div className="bg-[#0F172A] text-slate-100 rounded-xl p-5 space-y-2.5 text-xs">
          <div className="flex items-center justify-between gap-3">
            <div>
              <span className="font-semibold text-white">
                Secrets Gerados — {generatedSecretsReveal.name}
              </span>
              <p className="text-[11px] text-slate-400 mt-0.5">
                Mostrados apenas uma vez por segurança. Copie e guarde agora onde precisar.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setGeneratedSecretsReveal(null)}
              aria-label="Fechar secrets gerados"
              className="text-slate-400 hover:text-white"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
          {generatedSecretsReveal.baseUrl && (
            <div className="flex flex-wrap items-center justify-between gap-2 bg-slate-900/70 border border-slate-800 rounded-lg px-3 py-2">
              <span className="font-mono text-sky-300 break-all">URL Base: {generatedSecretsReveal.baseUrl}</span>
              <button
                type="button"
                onClick={async () => {
                  await copyToClipboard(generatedSecretsReveal.baseUrl!);
                  setCopiedId('gen-sec-url');
                  setTimeout(() => setCopiedId(null), 1500);
                }}
                className="text-slate-300 hover:text-white flex items-center gap-1 shrink-0"
              >
                {copiedId === 'gen-sec-url' ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                <span>Copiar</span>
              </button>
            </div>
          )}
          {generatedSecretsReveal.plainApiSecret && (
            <div className="flex flex-wrap items-center justify-between gap-2 bg-slate-900/70 border border-slate-800 rounded-lg px-3 py-2">
              <span className="font-mono text-emerald-300 break-all">
                Secret da API: {generatedSecretsReveal.plainApiSecret}
              </span>
              <button
                type="button"
                onClick={async () => {
                  await copyToClipboard(generatedSecretsReveal.plainApiSecret!);
                  setCopiedId('gen-sec-api');
                  setTimeout(() => setCopiedId(null), 1500);
                }}
                className="text-slate-300 hover:text-white flex items-center gap-1 shrink-0"
              >
                {copiedId === 'gen-sec-api' ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                <span>Copiar</span>
              </button>
            </div>
          )}
          {generatedSecretsReveal.plainWebhookSecret && (
            <div className="flex flex-wrap items-center justify-between gap-2 bg-slate-900/70 border border-slate-800 rounded-lg px-3 py-2">
              <span className="font-mono text-amber-300 break-all">
                Secret do Webhook (HMAC): {generatedSecretsReveal.plainWebhookSecret}
              </span>
              <button
                type="button"
                onClick={async () => {
                  await copyToClipboard(generatedSecretsReveal.plainWebhookSecret!);
                  setCopiedId('gen-sec-wh');
                  setTimeout(() => setCopiedId(null), 1500);
                }}
                className="text-slate-300 hover:text-white flex items-center gap-1 shrink-0"
              >
                {copiedId === 'gen-sec-wh' ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                <span>Copiar</span>
              </button>
            </div>
          )}
        </div>
      )}

      <SectionGuideBanner
        title="Como funciona o menu Inserir API?"
        description="Conecte APIs de outras aplicações (com auto-detecção de métodos, autenticação e assinaturas) ou crie uma API gerida instantânea no ApiGrade. Depois gere até 10 APIs secundárias e Webhooks."
        steps={[
          'Clique em "Conectar API de Outra App" ou "Criar API Gerida".',
          'Cole o URL Base da app externa e clique em "Detectar" para preencher métodos, segurança e eventos automaticamente.',
          'Guarde para testar automaticamente e clique em "Gerar APIs (1 a 10)" para criar endpoints secundários e webhooks.',
        ]}
        onOpenGlossary={onOpenGlossary}
      />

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

      {integrationTab === 'mcp' && (
        <div className="space-y-4">
          <div className="bg-indigo-50/70 border border-indigo-200 rounded-2xl p-5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-base font-bold text-indigo-950">Integração por MCP (Model Context Protocol)</h2>
                <p className="text-xs text-indigo-900/80 mt-0.5">
                  Ligue as suas APIs e Webhooks directamente a assistentes e agentes de IA (Claude Desktop, Cursor, Windsurf, agentes internos).
                </p>
              </div>
              <button
                type="button"
                onClick={() => void loadMcpConfig()}
                disabled={mcpLoading}
                className="px-3 py-1.5 text-xs font-medium text-indigo-900 bg-white border border-indigo-300 hover:bg-indigo-50 rounded-lg flex items-center gap-1.5 cursor-pointer"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${mcpLoading ? 'animate-spin' : ''}`} />
                <span>Actualizar MCP</span>
              </button>
            </div>
            {mcpError && (
              <div className="p-3 bg-red-50 border border-red-200 rounded-lg text-xs text-red-800">{mcpError}</div>
            )}
            {mcpData && (
              <div className="space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                  <div className="bg-white border border-indigo-200 rounded-xl p-3">
                    <div className="text-slate-500">Protocolo</div>
                    <div className="font-mono font-semibold text-indigo-900 mt-0.5">{mcpData.protocolVersion}</div>
                  </div>
                  <div className="bg-white border border-indigo-200 rounded-xl p-3">
                    <div className="text-slate-500">APIs Activas Expostas</div>
                    <div className="font-mono font-semibold text-emerald-700 mt-0.5">{mcpData.activeApisCount}</div>
                  </div>
                  <div className="bg-white border border-indigo-200 rounded-xl p-3">
                    <div className="text-slate-500">Ferramentas Geradas</div>
                    <div className="font-mono font-semibold text-slate-900 mt-0.5">{mcpData.tools.length}</div>
                  </div>
                </div>
                <div className="bg-[#0F172A] text-slate-100 rounded-xl p-4 space-y-2 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-indigo-300">Configuração JSON para Cliente MCP (sem secrets expostos)</span>
                    <button
                      type="button"
                      onClick={async () => {
                        await copyToClipboard(JSON.stringify(mcpData.mcpClientConfig, null, 2));
                        setCopiedId('mcp-json');
                        setTimeout(() => setCopiedId(null), 1500);
                      }}
                      className="text-slate-300 hover:text-white flex items-center gap-1 cursor-pointer"
                    >
                      {copiedId === 'mcp-json' ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                      <span>{copiedId === 'mcp-json' ? 'Copiado' : 'Copiar JSON'}</span>
                    </button>
                  </div>
                  <pre className="font-mono text-[11px] overflow-x-auto whitespace-pre-wrap text-slate-200">
                    {JSON.stringify(mcpData.mcpClientConfig, null, 2)}
                  </pre>
                </div>
                <div className="space-y-2">
                  <h3 className="text-xs font-semibold text-slate-800">Ferramentas MCP Disponíveis ({mcpData.tools.length})</h3>
                  {mcpData.tools.length === 0 ? (
                    <div className="p-4 bg-white border border-slate-200 rounded-xl text-xs text-slate-500">
                      Crie ou active uma API ou Webhook primeiro para gerar ferramentas MCP automaticamente.
                    </div>
                  ) : (
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                      {mcpData.tools.map((tool) => (
                        <div key={`${tool.sourceType}:${tool.sourceId}`} className="bg-white border border-slate-200 rounded-xl p-3 text-xs space-y-1">
                          <div className="font-mono font-semibold text-indigo-800 break-all">{tool.name}</div>
                          <div className="text-slate-600">{tool.description}</div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {integrationTab === 'other' && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="bg-white border border-sky-200 rounded-2xl p-5 space-y-3">
            <div className="text-sm font-semibold text-sky-950">Webhooks Directos (HMAC-SHA256)</div>
            <p className="text-xs text-slate-600">
              Receba ou envie avisos em tempo real com verificação de assinatura, idempotência e janela anti-replay de 5 minutos.
            </p>
            {onNavigate && (
              <button
                type="button"
                onClick={() => onNavigate('webhooks')}
                className="px-3.5 py-1.5 text-xs font-medium text-white bg-[#0F172A] hover:bg-slate-800 rounded-lg cursor-pointer"
              >
                Abrir Webhooks
              </button>
            )}
          </div>
          <div className="bg-white border border-violet-200 rounded-2xl p-5 space-y-3">
            <div className="text-sm font-semibold text-violet-950">APIs Externas (GraphQL / SOAP / XML / REST)</div>
            <p className="text-xs text-slate-600">
              Adicione qualquer serviço externo HTTP/HTTPS com auto-detecção de métodos, autenticação Bearer/Basic/API Key e cabeçalhos personalizados.
            </p>
            <button
              type="button"
              onClick={() => openCreateModal('external')}
              className="px-3.5 py-1.5 text-xs font-medium text-white bg-[#0F172A] hover:bg-slate-800 rounded-lg cursor-pointer"
            >
              Ligar App Externo
            </button>
          </div>
          <div className="bg-white border border-emerald-200 rounded-2xl p-5 space-y-3">
            <div className="text-sm font-semibold text-emerald-950">Polling Automático (Sem Webhooks)</div>
            <p className="text-xs text-slate-600">
              Para apps antigos que não enviam webhooks, o ApiGrade consulta a API periodicamente e dispara eventos reais quando detecta mudanças.
            </p>
            <button
              type="button"
              onClick={() => setIntegrationTab('apis')}
              className="px-3.5 py-1.5 text-xs font-medium text-white bg-[#0F172A] hover:bg-slate-800 rounded-lg cursor-pointer"
            >
              Configurar nas APIs
            </button>
          </div>
          <div className="bg-white border border-amber-200 rounded-2xl p-5 space-y-3">
            <div className="text-sm font-semibold text-amber-950">SDKs, cURL &amp; Chaves Secundárias</div>
            <p className="text-xs text-slate-600">
              Gere até 10 cópias seguras por API com exemplos prontos em cURL, Node.js, Python e Go sem nunca expor o secret principal.
            </p>
            {onNavigate && (
              <button
                type="button"
                onClick={() => onNavigate('docs')}
                className="px-3.5 py-1.5 text-xs font-medium text-white bg-[#0F172A] hover:bg-slate-800 rounded-lg cursor-pointer"
              >
                Abrir Guia &amp; Exemplos
              </button>
            )}
          </div>
        </div>
      )}

      {integrationTab === 'apis' && (
      <>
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
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1 p-1 bg-slate-200/70 rounded-lg">
            <button
              type="button"
              onClick={() => setOriginFilter('all')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                originFilter === 'all' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Todas ({primaryApis.length})
            </button>
            <button
              type="button"
              onClick={() => setOriginFilter('managed')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                originFilter === 'managed' ? 'bg-emerald-600 text-white shadow-sm' : 'text-emerald-800 hover:bg-emerald-50'
              }`}
            >
              Criadas aqui ({managedCount})
            </button>
            <button
              type="button"
              onClick={() => setOriginFilter('external')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                originFilter === 'external' ? 'bg-violet-600 text-white shadow-sm' : 'text-violet-800 hover:bg-violet-50'
              }`}
            >
              Outros apps ({externalCount})
            </button>
          </div>
          <div className="flex items-center gap-1 p-1 bg-slate-200/70 rounded-lg">
            {(['all', 'active', 'suspended'] as const).map((st) => (
              <button
                key={st}
                type="button"
                onClick={() => setStatusFilter(st)}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                  statusFilter === st ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {st === 'all' ? 'Todos' : st === 'active' ? 'Ligadas' : 'Pausadas'}
              </button>
            ))}
          </div>
          <select
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value as 'recent' | 'name' | 'origin' | 'copies' | 'requests')}
            aria-label="Ordenar APIs principais"
            className="px-3 py-1.5 text-xs bg-white border border-slate-300 rounded-lg text-slate-700"
          >
            <option value="recent">Ordenar: Mais recentes</option>
            <option value="name">Ordenar: Nome (A–Z)</option>
            <option value="origin">Ordenar: Origem (ApiGrade primeiro)</option>
            <option value="copies">Ordenar: Mais cópias</option>
            <option value="requests">Ordenar: Mais pedidos</option>
          </select>
        </div>
      </div>

      {/* Primary APIs List */}
      {filtered.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-xl p-10 text-center space-y-3">
          <h2 className="text-base font-semibold text-slate-900">Nenhuma API inserida ainda</h2>
          <p className="text-sm text-slate-500 max-w-md mx-auto">
            Comece por inserir o endereço (URL Base) da sua primeira API. Se não tiver API Key, basta deixar esse campo em branco.
          </p>
          <div className="pt-2">
            <button
              type="button"
              onClick={() => openCreateModal('external')}
              className="px-4 py-2 text-xs font-medium text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-lg"
            >
              Inserir Primeira API
            </button>
          </div>
        </div>
      ) : (
        <div className="space-y-4">
          {filtered.map((api) => {
            const accentHex = resolveAccentHex(api.accentColor, Boolean(api.isManaged));
            return (
            <div
              key={api.id}
              className="rounded-2xl p-5 space-y-4 border transition-colors"
              style={{
                backgroundColor: hexToRgba(accentHex, 0.045),
                borderColor: hexToRgba(accentHex, 0.35),
                borderLeftWidth: '4px',
                borderLeftColor: accentHex,
              }}
            >
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div className="flex items-start gap-3 min-w-0 flex-1">
                  <div
                    className="w-10 h-10 rounded-xl flex items-center justify-center shrink-0 mt-0.5 text-white"
                    style={{ backgroundColor: accentHex }}
                  >
                    {api.isManaged ? <Sparkles className="w-4 h-4" /> : <Globe className="w-4 h-4" />}
                  </div>
                  <div className="space-y-1 min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <h2 className="text-base font-semibold text-slate-900">{api.name}</h2>
                      <span
                        className="inline-flex items-center gap-1 text-[11px] font-medium px-2 py-0.5 rounded-full border bg-white"
                        style={{
                          borderColor: hexToRgba(accentHex, 0.4),
                          color: accentHex,
                        }}
                      >
                        <span
                          className="w-2 h-2 rounded-full"
                          style={{ backgroundColor: accentHex }}
                          aria-hidden="true"
                        />
                        <span>{api.accentColor ? getColorLabel(api.accentColor) : api.isManaged ? 'ApiGrade' : 'Outro app'}</span>
                      </span>
                      <span className="text-slate-300" aria-hidden="true">·</span>
                      <span
                        className={`text-xs font-semibold ${
                          api.isManaged ? 'text-emerald-800' : 'text-violet-800'
                        }`}
                      >
                        {api.isManaged ? 'Criada pelo ApiGrade' : 'Adicionada de outro app'}
                      </span>
                      <span className="text-slate-300" aria-hidden="true">·</span>
                      <span
                        className={`text-xs font-medium ${
                          api.status === 'active' ? 'text-emerald-700' : 'text-amber-700'
                        }`}
                      >
                        {api.status === 'active' ? 'Ligada' : 'Pausada'}
                      </span>
                      <span className="text-slate-300" aria-hidden="true">·</span>
                      <span className="text-xs font-mono text-slate-600 tabular-nums">
                        {api.secondaryCount}/10 cópias geradas
                      </span>
                    {api.lastTestStatus && (
                      <>
                        <span className="text-slate-300" aria-hidden="true">·</span>
                        <span
                          className={`text-xs font-mono font-medium tabular-nums ${
                            api.lastTestStatus === 'passed'
                              ? 'text-emerald-700'
                              : api.lastTestStatus === 'warning'
                                ? 'text-amber-700'
                                : 'text-red-700'
                          }`}
                        >
                          {api.lastTestStatus === 'passed'
                            ? `Testada OK · HTTP ${api.lastTestHttpStatus ?? 200} · ${api.lastTestLatencyMs ?? 0} ms`
                            : api.lastTestStatus === 'warning'
                              ? `Aviso · HTTP ${api.lastTestHttpStatus ?? 0}`
                              : `Falha no teste`}
                        </span>
                      </>
                    )}
                  </div>
                  <div className="flex items-center gap-2 text-xs">
                    <span className="text-slate-500 shrink-0">URL Base:</span>
                    <code className="font-mono text-slate-700 break-all">{api.baseUrl}</code>
                  </div>
                    {api.description && <p className="text-xs text-slate-500">{api.description}</p>}
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => onOpenGenerator(api)}
                    disabled={api.secondaryCount >= 10}
                    className="px-3.5 py-2 text-xs font-medium text-white bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:opacity-50 rounded-lg transition-colors flex items-center gap-1.5 whitespace-nowrap"
                  >
                    <Layers className="w-3.5 h-3.5" />
                    <span>Gerar APIs (1 a 10)</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleTestSavedApi(api)}
                    disabled={testingApiId === api.id || api.status !== 'active'}
                    title="Testar comunicação real com esta API e enviar evento de teste aos webhooks subscritos"
                    className="px-3 py-2 text-xs font-medium text-sky-900 bg-sky-50 border border-sky-300 hover:bg-sky-100 disabled:opacity-50 rounded-lg flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
                  >
                    <Play className={`w-3.5 h-3.5 ${testingApiId === api.id ? 'animate-pulse' : ''}`} />
                    <span>{testingApiId === api.id ? 'A testar...' : 'Testar API'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleRunPolling(api)}
                    disabled={pollingId === api.id}
                    title="Consultar esta API agora e reencaminhar novidades como evento"
                    className="px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${pollingId === api.id ? 'animate-spin' : ''}`} />
                    <span>Verificar Novidades</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleGenerateSecretsForApi(api)}
                    disabled={generatingSecretsId === api.id}
                    title="Gerar opcionalmente um novo Secret da API e Secret do Webhook (HMAC)"
                    className="px-3 py-2 text-xs font-medium text-amber-900 bg-amber-50 border border-amber-300 hover:bg-amber-100 disabled:opacity-50 rounded-lg flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
                  >
                    <KeyRound className="w-3.5 h-3.5" />
                    <span>{generatingSecretsId === api.id ? 'A gerar...' : 'Gerar Secrets'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => openEditModal(api)}
                    aria-label={`Editar nome e cor de ${api.name}`}
                    className="px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
                  >
                    <Edit3 className="w-3.5 h-3.5" />
                    <span>Nome e Cor</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleToggleStatus(api)}
                    aria-label={api.status === 'active' ? `Pausar ${api.name}` : `Activar ${api.name}`}
                    className="p-2 text-slate-600 hover:text-slate-900 bg-white border border-slate-300 rounded-lg hover:bg-slate-50"
                  >
                    {api.status === 'active' ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDelete(api)}
                    aria-label={`Eliminar ${api.name}`}
                    className="p-2 text-red-600 hover:text-red-800 bg-white border border-slate-300 rounded-lg hover:bg-red-50"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>

              {(api.secretNeedsReentry || api.webhookSecretNeedsReentry) && (
                <div
                  role="status"
                  className="p-3 bg-amber-50 border border-amber-200 rounded-lg flex flex-wrap items-center justify-between gap-3 text-xs text-amber-950"
                >
                  <div className="flex items-start gap-2 min-w-0">
                    <KeyRound className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
                    <div>
                      <span className="font-semibold">Credenciais precisam de actualização segura: </span>
                      <span>
                        {api.secretNeedsReentry && api.webhookSecretNeedsReentry
                          ? 'reintroduza o token de acesso e o segredo HMAC de webhook.'
                          : api.secretNeedsReentry
                            ? 'reintroduza a chave/token de acesso desta API.'
                            : 'reintroduza o segredo HMAC de webhook desta API.'}{' '}
                        O identificador, as APIs secundárias, slugs e chaves existentes serão preservados.
                      </span>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => openEditModal(api)}
                    className="px-3 py-1.5 text-xs font-medium bg-[#0F172A] hover:bg-slate-800 text-white rounded-md shrink-0 cursor-pointer"
                  >
                    Actualizar Credenciais
                  </button>
                </div>
              )}

              <div className="pt-3 border-t border-slate-100 grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
                <div>
                  <span className="text-slate-500">Chave de Acesso (API Key): </span>
                  <span className="font-mono text-slate-800">
                    {api.authType === 'none' ? 'Sem chave (pública)' : `${api.authType} (${api.maskedSecretHint})`}
                  </span>
                </div>
                <div>
                  <span className="text-slate-500">Pedidos aceites: </span>
                  <span className="font-mono text-slate-800">{api.allowedMethods.join(', ')}</span>
                </div>
                <div>
                  <span className="text-slate-500">Verificação automática: </span>
                  <span className="text-slate-800">
                    {api.pollingEnabled
                      ? `Activa (${api.pollingIntervalSec}s · ${api.pollingEventName})`
                      : 'Manual'}
                    {api.lastPolledAt ? ` · Última: ${formatDateTime(api.lastPolledAt)}` : ''}
                  </span>
                </div>
              </div>

              <div className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2 bg-slate-50 px-3 py-2 rounded-lg border border-slate-200 text-xs">
                  <div className="min-w-0 truncate">
                    <span className="text-slate-500 mr-1.5">URL Base da API Gerada (Gateway):</span>
                    <code className="font-mono text-slate-900 ml-1">{api.gatewayApiBaseUrl}</code>
                  </div>
                  <button
                    type="button"
                    onClick={async () => {
                      await copyToClipboard(api.gatewayApiBaseUrl);
                      setCopiedId(`api-${api.id}`);
                      setTimeout(() => setCopiedId(null), 1500);
                    }}
                    className="text-[#1D4ED8] hover:text-[#1E40AF] font-medium flex items-center gap-1 shrink-0"
                  >
                    {copiedId === `api-${api.id}` ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                    <span>{copiedId === `api-${api.id}` ? 'Copiado' : 'Copiar URL Base API'}</span>
                  </button>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 bg-slate-50 px-3 py-2 rounded-lg border border-slate-200 text-xs">
                  <div className="min-w-0 truncate">
                    <span className="text-slate-500 mr-1.5">
                      URL do Webhook Gerado (para receber eventos desta API):
                      <TermHelp termKey="webhook-inbound" />
                    </span>
                    <code className="font-mono text-slate-800 ml-1">{api.inboundWebhookUrl}</code>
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
                    <span>{copiedId === api.id ? 'Copiado' : 'Copiar Webhook'}</span>
                  </button>
                </div>
              </div>
            </div>
            );
          })}
        </div>
      )}
      </>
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
                {editingId ? 'Editar API Original' : 'Inserir Nova API'}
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

              {!editingId && (
                <div className="grid grid-cols-2 gap-1 p-1 bg-slate-100 rounded-lg">
                  <button
                    type="button"
                    onClick={() => {
                      setCreateMode('external');
                      setFormError(null);
                    }}
                    className={`py-2 px-3 text-xs font-medium rounded-md transition-colors ${
                      createMode === 'external' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Conectar API Externa (Outra App)
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setCreateMode('managed');
                      setFormError(null);
                    }}
                    className={`py-2 px-3 text-xs font-medium rounded-md transition-colors ${
                      createMode === 'managed' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Criar API Gerida pelo ApiGrade
                  </button>
                </div>
              )}

              {!editingId && createMode === 'managed' && (
                <div className="p-3.5 rounded-lg bg-blue-50 border border-blue-200 text-xs text-slate-800 leading-relaxed">
                  O ApiGrade cria automaticamente um URL Base activo (<code className="font-mono">/managed/sua-api</code>), gera a chave <code className="font-mono">X-API-Key</code> encriptada, armazena registos JSON reais e executa um teste funcional imediato.
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className={!editingId && createMode === 'managed' ? 'sm:col-span-2' : ''}>
                  <label htmlFor="pri-name" className="block text-xs font-medium text-slate-700 mb-1">
                    Nome para identificar esta API *
                  </label>
                  <input
                    id="pri-name"
                    type="text"
                    required
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="Ex: Pagamentos da Loja"
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]"
                  />
                </div>
                {(editingId || createMode === 'external') && (
                  <div>
                    <label htmlFor="pri-auth-type" className="block text-xs font-medium text-slate-700 mb-1">
                      Como esta API autentica? (Opcional)
                      <TermHelp termKey="api-key" />
                    </label>
                    <select
                      id="pri-auth-type"
                      value={authType}
                      onChange={(e) => setAuthType(e.target.value as PrimaryAuthType)}
                      className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]"
                    >
                      <option value="api_key">API Key — Chave simples (Opcional)</option>
                      <option value="none">Sem chave (API pública)</option>
                      <option value="bearer">Bearer Token (Token de autorização)</option>
                      <option value="basic">Utilizador e Senha (Basic Auth)</option>
                      <option value="custom_header">Cabeçalho Personalizado</option>
                    </select>
                  </div>
                )}
              </div>

              <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-lg">
                <ColorPicker
                  value={accentColor}
                  onChange={setAccentColor}
                  defaultHex={
                    editingApi
                      ? editingApi.isManaged
                        ? DEFAULT_MANAGED_COLOR
                        : DEFAULT_EXTERNAL_COLOR
                      : createMode === 'managed'
                        ? DEFAULT_MANAGED_COLOR
                        : DEFAULT_EXTERNAL_COLOR
                  }
                  label="Cor de identificação desta API (opcional)"
                />
              </div>

              {(editingId || createMode === 'external') && (
                <div>
                  <label htmlFor="pri-url" className="block text-xs font-medium text-slate-700 mb-1">
                    URL Base da API (Endereço HTTPS) *
                    <TermHelp termKey="base-url" />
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
                      onClick={handleDiscoverApi}
                      disabled={discovering}
                      className="px-3 py-2 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 border border-slate-300 rounded-lg whitespace-nowrap shrink-0"
                    >
                      {discovering ? 'A detectar...' : 'Detectar Tudo'}
                    </button>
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
                    Clique em &quot;Detectar Tudo&quot; para identificar métodos, autenticação, assinaturas, limites e campos JSON automaticamente.
                  </p>
                </div>
              )}

              {discoveryResult && (
                <div className="p-3.5 rounded-lg border border-blue-200 bg-blue-50/70 text-[11px] text-slate-800 space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2 font-semibold text-slate-900">
                    <span>Auto-Detecção Concluída · HTTP {discoveryResult.httpStatus || 'sem resposta'}</span>
                    <span className="font-mono tabular-nums text-slate-600">{discoveryResult.latencyMs} ms</span>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                    <div>Métodos: <code className="font-mono">{discoveryResult.methods.join(', ')}</code></div>
                    <div>Segurança: <code className="font-mono">{discoveryResult.auth.toUpperCase()} ({discoveryResult.authHeaderName})</code></div>
                    {discoveryResult.signatureHeaderName && (
                      <div>Assinatura: <code className="font-mono">{discoveryResult.signatureHeaderName}</code></div>
                    )}
                    {discoveryResult.rateLimit && (
                      <div>Rate Limit: <code className="font-mono">{discoveryResult.rateLimit.limit || '—'} (restantes: {discoveryResult.rateLimit.remaining || '—'})</code></div>
                    )}
                    {discoveryResult.detectedFields.length > 0 && (
                      <div className="sm:col-span-2">Campos JSON: <code className="font-mono">{discoveryResult.detectedFields.slice(0, 8).join(', ')}</code></div>
                    )}
                  </div>
                  {discoveryResult.conformityChecks.length > 0 && (
                    <ul className="pt-1.5 border-t border-blue-200/70 space-y-1">
                      {discoveryResult.conformityChecks.map((chk, idx) => (
                        <li key={idx} className="flex items-start gap-1.5">
                          <span className={chk.ok ? 'text-emerald-700 font-bold' : 'text-amber-700 font-bold'}>{chk.ok ? '✓' : '!'}</span>
                          <span><strong className="font-medium">{chk.label}:</strong> {chk.detail}</span>
                        </li>
                      ))}
                    </ul>
                  )}
                  {discoveryResult.warning && <div className="text-amber-800">{discoveryResult.warning}</div>}
                </div>
              )}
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

              {(editingId || createMode === 'external') && authType !== 'none' && (
                <div className="p-4 bg-slate-50 border border-slate-200 rounded-lg space-y-3">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div className={authType === 'bearer' || authType === 'basic' ? 'sm:col-span-2' : ''}>
                      <label htmlFor="pri-secret" className="block text-xs font-medium text-slate-700 mb-1">
                        API Key / Chave de Acesso <span className="text-slate-400 font-normal">(Opcional)</span>
                        {editingApi?.secretNeedsReentry && (
                          <span className="ml-2 text-amber-700 font-semibold">Reintrodução recomendada</span>
                        )}
                      </label>
                      <input
                        id="pri-secret"
                        type="password"
                        value={secret}
                        onChange={(e) => setSecret(e.target.value)}
                        placeholder={
                          editingApi?.secretNeedsReentry
                            ? 'Introduza novamente o Bearer Token / API Key para cifragem permanente'
                            : editingId
                              ? 'Deixe em branco para manter a chave actual'
                              : 'Opcional: cole aqui a sua API Key se a API exigir'
                        }
                        className="w-full px-3 py-2 text-sm font-mono bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]"
                      />
                    </div>
                    {(authType === 'api_key' || authType === 'custom_header') && (
                      <div>
                        <label htmlFor="pri-auth-header" className="block text-xs font-medium text-slate-700 mb-1">
                          Nome do Cabeçalho da Chave
                        </label>
                        <input
                          id="pri-auth-header"
                          type="text"
                          value={authHeaderName}
                          onChange={(e) => setAuthHeaderName(e.target.value)}
                          placeholder="X-API-Key"
                          className="w-full px-3 py-2 text-sm font-mono bg-white border border-slate-300 rounded-lg"
                        />
                      </div>
                    )}
                  </div>
                  <p className="text-[11px] text-slate-500">
                    Deixe vazio se a API for aberta. Se preencher, a chave fica protegida no servidor e nunca é revelada às outras aplicações.
                  </p>
                </div>
              )}

              {!editingId && createMode === 'external' && (
                <div className="p-4 bg-violet-50/70 border border-violet-200 rounded-lg space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <div className="text-xs font-semibold text-violet-950">
                        Secrets de segurança <span className="font-normal text-violet-700">(Opcional)</span>
                      </div>
                      <p className="text-[11px] text-violet-800 mt-0.5">
                        Pode deixar desligado ou gerar já um Secret da API e um Secret do Webhook (HMAC) para proteger esta ligação.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        const bothOn = generateApiSecret && generateWebhookSecret;
                        setGenerateApiSecret(!bothOn);
                        setGenerateWebhookSecret(!bothOn);
                      }}
                      className={`px-3 py-1.5 text-xs font-semibold rounded-lg flex items-center gap-1.5 cursor-pointer transition-colors ${
                        generateApiSecret && generateWebhookSecret
                          ? 'bg-emerald-600 hover:bg-emerald-700 text-white'
                          : 'bg-amber-500 hover:bg-amber-600 text-white'
                      }`}
                    >
                      <KeyRound className="w-3.5 h-3.5" />
                      <span>
                        {generateApiSecret && generateWebhookSecret ? 'Secrets seleccionados ✓' : 'Gerar Secrets'}
                      </span>
                    </button>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
                    <label className="flex items-start gap-2 bg-white border border-violet-200 rounded-lg px-3 py-2 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={generateApiSecret}
                        onChange={(e) => setGenerateApiSecret(e.target.checked)}
                        className="mt-0.5 accent-violet-600"
                      />
                      <span>
                        <span className="font-medium text-slate-900 block">Secret da API</span>
                        <span className="text-[11px] text-slate-500 font-mono">ag_api_... (mostrado ao guardar)</span>
                      </span>
                    </label>
                    <label className="flex items-start gap-2 bg-white border border-violet-200 rounded-lg px-3 py-2 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={generateWebhookSecret}
                        onChange={(e) => setGenerateWebhookSecret(e.target.checked)}
                        className="mt-0.5 accent-violet-600"
                      />
                      <span>
                        <span className="font-medium text-slate-900 block">Secret do Webhook (HMAC)</span>
                        <span className="text-[11px] text-slate-500 font-mono">whsec_... (mostrado ao guardar)</span>
                      </span>
                    </label>
                  </div>
                  {(generateApiSecret || generateWebhookSecret) && (
                    <p className="text-[11px] text-emerald-800 font-medium">
                      Ao guardar esta API, os secrets seleccionados serão criados em segurança e mostrados uma única vez para copiar.
                    </p>
                  )}
                </div>
              )}

              <div>
                <label htmlFor="pri-desc" className="block text-xs font-medium text-slate-700 mb-1">
                  Descrição curta <span className="text-slate-400 font-normal">(Opcional)</span>
                </label>
                <input
                  id="pri-desc"
                  type="text"
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="Ex: Usada para sincronizar vendas entre a loja e a facturação"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>

              {/* Collapsible Advanced Settings for Power Users */}
              <div className="border border-slate-200 rounded-lg overflow-hidden">
                <button
                  type="button"
                  onClick={() => setShowAdvanced((v) => !v)}
                  aria-expanded={showAdvanced}
                  className="w-full px-4 py-2.5 bg-slate-50 hover:bg-slate-100 text-xs font-medium text-slate-700 flex items-center justify-between"
                >
                  <span>Configurações Avançadas (Opcional — Métodos, Cabeçalhos e Verificação Automática)</span>
                  {showAdvanced ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
                </button>

                {showAdvanced && (
                  <div className="p-4 space-y-4 border-t border-slate-200">
                    <div>
                      <span className="block text-xs font-medium text-slate-700 mb-1.5">
                        Tipos de pedidos permitidos (Métodos HTTP)
                      </span>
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
                          Cabeçalhos extras (formato JSON)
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
                          Senha HMAC para Webhooks recebidos (opcional)
                          <TermHelp termKey="hmac" />
                          {editingApi?.webhookSecretNeedsReentry && (
                            <span className="ml-2 text-amber-700 font-semibold">Reintrodução recomendada</span>
                          )}
                        </label>
                        <input
                          id="pri-wh-secret"
                          type="password"
                          value={webhookSigningSecret}
                          onChange={(e) => setWebhookSigningSecret(e.target.value)}
                          placeholder={
                            editingApi?.webhookSecretNeedsReentry
                              ? 'Introduza novamente o segredo HMAC (ex: whsec_...)'
                              : editingId
                                ? 'Deixe em branco para manter o segredo HMAC actual'
                                : 'whsec_...'
                          }
                          className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
                        />
                        <p className="text-[11px] text-slate-500 mt-1">
                          Se receber webhooks de outro portal (ex.: MoMenu / paguei.ao), cole aqui o segredo exacto configurado nesse portal para evitar HTTP 401.
                        </p>
                      </div>
                    </div>

                    {/* Polling Configuration */}
                    <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-lg space-y-3">
                      <div className="flex items-center justify-between gap-3">
                        <div>
                          <div className="text-xs font-semibold text-slate-900">
                            Verificação Automática (Polling)
                            <TermHelp termKey="polling" />
                          </div>
                          <p className="text-[11px] text-slate-500">
                            Se esta API não envia avisos sozinha, o ApiGrade consulta-a de tempos em tempos e reencaminha novidades.
                          </p>
                        </div>
                        <input
                          id="pri-polling-toggle"
                          type="checkbox"
                          checked={pollingEnabled}
                          onChange={(e) => setPollingEnabled(e.target.checked)}
                          aria-label="Activar verificação automática (polling)"
                          className="w-4 h-4 accent-[#1D4ED8]"
                        />
                      </div>
                      {pollingEnabled && (
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 border-t border-slate-200">
                          <div>
                            <label htmlFor="pri-poll-int" className="block text-xs font-medium text-slate-700 mb-1">
                              Verificar a cada (segundos)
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
                              Nome do evento a reencaminhar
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
                  {saving ? 'A guardar...' : editingId ? 'Guardar Alterações' : 'Guardar API'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
