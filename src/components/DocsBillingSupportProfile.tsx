import React, { useEffect, useState } from 'react';
import { Check, Copy, Lock, ShieldCheck, Trash2 } from 'lucide-react';
import type {
  PlanRecord,
  SecondaryApiPublic,
  SessionPublic,
  SupportTicketPublic,
  UserPublic,
  UserQuotas,
} from '../shared/types';
import { apiRequest, ApiError, copyToClipboard, formatDateTime } from '../lib/apiClient';
import { useI18n } from '../lib/i18n';

// 1. AUTO-GENERATED DOCUMENTATION PER SECONDARY API
export const DocumentationView: React.FC<{
  secondaryApis: SecondaryApiPublic[];
  initialSecondaryId?: string | null;
}> = ({ secondaryApis, initialSecondaryId }) => {
  const [selectedId, setSelectedId] = useState(initialSecondaryId || secondaryApis[0]?.id || '');
  const [lang, setLang] = useState<'curl' | 'js' | 'node' | 'python'>('curl');
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (initialSecondaryId) setSelectedId(initialSecondaryId);
    else if (!selectedId && secondaryApis[0]) setSelectedId(secondaryApis[0].id);
  }, [initialSecondaryId, secondaryApis, selectedId]);

  const sec = secondaryApis.find((s) => s.id === selectedId) ?? secondaryApis[0];

  if (!sec) {
    return (
      <div className="bg-white border border-slate-200 rounded-xl p-10 text-center space-y-2">
        <h1 className="font-display text-xl font-bold text-slate-900">Documentação Técnica Automática</h1>
        <p className="text-sm text-slate-500">
          Gere pelo menos uma API secundária para produzir documentação técnica interactiva e exemplos prontos a copiar.
        </p>
      </div>
    );
  }

  const snippets: Record<'curl' | 'js' | 'node' | 'python', string> = {
    curl: `curl -X ${sec.allowedMethods[0] || 'GET'} "${sec.endpointUrl}" \\
  -H "X-ApiGrade-Key: ${sec.keyPrefix}SUA_CHAVE_COMPLETA" \\
  -H "Accept: application/json"`,
    js: `const response = await fetch("${sec.endpointUrl}", {
  method: "${sec.allowedMethods[0] || 'GET'}",
  headers: {
    "X-ApiGrade-Key": "${sec.keyPrefix}SUA_CHAVE_COMPLETA",
    "Content-Type": "application/json"
  }
});
const data = await response.json();
console.log(data);`,
    node: `import crypto from "node:crypto";

// 1. Consumir API Secundária
const res = await fetch("${sec.endpointUrl}", {
  headers: { "X-ApiGrade-Key": process.env.APIGRADE_SECONDARY_KEY }
});
const payload = await res.json();

// 2. Validar Assinatura HMAC de Webhooks ApiGrade
export function verifyApiGradeSignature(rawBody, signatureHeader, secret) {
  const parts = Object.fromEntries(signatureHeader.split(",").map(p => p.split("=")));
  const expected = crypto
    .createHmac("sha256", secret)
    .update(\`\${parts.t}.\${rawBody}\`)
    .digest("hex");
  return crypto.timingSafeEqual(Buffer.from(parts.v1, "hex"), Buffer.from(expected, "hex"));
}`,
    python: `import requests

response = requests.request(
    "${sec.allowedMethods[0] || 'GET'}",
    "${sec.endpointUrl}",
    headers={
        "X-ApiGrade-Key": "${sec.keyPrefix}SUA_CHAVE_COMPLETA",
        "Accept": "application/json",
    },
    timeout=10,
)
print(response.status_code, response.json())`,
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-slate-900">Documentação Técnica Automática</h1>
          <p className="text-sm text-slate-600 mt-0.5">
            Especificação gerada em tempo real para cada API secundária sem expor as credenciais de origem.
          </p>
        </div>
        <select
          aria-label="Seleccionar API secundária para documentação"
          value={sec.id}
          onChange={(e) => setSelectedId(e.target.value)}
          className="px-3.5 py-2 text-sm bg-white border border-slate-300 rounded-lg"
        >
          {secondaryApis.map((item) => (
            <option key={item.id} value={item.id}>
              {item.name}
            </option>
          ))}
        </select>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-5 space-y-4 text-xs">
          <h2 className="text-sm font-semibold text-slate-900">{sec.name}</h2>
          <div className="space-y-2.5">
            <div>
              <div className="text-slate-500">URL do Endpoint</div>
              <code className="font-mono text-slate-900 break-all">{sec.endpointUrl}</code>
            </div>
            <div>
              <div className="text-slate-500">Webhook de Ingestão Próprio</div>
              <code className="font-mono text-slate-900 break-all">{sec.webhookUrl}</code>
            </div>
            <div>
              <div className="text-slate-500">Autenticação</div>
              <div className="text-slate-800">
                Header <code className="font-mono">X-ApiGrade-Key</code> ou{' '}
                <code className="font-mono">Authorization: Bearer</code>
              </div>
            </div>
            <div>
              <div className="text-slate-500">Métodos Permitidos</div>
              <div className="font-mono text-slate-800">{sec.allowedMethods.join(', ')}</div>
            </div>
            <div>
              <div className="text-slate-500">Rate Limit</div>
              <div className="font-mono text-slate-800 tabular-nums">{sec.rateLimitPerMin} pedidos / minuto</div>
            </div>
            <div>
              <div className="text-slate-500">Eventos Subscritos</div>
              <div className="font-mono text-slate-800">
                {sec.subscribedEvents.length > 0 ? sec.subscribedEvents.join(', ') : 'Todos'}
              </div>
            </div>
          </div>
        </div>

        <div className="lg:col-span-7 bg-[#0F172A] text-slate-100 rounded-xl p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-1 bg-slate-800 p-1 rounded-lg">
              {(['curl', 'js', 'node', 'python'] as const).map((tab) => (
                <button
                  key={tab}
                  type="button"
                  onClick={() => setLang(tab)}
                  className={`px-3 py-1 text-xs font-medium rounded-md transition-colors ${
                    lang === tab ? 'bg-slate-700 text-white' : 'text-slate-400 hover:text-white'
                  }`}
                >
                  {tab === 'curl' ? 'cURL' : tab === 'js' ? 'JavaScript' : tab === 'node' ? 'Node.js + HMAC' : 'Python'}
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={async () => {
                await copyToClipboard(snippets[lang]);
                setCopied(true);
                setTimeout(() => setCopied(false), 1500);
              }}
              className="px-3 py-1.5 text-xs font-medium text-slate-200 bg-slate-800 hover:bg-slate-700 rounded-lg flex items-center gap-1.5"
            >
              {copied ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
              <span>{copied ? 'Copiado' : 'Copiar Exemplo'}</span>
            </button>
          </div>
          <pre className="p-4 bg-slate-950/70 rounded-lg text-xs font-mono overflow-x-auto leading-relaxed">
            {snippets[lang]}
          </pre>
        </div>
      </div>
    </div>
  );
};

// 2. BILLING & PLANS VIEW
export const BillingView: React.FC<{ onUserUpdated: (user: UserPublic) => void }> = ({ onUserUpdated }) => {
  const { t } = useI18n();
  const [plans, setPlans] = useState<PlanRecord[]>([]);
  const [currentPlan, setCurrentPlan] = useState<PlanRecord | null>(null);
  const [quotas, setQuotas] = useState<UserQuotas | null>(null);
  const [usage, setUsage] = useState<Record<string, number>>({});
  const [invoices, setInvoices] = useState<
    Array<{ id: string; planName: string; amountEur: number; promoCode: string | null; status: string; createdAt: string }>
  >([]);
  const [promoCode, setPromoCode] = useState('');
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [subscribing, setSubscribing] = useState<string | null>(null);

  const loadBilling = async () => {
    const res = await apiRequest<{
      plans: PlanRecord[];
      currentPlan: PlanRecord;
      quotas: UserQuotas;
      usage: Record<string, number>;
      invoices: Array<{ id: string; planName: string; amountEur: number; promoCode: string | null; status: string; createdAt: string }>;
    }>('/api/billing');
    setPlans(res.plans);
    setCurrentPlan(res.currentPlan);
    setQuotas(res.quotas);
    setUsage(res.usage);
    setInvoices(res.invoices);
  };

  useEffect(() => {
    void loadBilling();
  }, []);

  const handleSubscribe = async (planId: string) => {
    setError(null);
    setMessage(null);
    setSubscribing(planId);
    try {
      const res = await apiRequest<{ user: UserPublic; message: string }>('/api/billing/subscribe', {
        method: 'POST',
        body: { planId, promoCode: promoCode.trim() || undefined },
      });
      onUserUpdated(res.user);
      setMessage(res.message);
      await loadBilling();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Erro ao actualizar plano.');
    } finally {
      setSubscribing(null);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-2xl font-bold text-slate-900">
          {t('Planos & Limites', 'Plans & Quotas')}
        </h1>
        <p className="text-sm text-slate-600 mt-0.5">
          {t(
            'Consulte os limites do seu plano actual e consumo real. Pagamentos online ainda não estão activos nesta fase.',
            'Review your current plan quotas and real usage. Online payments are not enabled in this phase.'
          )}
        </p>
      </div>

      <div className="p-3.5 bg-blue-50 border border-blue-200 rounded-xl text-xs text-blue-900">
        {t(
          'Acesso antecipado: nenhuma cobrança ou cartão de crédito é pedido neste momento. Pode testar livremente os limites disponíveis.',
          'Early access: no billing or credit card is requested right now. You can test available quotas freely.'
        )}
      </div>

      {error && <div className="p-3 bg-red-50 border border-red-200 rounded-lg text-xs text-red-800">{error}</div>}
      {message && <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-lg text-xs text-emerald-900">{message}</div>}

      {quotas && (
        <div className="bg-white border border-slate-200 rounded-xl p-5 grid grid-cols-2 lg:grid-cols-4 gap-4 text-xs">
          <div>
            <div className="text-slate-500">Plano Actual</div>
            <div className="mt-1 text-base font-semibold text-slate-900">{currentPlan?.name}</div>
          </div>
          <div>
            <div className="text-slate-500">APIs Principais</div>
            <div className="mt-1 font-mono text-base font-semibold tabular-nums text-slate-900">
              {usage.primaryApis ?? 0} / {quotas.maxPrimaryApis}
            </div>
          </div>
          <div>
            <div className="text-slate-500">Webhooks</div>
            <div className="mt-1 font-mono text-base font-semibold tabular-nums text-slate-900">
              {usage.webhooks ?? 0} / {quotas.maxWebhooks}
            </div>
          </div>
          <div>
            <div className="text-slate-500">Pedidos Registados</div>
            <div className="mt-1 font-mono text-base font-semibold tabular-nums text-slate-900">
              {usage.requests ?? 0} / {quotas.maxRequestsPerMonth.toLocaleString('pt-PT')}
            </div>
          </div>
        </div>
      )}

      <div className="flex items-center gap-3 max-w-sm">
        <input
          type="text"
          value={promoCode}
          onChange={(e) => setPromoCode(e.target.value.toUpperCase())}
          placeholder="Código promocional (ex: APIGRADE20)"
          aria-label="Código promocional"
          className="flex-1 px-3 py-2 text-xs font-mono bg-white border border-slate-300 rounded-lg"
        />
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
        {plans.map((plan) => {
          const isCurrent = currentPlan?.id === plan.id;
          return (
            <div
              key={plan.id}
              className={`bg-white rounded-xl p-5 border flex flex-col justify-between space-y-5 ${
                isCurrent ? 'border-[#1D4ED8] ring-1 ring-[#1D4ED8]' : 'border-slate-200'
              }`}
            >
              <div className="space-y-3">
                <div>
                  <div className="text-xs text-slate-500">{plan.audience}</div>
                  <h2 className="text-lg font-bold text-slate-900 mt-0.5">{plan.name}</h2>
                </div>
                <div className="font-mono text-2xl font-bold text-slate-900 tabular-nums">
                  {plan.priceMonthlyEur === 0 ? 'Gratuito' : `€${plan.priceMonthlyEur}/mês`}
                </div>
                <ul className="space-y-1.5 text-xs text-slate-600 pt-2 border-t border-slate-100">
                  <li>Até {plan.maxPrimaryApis} APIs principais</li>
                  <li>Até {plan.maxSecondaryPerPrimary} APIs secundárias por origem</li>
                  <li>Até {plan.maxWebhooks} Webhooks activos</li>
                  <li>{plan.maxEventsPerMonth.toLocaleString('pt-PT')} eventos / mês</li>
                  <li>{plan.maxRequestsPerMonth.toLocaleString('pt-PT')} pedidos / mês</li>
                </ul>
              </div>
              <button
                type="button"
                disabled={isCurrent || subscribing === plan.id}
                onClick={() => handleSubscribe(plan.id)}
                className={`w-full py-2 px-4 text-xs font-medium rounded-lg transition-colors ${
                  isCurrent
                    ? 'bg-slate-100 text-slate-500 cursor-default'
                    : 'bg-[#1D4ED8] hover:bg-[#1E40AF] text-white'
                }`}
              >
                {isCurrent ? 'Plano Activo' : subscribing === plan.id ? 'A actualizar...' : `Escolher ${plan.name}`}
              </button>
            </div>
          );
        })}
      </div>

      {invoices.length > 0 && (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200 text-sm font-semibold text-slate-900">
            Histórico de Subscrições
          </div>
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-slate-500">
                <th className="py-2.5 px-4">Factura</th>
                <th className="py-2.5 px-4">Plano</th>
                <th className="py-2.5 px-4">Promoção</th>
                <th className="py-2.5 px-4">Estado</th>
                <th className="py-2.5 px-4 text-right">Valor</th>
                <th className="py-2.5 px-4">Data</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {invoices.map((inv) => (
                <tr key={inv.id}>
                  <td className="py-2.5 px-4 font-mono">{inv.id}</td>
                  <td className="py-2.5 px-4 font-medium">{inv.planName}</td>
                  <td className="py-2.5 px-4 font-mono text-slate-500">{inv.promoCode || '—'}</td>
                  <td className="py-2.5 px-4">
                    <span
                      className={
                        inv.status === 'paid'
                          ? 'text-emerald-700 font-medium'
                          : inv.status === 'trial'
                          ? 'text-blue-700 font-medium'
                          : 'text-amber-700 font-medium'
                      }
                    >
                      {inv.status === 'paid'
                        ? 'Sem cobrança / Activo'
                        : inv.status === 'trial'
                        ? 'Período de teste'
                        : 'Pendente (sem pagamento online)'}
                    </span>
                  </td>
                  <td className="py-2.5 px-4 font-mono text-right tabular-nums">€{inv.amountEur.toFixed(2)}</td>
                  <td className="py-2.5 px-4 text-slate-500">{formatDateTime(inv.createdAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
};

// 3. PROFILE & SECURITY VIEW (2FA + Sessions + Password)
export const ProfileSecurityView: React.FC<{
  user: UserPublic;
  onUserUpdated: (user: UserPublic) => void;
  onLoggedOut: () => void;
}> = ({ user, onUserUpdated, onLoggedOut }) => {
  const [fullName, setFullName] = useState(user.fullName);
  const [emailAlerts, setEmailAlerts] = useState(user.preferences.emailAlerts);
  const [webhookAlerts, setWebhookAlerts] = useState(user.preferences.webhookFailureAlerts);
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');

  const [sessions, setSessions] = useState<SessionPublic[]>([]);
  const [loginHistory, setLoginHistory] = useState<Array<{ id: string; ipAddress: string; success: boolean; reason: string; createdAt: string }>>([]);
  const [notifications, setNotifications] = useState<Array<{ id: string; title: string; message: string; read: boolean; createdAt: string }>>([]);
  const [totpSetup, setTotpSetup] = useState<{ secret: string; otpauthUrl: string; qrCodeDataUrl?: string; currentCodePreview?: string } | null>(null);
  const [totpCode, setTotpCode] = useState('');
  const [issuedCodes, setIssuedCodes] = useState<string[] | null>(null);

  const [newEmail, setNewEmail] = useState('');
  const [emailChangePassword, setEmailChangePassword] = useState('');
  const [emailChangeToken, setEmailChangeToken] = useState('');
  const [emailChangeRequested, setEmailChangeRequested] = useState(false);

  const [deletePassword, setDeletePassword] = useState('');
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);

  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadAccountSecurity = async () => {
    const [sesRes, histRes, notRes] = await Promise.all([
      apiRequest<{ sessions: SessionPublic[] }>('/api/auth/sessions'),
      apiRequest<{ history: Array<{ id: string; ipAddress: string; success: boolean; reason: string; createdAt: string }> }>('/api/auth/login-history').catch(() => ({ history: [] })),
      apiRequest<{ notifications: Array<{ id: string; title: string; message: string; read: boolean; createdAt: string }> }>('/api/auth/notifications').catch(() => ({ notifications: [] })),
    ]);
    setSessions(sesRes.sessions);
    setLoginHistory(histRes.history);
    setNotifications(notRes.notifications);
  };

  useEffect(() => {
    void loadAccountSecurity();
  }, []);

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setMessage(null);
    try {
      const res = await apiRequest<{ user: UserPublic }>('/api/auth/profile', {
        method: 'PATCH',
        body: { fullName, preferences: { emailAlerts, webhookFailureAlerts: webhookAlerts } },
      });
      onUserUpdated(res.user);
      setMessage('Perfil actualizado com sucesso.');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Erro ao actualizar perfil.');
    }
  };

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setMessage(null);
    try {
      const res = await apiRequest<{ message: string }>('/api/auth/change-password', {
        method: 'POST',
        body: { currentPassword, newPassword },
      });
      setCurrentPassword('');
      setNewPassword('');
      setMessage(res.message);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Erro ao alterar palavra-passe.');
    }
  };

  const handleSetup2fa = async () => {
    setError(null);
    const res = await apiRequest<{ secret: string; otpauthUrl: string; qrCodeDataUrl?: string; currentCodePreview?: string }>(
      '/api/auth/2fa/setup',
      { method: 'POST' }
    );
    setTotpSetup(res);
  };

  const handleEnable2fa = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      const res = await apiRequest<{ user: UserPublic; recoveryCodes?: string[]; message: string }>('/api/auth/2fa/enable', {
        method: 'POST',
        body: { code: totpCode },
      });
      onUserUpdated(res.user);
      setTotpSetup(null);
      setTotpCode('');
      if (res.recoveryCodes) setIssuedCodes(res.recoveryCodes);
      setMessage(res.message);
      await loadAccountSecurity();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Código 2FA inválido.');
    }
  };

  const handleRegenerateCodes = async () => {
    setError(null);
    try {
      const res = await apiRequest<{ recoveryCodes: string[]; recoveryCodesRemaining: number; message: string }>(
        '/api/auth/2fa/recovery-codes/regenerate',
        { method: 'POST', body: { code: totpCode } }
      );
      setIssuedCodes(res.recoveryCodes);
      setTotpCode('');
      onUserUpdated({ ...user, recoveryCodesRemaining: res.recoveryCodesRemaining });
      setMessage(res.message);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Código TOTP inválido para regenerar códigos.');
    }
  };

  const handleDisable2fa = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      const res = await apiRequest<{ user: UserPublic; message: string }>('/api/auth/2fa/disable', {
        method: 'POST',
        body: { code: totpCode },
      });
      onUserUpdated(res.user);
      setTotpCode('');
      setIssuedCodes(null);
      setMessage(res.message);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Erro ao desactivar 2FA.');
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-2xl font-bold text-slate-900">Perfil & Segurança</h1>
        <p className="text-sm text-slate-600 mt-0.5">
          Gira os seus dados pessoais, e-mail, palavra-passe, autenticação de dois factores (2FA), histórico e sessões activas.
        </p>
      </div>

      {error && <div role="alert" className="p-3 bg-red-50 border border-red-200 rounded-lg text-xs text-red-800">{error}</div>}
      {message && <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-lg text-xs text-emerald-900">{message}</div>}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Profile Details */}
        <form onSubmit={handleSaveProfile} className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
          <h2 className="text-sm font-semibold text-slate-900">Dados da Conta</h2>
          <div>
            <label htmlFor="prof-name" className="block text-xs font-medium text-slate-700 mb-1">Nome Completo</label>
            <input
              id="prof-name"
              type="text"
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
            />
          </div>
          <div className="text-xs text-slate-500 space-y-1">
            <div>E-mail: <span className="text-slate-800 font-medium">{user.email}</span></div>
            <div>Último acesso: <span className="text-slate-800">{formatDateTime(user.lastLoginAt)}</span></div>
            <div>Registo: <span className="text-slate-800">{formatDateTime(user.createdAt)}</span></div>
          </div>
          <div className="space-y-2 pt-2 border-t border-slate-100 text-xs">
            <label className="flex items-center gap-2">
              <input type="checkbox" checked={emailAlerts} onChange={(e) => setEmailAlerts(e.target.checked)} className="accent-[#1D4ED8]" />
              <span>Alertas de segurança por e-mail</span>
            </label>
            <label className="flex items-center gap-2">
              <input type="checkbox" checked={webhookAlerts} onChange={(e) => setWebhookAlerts(e.target.checked)} className="accent-[#1D4ED8]" />
              <span>Alertas de falhas em Webhooks e DLQ</span>
            </label>
          </div>
          <button type="submit" className="px-4 py-2 text-xs font-medium text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-lg">
            Guardar Alterações
          </button>
        </form>

        {/* Change Password */}
        <form onSubmit={handleChangePassword} className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
          <div className="flex items-center gap-2">
            <Lock className="w-4 h-4 text-[#1D4ED8]" />
            <h2 className="text-sm font-semibold text-slate-900">Alterar Palavra-passe</h2>
          </div>
          <div>
            <label htmlFor="pwd-curr" className="block text-xs font-medium text-slate-700 mb-1">Palavra-passe actual</label>
            <input
              id="pwd-curr"
              type="password"
              required
              value={currentPassword}
              onChange={(e) => setCurrentPassword(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
            />
          </div>
          <div>
            <label htmlFor="pwd-new" className="block text-xs font-medium text-slate-700 mb-1">Nova palavra-passe</label>
            <input
              id="pwd-new"
              type="password"
              required
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
            />
          </div>
          <button type="submit" className="px-4 py-2 text-xs font-medium text-white bg-[#0F172A] hover:bg-slate-800 rounded-lg">
            Actualizar Palavra-passe
          </button>
        </form>
      </div>

      {/* 2FA TOTP Section */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-[#1D4ED8]" />
            <div>
              <h2 className="text-sm font-semibold text-slate-900">Autenticação de Dois Factores (2FA TOTP)</h2>
              <p className="text-xs text-slate-500">
                Estado actual:{' '}
                <span className={user.twoFactorEnabled ? 'text-emerald-700 font-medium' : 'text-slate-700'}>
                  {user.twoFactorEnabled
                    ? `Activo · ${user.recoveryCodesRemaining ?? 0} código(s) de recuperação`
                    : 'Inactivo'}
                </span>
              </p>
            </div>
          </div>
          {!user.twoFactorEnabled && !totpSetup && (
            <button
              type="button"
              onClick={handleSetup2fa}
              className="px-4 py-2 text-xs font-medium text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-lg"
            >
              Configurar 2FA
            </button>
          )}
        </div>

        {totpSetup && (
          <form onSubmit={handleEnable2fa} className="p-4 bg-slate-50 border border-slate-200 rounded-lg space-y-3 text-xs">
            <p className="text-slate-700">
              Digitalize o QR Code ou adicione a chave secreta na sua app autenticadora (Google Authenticator / Microsoft Authenticator / Authy):
            </p>
            {totpSetup.qrCodeDataUrl && (
              <div className="inline-block p-2 bg-white border border-slate-200 rounded-lg">
                <img src={totpSetup.qrCodeDataUrl} alt="QR Code 2FA" className="w-40 h-40" />
              </div>
            )}
            <div className="font-mono p-2.5 bg-white border border-slate-300 rounded text-slate-900 break-all">
              Chave Base32: {totpSetup.secret}
            </div>
            {totpSetup.currentCodePreview && (
              <div className="text-slate-500 font-mono">
                Código TOTP actual de referência: <strong className="text-slate-900">{totpSetup.currentCodePreview}</strong>
              </div>
            )}
            <div className="flex gap-2 max-w-xs">
              <input
                type="text"
                required
                maxLength={6}
                value={totpCode}
                onChange={(e) => setTotpCode(e.target.value)}
                placeholder="6 dígitos"
                aria-label="Código TOTP para activar 2FA"
                className="flex-1 px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg bg-white"
              />
              <button type="submit" className="px-4 py-2 text-xs font-medium text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg">
                Activar 2FA
              </button>
            </div>
          </form>
        )}

        {issuedCodes && (
          <div className="p-4 bg-emerald-50 border border-emerald-200 rounded-lg space-y-2 text-xs">
            <div className="flex items-center justify-between gap-2">
              <span className="font-semibold text-emerald-900">Guarde estes 10 códigos de recuperação (uso único):</span>
              <button
                type="button"
                onClick={() => void navigator.clipboard.writeText(issuedCodes.join('\n'))}
                className="px-2.5 py-1 bg-white border border-emerald-300 text-emerald-900 rounded"
              >
                Copiar todos
              </button>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-5 gap-1.5 font-mono text-emerald-950">
              {issuedCodes.map((c) => (
                <div key={c} className="bg-white border border-emerald-200 rounded px-2 py-1 text-center">{c}</div>
              ))}
            </div>
          </div>
        )}

        {user.twoFactorEnabled && (
          <form onSubmit={handleDisable2fa} className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-100">
            <input
              type="text"
              required
              maxLength={6}
              value={totpCode}
              onChange={(e) => setTotpCode(e.target.value)}
              placeholder="Código 2FA (6 dígitos)"
              aria-label="Código 2FA"
              className="px-3 py-1.5 text-xs font-mono border border-slate-300 rounded-lg"
            />
            <button type="button" onClick={handleRegenerateCodes} className="px-3 py-1.5 text-xs font-medium text-slate-800 border border-slate-300 hover:bg-slate-50 rounded-lg">
              Regenerar códigos
            </button>
            <button type="submit" className="px-3 py-1.5 text-xs font-medium text-red-700 border border-red-200 hover:bg-red-50 rounded-lg">
              Desactivar 2FA
            </button>
          </form>
        )}
      </div>

      {/* Change Email */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3 text-xs">
        <h2 className="text-sm font-semibold text-slate-900">Alterar Endereço de E-mail</h2>
        {!emailChangeRequested ? (
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              setError(null);
              try {
                const res = await apiRequest<{ message: string; token?: string }>('/api/auth/change-email/request', {
                  method: 'POST',
                  body: { currentPassword: emailChangePassword, newEmail },
                });
                setEmailChangeRequested(true);
                if (res.token) setEmailChangeToken(res.token);
                setMessage(res.message);
              } catch (err) {
                setError(err instanceof ApiError ? err.message : 'Erro ao solicitar alteração de e-mail.');
              }
            }}
            className="grid sm:grid-cols-3 gap-2"
          >
            <input required type="email" value={newEmail} onChange={(e) => setNewEmail(e.target.value)} placeholder="Novo e-mail" className="px-3 py-2 border border-slate-300 rounded-lg" />
            <input required type="password" value={emailChangePassword} onChange={(e) => setEmailChangePassword(e.target.value)} placeholder="Palavra-passe actual" className="px-3 py-2 border border-slate-300 rounded-lg" />
            <button type="submit" className="px-4 py-2 bg-slate-900 text-white rounded-lg font-medium">Solicitar alteração</button>
          </form>
        ) : (
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              setError(null);
              try {
                const res = await apiRequest<{ user: UserPublic; message: string }>('/api/auth/change-email/confirm', {
                  method: 'POST',
                  body: { token: emailChangeToken },
                });
                onUserUpdated(res.user);
                setEmailChangeRequested(false);
                setEmailChangeToken('');
                setEmailChangePassword('');
                setNewEmail('');
                setMessage(res.message);
              } catch (err) {
                setError(err instanceof ApiError ? err.message : 'Token inválido ou expirado.');
              }
            }}
            className="flex flex-wrap gap-2"
          >
            <input required value={emailChangeToken} onChange={(e) => setEmailChangeToken(e.target.value)} placeholder="Token de confirmação" className="flex-1 min-w-52 px-3 py-2 border border-slate-300 rounded-lg font-mono" />
            <button type="submit" className="px-4 py-2 bg-emerald-700 text-white rounded-lg font-medium">Confirmar e-mail</button>
            <button type="button" onClick={() => setEmailChangeRequested(false)} className="px-3 py-2 border rounded-lg">Cancelar</button>
          </form>
        )}
      </div>

      {/* Active Sessions */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">Sessões Activas ({sessions.length})</h2>
            <p className="text-xs text-slate-500">Sessões autenticadas por cookies HttpOnly</p>
          </div>
          <button
            type="button"
            onClick={async () => {
              await apiRequest('/api/auth/sessions/revoke-all', { method: 'POST', body: { keepCurrent: false } });
              onLoggedOut();
            }}
            className="px-3 py-1.5 text-xs font-medium text-red-700 border border-red-200 hover:bg-red-50 rounded-lg"
          >
            Terminar Todas as Sessões
          </button>
        </div>
        <div className="divide-y divide-slate-100 text-xs">
          {sessions.map((s) => (
            <div key={s.id} className="px-5 py-3 flex items-center justify-between gap-4">
              <div className="min-w-0">
                <div className="font-medium text-slate-900 truncate">
                  {s.userAgent} {s.isCurrent ? '(Sessão actual)' : ''}
                </div>
                <div className="text-slate-500 font-mono">
                  IP: {s.ipAddress} · Actividade: {formatDateTime(s.lastSeenAt)}
                </div>
              </div>
              {!s.isCurrent && (
                <button
                  type="button"
                  onClick={async () => {
                    await apiRequest(`/api/auth/sessions/${s.id}`, { method: 'DELETE' });
                    await loadAccountSecurity();
                  }}
                  aria-label={`Terminar sessão ${s.id}`}
                  className="text-red-600 hover:text-red-800"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              )}
            </div>
          ))}
        </div>
      </div>

      {/* Login History & Security Notifications */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 text-xs">
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-5 py-3 border-b border-slate-200 font-semibold text-sm text-slate-900">Histórico de Acessos</div>
          <div className="divide-y divide-slate-100 max-h-64 overflow-y-auto">
            {loginHistory.length === 0 ? (
              <div className="p-4 text-slate-500">Sem registos de login recentes.</div>
            ) : loginHistory.map((h) => (
              <div key={h.id} className="px-5 py-2.5 flex justify-between gap-2">
                <div>
                  <span className={h.success ? 'text-emerald-700 font-medium' : 'text-red-700 font-medium'}>{h.reason}</span>
                  <div className="text-slate-500 font-mono">{h.ipAddress}</div>
                </div>
                <div className="text-slate-500 shrink-0">{formatDateTime(h.createdAt)}</div>
              </div>
            ))}
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-5 py-3 border-b border-slate-200 flex items-center justify-between">
            <span className="font-semibold text-sm text-slate-900">Notificações da Conta</span>
            {notifications.some((n) => !n.read) && (
              <button
                type="button"
                onClick={async () => {
                  await apiRequest('/api/auth/notifications/read', { method: 'POST' });
                  await loadAccountSecurity();
                }}
                className="text-xs text-[#1D4ED8] underline"
              >
                Marcar como lidas
              </button>
            )}
          </div>
          <div className="divide-y divide-slate-100 max-h-64 overflow-y-auto">
            {notifications.length === 0 ? (
              <div className="p-4 text-slate-500">Sem notificações recentes.</div>
            ) : notifications.map((n) => (
              <div key={n.id} className={`px-5 py-2.5 ${n.read ? 'opacity-70' : 'bg-blue-50/40'}`}>
                <div className="font-medium text-slate-900">{n.title}</div>
                <div className="text-slate-600">{n.message}</div>
                <div className="text-slate-400 mt-0.5">{formatDateTime(n.createdAt)}</div>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Danger Zone: Account Closure */}
      <div className="bg-white border border-red-200 rounded-xl p-5 flex flex-wrap items-center justify-between gap-4 text-xs">
        <div>
          <h2 className="text-sm font-semibold text-red-900">Encerrar Conta</h2>
          <p className="text-slate-600 mt-0.5">Revoga todas as sessões e desactiva o acesso à sua conta de forma imediata.</p>
        </div>
        {!showDeleteConfirm ? (
          <button type="button" onClick={() => setShowDeleteConfirm(true)} className="px-3.5 py-2 border border-red-300 text-red-700 hover:bg-red-50 rounded-lg font-medium">
            Encerrar minha conta
          </button>
        ) : (
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              setError(null);
              try {
                await apiRequest('/api/auth/delete-account', { method: 'POST', body: { currentPassword: deletePassword } });
                onLoggedOut();
              } catch (err) {
                setError(err instanceof ApiError ? err.message : 'Não foi possível encerrar a conta.');
              }
            }}
            className="flex flex-wrap gap-2 items-center"
          >
            <input required type="password" value={deletePassword} onChange={(e) => setDeletePassword(e.target.value)} placeholder="Confirme a palavra-passe" className="px-3 py-1.5 border border-red-300 rounded-lg" />
            <button type="submit" className="px-3.5 py-1.5 bg-red-700 text-white rounded-lg font-medium">Confirmar encerramento</button>
            <button type="button" onClick={() => setShowDeleteConfirm(false)} className="px-3 py-1.5 border rounded-lg">Cancelar</button>
          </form>
        )}
      </div>
    </div>
  );
};

// 4. SUPPORT VIEW
export const SupportView: React.FC = () => {
  const [tickets, setTickets] = useState<SupportTicketPublic[]>([]);
  const [subject, setSubject] = useState('');
  const [category, setCategory] = useState<'tecnico' | 'facturacao' | 'seguranca' | 'geral'>('tecnico');
  const [message, setMessage] = useState('');
  const [notice, setNotice] = useState<string | null>(null);

  const loadTickets = async () => {
    const res = await apiRequest<{ tickets: SupportTicketPublic[] }>('/api/support/tickets');
    setTickets(res.tickets);
  };

  useEffect(() => {
    void loadTickets();
  }, []);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setNotice(null);
    await apiRequest('/api/support/tickets', {
      method: 'POST',
      body: { subject, category, message },
    });
    setSubject('');
    setMessage('');
    setNotice('Pedido de suporte registado com sucesso.');
    await loadTickets();
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-2xl font-bold text-slate-900">Suporte Técnico</h1>
        <p className="text-sm text-slate-600 mt-0.5">
          Abra um ticket directamente para a nossa equipa técnica ou consulte o estado dos seus pedidos.
        </p>
      </div>

      {notice && <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-lg text-xs text-emerald-900">{notice}</div>}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <form onSubmit={handleSubmit} className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-5 space-y-4">
          <h2 className="text-sm font-semibold text-slate-900">Novo Ticket de Suporte</h2>
          <div>
            <label htmlFor="sup-subject" className="block text-xs font-medium text-slate-700 mb-1">Assunto</label>
            <input
              id="sup-subject"
              type="text"
              required
              value={subject}
              onChange={(e) => setSubject(e.target.value)}
              placeholder="Ex: Dúvida na assinatura HMAC"
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
            />
          </div>
          <div>
            <label htmlFor="sup-cat" className="block text-xs font-medium text-slate-700 mb-1">Categoria</label>
            <select
              id="sup-cat"
              value={category}
              onChange={(e) => setCategory(e.target.value as 'tecnico' | 'facturacao' | 'seguranca' | 'geral')}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
            >
              <option value="tecnico">Técnico / APIs</option>
              <option value="seguranca">Segurança & Chaves</option>
              <option value="facturacao">Planos & Facturação</option>
              <option value="geral">Geral</option>
            </select>
          </div>
          <div>
            <label htmlFor="sup-msg" className="block text-xs font-medium text-slate-700 mb-1">Descrição</label>
            <textarea
              id="sup-msg"
              rows={4}
              required
              value={message}
              onChange={(e) => setMessage(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
            />
          </div>
          <button type="submit" className="px-4 py-2 text-xs font-medium text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-lg">
            Enviar Pedido de Suporte
          </button>
        </form>

        <div className="lg:col-span-7 bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200 text-sm font-semibold text-slate-900">
            Meus Tickets ({tickets.length})
          </div>
          {tickets.length === 0 ? (
            <div className="p-8 text-center text-sm text-slate-500">Ainda não abriu nenhum ticket de suporte.</div>
          ) : (
            <div className="divide-y divide-slate-100 text-xs">
              {tickets.map((t) => (
                <div key={t.id} className="p-4 space-y-1.5">
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-slate-900">{t.subject}</span>
                    <span className={t.status === 'resolved' ? 'text-emerald-700 font-medium' : 'text-amber-700 font-medium'}>
                      {t.status === 'resolved' ? 'Resolvido' : t.status === 'in_progress' ? 'Em Curso' : 'Aberto'}
                    </span>
                  </div>
                  <p className="text-slate-600">{t.message}</p>
                  {t.adminReply && (
                    <div className="p-2.5 bg-slate-50 border border-slate-200 rounded text-slate-800">
                      <span className="font-semibold">Resposta Suporte: </span>
                      {t.adminReply}
                    </div>
                  )}
                  <div className="text-[11px] text-slate-400">{formatDateTime(t.createdAt)}</div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
