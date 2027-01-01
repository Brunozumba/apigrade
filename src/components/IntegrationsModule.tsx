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
import { useI18n } from '../lib/i18n';
import { IntegrationDetail } from './IntegrationDetail';

interface IntegrationsModuleProps {
  onOpenConnections: () => void;
}

export function IntegrationsModule({ onOpenConnections }: IntegrationsModuleProps) {
  const { t } = useI18n();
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
      setError(err instanceof Error ? err.message : t('Erro ao carregar apps.', 'Could not load apps.'));
    } finally {
      setLoading(false);
    }
  }, [search, filterEnv, filterStatus, filterCategory, t]);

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
      body: { name: newCategoryName.trim(), color: form.color },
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
          body: {
            ...form,
            tags: form.tags.split(',').map((t) => t.trim()).filter(Boolean),
          },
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
      setError(err instanceof Error ? err.message : t('Não foi possível criar a app.', 'Could not create the app.'));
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
      {/* Vibrant Friendly Header Banner */}
      <section className="rounded-3xl bg-gradient-to-r from-[#059669] via-[#10B981] to-[#14B8A6] text-white p-6 sm:p-7 flex flex-wrap items-center justify-between gap-4 border-b-[6px] border-[#047857]/50 shadow-lg">
        <div className="flex items-center gap-4 min-w-0">
          <span className="w-14 h-14 rounded-2xl bg-white/20 border-2 border-white/30 flex items-center justify-center shrink-0">
            <Boxes className="w-7 h-7 text-white" />
          </span>
          <div className="min-w-0">
            <h2 className="font-display text-2xl sm:text-3xl font-bold !text-white">
              {t('Minhas Apps', 'My Apps')}
            </h2>
            <p className="text-sm sm:text-base text-emerald-50 font-semibold mt-0.5">
              {t(
                'Cada app fica no seu cartão com cor, links e chaves próprias.',
                'Every app lives in its own card with its own color, links, and keys.'
              )}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-3 shrink-0">
          <button
            type="button"
            onClick={() => void loadHub()}
            className="kid-btn-white !border-white/70 text-emerald-800 text-sm py-2.5 px-4"
          >
            <RefreshCw className="w-4 h-4" />
            <span>{t('Actualizar', 'Refresh')}</span>
          </button>
          <button
            type="button"
            onClick={() => setShowCreate(true)}
            className="kid-btn-blue text-sm py-2.5 px-5"
          >
            <Plus className="w-4 h-4 stroke-[2.5]" />
            <span>{t('Adicionar app', 'Add app')}</span>
          </button>
        </div>
      </section>

      {/* Colorful Summary Metrics */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3.5">
        {[
          { label: t('Total', 'Total'), value: summary?.totalIntegrations ?? integrations.length, color: 'border-blue-200 text-blue-700' },
          { label: t('Ligadas', 'Active'), value: summary?.activeIntegrations ?? 0, color: 'border-emerald-200 text-emerald-700' },
          { label: t('Pausadas', 'Paused'), value: summary?.suspendedIntegrations ?? 0, color: 'border-amber-200 text-amber-700' },
          { label: t('APIs / Avisos', 'APIs / Alerts'), value: `${summary?.totalApis ?? 0} / ${summary?.totalWebhooks ?? 0}`, color: 'border-violet-200 text-violet-700' },
          { label: t('Recebidos', 'Received'), value: summary?.eventsReceived ?? 0, color: 'border-sky-200 text-sky-700' },
          { label: t('OK / Erros', 'OK / Errors'), value: `${summary?.deliveriesDelivered ?? 0} / ${(summary?.deliveriesFailed ?? 0) + (summary?.deliveriesDlq ?? 0)}`, color: 'border-rose-200 text-slate-900' },
        ].map((card) => (
          <div key={card.label} className={`bg-white border-2 border-b-[4px] ${card.color} rounded-2xl p-4`}>
            <div className="text-xs font-extrabold uppercase tracking-wide text-slate-500">{card.label}</div>
            <div className={`font-display text-2xl font-bold mt-1 tabular-nums ${card.color.split(' ')[1]}`}>{card.value}</div>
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
            placeholder={t('Procurar por nome, domínio ou etiqueta...', 'Search by name, domain, or tag...')}
            className="w-full pl-9 pr-3 py-2 text-xs border border-slate-200 rounded-lg focus:outline-none focus:border-[#1D4ED8]"
          />
        </div>
        <select value={filterCategory} onChange={(e) => setFilterCategory(e.target.value)} className="px-3 py-2 text-xs border border-slate-200 rounded-lg bg-white">
          <option value="">{t('Todos os tipos', 'All types')}</option>
          {allCategories.map((c) => <option key={c.slug} value={c.slug}>{c.name}</option>)}
        </select>
        <select value={filterEnv} onChange={(e) => setFilterEnv(e.target.value)} className="px-3 py-2 text-xs border border-slate-200 rounded-lg bg-white">
          <option value="">{t('Todos os ambientes', 'All environments')}</option>
          <option value="production">{t('Produção (Real)', 'Production (Live)')}</option>
          <option value="development">{t('Desenvolvimento', 'Development')}</option>
          <option value="test">{t('Testes', 'Testing')}</option>
        </select>
        <select value={filterStatus} onChange={(e) => setFilterStatus(e.target.value)} className="px-3 py-2 text-xs border border-slate-200 rounded-lg bg-white">
          <option value="">{t('Todos os estados', 'All statuses')}</option>
          <option value="active">{t('Ligadas', 'Active')}</option>
          <option value="suspended">{t('Pausadas', 'Paused')}</option>
        </select>
      </div>

      {error && (
        <div className="p-3 bg-rose-50 border border-rose-200 rounded-xl text-xs text-rose-800">{error}</div>
      )}

      {/* Cards Grid */}
      {loading ? (
        <div className="p-10 bg-white border border-slate-200 rounded-2xl text-center text-sm text-slate-500">
          {t('A carregar apps...', 'Loading apps...')}
        </div>
      ) : integrations.length === 0 ? (
        <div className="p-12 bg-white border-2 border-dashed border-blue-200 rounded-3xl text-center space-y-4">
          <span className="w-16 h-16 rounded-3xl bg-blue-100 text-blue-600 flex items-center justify-center mx-auto">
            <Boxes className="w-8 h-8" />
          </span>
          <p className="font-display text-lg font-bold text-slate-900">{t('Ainda não adicionou nenhuma app', 'No apps added yet')}</p>
          <p className="text-sm font-semibold text-slate-500 max-w-md mx-auto">
            {t(
              'Clique no botão abaixo, escreva o nome (ex.: Minha Loja) e nós criamos os links e as chaves sozinhos.',
              'Click below, type a name (e.g. My Store), and we create the links and keys automatically.'
            )}
          </p>
          <button
            type="button"
            onClick={() => setShowCreate(true)}
            className="kid-btn-blue text-sm"
          >
            <Plus className="w-4 h-4 stroke-[2.5]" />
            <span>{t('Adicionar primeira app', 'Add first app')}</span>
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-5">
          {integrations.map((int) => (
            <button
              key={int.id}
              type="button"
              onClick={() => setSelectedId(int.id)}
              className="group text-left bg-white border-2 border-b-[6px] border-slate-200 hover:border-blue-300 rounded-3xl overflow-hidden transition-all hover:-translate-y-0.5 flex flex-col cursor-pointer"
            >
              <div className="h-3 w-full" style={{ backgroundColor: int.color }} />
              <div className="p-5 space-y-4 flex-1 flex flex-col">
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-center gap-3.5 min-w-0">
                    <div
                      className="w-12 h-12 rounded-2xl flex items-center justify-center text-white font-display font-bold text-base shrink-0 shadow-sm"
                      style={{ backgroundColor: int.color }}
                    >
                      {int.name.slice(0, 2).toUpperCase()}
                    </div>
                    <div className="min-w-0">
                      <h3 className="font-display text-base font-bold text-slate-900 truncate">{int.name}</h3>
                      <p className="text-xs font-bold text-slate-500 truncate">{categoryLabel(int.category)}</p>
                    </div>
                  </div>
                  <span
                    className={`px-2.5 py-1 rounded-full text-xs font-extrabold shrink-0 ${
                      int.status === 'active'
                        ? 'bg-emerald-100 text-emerald-700'
                        : 'bg-amber-100 text-amber-700'
                    }`}
                  >
                    {int.status === 'active' ? t('Ligada', 'Active') : t('Pausada', 'Paused')}
                  </span>
                </div>

                {int.description && (
                  <p className="text-sm font-semibold text-slate-500 line-clamp-2">{int.description}</p>
                )}

                <div className="grid grid-cols-3 gap-2 pt-3 border-t-2 border-slate-100 text-center mt-auto">
                  <div className="bg-blue-50 rounded-2xl py-2">
                    <div className="font-display text-lg font-bold text-blue-700 tabular-nums">{int.counts?.apis ?? 0}</div>
                    <div className="text-[11px] font-bold text-blue-600/80">APIs</div>
                  </div>
                  <div className="bg-emerald-50 rounded-2xl py-2">
                    <div className="font-display text-lg font-bold text-emerald-700 tabular-nums">{int.counts?.webhooks ?? 0}</div>
                    <div className="text-[11px] font-bold text-emerald-600/80">{t('Avisos', 'Alerts')}</div>
                  </div>
                  <div className="bg-violet-50 rounded-2xl py-2">
                    <div className="font-display text-lg font-bold text-violet-700 tabular-nums">{int.counts?.events ?? 0}</div>
                    <div className="text-[11px] font-bold text-violet-600/80">{t('Eventos', 'Events')}</div>
                  </div>
                </div>

                <div className="flex items-center justify-between text-xs font-bold text-slate-400">
                  <span>
                    {int.environment === 'production'
                      ? t('Produção', 'Production')
                      : int.environment === 'development'
                        ? t('Desenvolvimento', 'Development')
                        : t('Testes', 'Testing')}
                  </span>
                  <span className="text-blue-600 group-hover:underline">{t('Abrir app →', 'Open app →')}</span>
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
              <h3 className="text-base font-semibold text-slate-900">{t('Adicionar nova app', 'Add new app')}</h3>
              <button type="button" onClick={() => setShowCreate(false)} className="text-slate-400 hover:text-slate-700 cursor-pointer" aria-label={t('Fechar', 'Close')}>
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={(e) => void handleCreate(e)} className="p-6 space-y-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">{t('Nome da app *', 'App name *')}</label>
                <input required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder={t('Ex.: Minha Loja Online', 'E.g. My Online Store')} className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:border-[#1D4ED8]" />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-2">{t('Escolha uma cor para identificar', 'Pick a color')}</label>
                <div className="flex flex-wrap gap-2">
                  {INTEGRATION_COLOR_PRESETS.map((c) => (
                    <button
                      key={c}
                      type="button"
                      onClick={() => setForm({ ...form, color: c })}
                      aria-label={c}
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
                  <label className="block text-xs font-medium text-slate-700 mb-1">{t('Tipo de app', 'App type')}</label>
                  <select value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })} className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg bg-white">
                    {allCategories.map((c) => <option key={c.slug} value={c.slug}>{c.name}</option>)}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">{t('Ambiente', 'Environment')}</label>
                  <select value={form.environment} onChange={(e) => setForm({ ...form, environment: e.target.value as IntegrationEnvironment })} className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg bg-white">
                    <option value="production">{t('Produção (Real)', 'Production (Live)')}</option>
                    <option value="development">{t('Desenvolvimento', 'Development')}</option>
                    <option value="test">{t('Testes', 'Testing')}</option>
                  </select>
                </div>
              </div>

              <div className="flex gap-2">
                <input value={newCategoryName} onChange={(e) => setNewCategoryName(e.target.value)} placeholder={t('Ou escreva um novo tipo...', 'Or type a new category...')} className="flex-1 px-3 py-1.5 text-xs border border-slate-200 rounded-lg" />
                <button type="button" onClick={() => void handleCreateCategory()} className="px-3 py-1.5 text-xs font-medium bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-lg cursor-pointer">
                  {t('Adicionar', 'Add')}
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">{t('Link da app (opcional)', 'App URL (optional)')}</label>
                  <input value={form.mainUrl} onChange={(e) => setForm({ ...form, mainUrl: e.target.value })} placeholder="https://app.exemplo.com" className="w-full px-3 py-2 text-sm font-mono border border-slate-200 rounded-lg" />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">{t('Domínio (opcional)', 'Domain (optional)')}</label>
                  <input value={form.domain} onChange={(e) => setForm({ ...form, domain: e.target.value })} placeholder="exemplo.com" className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg" />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">{t('Para que serve? (opcional)', 'What is it for? (optional)')}</label>
                <textarea rows={2} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg" />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">{t('Etiquetas para procurar (separadas por vírgula)', 'Tags to search (comma separated)')}</label>
                <input value={form.tags} onChange={(e) => setForm({ ...form, tags: e.target.value })} placeholder={t('loja, pagamentos, angola', 'store, payments, web')} className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg" />
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button type="button" onClick={() => setShowCreate(false)} className="px-4 py-2 text-xs font-medium bg-white border border-slate-200 rounded-lg cursor-pointer">
                  {t('Cancelar', 'Cancel')}
                </button>
                <button type="submit" disabled={creating} className="px-5 py-2 text-xs font-medium bg-[#1D4ED8] hover:bg-[#1E40AF] text-white rounded-lg cursor-pointer">
                  {creating ? t('A criar...', 'Creating...') : t('Criar app', 'Create app')}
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
                  {t(`Chaves criadas para ${provisioned.integration.name}`, `Keys created for ${provisioned.integration.name}`)}
                </h3>
                <p className="text-xs text-slate-500 mt-1">
                  {t(
                    'Copie e guarde estas senhas agora. Depois ficam escondidas para a sua segurança.',
                    'Copy and save these secrets now. After this they stay hidden to keep your app safe.'
                  )}
                </p>
              </div>
              <button type="button" onClick={() => setProvisioned(null)} className="text-slate-400 hover:text-slate-700 cursor-pointer" aria-label={t('Fechar', 'Close')}>
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="space-y-2 text-xs">
              {[
                { key: 'id', label: t('ID da App', 'App ID'), val: provisioned.integration.id },
                { key: 'key', label: t('Chave de acesso (API Key)', 'Access key (API Key)'), val: provisioned.secrets.apiKey },
                { key: 'sec', label: t('Senha secreta (API Secret)', 'Secret key (API Secret)'), val: provisioned.secrets.apiSecret },
                { key: 'wh', label: t('Senha dos avisos', 'Alert signing secret'), val: provisioned.secrets.webhookSigningSecret },
                { key: 'in', label: t('Link para receber avisos', 'Link to receive alerts'), val: provisioned.secrets.inboundWebhookUrl },
                { key: 'api', label: t('Link da sua API', 'Your API link'), val: provisioned.secrets.apiEndpointUrl },
              ].map((item) => (
                <div key={item.key} className="p-2.5 bg-slate-50 border border-slate-200 rounded-lg flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-[10px] text-slate-500">{item.label}</div>
                    <div className="font-mono text-slate-900 break-all">{item.val}</div>
                  </div>
                  <button type="button" onClick={() => copyText(item.key, item.val)} className="p-1.5 bg-white border border-slate-200 rounded-md shrink-0 cursor-pointer" title={t('Copiar', 'Copy')}>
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
                className="px-4 py-2 text-xs font-medium bg-[#1D4ED8] hover:bg-[#1E40AF] text-white rounded-lg cursor-pointer"
              >
                {t('Abrir app', 'Open app')}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
