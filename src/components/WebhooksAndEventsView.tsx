import React, { useState } from 'react';
import {
  Bell,
  Check,
  Copy,
  Edit3,
  GitBranch,
  Globe,
  KeyRound,
  Link2,
  Play,
  Plus,
  Power,
  RefreshCw,
  Send,
  ShieldAlert,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import type {
  AlertRulePublic,
  AuditLogPublic,
  DeliveryLogPublic,
  EndpointInspectionResult,
  EventDefinitionPublic,
  HttpMethod,
  InboundWebhookAttemptPublic,
  PrimaryApiPublic,
  RequestLogPublic,
  SecondaryApiPublic,
  UserNotificationPublic,
  WebhookPublic,
  WorkspaceBaseUrls,
} from '../shared/types';
import { apiRequest, ApiError, copyToClipboard, formatDateTime } from '../lib/apiClient';
import { GeneratedBaseUrlsBar } from './GeneratedBaseUrlsBar';
import { LiveEventsPanel } from './LiveEventsPanel';
import {
  ColorPicker,
  DEFAULT_EXTERNAL_COLOR,
  DEFAULT_MANAGED_COLOR,
  getColorLabel,
  hexToRgba,
  resolveAccentHex,
} from '../lib/colorPalette';
import { useI18n } from '../lib/i18n';

function toClientWebhookSlug(input: string): string {
  const normalized = input
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 44);
  return normalized || 'webhook';
}

interface WebhooksViewProps {
  webhooks: WebhookPublic[];
  primaryApis: PrimaryApiPublic[];
  secondaryApis: SecondaryApiPublic[];
  baseUrls?: WorkspaceBaseUrls;
  events: EventDefinitionPublic[];
  inboundAttempts?: InboundWebhookAttemptPublic[];
  deliveries?: DeliveryLogPublic[];
  requestLogs?: RequestLogPublic[];
  liveMode?: boolean;
  onToggleLive?: () => void;
  lastRefreshedAt?: Date | null;
  onRefresh: () => Promise<void>;
}

