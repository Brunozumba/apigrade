import React, { useCallback, useEffect, useState } from 'react';
import {
  Boxes,
  Check,
  Copy,
  Plus,
  RefreshCw,
  Search,
  Shield,
  X,
} from 'lucide-react';
import {
  DEFAULT_INTEGRATION_CATEGORIES,
  INTEGRATION_COLOR_PRESETS,
  type IntegrationCategoryPublic,
  type IntegrationEnvironment,
  type IntegrationMonitoringSummary,
  type IntegrationProvisionSecrets,
  type IntegrationPublic,
} from '../shared/integrations';
import { apiRequest } from '../lib/apiClient';
import { IntegrationDetail } from './IntegrationDetail';

interface IntegrationsModuleProps {
  onOpenConnections: () => void;
}

export function IntegrationsModule({ onOpenConnections }: IntegrationsModuleProps) {
  const [integrations, setIntegrations] = useState<IntegrationPublic[]>([]);
  const [categories, setCategories] = useState<IntegrationCategoryPublic[]>([]);
  const [summary, setSummary] = useState<IntegrationMonitoringSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [filterEnv, setFilterEnv] = useState('');
  const [filterStatus, setFilterStatus] = useState('');
  const [filterCategory, setFilterCategory] = useState('');

  const [showCreate, setShowCreate] = useState(false);
  const [provisioned, setProvisioned] = useState<{ integration: IntegrationPublic; secrets: IntegrationProvisionSecrets } | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [newCategoryName, setNewCategoryName] = useState('');
  const [creating, setCreating] = useState(false);

  const [form, setForm] = useState({
    name: '',
    color: '#1D4ED8',
    logoUrl: '',
    description: '',
    category: 'ecommerce',
    environment: 'production' as IntegrationEnvironment,
    mainUrl: '',
    domain: '',
    status: 'active' as 'active' | 'suspended',
    tags: '',
  });

  const loadHub = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const qs = new URLSearchParams();
      if (search.trim()) qs.set('q', search.trim());
      if (filterEnv) qs.set('environment', filterEnv);
      if (filterStatus) qs.set('status', filterStatus);
      if (filterCategory) qs.set('category', filterCategory);
      const [intRes, catRes] = await Promise.all([
        apiRequest<{ integrations: IntegrationPublic[]; summary: IntegrationMonitoringSummary }>(
          `/api/integrations${qs.toString() ? `?${qs.toString()}` : ''}`
        ),
        apiRequest<{ categories: IntegrationCategoryPublic[] }>('/api/integration-categories'),
      ]);
      setIntegrations(intRes.integrations);
      setSummary(intRes.summary);
      setCategories(catRes.categories);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao carregar integrações.');
    } finally {
      setLoading(false);
    }
  }, [search, filterEnv, filterStatus, filterCategory]);

  useEffect(() => {
    void loadHub();
  }, [loadHub]);

  const copyText = (key: string, text: string) => {
    void navigator.clipboard.writeText(text);
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(null), 1800);
  };

  const handleCreateCategory = async () => {
    if (newCategoryName.trim().length < 2) return;
    const res = await apiRequest<{ category: IntegrationCategoryPublic }>('/api/integration-categories', {
      method: 'POST',
      body: JSON.stringify({ name: newCategoryName.trim(), color: form.color }),
    });
    setCategories((prev) => [...prev, res.category]);
    setForm((f) => ({ ...f, category: res.category.slug }));
    setNewCategoryName('');
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreating(true);
    setError(null);
    try {
      const res = await apiRequest<{ integration: IntegrationPublic; secrets: IntegrationProvisionSecrets }>(
        '/api/integrations',
        {
          method: 'POST',
          body: JSON.stringify({
            ...form,
            tags: form.tags.split(',').map((t) => t.trim()).filter(Boolean),
          }),
        }
      );
      setShowCreate(false);
      setProvisioned(res);
      setForm({
        name: '',
        color: '#1D4ED8',
        logoUrl: '',
        description: '',
        category: 'ecommerce',
        environment: 'production',
        mainUrl: '',
        domain: '',
        status: 'active',
        tags: '',
      });
      await loadHub();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Não foi possível criar a integração.');
    } finally {
      setCreating(false);
    }
  };

  if (selectedId) {
    return (
      <IntegrationDetail
        integrationId={selectedId}
        onBack={() => {
          setSelectedId(null);
          void loadHub();
        }}
        onOpenConnections={onOpenConnections}
      />
    );
  }

  const allCategories = categories.length > 0 ? categories : DEFAULT_INTEGRATION_CATEGORIES.map((c) => ({ ...c, id: c.slug, ownerId: null, isSystem: true, createdAt: '', updatedAt: '' }));
  const categoryLabel = (slug: string) => allCategories.find((c) => c.slug === slug)?.name ?? slug;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-semibold text-slate-900 flex items-center gap-2">
            <Boxes className="w-5 h-5 text-slate-700" />
            Integrações
          </h2>
          <p className="text-sm text-slate-500 mt-1">
            Cada aplicação com identidade, credenciais próprias e externas, APIs, webhooks e encaminhamento independente.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void loadHub()}
            className="px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 flex items-center gap-1.5 cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Actualizar
          </button>
          <button
            type="button"
            onClick={() => setShowCreate(true)}
            className="px-4 py-2 text-xs font-medium text-white bg-[#0F172A] hover:bg-slate-800 rounded-lg flex items-center gap-1.5 cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            Criar integração
          </button>
        </div>
      </div>

      {/* Summary metrics */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
        {[
          { label: 'Total', value: summary?.totalIntegrations ?? integrations.length },
          { label: 'Activas', value: summary?.activeIntegrations ?? 0 },
          { label: 'Suspensas', value: summary?.suspendedIntegrations ?? 0 },
          { label: 'APIs / Webhooks', value: `${summary?.totalApis ?? 0} / ${summary?.totalWebhooks ?? 0}` },
          { label: 'Eventos recebidos', value: summary?.eventsReceived ?? 0 },
          { label: 'Entregues / Falhas', value: `${summary?.deliveriesDelivered ?? 0} / ${(summary?.deliveriesFailed ?? 0) + (summary?.deliveriesDlq ?? 0)}` },
        ].map((card) => (
          <div key={card.label} className="bg-white border border-slate-200 rounded-xl p-4">
            <div className="text-[11px] text-slate-500">{card.label}</div>
            <div className="text-xl font-semibold text-slate-900 mt-1">{card.value}</div>
          </div>
        ))}
      </div>

      {/* Filters */}
      <div className="bg-white border border-slate-200 rounded-2xl p-3 flex flex-wrap items-center gap-3">
        <div className="relative flex-1 min-w-[200px]">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Pesquisar por nome, domínio ou etiqueta..."
            className="w-full pl-9 pr-3 py-2 text-xs border border-slate-200 rounded-lg focus:outline-none focus:border-[#1D4ED8]"
          />
        </div>
        <select value={filterCategory} onChange={(e) => setFilterCategory(e.target.value)} className="px-3 py-2 text-xs border border-slate-200 rounded-lg bg-white">
          <option value="">Todas as categorias</option>
          {allCategories.map((c) => <option key={c.slug} value={c.slug}>{c.name}</option>)}
        </select>
        <select value={filterEnv} onChange={(e) => setFilterEnv(e.target.value)} className="px-3 py-2 text-xs border border-slate-200 rounded-lg bg-white">
          <option value="">Todos os ambientes</option>
          <option value="production">Produção</option>
          <option value="development">Desenvolvimento</option>
          <option value="test">Testes</option>
        </select>
        <select value={filterStatus} onChange={(e) => setFilterStatus(e.target.value)} className="px-3 py-2 text-xs border border-slate-200 rounded-lg bg-white">
          <option value="">Todos os estados</option>
          <option value="active">Activas</option>
          <option value="suspended">Suspensas</option>
        </select>
      </div>

      {error && (
        <div className="p-3 bg-rose-50 border border-rose-200 rounded-xl text-xs text-rose-800">{error}</div>
      )}

      {/* Cards Grid */}
      {loading ? (
        <div className="p-10 bg-white border border-slate-200 rounded-2xl text-center text-sm text-slate-500">
          A carregar integrações...
        </div>
      ) : integrations.length === 0 ? (
        <div className="p-12 bg-white border border-slate-200 rounded-2xl text-center space-y-3">
          <Boxes className="w-10 h-10 text-slate-300 mx-auto" />
          <p className="text-sm font-medium text-slate-800">Nenhuma integração encontrada</p>
          <p className="text-xs text-slate-500 max-w-md mx-auto">
            Crie a sua primeira aplicação integrada para gerar automaticamente API Key, Signing Secret e endpoints de recepção.
          </p>
          <button
            type="button"
            onClick={() => setShowCreate(true)}
            className="px-4 py-2 text-xs font-medium bg-[#0F172A] text-white rounded-lg cursor-pointer"
          >
            Criar integração
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {integrations.map((int) => (
            <button
              key={int.id}
              type="button"
              onClick={() => setSelectedId(int.id)}
              className="text-left bg-white border border-slate-200 hover:border-slate-300 hover:shadow-md rounded-2xl overflow-hidden transition flex flex-col cursor-pointer"
            >
              <div className="h-1.5 w-full" style={{ backgroundColor: int.color }} />
              <div className="p-5 space-y-4 flex-1 flex flex-col">
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-center gap-3 min-w-0">
                    <div
                      className="w-10 h-10 rounded-xl flex items-center justify-center text-white font-semibold text-sm shrink-0"
                      style={{ backgroundColor: int.color }}
                    >
                      {int.name.slice(0, 2).toUpperCase()}
                    </div>
                    <div className="min-w-0">
                      <h3 className="text-sm font-semibold text-slate-900 truncate">{int.name}</h3>
                      <p className="text-[11px] text-slate-500 truncate">{categoryLabel(int.category)}</p>
                    </div>
                  </div>
                  <span
                    className={`text-[10px] px-2 py-0.5 rounded border font-medium shrink-0 ${
                      int.status === 'active'
                        ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                        : 'bg-slate-100 text-slate-600 border-slate-200'
                    }`}
                  >
                    {int.status === 'active' ? 'Activa' : 'Suspensa'}
                  </span>
                </div>

                {int.description && (
                  <p className="text-xs text-slate-500 line-clamp-2">{int.description}</p>
                )}

                <div className="grid grid-cols-3 gap-2 pt-2 border-t border-slate-100 text-center mt-auto">
                  <div>
                    <div className="text-xs font-semibold text-slate-900">{int.counts?.apis ?? 0}</div>
                    <div className="text-[10px] text-slate-400">APIs</div>
                  </div>
                  <div>
                    <div className="text-xs font-semibold text-slate-900">{int.counts?.webhooks ?? 0}</div>
                    <div className="text-[10px] text-slate-400">Webhooks</div>
                  </div>
                  <div>
                    <div className="text-xs font-semibold text-slate-900">{int.counts?.events ?? 0}</div>
                    <div className="text-[10px] text-slate-400">Eventos</div>
                  </div>
                </div>

                <div className="flex items-center justify-between text-[11px] text-slate-400">
                  <span className="font-mono">{int.environment}</span>
                  <span>{int.lastActivityAt ? new Date(int.lastActivityAt).toLocaleDateString() : '-'}</span>
                </div>
              </div>
            </button>
          ))}
        </div>
      )}

      {/* Create Modal */}
      {showCreate && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-slate-200 shadow-2xl w-full max-w-xl max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between px-6 py-4 border-b border-slate-100">
              <h3 className="text-base font-semibold text-slate-900">Criar integração</h3>
              <button type="button" onClick={() => setShowCreate(false)} className="text-slate-400 hover:text-slate-700 cursor-pointer">
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={(e) => void handleCreate(e)} className="p-6 space-y-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Nome da aplicação *</label>
                <input required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="Ex.: Loja Online Principal" className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:border-[#1D4ED8]" />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-2">Cor de identificação</label>
                <div className="flex flex-wrap gap-2">
                  {INTEGRATION_COLOR_PRESETS.map((c) => (
                    <button
                      key={c}
                      type="button"
                      onClick={() => setForm({ ...form, color: c })}
                      className={`w-7 h-7 rounded-full border-2 cursor-pointer transition ${
                        form.color === c ? 'border-slate-900 scale-110' : 'border-transparent'
                      }`}
                      style={{ backgroundColor: c }}
                    />
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Categoria</label>
                  <select value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })} className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg bg-white">
                    {allCategories.map((c) => <option key={c.slug} value={c.slug}>{c.name}</option>)}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Ambiente</label>
                  <select value={form.environment} onChange={(e) => setForm({ ...form, environment: e.target.value as IntegrationEnvironment })} className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg bg-white">
                    <option value="production">Produção</option>
                    <option value="development">Desenvolvimento</option>
                    <option value="test">Testes</option>
                  </select>
                </div>
              </div>

              <div className="flex gap-2">
                <input value={newCategoryName} onChange={(e) => setNewCategoryName(e.target.value)} placeholder="Ou criar categoria personalizada..." className="flex-1 px-3 py-1.5 text-xs border border-slate-200 rounded-lg" />
                <button type="button" onClick={() => void handleCreateCategory()} className="px-3 py-1.5 text-xs font-medium bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-lg cursor-pointer">
                  Adicionar
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">URL principal (opcional)</label>
                  <input value={form.mainUrl} onChange={(e) => setForm({ ...form, mainUrl: e.target.value })} placeholder="https://app.exemplo.com" className="w-full px-3 py-2 text-sm font-mono border border-slate-200 rounded-lg" />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Domínio (opcional)</label>
                  <input value={form.domain} onChange={(e) => setForm({ ...form, domain: e.target.value })} placeholder="exemplo.com" className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg" />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Descrição (opcional)</label>
                <textarea rows={2} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg" />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Etiquetas (separadas por vírgula)</label>
                <input value={form.tags} onChange={(e) => setForm({ ...form, tags: e.target.value })} placeholder="loja, pagamentos, angola" className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg" />
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button type="button" onClick={() => setShowCreate(false)} className="px-4 py-2 text-xs font-medium bg-white border border-slate-200 rounded-lg cursor-pointer">
                  Cancelar
                </button>
                <button type="submit" disabled={creating} className="px-5 py-2 text-xs font-medium bg-[#0F172A] text-white rounded-lg cursor-pointer">
                  {creating ? 'A criar...' : 'Criar integração'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* One-time Provisioned Secrets Modal */}
      {provisioned && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-slate-200 shadow-2xl w-full max-w-xl p-6 space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="text-base font-semibold text-slate-900 flex items-center gap-2">
                  <Shield className="w-5 h-5 text-emerald-600" />
                  Credenciais geradas para {provisioned.integration.name}
                </h3>
                <p className="text-xs text-slate-500 mt-1">
                  Copie e guarde estes segredos agora. Por segurança, não serão exibidos em texto simples novamente.
                </p>
              </div>
              <button type="button" onClick={() => setProvisioned(null)} className="text-slate-400 hover:text-slate-700 cursor-pointer">
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="space-y-2 text-xs">
              {[
                { key: 'id', label: 'Integration ID', val: provisioned.integration.id },
                { key: 'key', label: 'API Key', val: provisioned.secrets.apiKey },
                { key: 'sec', label: 'API Secret', val: provisioned.secrets.apiSecret },
                { key: 'wh', label: 'Webhook Signing Secret (HMAC)', val: provisioned.secrets.webhookSigningSecret },
                { key: 'in', label: 'Endpoint de entrada de Webhooks', val: provisioned.secrets.inboundWebhookUrl },
                { key: 'api', label: 'Endpoint da API Pública', val: provisioned.secrets.apiEndpointUrl },
              ].map((item) => (
                <div key={item.key} className="p-2.5 bg-slate-50 border border-slate-200 rounded-lg flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-[10px] text-slate-500">{item.label}</div>
                    <div className="font-mono text-slate-900 break-all">{item.val}</div>
                  </div>
                  <button type="button" onClick={() => copyText(item.key, item.val)} className="p-1.5 bg-white border border-slate-200 rounded-md shrink-0 cursor-pointer">
                    {copiedKey === item.key ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5 text-slate-600" />}
                  </button>
                </div>
              ))}
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => {
                  const id = provisioned.integration.id;
                  setProvisioned(null);
                  setSelectedId(id);
                }}
                className="px-4 py-2 text-xs font-medium bg-[#0F172A] text-white rounded-lg cursor-pointer"
              >
                Abrir integração
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
