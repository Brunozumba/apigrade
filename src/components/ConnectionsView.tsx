import React, { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  ArrowRight,
  GitBranch,
  Plus,
  RefreshCw,
  RotateCcw,
  Trash2,
  X,
  AlertTriangle,
  CheckCircle2,
  Clock,
  Play,
} from 'lucide-react';
import type {
  IntegrationConnectionPublic,
  IntegrationDeliveryPublic,
  IntegrationEnvironment,
  IntegrationFilterRule,
  IntegrationPublic,
  IntegrationTransformConfig,
  IntegrationTransformRule,
} from '../shared/integrations';
import { apiRequest } from '../lib/apiClient';
import { useI18n } from '../lib/i18n';

interface ConnectionsViewProps {
  integrations?: IntegrationPublic[];
  onRefresh?: () => void;
}

export function ConnectionsView({ integrations: propIntegrations, onRefresh }: ConnectionsViewProps) {
  const { t } = useI18n();
  const [integrations, setIntegrations] = useState<IntegrationPublic[]>(propIntegrations ?? []);
  const [connections, setConnections] = useState<IntegrationConnectionPublic[]>([]);
  const [deliveries, setDeliveries] = useState<IntegrationDeliveryPublic[]>([]);
  const [loading, setLoading] = useState(true);
  const [subTab, setSubTab] = useState<'routes' | 'monitoring'>('routes');
  const [error, setError] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState<string>('');
  const [showCreate, setShowCreate] = useState(false);
  const [selectedDelivery, setSelectedDelivery] = useState<IntegrationDeliveryPublic | null>(null);

  // Create form state
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [sourceIntegrationId, setSourceIntegrationId] = useState('');
  const [environment, setEnvironment] = useState<IntegrationEnvironment>('production');
  const [triggerEventsRaw, setTriggerEventsRaw] = useState('payment.completed');
  const [targetRows, setTargetRows] = useState<Array<{ targetIntegrationId: string; targetUrl: string; method: string }>>([
    { targetIntegrationId: '', targetUrl: '', method: 'POST' },
  ]);
  const [filters, setFilters] = useState<IntegrationFilterRule[]>([]);
  const [transformMode, setTransformMode] = useState<'passthrough' | 'rules' | 'template'>('passthrough');
  const [transformRules, setTransformRules] = useState<IntegrationTransformRule[]>([
    { op: 'rename', from: 'amount', to: 'total' },
  ]);
  const [templateJson, setTemplateJson] = useState('{\n  "order_total": "{{amount}}",\n  "email": "{{customer.email}}"\n}');
  const [previewPayload, setPreviewPayload] = useState('{\n  "amount": 15000,\n  "currency": "AOA",\n  "customer": { "email": "cliente@exemplo.ao" }\n}');
  const [previewResult, setPreviewResult] = useState<{ matched: boolean; transformed: Record<string, unknown> } | null>(null);
  const [saving, setSaving] = useState(false);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [intRes, connRes, delRes] = await Promise.all([
        apiRequest<{ integrations: IntegrationPublic[] }>('/api/integrations'),
        apiRequest<{ connections: IntegrationConnectionPublic[] }>('/api/integration-connections'),
        apiRequest<{ deliveries: IntegrationDeliveryPublic[] }>(
          `/api/integration-deliveries${statusFilter ? `?status=${encodeURIComponent(statusFilter)}` : ''}`
        ),
      ]);
      setIntegrations(intRes.integrations);
      setConnections(connRes.connections);
      setDeliveries(delRes.deliveries);
      if (!sourceIntegrationId && intRes.integrations.length > 0) {
        setSourceIntegrationId(intRes.integrations[0].id);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : t('Erro ao carregar regras.', 'Could not load rules.'));
    } finally {
      setLoading(false);
    }
  }, [sourceIntegrationId, statusFilter, t]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const integrationMap = new Map(integrations.map((i) => [i.id, i]));

  const buildTransformConfig = (): IntegrationTransformConfig => {
    if (transformMode === 'passthrough') return { mode: 'passthrough' };
    if (transformMode === 'rules') return { mode: 'rules', rules: transformRules };
    let parsed: Record<string, unknown> = {};
    try {
      parsed = JSON.parse(templateJson) as Record<string, unknown>;
    } catch {
      throw new Error(t('O formato JSON do modelo não é válido.', 'The JSON template format is invalid.'));
    }
    return { mode: 'template', template: parsed };
  };

  const handlePreview = async () => {
    setError(null);
    try {
      const payload = JSON.parse(previewPayload) as Record<string, unknown>;
      const transform = buildTransformConfig();
      const res = await apiRequest<{ matched: boolean; transformed: Record<string, unknown> }>(
        '/api/integration-connections/preview-transform',
        { method: 'POST', body: { payload, filters, transform } }
      );
      setPreviewResult(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : t('Não foi possível mostrar o exemplo.', 'Could not preview the example.'));
    }
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSaving(true);
    try {
      const transform = buildTransformConfig();
      const triggerEvents = triggerEventsRaw
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      const targets = targetRows
        .filter((t) => t.targetIntegrationId || t.targetUrl.trim())
        .map((t) => ({
          targetIntegrationId: t.targetIntegrationId || null,
          targetUrl: t.targetUrl.trim(),
          method: t.method || 'POST',
        }));

      await apiRequest('/api/integration-connections', {
        method: 'POST',
        body: {
          name,
          description,
          sourceIntegrationId,
          environment,
          triggerEvents: triggerEvents.length > 0 ? triggerEvents : ['*'],
          filters,
          transform,
          targets,
        },
      });
      setShowCreate(false);
      setName('');
      setDescription('');
      setPreviewResult(null);
      await loadData();
      onRefresh?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : t('Não foi possível criar a regra.', 'Could not create the rule.'));
    } finally {
      setSaving(false);
    }
  };

  const handleToggleConnection = async (conn: IntegrationConnectionPublic) => {
    const next = conn.status === 'active' ? 'suspended' : 'active';
    await apiRequest(`/api/integration-connections/${conn.id}`, {
      method: 'PATCH',
      body: { status: next },
    });
    await loadData();
  };

  const handleDeleteConnection = async (id: string) => {
    await apiRequest(`/api/integration-connections/${id}`, { method: 'DELETE' });
    await loadData();
    onRefresh?.();
  };

  const handleRetryDelivery = async (id: string) => {
    setError(null);
    try {
      const res = await apiRequest<{ delivery: IntegrationDeliveryPublic }>(
        `/api/integration-deliveries/${id}/retry`,
        { method: 'POST' }
      );
      setSelectedDelivery(res.delivery);
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : t('Não foi possível reenviar.', 'Could not resend.'));
    }
  };

  const handleProcessRetries = async () => {
    await apiRequest('/api/integration-deliveries/process-retries', { method: 'POST' });
    await loadData();
  };

  const deliveryStatusColor = (status: IntegrationDeliveryPublic['status']) => {
    const map: Record<string, string> = {
      delivered: 'text-emerald-700',
      retrying: 'text-amber-700',
      pending: 'text-blue-700',
      failed: 'text-rose-700',
      dlq: 'text-rose-800',
      loop_blocked: 'text-slate-600',
      filtered_out: 'text-slate-500',
    };
    return map[status] ?? 'text-slate-600';
  };

  const deliveryStatusLabel = (status: string) => {
    const map: Record<string, string> = {
      '': t('Todas', 'All'),
      delivered: t('Entregue', 'Delivered'),
      retrying: t('A tentar', 'Retrying'),
      pending: t('A aguardar', 'Pending'),
      failed: t('Com erro', 'Error'),
      dlq: t('Parada (erro)', 'Stopped (error)'),
      loop_blocked: t('Repetição bloqueada', 'Loop blocked'),
      filtered_out: t('Ignorada pelo filtro', 'Filtered out'),
    };
    return map[status] ?? status;
  };

  const envLabel = (env: IntegrationEnvironment) =>
    env === 'production'
      ? t('Produção', 'Production')
      : env === 'development'
        ? t('Desenvolvimento', 'Development')
        : t('Testes', 'Testing');

  return (
    <div className="space-y-6">
      {/* Vibrant Friendly Header Banner */}
      <section className="rounded-3xl bg-gradient-to-r from-[#7C3AED] via-[#8B5CF6] to-[#6366F1] text-white p-6 sm:p-7 flex flex-wrap items-center justify-between gap-4 border-b-[6px] border-[#5B21B6]/50 shadow-lg">
        <div className="flex items-center gap-4 min-w-0">
          <span className="w-14 h-14 rounded-2xl bg-white/20 border-2 border-white/30 flex items-center justify-center shrink-0">
            <GitBranch className="w-7 h-7 text-white" />
          </span>
          <div className="min-w-0">
            <h2 className="font-display text-2xl sm:text-3xl font-bold !text-white">
              {t('Regras de Envio', 'Routing Rules')}
            </h2>
            <p className="text-sm sm:text-base text-violet-100 font-semibold mt-0.5">
              {t(
                'Escolha quem manda o aviso e quem deve recebê-lo sozinho.',
                'Choose who sends each alert and who receives it automatically.'
              )}
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-3 shrink-0">
          <button
            type="button"
            onClick={() => void loadData()}
            className="kid-btn-white !border-white/70 text-violet-800 text-sm py-2.5 px-4"
          >
            <RefreshCw className="w-4 h-4" />
            <span>{t('Actualizar', 'Refresh')}</span>
          </button>
          <button
            type="button"
            onClick={() => setShowCreate(true)}
            disabled={integrations.length === 0}
            className="kid-btn-green text-sm py-2.5 px-5"
          >
            <Plus className="w-4 h-4 stroke-[2.5]" />
            <span>{t('Nova regra', 'New rule')}</span>
          </button>
        </div>
      </section>

      <div className="flex items-center gap-2 bg-white border-2 border-violet-100 p-1.5 rounded-2xl w-fit shadow-sm">
        <button
          type="button"
          onClick={() => setSubTab('routes')}
          className={`px-4 py-2 text-sm font-display font-bold rounded-xl cursor-pointer transition-all ${
            subTab === 'routes' ? 'bg-violet-600 text-white shadow-sm' : 'text-slate-600 hover:bg-violet-50'
          }`}
        >
          {t('Regras', 'Rules')} ({connections.length})
        </button>
        <button
          type="button"
          onClick={() => setSubTab('monitoring')}
          className={`px-4 py-2 text-sm font-display font-bold rounded-xl cursor-pointer transition-all ${
            subTab === 'monitoring' ? 'bg-violet-600 text-white shadow-sm' : 'text-slate-600 hover:bg-violet-50'
          }`}
        >
          {t('Entregas e Histórico', 'Deliveries & History')} ({deliveries.length})
        </button>
      </div>

      {error && (
        <div className="p-3 bg-rose-50 border border-rose-200 text-rose-800 text-xs rounded-lg flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {subTab === 'routes' && (
        <div className="space-y-4">
          {loading ? (
            <div className="p-8 bg-white border border-slate-200 rounded-2xl text-center text-sm text-slate-500">
              {t('A carregar regras...', 'Loading rules...')}
            </div>
          ) : connections.length === 0 ? (
            <div className="p-10 bg-white border border-slate-200 rounded-2xl text-center space-y-2">
              <GitBranch className="w-8 h-8 text-slate-300 mx-auto" />
              <p className="text-sm font-medium text-slate-800">{t('Ainda não criou nenhuma regra de envio', 'No routing rules yet')}</p>
              <p className="text-xs text-slate-500">
                {integrations.length === 0
                  ? t('Primeiro vá a "Minhas Apps" e adicione pelo menos uma app.', 'Go to "My Apps" first and add at least one app.')
                  : t('Clique em "Nova regra" para ligar uma app a outra em poucos segundos.', 'Click "New rule" to connect one app to another in seconds.')}
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-4">
              {connections.map((conn) => {
                const src = integrationMap.get(conn.sourceIntegrationId);
                return (
                  <div key={conn.id} className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div>
                        <div className="flex items-center gap-2 flex-wrap">
                          <h3 className="text-sm font-semibold text-slate-900">{conn.name}</h3>
                          <span
                            className={`text-xs font-semibold ${
                              conn.status === 'active' ? 'text-emerald-700' : 'text-slate-500'
                            }`}
                          >
                            {conn.status === 'active' ? t('Ligada', 'Active') : t('Pausada', 'Paused')}
                          </span>
                          <span className="text-slate-300" aria-hidden="true">·</span>
                          <span className="text-xs text-slate-500">
                            {envLabel(conn.environment)}
                          </span>
                        </div>
                        {conn.description && <p className="text-xs text-slate-500 mt-1">{conn.description}</p>}
                      </div>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => void handleToggleConnection(conn)}
                          className="px-2.5 py-1.5 text-xs font-medium bg-white border border-slate-200 hover:bg-slate-50 text-slate-700 rounded-lg cursor-pointer"
                        >
                          {conn.status === 'active' ? t('Pausar', 'Pause') : t('Ligar', 'Enable')}
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleDeleteConnection(conn.id)}
                          className="p-1.5 text-slate-500 hover:text-rose-600 bg-white border border-slate-200 rounded-lg cursor-pointer"
                          title={t('Apagar regra', 'Delete rule')}
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>

                    {/* Visual Flow Row */}
                    <div className="flex flex-wrap items-center gap-3 p-3 bg-slate-50 border border-slate-100 rounded-xl">
                      <div className="flex items-center gap-2 px-3 py-1.5 bg-white border border-slate-200 rounded-lg text-xs font-medium text-slate-800">
                        <span
                          className="w-2.5 h-2.5 rounded-full shrink-0"
                          style={{ backgroundColor: src?.color ?? '#334155' }}
                        />
                        <span>{src?.name ?? conn.sourceIntegrationId}</span>
                      </div>
                      <ArrowRight className="w-4 h-4 text-slate-400 shrink-0" />
                      <div className="px-2.5 py-1 bg-slate-900 text-white rounded-md text-[11px] font-mono">
                        {conn.triggerEvents.join(', ')}
                      </div>
                      <ArrowRight className="w-4 h-4 text-slate-400 shrink-0" />
                      <div className="flex flex-wrap items-center gap-2">
                        {conn.targets.map((tgtItem) => {
                          const tgt = tgtItem.targetIntegrationId ? integrationMap.get(tgtItem.targetIntegrationId) : null;
                          return (
                            <div
                              key={tgtItem.id}
                              className="flex items-center gap-1.5 px-3 py-1.5 bg-white border border-slate-200 rounded-lg text-xs text-slate-700"
                            >
                              {tgt && (
                                <span
                                  className="w-2.5 h-2.5 rounded-full shrink-0"
                                  style={{ backgroundColor: tgt.color }}
                                />
                              )}
                              <span className="font-medium">
                                {tgt?.name ?? (tgtItem.targetUrl ? new URL(tgtItem.targetUrl).host : t('Destino', 'Destination'))}
                              </span>
                              <span className="text-[10px] text-slate-400 font-mono">{tgtItem.method}</span>
                            </div>
                          );
                        })}
                        {conn.targets.length === 0 && (
                          <span className="text-xs text-slate-400">{t('Sem destinos ainda', 'No destinations yet')}</span>
                        )}
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-4 text-[11px] text-slate-500 tabular-nums">
                      <span>{t('Condições', 'Conditions')}: {conn.filters.length}</span>
                      <span>
                        {t('Dados', 'Data')}:{' '}
                        {conn.transform.mode === 'passthrough'
                          ? t('iguais ao original', 'same as original')
                          : conn.transform.mode === 'rules'
                            ? t('ajustados por regras', 'adjusted by rules')
                            : t('modelo JSON', 'JSON template')}
                      </span>
                      <span>{t('Tentativas máx.', 'Max tries')}: {conn.maxRetries}</span>
                      <span>{t('Tempo limite', 'Timeout')}: {conn.timeoutMs} ms</span>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {subTab === 'monitoring' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              {['', 'delivered', 'retrying', 'dlq', 'failed', 'loop_blocked'].map((st) => (
                <button
                  key={st || 'all'}
                  type="button"
                  onClick={() => setStatusFilter(st)}
                  className={`px-3 py-1.5 text-xs font-medium rounded-lg border cursor-pointer ${
                    statusFilter === st
                      ? 'bg-[#0F172A] text-white border-[#0F172A]'
                      : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                  }`}
                >
                  {deliveryStatusLabel(st)}
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={() => void handleProcessRetries()}
              className="px-3 py-1.5 text-xs font-medium bg-white border border-slate-200 hover:bg-slate-50 text-slate-700 rounded-lg flex items-center gap-1.5 cursor-pointer"
            >
              <Play className="w-3.5 h-3.5" />
              {t('Reenviar pendentes', 'Resend pending')}
            </button>
          </div>

          <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 text-slate-500 border-b border-slate-200">
                  <tr>
                    <th className="px-4 py-3 font-medium">{t('Aviso', 'Alert')}</th>
                    <th className="px-4 py-3 font-medium">{t('De', 'From')}</th>
                    <th className="px-4 py-3 font-medium">{t('Para', 'To')}</th>
                    <th className="px-4 py-3 font-medium">{t('Estado', 'Status')}</th>
                    <th className="px-4 py-3 font-medium">HTTP</th>
                    <th className="px-4 py-3 font-medium">{t('Tempo', 'Time')}</th>
                    <th className="px-4 py-3 font-medium">{t('Tentativas', 'Tries')}</th>
                    <th className="px-4 py-3 font-medium">{t('Acção', 'Action')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {deliveries.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="px-4 py-8 text-center text-slate-400">
                        {t('Ainda não há envios aqui.', 'No deliveries here yet.')}
                      </td>
                    </tr>
                  ) : (
                    deliveries.map((d) => {
                      const src = integrationMap.get(d.sourceIntegrationId);
                      return (
                        <tr key={d.id} className="hover:bg-slate-50">
                          <td className="px-4 py-3 font-mono text-slate-800">{d.eventName}</td>
                          <td className="px-4 py-3">
                            <span className="inline-flex items-center gap-1.5 text-slate-700">
                              <span
                                className="w-2 h-2 rounded-full"
                                style={{ backgroundColor: src?.color ?? '#334155' }}
                              />
                              {src?.name ?? d.sourceIntegrationId.slice(0, 10)}
                            </span>
                          </td>
                          <td className="px-4 py-3 font-mono text-slate-500 max-w-[200px] truncate">
                            {d.targetUrl || d.targetIntegrationId || '—'}
                          </td>
                          <td className="px-4 py-3">
                            <span className={`font-semibold ${deliveryStatusColor(d.status)}`}>
                              {deliveryStatusLabel(d.status)}
                            </span>
                          </td>
                          <td className="px-4 py-3 font-mono text-slate-700 tabular-nums">{d.httpStatus ?? '—'}</td>
                          <td className="px-4 py-3 text-slate-600 tabular-nums">{d.latencyMs !== null ? `${d.latencyMs} ms` : '—'}</td>
                          <td className="px-4 py-3 text-slate-600 tabular-nums">{d.attemptCount}/{d.maxRetries}</td>
                          <td className="px-4 py-3">
                            <div className="flex items-center gap-2">
                              <button
                                type="button"
                                onClick={() => setSelectedDelivery(d)}
                                className="text-xs font-medium text-[#1D4ED8] hover:underline cursor-pointer"
                              >
                                {t('Ver', 'View')}
                              </button>
                              {['failed', 'dlq', 'retrying'].includes(d.status) && (
                                <button
                                  type="button"
                                  onClick={() => void handleRetryDelivery(d.id)}
                                  className="text-xs font-medium text-slate-700 hover:text-slate-900 flex items-center gap-1 cursor-pointer"
                                >
                                  <RotateCcw className="w-3 h-3" />
                                  {t('Reenviar', 'Resend')}
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* Create Connection Modal */}
      {showCreate && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-slate-200 shadow-2xl w-full max-w-3xl max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between px-6 py-4 border-b border-slate-100 sticky top-0 bg-white">
              <h3 className="text-base font-semibold text-slate-900">{t('Nova regra de envio', 'New routing rule')}</h3>
              <button type="button" onClick={() => setShowCreate(false)} className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer" aria-label={t('Fechar', 'Close')}>
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={(e) => void handleCreate(e)} className="p-6 space-y-5">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">{t('Nome da regra *', 'Rule name *')}</label>
                  <input
                    required
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder={t('Ex.: Loja Online → CRM e ERP', 'E.g. Online Store → CRM & ERP')}
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:border-[#1D4ED8]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">{t('De que app vem o aviso? *', 'Which app sends it? *')}</label>
                  <select
                    value={sourceIntegrationId}
                    onChange={(e) => setSourceIntegrationId(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg bg-white"
                  >
                    {integrations.map((i) => (
                      <option key={i.id} value={i.id}>{i.name} ({envLabel(i.environment)})</option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">{t('Quais avisos? (vírgula ou * para todos)', 'Which alerts? (comma or * for all)')}</label>
                  <input
                    value={triggerEventsRaw}
                    onChange={(e) => setTriggerEventsRaw(e.target.value)}
                    placeholder="payment.completed, order.created"
                    className="w-full px-3 py-2 text-sm font-mono border border-slate-200 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">{t('Ambiente', 'Environment')}</label>
                  <select
                    value={environment}
                    onChange={(e) => setEnvironment(e.target.value as IntegrationEnvironment)}
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg bg-white"
                  >
                    <option value="production">{t('Produção (Real)', 'Production (Live)')}</option>
                    <option value="development">{t('Desenvolvimento', 'Development')}</option>
                    <option value="test">{t('Testes', 'Testing')}</option>
                  </select>
                </div>
              </div>

              <div>
                <div className="flex items-center justify-between mb-2">
                  <label className="text-xs font-medium text-slate-700">{t('Para onde enviar? (pode escolher vários)', 'Send to which apps? (one or more)')}</label>
                  <button
                    type="button"
                    onClick={() => setTargetRows((r) => [...r, { targetIntegrationId: '', targetUrl: '', method: 'POST' }])}
                    className="text-xs font-medium text-[#1D4ED8] hover:underline cursor-pointer"
                  >
                    {t('+ Adicionar destino', '+ Add destination')}
                  </button>
                </div>
                <div className="space-y-2">
                  {targetRows.map((row, idx) => (
                    <div key={idx} className="grid grid-cols-1 sm:grid-cols-12 gap-2">
                      <select
                        value={row.targetIntegrationId}
                        onChange={(e) =>
                          setTargetRows((prev) =>
                            prev.map((x, i) => (i === idx ? { ...x, targetIntegrationId: e.target.value } : x))
                          )
                        }
                        className="sm:col-span-4 px-2.5 py-2 text-xs border border-slate-200 rounded-lg bg-white"
                      >
                        <option value="">{t('Link externo', 'External link')}</option>
                        {integrations
                          .filter((i) => i.id !== sourceIntegrationId)
                          .map((i) => (
                            <option key={i.id} value={i.id}>{i.name}</option>
                          ))}
                      </select>
                      <input
                        value={row.targetUrl}
                        onChange={(e) =>
                          setTargetRows((prev) =>
                            prev.map((x, i) => (i === idx ? { ...x, targetUrl: e.target.value } : x))
                          )
                        }
                        placeholder="https://destino.exemplo.com/webhook"
                        className="sm:col-span-6 px-2.5 py-2 text-xs font-mono border border-slate-200 rounded-lg"
                      />
                      <select
                        value={row.method}
                        onChange={(e) =>
                          setTargetRows((prev) =>
                            prev.map((x, i) => (i === idx ? { ...x, method: e.target.value } : x))
                          )
                        }
                        className="sm:col-span-2 px-2 py-2 text-xs border border-slate-200 rounded-lg bg-white"
                      >
                        <option value="POST">POST</option>
                        <option value="PUT">PUT</option>
                        <option value="PATCH">PATCH</option>
                      </select>
                    </div>
                  ))}
                </div>
              </div>

              {/* Declarative Filter */}
              <div className="p-4 bg-slate-50 border border-slate-200 rounded-xl space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-slate-800">{t('Só enviar se... (opcional)', 'Only send when... (optional)')}</span>
                  <button
                    type="button"
                    onClick={() => setFilters((f) => [...f, { field: 'status', operator: 'eq', value: 'paid' }])}
                    className="text-xs font-medium text-[#1D4ED8] hover:underline cursor-pointer"
                  >
                    {t('+ Condição', '+ Condition')}
                  </button>
                </div>
                {filters.map((f, idx) => (
                  <div key={idx} className="grid grid-cols-12 gap-2 items-center">
                    <input
                      value={f.field}
                      onChange={(e) => setFilters((prev) => prev.map((x, i) => (i === idx ? { ...x, field: e.target.value } : x)))}
                      placeholder={t('campo (ex. amount)', 'field (e.g. amount)')}
                      className="col-span-4 px-2 py-1.5 text-xs font-mono bg-white border border-slate-200 rounded-lg"
                    />
                    <select
                      value={f.operator}
                      onChange={(e) =>
                        setFilters((prev) =>
                          prev.map((x, i) => (i === idx ? { ...x, operator: e.target.value as IntegrationFilterRule['operator'] } : x))
                        )
                      }
                      className="col-span-3 px-2 py-1.5 text-xs bg-white border border-slate-200 rounded-lg"
                    >
                      <option value="eq">{t('igual (=)', 'equals (=)')}</option>
                      <option value="neq">{t('diferente (!=)', 'not equal (!=)')}</option>
                      <option value="gt">{t('maior (>)', 'greater (>)')}</option>
                      <option value="gte">{t('maior ou igual (>=)', 'at least (>=)')}</option>
                      <option value="lt">{t('menor (<)', 'less (<)')}</option>
                      <option value="contains">{t('contém', 'contains')}</option>
                      <option value="exists">{t('existe', 'exists')}</option>
                    </select>
                    <input
                      value={String(f.value ?? '')}
                      onChange={(e) => setFilters((prev) => prev.map((x, i) => (i === idx ? { ...x, value: e.target.value } : x)))}
                      placeholder={t('valor', 'value')}
                      className="col-span-4 px-2 py-1.5 text-xs bg-white border border-slate-200 rounded-lg"
                    />
                    <button
                      type="button"
                      onClick={() => setFilters((prev) => prev.filter((_, i) => i !== idx))}
                      className="col-span-1 text-slate-400 hover:text-rose-600 cursor-pointer"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                ))}
              </div>

              {/* Safe Declarative Transform */}
              <div className="p-4 bg-slate-50 border border-slate-200 rounded-xl space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-slate-800">
                    {t('Mudar dados antes de enviar (opcional)', 'Change data before sending (optional)')}
                  </span>
                  <div className="flex items-center gap-1">
                    {(['passthrough', 'rules', 'template'] as const).map((m) => (
                      <button
                        key={m}
                        type="button"
                        onClick={() => setTransformMode(m)}
                        className={`px-2.5 py-1 text-[11px] font-medium rounded-md cursor-pointer ${
                          transformMode === m ? 'bg-[#0F172A] text-white' : 'bg-white text-slate-600 border border-slate-200'
                        }`}
                      >
                        {m === 'passthrough' ? t('Original', 'Original') : m === 'rules' ? t('Regras simples', 'Simple rules') : 'JSON'}
                      </button>
                    ))}
                  </div>
                </div>

                {transformMode === 'rules' && (
                  <div className="space-y-2">
                    {transformRules.map((rule, idx) => (
                      <div key={idx} className="grid grid-cols-12 gap-2 items-center">
                        <select
                          value={rule.op}
                          onChange={(e) =>
                            setTransformRules((prev) =>
                              prev.map((r, i) => (i === idx ? { ...r, op: e.target.value as IntegrationTransformRule['op'] } : r))
                            )
                          }
                          className="col-span-3 px-2 py-1.5 text-xs bg-white border border-slate-200 rounded-lg"
                        >
                          <option value="rename">{t('Mudar nome', 'Rename')}</option>
                          <option value="map">{t('Copiar para', 'Copy to')}</option>
                          <option value="remove">{t('Tirar campo', 'Remove')}</option>
                          <option value="set">{t('Definir valor', 'Set value')}</option>
                          <option value="default">{t('Valor se vazio', 'Default if empty')}</option>
                          <option value="format">{t('Formatar', 'Format')}</option>
                        </select>
                        <input
                          value={rule.from ?? ''}
                          onChange={(e) =>
                            setTransformRules((prev) => prev.map((r, i) => (i === idx ? { ...r, from: e.target.value } : r)))
                          }
                          placeholder={t('origem (ex. amount)', 'from (e.g. amount)')}
                          className="col-span-4 px-2 py-1.5 text-xs font-mono bg-white border border-slate-200 rounded-lg"
                        />
                        <input
                          value={rule.op === 'set' || rule.op === 'default' ? String(rule.value ?? '') : rule.to ?? ''}
                          onChange={(e) =>
                            setTransformRules((prev) =>
                              prev.map((r, i) =>
                                i === idx
                                  ? rule.op === 'set' || rule.op === 'default'
                                    ? { ...r, value: e.target.value }
                                    : { ...r, to: e.target.value }
                                  : r
                              )
                            )
                          }
                          placeholder={rule.op === 'set' ? t('valor', 'value') : t('destino', 'to')}
                          className="col-span-4 px-2 py-1.5 text-xs font-mono bg-white border border-slate-200 rounded-lg"
                        />
                        <button
                          type="button"
                          onClick={() => setTransformRules((prev) => prev.filter((_, i) => i !== idx))}
                          className="col-span-1 text-slate-400 hover:text-rose-600 cursor-pointer"
                        >
                          <X className="w-4 h-4" />
                        </button>
                      </div>
                    ))}
                    <button
                      type="button"
                      onClick={() => setTransformRules((prev) => [...prev, { op: 'rename', from: '', to: '' }])}
                      className="text-xs font-medium text-[#1D4ED8] hover:underline cursor-pointer"
                    >
                      {t('+ Adicionar mudança', '+ Add change')}
                    </button>
                  </div>
                )}

                {transformMode === 'template' && (
                  <textarea
                    rows={4}
                    value={templateJson}
                    onChange={(e) => setTemplateJson(e.target.value)}
                    className="w-full px-3 py-2 text-xs font-mono bg-white border border-slate-200 rounded-lg"
                  />
                )}

                <div className="pt-2 border-t border-slate-200 space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-medium text-slate-600">{t('Testar com um exemplo', 'Try with an example')}</span>
                    <button
                      type="button"
                      onClick={() => void handlePreview()}
                      className="px-2.5 py-1 text-[11px] font-medium bg-white border border-slate-200 hover:bg-slate-100 rounded-md cursor-pointer"
                    >
                      {t('Ver resultado', 'Preview result')}
                    </button>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <textarea
                      rows={3}
                      value={previewPayload}
                      onChange={(e) => setPreviewPayload(e.target.value)}
                      className="px-2.5 py-1.5 text-[11px] font-mono bg-white border border-slate-200 rounded-lg"
                    />
                    <div className="px-2.5 py-1.5 text-[11px] font-mono bg-slate-900 text-slate-100 rounded-lg overflow-auto max-h-28">
                      {previewResult ? (
                        <>
                          <div className={previewResult.matched ? 'text-emerald-400 mb-1' : 'text-amber-400 mb-1'}>
                            {previewResult.matched ? t('Vai ser enviado', 'Will be sent') : t('Bloqueado pela condição', 'Blocked by condition')}
                          </div>
                          <pre>{JSON.stringify(previewResult.transformed, null, 2)}</pre>
                        </>
                      ) : (
                        <span className="text-slate-400">{t('Clique em "Ver resultado"', 'Click "Preview result"')}</span>
                      )}
                    </div>
                  </div>
                </div>
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowCreate(false)}
                  className="px-4 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 cursor-pointer"
                >
                  {t('Cancelar', 'Cancel')}
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-5 py-2 text-xs font-medium text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-lg cursor-pointer"
                >
                  {saving ? t('A guardar...', 'Saving...') : t('Criar regra', 'Create rule')}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Delivery Trace Modal */}
      {selectedDelivery && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-slate-200 shadow-2xl w-full max-w-2xl max-h-[85vh] overflow-y-auto">
            <div className="flex items-center justify-between px-6 py-4 border-b border-slate-100">
              <div className="flex items-center gap-2">
                <Activity className="w-4 h-4 text-slate-700" />
                <h3 className="text-sm font-semibold text-slate-900">{t('Detalhes da entrega', 'Delivery details')}</h3>
              </div>
              <button type="button" onClick={() => setSelectedDelivery(null)} className="text-slate-400 hover:text-slate-700 cursor-pointer" aria-label={t('Fechar', 'Close')}>
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-6 space-y-4 text-xs">
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div className="p-3 bg-slate-50 rounded-xl">
                  <div className="text-slate-500">{t('Estado', 'Status')}</div>
                  <div className={`font-semibold mt-0.5 ${deliveryStatusColor(selectedDelivery.status)}`}>
                    {deliveryStatusLabel(selectedDelivery.status)}
                  </div>
                </div>
                <div className="p-3 bg-slate-50 rounded-xl">
                  <div className="text-slate-500">HTTP</div>
                  <div className="font-semibold text-slate-900 mt-0.5 tabular-nums">{selectedDelivery.httpStatus ?? '—'}</div>
                </div>
                <div className="p-3 bg-slate-50 rounded-xl">
                  <div className="text-slate-500">{t('Tempo', 'Time')}</div>
                  <div className="font-semibold text-slate-900 mt-0.5 tabular-nums">{selectedDelivery.latencyMs ?? 0} ms</div>
                </div>
                <div className="p-3 bg-slate-50 rounded-xl">
                  <div className="text-slate-500">{t('Passos', 'Steps')}</div>
                  <div className="font-semibold text-slate-900 mt-0.5 tabular-nums">{selectedDelivery.hopCount}</div>
                </div>
              </div>
              <div>
                <div className="font-medium text-slate-700 mb-1">{t('Código de rastreio', 'Tracking details')}</div>
                <div className="font-mono bg-slate-50 border border-slate-200 rounded-lg p-2.5 text-[11px] break-all">
                  <div>Trace: {selectedDelivery.traceId}</div>
                  <div>{t('Caminho', 'Path')}: {selectedDelivery.traceIntegrationIds.join(' → ')}</div>
                  <div>{t('Chave única', 'Unique key')}: {selectedDelivery.idempotencyKey}</div>
                </div>
              </div>
              {selectedDelivery.errorMessage && (
                <div className="p-3 bg-rose-50 border border-rose-200 rounded-lg text-rose-800">
                  {selectedDelivery.errorMessage}
                </div>
              )}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <div className="font-medium text-slate-700 mb-1">{t('Dados recebidos', 'Received data')}</div>
                  <pre className="p-2.5 bg-slate-900 text-slate-100 rounded-lg text-[11px] overflow-auto max-h-40">
                    {JSON.stringify(selectedDelivery.originalPayload, null, 2)}
                  </pre>
                </div>
                <div>
                  <div className="font-medium text-slate-700 mb-1">{t('Dados enviados', 'Sent data')}</div>
                  <pre className="p-2.5 bg-slate-900 text-slate-100 rounded-lg text-[11px] overflow-auto max-h-40">
                    {JSON.stringify(selectedDelivery.transformedPayload, null, 2)}
                  </pre>
                </div>
              </div>
              <div>
                <div className="font-medium text-slate-700 mb-1">{t('Tentativas', 'Tries')} ({selectedDelivery.attempts.length})</div>
                <div className="space-y-1.5">
                  {selectedDelivery.attempts.map((a) => (
                    <div key={a.attempt} className="flex items-center justify-between p-2.5 bg-slate-50 border border-slate-200 rounded-lg">
                      <span className="flex items-center gap-1.5 tabular-nums">
                        {a.error ? <AlertTriangle className="w-3.5 h-3.5 text-rose-500" /> : <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500" />}
                        {t(`Tentativa #${a.attempt}`, `Try #${a.attempt}`)} · HTTP {a.httpStatus ?? '—'} · {a.latencyMs} ms
                      </span>
                      <span className="text-slate-400 flex items-center gap-1 tabular-nums">
                        <Clock className="w-3 h-3" />
                        {new Date(a.at).toLocaleString()}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
              {['failed', 'dlq', 'retrying'].includes(selectedDelivery.status) && (
                <div className="flex justify-end">
                  <button
                    type="button"
                    onClick={() => void handleRetryDelivery(selectedDelivery.id)}
                    className="px-4 py-2 text-xs font-medium text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-lg flex items-center gap-1.5 cursor-pointer"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    {t('Reenviar agora', 'Resend now')}
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