export const WebhooksView: React.FC<WebhooksViewProps> = ({
  webhooks,
  primaryApis,
  secondaryApis,
  baseUrls,
  events,
  inboundAttempts = [],
  deliveries = [],
  requestLogs = [],
  liveMode = false,
  onToggleLive,
  lastRefreshedAt = null,
  onRefresh,
}) => {
  const [viewMode, setViewMode] = useState<'list' | 'live'>('list');
  const [originFilter, setOriginFilter] = useState<'all' | 'inbound' | 'outbound'>('all');
  const [whSortBy, setWhSortBy] = useState<'recent' | 'name' | 'api' | 'delivered' | 'failed'>('recent');
  const [modalOpen, setModalOpen] = useState(false);
  const [modalMode, setModalMode] = useState<'inbound' | 'outbound'>('inbound');
  const [name, setName] = useState('');
  const [accentColor, setAccentColor] = useState<string | null>(null);
  const [customSlug, setCustomSlug] = useState('');
  const [slugTouched, setSlugTouched] = useState(false);
  const [targetUrl, setTargetUrl] = useState('');
  const [primaryApiId, setPrimaryApiId] = useState('');
  const [secondaryApiId, setSecondaryApiId] = useState('');
  const [authType, setAuthType] = useState<'hmac' | 'bearer' | 'none' | 'basic' | 'api_key' | 'custom_header'>('hmac');
  const [httpMethod, setHttpMethod] = useState<HttpMethod>('POST');
  const [customHeadersText, setCustomHeadersText] = useState('{}');
  const [authSecret, setAuthSecret] = useState('');
  const [authHeaderName, setAuthHeaderName] = useState('X-API-Key');
  const [discovery, setDiscovery] = useState<EndpointInspectionResult | null>(null);
  const [discovering, setDiscovering] = useState(false);
  const [subscribedEvents, setSubscribedEvents] = useState<string[]>(['payment.created', 'payment.success']);
  const [maxRetries, setMaxRetries] = useState(3);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [revealedSecret, setRevealedSecret] = useState<{
    name: string;
    secret: string;
    brandedUrl: string;
    liveIngestUrl: string;
  } | null>(null);

  const [generatedBatch, setGeneratedBatch] = useState<{
    parentName: string;
    items: Array<{ webhook: WebhookPublic; plainSigningSecret: string }>;
  } | null>(null);

  // Variant Generator Modal State
  const [variantParent, setVariantParent] = useState<WebhookPublic | null>(null);
  const [variantCount, setVariantCount] = useState(3);
  const [variantPrefix, setVariantPrefix] = useState('');
  const [variantTargetUrlsText, setVariantTargetUrlsText] = useState('');
  const [variantAuthType, setVariantAuthType] = useState<'hmac' | 'bearer' | 'none' | 'basic' | 'api_key' | 'custom_header'>('hmac');
  const [variantGenerateSecrets, setVariantGenerateSecrets] = useState(true);
  const [variantSaving, setVariantSaving] = useState(false);
  const [variantError, setVariantError] = useState<string | null>(null);
  const [rotatingVariantId, setRotatingVariantId] = useState<string | null>(null);

  // Inline Variant Edit State
  const [editingVariantId, setEditingVariantId] = useState<string | null>(null);
  const [editVariantName, setEditVariantName] = useState('');
  const [editVariantColor, setEditVariantColor] = useState<string | null>(null);
  const [editVariantTargetUrl, setEditVariantTargetUrl] = useState('');
  const [editVariantSlug, setEditVariantSlug] = useState('');
  const [editVariantSaving, setEditVariantSaving] = useState(false);
  const [editVariantError, setEditVariantError] = useState<string | null>(null);

  // Principal Webhook Edit Name & Color Modal State
  const [editingWh, setEditingWh] = useState<WebhookPublic | null>(null);
  const [editWhName, setEditWhName] = useState('');
  const [editWhColor, setEditWhColor] = useState<string | null>(null);
  const [editWhSaving, setEditWhSaving] = useState(false);
  const [editWhError, setEditWhError] = useState<string | null>(null);

  // Signing Secret Update / Rotation Modal State
  const [secretTarget, setSecretTarget] = useState<WebhookPublic | null>(null);
  const [nextSecretValue, setNextSecretValue] = useState('');
  const [secretSaving, setSecretSaving] = useState(false);
  const [secretError, setSecretError] = useState<string | null>(null);

  const [notice, setNotice] = useState<string | null>(null);
  const [testingId, setTestingId] = useState<string | null>(null);
  const [testingAll, setTestingAll] = useState(false);
  const [batchWhResults, setBatchWhResults] = useState<{
    total: number;
    passed: number;
    failed: number;
    skipped: number;
    results: Array<{
      id: string;
      name: string;
      direction: 'inbound' | 'outbound';
      isVariant: boolean;
      ok: boolean;
      skipped: boolean;
      httpStatus: number;
      latencyMs: number;
      error?: string;
    }>;
  } | null>(null);
  const [simulatingId, setSimulatingId] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  const handleTestAllWebhooks = async () => {
    setTestingAll(true);
    setNotice(null);
    setBatchWhResults(null);
    try {
      const res = await apiRequest<{
        total: number;
        passed: number;
        failed: number;
        skipped: number;
        results: Array<{
          id: string;
          name: string;
          direction: 'inbound' | 'outbound';
          isVariant: boolean;
          ok: boolean;
          skipped: boolean;
          httpStatus: number;
          latencyMs: number;
          error?: string;
        }>;
      }>('/api/webhooks/test-all', { method: 'POST' });
      setBatchWhResults(res);
      setNotice(
        `Teste em lote concluído: ${res.passed} OK · ${res.failed} falha(s) · ${res.skipped} inactivo(s) (de ${res.total} webhook(s)/variante(s)).`
      );
      await onRefresh();
    } catch (err) {
      setNotice(err instanceof ApiError ? err.message : 'Erro ao testar todos os webhooks.');
    } finally {
      setTestingAll(false);
    }
  };

  const handleManualRefresh = async () => {
    setRefreshing(true);
    try {
      await onRefresh();
      setNotice(`Webhooks actualizados às ${new Date().toLocaleTimeString()}.`);
    } catch (err) {
      setNotice(err instanceof ApiError ? err.message : 'Não foi possível actualizar os webhooks.');
    } finally {
      setRefreshing(false);
    }
  };

  const principalWebhooks = webhooks.filter((w) => !w.parentWebhookId);
  const variantsByParent = new Map<string, WebhookPublic[]>();
  for (const wh of webhooks) {
    if (wh.parentWebhookId) {
      const list = variantsByParent.get(wh.parentWebhookId) ?? [];
      list.push(wh);
      variantsByParent.set(wh.parentWebhookId, list);
    }
  }
  for (const [, list] of variantsByParent) {
    list.sort((a, b) => (a.variantIndex ?? 99) - (b.variantIndex ?? 99));
  }

  const handleCopy = async (key: string, text: string) => {
    await copyToClipboard(text);
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(null), 1600);
  };

  const openCreateModal = (mode: 'inbound' | 'outbound') => {
    setModalMode(mode);
    setName('');
    setAccentColor(null);
    setCustomSlug('');
    setSlugTouched(false);
    setTargetUrl('');
    setPrimaryApiId('');
    setSecondaryApiId('');
    setAuthType('hmac');
    setHttpMethod('POST');
    setCustomHeadersText('{}');
    setAuthSecret('');
    setAuthHeaderName('X-API-Key');
    setDiscovery(null);
    setSubscribedEvents(['payment.created', 'payment.success']);
    setMaxRetries(3);
    setError(null);
    setModalOpen(true);
  };

  const openVariantModal = (parent: WebhookPublic) => {
    const existingCount = (variantsByParent.get(parent.id) ?? []).length;
    const remaining = Math.max(1, 10 - existingCount);
    setVariantParent(parent);
    setVariantCount(Math.min(3, remaining));
    setVariantPrefix(parent.slug || toClientWebhookSlug(parent.name));
    setVariantTargetUrlsText('');
    setVariantAuthType(parent.authType);
    setVariantGenerateSecrets(parent.authType !== 'none');
    setVariantError(null);
  };

  const handleDiscoverEndpoint = async () => {
    if (!targetUrl.trim()) {
      setError('Introduza primeiro o URL do endpoint.');
      return;
    }
    setDiscovering(true);
    setDiscovery(null);
    setError(null);
    try {
      const result = await apiRequest<EndpointInspectionResult>('/api/webhooks/discover', {
        method: 'POST',
        body: { url: targetUrl.trim() },
      });
      setDiscovery(result);
      if (result.normalizedUrl) setTargetUrl(result.normalizedUrl);
      if (result.methodsDetected) {
        if (result.methods.includes('POST')) setHttpMethod('POST');
        else if (result.methods.length) setHttpMethod(result.methods[0]);
      }
      if (result.auth === 'bearer' || result.auth === 'basic' || result.auth === 'api_key' || result.auth === 'hmac' || result.auth === 'none') {
        setAuthType(result.auth);
      }
      if (result.authHeaderName) setAuthHeaderName(result.authHeaderName);
      if (result.suggestedEvents.length > 0) {
        setSubscribedEvents(result.suggestedEvents.slice(0, 4));
      }
      if (!name.trim()) {
        setName(result.suggestedName || new URL(result.normalizedUrl).hostname);
      }
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Não foi possível detectar o endpoint.');
    } finally {
      setDiscovering(false);
    }
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    let parsedCustomHeaders: Record<string, string>;
    try {
      const parsed = JSON.parse(customHeadersText || '{}');
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed) || Object.values(parsed).some((value) => typeof value !== 'string')) {
        throw new Error('Cabeçalhos personalizados devem ser um objecto JSON com valores de texto.');
      }
      parsedCustomHeaders = parsed as Record<string, string>;
    } catch {
      setError('Cabeçalhos personalizados inválidos. Use um objecto JSON com valores de texto.');
      return;
    }
    setSaving(true);
    try {
      const resolvedSlug = (slugTouched ? customSlug : name).trim();
      const res = await apiRequest<{
        webhook: WebhookPublic;
        plainSigningSecret: string;
        automaticTest?: { ok: boolean; httpStatus: number; latencyMs: number; testedUrl: string; error?: string };
      }>('/api/webhooks', {
        method: 'POST',
        body: {
          name: name.trim(),
          accentColor,
          slug: resolvedSlug ? toClientWebhookSlug(resolvedSlug) : undefined,
          direction: modalMode,
          targetUrl: targetUrl.trim(),
          primaryApiId: primaryApiId || null,
          secondaryApiId: secondaryApiId || null,
          authType,
          signingSecret: authSecret || undefined,
          authHeaderName,
          method: httpMethod,
          customHeaders: parsedCustomHeaders,
          subscribedEvents,
          maxRetries,
        },
      });
      setRevealedSecret({
        name: res.webhook.name,
        secret: res.plainSigningSecret,
        brandedUrl: res.webhook.brandedWebhookUrl,
        liveIngestUrl: res.webhook.generatedIngestUrl,
      });
      setModalOpen(false);
      const creationMessage = modalMode === 'inbound'
        ? `URL de Webhook ApiGrade criado: ${res.webhook.brandedWebhookUrl}`
        : 'Webhook inserido com sucesso e pronto a gerar até 10 variantes.';
      setNotice(
        res.automaticTest
          ? (res.automaticTest.ok
              ? `${creationMessage} Teste automático concluído: HTTP ${res.automaticTest.httpStatus} (${res.automaticTest.latencyMs} ms).`
              : `${creationMessage} ATENÇÃO: o teste automático falhou (HTTP ${res.automaticTest.httpStatus || 'sem resposta'}). ${res.automaticTest.error || 'Verifique o URL e a configuração do endpoint.'}`)
          : creationMessage
      );
      await onRefresh();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Erro ao criar Webhook.');
    } finally {
      setSaving(false);
    }
  };

  const handleGenerateVariants = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!variantParent) return;
    setVariantError(null);
    setVariantSaving(true);
    try {
      const targetUrls = variantTargetUrlsText
        .split('\n')
        .map((line) => line.trim());

      const res = await apiRequest<{
        parentWebhook: WebhookPublic;
        created: Array<{ webhook: WebhookPublic; plainSigningSecret: string }>;
      }>(`/api/webhooks/${variantParent.id}/generate-variants`, {
        method: 'POST',
        body: {
          count: variantCount,
          prefix: toClientWebhookSlug(variantPrefix || variantParent.slug),
          authType: variantGenerateSecrets ? variantAuthType : 'none',
          generateSecrets: variantGenerateSecrets,
          subscribedEvents: variantParent.subscribedEvents,
          targetUrls,
        },
      });
      setGeneratedBatch({
        parentName: variantParent.name,
        items: res.created,
      });
      setVariantParent(null);
      setNotice(
        `Foram geradas ${res.created.length} variante(s) activas e prontas a receber eventos ligadas a "${res.parentWebhook.name}".`
      );
      await onRefresh();
    } catch (err) {
      setVariantError(err instanceof ApiError ? err.message : 'Erro ao gerar variantes de Webhook.');
    } finally {
      setVariantSaving(false);
    }
  };

  const handleSaveVariantEdit = async (variant: WebhookPublic) => {
    setEditVariantError(null);
    setEditVariantSaving(true);
    try {
      await apiRequest(`/api/webhooks/${variant.id}`, {
        method: 'PATCH',
        body: {
          name: editVariantName.trim() || variant.name,
          accentColor: editVariantColor,
          slug: toClientWebhookSlug(editVariantSlug || variant.slug),
          targetUrl: editVariantTargetUrl.trim(),
        },
      });
      setEditingVariantId(null);
      setNotice(`Variante "${editVariantName.trim() || variant.name}" actualizada com sucesso.`);
      await onRefresh();
    } catch (err) {
      setEditVariantError(err instanceof ApiError ? err.message : 'Erro ao actualizar variante.');
    } finally {
      setEditVariantSaving(false);
    }
  };

  const openEditWhModal = (wh: WebhookPublic) => {
    setEditingWh(wh);
    setEditWhName(wh.name);
    setEditWhColor(wh.accentColor ?? null);
    setEditWhError(null);
  };

  const handleSaveWhEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingWh) return;
    if (editWhName.trim().length < 2) {
      setEditWhError('O nome do Webhook deve ter pelo menos 2 caracteres.');
      return;
    }
    setEditWhSaving(true);
    setEditWhError(null);
    try {
      await apiRequest(`/api/webhooks/${editingWh.id}`, {
        method: 'PATCH',
        body: {
          name: editWhName.trim(),
          accentColor: editWhColor,
        },
      });
      setNotice(`Nome e cor de "${editWhName.trim()}" guardados com sucesso.`);
      setEditingWh(null);
      await onRefresh();
    } catch (err) {
      setEditWhError(err instanceof ApiError ? err.message : 'Erro ao actualizar nome e cor.');
    } finally {
      setEditWhSaving(false);
    }
  };

  const openSecretModal = (wh: WebhookPublic) => {
    setSecretTarget(wh);
    setNextSecretValue('');
    setSecretError(null);
  };

  const handleSaveSigningSecret = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!secretTarget) return;
    const trimmed = nextSecretValue.trim();
    if (trimmed.length < 8) {
      setSecretError('O segredo de assinatura deve ter pelo menos 8 caracteres.');
      return;
    }
    setSecretSaving(true);
    setSecretError(null);
    setNotice(null);
    try {
      await apiRequest(`/api/webhooks/${secretTarget.id}`, {
        method: 'PATCH',
        body: { signingSecret: trimmed },
      });
      setNotice(
        `Segredo de assinatura do webhook "${secretTarget.name}" actualizado e gravado com sucesso. Reenvie agora o evento de teste no provedor.`
      );
      setSecretTarget(null);
      setNextSecretValue('');
      await onRefresh();
    } catch (err) {
      setSecretError(err instanceof ApiError ? err.message : 'Erro ao actualizar o segredo de assinatura.');
    } finally {
      setSecretSaving(false);
    }
  };

  const handleRotateSigningSecret = async () => {
    if (!secretTarget) return;
    setSecretSaving(true);
    setSecretError(null);
    setNotice(null);
    try {
      const res = await apiRequest<{ webhook: WebhookPublic; plainSigningSecret?: string }>(
        `/api/webhooks/${secretTarget.id}`,
        {
          method: 'PATCH',
          body: { rotateSigningSecret: true },
        }
      );
      if (res.plainSigningSecret) {
        setRevealedSecret({
          name: `${res.webhook.name} (novo segredo)`,
          secret: res.plainSigningSecret,
          brandedUrl: res.webhook.brandedWebhookUrl,
          liveIngestUrl: res.webhook.generatedIngestUrl,
        });
      }
      setNotice(
        `Novo segredo gerado para "${res.webhook.name}". Copie-o e cole no painel do provedor externo antes de reenviar o webhook.`
      );
      setSecretTarget(null);
      setNextSecretValue('');
      await onRefresh();
    } catch (err) {
      setSecretError(err instanceof ApiError ? err.message : 'Erro ao gerar novo segredo de assinatura.');
    } finally {
      setSecretSaving(false);
    }
  };

  const handleGenerateVariantSecret = async (variant: WebhookPublic) => {
    setRotatingVariantId(variant.id);
    setNotice(null);
    try {
      const res = await apiRequest<{ webhook: WebhookPublic; plainSigningSecret?: string }>(
        `/api/webhooks/${variant.id}`,
        {
          method: 'PATCH',
          body: { rotateSigningSecret: true },
        }
      );
      if (res.plainSigningSecret) {
        setRevealedSecret({
          name: `${res.webhook.name} (secret gerado)`,
          secret: res.plainSigningSecret,
          brandedUrl: res.webhook.brandedWebhookUrl,
          liveIngestUrl: res.webhook.generatedIngestUrl,
        });
      }
      setNotice(`Novo secret gerado para a variante "${res.webhook.name}". Copie e guarde-o agora.`);
      await onRefresh();
    } catch (err) {
      setNotice(err instanceof ApiError ? err.message : 'Erro ao gerar secret para a variante.');
    } finally {
      setRotatingVariantId(null);
    }
  };

  const handleSimulateInbound = async (wh: WebhookPublic) => {
    setSimulatingId(wh.id);
    setNotice(null);
    try {
      const eventName = wh.subscribedEvents.find((e) => e !== '*') || 'payment.created';
      const res = await apiRequest<{
        received: boolean;
        eventName: string;
        liveUrl?: string;
        forwardedCount: number;
        result: { deliveries: DeliveryLogPublic[] };
      }>(`/api/webhooks/${wh.id}/simulate-inbound`, {
        method: 'POST',
        body: { eventName },
      });
      const okCount = res.result.deliveries.filter((d) => d.status === 'delivered').length;
      setNotice(
        `Evento "${res.eventName}" recebido em ${res.liveUrl || wh.brandedWebhookUrl} e replicado para ${res.forwardedCount} webhook(s) (${okCount} entregue(s) com sucesso).`
      );
      await onRefresh();
    } catch (err) {
      setNotice(err instanceof ApiError ? err.message : 'Erro ao simular evento no Webhook.');
    } finally {
      setSimulatingId(null);
    }
  };

  const handleTest = async (wh: WebhookPublic) => {
    setTestingId(wh.id);
    setNotice(null);
    try {
      const res = await apiRequest<{
        verifiedUrl?: string;
        securityCheck?: {
          authType: string;
          livenessOk?: boolean;
          dnsValidated?: boolean;
          unauthorizedRejected?: boolean;
          unauthorizedStatus?: number;
          signedAccepted?: boolean;
          signedRequestAccepted?: boolean;
          signedStatus?: number;
          latencyMs?: number;
        };
        result: { matchedWebhooks: number; deliveries: DeliveryLogPublic[] };
      }>(`/api/webhooks/${wh.id}/test`, {
        method: 'POST',
        body: { eventName: wh.subscribedEvents.find((e) => e !== '*') || 'payment.created' },
      });
      const total = res.result.deliveries.length;
      const first = res.result.deliveries[0];
      const sc = res.securityCheck;
      if (sc && sc.livenessOk !== undefined) {
        const secSummary =
          sc.authType === 'none'
            ? 'Modo aberto'
            : sc.unauthorizedRejected
            ? `Segurança ${sc.authType.toUpperCase()} validada (sem assinatura bloqueado com HTTP ${sc.unauthorizedStatus})`
            : `Segurança ${sc.authType.toUpperCase()} verificada`;
        setNotice(
          `Webhook activo testado em ${res.verifiedUrl || wh.brandedWebhookUrl} · ${secSummary} · Evento assinado aceite com HTTP ${sc.signedStatus ?? 202} (${sc.latencyMs ?? 0}ms, ${total} destino(s) processado(s)).`
        );
      } else {
        setNotice(
          first
            ? `Teste assinado enviado para ${res.verifiedUrl || wh.name} (${total} destino(s) incluindo variantes): HTTP ${first.httpStatus || 'Erro'} (${first.latencyMs}ms) — Estado: ${first.status}`
            : 'Teste executado.'
        );
      }
      await onRefresh();
    } catch (err) {
      setNotice(err instanceof ApiError ? err.message : 'Erro ao testar Webhook.');
    } finally {
      setTestingId(null);
    }
  };

  const handleToggle = async (wh: WebhookPublic) => {
    await apiRequest(`/api/webhooks/${wh.id}`, {
      method: 'PATCH',
      body: { status: wh.status === 'active' ? 'inactive' : 'active' },
    });
    await onRefresh();
  };

  const handleDelete = async (wh: WebhookPublic) => {
    await apiRequest(`/api/webhooks/${wh.id}`, { method: 'DELETE' });
    await onRefresh();
  };

  const liveWebhookOrigin = (() => {
    const envBase = (import.meta.env.VITE_API_BASE_URL as string | undefined)?.trim().replace(/\/+$/, '');
    if (envBase && /^https?:\/\//i.test(envBase)) return envBase;
    if (typeof window !== 'undefined' && window.location?.origin) {
      return window.location.origin.replace(/\/+$/, '');
    }
    return '';
  })();

  const liveWebhookHostLabel = liveWebhookOrigin
    ? `${liveWebhookOrigin.replace(/^https?:\/\//i, '')}/webhooks/`
    : '/webhooks/';

  const previewSlug = toClientWebhookSlug(slugTouched ? customSlug : name);

  const variantRemainingSlots = variantParent
    ? Math.max(0, 10 - (variantsByParent.get(variantParent.id) ?? []).length)
    : 0;

  const variantPreviewUrls = (() => {
    if (!variantParent) return [];
    const existing = variantsByParent.get(variantParent.id) ?? [];
    const used = new Set(existing.map((v) => v.variantIndex ?? 0));
    const base = toClientWebhookSlug(variantPrefix || variantParent.slug);
    const urls: string[] = [];
    let idx = 1;
    for (let i = 0; i < variantCount; i++) {
      while (used.has(idx) && idx <= 10) idx += 1;
      used.add(idx);
      urls.push(`${liveWebhookOrigin}/webhooks/${base}-${String(idx).padStart(2, '0')}`);
    }
    return urls;
  })();

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-slate-900">Webhooks (Avisos Automáticos)</h1>
          <p className="text-sm text-slate-600 mt-0.5">
            Os <strong className="text-emerald-700">verdes</strong> são gerados aqui pelo ApiGrade. Os <strong className="text-violet-700">roxos</strong> vêm de outro site ou app. Cada um pode ter até 10 variantes.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={handleTestAllWebhooks}
            disabled={testingAll || webhooks.length === 0}
            title="Testar todos os webhooks principais e variantes activos duma só vez"
            className="px-3.5 py-2 text-xs font-medium text-sky-900 bg-sky-50 border border-sky-300 hover:bg-sky-100 disabled:opacity-50 rounded-lg flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
          >
            <Send className={`w-3.5 h-3.5 ${testingAll ? 'animate-pulse' : ''}`} />
            <span>{testingAll ? 'A testar todos...' : `Testar Todos (${webhooks.filter((w) => w.status === 'active').length})`}</span>
          </button>
          <button
            type="button"
            onClick={handleManualRefresh}
            disabled={refreshing}
            className="px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 disabled:opacity-60 rounded-lg flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
            <span>{refreshing ? 'A actualizar...' : 'Actualizar'}</span>
          </button>
          <button
            type="button"
            onClick={() => openCreateModal('outbound')}
            className="px-4 py-2 text-xs font-medium text-slate-800 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
          >
            <Globe className="w-4 h-4" />
            <span>Ligar Webhook de outro app</span>
          </button>
          <button
            type="button"
            onClick={() => openCreateModal('inbound')}
            className="px-4 py-2 text-xs font-medium text-white bg-[#0F172A] hover:bg-slate-800 rounded-lg flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
          >
            <Sparkles className="w-4 h-4" />
            <span>Criar Webhook aqui</span>
          </button>
        </div>
      </div>

      {batchWhResults && (
        <div className="bg-white border border-sky-200 rounded-xl p-4 space-y-2.5 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-semibold text-slate-900">
              Resultado do Teste de Todos os Webhooks: <span className="text-emerald-700">{batchWhResults.passed} OK</span> ·{' '}
              <span className="text-red-700">{batchWhResults.failed} falha(s)</span> ·{' '}
              <span className="text-slate-500">{batchWhResults.skipped} inactivo(s)</span>
            </span>
            <button
              type="button"
              onClick={() => setBatchWhResults(null)}
              className="text-slate-500 hover:text-slate-900 cursor-pointer"
              aria-label="Fechar resultados do teste em lote"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2">
            {batchWhResults.results.map((r) => (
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
                <span className="truncate font-medium">
                  {r.name}{r.isVariant ? ' (variante)' : ''}
                </span>
                <span className="font-mono shrink-0">
                  {r.skipped ? 'Pausado' : r.ok ? `OK · ${r.httpStatus} · ${r.latencyMs}ms` : r.error || `HTTP ${r.httpStatus}`}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      {baseUrls && <GeneratedBaseUrlsBar baseUrls={baseUrls} />}

      {/* View Switcher & Organization Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-1 p-1 bg-slate-200/70 rounded-xl">
          <button
            type="button"
            onClick={() => setViewMode('list')}
            className={`px-3.5 py-1.5 text-xs font-semibold rounded-lg transition-colors cursor-pointer ${
              viewMode === 'list' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Meus Webhooks ({principalWebhooks.length})
          </button>
          <button
            type="button"
            onClick={() => setViewMode('live')}
            className={`px-3.5 py-1.5 text-xs font-semibold rounded-lg transition-colors flex items-center gap-1.5 cursor-pointer ${
              viewMode === 'live' ? 'bg-sky-600 text-white shadow-sm' : 'text-sky-900 hover:bg-sky-50'
            }`}
          >
            <span className={`w-2 h-2 rounded-full ${liveMode ? 'bg-emerald-300 animate-pulse' : 'bg-sky-400'}`} />
            <span>Eventos em Tempo Real ({inboundAttempts.length + deliveries.length})</span>
          </button>
        </div>

        {viewMode === 'list' && (
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-1 p-1 bg-slate-200/70 rounded-lg text-xs">
              <button
                type="button"
                onClick={() => setOriginFilter('all')}
                className={`px-2.5 py-1 rounded-md font-medium cursor-pointer ${
                  originFilter === 'all' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
                }`}
              >
                Todos ({principalWebhooks.length})
              </button>
              <button
                type="button"
                onClick={() => setOriginFilter('inbound')}
                className={`px-2.5 py-1 rounded-md font-medium cursor-pointer ${
                  originFilter === 'inbound' ? 'bg-emerald-600 text-white shadow-sm' : 'text-emerald-800'
                }`}
              >
                Criados aqui
              </button>
              <button
                type="button"
                onClick={() => setOriginFilter('outbound')}
                className={`px-2.5 py-1 rounded-md font-medium cursor-pointer ${
                  originFilter === 'outbound' ? 'bg-violet-600 text-white shadow-sm' : 'text-violet-800'
                }`}
              >
                Outros apps
              </button>
            </div>
            <select
              value={whSortBy}
              onChange={(e) => setWhSortBy(e.target.value as 'recent' | 'name' | 'api' | 'delivered' | 'failed')}
              aria-label="Ordenar webhooks"
              className="px-3 py-1.5 text-xs bg-white border border-slate-300 rounded-lg text-slate-700"
            >
              <option value="recent">Ordenar: Mais recentes</option>
              <option value="name">Ordenar: Nome (A–Z)</option>
              <option value="api">Ordenar: Por API ligada</option>
              <option value="delivered">Ordenar: Mais entregues</option>
              <option value="failed">Ordenar: Mais falhas</option>
            </select>
          </div>
        )}
      </div>

      {viewMode === 'live' && (
        <LiveEventsPanel
          inboundAttempts={inboundAttempts}
          deliveries={deliveries}
          requestLogs={requestLogs}
          primaryApis={primaryApis}
          secondaryApis={secondaryApis}
          webhooks={webhooks}
          liveMode={liveMode}
          onToggleLive={onToggleLive ?? (() => {})}
          onRefresh={onRefresh}
          lastRefreshedAt={lastRefreshedAt}
          defaultKind="all"
          title="Eventos de Webhooks em Tempo Real"
          subtitle="Acompanhe quem mandou, para qual webhook/API veio, data, hora e resposta em directo."
        />
      )}

      {viewMode === 'list' && (
      <>
      {/* Plain-language operational strip */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="flex items-center gap-2 text-xs font-semibold text-slate-900">
            <Globe className="w-4 h-4 text-[#1D4ED8]" />
            <span>1. URL Activo e Seguro</span>
          </div>
          <p className="text-xs text-slate-600 mt-1 leading-relaxed">
            Cada webhook recebe um endereço HTTPS real em <code className="font-mono text-slate-800">/webhooks/seu-nome</code> com validação HMAC-SHA256 e teste real de eventos.
          </p>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="flex items-center gap-2 text-xs font-semibold text-slate-900">
            <GitBranch className="w-4 h-4 text-[#1D4ED8]" />
            <span>2. Até 10 Variantes do Webhook Gerado</span>
          </div>
          <p className="text-xs text-slate-600 mt-1 leading-relaxed">
            Gere até 10 endereços variantes (<code className="font-mono text-slate-800">-01</code> a <code className="font-mono text-slate-800">-10</code>) para distribuir o mesmo evento por várias aplicações ou equipas.
          </p>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="flex items-center gap-2 text-xs font-semibold text-slate-900">
            <Link2 className="w-4 h-4 text-[#1D4ED8]" />
            <span>3. 10 Variantes no Webhook Inserido</span>
          </div>
          <p className="text-xs text-slate-600 mt-1 leading-relaxed">
            Qualquer webhook externo com domínio válido (validado por DNS) também pode gerar até 10 webhooks secundários que recebem os mesmos eventos.
          </p>
        </div>
      </div>

      {notice && (
        <div className="p-3.5 bg-blue-50 border border-blue-200 rounded-lg text-xs text-blue-900 flex items-center justify-between gap-3">
          <span>{notice}</span>
          <button type="button" onClick={() => setNotice(null)} aria-label="Fechar aviso" className="shrink-0">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {revealedSecret && (
        <div className="bg-[#0F172A] text-slate-100 rounded-xl p-5 space-y-2.5 text-xs">
          <div className="flex items-center justify-between">
            <span className="font-semibold text-white">
              Webhook Criado — {revealedSecret.name} (guarde o segredo de assinatura)
            </span>
            <button type="button" onClick={() => setRevealedSecret(null)} className="text-slate-400 hover:text-white">
              <X className="w-4 h-4" />
            </button>
          </div>
          {baseUrls && (
            <div className="flex flex-wrap items-center justify-between gap-2 bg-slate-900/70 border border-slate-800 rounded-lg px-3 py-2">
              <div className="font-mono text-indigo-300 break-all">
                URL Base da API: {baseUrls.apiBaseUrl}
              </div>
              <button
                type="button"
                onClick={() => handleCopy('rev-api-base', baseUrls.apiBaseUrl)}
                className="text-slate-300 hover:text-white flex items-center gap-1 shrink-0"
              >
                {copiedKey === 'rev-api-base' ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                <span>Copiar</span>
              </button>
            </div>
          )}
          <div className="flex flex-wrap items-center justify-between gap-2 bg-slate-900/70 border border-slate-800 rounded-lg px-3 py-2">
            <div className="font-mono text-sky-300 break-all">
              URL do Webhook Gerado: {revealedSecret.brandedUrl}
            </div>
            <button
              type="button"
              onClick={() => handleCopy('rev-branded', revealedSecret.brandedUrl)}
              className="text-slate-300 hover:text-white flex items-center gap-1 shrink-0"
            >
              {copiedKey === 'rev-branded' ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
              <span>Copiar</span>
            </button>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2 bg-slate-900/70 border border-slate-800 rounded-lg px-3 py-2">
            <div className="font-mono text-emerald-300 break-all">
              Segredo Assinatura: {revealedSecret.secret}
            </div>
            <button
              type="button"
              onClick={() => handleCopy('rev-secret', revealedSecret.secret)}
              className="text-slate-300 hover:text-white flex items-center gap-1 shrink-0"
            >
              {copiedKey === 'rev-secret' ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
              <span>Copiar</span>
            </button>
          </div>
          <div className="font-mono text-[11px] text-slate-400 break-all">
            URL Base de Webhooks: {baseUrls?.webhookReceiveBaseUrl || `${liveWebhookOrigin}/webhooks`}
          </div>
        </div>
      )}

      {generatedBatch && (
        <div className="bg-[#0F172A] text-slate-100 rounded-xl p-5 space-y-3 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <span className="font-semibold text-white">
                {generatedBatch.items.length} Variante(s) Gerada(s) — {generatedBatch.parentName}
              </span>
              <p className="text-slate-400 text-[11px] mt-0.5">
                Todos estes endereços recebem automaticamente os mesmos eventos do webhook principal. Guarde os segredos agora.
              </p>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() =>
                  handleCopy(
                    'batch-all-urls',
                    generatedBatch.items.map((item) => item.webhook.brandedWebhookUrl).join('\n')
                  )
                }
                className="px-2.5 py-1.5 bg-slate-800 hover:bg-slate-700 text-slate-100 rounded-md flex items-center gap-1.5"
              >
                {copiedKey === 'batch-all-urls' ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                <span>Copiar todos os URLs</span>
              </button>
              <button type="button" onClick={() => setGeneratedBatch(null)} className="text-slate-400 hover:text-white">
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>
          <div className="space-y-1.5 max-h-60 overflow-y-auto pr-1">
            {generatedBatch.items.map((item) => (
              <div
                key={item.webhook.id}
                className="flex flex-wrap items-center justify-between gap-2 bg-slate-900/80 border border-slate-800 rounded-lg px-3 py-2"
              >
                <div className="min-w-0">
                  <div className="font-mono text-sky-300 break-all">{item.webhook.brandedWebhookUrl}</div>
                  <div className="font-mono text-[11px] text-emerald-300 break-all">
                    {item.plainSigningSecret ? `Segredo: ${item.plainSigningSecret}` : 'Sem secret (opcional — pode gerar depois)'}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => handleCopy(`batch-${item.webhook.id}`, item.webhook.brandedWebhookUrl)}
                  className="text-slate-300 hover:text-white flex items-center gap-1 shrink-0"
                >
                  {copiedKey === `batch-${item.webhook.id}` ? (
                    <Check className="w-3.5 h-3.5 text-emerald-400" />
                  ) : (
                    <Copy className="w-3.5 h-3.5" />
                  )}
                  <span>Copiar URL</span>
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Principal Webhooks & Nested Variants List */}
      {principalWebhooks.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-xl p-10 text-center space-y-4">
          <h2 className="text-base font-semibold text-slate-900">Ainda não tem Webhooks configurados</h2>
          <p className="text-sm text-slate-500 max-w-lg mx-auto">
            Comece por gerar um URL de Webhook HTTPS válido e activo no servidor ApiGrade ou insira o webhook de uma aplicação externa (com verificação DNS). Em ambos os casos poderá criar até 10 variantes que recebem os mesmos eventos.
          </p>
          <div className="flex flex-wrap items-center justify-center gap-3">
            <button
              type="button"
              onClick={() => openCreateModal('inbound')}
              className="px-4 py-2 text-xs font-medium text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-lg flex items-center gap-1.5"
            >
              <Sparkles className="w-4 h-4" />
              <span>Gerar Primeiro URL de Webhook</span>
            </button>
            <button
              type="button"
              onClick={() => openCreateModal('outbound')}
              className="px-4 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg flex items-center gap-1.5"
            >
              <Link2 className="w-4 h-4" />
              <span>Inserir Webhook Existente</span>
            </button>
          </div>
        </div>
      ) : (
        <div className="space-y-4">
          {[...principalWebhooks]
            .filter((wh) => originFilter === 'all' || wh.direction === originFilter)
            .sort((a, b) => {
              const apiNameA = primaryApis.find((p) => p.id === a.primaryApiId)?.name ?? '';
              const apiNameB = primaryApis.find((p) => p.id === b.primaryApiId)?.name ?? '';
              if (whSortBy === 'name') return a.name.localeCompare(b.name);
              if (whSortBy === 'api') return apiNameA.localeCompare(apiNameB) || a.name.localeCompare(b.name);
              if (whSortBy === 'delivered') return b.deliveredCount - a.deliveredCount;
              if (whSortBy === 'failed') return b.failedCount - a.failedCount;
              return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
            })
            .map((wh) => {
            const childVariants = variantsByParent.get(wh.id) ?? [];
            const remaining = Math.max(0, 10 - childVariants.length);

            const isGenerated = wh.direction === 'inbound';
            const linkedPrimary = wh.primaryApiId ? primaryApis.find((p) => p.id === wh.primaryApiId) : undefined;
            const whAccent = resolveAccentHex(wh.accentColor, isGenerated, linkedPrimary?.accentColor ?? null);
            return (
              <div
                key={wh.id}
                className="rounded-2xl overflow-hidden border transition-colors"
                style={{
                  backgroundColor: hexToRgba(whAccent, 0.04),
                  borderColor: hexToRgba(whAccent, 0.35),
                  borderLeftWidth: '4px',
                  borderLeftColor: whAccent,
                }}
              >
                {/* Principal Webhook Header & Info */}
                <div className="p-5 space-y-3.5">
                  <div className="flex flex-wrap items-start justify-between gap-4">
                    <div className="flex items-start gap-3 min-w-0 flex-1">
                      <div
                        className="w-10 h-10 rounded-xl flex items-center justify-center shrink-0 mt-0.5 text-white"
                        style={{ backgroundColor: whAccent }}
                      >
                        {isGenerated ? <Sparkles className="w-4 h-4" /> : <Globe className="w-4 h-4" />}
                      </div>
                      <div className="space-y-1.5 min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <h2 className="text-sm font-semibold text-slate-900">{wh.name}</h2>
                          <span
                            className="inline-flex items-center gap-1 text-[11px] font-medium px-2 py-0.5 rounded-full border bg-white"
                            style={{ borderColor: hexToRgba(whAccent, 0.4), color: whAccent }}
                          >
                            <span className="w-2 h-2 rounded-full" style={{ backgroundColor: whAccent }} />
                            <span>{wh.accentColor ? getColorLabel(wh.accentColor) : isGenerated ? 'ApiGrade' : 'Outro app'}</span>
                          </span>
                          {linkedPrimary && (
                            <span className="inline-flex items-center gap-1 text-[11px] text-slate-600">
                              <span>API:</span>
                              <span
                                className="w-2 h-2 rounded-full"
                                style={{ backgroundColor: resolveAccentHex(linkedPrimary.accentColor, Boolean(linkedPrimary.isManaged)) }}
                              />
                              <span className="font-medium text-slate-800">{linkedPrimary.name}</span>
                            </span>
                          )}
                          {wh.lastTestStatus && <span className={wh.lastTestStatus === 'passed' ? 'text-[10px] font-semibold text-emerald-700' : 'text-[10px] font-semibold text-red-700'}>Teste: {wh.lastTestStatus === 'passed' ? 'OK' : 'FALHOU'} · HTTP {wh.lastTestHttpStatus ?? 0}</span>}
                          <span className="text-slate-300">·</span>
                          <span className={`text-xs font-semibold ${isGenerated ? 'text-emerald-800' : 'text-violet-800'}`}>
                            {isGenerated ? 'Criado pelo ApiGrade' : 'Ligado de outro app'}
                          </span>
                          <span className="text-slate-300">·</span>
                          <span
                            className={`text-xs font-medium ${
                              wh.status === 'active' ? 'text-emerald-700' : 'text-slate-500'
                            }`}
                          >
                            {wh.status === 'active' ? 'Ligado' : 'Pausado'}
                          </span>
                          <span className="text-slate-300">·</span>
                          <span className="text-xs font-mono text-slate-600 uppercase">{wh.authType}</span>
                          <span className="text-slate-300">·</span>
                          <span className="text-xs font-mono font-medium text-slate-700 tabular-nums">
                            {childVariants.length}/10 variantes
                          </span>
                        </div>

                      {wh.lastTestStatus === 'failed' && wh.lastTestError && (
                        <div className="p-2.5 bg-red-50 border border-red-200 rounded-lg text-[11px] text-red-800 leading-relaxed">
                          {wh.lastTestError}
                        </div>
                      )}

                      {/* Generated Webhook & API Base URLs */}
                      <div className="space-y-1.5">
                        <div className="flex flex-wrap items-center gap-2 bg-slate-50 border border-slate-200 rounded-lg px-3 py-2">
                          <span className="text-[11px] font-medium text-slate-500 uppercase tracking-wide shrink-0">
                            URL Webhook
                          </span>
                          <code className="font-mono text-xs text-slate-900 font-medium break-all flex-1">
                            {wh.brandedWebhookUrl}
                          </code>
                          <button
                            type="button"
                            onClick={() => handleCopy(`branded-${wh.id}`, wh.brandedWebhookUrl)}
                            className="text-xs font-medium text-[#1D4ED8] hover:text-[#1E40AF] flex items-center gap-1 shrink-0"
                          >
                            {copiedKey === `branded-${wh.id}` ? (
                              <>
                                <Check className="w-3.5 h-3.5 text-emerald-600" />
                                <span>Copiado</span>
                              </>
                            ) : (
                              <>
                                <Copy className="w-3.5 h-3.5" />
                                <span>Copiar</span>
                              </>
                            )}
                          </button>
                        </div>

                        <div className="flex flex-wrap items-center gap-2 bg-slate-50 border border-slate-200 rounded-lg px-3 py-1.5">
                          <span className="text-[11px] font-medium text-slate-500 uppercase tracking-wide shrink-0">
                            URL Base API
                          </span>
                          <code className="font-mono text-xs text-slate-700 break-all flex-1">
                            {wh.apiBaseUrl || baseUrls?.apiBaseUrl || `${liveWebhookOrigin}/v1`}
                          </code>
                          <button
                            type="button"
                            onClick={() =>
                              handleCopy(`api-base-${wh.id}`, wh.apiBaseUrl || baseUrls?.apiBaseUrl || `${liveWebhookOrigin}/v1`)
                            }
                            className="text-xs font-medium text-[#1D4ED8] hover:text-[#1E40AF] flex items-center gap-1 shrink-0"
                          >
                            {copiedKey === `api-base-${wh.id}` ? (
                              <>
                                <Check className="w-3.5 h-3.5 text-emerald-600" />
                                <span>Copiado</span>
                              </>
                            ) : (
                              <>
                                <Copy className="w-3.5 h-3.5" />
                                <span>Copiar</span>
                              </>
                            )}
                          </button>
                        </div>
                      </div>

                      {wh.targetUrl && (
                        <div className="text-xs text-slate-600 break-all">
                          Destino externo:{' '}
                          <span className="font-mono text-slate-800">{wh.targetUrl}</span>
                        </div>
                      )}

                        <div className="text-xs text-slate-500">
                          Eventos subscritos:{' '}
                          <span className="font-mono text-slate-700">{wh.subscribedEvents.join(', ')}</span>
                        </div>
                      </div>
                    </div>

                    {/* Principal Actions */}
                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => openVariantModal(wh)}
                        disabled={remaining === 0}
                        className="px-3 py-1.5 text-xs font-medium text-white bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:bg-slate-300 disabled:text-slate-600 rounded-lg flex items-center gap-1.5"
                      >
                        <GitBranch className="w-3.5 h-3.5" />
                        <span>
                          {remaining === 0 ? 'Limite 10/10' : `Gerar Variantes (${remaining} disp.)`}
                        </span>
                      </button>

                      <button
                        type="button"
                        onClick={() => handleSimulateInbound(wh)}
                        disabled={simulatingId === wh.id}
                        className="px-3 py-1.5 text-xs font-medium text-[#1D4ED8] bg-blue-50 hover:bg-blue-100 rounded-lg flex items-center gap-1.5"
                      >
                        <Play className="w-3.5 h-3.5" />
                        <span>{simulatingId === wh.id ? 'A distribuir...' : 'Simular Evento'}</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => handleTest(wh)}
                        disabled={testingId === wh.id || wh.status !== 'active'}
                        title="Enviar evento de teste real para este webhook e verificar segurança/entrega"
                        className="px-3 py-1.5 text-xs font-medium text-sky-900 bg-sky-50 border border-sky-300 hover:bg-sky-100 disabled:opacity-50 rounded-lg flex items-center gap-1.5 cursor-pointer"
                      >
                        <Send className="w-3.5 h-3.5" />
                        <span>{testingId === wh.id ? 'A enviar teste...' : 'Testar Webhook'}</span>
                      </button>

                      {wh.authType === 'hmac' && (
                        <button
                          type="button"
                          onClick={() => openSecretModal(wh)}
                          className="px-3 py-1.5 text-xs font-medium text-amber-800 bg-amber-50 border border-amber-200 hover:bg-amber-100 rounded-lg flex items-center gap-1.5 cursor-pointer"
                        >
                          <KeyRound className="w-3.5 h-3.5" />
                          <span>Gerar / Mudar Secret</span>
                        </button>
                      )}

                      <button
                        type="button"
                        onClick={() => openEditWhModal(wh)}
                        className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg flex items-center gap-1.5 cursor-pointer"
                      >
                        <Edit3 className="w-3.5 h-3.5" />
                        <span>Nome e Cor</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => handleToggle(wh)}
                        aria-label={`Alternar estado de ${wh.name}`}
                        className="p-1.5 text-slate-600 border border-slate-300 rounded-lg hover:bg-slate-50"
                      >
                        <Power className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDelete(wh)}
                        aria-label={`Eliminar ${wh.name}`}
                        className="p-1.5 text-red-600 border border-slate-300 rounded-lg hover:bg-red-50"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>

                  {/* Principal Stats & Live Endpoint */}
                  <div className="pt-3 border-t border-slate-100 flex flex-wrap items-center justify-between gap-3 text-xs text-slate-500">
                    <div className="font-mono tabular-nums">
                      {wh.deliveredCount} entregues · {wh.failedCount} falhas · Máx. {wh.maxRetries} tentativas
                    </div>
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="shrink-0">Endpoint local activo:</span>
                      <code className="font-mono text-slate-700 truncate max-w-xs sm:max-w-md">
                        {wh.generatedIngestUrl}
                      </code>
                      <button
                        type="button"
                        onClick={() => handleCopy(`live-${wh.id}`, wh.generatedIngestUrl)}
                        aria-label={`Copiar endpoint local de ${wh.name}`}
                        className="text-[#1D4ED8] shrink-0"
                      >
                        {copiedKey === `live-${wh.id}` ? (
                          <Check className="w-3.5 h-3.5 text-emerald-600" />
                        ) : (
                          <Copy className="w-3.5 h-3.5" />
                        )}
                      </button>
                    </div>
                  </div>
                </div>

                {/* Nested Variants Section */}
                <div className="bg-slate-50/80 border-t border-slate-200 px-5 py-4 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 text-xs font-semibold text-slate-800">
                      <GitBranch className="w-3.5 h-3.5 text-[#1D4ED8]" />
                      <span>
                        Variantes Ligadas ({childVariants.length}/10) — Recebem os mesmos eventos deste Webhook principal
                      </span>
                    </div>
                    {remaining > 0 && (
                      <button
                        type="button"
                        onClick={() => openVariantModal(wh)}
                        className="text-xs font-medium text-[#1D4ED8] hover:underline flex items-center gap-1"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        <span>Adicionar variantes</span>
                      </button>
                    )}
                  </div>

                  {childVariants.length === 0 ? (
                    <p className="text-xs text-slate-500">
                      Ainda sem variantes. Clique em <strong>Gerar Variantes</strong> para criar até 10 endereços ApiGrade ligados que recebem automaticamente os eventos de <strong>{wh.name}</strong>.
                    </p>
                  ) : (
                    <div className="space-y-2">
                      {childVariants.map((variant) => {
                        const isEditing = editingVariantId === variant.id;
                        const varAccent = resolveAccentHex(variant.accentColor, variant.direction === 'inbound', whAccent);
                        return (
                          <div
                            key={variant.id}
                            className="bg-white border border-slate-200 rounded-lg px-3.5 py-2.5 space-y-2"
                            style={{ borderLeft: `4px solid ${varAccent}` }}
                          >
                            <div className="flex flex-wrap items-center justify-between gap-3">
                              <div className="min-w-0 flex-1 space-y-0.5">
                                <div className="flex flex-wrap items-center gap-2 text-xs">
                                  <span
                                    className="font-mono font-semibold"
                                    style={{ color: varAccent }}
                                  >
                                    #{String(variant.variantIndex ?? 1).padStart(2, '0')}
                                  </span>
                                  <span className="font-medium text-slate-900">{variant.name}</span>
                                  {variant.accentColor && (
                                    <span
                                      className="inline-flex items-center gap-1 text-[10px] font-medium px-1.5 py-0.5 rounded-full border bg-white"
                                      style={{ borderColor: hexToRgba(varAccent, 0.4), color: varAccent }}
                                    >
                                      <span className="w-1.5 h-1.5 rounded-full" style={{ backgroundColor: varAccent }} />
                                      {getColorLabel(variant.accentColor)}
                                    </span>
                                  )}
                                  <span className="text-slate-300">·</span>
                                  <span
                                    className={`font-medium ${
                                      variant.status === 'active' ? 'text-emerald-700' : 'text-slate-500'
                                    }`}
                                  >
                                    {variant.status === 'active' ? 'Activo' : 'Inactivo'}
                                  </span>
                                  <span className="text-slate-300">·</span>
                                  <span className="font-mono text-slate-500 tabular-nums">
                                    {variant.deliveredCount} entregues · {variant.failedCount} falhas
                                  </span>
                                </div>
                                <div className="flex flex-wrap items-center gap-2 text-xs">
                                  <code className="font-mono text-slate-800 break-all">
                                    {variant.brandedWebhookUrl}
                                  </code>
                                  <button
                                    type="button"
                                    onClick={() => handleCopy(`var-${variant.id}`, variant.brandedWebhookUrl)}
                                    className="text-[#1D4ED8] hover:underline flex items-center gap-1 shrink-0"
                                  >
                                    {copiedKey === `var-${variant.id}` ? (
                                      <Check className="w-3 h-3 text-emerald-600" />
                                    ) : (
                                      <Copy className="w-3 h-3" />
                                    )}
                                    <span>{copiedKey === `var-${variant.id}` ? 'Copiado' : 'Copiar'}</span>
                                  </button>
                                </div>
                                <div className="text-[11px] text-slate-500 break-all">
                                  {variant.targetUrl ? (
                                    <>
                                      Reencaminha para:{' '}
                                      <span className="font-mono text-slate-700">{variant.targetUrl}</span>
                                    </>
                                  ) : (
                                    <span>Recebe eventos directamente no endereço ApiGrade (sem reencaminhamento externo)</span>
                                  )}
                                </div>
                              </div>

                              <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                                <button
                                  type="button"
                                  onClick={() => handleTest(variant)}
                                  disabled={testingId === variant.id || variant.status !== 'active'}
                                  title="Enviar evento de teste real para esta variante"
                                  className="px-2.5 py-1 text-xs font-medium text-sky-900 bg-sky-50 border border-sky-300 hover:bg-sky-100 disabled:opacity-50 rounded-md flex items-center gap-1 cursor-pointer"
                                >
                                  <Send className="w-3 h-3" />
                                  <span>{testingId === variant.id ? 'A testar...' : 'Testar'}</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleGenerateVariantSecret(variant)}
                                  disabled={rotatingVariantId === variant.id}
                                  title="Gerar opcionalmente um novo secret para esta variante"
                                  className="px-2.5 py-1 text-xs font-medium text-amber-900 bg-amber-50 border border-amber-300 hover:bg-amber-100 disabled:opacity-50 rounded-md flex items-center gap-1 cursor-pointer"
                                >
                                  <KeyRound className="w-3 h-3" />
                                  <span>{rotatingVariantId === variant.id ? 'A gerar...' : 'Gerar Secret'}</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    if (isEditing) {
                                      setEditingVariantId(null);
                                    } else {
                                      setEditingVariantId(variant.id);
                                      setEditVariantName(variant.name);
                                      setEditVariantColor(variant.accentColor ?? null);
                                      setEditVariantSlug(variant.slug);
                                      setEditVariantTargetUrl(variant.targetUrl || '');
                                      setEditVariantError(null);
                                    }
                                  }}
                                  className="px-2.5 py-1 text-xs font-medium text-slate-700 border border-slate-300 hover:bg-slate-50 rounded-md flex items-center gap-1"
                                >
                                  <Edit3 className="w-3 h-3" />
                                  <span>{isEditing ? 'Fechar' : 'Editar / Cor'}</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleToggle(variant)}
                                  aria-label={`Alternar estado de ${variant.name}`}
                                  className="p-1.5 text-slate-600 border border-slate-300 rounded-md hover:bg-slate-50"
                                >
                                  <Power className="w-3 h-3" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleDelete(variant)}
                                  aria-label={`Eliminar ${variant.name}`}
                                  className="p-1.5 text-red-600 border border-slate-300 rounded-md hover:bg-red-50"
                                >
                                  <Trash2 className="w-3 h-3" />
                                </button>
                              </div>
                            </div>

                            {isEditing && (
                              <div className="pt-2.5 border-t border-slate-100 space-y-2.5">
                                {editVariantError && (
                                  <div className="p-2 bg-red-50 border border-red-200 rounded text-xs text-red-700">
                                    {editVariantError}
                                  </div>
                                )}
                                <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
                                  <div>
                                    <label className="block text-[11px] font-medium text-slate-700 mb-1">
                                      Nome da variante
                                    </label>
                                    <input
                                      type="text"
                                      value={editVariantName}
                                      onChange={(e) => setEditVariantName(e.target.value)}
                                      placeholder="Ex: Loja Luanda"
                                      className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-md"
                                    />
                                  </div>
                                  <div>
                                    <label className="block text-[11px] font-medium text-slate-700 mb-1">
                                      Nome personalizado no URL ApiGrade
                                    </label>
                                    <div className="flex items-center border border-slate-300 rounded-md overflow-hidden bg-white">
                                      <span className="px-2 py-1.5 bg-slate-100 text-[11px] font-mono text-slate-500 border-r border-slate-300">
                                        /webhooks/
                                      </span>
                                      <input
                                        type="text"
                                        value={editVariantSlug}
                                        onChange={(e) => setEditVariantSlug(e.target.value)}
                                        className="flex-1 px-2 py-1.5 text-xs font-mono focus:outline-none"
                                      />
                                    </div>
                                  </div>
                                  <div>
                                    <label className="block text-[11px] font-medium text-slate-700 mb-1">
                                      URL externo de destino (HTTPS, opcional)
                                    </label>
                                    <input
                                      type="url"
                                      value={editVariantTargetUrl}
                                      onChange={(e) => setEditVariantTargetUrl(e.target.value)}
                                      placeholder="https://app.exemplo.com/webhook (vazio = só ApiGrade)"
                                      className="w-full px-2.5 py-1.5 text-xs font-mono border border-slate-300 rounded-md"
                                    />
                                  </div>
                                </div>
                                <div className="p-2.5 bg-slate-50 border border-slate-200 rounded-md">
                                  <ColorPicker
                                    value={editVariantColor}
                                    onChange={setEditVariantColor}
                                    defaultHex={whAccent}
                                    label="Cor desta variante"
                                    compact
                                  />
                                </div>
                                <div className="flex justify-end gap-2">
                                  <button
                                    type="button"
                                    onClick={() => setEditingVariantId(null)}
                                    className="px-3 py-1 text-xs text-slate-600 border border-slate-300 rounded-md"
                                  >
                                    Cancelar
                                  </button>
                                  <button
                                    type="button"
                                    disabled={editVariantSaving}
                                    onClick={() => handleSaveVariantEdit(variant)}
                                    className="px-3 py-1 text-xs font-medium text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-md"
                                  >
                                    {editVariantSaving ? 'A guardar...' : 'Guardar Variante'}
                                  </button>
                                </div>
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
      </>
      )}

      {/* Create / Generate Webhook Modal */}
      {modalOpen && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4 overflow-y-auto"
          role="dialog"
          aria-modal="true"
          aria-labelledby="wh-modal-title"
        >
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-xl overflow-hidden my-auto">
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
              <h2 id="wh-modal-title" className="text-base font-semibold text-slate-900">
                {modalMode === 'inbound' ? 'Gerar URL de Webhook ApiGrade' : 'Inserir Webhook Existente'}
              </h2>
              <button type="button" onClick={() => setModalOpen(false)} aria-label="Fechar modal">
                <X className="w-5 h-5 text-slate-400" />
              </button>
            </div>

            {/* Mode Switcher */}
            <div className="px-6 pt-4">
              <div className="grid grid-cols-2 gap-2 p-1 bg-slate-100 rounded-lg">
                <button
                  type="button"
                  onClick={() => {
                    setModalMode('inbound');
                    setError(null);
                  }}
                  className={`py-2 px-3 text-xs font-medium rounded-md transition-colors ${
                    modalMode === 'inbound'
                      ? 'bg-white text-[#1D4ED8] shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Gerar URL no ApiGrade
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setModalMode('outbound');
                    setError(null);
                  }}
                  className={`py-2 px-3 text-xs font-medium rounded-md transition-colors ${
                    modalMode === 'outbound'
                      ? 'bg-white text-[#1D4ED8] shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Inserir Webhook de App
                </button>
              </div>
            </div>

            <form onSubmit={handleCreate} className="p-6 space-y-4">
              {error && (
                <div role="alert" className="p-3 bg-red-50 border border-red-200 rounded-lg text-xs text-red-800">
                  {error}
                </div>
              )}

              <div>
                <label htmlFor="wh-name" className="block text-xs font-medium text-slate-700 mb-1">
                  Nome do Webhook *
                </label>
                <input
                  id="wh-name"
                  type="text"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder={modalMode === 'inbound' ? 'Ex: Pagamentos Loja' : 'Ex: App CRM — Notificações'}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>

              <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg">
                <ColorPicker
                  value={accentColor}
                  onChange={setAccentColor}
                  defaultHex={modalMode === 'inbound' ? DEFAULT_MANAGED_COLOR : DEFAULT_EXTERNAL_COLOR}
                  label="Cor de identificação deste Webhook (opcional)"
                />
              </div>

              <div>
                <label htmlFor="wh-slug" className="block text-xs font-medium text-slate-700 mb-1">
                  Endereço Personalizado ApiGrade (sem números aleatórios) *
                </label>
                <div className="flex items-center border border-slate-300 rounded-lg overflow-hidden bg-white focus-within:ring-2 focus-within:ring-[#1D4ED8]/20 focus-within:border-[#1D4ED8]">
                  <span className="px-3 py-2 bg-slate-100 text-xs font-mono text-slate-600 border-r border-slate-300 shrink-0 max-w-[55%] truncate" title={`${liveWebhookOrigin}/webhooks/`}>
                    {liveWebhookHostLabel}
                  </span>
                  <input
                    id="wh-slug"
                    type="text"
                    value={slugTouched ? customSlug : previewSlug}
                    onChange={(e) => {
                      setSlugTouched(true);
                      setCustomSlug(e.target.value);
                    }}
                    placeholder="pagamentos-loja"
                    className="flex-1 px-3 py-2 text-sm font-mono text-slate-900 focus:outline-none min-w-0"
                  />
                </div>
                <p className="text-[11px] text-slate-500 mt-1 break-all">
                  URL real e funcional a gerar:{' '}
                  <code className="font-mono text-[#1D4ED8]">
                    {liveWebhookOrigin}/webhooks/{previewSlug}
                  </code>
                </p>
              </div>

              <div>
                <label htmlFor="wh-url" className="block text-xs font-medium text-slate-700 mb-1">
                  {modalMode === 'outbound'
                    ? 'URL do Webhook da sua Aplicação (HTTPS) *'
                    : 'Reencaminhar também para um URL externo (HTTPS, opcional)'}
                </label>
                <input
                  id="wh-url"
                  type="url"
                  required={modalMode === 'outbound'}
                  value={targetUrl}
                  onChange={(e) => setTargetUrl(e.target.value)}
                  placeholder="https://app.suaempresa.com/api/webhook"
                  className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
                />
                <p className="text-[11px] text-slate-500 mt-1">
                  {modalMode === 'inbound'
                    ? 'Pode deixar em branco para receber os eventos directamente no ApiGrade e depois gerar até 10 variantes.'
                    : 'Depois de inserir este webhook, poderá gerar até 10 webhooks variantes ligados a ele.'}
                </p>
                {modalMode === 'outbound' && (
                  <div className="mt-2 space-y-2">
                    <button type="button" onClick={handleDiscoverEndpoint} disabled={discovering || !targetUrl.trim()} className="px-3 py-2 text-xs font-medium border border-blue-200 text-blue-700 bg-blue-50 rounded-lg disabled:opacity-50">
                      {discovering ? 'A detectar capacidades...' : 'Detectar automaticamente método, segurança e resposta'}
                    </button>
                    {discovery && (
                      <div className="p-3 rounded-lg border border-blue-200 bg-blue-50/60 text-[11px] space-y-1.5">
                        <div className="flex items-center justify-between font-semibold text-slate-900">
                          <span>{discovery.reachable ? `Endpoint respondeu HTTP ${discovery.httpStatus}` : 'Não foi possível confirmar a disponibilidade'}</span>
                          <span className="font-mono tabular-nums text-slate-600">{discovery.latencyMs} ms</span>
                        </div>
                        <div>Métodos: <span className="font-mono">{discovery.methods.join(', ')}</span></div>
                        <div>Segurança: <span className="font-mono">{discovery.auth.toUpperCase()} ({discovery.authHeaderName})</span></div>
                        {discovery.signatureHeaderName && <div>Assinatura detectada: <code className="font-mono">{discovery.signatureHeaderName}</code></div>}
                        {discovery.contentType && <div>Formato: <code className="font-mono">{discovery.contentType}</code></div>}
                        {discovery.redirectUrl && <div className="break-all">Redirecciona para: <code className="font-mono">{discovery.redirectUrl}</code></div>}
                        {discovery.conformityChecks.length > 0 && (
                          <ul className="pt-1 border-t border-blue-200/70 space-y-0.5">
                            {discovery.conformityChecks.map((chk, idx) => (
                              <li key={idx} className="flex items-start gap-1.5">
                                <span className={chk.ok ? 'text-emerald-700 font-bold' : 'text-amber-700 font-bold'}>{chk.ok ? '✓' : '!'}</span>
                                <span>{chk.label}: {chk.detail}</span>
                              </li>
                            ))}
                          </ul>
                        )}
                        {discovery.warning && <div className="text-amber-700">{discovery.warning}</div>}
                      </div>
                    )}
                  </div>
                )}
              </div>

              {modalMode === 'outbound' && (
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label htmlFor="wh-method" className="block text-xs font-medium text-slate-700 mb-1">Método HTTP de entrega</label>
                    <select id="wh-method" value={httpMethod} onChange={(e) => setHttpMethod(e.target.value as HttpMethod)} className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white">
                      {['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS', 'PROPFIND', 'PROPPATCH', 'MKCOL', 'COPY', 'MOVE', 'LOCK', 'UNLOCK', 'SEARCH', 'REPORT', 'PURGE'].map((m) => <option key={m} value={m}>{m}</option>)}
                    </select>
                  </div>
                  <div>
                    <label htmlFor="wh-headers" className="block text-xs font-medium text-slate-700 mb-1">Cabeçalhos personalizados (JSON)</label>
                    <input id="wh-headers" value={customHeadersText} onChange={(e) => setCustomHeadersText(e.target.value)} placeholder='{"X-Source":"ApiGrade"}' className="w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded-lg" />
                  </div>
                </div>
              )}
              {((modalMode === 'outbound' && authType !== 'hmac' && authType !== 'none') || authType === 'basic') && (
                <div>
                  <label htmlFor="wh-auth-secret" className="block text-xs font-medium text-slate-700 mb-1">
                    {authType === 'basic' ? 'Utilizador:senha (Basic Auth)' : authType === 'bearer' ? 'Token Bearer' : 'Valor da chave de API'}
                  </label>
                  <input id="wh-auth-secret" type="password" value={authSecret} onChange={(e) => setAuthSecret(e.target.value)} required={modalMode === 'outbound'} placeholder={authType === 'basic' ? 'utilizador:senha' : authType === 'bearer' ? 'Cole o token de acesso' : 'Cole a chave de API'} className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg" autoComplete="off" />
                  <p className="text-[11px] text-slate-500 mt-1">A credencial é cifrada no servidor e nunca é devolvida ao painel depois de guardada.</p>
                </div>
              )}
              {(authType === 'api_key' || authType === 'custom_header') && (
                <div>
                  <label htmlFor="wh-auth-header-name" className="block text-xs font-medium text-slate-700 mb-1">Nome do cabeçalho de autenticação</label>
                  <input id="wh-auth-header-name" value={authHeaderName} onChange={(e) => setAuthHeaderName(e.target.value)} placeholder="X-API-Key" className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg" />
                </div>
              )}
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="wh-auth" className="block text-xs font-medium text-slate-700 mb-1">
                    Segurança / Assinatura
                  </label>
                  <select
                    id="wh-auth"
                    value={authType}
                    onChange={(e) => setAuthType(e.target.value as 'hmac' | 'bearer' | 'none' | 'basic' | 'api_key' | 'custom_header')}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                  >
                    <option value="hmac">Assinatura HMAC-SHA256</option>
                    <option value="bearer">Bearer Token</option>
                    <option value="basic">Basic Auth (utilizador:senha)</option>
                    <option value="api_key">API Key (cabeçalho)</option>
                    <option value="custom_header">Cabeçalho de autenticação personalizado</option>
                    <option value="none">Nenhuma (aberta)</option>
                  </select>
                </div>
                <div>
                  <label htmlFor="wh-retries" className="block text-xs font-medium text-slate-700 mb-1">
                    Tentativas de Reenvio
                  </label>
                  <input
                    id="wh-retries"
                    type="number"
                    min={1}
                    max={10}
                    value={maxRetries}
                    onChange={(e) => setMaxRetries(Number(e.target.value) || 3)}
                    className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="wh-pri" className="block text-xs font-medium text-slate-700 mb-1">
                    API Principal (opcional)
                  </label>
                  <select
                    id="wh-pri"
                    value={primaryApiId}
                    onChange={(e) => setPrimaryApiId(e.target.value)}
                    className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
                  >
                    <option value="">Qualquer</option>
                    {primaryApis.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label htmlFor="wh-sec" className="block text-xs font-medium text-slate-700 mb-1">
                    API Secundária (opcional)
                  </label>
                  <select
                    id="wh-sec"
                    value={secondaryApiId}
                    onChange={(e) => setSecondaryApiId(e.target.value)}
                    className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
                  >
                    <option value="">Qualquer</option>
                    {secondaryApis.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <span className="block text-xs font-medium text-slate-700 mb-1.5">Eventos Subscritos</span>
                <div className="grid grid-cols-2 gap-1.5 max-h-28 overflow-y-auto p-2.5 bg-slate-50 border border-slate-200 rounded-lg">
                  {events.map((ev) => (
                    <label key={ev.id} className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={subscribedEvents.includes(ev.eventName)}
                        onChange={() =>
                          setSubscribedEvents((prev) =>
                            prev.includes(ev.eventName)
                              ? prev.filter((x) => x !== ev.eventName)
                              : [...prev, ev.eventName]
                          )
                        }
                        className="accent-[#1D4ED8]"
                      />
                      <span className="font-mono truncate">{ev.eventName}</span>
                    </label>
                  ))}
                </div>
              </div>

              <div className="flex justify-end gap-2 pt-2 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="px-4 py-2 text-xs font-medium text-slate-700 border border-slate-300 rounded-lg"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-4 py-2 text-xs font-medium text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-lg"
                >
                  {saving
                    ? 'A guardar...'
                    : modalMode === 'inbound'
                    ? 'Gerar URL ApiGrade'
                    : 'Guardar Webhook Inserido'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Generate Variants Modal (1 to 10 variants for BOTH generated and inserted webhooks) */}
      {variantParent && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4 overflow-y-auto"
          role="dialog"
          aria-modal="true"
          aria-labelledby="var-modal-title"
        >
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-xl overflow-hidden my-auto">
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
              <div>
                <h2 id="var-modal-title" className="text-base font-semibold text-slate-900">
                  Gerar Variantes de Webhook (até 10)
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Webhook principal: <strong className="text-slate-800">{variantParent.name}</strong> (
                  {variantParent.direction === 'inbound' ? 'Gerado ApiGrade' : 'Inserido'})
                </p>
              </div>
              <button type="button" onClick={() => setVariantParent(null)} aria-label="Fechar gerador de variantes">
                <X className="w-5 h-5 text-slate-400" />
              </button>
            </div>

            <form onSubmit={handleGenerateVariants} className="p-6 space-y-4">
              {variantError && (
                <div role="alert" className="p-3 bg-red-50 border border-red-200 rounded-lg text-xs text-red-800">
                  {variantError}
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label htmlFor="var-count" className="block text-xs font-medium text-slate-700 mb-1">
                    Quantidade de Variantes (1 a {variantRemainingSlots})
                  </label>
                  <div className="flex items-center gap-2">
                    <input
                      id="var-count"
                      type="range"
                      min={1}
                      max={Math.max(1, variantRemainingSlots)}
                      value={variantCount}
                      onChange={(e) => setVariantCount(Number(e.target.value))}
                      className="flex-1 accent-[#1D4ED8]"
                    />
                    <span className="w-10 text-center font-mono text-sm font-semibold text-slate-900 bg-slate-100 py-1 rounded">
                      {variantCount}
                    </span>
                  </div>
                </div>

                <div>
                  <label htmlFor="var-auth" className="block text-xs font-medium text-slate-700 mb-1">
                    Segurança das Variantes
                  </label>
                  <select
                    id="var-auth"
                    value={variantAuthType}
                    onChange={(e) => {
                      const next = e.target.value as 'hmac' | 'bearer' | 'none' | 'basic' | 'api_key' | 'custom_header';
                      setVariantAuthType(next);
                      if (next === 'none') setVariantGenerateSecrets(false);
                    }}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                  >
                    <option value="hmac">Assinatura HMAC-SHA256</option>
                    <option value="bearer">Bearer Token</option>
                    <option value="basic">Basic Auth</option>
                    <option value="api_key">API Key</option>
                    <option value="custom_header">Cabeçalho personalizado</option>
                    <option value="none">Nenhuma</option>
                  </select>
                </div>
              </div>

              <div className="p-3.5 bg-amber-50/70 border border-amber-200 rounded-lg flex flex-wrap items-center justify-between gap-3">
                <label className="flex items-start gap-2.5 cursor-pointer flex-1 min-w-[200px]">
                  <input
                    type="checkbox"
                    checked={variantGenerateSecrets}
                    onChange={(e) => {
                      const checked = e.target.checked;
                      setVariantGenerateSecrets(checked);
                      if (checked && variantAuthType === 'none') setVariantAuthType('hmac');
                    }}
                    className="mt-0.5 accent-amber-600"
                  />
                  <span className="text-xs">
                    <span className="font-semibold text-amber-950 block">Gerar secret único para cada variante (opcional)</span>
                    <span className="text-[11px] text-amber-800">
                      Desligue se preferir criar as variantes sem secret e gerar depois quando precisar.
                    </span>
                  </span>
                </label>
                <button
                  type="button"
                  onClick={() => {
                    const next = !variantGenerateSecrets;
                    setVariantGenerateSecrets(next);
                    if (next && variantAuthType === 'none') setVariantAuthType('hmac');
                  }}
                  className={`px-3 py-1.5 text-xs font-semibold rounded-lg flex items-center gap-1.5 cursor-pointer transition-colors shrink-0 ${
                    variantGenerateSecrets
                      ? 'bg-emerald-600 hover:bg-emerald-700 text-white'
                      : 'bg-amber-500 hover:bg-amber-600 text-white'
                  }`}
                >
                  <KeyRound className="w-3.5 h-3.5" />
                  <span>{variantGenerateSecrets ? 'Gerar Secrets ✓' : 'Gerar Secrets'}</span>
                </button>
              </div>

              <div>
                <label htmlFor="var-prefix" className="block text-xs font-medium text-slate-700 mb-1">
                  Nome base dos URLs ApiGrade
                </label>
                <div className="flex items-center border border-slate-300 rounded-lg overflow-hidden bg-white">
                  <span className="px-3 py-2 bg-slate-100 text-xs font-mono text-slate-600 border-r border-slate-300 shrink-0 max-w-[55%] truncate" title={`${liveWebhookOrigin}/webhooks/`}>
                    {liveWebhookHostLabel}
                  </span>
                  <input
                    id="var-prefix"
                    type="text"
                    required
                    value={variantPrefix}
                    onChange={(e) => setVariantPrefix(e.target.value)}
                    placeholder="pagamentos-loja"
                    className="flex-1 px-3 py-2 text-sm font-mono text-slate-900 focus:outline-none min-w-0"
                  />
                </div>
              </div>

              {/* Live Preview of Clean Branded URLs */}
              <div className="bg-slate-50 border border-slate-200 rounded-lg p-3.5 space-y-1.5">
                <div className="text-[11px] font-semibold text-slate-700 uppercase tracking-wide">
                  Pré-visualização dos {variantCount} URL(s) personalizados a gerar
                </div>
                <div className="max-h-36 overflow-y-auto space-y-1 font-mono text-xs text-[#1D4ED8]">
                  {variantPreviewUrls.map((url) => (
                    <div key={url} className="truncate">
                      {url}
                    </div>
                  ))}
                </div>
              </div>

              <div>
                <label htmlFor="var-targets" className="block text-xs font-medium text-slate-700 mb-1">
                  Endereços HTTPS externos de destino (opcional — 1 URL por linha)
                </label>
                <textarea
                  id="var-targets"
                  rows={3}
                  value={variantTargetUrlsText}
                  onChange={(e) => setVariantTargetUrlsText(e.target.value)}
                  placeholder={'https://app1.exemplo.com/webhook\nhttps://app2.exemplo.com/webhook\n(Deixe vazio se quiser ligar os destinos depois)'}
                  className="w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded-lg"
                />
                <p className="text-[11px] text-slate-500 mt-1">
                  Todas as variantes recebem automaticamente os mesmos eventos do webhook principal, mesmo sem destino externo configurado.
                </p>
              </div>

              <div className="flex justify-end gap-2 pt-2 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => setVariantParent(null)}
                  className="px-4 py-2 text-xs font-medium text-slate-700 border border-slate-300 rounded-lg"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={variantSaving || variantRemainingSlots === 0}
                  className="px-4 py-2 text-xs font-medium text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-lg"
                >
                  {variantSaving ? 'A gerar variantes...' : `Gerar ${variantCount} Variante(s)`}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal: Actualizar ou Rodar Segredo HMAC */}
      {secretTarget && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label={`Actualizar segredo de assinatura de ${secretTarget.name}`}
        >
          <div className="bg-white rounded-2xl border border-slate-200 shadow-2xl w-full max-w-lg p-6 space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="text-base font-semibold text-slate-900 flex items-center gap-2">
                  <KeyRound className="w-4 h-4 text-amber-600" />
                  <span>Actualizar Segredo HMAC</span>
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Webhook: <strong className="text-slate-800">{secretTarget.name}</strong> ({secretTarget.slug})
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSecretTarget(null)}
                aria-label="Fechar modal de segredo"
                className="text-slate-400 hover:text-slate-700"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="bg-amber-50 border border-amber-200 text-amber-900 rounded-lg p-3 text-xs leading-relaxed">
              Para corrigir <strong>&ldquo;Assinatura HMAC não corresponde&rdquo;</strong>, cole exactamente o segredo
              configurado no portal do provedor externo (ex.: MoMenu / paguei.ao) e guarde. O segredo é encriptado com
              AES-256-GCM e nunca fica visível em texto simples.
            </div>

            {secretError && (
              <div className="bg-red-50 border border-red-200 text-red-800 rounded-lg px-3 py-2 text-xs">
                {secretError}
              </div>
            )}

            <form onSubmit={handleSaveSigningSecret} className="space-y-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Segredo actual configurado no ApiGrade
                </label>
                <div className="font-mono text-xs text-slate-600 bg-slate-50 border border-slate-200 rounded-lg px-3 py-2">
                  {secretTarget.signingSecretHint || 'Não definido'}
                </div>
              </div>

              <div>
                <label htmlFor="webhook-signing-secret-input" className="block text-xs font-medium text-slate-700 mb-1">
                  Novo segredo do provedor (ex.: MoMenu / paguei.ao)
                </label>
                <input
                  id="webhook-signing-secret-input"
                  type="password"
                  value={nextSecretValue}
                  onChange={(e) => setNextSecretValue(e.target.value)}
                  placeholder="Cole aqui o segredo exacto (mín. 8 caracteres)"
                  autoComplete="new-password"
                  className="w-full font-mono text-xs border border-slate-300 rounded-lg px-3 py-2 focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]"
                />
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-slate-200">
                <button
                  type="button"
                  onClick={handleRotateSigningSecret}
                  disabled={secretSaving}
                  className="px-3 py-2 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg flex items-center gap-1.5"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  <span>Gerar Novo Segredo</span>
                </button>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setSecretTarget(null)}
                    className="px-4 py-2 text-xs font-medium text-slate-700 border border-slate-300 rounded-lg"
                  >
                    Cancelar
                  </button>
                  <button
                    type="submit"
                    disabled={secretSaving || nextSecretValue.trim().length < 8}
                    className="px-4 py-2 text-xs font-medium text-white bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:bg-slate-300 rounded-lg"
                  >
                    {secretSaving ? 'A guardar...' : 'Guardar Segredo'}
                  </button>
                </div>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal: Edit Principal Webhook Name & Color */}
      {editingWh && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="edit-wh-modal-title"
        >
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-md overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
              <h2 id="edit-wh-modal-title" className="text-sm font-semibold text-slate-900">
                Editar Nome e Cor — Webhook
              </h2>
              <button type="button" onClick={() => setEditingWh(null)} aria-label="Fechar">
                <X className="w-4 h-4 text-slate-400 hover:text-slate-700" />
              </button>
            </div>
            <form onSubmit={handleSaveWhEdit} className="p-5 space-y-4">
              {editWhError && (
                <div role="alert" className="p-3 bg-red-50 border border-red-200 rounded-lg text-xs text-red-800">
                  {editWhError}
                </div>
              )}
              <div>
                <label htmlFor="edit-wh-name" className="block text-xs font-medium text-slate-700 mb-1">
                  Nome de identificação
                </label>
                <input
                  id="edit-wh-name"
                  type="text"
                  required
                  value={editWhName}
                  onChange={(e) => setEditWhName(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>
              <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg">
                <ColorPicker
                  value={editWhColor}
                  onChange={setEditWhColor}
                  defaultHex={editingWh.direction === 'inbound' ? DEFAULT_MANAGED_COLOR : DEFAULT_EXTERNAL_COLOR}
                />
              </div>
              <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setEditingWh(null)}
                  className="px-3.5 py-2 text-xs font-medium text-slate-700 border border-slate-300 rounded-lg"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={editWhSaving}
                  className="px-4 py-2 text-xs font-medium text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-lg"
                >
                  {editWhSaving ? 'A guardar...' : 'Guardar alterações'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};

interface EventsViewProps {
  events: EventDefinitionPublic[];
  primaryApis?: PrimaryApiPublic[];
  secondaryApis?: SecondaryApiPublic[];
  webhooks?: WebhookPublic[];
  inboundAttempts?: InboundWebhookAttemptPublic[];
  deliveries?: DeliveryLogPublic[];
  requestLogs?: RequestLogPublic[];
  liveMode?: boolean;
  onToggleLive?: () => void;
  lastRefreshedAt?: Date | null;
  onRefresh: () => Promise<void>;
}

export const EventsView: React.FC<EventsViewProps> = ({
  events,
  primaryApis = [],
  secondaryApis = [],
  webhooks = [],
  inboundAttempts = [],
  deliveries = [],
  requestLogs = [],
  liveMode = false,
  onToggleLive,
  lastRefreshedAt = null,
  onRefresh,
}) => {
  const [eventsTab, setEventsTab] = useState<'live' | 'catalog'>('live');
  const [newEventName, setNewEventName] = useState('');
  const [newCategory, setNewCategory] = useState('Personalizado');
  const [newDescription, setNewDescription] = useState('');
  const [dispatchEventName, setDispatchEventName] = useState(events[0]?.eventName || 'payment.created');
  const [idempotencyKey, setIdempotencyKey] = useState('');
  const [dispatchPayload, setDispatchPayload] = useState(
    JSON.stringify({ payment_id: 'pay_8401', amount: 4990, currency: 'EUR', status: 'paid' }, null, 2)
  );
  const [dispatching, setDispatching] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const handleCreateEvent = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setMessage(null);
    try {
      await apiRequest('/api/events', {
        method: 'POST',
        body: {
          eventName: newEventName.trim(),
          category: newCategory.trim(),
          description: newDescription.trim(),
        },
      });
      setNewEventName('');
      setNewDescription('');
      setMessage('Evento personalizado adicionado ao catálogo.');
      await onRefresh();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Erro ao criar evento.');
    }
  };

  const handleDispatch = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setMessage(null);
    setDispatching(true);
    try {
      const res = await apiRequest<{
        result: { idempotencyKey: string; deduplicated: boolean; deliveries: DeliveryLogPublic[] };
      }>('/api/events/dispatch', {
        method: 'POST',
        body: {
          eventName: dispatchEventName,
          idempotencyKey: idempotencyKey.trim() || undefined,
          payload: dispatchPayload,
        },
      });
      setMessage(
        res.result.deduplicated
          ? `Idempotência aplicada (${res.result.idempotencyKey}): evento já processado anteriormente.`
          : `Evento "${dispatchEventName}" distribuído — ${res.result.deliveries.length} registo(s) de entrega criados.`
      );
      await onRefresh();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Erro ao distribuir evento.');
    } finally {
      setDispatching(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-slate-900">Eventos em Tempo Real &amp; Catálogo</h1>
          <p className="text-sm text-slate-600 mt-0.5">
            Acompanhe tudo em directo (data, hora, origem, API e cor) ou crie e dispare novos tipos de eventos.
          </p>
        </div>
        <div className="flex items-center gap-1 p-1 bg-slate-200/70 rounded-xl shrink-0">
          <button
            type="button"
            onClick={() => setEventsTab('live')}
            className={`px-3.5 py-1.5 text-xs font-semibold rounded-lg flex items-center gap-1.5 cursor-pointer ${
              eventsTab === 'live' ? 'bg-sky-600 text-white shadow-sm' : 'text-slate-700 hover:text-slate-900'
            }`}
          >
            <span className={`w-2 h-2 rounded-full ${liveMode ? 'bg-emerald-300 animate-pulse' : 'bg-sky-400'}`} />
            <span>Tempo Real ({inboundAttempts.length + deliveries.length + requestLogs.length})</span>
          </button>
          <button
            type="button"
            onClick={() => setEventsTab('catalog')}
            className={`px-3.5 py-1.5 text-xs font-semibold rounded-lg cursor-pointer ${
              eventsTab === 'catalog' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-700 hover:text-slate-900'
            }`}
          >
            Catálogo &amp; Disparar ({events.length})
          </button>
        </div>
      </div>

      {error && (
        <div role="alert" className="p-3 bg-red-50 border border-red-200 rounded-lg text-xs text-red-800">
          {error}
        </div>
      )}
      {message && (
        <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-lg text-xs text-emerald-900">
          {message}
        </div>
      )}

      {eventsTab === 'live' && (
        <LiveEventsPanel
          inboundAttempts={inboundAttempts}
          deliveries={deliveries}
          requestLogs={requestLogs}
          primaryApis={primaryApis}
          secondaryApis={secondaryApis}
          webhooks={webhooks}
          liveMode={liveMode}
          onToggleLive={onToggleLive ?? (() => {})}
          onRefresh={onRefresh}
          lastRefreshedAt={lastRefreshedAt}
          defaultKind="all"
        />
      )}

      {eventsTab === 'catalog' && (
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Dispatch Event Panel */}
        <form onSubmit={handleDispatch} className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-5 space-y-4">
          <h2 className="text-sm font-semibold text-slate-900">Disparar Evento no Motor Central</h2>
          <div>
            <label htmlFor="disp-event" className="block text-xs font-medium text-slate-700 mb-1">
              Evento
            </label>
            <select
              id="disp-event"
              value={dispatchEventName}
              onChange={(e) => {
                setDispatchEventName(e.target.value);
                const found = events.find((x) => x.eventName === e.target.value);
                if (found) setDispatchPayload(JSON.stringify(found.samplePayload, null, 2));
              }}
              className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg bg-white"
            >
              {events.map((ev) => (
                <option key={ev.id} value={ev.eventName}>
                  {ev.eventName}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor="disp-idem" className="block text-xs font-medium text-slate-700 mb-1">
              Chave de Idempotência (opcional)
            </label>
            <input
              id="disp-idem"
              type="text"
              value={idempotencyKey}
              onChange={(e) => setIdempotencyKey(e.target.value)}
              placeholder="Ex: idem_ord_2026_01"
              className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
            />
          </div>
          <div>
            <label htmlFor="disp-payload" className="block text-xs font-medium text-slate-700 mb-1">
              Payload JSON
            </label>
            <textarea
              id="disp-payload"
              rows={5}
              value={dispatchPayload}
              onChange={(e) => setDispatchPayload(e.target.value)}
              className="w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded-lg"
            />
          </div>
          <button
            type="submit"
            disabled={dispatching}
            className="w-full py-2 px-4 text-xs font-medium text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-lg flex items-center justify-center gap-1.5"
          >
            <Send className="w-3.5 h-3.5" />
            <span>{dispatching ? 'A distribuir...' : 'Distribuir Evento Agora'}</span>
          </button>
        </form>

        {/* Create Custom Event + Catalog */}
        <div className="lg:col-span-7 space-y-4">
          <form onSubmit={handleCreateEvent} className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
            <h2 className="text-sm font-semibold text-slate-900">Criar Evento Personalizado</h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <input
                type="text"
                required
                value={newEventName}
                onChange={(e) => setNewEventName(e.target.value)}
                placeholder="ex: invoice.issued"
                aria-label="Nome do novo evento"
                className="px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
              />
              <input
                type="text"
                value={newCategory}
                onChange={(e) => setNewCategory(e.target.value)}
                placeholder="Categoria"
                aria-label="Categoria do evento"
                className="px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
            <div className="flex gap-2">
              <input
                type="text"
                value={newDescription}
                onChange={(e) => setNewDescription(e.target.value)}
                placeholder="Descrição do evento"
                aria-label="Descrição do evento"
                className="flex-1 px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
              <button
                type="submit"
                className="px-4 py-2 text-xs font-medium text-white bg-[#0F172A] hover:bg-slate-800 rounded-lg whitespace-nowrap"
              >
                Registar Evento
              </button>
            </div>
          </form>

          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <table className="w-full text-left border-collapse text-sm">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-xs font-medium text-slate-500">
                  <th className="py-2.5 px-4">Evento</th>
                  <th className="py-2.5 px-4">Categoria</th>
                  <th className="py-2.5 px-4">Descrição</th>
                  <th className="py-2.5 px-4 text-right">Acção</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {events.map((ev) => (
                  <tr key={ev.id} className="hover:bg-slate-50/70">
                    <td className="py-2.5 px-4 font-mono text-xs font-medium text-slate-900">{ev.eventName}</td>
                    <td className="py-2.5 px-4 text-xs text-slate-600">{ev.category}</td>
                    <td className="py-2.5 px-4 text-xs text-slate-500">{ev.description}</td>
                    <td className="py-2.5 px-4 text-right">
                      {!ev.isSystem ? (
                        <button
                          type="button"
                          onClick={async () => {
                            await apiRequest(`/api/events/${ev.id}`, { method: 'DELETE' });
                            await onRefresh();
                          }}
                          aria-label={`Eliminar evento ${ev.eventName}`}
                          className="text-red-600 hover:text-red-800"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      ) : (
                        <span className="text-[11px] text-slate-400">Sistema</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>
      )}
    </div>
  );
};

interface LogsViewProps {
  deliveries: DeliveryLogPublic[];
  requestLogs: RequestLogPublic[];
  auditLogs: AuditLogPublic[];
  inboundAttempts?: InboundWebhookAttemptPublic[];
  alertRule?: AlertRulePublic;
  alertNotifications?: UserNotificationPublic[];
  unreadAlertCount?: number;
  initialSubTab?: 'inbound' | 'deliveries' | 'alerts';
  onRefresh: () => Promise<void>;
}

export const LogsAndDlqView: React.FC<
  LogsViewProps & { liveMode?: boolean; onToggleLive?: () => void }
> = ({
  deliveries,
  requestLogs,
  auditLogs,
  inboundAttempts = [],
  alertRule,
  alertNotifications = [],
  unreadAlertCount = 0,
  initialSubTab = 'inbound',
  onRefresh,
  liveMode = false,
  onToggleLive,
}) => {
  const { t } = useI18n();
  const [subTab, setSubTab] = useState<'inbound' | 'deliveries' | 'dlq' | 'alerts' | 'requests' | 'audit'>(
    initialSubTab
  );
  const [outcomeFilter, setOutcomeFilter] = useState<'all' | 'accepted' | 'deduplicated' | 'rejected'>('all');
  const [replayingAttemptId, setReplayingAttemptId] = useState<string | null>(null);
  const [confirmRejectedAttempt, setConfirmRejectedAttempt] = useState<InboundWebhookAttemptPublic | null>(null);
  const [retryingId, setRetryingId] = useState<string | null>(null);
  const [retryingAll, setRetryingAll] = useState(false);
  const [bulkMessage, setBulkMessage] = useState<string | null>(null);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // Automatic Alert Rule draft state
  const [ruleEnabled, setRuleEnabled] = useState(alertRule?.enabled ?? true);
  const [inboundThreshold, setInboundThreshold] = useState(alertRule?.inboundAuthFailureThreshold ?? 3);
  const [outboundThreshold, setOutboundThreshold] = useState(alertRule?.outboundFailureThreshold ?? 3);
  const [windowMinutes, setWindowMinutes] = useState(alertRule?.windowMinutes ?? 15);
  const [savingRule, setSavingRule] = useState(false);
  const [ackingAlerts, setAckingAlerts] = useState(false);

  React.useEffect(() => {
    if (alertRule) {
      setRuleEnabled(alertRule.enabled);
      setInboundThreshold(alertRule.inboundAuthFailureThreshold);
      setOutboundThreshold(alertRule.outboundFailureThreshold);
      setWindowMinutes(alertRule.windowMinutes);
    }
  }, [alertRule]);

  React.useEffect(() => {
    setSubTab(initialSubTab);
  }, [initialSubTab]);

  const failedDeliveries = deliveries.filter(
    (d) =>
      Boolean(d.webhookId) &&
      (d.status === 'dead_letter' || d.status === 'retrying' || (d.httpStatus > 0 && d.httpStatus >= 400))
  );
  const dlqItems = deliveries.filter((d) => d.status === 'dead_letter');
  const rejectedInboundCount = inboundAttempts.filter((a) => a.outcome === 'rejected').length;
  const normalizedQuery = searchQuery.trim().toLowerCase();

  const matchesSearch = (textParts: Array<string | number | null | undefined>) => {
    if (!normalizedQuery) return true;
    return textParts.some((p) => String(p ?? '').toLowerCase().includes(normalizedQuery));
  };

  const visibleInbound = inboundAttempts.filter((a) => {
    if (outcomeFilter !== 'all' && a.outcome !== outcomeFilter) return false;
    return matchesSearch([
      a.slug,
      a.webhookName,
      a.eventName,
      a.idempotencyKey,
      a.httpStatus,
      a.errorReason,
      a.signatureHeaderName,
      a.timestampHeaderName,
      a.id,
    ]);
  });

  const visibleDeliveries = (subTab === 'dlq' ? dlqItems : deliveries).filter((d) =>
    matchesSearch([d.eventName, d.webhookName, d.targetUrl, d.httpStatus, d.status, d.errorMessage, d.id])
  );
  const visibleRequests = requestLogs.filter((r) =>
    matchesSearch([r.method, r.path, r.httpStatus, r.latencyMs])
  );
  const visibleAudits = auditLogs.filter((a) =>
    matchesSearch([a.action, a.targetType, a.targetId, a.ipAddress])
  );

  const getInboundFixHint = (attempt: InboundWebhookAttemptPublic): string | null => {
    if (attempt.outcome !== 'rejected') return null;
    const reason = (attempt.errorReason || '').toLowerCase();
    if (reason.includes('timestamp expirado')) {
      return t(
        'Dica: o relógio do servidor emissor está adiantado/atrasado em mais de 5 minutos ou está a reenviar um pedido antigo. Clique em "Reenviar" no portal de origem para gerar um novo timestamp.',
        'Hint: the sender clock differs by more than 5 minutes or this is an old retry. Trigger a fresh resend from the provider portal.'
      );
    }
    if (reason.includes('timestamp inválido')) {
      return t(
        'Dica: o cabeçalho de data/hora enviado não está num formato reconhecido (segundos, milissegundos ou ISO 8601).',
        'Hint: the timestamp header is not in a recognized format (seconds, milliseconds, or ISO 8601).'
      );
    }
    if (reason.includes('em falta') || !attempt.signatureHeaderName) {
      return t(
        'Dica: nenhum cabeçalho de assinatura HMAC foi enviado. Confirme no portal do provedor se o segredo de assinatura está configurado.',
        'Hint: no HMAC signature header was sent. Verify that signing is enabled with your secret in the provider portal.'
      );
    }
    if (reason.includes('não corresponde') || reason.includes('inválida')) {
      return t(
        'Dica: o segredo HMAC guardado no ApiGrade não coincide com o do provedor. Verifique se rodou o segredo recentemente.',
        'Hint: the HMAC secret stored in ApiGrade does not match the provider secret. Check whether you rotated the secret recently.'
      );
    }
    if (attempt.httpStatus === 403) {
      return t(
        'Dica: este webhook está pausado/inactivo. Reactive-o na secção Webhooks.',
        'Hint: this webhook is inactive. Re-enable it in the Webhooks section.'
      );
    }
    return null;
  };

  const handleReplayInbound = async (attempt: InboundWebhookAttemptPublic, allowRejected = false) => {
    setReplayingAttemptId(attempt.id);
    setBulkMessage(null);
    try {
      const res = await apiRequest<{ ok: boolean; matchedWebhooks: number }>(
        `/api/inbound-attempts/${attempt.id}/replay`,
        { method: 'POST', body: allowRejected ? { allowRejected: true } : {} }
      );
      setConfirmRejectedAttempt(null);
      setBulkMessage(
        t(
          `Reenvio concluído para ${res.matchedWebhooks} destino(s) subscrito(s) (evento: ${attempt.eventName || 'webhook.replayed'}).`,
          `Replay dispatched to ${res.matchedWebhooks} subscribed destination(s) (event: ${attempt.eventName || 'webhook.replayed'}).`
        )
      );
      await onRefresh();
    } catch (err) {
      setBulkMessage(err instanceof ApiError ? err.message : t('Falha ao reenviar pedido.', 'Failed to replay attempt.'));
    } finally {
      setReplayingAttemptId(null);
    }
  };

  const handleSaveAlertRule = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingRule(true);
    setBulkMessage(null);
    try {
      await apiRequest('/api/alert-rules', {
        method: 'PUT',
        body: {
          enabled: ruleEnabled,
          inboundAuthFailureThreshold: Number(inboundThreshold),
          outboundFailureThreshold: Number(outboundThreshold),
          windowMinutes: Number(windowMinutes),
        },
      });
      setBulkMessage(t('Regras automáticas de alerta guardadas com sucesso.', 'Automatic alert rules saved successfully.'));
      await onRefresh();
    } catch (err) {
      setBulkMessage(err instanceof ApiError ? err.message : t('Erro ao guardar regras.', 'Failed to save alert rules.'));
    } finally {
      setSavingRule(false);
    }
  };

  const handleAcknowledgeAlerts = async () => {
    setAckingAlerts(true);
    try {
      await apiRequest('/api/alert-rules/acknowledge', { method: 'POST' });
      await onRefresh();
    } finally {
      setAckingAlerts(false);
    }
  };

  const buildInboundCurl = (a: InboundWebhookAttemptPublic) => {
    const body = JSON.stringify(a.payloadPreview ?? {}).replace(/'/g, "'\\''");
    const sigLine = a.signatureHeaderName ? ` \\\n  -H "${a.signatureHeaderName}: sha256=<SUA_ASSINATURA_HMAC>"` : '';
    const tsLine = a.timestampHeaderName ? ` \\\n  -H "${a.timestampHeaderName}: ${new Date().toISOString()}"` : '';
    return `curl -X ${a.method || 'POST'} "${window.location.origin}${a.endpointPath}" \\\n  -H "Content-Type: application/json"${tsLine}${sigLine} \\\n  -d '${body}'`;
  };

  const copyValue = async (key: string, text: string) => {
    await copyToClipboard(text);
    setCopiedId(key);
    setTimeout(() => setCopiedId(null), 1600);
  };

  const buildCurlReplay = (d: DeliveryLogPublic) => {
    const body = JSON.stringify(d.requestPayload ?? {}).replace(/'/g, "'\\''");
    return `curl -X POST "${d.targetUrl}" \\\n  -H "Content-Type: application/json" \\\n  -H "x-webhook-event: ${d.eventName}" \\\n  -H "x-webhook-redelivery: true" \\\n  -H "x-idempotency-key: ${d.idempotencyKey}" \\\n  -d '${body}'`;
  };

  const handleManualRetry = async (id: string) => {
    setRetryingId(id);
    setBulkMessage(null);
    try {
      await apiRequest(`/api/deliveries/${id}/retry`, { method: 'POST' });
      await onRefresh();
    } finally {
      setRetryingId(null);
    }
  };

  const handleRetryAllFailed = async () => {
    setRetryingAll(true);
    setBulkMessage(null);
    try {
      const res = await apiRequest<{
        retriedCount: number;
        succeededCount: number;
        failedCount: number;
      }>('/api/deliveries/retry-failed', { method: 'POST', body: { limit: 15 } });
      setBulkMessage(
        t(
          `Reenvio em lote concluído: ${res.retriedCount} processados (${res.succeededCount} entregues, ${res.failedCount} com falha).`,
          `Bulk replay complete: ${res.retriedCount} processed (${res.succeededCount} delivered, ${res.failedCount} failed).`
        )
      );
      await onRefresh();
    } finally {
      setRetryingAll(false);
    }
  };

  const [refreshingLogs, setRefreshingLogs] = useState(false);

  const handleManualRefresh = async () => {
    setRefreshingLogs(true);
    setBulkMessage(null);
    try {
      await onRefresh();
      setBulkMessage(
        t(
          `Registos actualizados às ${new Date().toLocaleTimeString()}.`,
          `Logs refreshed at ${new Date().toLocaleTimeString()}.`
        )
      );
    } catch (err) {
      setBulkMessage(err instanceof ApiError ? err.message : t('Erro ao actualizar registos.', 'Failed to refresh logs.'));
    } finally {
      setRefreshingLogs(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-slate-900">
            {t('Logs, Filas & Dead Letter Queue', 'Logs, Queues & Dead Letter Queue')}
          </h1>
          <p className="text-sm text-slate-600 mt-0.5">
            {t(
              'Inspeccione payloads entregues, copie comandos cURL, acompanhe em tempo real e reenvie falhas num clique.',
              'Inspect delivered payloads, copy cURL replay commands, monitor live, and replay failures in one click.'
            )}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {failedDeliveries.length > 0 && (
            <button
              type="button"
              onClick={handleRetryAllFailed}
              disabled={retryingAll}
              className="px-3.5 py-2 text-xs font-medium text-amber-900 bg-amber-50 border border-amber-200 hover:bg-amber-100 disabled:opacity-60 rounded-lg flex items-center gap-1.5 cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${retryingAll ? 'animate-spin' : ''}`} />
              <span>
                {retryingAll
                  ? t('A reenviar...', 'Replaying...')
                  : t(`Reenviar Falhas (${failedDeliveries.length})`, `Retry Failed (${failedDeliveries.length})`)}
              </span>
            </button>
          )}
          {onToggleLive && (
            <button
              type="button"
              onClick={onToggleLive}
              className={`px-3.5 py-2 text-xs font-medium rounded-lg border transition-colors cursor-pointer ${
                liveMode
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                  : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-50'
              }`}
            >
              {liveMode ? t('Ao vivo: Ligado (5s)', 'Live: On (5s)') : t('Activar Ao Vivo', 'Enable Live')}
            </button>
          )}
          <button
            type="button"
            onClick={handleManualRefresh}
            disabled={refreshingLogs}
            className="px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 disabled:opacity-60 rounded-lg flex items-center gap-1.5 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${refreshingLogs ? 'animate-spin' : ''}`} />
            <span>{refreshingLogs ? t('A actualizar...', 'Refreshing...') : t('Actualizar', 'Refresh')}</span>
          </button>
        </div>
      </div>

      {bulkMessage && (
        <div className="p-3 bg-blue-50 border border-blue-200 rounded-lg text-xs text-blue-900">
          {bulkMessage}
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-1 p-1 bg-slate-200/70 rounded-lg w-fit">
          {(
            [
              [
                'inbound',
                `${t('Inspetor de Entrada', 'Inbound Inspector')} (${inboundAttempts.length}${
                  rejectedInboundCount > 0 ? ` · ${rejectedInboundCount} !` : ''
                })`,
              ],
              ['deliveries', `${t('Entregas', 'Deliveries')} (${deliveries.length})`],
              ['dlq', `Dead Letter (${dlqItems.length})`],
              [
                'alerts',
                `${t('Alertas', 'Alerts')}${unreadAlertCount > 0 ? ` (${unreadAlertCount})` : ''}`,
              ],
              ['requests', `${t('Pedidos HTTP', 'HTTP Requests')} (${requestLogs.length})`],
              ['audit', `${t('Auditoria', 'Audit')} (${auditLogs.length})`],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => setSubTab(key)}
              className={`px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                subTab === key ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <input
          type="search"
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
          placeholder={t('Filtrar por evento, URL, estado HTTP...', 'Filter by event, URL, HTTP status...')}
          aria-label={t('Filtrar registos', 'Filter logs')}
          className="w-full sm:w-72 px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]"
        />
      </div>

      {confirmRejectedAttempt && (
        <div className="p-4 bg-amber-50 border border-amber-200 rounded-xl flex flex-wrap items-center justify-between gap-3 text-xs text-amber-950">
          <div>
            <strong>{t('Confirmar reenvio manual de pedido rejeitado?', 'Confirm manual replay of rejected request?')}</strong>
            <div className="mt-0.5 text-amber-800">
              {t(
                `O pedido "${confirmRejectedAttempt.eventName || 'webhook.received'}" em /webhooks/${confirmRejectedAttempt.slug} falhou na validação (${confirmRejectedAttempt.errorReason || `HTTP ${confirmRejectedAttempt.httpStatus}`}). Só reenvie se reconhecer a origem.`,
                `The request "${confirmRejectedAttempt.eventName || 'webhook.received'}" at /webhooks/${confirmRejectedAttempt.slug} failed validation (${confirmRejectedAttempt.errorReason || `HTTP ${confirmRejectedAttempt.httpStatus}`}). Only replay if you trust the source.`
              )}
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setConfirmRejectedAttempt(null)}
              className="px-3 py-1.5 bg-white border border-amber-300 rounded-lg font-medium cursor-pointer"
            >
              {t('Cancelar', 'Cancel')}
            </button>
            <button
              type="button"
              disabled={replayingAttemptId === confirmRejectedAttempt.id}
              onClick={() => void handleReplayInbound(confirmRejectedAttempt, true)}
              className="px-3 py-1.5 bg-[#0F172A] hover:bg-slate-800 text-white rounded-lg font-medium cursor-pointer"
            >
              {t('Confirmar Reenvio', 'Confirm Replay')}
            </button>
          </div>
        </div>
      )}

      {subTab === 'inbound' && (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap gap-1.5 text-xs">
              {(
                [
                  ['all', t('Todos', 'All')],
                  ['accepted', t('Aceites', 'Accepted')],
                  ['deduplicated', t('Duplicados', 'Deduplicated')],
                  ['rejected', t('Rejeitados', 'Rejected')],
                ] as const
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setOutcomeFilter(key)}
                  className={`px-3 py-1 rounded-md border font-medium cursor-pointer ${
                    outcomeFilter === key
                      ? 'bg-slate-900 text-white border-slate-900'
                      : 'bg-white text-slate-600 border-slate-300 hover:bg-slate-50'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
            <div className="text-[11px] text-slate-500">
              {t(
                'Cabeçalhos sensíveis (assinaturas, chaves, cookies) são sempre redigidos automaticamente.',
                'Sensitive headers (signatures, keys, cookies) are always automatically redacted.'
              )}
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            {visibleInbound.length === 0 ? (
              <div className="p-8 text-center text-sm text-slate-500">
                {t(
                  'Nenhum pedido de webhook recebido ainda. Quando um provedor (ex.: MoMenu) enviar um evento para /webhooks/seu-slug, ele aparecerá aqui em tempo real — mesmo que seja rejeitado.',
                  'No inbound webhook requests recorded yet. Whenever a provider sends an event to /webhooks/your-slug, it will appear here live — even if rejected.'
                )}
              </div>
            ) : (
              <div className="divide-y divide-slate-100">
                {visibleInbound.map((a) => {
                  const fixHint = getInboundFixHint(a);
                  const isExpanded = expandedId === a.id;
                  return (
                    <div key={a.id} className="p-4 space-y-2">
                      <div className="flex flex-wrap items-center justify-between gap-3 text-xs">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono font-semibold text-slate-900">
                            {a.eventName || 'webhook.received'}
                          </span>
                          <span className="text-slate-300">·</span>
                          <span
                            className={`font-medium ${
                              a.outcome === 'accepted'
                                ? 'text-emerald-700'
                                : a.outcome === 'deduplicated'
                                ? 'text-blue-700'
                                : 'text-red-700'
                            }`}
                          >
                            {a.outcome === 'accepted'
                              ? t('Aceite', 'Accepted')
                              : a.outcome === 'deduplicated'
                              ? t('Duplicado (idempotente)', 'Deduplicated')
                              : t('Rejeitado', 'Rejected')}
                          </span>
                          <span className="text-slate-300">·</span>
                          <span className="font-mono text-slate-600 tabular-nums">
                            HTTP {a.httpStatus} · {a.latencyMs}ms
                          </span>
                          {a.isRedelivery && (
                            <>
                              <span className="text-slate-300">·</span>
                              <span className="text-amber-700 font-medium">{t('Reenvio', 'Redelivery')}</span>
                            </>
                          )}
                        </div>
                        <div className="flex items-center gap-2.5">
                          <span className="text-slate-400">{formatDateTime(a.createdAt)}</span>
                          <button
                            type="button"
                            onClick={() => setExpandedId(isExpanded ? null : a.id)}
                            className="text-[#1D4ED8] hover:underline font-medium cursor-pointer"
                          >
                            {isExpanded ? t('Ocultar', 'Hide') : t('Inspeccionar', 'Inspect')}
                          </button>
                          <button
                            type="button"
                            disabled={replayingAttemptId === a.id}
                            onClick={() =>
                              a.outcome === 'rejected'
                                ? setConfirmRejectedAttempt(a)
                                : void handleReplayInbound(a, false)
                            }
                            className="px-2.5 py-1 text-xs font-medium text-slate-700 border border-slate-300 hover:bg-slate-50 rounded-md cursor-pointer"
                          >
                            {replayingAttemptId === a.id ? t('A reenviar...', 'Replaying...') : t('Reenviar', 'Replay')}
                          </button>
                        </div>
                      </div>
                      <div className="text-xs text-slate-500 font-mono truncate">
                        {a.method} {a.endpointPath} · auth: {a.authType} · {t('assinatura', 'signature')}:{' '}
                        {a.signatureHeaderName || t('ausente', 'missing')} · timestamp:{' '}
                        {a.timestampHeaderName ? `${a.timestampHeaderName} (${a.timestampKind})` : t('ausente', 'none')}
                        {a.idempotencyKey ? ` · id: ${a.idempotencyKey}` : ''}
                      </div>
                      {a.errorReason && (
                        <div className="text-xs text-red-700 flex items-center gap-1.5">
                          <ShieldAlert className="w-3.5 h-3.5 shrink-0" />
                          <span>{a.errorReason}</span>
                        </div>
                      )}
                      {fixHint && <div className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">{fixHint}</div>}

                      {isExpanded && (
                        <div className="space-y-3 pt-2">
                          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                            <div className="space-y-1">
                              <div className="flex items-center justify-between text-[11px] font-medium text-slate-500">
                                <span>{t('Cabeçalhos Seguros (redigidos)', 'Safe Headers (redacted)')}</span>
                                <button
                                  type="button"
                                  onClick={() => void copyValue(`hdr-${a.id}`, JSON.stringify(a.safeHeaders, null, 2))}
                                  className="text-[#1D4ED8] hover:underline cursor-pointer"
                                >
                                  {copiedId === `hdr-${a.id}` ? t('Copiado', 'Copied') : t('Copiar', 'Copy')}
                                </button>
                              </div>
                              <pre className="p-2.5 bg-slate-50 border border-slate-200 text-slate-800 rounded-lg text-[11px] font-mono overflow-x-auto max-h-56">
                                {JSON.stringify(a.safeHeaders, null, 2)}
                              </pre>
                            </div>
                            <div className="space-y-1">
                              <div className="flex items-center justify-between text-[11px] font-medium text-slate-500">
                                <span>{t('Payload Recebido (redigido)', 'Received Payload (redacted)')}</span>
                                <button
                                  type="button"
                                  onClick={() => void copyValue(`pld-${a.id}`, JSON.stringify(a.payloadPreview ?? {}, null, 2))}
                                  className="text-[#1D4ED8] hover:underline cursor-pointer"
                                >
                                  {copiedId === `pld-${a.id}` ? t('Copiado', 'Copied') : t('Copiar JSON', 'Copy JSON')}
                                </button>
                              </div>
                              <pre className="p-2.5 bg-slate-900 text-slate-100 rounded-lg text-[11px] font-mono overflow-x-auto max-h-56">
                                {JSON.stringify(a.payloadPreview ?? {}, null, 2)}
                              </pre>
                            </div>
                          </div>
                          <div className="space-y-1">
                            <div className="flex items-center justify-between text-[11px] font-medium text-slate-500">
                              <span>{t('Comando cURL de Referência (desenvolvedor)', 'Developer Reference cURL')}</span>
                              <button
                                type="button"
                                onClick={() => void copyValue(`inb-curl-${a.id}`, buildInboundCurl(a))}
                                className="text-[#1D4ED8] hover:underline cursor-pointer"
                              >
                                {copiedId === `inb-curl-${a.id}` ? t('Copiado', 'Copied') : t('Copiar cURL', 'Copy cURL')}
                              </button>
                            </div>
                            <pre className="p-2.5 bg-slate-950 text-sky-200 rounded-lg text-[11px] font-mono overflow-x-auto">
                              {buildInboundCurl(a)}
                            </pre>
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {subTab === 'alerts' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <form onSubmit={handleSaveAlertRule} className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
            <div className="flex items-center gap-2 text-slate-900 font-semibold text-sm">
              <Bell className="w-4 h-4 text-[#1D4ED8]" />
              <span>{t('Regras de Alerta Automático', 'Automatic Alert Rules')}</span>
            </div>
            <p className="text-xs text-slate-600">
              {t(
                'O ApiGrade cria automaticamente alertas internos no painel quando detecta falhas repetidas em webhooks de entrada ou saída.',
                'ApiGrade automatically raises in-app alerts whenever repeated inbound or outbound webhook failures occur.'
              )}
            </p>
            <label className="flex items-center gap-2 text-xs font-medium text-slate-800 cursor-pointer">
              <input
                type="checkbox"
                checked={ruleEnabled}
                onChange={(e) => setRuleEnabled(e.target.checked)}
                className="rounded border-slate-300"
              />
              <span>{t('Activar alertas automáticos no painel', 'Enable automatic in-app alerts')}</span>
            </label>
            <label className="block space-y-1 text-xs">
              <span className="font-medium text-slate-700">
                {t('Falhas de entrada (401/403/429) para alertar', 'Inbound rejections to trigger alert')}
              </span>
              <input
                type="number"
                min={1}
                max={50}
                value={inboundThreshold}
                onChange={(e) => setInboundThreshold(Number(e.target.value))}
                className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono"
              />
            </label>
            <label className="block space-y-1 text-xs">
              <span className="font-medium text-slate-700">
                {t('Falhas de entrega de saída para alertar', 'Outbound delivery failures to trigger alert')}
              </span>
              <input
                type="number"
                min={1}
                max={50}
                value={outboundThreshold}
                onChange={(e) => setOutboundThreshold(Number(e.target.value))}
                className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono"
              />
            </label>
            <label className="block space-y-1 text-xs">
              <span className="font-medium text-slate-700">
                {t('Janela de tempo (minutos)', 'Time window (minutes)')}
              </span>
              <input
                type="number"
                min={5}
                max={1440}
                value={windowMinutes}
                onChange={(e) => setWindowMinutes(Number(e.target.value))}
                className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono"
              />
            </label>
            <button
              type="submit"
              disabled={savingRule}
              className="w-full py-2 text-xs font-medium text-white bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:opacity-60 rounded-lg cursor-pointer"
            >
              {savingRule ? t('A guardar...', 'Saving...') : t('Guardar Regras', 'Save Rules')}
            </button>
          </form>

          <div className="lg:col-span-2 bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between gap-3">
              <div className="text-sm font-semibold text-slate-900">
                {t('Alertas e Notificações Recentes', 'Recent Alerts & Notifications')} ({alertNotifications.length})
              </div>
              {unreadAlertCount > 0 && (
                <button
                  type="button"
                  disabled={ackingAlerts}
                  onClick={() => void handleAcknowledgeAlerts()}
                  className="text-xs font-medium text-[#1D4ED8] hover:underline cursor-pointer"
                >
                  {ackingAlerts ? t('A actualizar...', 'Updating...') : t('Marcar todas como lidas', 'Mark all read')}
                </button>
              )}
            </div>
            {alertNotifications.length === 0 ? (
              <div className="p-8 text-center text-sm text-slate-500">
                {t('Sem alertas automáticos registados até ao momento.', 'No automatic alerts recorded yet.')}
              </div>
            ) : (
              <div className="divide-y divide-slate-100">
                {alertNotifications.map((n) => (
                  <div key={n.id} className={`p-4 space-y-1 text-xs ${n.read ? '' : 'bg-amber-50/40'}`}>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-semibold text-slate-900">{n.title}</span>
                      <span className="text-slate-400">{formatDateTime(n.createdAt)}</span>
                    </div>
                    <p className="text-slate-600">{n.message}</p>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {(subTab === 'deliveries' || subTab === 'dlq') && (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          {visibleDeliveries.length === 0 ? (
            <div className="p-8 text-center text-sm text-slate-500">
              {subTab === 'dlq'
                ? t('Sem mensagens na Dead Letter Queue.', 'No messages in the Dead Letter Queue.')
                : t('Nenhum registo de entrega encontrado.', 'No delivery logs found.')}
            </div>
          ) : (
            <div className="divide-y divide-slate-100">
              {visibleDeliveries.map((d) => (
                <div key={d.id} className="p-4 space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-3 text-xs">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono font-semibold text-slate-900">{d.eventName}</span>
                      <span className="text-slate-300">·</span>
                      <span
                        className={`font-medium ${
                          d.status === 'delivered'
                            ? 'text-emerald-700'
                            : d.status === 'retrying'
                            ? 'text-amber-700'
                            : 'text-red-700'
                        }`}
                      >
                        {d.status === 'delivered'
                          ? t('Entregue', 'Delivered')
                          : d.status === 'retrying'
                          ? t('Em Reenvio', 'Retrying')
                          : 'Dead Letter'}
                      </span>
                      <span className="text-slate-300">·</span>
                      <span className="font-mono text-slate-600 tabular-nums">
                        HTTP {d.httpStatus || 'ERR'} · {d.latencyMs}ms · {t('Tentativa', 'Attempt')} {d.attempts}/{d.maxAttempts}
                      </span>
                    </div>
                    <div className="flex items-center gap-2.5">
                      <span className="text-slate-400">{formatDateTime(d.createdAt)}</span>
                      <button
                        type="button"
                        onClick={() => setExpandedId(expandedId === d.id ? null : d.id)}
                        className="text-[#1D4ED8] hover:underline font-medium cursor-pointer"
                      >
                        {expandedId === d.id ? t('Ocultar', 'Hide') : t('Inspeccionar', 'Inspect')}
                      </button>
                      {d.webhookId && (
                        <button
                          type="button"
                          onClick={() => handleManualRetry(d.id)}
                          disabled={retryingId === d.id}
                          className="px-2.5 py-1 text-xs font-medium text-slate-700 border border-slate-300 hover:bg-slate-50 rounded-md cursor-pointer"
                        >
                          {retryingId === d.id ? t('A reenviar...', 'Replaying...') : t('Reenviar', 'Replay')}
                        </button>
                      )}
                    </div>
                  </div>
                  <div className="text-xs text-slate-500 font-mono truncate">
                    {d.webhookName} → {d.targetUrl} (idempotency: {d.idempotencyKey})
                  </div>
                  {d.errorMessage && <div className="text-xs text-red-700">{d.errorMessage}</div>}
                  {expandedId === d.id && (
                    <div className="space-y-3 pt-2">
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                        <div className="space-y-1">
                          <div className="flex items-center justify-between text-[11px] font-medium text-slate-500">
                            <span>{t('Payload Enviado', 'Request Payload')}</span>
                            <button
                              type="button"
                              onClick={() => void copyValue(`req-${d.id}`, JSON.stringify(d.requestPayload, null, 2))}
                              className="text-[#1D4ED8] hover:underline cursor-pointer"
                            >
                              {copiedId === `req-${d.id}` ? t('Copiado', 'Copied') : t('Copiar JSON', 'Copy JSON')}
                            </button>
                          </div>
                          <pre className="p-2.5 bg-slate-900 text-slate-100 rounded-lg text-[11px] font-mono overflow-x-auto max-h-48">
                            {JSON.stringify(d.requestPayload, null, 2)}
                          </pre>
                        </div>
                        <div className="space-y-1">
                          <div className="flex items-center justify-between text-[11px] font-medium text-slate-500">
                            <span>{t('Resposta HTTP', 'HTTP Response')}</span>
                            {d.responseBody && (
                              <button
                                type="button"
                                onClick={() => void copyValue(`res-${d.id}`, d.responseBody || '')}
                                className="text-[#1D4ED8] hover:underline cursor-pointer"
                              >
                                {copiedId === `res-${d.id}` ? t('Copiado', 'Copied') : t('Copiar', 'Copy')}
                              </button>
                            )}
                          </div>
                          <pre className="p-2.5 bg-slate-50 border border-slate-200 text-slate-800 rounded-lg text-[11px] font-mono overflow-x-auto max-h-48">
                            {d.responseBody || t('(Sem resposta)', '(No response body)')}
                          </pre>
                        </div>
                      </div>
                      {d.targetUrl && (
                        <div className="space-y-1">
                          <div className="flex items-center justify-between text-[11px] font-medium text-slate-500">
                            <span>{t('Comando cURL para Replay / Debug', 'cURL Replay / Debug Command')}</span>
                            <button
                              type="button"
                              onClick={() => void copyValue(`curl-${d.id}`, buildCurlReplay(d))}
                              className="text-[#1D4ED8] hover:underline cursor-pointer"
                            >
                              {copiedId === `curl-${d.id}` ? t('Copiado', 'Copied') : t('Copiar cURL', 'Copy cURL')}
                            </button>
                          </div>
                          <pre className="p-2.5 bg-slate-950 text-sky-200 rounded-lg text-[11px] font-mono overflow-x-auto">
                            {buildCurlReplay(d)}
                          </pre>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {subTab === 'requests' && (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          {visibleRequests.length === 0 ? (
            <div className="p-8 text-center text-sm text-slate-500">
              {t('Sem pedidos HTTP registados.', 'No HTTP requests recorded.')}
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-slate-500">
                    <th className="py-2.5 px-4">{t('Método & Caminho', 'Method & Path')}</th>
                    <th className="py-2.5 px-4">{t('Estado', 'Status')}</th>
                    <th className="py-2.5 px-4 text-right">{t('Latência', 'Latency')}</th>
                    <th className="py-2.5 px-4">{t('Data', 'Timestamp')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 font-mono">
                  {visibleRequests.map((r) => (
                    <tr key={r.id}>
                      <td className="py-2.5 px-4 text-slate-900">
                        <span className="font-semibold mr-2">{r.method}</span>
                        {r.path}
                      </td>
                      <td className="py-2.5 px-4">
                        <span className={r.httpStatus < 400 ? 'text-emerald-700' : 'text-red-700'}>
                          HTTP {r.httpStatus}
                        </span>
                      </td>
                      <td className="py-2.5 px-4 text-right tabular-nums text-slate-600">{r.latencyMs} ms</td>
                      <td className="py-2.5 px-4 font-sans text-slate-500">{formatDateTime(r.createdAt)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {subTab === 'audit' && (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          {visibleAudits.length === 0 ? (
            <div className="p-8 text-center text-sm text-slate-500">
              {t('Sem registos de auditoria.', 'No audit logs recorded.')}
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-slate-500">
                    <th className="py-2.5 px-4">{t('Acção', 'Action')}</th>
                    <th className="py-2.5 px-4">{t('Alvo', 'Target')}</th>
                    <th className="py-2.5 px-4">IP</th>
                    <th className="py-2.5 px-4">{t('Data', 'Timestamp')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {visibleAudits.map((a) => (
                    <tr key={a.id}>
                      <td className="py-2.5 px-4 font-mono text-slate-900">{a.action}</td>
                      <td className="py-2.5 px-4 text-slate-600">
                        {a.targetType} {a.targetId ? `(${a.targetId})` : ''}
                      </td>
                      <td className="py-2.5 px-4 font-mono text-slate-500">{a.ipAddress}</td>
                      <td className="py-2.5 px-4 text-slate-500">{formatDateTime(a.createdAt)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
