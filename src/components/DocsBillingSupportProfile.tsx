import React, { useEffect, useState } from 'react';
import { Check, Copy, Mail, Phone, Globe, Building2, MapPin, AlertTriangle } from 'lucide-react';
import type {
  PlanRecord,
  SecondaryApiPublic,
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
        <h1 className="font-display text-2xl font-bold text-slate-900">Guia fácil de uso</h1>
        <p className="text-sm text-slate-500">
          Crie pelo menos uma cópia segura para ver aqui os exemplos prontos a copiar.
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
          <h1 className="font-display text-2xl font-bold text-slate-900">Guia fácil de uso</h1>
          <p className="text-sm text-slate-600 mt-0.5">
            Exemplos simples prontos a copiar para ligar a sua app.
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
              <div className="text-slate-500">Link da API</div>
              <code className="font-mono text-slate-900 break-all">{sec.endpointUrl}</code>
            </div>
            <div>
              <div className="text-slate-500">Link para receber avisos</div>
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
      <div className="rounded-3xl bg-gradient-to-r from-[#16A34A] via-[#22C55E] to-[#10B981] text-white p-6 border-b-[6px] border-[#15803D]/50 shadow-lg">
        <h1 className="font-display text-2xl sm:text-3xl font-bold !text-white">
          {t('Plano e Limites', 'Plan & Limits')}
        </h1>
        <p className="text-sm sm:text-base text-emerald-50 font-semibold mt-1">
          {t(
            'Veja quanto já usou e os limites do seu plano. Não pedimos cartão nesta fase.',
            'See how much you used and your plan limits. No card is asked in this phase.'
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
            <div className="text-slate-500">Apps principais</div>
            <div className="mt-1 font-mono text-base font-semibold tabular-nums text-slate-900">
              {usage.primaryApis ?? 0} / {quotas.maxPrimaryApis}
            </div>
          </div>
          <div>
            <div className="text-slate-500">Avisos automáticos</div>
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
          className="flex-1 px-3.5 py-2 text-xs font-mono bg-white border border-slate-300 rounded-xl"
        />
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
        {plans.map((plan) => {
          const isCurrent = currentPlan?.id === plan.id;
          return (
            <div
              key={plan.id}
              className={`bg-white rounded-3xl p-6 border flex flex-col justify-between space-y-5 ${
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
                  <li>Até {plan.maxPrimaryApis} apps principais</li>
                  <li>Até {plan.maxSecondaryPerPrimary} cópias seguras por app</li>
                  <li>Até {plan.maxWebhooks} avisos automáticos</li>
                  <li>{plan.maxEventsPerMonth.toLocaleString('pt-PT')} eventos / mês</li>
                  <li>{plan.maxRequestsPerMonth.toLocaleString('pt-PT')} pedidos / mês</li>
                </ul>
              </div>
              <button
                type="button"
                disabled={isCurrent || subscribing === plan.id}
                onClick={() => handleSubscribe(plan.id)}
                className={`w-full py-2.5 px-4 text-xs font-semibold rounded-2xl transition-colors ${
                  isCurrent
                    ? 'bg-slate-100 text-slate-500 cursor-default'
                    : 'bg-[#1D4ED8] hover:bg-[#1E40AF] text-white cursor-pointer'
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

// 3. BASIC PROFILE & CONTACTS VIEW (with Account Closure)
export const ProfileSecurityView: React.FC<{
  user: UserPublic;
  onUserUpdated: (user: UserPublic) => void;
  onLoggedOut: () => void;
}> = ({ user, onUserUpdated, onLoggedOut }) => {
  const { t } = useI18n();
  const [fullName, setFullName] = useState(user.fullName);
  const [phone, setPhone] = useState(user.phone ?? '');
  const [company, setCompany] = useState(user.company ?? '');
  const [jobTitle, setJobTitle] = useState(user.jobTitle ?? '');
  const [website, setWebsite] = useState(user.website ?? '');
  const [city, setCity] = useState(user.city ?? '');
  const [country, setCountry] = useState(user.country ?? '');
  const [bio, setBio] = useState(user.bio ?? '');
  const [timezone, setTimezone] = useState(user.preferences?.timezone || 'Europe/Lisbon');
  const [saving, setSaving] = useState(false);

  const [deletePassword, setDeletePassword] = useState('');
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setFullName(user.fullName);
    setPhone(user.phone ?? '');
    setCompany(user.company ?? '');
    setJobTitle(user.jobTitle ?? '');
    setWebsite(user.website ?? '');
    setCity(user.city ?? '');
    setCountry(user.country ?? '');
    setBio(user.bio ?? '');
    setTimezone(user.preferences?.timezone || 'Europe/Lisbon');
  }, [user]);

  const userInitials = (fullName || user.email || 'U')
    .split(/\s+/)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() || '')
    .join('');

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setMessage(null);
    setSaving(true);
    try {
      const res = await apiRequest<{ user: UserPublic }>('/api/auth/profile', {
        method: 'PATCH',
        body: {
          fullName,
          phone,
          company,
          jobTitle,
          website,
          city,
          country,
          bio,
          preferences: { timezone },
        },
      });
      onUserUpdated(res.user);
      setMessage(t('Perfil actualizado com sucesso.', 'Profile updated successfully.'));
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t('Erro ao actualizar perfil.', 'Failed to update profile.'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="max-w-4xl space-y-6">
      {/* Header Summary Card */}
      <div className="bg-white border border-slate-200 rounded-3xl p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-5">
        <div className="flex items-center gap-4 min-w-0">
          <div className="w-14 h-14 rounded-2xl bg-[#0F172A] text-white font-display font-bold text-lg flex items-center justify-center shrink-0">
            {userInitials}
          </div>
          <div className="min-w-0">
            <h1 className="font-display text-xl sm:text-2xl font-bold text-slate-900 truncate">
              {user.fullName || t('Meu Perfil', 'My Profile')}
            </h1>
            <p className="text-xs sm:text-sm text-slate-500 truncate mt-0.5 flex items-center gap-1.5">
              <Mail className="w-3.5 h-3.5 shrink-0 text-slate-400" />
              <span className="truncate">{user.email}</span>
            </p>
            <p className="text-xs text-slate-400 mt-1 tabular-nums">
              {t('Plano', 'Plan')}: <span className="capitalize text-slate-600 font-medium">{user.planId}</span> ·{' '}
              {t('Registo', 'Joined')}: {formatDateTime(user.createdAt)}
            </p>
          </div>
        </div>
        {(company || phone) && (
          <div className="flex flex-col gap-1 text-xs text-slate-600 sm:text-right shrink-0">
            {company && (
              <span className="inline-flex sm:justify-end items-center gap-1.5">
                <Building2 className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                {company}
              </span>
            )}
            {phone && (
              <span className="inline-flex sm:justify-end items-center gap-1.5 font-mono">
                <Phone className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                {phone}
              </span>
            )}
          </div>
        )}
      </div>

      {error && (
        <div role="alert" className="p-3.5 bg-red-50 border border-red-200 rounded-xl text-xs text-red-800">
          {error}
        </div>
      )}
      {message && (
        <div className="p-3.5 bg-emerald-50 border border-emerald-200 rounded-xl text-xs text-emerald-900">
          {message}
        </div>
      )}

      {/* Basic Profile & Contacts Form */}
      <form onSubmit={handleSaveProfile} className="bg-white border border-slate-200 rounded-3xl p-6 space-y-6">
        <div className="border-b border-slate-100 pb-4">
          <h2 className="font-display text-base font-bold text-slate-900">
            {t('Dados do Perfil e Contactos', 'Profile Details & Contacts')}
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            {t(
              'Actualize o seu nome, contactos e informações básicas da sua conta.',
              'Update your name, contact details, and basic account information.'
            )}
          </p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label htmlFor="prof-name" className="block text-xs font-semibold text-slate-700 mb-1.5">
              {t('Nome completo', 'Full name')}
            </label>
            <input
              id="prof-name"
              type="text"
              required
              minLength={2}
              maxLength={120}
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
              className="w-full px-3.5 py-2.5 text-sm text-slate-900 bg-white border border-slate-300 rounded-xl focus:border-[#1D4ED8] focus:ring-2 focus:ring-blue-100 outline-none transition"
            />
          </div>

          <div>
            <label htmlFor="prof-email" className="block text-xs font-semibold text-slate-700 mb-1.5">
              {t('E-mail da conta', 'Account email')}
            </label>
            <input
              id="prof-email"
              type="email"
              readOnly
              value={user.email}
              className="w-full px-3.5 py-2.5 text-sm text-slate-500 bg-slate-50 border border-slate-200 rounded-xl cursor-not-allowed"
            />
          </div>

          <div>
            <label htmlFor="prof-phone" className="block text-xs font-semibold text-slate-700 mb-1.5">
              {t('Telefone / WhatsApp', 'Phone / WhatsApp')}
            </label>
            <div className="relative">
              <Phone className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                id="prof-phone"
                type="tel"
                maxLength={40}
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="+351 910 000 000"
                className="w-full pl-9 pr-3.5 py-2.5 text-sm text-slate-900 bg-white border border-slate-300 rounded-xl focus:border-[#1D4ED8] focus:ring-2 focus:ring-blue-100 outline-none transition"
              />
            </div>
          </div>

          <div>
            <label htmlFor="prof-company" className="block text-xs font-semibold text-slate-700 mb-1.5">
              {t('Empresa / Organização', 'Company / Organization')}
            </label>
            <div className="relative">
              <Building2 className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                id="prof-company"
                type="text"
                maxLength={120}
                value={company}
                onChange={(e) => setCompany(e.target.value)}
                placeholder={t('Ex.: Minha Empresa Lda', 'Ex.: My Company Ltd')}
                className="w-full pl-9 pr-3.5 py-2.5 text-sm text-slate-900 bg-white border border-slate-300 rounded-xl focus:border-[#1D4ED8] focus:ring-2 focus:ring-blue-100 outline-none transition"
              />
            </div>
          </div>

          <div>
            <label htmlFor="prof-job" className="block text-xs font-semibold text-slate-700 mb-1.5">
              {t('Cargo / Função', 'Role / Title')}
            </label>
            <input
              id="prof-job"
              type="text"
              maxLength={100}
              value={jobTitle}
              onChange={(e) => setJobTitle(e.target.value)}
              placeholder={t('Ex.: Gestor, Programador, Fundador', 'Ex.: Founder, Manager, Developer')}
              className="w-full px-3.5 py-2.5 text-sm text-slate-900 bg-white border border-slate-300 rounded-xl focus:border-[#1D4ED8] focus:ring-2 focus:ring-blue-100 outline-none transition"
            />
          </div>

          <div>
            <label htmlFor="prof-website" className="block text-xs font-semibold text-slate-700 mb-1.5">
              {t('Website', 'Website')}
            </label>
            <div className="relative">
              <Globe className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                id="prof-website"
                type="url"
                maxLength={200}
                value={website}
                onChange={(e) => setWebsite(e.target.value)}
                placeholder="https://exemplo.com"
                className="w-full pl-9 pr-3.5 py-2.5 text-sm text-slate-900 bg-white border border-slate-300 rounded-xl focus:border-[#1D4ED8] focus:ring-2 focus:ring-blue-100 outline-none transition"
              />
            </div>
          </div>

          <div>
            <label htmlFor="prof-city" className="block text-xs font-semibold text-slate-700 mb-1.5">
              {t('Cidade', 'City')}
            </label>
            <div className="relative">
              <MapPin className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                id="prof-city"
                type="text"
                maxLength={80}
                value={city}
                onChange={(e) => setCity(e.target.value)}
                placeholder={t('Ex.: Lisboa, Luanda, Maputo, São Paulo', 'Ex.: Lisbon, Luanda, London')}
                className="w-full pl-9 pr-3.5 py-2.5 text-sm text-slate-900 bg-white border border-slate-300 rounded-xl focus:border-[#1D4ED8] focus:ring-2 focus:ring-blue-100 outline-none transition"
              />
            </div>
          </div>

          <div>
            <label htmlFor="prof-country" className="block text-xs font-semibold text-slate-700 mb-1.5">
              {t('País', 'Country')}
            </label>
            <input
              id="prof-country"
              type="text"
              maxLength={80}
              value={country}
              onChange={(e) => setCountry(e.target.value)}
              placeholder={t('Ex.: Portugal, Angola, Brasil', 'Ex.: Portugal, Angola, Brazil')}
              className="w-full px-3.5 py-2.5 text-sm text-slate-900 bg-white border border-slate-300 rounded-xl focus:border-[#1D4ED8] focus:ring-2 focus:ring-blue-100 outline-none transition"
            />
          </div>

          <div className="sm:col-span-2">
            <label htmlFor="prof-timezone" className="block text-xs font-semibold text-slate-700 mb-1.5">
              {t('Fuso horário', 'Timezone')}
            </label>
            <select
              id="prof-timezone"
              value={timezone}
              onChange={(e) => setTimezone(e.target.value)}
              className="w-full sm:max-w-sm px-3.5 py-2.5 text-sm text-slate-900 bg-white border border-slate-300 rounded-xl focus:border-[#1D4ED8] focus:ring-2 focus:ring-blue-100 outline-none transition"
            >
              <option value="Europe/Lisbon">Europe/Lisbon (WET/WEST)</option>
              <option value="Africa/Luanda">Africa/Luanda (WAT)</option>
              <option value="Africa/Maputo">Africa/Maputo (CAT)</option>
              <option value="America/Sao_Paulo">America/Sao_Paulo (BRT)</option>
              <option value="Europe/London">Europe/London (GMT/BST)</option>
              <option value="Europe/Madrid">Europe/Madrid (CET/CEST)</option>
              <option value="UTC">UTC</option>
            </select>
          </div>

          <div className="sm:col-span-2">
            <label htmlFor="prof-bio" className="block text-xs font-semibold text-slate-700 mb-1.5">
              {t('Notas / Descrição breve', 'Bio / Notes')}
            </label>
            <textarea
              id="prof-bio"
              rows={3}
              maxLength={400}
              value={bio}
              onChange={(e) => setBio(e.target.value)}
              placeholder={t(
                'Escreva uma breve nota sobre o seu projecto ou equipa (opcional).',
                'Write a short note about your project or team (optional).'
              )}
              className="w-full px-3.5 py-2.5 text-sm text-slate-900 bg-white border border-slate-300 rounded-xl focus:border-[#1D4ED8] focus:ring-2 focus:ring-blue-100 outline-none transition resize-none"
            />
            <div className="text-[11px] text-slate-400 text-right mt-1 tabular-nums">
              {bio.length}/400
            </div>
          </div>
        </div>

        <div className="pt-2 border-t border-slate-100 flex flex-wrap items-center justify-between gap-3">
          <span className="text-xs text-slate-500 tabular-nums">
            {t('Último acesso', 'Last sign-in')}: {formatDateTime(user.lastLoginAt)}
          </span>
          <button
            type="submit"
            disabled={saving}
            className="px-5 py-2.5 text-xs sm:text-sm font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:opacity-60 rounded-2xl transition-colors cursor-pointer"
          >
            {saving ? t('A guardar...', 'Saving...') : t('Guardar dados', 'Save changes')}
          </button>
        </div>
      </form>

      {/* Danger Zone: Account Closure (Kept per user request) */}
      <div className="bg-white border border-red-200 rounded-3xl p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-start gap-3">
          <div className="w-9 h-9 rounded-xl bg-red-50 text-red-600 flex items-center justify-center shrink-0 mt-0.5">
            <AlertTriangle className="w-4 h-4" />
          </div>
          <div>
            <h2 className="font-display text-sm font-bold text-red-900">
              {t('Eliminar / Encerrar Conta', 'Close / Delete Account')}
            </h2>
            <p className="text-xs text-slate-600 mt-0.5 leading-relaxed">
              {t(
                'Revoga todas as sessões e desactiva o acesso à sua conta de forma imediata.',
                'Immediately revokes all sessions and disables access to your account.'
              )}
            </p>
          </div>
        </div>
        {!showDeleteConfirm ? (
          <button
            type="button"
            onClick={() => setShowDeleteConfirm(true)}
            className="px-4 py-2 border border-red-300 text-red-700 hover:bg-red-50 rounded-xl text-xs font-semibold whitespace-nowrap shrink-0 transition-colors cursor-pointer"
          >
            {t('Eliminar minha conta', 'Delete my account')}
          </button>
        ) : (
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              setError(null);
              setDeleting(true);
              try {
                await apiRequest('/api/auth/delete-account', {
                  method: 'POST',
                  body: { currentPassword: deletePassword },
                });
                onLoggedOut();
              } catch (err) {
                setError(
                  err instanceof ApiError
                    ? err.message
                    : t('Não foi possível encerrar a conta.', 'Could not close the account.')
                );
              } finally {
                setDeleting(false);
              }
            }}
            className="flex flex-wrap gap-2 items-center shrink-0"
          >
            <input
              required
              type="password"
              value={deletePassword}
              onChange={(e) => setDeletePassword(e.target.value)}
              placeholder={t('Confirme a palavra-passe', 'Confirm password')}
              className="px-3 py-2 text-xs border border-red-300 rounded-xl focus:border-red-500 outline-none"
            />
            <button
              type="submit"
              disabled={deleting}
              className="px-4 py-2 bg-red-700 hover:bg-red-800 disabled:opacity-60 text-white rounded-xl text-xs font-semibold cursor-pointer"
            >
              {deleting ? t('A eliminar...', 'Closing...') : t('Confirmar', 'Confirm')}
            </button>
            <button
              type="button"
              onClick={() => {
                setShowDeleteConfirm(false);
                setDeletePassword('');
              }}
              className="px-3 py-2 border border-slate-200 hover:bg-slate-50 rounded-xl text-xs font-medium text-slate-700 cursor-pointer"
            >
              {t('Cancelar', 'Cancel')}
            </button>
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
      <div className="rounded-3xl bg-gradient-to-r from-[#E11D48] via-[#F43F5E] to-[#FB7185] text-white p-6 flex flex-col gap-1 border-b-[6px] border-[#BE123C]/50 shadow-lg">
        <h1 className="font-display text-2xl sm:text-3xl font-bold !text-white">Ajuda e Suporte</h1>
        <p className="text-sm sm:text-base text-rose-50 font-semibold">
          Tem alguma dúvida? Escreva-nos — estamos aqui para ajudar de forma simples!
        </p>
      </div>

      {notice && <div className="p-4 bg-emerald-50 border border-emerald-200 rounded-2xl text-sm text-emerald-900">{notice}</div>}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <form onSubmit={handleSubmit} className="lg:col-span-5 bg-white border border-slate-200 rounded-3xl p-6 space-y-4">
          <h2 className="font-display text-base font-bold text-slate-900">Pedir ajuda</h2>
          <div>
            <label htmlFor="sup-subject" className="block text-xs font-semibold text-slate-700 mb-1.5">Assunto</label>
            <input
              id="sup-subject"
              type="text"
              required
              value={subject}
              onChange={(e) => setSubject(e.target.value)}
              placeholder="Ex: Preciso de ajuda a ligar a minha loja"
              className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-xl focus:border-[#1D4ED8] focus:ring-2 focus:ring-blue-100 outline-none transition"
            />
          </div>
          <div>
            <label htmlFor="sup-cat" className="block text-xs font-semibold text-slate-700 mb-1.5">Categoria</label>
            <select
              id="sup-cat"
              value={category}
              onChange={(e) => setCategory(e.target.value as 'tecnico' | 'facturacao' | 'seguranca' | 'geral')}
              className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-xl bg-white focus:border-[#1D4ED8] focus:ring-2 focus:ring-blue-100 outline-none transition"
            >
              <option value="tecnico">Ajuda técnica / Apps</option>
              <option value="seguranca">Segurança e senhas</option>
              <option value="facturacao">Planos e pagamentos</option>
              <option value="geral">Geral</option>
            </select>
          </div>
          <div>
            <label htmlFor="sup-msg" className="block text-xs font-semibold text-slate-700 mb-1.5">Descrição</label>
            <textarea
              id="sup-msg"
              rows={4}
              required
              value={message}
              onChange={(e) => setMessage(e.target.value)}
              className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-xl focus:border-[#1D4ED8] focus:ring-2 focus:ring-blue-100 outline-none transition resize-none"
            />
          </div>
          <button type="submit" className="px-5 py-2.5 text-sm font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-2xl transition-colors cursor-pointer">
            Enviar pedido
          </button>
        </form>

        <div className="lg:col-span-7 bg-white border border-slate-200 rounded-3xl overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200 text-sm font-semibold text-slate-900">
            Os meus pedidos ({tickets.length})
          </div>
          {tickets.length === 0 ? (
            <div className="p-8 text-center text-sm text-slate-500">Ainda não enviou nenhum pedido de ajuda.</div>
          ) : (
            <div className="divide-y divide-slate-100 text-xs">
              {tickets.map((t) => (
                <div key={t.id} className="p-4 space-y-1.5">
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-slate-900">{t.subject}</span>
                    <span className={t.status === 'resolved' ? 'text-emerald-700 font-medium' : 'text-amber-700 font-medium'}>
                      {t.status === 'resolved' ? 'Resolvido' : t.status === 'in_progress' ? 'Em curso' : 'Aberto'}
                    </span>
                  </div>
                  <p className="text-slate-600">{t.message}</p>
                  {t.adminReply && (
                    <div className="p-3 bg-blue-50/60 border border-blue-200 rounded-xl text-slate-800">
                      <span className="font-semibold">Resposta da equipa: </span>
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
