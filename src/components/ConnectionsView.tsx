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

interface ConnectionsViewProps {
  integrations?: IntegrationPublic[];
  onRefresh?: () => void;
}

export function ConnectionsView({ integrations: propIntegrations, onRefresh }: ConnectionsViewProps) {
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
      setError(err instanceof Error ? err.message : 'Erro ao carregar ligações.');
    } finally {
      setLoading(false);
    }
  }, [sourceIntegrationId, statusFilter]);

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
      throw new Error('JSON do template de transformação inválido.');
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
        { method: 'POST', body: JSON.stringify({ payload, filters, transform }) }
      );
      setPreviewResult(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao pré-visualizar transformação.');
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
        body: JSON.stringify({
          name,
          description,
          sourceIntegrationId,
          environment,
          triggerEvents: triggerEvents.length > 0 ? triggerEvents : ['*'],
          filters,
          transform,
          targets,
        }),
      });
      setShowCreate(false);
      setName('');
      setDescription('');
      setPreviewResult(null);
      await loadData();
      onRefresh?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Não foi possível criar a ligação.');
    } finally {
      setSaving(false);
    }
  };

  const handleToggleConnection = async (conn: IntegrationConnectionPublic) => {
    const next = conn.status === 'active' ? 'suspended' : 'active';
    await apiRequest(`/api/integration-connections/${conn.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ status: next }),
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
      setError(err instanceof Error ? err.message : 'Erro ao reenviar entrega.');
    }
  };

  const handleProcessRetries = async () => {
    await apiRequest('/api/integration-deliveries/process-retries', { method: 'POST' });
    await loadData();
  };

  const statusBadge = (status: IntegrationDeliveryPublic['status']) => {
    const map: Record<string, string> = {
      delivered: 'bg-emerald-50 text-emerald-700 border-emerald-200',
      retrying: 'bg-amber-50 text-amber-700 border-amber-200',
      pending: 'bg-blue-50 text-blue-700 border-blue-200',
      failed: 'bg-rose-50 text-rose-700 border-rose-200',
      dlq: 'bg-rose-100 text-rose-800 border-rose-300',
      loop_blocked: 'bg-slate-100 text-slate-700 border-slate-300',
      filtered_out: 'bg-slate-50 text-slate-500 border-slate-200',
    };
    return map[status] ?? 'bg-slate-50 text-slate-600 border-slate-200';
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-semibold text-slate-900 flex items-center gap-2">
            <GitBranch className="w-5 h-5 text-slate-700" />
            Ligações e Encaminhamento
          </h2>
          <p className="text-sm text-slate-500 mt-1">
            Encaminhe eventos entre aplicações (1→1, 1→N, N→1, N→N) com filtros, transformação declarativa e protecção anti-loop.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void loadData()}
            className="px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 flex items-center gap-1.5 cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Actualizar
          </button>
          <button
            type="button"
            onClick={() => setShowCreate(true)}
            disabled={integrations.length === 0}
            className="px-4 py-2 text-xs font-medium text-white bg-[#0F172A] hover:bg-slate-800 disabled:opacity-50 rounded-lg flex items-center gap-1.5 cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            Nova ligação
          </button>
        </div>
      </div>

      <div className="flex items-center gap-1 bg-slate-100 p-1 rounded-xl w-fit">
        <button
          type="button"
          onClick={() => setSubTab('routes')}
          className={`px-3.5 py-1.5 text-xs font-medium rounded-lg cursor-pointer ${
            subTab === 'routes' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          Rotas ({connections.length})
        </button>
        <button
          type="button"
          onClick={() => setSubTab('monitoring')}
          className={`px-3.5 py-1.5 text-xs font-medium rounded-lg cursor-pointer ${
            subTab === 'monitoring' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          Monitorização e Entregas ({deliveries.length})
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
              A carregar ligações...
            </div>
          ) : connections.length === 0 ? (
            <div className="p-10 bg-white border border-slate-200 rounded-2xl text-center space-y-2">
              <GitBranch className="w-8 h-8 text-slate-300 mx-auto" />
              <p className="text-sm font-medium text-slate-800">Ainda não existem ligações configuradas</p>
              <p className="text-xs text-slate-500">
                {integrations.length === 0
                  ? 'Crie primeiro uma integração para poder ligar aplicações.'
                  : 'Clique em "Nova ligação" para encaminhar eventos de uma origem para um ou mais destinos.'}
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
                            className={`text-[11px] px-2 py-0.5 rounded border font-medium ${
                              conn.status === 'active'
                                ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                : 'bg-slate-100 text-slate-600 border-slate-200'
                            }`}
                          >
                            {conn.status === 'active' ? 'Activa' : 'Suspensa'}
                          </span>
                          <span className="text-[11px] px-2 py-0.5 rounded bg-slate-100 text-slate-600">
                            {conn.environment}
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
                          {conn.status === 'active' ? 'Suspender' : 'Activar'}
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleDeleteConnection(conn.id)}
                          className="p-1.5 text-slate-500 hover:text-rose-600 bg-white border border-slate-200 rounded-lg cursor-pointer"
                          title="Eliminar ligação"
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
                        {conn.targets.map((t) => {
                          const tgt = t.targetIntegrationId ? integrationMap.get(t.targetIntegrationId) : null;
                          return (
                            <div
                              key={t.id}
                              className="flex items-center gap-1.5 px-3 py-1.5 bg-white border border-slate-200 rounded-lg text-xs text-slate-700"
                            >
                              {tgt && (
                                <span
                                  className="w-2.5 h-2.5 rounded-full shrink-0"
                                  style={{ backgroundColor: tgt.color }}
                                />
                              )}
                              <span className="font-medium">
                                {tgt?.name ?? (t.targetUrl ? new URL(t.targetUrl).host : 'Destino')}
                              </span>
                              <span className="text-[10px] text-slate-400 font-mono">{t.method}</span>
                            </div>
                          );
                        })}
                        {conn.targets.length === 0 && (
                          <span className="text-xs text-slate-400">Sem destinos</span>
                        )}
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-4 text-[11px] text-slate-500">
                      <span>Filtros: {conn.filters.length}</span>
                      <span>Transformação: {conn.transform.mode}</span>
                      <span>Tentativas máx.: {conn.maxRetries}</span>
                      <span>Timeout: {conn.timeoutMs} ms</span>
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
                  {st === '' ? 'Todas' : st === 'loop_blocked' ? 'Loop bloqueado' : st.toUpperCase()}
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={() => void handleProcessRetries()}
              className="px-3 py-1.5 text-xs font-medium bg-white border border-slate-200 hover:bg-slate-50 text-slate-700 rounded-lg flex items-center gap-1.5 cursor-pointer"
            >
              <Play className="w-3.5 h-3.5" />
              Processar retries pendentes
            </button>
          </div>

          <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 text-slate-500 border-b border-slate-200">
                  <tr>
                    <th className="px-4 py-3 font-medium">Evento</th>
                    <th className="px-4 py-3 font-medium">Origem</th>
                    <th className="px-4 py-3 font-medium">Destino</th>
                    <th className="px-4 py-3 font-medium">Estado</th>
                    <th className="px-4 py-3 font-medium">HTTP</th>
                    <th className="px-4 py-3 font-medium">Latência</th>
                    <th className="px-4 py-3 font-medium">Tentativas</th>
                    <th className="px-4 py-3 font-medium">Acção</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {deliveries.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="px-4 py-8 text-center text-slate-400">
                        Nenhuma entrega registada para este filtro.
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
                            {d.targetUrl || d.targetIntegrationId || '-'}
                          </td>
                          <td className="px-4 py-3">
                            <span className={`px-2 py-0.5 rounded border text-[11px] font-medium ${statusBadge(d.status)}`}>
                              {d.status}
                            </span>
                          </td>
                          <td className="px-4 py-3 font-mono text-slate-700">{d.httpStatus ?? '-'}</td>
                          <td className="px-4 py-3 text-slate-600">{d.latencyMs !== null ? `${d.latencyMs} ms` : '-'}</td>
                          <td className="px-4 py-3 text-slate-600">{d.attemptCount}/{d.maxRetries}</td>
                          <td className="px-4 py-3">
                            <div className="flex items-center gap-2">
                              <button
                                type="button"
                                onClick={() => setSelectedDelivery(d)}
                                className="text-xs font-medium text-[#1D4ED8] hover:underline cursor-pointer"
                              >
                                Detalhes
                              </button>
                              {['failed', 'dlq', 'retrying'].includes(d.status) && (
                                <button
                                  type="button"
                                  onClick={() => void handleRetryDelivery(d.id)}
                                  className="text-xs font-medium text-slate-700 hover:text-slate-900 flex items-center gap-1 cursor-pointer"
                                >
                                  <RotateCcw className="w-3 h-3" />
                                  Reenviar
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
              <h3 className="text-base font-semibold text-slate-900">Nova ligação entre integrações</h3>
              <button type="button" onClick={() => setShowCreate(false)} className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer">
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={(e) => void handleCreate(e)} className="p-6 space-y-5">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Nome da ligação *</label>
                  <input
                    required
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="Ex.: Loja Online → CRM e ERP"
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:border-[#1D4ED8]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Integração de origem *</label>
                  <select
                    value={sourceIntegrationId}
                    onChange={(e) => setSourceIntegrationId(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg bg-white"
                  >
                    {integrations.map((i) => (
                      <option key={i.id} value={i.id}>{i.name} ({i.environment})</option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Eventos disparadores (vírgula ou *)</label>
                  <input
                    value={triggerEventsRaw}
                    onChange={(e) => setTriggerEventsRaw(e.target.value)}
                    placeholder="payment.completed, order.created"
                    className="w-full px-3 py-2 text-sm font-mono border border-slate-200 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Ambiente</label>
                  <select
                    value={environment}
                    onChange={(e) => setEnvironment(e.target.value as IntegrationEnvironment)}
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg bg-white"
                  >
                    <option value="production">Produção</option>
                    <option value="development">Desenvolvimento</option>
                    <option value="test">Testes</option>
                  </select>
                </div>
              </div>

              <div>
                <div className="flex items-center justify-between mb-2">
                  <label className="text-xs font-medium text-slate-700">Destinos (suporta 1→N)</label>
                  <button
                    type="button"
                    onClick={() => setTargetRows((r) => [...r, { targetIntegrationId: '', targetUrl: '', method: 'POST' }])}
                    className="text-xs font-medium text-[#1D4ED8] hover:underline cursor-pointer"
                  >
                    + Adicionar destino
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
                        <option value="">URL externa directa</option>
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
                  <span className="text-xs font-semibold text-slate-800">Filtros condicionais</span>
                  <button
                    type="button"
                    onClick={() => setFilters((f) => [...f, { field: 'status', operator: 'eq', value: 'paid' }])}
                    className="text-xs font-medium text-[#1D4ED8] hover:underline cursor-pointer"
                  >
                    + Filtro
                  </button>
                </div>
                {filters.map((f, idx) => (
                  <div key={idx} className="grid grid-cols-12 gap-2 items-center">
                    <input
                      value={f.field}
                      onChange={(e) => setFilters((prev) => prev.map((x, i) => (i === idx ? { ...x, field: e.target.value } : x)))}
                      placeholder="campo (ex. amount)"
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
                      <option value="eq">igual (=)</option>
                      <option value="neq">diferente (!=)</option>
                      <option value="gt">maior (&gt;)</option>
                      <option value="gte">maior ou igual (&gt;=)</option>
                      <option value="lt">menor (&lt;)</option>
                      <option value="contains">contém</option>
                      <option value="exists">existe</option>
                    </select>
                    <input
                      value={String(f.value ?? '')}
                      onChange={(e) => setFilters((prev) => prev.map((x, i) => (i === idx ? { ...x, value: e.target.value } : x)))}
                      placeholder="valor"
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
                    Transformação declarativa de payload (segura, sem execução de código)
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
                        {m === 'passthrough' ? 'Original' : m === 'rules' ? 'Regras' : 'JSON Template'}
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
                          <option value="rename">Renomear</option>
                          <option value="map">Mapear</option>
                          <option value="remove">Remover</option>
                          <option value="set">Definir valor</option>
                          <option value="default">Padrão se vazio</option>
                          <option value="format">Formatar</option>
                        </select>
                        <input
                          value={rule.from ?? ''}
                          onChange={(e) =>
                            setTransformRules((prev) => prev.map((r, i) => (i === idx ? { ...r, from: e.target.value } : r)))
                          }
                          placeholder="origem (ex. amount)"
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
                          placeholder={rule.op === 'set' ? 'valor' : 'destino'}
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
                      + Adicionar regra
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
                    <span className="text-[11px] font-medium text-slate-600">Testar transformação</span>
                    <button
                      type="button"
                      onClick={() => void handlePreview()}
                      className="px-2.5 py-1 text-[11px] font-medium bg-white border border-slate-200 hover:bg-slate-100 rounded-md cursor-pointer"
                    >
                      Pré-visualizar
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
                            Filtro: {previewResult.matched ? 'CORRESPONDE' : 'BLOQUEADO'}
                          </div>
                          <pre>{JSON.stringify(previewResult.transformed, null, 2)}</pre>
                        </>
                      ) : (
                        <span className="text-slate-400">Clique em Pré-visualizar</span>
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
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-5 py-2 text-xs font-medium text-white bg-[#0F172A] hover:bg-slate-800 rounded-lg cursor-pointer"
                >
                  {saving ? 'A guardar...' : 'Criar ligação'}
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
                <h3 className="text-sm font-semibold text-slate-900">Rastro da Entrega</h3>
              </div>
              <button type="button" onClick={() => setSelectedDelivery(null)} className="text-slate-400 hover:text-slate-700 cursor-pointer">
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-6 space-y-4 text-xs">
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div className="p-3 bg-slate-50 rounded-xl">
                  <div className="text-slate-500">Estado</div>
                  <div className="font-semibold text-slate-900 mt-0.5">{selectedDelivery.status}</div>
                </div>
                <div className="p-3 bg-slate-50 rounded-xl">
                  <div className="text-slate-500">HTTP</div>
                  <div className="font-semibold text-slate-900 mt-0.5">{selectedDelivery.httpStatus ?? '-'}</div>
                </div>
                <div className="p-3 bg-slate-50 rounded-xl">
                  <div className="text-slate-500">Latência</div>
                  <div className="font-semibold text-slate-900 mt-0.5">{selectedDelivery.latencyMs ?? 0} ms</div>
                </div>
                <div className="p-3 bg-slate-50 rounded-xl">
                  <div className="text-slate-500">Saltos</div>
                  <div className="font-semibold text-slate-900 mt-0.5">{selectedDelivery.hopCount}</div>
                </div>
              </div>
              <div>
                <div className="font-medium text-slate-700 mb-1">Trace ID & Cadeia Anti-Loop</div>
                <div className="font-mono bg-slate-50 border border-slate-200 rounded-lg p-2.5 text-[11px] break-all">
                  <div>Trace: {selectedDelivery.traceId}</div>
                  <div>Rota: {selectedDelivery.traceIntegrationIds.join(' → ')}</div>
                  <div>Idempotency: {selectedDelivery.idempotencyKey}</div>
                </div>
              </div>
              {selectedDelivery.errorMessage && (
                <div className="p-3 bg-rose-50 border border-rose-200 rounded-lg text-rose-800">
                  {selectedDelivery.errorMessage}
                </div>
              )}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <div className="font-medium text-slate-700 mb-1">Payload Original</div>
                  <pre className="p-2.5 bg-slate-900 text-slate-100 rounded-lg text-[11px] overflow-auto max-h-40">
                    {JSON.stringify(selectedDelivery.originalPayload, null, 2)}
                  </pre>
                </div>
                <div>
                  <div className="font-medium text-slate-700 mb-1">Payload Transformado</div>
                  <pre className="p-2.5 bg-slate-900 text-slate-100 rounded-lg text-[11px] overflow-auto max-h-40">
                    {JSON.stringify(selectedDelivery.transformedPayload, null, 2)}
                  </pre>
                </div>
              </div>
              <div>
                <div className="font-medium text-slate-700 mb-1">Tentativas ({selectedDelivery.attempts.length})</div>
                <div className="space-y-1.5">
                  {selectedDelivery.attempts.map((a) => (
                    <div key={a.attempt} className="flex items-center justify-between p-2.5 bg-slate-50 border border-slate-200 rounded-lg">
                      <span className="flex items-center gap-1.5">
                        {a.error ? <AlertTriangle className="w-3.5 h-3.5 text-rose-500" /> : <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500" />}
                        Tentativa #{a.attempt} · HTTP {a.httpStatus ?? '-'} · {a.latencyMs} ms
                      </span>
                      <span className="text-slate-400 flex items-center gap-1">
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
                    className="px-4 py-2 text-xs font-medium text-white bg-[#0F172A] hover:bg-slate-800 rounded-lg flex items-center gap-1.5 cursor-pointer"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    Reenviar manualmente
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
