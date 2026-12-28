import React, { useState } from 'react';
import {
  Check,
  Copy,
  Plus,
  Power,
  RefreshCw,
  Send,
  Trash2,
  X,
} from 'lucide-react';
import type {
  AuditLogPublic,
  DeliveryLogPublic,
  EventDefinitionPublic,
  PrimaryApiPublic,
  RequestLogPublic,
  SecondaryApiPublic,
  WebhookPublic,
} from '../shared/types';
import { apiRequest, ApiError, copyToClipboard, formatDateTime } from '../lib/apiClient';

interface WebhooksViewProps {
  webhooks: WebhookPublic[];
  primaryApis: PrimaryApiPublic[];
  secondaryApis: SecondaryApiPublic[];
  events: EventDefinitionPublic[];
  onRefresh: () => Promise<void>;
}

export const WebhooksView: React.FC<WebhooksViewProps> = ({
  webhooks,
  primaryApis,
  secondaryApis,
  events,
  onRefresh,
}) => {
  const [modalOpen, setModalOpen] = useState(false);
  const [name, setName] = useState('');
  const [targetUrl, setTargetUrl] = useState('');
  const [primaryApiId, setPrimaryApiId] = useState('');
  const [secondaryApiId, setSecondaryApiId] = useState('');
  const [authType, setAuthType] = useState<'hmac' | 'bearer' | 'none'>('hmac');
  const [subscribedEvents, setSubscribedEvents] = useState<string[]>(['payment.created', 'payment.success']);
  const [maxRetries, setMaxRetries] = useState(3);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [revealedSecret, setRevealedSecret] = useState<{ name: string; secret: string; ingestUrl: string } | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [testingId, setTestingId] = useState<string | null>(null);
  const [copied, setCopied] = useState<string | null>(null);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSaving(true);
    try {
      const res = await apiRequest<{ webhook: WebhookPublic; plainSigningSecret: string }>('/api/webhooks', {
        method: 'POST',
        body: {
          name: name.trim(),
          targetUrl: targetUrl.trim(),
          primaryApiId: primaryApiId || null,
          secondaryApiId: secondaryApiId || null,
          authType,
          subscribedEvents,
          maxRetries,
        },
      });
      setRevealedSecret({
        name: res.webhook.name,
        secret: res.plainSigningSecret,
        ingestUrl: res.webhook.generatedIngestUrl,
      });
      setModalOpen(false);
      setName('');
      setTargetUrl('');
      await onRefresh();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Erro ao criar Webhook.');
    } finally {
      setSaving(false);
    }
  };

  const handleTest = async (wh: WebhookPublic) => {
    setTestingId(wh.id);
    setNotice(null);
    try {
      const res = await apiRequest<{ result: { deliveries: DeliveryLogPublic[] } }>(
        `/api/webhooks/${wh.id}/test`,
        { method: 'POST', body: { eventName: wh.subscribedEvents[0] || 'payment.created' } }
      );
      const first = res.result.deliveries[0];
      setNotice(
        first
          ? `Teste enviado para ${wh.name}: HTTP ${first.httpStatus || 'Erro'} (${first.latencyMs}ms) — Estado: ${first.status}`
          : 'Teste executado.'
      );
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

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-slate-900">Gestão de Webhooks</h1>
          <p className="text-sm text-slate-600 mt-0.5">
            Configure destinos assinados com HMAC-SHA256, subscrições de eventos, políticas de reenvio e testes reais.
          </p>
        </div>
        <button
          type="button"
          onClick={() => {
            setError(null);
            setModalOpen(true);
          }}
          className="px-4 py-2 text-xs font-medium text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-lg flex items-center gap-1.5 whitespace-nowrap"
        >
          <Plus className="w-4 h-4" />
          <span>Criar Webhook</span>
        </button>
      </div>

      {notice && (
        <div className="p-3.5 bg-blue-50 border border-blue-200 rounded-lg text-xs text-blue-900 flex items-center justify-between">
          <span>{notice}</span>
          <button type="button" onClick={() => setNotice(null)} aria-label="Fechar aviso">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {revealedSecret && (
        <div className="bg-[#0F172A] text-slate-100 rounded-xl p-5 space-y-2 text-xs">
          <div className="flex items-center justify-between">
            <span className="font-semibold text-white">
              Segredo HMAC de Assinatura — {revealedSecret.name}
            </span>
            <button type="button" onClick={() => setRevealedSecret(null)} className="text-slate-400 hover:text-white">
              <X className="w-4 h-4" />
            </button>
          </div>
          <div className="font-mono text-emerald-300 break-all">Segredo: {revealedSecret.secret}</div>
          <div className="font-mono text-slate-300 break-all">URL Ingestão: {revealedSecret.ingestUrl}</div>
        </div>
      )}

      {webhooks.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-xl p-10 text-center space-y-3">
          <h2 className="text-base font-semibold text-slate-900">Nenhum Webhook configurado</h2>
          <p className="text-sm text-slate-500 max-w-md mx-auto">
            Crie um Webhook para receber entregas automáticas assinadas com HMAC-SHA256 sempre que ocorrerem novos eventos.
          </p>
          <button
            type="button"
            onClick={() => setModalOpen(true)}
            className="px-4 py-2 text-xs font-medium text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-lg"
          >
            Criar Primeiro Webhook
          </button>
        </div>
      ) : (
        <div className="space-y-3">
          {webhooks.map((wh) => (
            <div key={wh.id} className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div className="space-y-1 min-w-0">
                  <div className="flex items-center gap-2.5">
                    <h2 className="text-sm font-semibold text-slate-900">{wh.name}</h2>
                    <span className="text-slate-300">·</span>
                    <span className={`text-xs font-medium ${wh.status === 'active' ? 'text-emerald-700' : 'text-slate-500'}`}>
                      {wh.status === 'active' ? 'Activo' : 'Inactivo'}
                    </span>
                    <span className="text-slate-300">·</span>
                    <span className="text-xs font-mono text-slate-600 uppercase">{wh.authType}</span>
                  </div>
                  <div className="font-mono text-xs text-slate-700 break-all">{wh.targetUrl}</div>
                  <div className="text-xs text-slate-500">
                    Eventos: <span className="font-mono text-slate-700">{wh.subscribedEvents.join(', ')}</span>
                  </div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => handleTest(wh)}
                    disabled={testingId === wh.id}
                    className="px-3 py-1.5 text-xs font-medium text-[#1D4ED8] bg-blue-50 hover:bg-blue-100 rounded-lg flex items-center gap-1.5"
                  >
                    <Send className="w-3.5 h-3.5" />
                    <span>{testingId === wh.id ? 'A enviar...' : 'Testar Webhook'}</span>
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
              <div className="pt-3 border-t border-slate-100 flex flex-wrap items-center justify-between gap-3 text-xs text-slate-500">
                <div className="font-mono tabular-nums">
                  {wh.deliveredCount} entregues · {wh.failedCount} falhas · Máx. {wh.maxRetries} tentativas
                </div>
                <div className="flex items-center gap-2">
                  <span>Ingestão:</span>
                  <code className="font-mono text-slate-700">{wh.generatedIngestUrl}</code>
                  <button
                    type="button"
                    onClick={async () => {
                      await copyToClipboard(wh.generatedIngestUrl);
                      setCopied(wh.id);
                      setTimeout(() => setCopied(null), 1500);
                    }}
                    aria-label={`Copiar URL de ingestão de ${wh.name}`}
                    className="text-[#1D4ED8]"
                  >
                    {copied === wh.id ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                  </button>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      {modalOpen && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="wh-modal-title"
        >
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-lg overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
              <h2 id="wh-modal-title" className="text-base font-semibold text-slate-900">
                Criar Novo Webhook
              </h2>
              <button type="button" onClick={() => setModalOpen(false)} aria-label="Fechar modal">
                <X className="w-5 h-5 text-slate-400" />
              </button>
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
                  placeholder="Ex: App Checkout — Notificações"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label htmlFor="wh-url" className="block text-xs font-medium text-slate-700 mb-1">
                  URL de Destino (HTTPS) *
                </label>
                <input
                  id="wh-url"
                  type="url"
                  required
                  value={targetUrl}
                  onChange={(e) => setTargetUrl(e.target.value)}
                  placeholder="https://httpbin.org/post"
                  className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="wh-auth" className="block text-xs font-medium text-slate-700 mb-1">
                    Autenticação
                  </label>
                  <select
                    id="wh-auth"
                    value={authType}
                    onChange={(e) => setAuthType(e.target.value as 'hmac' | 'bearer' | 'none')}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                  >
                    <option value="hmac">Assinatura HMAC-SHA256</option>
                    <option value="bearer">Bearer Token</option>
                    <option value="none">Nenhuma</option>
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
                <div className="grid grid-cols-2 gap-1.5 max-h-32 overflow-y-auto p-2.5 bg-slate-50 border border-slate-200 rounded-lg">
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
                  {saving ? 'A guardar...' : 'Criar Webhook'}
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
  onRefresh: () => Promise<void>;
}

export const EventsView: React.FC<EventsViewProps> = ({ events, onRefresh }) => {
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
      <div>
        <h1 className="font-display text-2xl font-bold text-slate-900">Catálogo & Motor de Eventos</h1>
        <p className="text-sm text-slate-600 mt-0.5">
          Gira eventos padrão e personalizados, e teste a distribuição em tempo real com idempotência.
        </p>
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
    </div>
  );
};

interface LogsViewProps {
  deliveries: DeliveryLogPublic[];
  requestLogs: RequestLogPublic[];
  auditLogs: AuditLogPublic[];
  onRefresh: () => Promise<void>;
}

export const LogsAndDlqView: React.FC<LogsViewProps> = ({
  deliveries,
  requestLogs,
  auditLogs,
  onRefresh,
}) => {
  const [subTab, setSubTab] = useState<'deliveries' | 'dlq' | 'requests' | 'audit'>('deliveries');
  const [retryingId, setRetryingId] = useState<string | null>(null);
  const [expandedId, setExpandedId] = useState<string | null>(null);

  const dlqItems = deliveries.filter((d) => d.status === 'dead_letter');
  const visibleDeliveries = subTab === 'dlq' ? dlqItems : deliveries;

  const handleManualRetry = async (id: string) => {
    setRetryingId(id);
    try {
      await apiRequest(`/api/deliveries/${id}/retry`, { method: 'POST' });
      await onRefresh();
    } finally {
      setRetryingId(null);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-slate-900">Logs, Filas & Dead Letter Queue</h1>
          <p className="text-sm text-slate-600 mt-0.5">
            Inspeccione payloads entregues, pedidos HTTP redigidos, auditoria e reprocesse falhas manualmente.
          </p>
        </div>
        <button
          type="button"
          onClick={onRefresh}
          className="px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg flex items-center gap-1.5"
        >
          <RefreshCw className="w-3.5 h-3.5" />
          <span>Actualizar Registos</span>
        </button>
      </div>

      <div className="flex flex-wrap gap-1 p-1 bg-slate-200/70 rounded-lg w-fit">
        {(
          [
            ['deliveries', `Entregas (${deliveries.length})`],
            ['dlq', `Dead Letter Queue (${dlqItems.length})`],
            ['requests', `Pedidos HTTP (${requestLogs.length})`],
            ['audit', `Auditoria (${auditLogs.length})`],
          ] as const
        ).map(([key, label]) => (
          <button
            key={key}
            type="button"
            onClick={() => setSubTab(key)}
            className={`px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
              subTab === key ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {(subTab === 'deliveries' || subTab === 'dlq') && (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          {visibleDeliveries.length === 0 ? (
            <div className="p-8 text-center text-sm text-slate-500">
              {subTab === 'dlq'
                ? 'Sem mensagens na Dead Letter Queue.'
                : 'Ainda não existem registos de entrega de eventos.'}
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
                          ? 'Entregue'
                          : d.status === 'retrying'
                          ? 'Em Reenvio'
                          : 'Dead Letter'}
                      </span>
                      <span className="text-slate-300">·</span>
                      <span className="font-mono text-slate-600 tabular-nums">
                        HTTP {d.httpStatus || 'ERR'} · {d.latencyMs}ms · Tentativa {d.attempts}/{d.maxAttempts}
                      </span>
                    </div>
                    <div className="flex items-center gap-2">
                      <span className="text-slate-400">{formatDateTime(d.createdAt)}</span>
                      <button
                        type="button"
                        onClick={() => setExpandedId(expandedId === d.id ? null : d.id)}
                        className="text-[#1D4ED8] hover:underline font-medium"
                      >
                        {expandedId === d.id ? 'Ocultar' : 'Payload'}
                      </button>
                      {d.webhookId && (
                        <button
                          type="button"
                          onClick={() => handleManualRetry(d.id)}
                          disabled={retryingId === d.id}
                          className="px-2.5 py-1 text-xs font-medium text-slate-700 border border-slate-300 hover:bg-slate-50 rounded-md"
                        >
                          {retryingId === d.id ? 'A reenviar...' : 'Reenviar'}
                        </button>
                      )}
                    </div>
                  </div>
                  <div className="text-xs text-slate-500 font-mono truncate">
                    {d.webhookName} → {d.targetUrl} (idempotency: {d.idempotencyKey})
                  </div>
                  {d.errorMessage && <div className="text-xs text-red-700">{d.errorMessage}</div>}
                  {expandedId === d.id && (
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-2">
                      <div>
                        <div className="text-[11px] font-medium text-slate-500 mb-1">Payload Enviado</div>
                        <pre className="p-2.5 bg-slate-900 text-slate-100 rounded-lg text-[11px] font-mono overflow-x-auto max-h-40">
                          {JSON.stringify(d.requestPayload, null, 2)}
                        </pre>
                      </div>
                      <div>
                        <div className="text-[11px] font-medium text-slate-500 mb-1">Resposta HTTP</div>
                        <pre className="p-2.5 bg-slate-50 border border-slate-200 text-slate-800 rounded-lg text-[11px] font-mono overflow-x-auto max-h-40">
                          {d.responseBody || '(Sem resposta)'}
                        </pre>
                      </div>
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
          {requestLogs.length === 0 ? (
            <div className="p-8 text-center text-sm text-slate-500">Sem pedidos HTTP registados.</div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-slate-500">
                    <th className="py-2.5 px-4">Método & Caminho</th>
                    <th className="py-2.5 px-4">Estado</th>
                    <th className="py-2.5 px-4 text-right">Latência</th>
                    <th className="py-2.5 px-4">Data</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 font-mono">
                  {requestLogs.map((r) => (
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
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-slate-500">
                  <th className="py-2.5 px-4">Acção</th>
                  <th className="py-2.5 px-4">Alvo</th>
                  <th className="py-2.5 px-4">IP</th>
                  <th className="py-2.5 px-4">Data</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {auditLogs.map((a) => (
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
        </div>
      )}
    </div>
  );
};
