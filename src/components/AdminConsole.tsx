import React, { useEffect, useState } from 'react';
import {
  Activity,
  ArrowRight,
  CreditCard,
  Eye,
  FileText,
  Globe,
  LogOut,
  Megaphone,
  Menu,
  MessageSquare,
  RefreshCw,
  Search,
  Settings,
  Shield,
  ShieldAlert,
  Trash2,
  UserCog,
  Users,
  X,
} from 'lucide-react';
import type {
  AccountStatus,
  AuditLogPublic,
  DeliveryLogPublic,
  PlanRecord,
  PlatformSettings,
  PrimaryApiPublic,
  PromoCodeRecord,
  RoleName,
  SecondaryApiPublic,
  SupportTicketPublic,
  UserPublic,
  WebhookPublic,
} from '../shared/types';
import { apiRequest, ApiError, formatDateTime } from '../lib/apiClient';
import { LanguageSwitcher, useI18n } from '../lib/i18n';

interface AdminLoginProps {
  onAdminAuthenticated: (admin: UserPublic) => void;
  onBackToApp: () => void;
}

export const AdminLoginView: React.FC<AdminLoginProps> = ({
  onAdminAuthenticated,
  onBackToApp,
}) => {
  const { t } = useI18n();
  const [checking, setChecking] = useState(true);
  const [needsBootstrap, setNeedsBootstrap] = useState(false);

  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [totpSecret, setTotpSecret] = useState('');
  const [totpQr, setTotpQr] = useState('');
  const [bootstrapSecret, setBootstrapSecret] = useState('');
  const [totpCode, setTotpCode] = useState('');
  const [totpPreview, setTotpPreview] = useState('');

  const [requires2fa, setRequires2fa] = useState(false);
  const [useRecoveryCode, setUseRecoveryCode] = useState(false);
  const [recoveryCodeInput, setRecoveryCodeInput] = useState('');
  const [enrollmentToken, setEnrollmentToken] = useState<string | null>(null);
  const [enrollmentSecret, setEnrollmentSecret] = useState('');
  const [enrollmentQr, setEnrollmentQr] = useState('');
  const [enrollmentPreview, setEnrollmentPreview] = useState('');
  const [enrollmentCode, setEnrollmentCode] = useState('');
  const [issuedRecoveryCodes, setIssuedRecoveryCodes] = useState<string[] | null>(null);
  const [pendingAdminUser, setPendingAdminUser] = useState<UserPublic | null>(null);
  const [codesAcknowledged, setCodesAcknowledged] = useState(false);
  const [copiedKey, setCopiedKey] = useState(false);
  const [copiedCodes, setCopiedCodes] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void (async () => {
      try {
        const res = await apiRequest<{ needsBootstrap: boolean }>('/api/admin/bootstrap-status');
        setNeedsBootstrap(res.needsBootstrap);
      } finally {
        setChecking(false);
      }
    })();
  }, []);

  const initBootstrapTotp = async () => {
    setError(null);
    try {
      const res = await apiRequest<{ secret: string; qrCodeDataUrl?: string; currentCodePreview?: string }>(
        '/api/admin/bootstrap/totp-init',
        { method: 'POST', body: { email: email || 'superadmin@apigrade.com', bootstrapSecret } }
      );
      setTotpSecret(res.secret);
      setTotpQr(res.qrCodeDataUrl ?? '');
      setTotpPreview(res.currentCodePreview ?? '');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t('Erro ao gerar chave 2FA.', 'Error generating 2FA key.'));
    }
  };

  const handleBootstrapSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const res = await apiRequest<{ admin: UserPublic; recoveryCodes?: string[] }>('/api/admin/bootstrap', {
        method: 'POST',
        body: { fullName, email, password, totpSecret, totpCode, bootstrapSecret },
      });
      if (Array.isArray(res.recoveryCodes) && res.recoveryCodes.length > 0) {
        setIssuedRecoveryCodes(res.recoveryCodes);
        setPendingAdminUser(res.admin);
      } else {
        onAdminAuthenticated(res.admin);
      }
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t('Erro ao criar administrador.', 'Error creating admin.'));
    } finally {
      setLoading(false);
    }
  };

  const startEnrollment = async (token: string) => {
    setError(null);
    setLoading(true);
    try {
      const res = await apiRequest<{ secret: string; qrCodeDataUrl: string; currentCodePreview?: string }>(
        '/api/admin/2fa/setup-init',
        { method: 'POST', body: { enrollmentToken: token } }
      );
      setEnrollmentToken(token);
      setEnrollmentSecret(res.secret);
      setEnrollmentQr(res.qrCodeDataUrl);
      setEnrollmentPreview(res.currentCodePreview ?? '');
      setEnrollmentCode('');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t('Erro ao iniciar 2FA.', 'Failed to start 2FA setup.'));
    } finally {
      setLoading(false);
    }
  };

  const handleConfirmEnrollment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!enrollmentToken) return;
    setError(null);
    setLoading(true);
    try {
      const res = await apiRequest<{ admin: UserPublic; recoveryCodes: string[] }>(
        '/api/admin/2fa/setup-confirm',
        { method: 'POST', body: { enrollmentToken, totpCode: enrollmentCode } }
      );
      setEnrollmentToken(null);
      setIssuedRecoveryCodes(res.recoveryCodes);
      setPendingAdminUser(res.admin);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t('Código inválido.', 'Invalid code.'));
    } finally {
      setLoading(false);
    }
  };

  const handleAdminLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const res = await apiRequest<{
        admin?: UserPublic;
        requires2fa?: boolean;
        requires2faSetup?: boolean;
        enrollmentToken?: string;
        message?: string;
      }>('/api/admin/login', {
        method: 'POST',
        body: {
          email,
          password,
          totpCode: requires2fa && !useRecoveryCode ? totpCode : undefined,
          recoveryCode: requires2fa && useRecoveryCode ? recoveryCodeInput : undefined,
        },
      });
      if (res.requires2faSetup && res.enrollmentToken) {
        await startEnrollment(res.enrollmentToken);
      } else if (res.requires2fa) {
        setRequires2fa(true);
      } else if (res.admin) {
        onAdminAuthenticated(res.admin);
      }
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t('Não foi possível entrar.', 'Sign-in failed.'));
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen flex flex-col justify-center items-center p-6">
      <div className="w-full max-w-md kid-card p-8 space-y-6">
        <div className="flex items-center justify-between pb-4 border-b border-slate-100">
          <div className="flex items-center gap-3">
            <span className="w-12 h-12 rounded-2xl bg-gradient-to-br from-blue-500 to-indigo-600 text-white flex items-center justify-center shrink-0 shadow-md">
              <Shield className="w-6 h-6" />
            </span>
            <div>
              <h1 className="font-display text-xl font-bold text-slate-900 leading-tight">
                {t('Painel Admin', 'Admin Panel')}
              </h1>
              <p className="text-xs font-semibold text-blue-600">
                {t('Área de gestão fácil', 'Simple management area')}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <LanguageSwitcher compact />
            <button
              type="button"
              onClick={onBackToApp}
              className="text-xs font-medium text-slate-500 hover:text-slate-900 cursor-pointer"
            >
              {t('Voltar', 'Back')}
            </button>
          </div>
        </div>

        {error && (
          <div role="alert" className="p-3.5 bg-red-50 border border-red-200 rounded-2xl text-xs text-red-800">
            {error}
          </div>
        )}

        {checking ? (
          <p className="text-sm text-slate-500 text-center py-8">{t('A verificar...', 'Checking...')}</p>
        ) : issuedRecoveryCodes && pendingAdminUser ? (
          <div className="space-y-4">
            <div className="p-4 bg-emerald-50 border border-emerald-200 rounded-2xl text-xs text-emerald-900 space-y-1">
              <div className="font-semibold text-sm">{t('Guarde os seus códigos de recuperação', 'Save your recovery codes')}</div>
              <p>{t('Estes 10 códigos aparecem só agora. Cada um serve uma vez.', 'These 10 codes are shown only once. Each works once.')}</p>
            </div>
            <div className="grid grid-cols-2 gap-2 p-3 bg-slate-50 border border-slate-200 rounded-2xl font-mono text-xs text-slate-900">
              {issuedRecoveryCodes.map((code) => (
                <div key={code} className="px-2 py-1.5 bg-white border border-slate-200 rounded-xl text-center">{code}</div>
              ))}
            </div>
            <button
              type="button"
              onClick={() => {
                void navigator.clipboard.writeText(issuedRecoveryCodes.join('\n'));
                setCopiedCodes(true);
              }}
              className="w-full py-2.5 px-4 text-xs font-semibold bg-slate-100 hover:bg-slate-200 text-slate-900 rounded-xl cursor-pointer"
            >
              {copiedCodes ? t('Códigos copiados', 'Codes copied') : t('Copiar todos os códigos', 'Copy all codes')}
            </button>
            <label className="flex items-start gap-2 text-xs text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={codesAcknowledged}
                onChange={(e) => setCodesAcknowledged(e.target.checked)}
                className="mt-0.5 accent-[#1D4ED8]"
              />
              <span>{t('Confirmo que guardei estes códigos num lugar seguro.', 'I saved these codes in a safe place.')}</span>
            </label>
            <button
              type="button"
              disabled={!codesAcknowledged}
              onClick={() => onAdminAuthenticated(pendingAdminUser)}
              className="w-full py-3 px-4 text-sm font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:opacity-50 rounded-2xl cursor-pointer"
            >
              {t('Entrar no Painel Admin', 'Enter Admin Panel')}
            </button>
          </div>
        ) : enrollmentToken ? (
          <form onSubmit={handleConfirmEnrollment} className="space-y-4">
            <div className="p-4 bg-blue-50 border border-blue-200 rounded-2xl text-xs text-blue-950 space-y-1">
              <div className="font-semibold text-sm">{t('Activar protecção extra (2FA)', 'Enable extra protection (2FA)')}</div>
              <p>{t('Leia o código QR na sua app autenticadora e escreva os 6 números.', 'Scan the QR code in your authenticator app and enter the 6 digits.')}</p>
            </div>
            {enrollmentQr && (
              <div className="flex justify-center p-3 bg-white border border-slate-200 rounded-2xl">
                <img src={enrollmentQr} alt="QR Code 2FA" className="w-44 h-44" />
              </div>
            )}
            <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-2xl text-xs space-y-2">
              <div className="text-slate-500">{t('Chave manual:', 'Manual key:')}</div>
              <div className="flex items-center gap-2">
                <code className="font-mono text-slate-900 break-all flex-1">{enrollmentSecret}</code>
                <button
                  type="button"
                  onClick={() => {
                    void navigator.clipboard.writeText(enrollmentSecret);
                    setCopiedKey(true);
                  }}
                  className="px-2.5 py-1 bg-white border border-slate-200 text-slate-700 rounded-lg text-[11px] font-medium shrink-0 cursor-pointer"
                >
                  {copiedKey ? t('Copiado', 'Copied') : t('Copiar', 'Copy')}
                </button>
              </div>
              {enrollmentPreview && (
                <div className="font-mono text-slate-500">
                  {t('Código actual:', 'Current code:')} <strong className="text-slate-900">{enrollmentPreview}</strong>
                </div>
              )}
            </div>
            <div>
              <label htmlFor="enroll-2fa-code" className="block text-xs font-medium text-slate-700 mb-1.5">
                {t('Código de 6 números', '6-digit code')}
              </label>
              <input
                id="enroll-2fa-code"
                type="text"
                inputMode="numeric"
                required
                maxLength={6}
                value={enrollmentCode}
                onChange={(e) => setEnrollmentCode(e.target.value)}
                placeholder="000000"
                className="w-full px-3.5 py-2.5 text-sm font-mono tracking-widest bg-white border border-slate-300 rounded-xl text-slate-900"
              />
            </div>
            <button
              type="submit"
              disabled={loading}
              className="w-full py-3 px-4 text-sm font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:opacity-50 rounded-2xl cursor-pointer"
            >
              {loading ? t('A validar...', 'Validating...') : t('Activar 2FA e continuar', 'Enable 2FA & continue')}
            </button>
            <button
              type="button"
              onClick={() => {
                setEnrollmentToken(null);
                setEnrollmentSecret('');
                setEnrollmentQr('');
                setError(null);
              }}
              className="w-full py-1.5 text-xs text-slate-500 hover:text-slate-900 cursor-pointer"
            >
              {t('Voltar ao login', 'Back to sign in')}
            </button>
          </form>
        ) : needsBootstrap ? (
          <form onSubmit={handleBootstrapSubmit} className="space-y-4">
            <div className="p-4 bg-blue-50 border border-blue-200 rounded-2xl text-xs text-blue-950 space-y-1">
              <div className="font-semibold text-sm">{t('Criar primeiro administrador', 'Create first admin')}</div>
              <p>{t('Configuração única inicial com 2FA obrigatório.', 'One-time initial setup with required 2FA.')}</p>
            </div>
            <div>
              <label htmlFor="boot-name" className="block text-xs font-medium text-slate-700 mb-1">
                {t('Nome completo', 'Full name')}
              </label>
              <input
                id="boot-name"
                type="text"
                required
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                placeholder={t('Administrador Principal', 'Main Admin')}
                className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-xl"
              />
            </div>
            <div>
              <label htmlFor="boot-secret" className="block text-xs font-medium text-slate-700 mb-1">
                {t('Senha inicial do servidor', 'Server bootstrap secret')}
              </label>
              <input
                id="boot-secret"
                type="password"
                required
                minLength={32}
                value={bootstrapSecret}
                onChange={(e) => setBootstrapSecret(e.target.value)}
                placeholder="APIGRADE_ADMIN_BOOTSTRAP_SECRET"
                className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-xl"
              />
            </div>
            <div>
              <label htmlFor="boot-email" className="block text-xs font-medium text-slate-700 mb-1">
                {t('E-mail', 'Email')}
              </label>
              <input
                id="boot-email"
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="admin@apigrade.com"
                className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-xl"
              />
            </div>
            <div>
              <label htmlFor="boot-pwd" className="block text-xs font-medium text-slate-700 mb-1">
                {t('Palavra-passe', 'Password')}
              </label>
              <input
                id="boot-pwd"
                type="password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder={t('Mín. 8 letras e números', 'Min. 8 chars & numbers')}
                className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-xl"
              />
            </div>
            <div className="p-4 bg-slate-50 border border-slate-200 rounded-2xl space-y-2.5 text-xs">
              <div className="flex items-center justify-between">
                <span className="font-semibold text-slate-800">{t('Código de 6 números (2FA)', '6-digit code (2FA)')}</span>
                {!totpSecret && (
                  <button
                    type="button"
                    onClick={initBootstrapTotp}
                    className="px-3 py-1.5 bg-[#1D4ED8] hover:bg-[#1E40AF] text-white rounded-xl font-medium cursor-pointer"
                  >
                    {t('Gerar chave', 'Generate key')}
                  </button>
                )}
              </div>
              {totpSecret && (
                <>
                  {totpQr && (
                    <div className="flex justify-center p-2 bg-white border border-slate-200 rounded-xl">
                      <img src={totpQr} alt="QR Code 2FA" className="w-40 h-40" />
                    </div>
                  )}
                  <div className="font-mono text-slate-700 break-all">{totpSecret}</div>
                  {totpPreview && (
                    <div className="font-mono text-slate-500">
                      {t('Código actual:', 'Current code:')} <strong className="text-slate-900">{totpPreview}</strong>
                    </div>
                  )}
                  <input
                    type="text"
                    required
                    maxLength={6}
                    value={totpCode}
                    onChange={(e) => setTotpCode(e.target.value)}
                    placeholder={t('6 números', '6 digits')}
                    aria-label="Código 2FA"
                    className="w-full px-3 py-2 text-sm font-mono bg-white border border-slate-300 rounded-xl"
                  />
                </>
              )}
            </div>
            <button
              type="submit"
              disabled={loading || !totpSecret}
              className="w-full py-3 px-4 text-sm font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:opacity-50 rounded-2xl cursor-pointer"
            >
              {loading ? t('A criar...', 'Creating...') : t('Criar e entrar', 'Create & sign in')}
            </button>
          </form>
        ) : (
          <form onSubmit={handleAdminLogin} className="space-y-4">
            <div>
              <label htmlFor="adm-email" className="block text-xs font-medium text-slate-700 mb-1.5">
                {t('E-mail', 'Email')}
              </label>
              <input
                id="adm-email"
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
            </div>
            <div>
              <label htmlFor="adm-pwd" className="block text-xs font-medium text-slate-700 mb-1.5">
                {t('Palavra-passe', 'Password')}
              </label>
              <input
                id="adm-pwd"
                type="password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
            </div>
            {requires2fa && (
              <div className="space-y-2">
                {!useRecoveryCode ? (
                  <div>
                    <label htmlFor="adm-2fa" className="block text-xs font-medium text-slate-700 mb-1.5">
                      {t('Código 2FA (6 números)', '2FA code (6 digits)')}
                    </label>
                    <input
                      id="adm-2fa"
                      type="text"
                      inputMode="numeric"
                      required
                      maxLength={6}
                      value={totpCode}
                      onChange={(e) => setTotpCode(e.target.value)}
                      placeholder="000000"
                      className="w-full px-3.5 py-2.5 text-sm font-mono tracking-widest border border-slate-300 rounded-xl"
                    />
                  </div>
                ) : (
                  <div>
                    <label htmlFor="adm-recovery" className="block text-xs font-medium text-slate-700 mb-1.5">
                      {t('Código de recuperação', 'Recovery code')}
                    </label>
                    <input
                      id="adm-recovery"
                      type="text"
                      required
                      value={recoveryCodeInput}
                      onChange={(e) => setRecoveryCodeInput(e.target.value)}
                      placeholder="XXXX-XXXX"
                      className="w-full px-3.5 py-2.5 text-sm font-mono border border-slate-300 rounded-xl"
                    />
                  </div>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setUseRecoveryCode((v) => !v);
                    setError(null);
                  }}
                  className="text-xs font-medium text-[#1D4ED8] hover:underline cursor-pointer"
                >
                  {useRecoveryCode
                    ? t('Usar código de 6 números', 'Use 6-digit app code')
                    : t('Usar código de recuperação', 'Use recovery code')}
                </button>
              </div>
            )}
            <button
              type="submit"
              disabled={loading}
              className="w-full py-3 px-4 text-sm font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-2xl cursor-pointer transition-colors"
            >
              {loading ? t('A entrar...', 'Signing in...') : t('Entrar no Painel Admin', 'Sign in to Admin')}
            </button>
          </form>
        )}
      </div>
    </div>
  );
};

interface AdminDashboardProps {
  admin: UserPublic;
  onLogout: () => void;
  onBackToApp: () => void;
}

type AdminTab =
  | 'overview'
  | 'users'
  | 'platform'
  | 'commercial'
  | 'audit'
  | 'settings'
  | 'staff'
  | 'communications'
  | 'content'
  | 'traffic'
  | 'support';

export const AdminConsole: React.FC<AdminDashboardProps> = ({
  admin,
  onLogout,
  onBackToApp,
}) => {
  const { t } = useI18n();
  const [healthStatus, setHealthStatus] = useState<{
    status: string;
    persistence: string;
    snapshotVersion: number | null;
    schemaTables: { present: number; required: number } | null;
    database: { reachable: boolean; schemaReady?: boolean; latencyMs: number; provider: string };
    encryptionConfigured: boolean;
    betterAuthConfigured: boolean;
  } | null>(null);
  const [tab, setTab] = useState<AdminTab>(() => {
    if (!Array.isArray(admin.adminPermissions) && ['super_admin', 'admin', 'manager', 'operator', 'support', 'developer'].includes(admin.role)) return 'overview';
    const permissions = admin.adminPermissions || [];
    if (permissions.includes('admin:read_overview')) return 'overview';
    if (permissions.includes('admin:manage_staff')) return 'staff';
    if (permissions.includes('admin:manage_notifications')) return 'communications';
    if (permissions.includes('admin:manage_content')) return 'content';
    if (permissions.includes('admin:read_traffic')) return 'traffic';
    if (permissions.includes('admin:read_platform')) return 'platform';
    if (permissions.includes('admin:read_users')) return 'users';
    if (permissions.includes('admin:read_audit')) return 'audit';
    if (permissions.includes('admin:manage_billing')) return 'commercial';
    if (permissions.includes('admin:manage_support')) return 'support';
    return 'overview';
  });
  const [overview, setOverview] = useState<{
    stats: Record<string, number>;
    breakdown?: {
      users: { totalAccounts: number; customers: number; staff: number; superAdmins: number; activeAccounts: number; onlineLast15m: number };
      companies: { totalOrganizations: number; note: string };
      events: { receivedTotal: number; receivedAccepted: number; receivedDeduplicated: number; receivedRejected: number };
      deliveries: { uniqueDeliveries: number; deliveredOk: number; failedDeliveries: number; deadLetters: number; retryAttemptsTotal: number; pendingRetryJobs: number };
      apis: { primaryManaged: number; primaryExternal: number; secondaryCopies: number; webhooksPrincipal: number; webhooksVariants: number; proxyRequests: number };
      storageRows: { requestLogs: number; deliveryLogs: number; inboundAttempts: number; notifications: number; pageViews: number; auditLogs: number };
      retentionPreview: { requestLogs: number; deliveryLogs: number; inboundAttempts: number; notifications: number; pageViews: number; auditLogs: number; totalRemovable: number };
    };
    suspiciousLogins: Array<{ id: string; email: string; ipAddress: string; reason: string; createdAt: string }>;
  } | null>(null);
  const [retentionBusy, setRetentionBusy] = useState(false);
  const [retentionReport, setRetentionReport] = useState<{ total: number; detail: string } | null>(null);
  const [users, setUsers] = useState<
    Array<UserPublic & { usage: { primaryApis: number; secondaryApis: number; webhooks: number; requests: number } }>
  >([]);
  const [userSearch, setUserSearch] = useState('');
  const [platformData, setPlatformData] = useState<{
    primaryApis: Array<PrimaryApiPublic & { ownerEmail: string }>;
    secondaryApis: Array<SecondaryApiPublic & { ownerEmail: string }>;
    webhooks: Array<WebhookPublic & { ownerEmail: string }>;
    deliveries: DeliveryLogPublic[];
    supportTickets: SupportTicketPublic[];
  } | null>(null);
  const [commercial, setCommercial] = useState<{
    plans: PlanRecord[];
    promoCodes: PromoCodeRecord[];
    invoices: Array<{ id: string; planName: string; amountEur: number; status: string; createdAt: string }>;
  } | null>(null);
  const [auditLogs, setAuditLogs] = useState<AuditLogPublic[]>([]);
  const [settings, setSettings] = useState<PlatformSettings | null>(null);
  const [staff, setStaff] = useState<UserPublic[]>([]);
  const [staffPermissions, setStaffPermissions] = useState<string[]>([]);
  const [communications, setCommunications] = useState<any[]>([]);
  const [contentPages, setContentPages] = useState<any[]>([]);
  const [traffic, setTraffic] = useState<any>(null);
  const [supportTickets, setSupportTickets] = useState<SupportTicketPublic[]>([]);
  const [newStaffName, setNewStaffName] = useState('');
  const [newStaffEmail, setNewStaffEmail] = useState('');
  const [newStaffPassword, setNewStaffPassword] = useState('');
  const [newStaffRole, setNewStaffRole] = useState<'admin' | 'manager' | 'operator' | 'support' | 'developer'>('support');
  const [newStaffPermissions, setNewStaffPermissions] = useState<string[]>(['admin:read_overview']);
  const [messageTitle, setMessageTitle] = useState('');
  const [messageBody, setMessageBody] = useState('');
  const [messageActionUrl, setMessageActionUrl] = useState('');
  const [messageKind, setMessageKind] = useState('announcement');
  const [pagePath, setPagePath] = useState('/sobre');
  const [pageTitle, setPageTitle] = useState('');
  const [pageBody, setPageBody] = useState('');

  const [editingStaff, setEditingStaff] = useState<{ id: string; fullName: string; permissions: string[] } | null>(null);
  const [editingComm, setEditingComm] = useState<{ id: string; title: string; message: string; actionUrl: string } | null>(null);
  const [replyingTicket, setReplyingTicket] = useState<{ id: string; subject: string; reply: string } | null>(null);
  const [retryJobsSummary, setRetryJobsSummary] = useState<{ pending: number; processing: number; done: number; deadLetter: number } | null>(null);

  const [adminMfaStatus, setAdminMfaStatus] = useState<{ twoFactorEnabled: boolean; recoveryCodesRemaining: number } | null>(null);
  const [adminRegenCode, setAdminRegenCode] = useState('');
  const [adminNewCodes, setAdminNewCodes] = useState<string[] | null>(null);
  const [adminSetupData, setAdminSetupData] = useState<{ secret: string; qrCodeDataUrl: string } | null>(null);
  const [adminSetupCode, setAdminSetupCode] = useState('');

  const [newPromoCode, setNewPromoCode] = useState('');
  const [newPromoDiscount, setNewPromoDiscount] = useState(15);
  const [newPlanName, setNewPlanName] = useState('');
  const [newPlanPrice, setNewPlanPrice] = useState(99);
  const [newPlanMaxPri, setNewPlanMaxPri] = useState(25);

  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [confirmAction, setConfirmAction] = useState<{ title: string; run: () => Promise<void> } | null>(null);

  const can = (permission: string): boolean => {
    if (admin.role === 'super_admin') return true;
    if (Array.isArray(admin.adminPermissions)) return admin.adminPermissions.includes(permission);
    const defaults: Record<string, string[]> = {
      admin: ['admin:read_overview', 'admin:read_users', 'admin:manage_users', 'admin:manage_roles', 'admin:read_platform', 'admin:suspend_integrations', 'admin:manage_billing', 'admin:manage_settings', 'admin:read_audit', 'admin:manage_staff', 'admin:manage_content', 'admin:manage_notifications', 'admin:read_traffic', 'admin:manage_platform_data', 'admin:manage_commercial', 'admin:manage_support'],
      manager: ['admin:read_overview', 'admin:read_users', 'admin:manage_users', 'admin:read_platform', 'admin:suspend_integrations', 'admin:manage_billing', 'admin:read_audit', 'admin:manage_content', 'admin:manage_notifications', 'admin:read_traffic', 'admin:manage_support'],
      operator: ['admin:read_overview', 'admin:read_users', 'admin:read_platform', 'admin:suspend_integrations', 'admin:manage_support'],
      support: ['admin:read_overview', 'admin:read_users', 'admin:read_platform', 'admin:read_audit', 'admin:manage_support'],
      developer: ['admin:read_overview', 'admin:read_platform'],
    };
    return (defaults[admin.role] || []).includes(permission);
  };

  const loadAll = async (q = userSearch) => {
    const safe = async (path: string): Promise<any> => { try { return await apiRequest<any>(path); } catch { return null; } };
    const [ov, us, pl, au, st, mfa] = await Promise.all([
      can('admin:read_overview') ? safe('/api/admin/overview') : Promise.resolve(null),
      can('admin:read_users') ? safe('/api/admin/users?q=' + encodeURIComponent(q)) : Promise.resolve(null),
      can('admin:read_platform') ? safe('/api/admin/platform') : Promise.resolve(null),
      can('admin:read_audit') ? safe('/api/admin/audit-logs') : Promise.resolve(null),
      can('admin:read_overview') ? safe('/api/admin/settings') : Promise.resolve(null),
      safe('/api/admin/2fa/status'),
    ]);
    if (ov) setOverview(ov); if (us) setUsers(us.users); if (pl) setPlatformData(pl); if (au) setAuditLogs(au.auditLogs); if (st) setSettings(st.settings); if (mfa) setAdminMfaStatus(mfa);
    if (can('admin:read_platform')) { const rj = await safe('/api/admin/retry-jobs'); if (rj?.summary) setRetryJobsSummary(rj.summary); }
    if (can('admin:manage_billing')) { const v = await safe('/api/admin/commercial'); if (v) setCommercial(v); }
    if (can('admin:manage_staff')) { const v = await safe('/api/admin/staff'); if (v) { setStaff(v.staff); setStaffPermissions(v.permissions); } }
    if (can('admin:manage_notifications')) { const v = await safe('/api/admin/communications'); if (v) setCommunications(v.notifications); }
    if (can('admin:manage_content')) { const v = await safe('/api/admin/content-pages'); if (v) setContentPages(v.pages); }
    if (can('admin:read_traffic')) { const v = await safe('/api/admin/traffic'); if (v) setTraffic(v); }
    if (can('admin:manage_support')) { const v = await safe('/api/admin/support-tickets'); if (v) setSupportTickets(v.supportTickets); }
    const health = await safe('/api/health/ready');
    if (health) setHealthStatus(health);
  };

  useEffect(() => {
    void loadAll('');
  }, []);

  const handleStatusChange = (targetUser: UserPublic, nextStatus: AccountStatus) => {
    setConfirmAction({
      title: t(`Mudar o estado de ${targetUser.email} para "${nextStatus}"?`, `Change status of ${targetUser.email} to "${nextStatus}"?`),
      run: async () => {
        await apiRequest(`/api/admin/users/${targetUser.id}/status`, {
          method: 'PATCH',
          body: { status: nextStatus },
        });
        setNotice(t(`Estado de ${targetUser.email} actualizado.`, `Updated status for ${targetUser.email}.`));
        await loadAll();
      },
    });
  };

  const handleRoleChange = (targetUser: UserPublic, nextRole: RoleName) => {
    setConfirmAction({
      title: t(`Mudar o papel de ${targetUser.email} para "${nextRole}"?`, `Change role of ${targetUser.email} to "${nextRole}"?`),
      run: async () => {
        await apiRequest(`/api/admin/users/${targetUser.id}/role`, {
          method: 'PATCH',
          body: { role: nextRole },
        });
        setNotice(t(`Papel de ${targetUser.email} actualizado.`, `Updated role for ${targetUser.email}.`));
        await loadAll();
      },
    });
  };

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!settings) return;
    setError(null);
    try {
      await apiRequest('/api/admin/settings', { method: 'PATCH', body: settings });
      setNotice(t('Definições guardadas.', 'Settings saved.'));
      await loadAll();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t('Erro ao guardar definições.', 'Failed to save settings.'));
    }
  };

  const navGroups: Array<{
    title: string;
    items: Array<{
      id: AdminTab;
      label: string;
      icon: React.ComponentType<{ className?: string }>;
      permission: string;
      tileBg: string;
      tileActive: string;
    }>;
  }> = [
    {
      title: t('Painel', 'Dashboard'),
      items: [
        { id: 'overview', label: t('Resumo', 'Summary'), icon: Activity, permission: 'admin:read_overview', tileBg: 'bg-blue-100 text-blue-600', tileActive: 'bg-blue-600 text-white' },
        { id: 'users', label: t('Utilizadores', 'Users'), icon: Users, permission: 'admin:read_users', tileBg: 'bg-emerald-100 text-emerald-600', tileActive: 'bg-emerald-600 text-white' },
        { id: 'staff', label: t('Equipa', 'Team'), icon: UserCog, permission: 'admin:manage_staff', tileBg: 'bg-violet-100 text-violet-600', tileActive: 'bg-violet-600 text-white' },
      ],
    },
    {
      title: t('Operação', 'Operations'),
      items: [
        { id: 'platform', label: t('Apps e APIs', 'Apps & APIs'), icon: Globe, permission: 'admin:read_platform', tileBg: 'bg-sky-100 text-sky-600', tileActive: 'bg-sky-600 text-white' },
        { id: 'support', label: t('Suporte', 'Support'), icon: MessageSquare, permission: 'admin:manage_support', tileBg: 'bg-rose-100 text-rose-600', tileActive: 'bg-rose-500 text-white' },
        { id: 'communications', label: t('Avisos', 'Announcements'), icon: Megaphone, permission: 'admin:manage_notifications', tileBg: 'bg-amber-100 text-amber-600', tileActive: 'bg-amber-500 text-white' },
        { id: 'commercial', label: t('Planos', 'Plans'), icon: CreditCard, permission: 'admin:manage_billing', tileBg: 'bg-lime-100 text-lime-700', tileActive: 'bg-lime-600 text-white' },
      ],
    },
    {
      title: t('Sistema e Site', 'System & Site'),
      items: [
        { id: 'content', label: t('Páginas', 'Pages'), icon: FileText, permission: 'admin:manage_content', tileBg: 'bg-pink-100 text-pink-600', tileActive: 'bg-pink-600 text-white' },
        { id: 'traffic', label: t('Visitas', 'Traffic'), icon: Eye, permission: 'admin:read_traffic', tileBg: 'bg-cyan-100 text-cyan-600', tileActive: 'bg-cyan-600 text-white' },
        { id: 'audit', label: t('Segurança', 'Security'), icon: ShieldAlert, permission: 'admin:read_audit', tileBg: 'bg-orange-100 text-orange-600', tileActive: 'bg-orange-500 text-white' },
        { id: 'settings', label: t('Definições', 'Settings'), icon: Settings, permission: 'admin:manage_settings', tileBg: 'bg-indigo-100 text-indigo-600', tileActive: 'bg-indigo-600 text-white' },
      ],
    },
  ];

  const allNav = navGroups.flatMap((g) => g.items);
  const activeNav = allNav.find((item) => item.id === tab) ?? allNav[0];
  const ActiveIcon = activeNav.icon;

  const sidebarInner = (
    <div className="flex flex-col h-full justify-between bg-white">
      <div className="p-4 space-y-5 overflow-y-auto">
        <div className="flex items-center justify-between px-1">
          <div className="flex items-center gap-3 min-w-0">
            <img src="/icon.svg" alt="" className="w-11 h-11 rounded-2xl shrink-0 shadow-sm" />
            <div className="min-w-0">
              <div className="font-display text-xl font-bold text-slate-900 leading-none truncate">
                ApiGrade
              </div>
              <div className="text-[11px] font-bold text-indigo-600 truncate mt-0.5">
                {t('Admin fácil', 'Simple Admin')}
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setMobileNavOpen(false)}
            aria-label={t('Fechar menu', 'Close menu')}
            className="lg:hidden p-2 text-slate-500 hover:text-slate-800 rounded-xl bg-slate-100 cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <nav className="space-y-5">
          {navGroups.map((group) => {
            const visibleItems = group.items.filter((item) => can(item.permission));
            if (visibleItems.length === 0) return null;
            return (
              <div key={group.title} className="space-y-1.5">
                <div className="px-3 text-[11px] font-extrabold uppercase tracking-wider text-slate-400">
                  {group.title}
                </div>
                <div className="space-y-1">
                  {visibleItems.map((item) => {
                    const Icon = item.icon;
                    const active = tab === item.id;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => {
                          setTab(item.id);
                          setMobileNavOpen(false);
                        }}
                        className={`w-full flex items-center gap-3 px-3 py-2 text-sm font-bold rounded-2xl transition-all text-left cursor-pointer whitespace-nowrap border-2 ${
                          active
                            ? 'bg-blue-50 border-blue-300 border-b-[4px] text-blue-900'
                            : 'border-transparent text-slate-700 hover:bg-slate-50 hover:border-slate-200'
                        }`}
                      >
                        <span className={`w-8 h-8 rounded-xl flex items-center justify-center shrink-0 ${active ? item.tileActive : item.tileBg}`}>
                          <Icon className="w-4 h-4" />
                        </span>
                        <span className="truncate font-display">{item.label}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </nav>
      </div>

      <div className="p-4 border-t-2 border-slate-100 space-y-2 text-xs">
        <div className="px-3 py-2 bg-slate-50 rounded-2xl font-bold text-slate-600 truncate border-2 border-slate-100">{admin.email}</div>
        <button
          type="button"
          onClick={onBackToApp}
          className="w-full px-3.5 py-2.5 text-left text-sm font-bold text-blue-700 bg-blue-50 hover:bg-blue-100 border-2 border-blue-200 rounded-2xl transition-colors cursor-pointer"
        >
          {t('Abrir Área de Cliente', 'Open User Workspace')}
        </button>
        <button
          type="button"
          onClick={onLogout}
          className="w-full px-3.5 py-2.5 text-left text-sm font-bold text-slate-600 hover:text-rose-700 hover:bg-rose-50 rounded-2xl flex items-center gap-2 transition-colors cursor-pointer"
        >
          <LogOut className="w-4 h-4" />
          <span>{t('Sair do Admin', 'Sign out Admin')}</span>
        </button>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen flex">
      {/* Desktop Bright Sidebar */}
      <aside className="hidden lg:block w-[268px] shrink-0 sticky top-0 h-screen border-r-2 border-blue-100 bg-white shadow-[4px_0_24px_rgba(30,64,175,0.04)]">
        {sidebarInner}
      </aside>

      {/* Mobile Drawer */}
      {mobileNavOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div className="w-[280px] h-full shadow-2xl bg-white border-r-2 border-blue-100">
            {sidebarInner}
          </div>
          <div
            className="flex-1 bg-slate-900/40 backdrop-blur-[1px]"
            onClick={() => setMobileNavOpen(false)}
            aria-hidden="true"
          />
        </div>
      )}

      {/* Main Column */}
      <div className="flex-1 min-w-0 flex flex-col">
        <header className="h-[72px] bg-white/90 backdrop-blur-md border-b-2 border-blue-100 px-4 sm:px-6 lg:px-8 flex items-center justify-between gap-4 sticky top-0 z-20">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileNavOpen(true)}
              aria-label={t('Abrir menu admin', 'Open admin menu')}
              className="lg:hidden p-2.5 text-slate-700 bg-blue-50 border-2 border-blue-100 rounded-2xl cursor-pointer"
            >
              <Menu className="w-5 h-5" />
            </button>
            <span className={`hidden sm:flex w-10 h-10 rounded-2xl items-center justify-center shrink-0 ${activeNav.tileBg}`}>
              <ActiveIcon className="w-5 h-5" />
            </span>
            <h1 className="font-display text-xl sm:text-2xl font-bold text-slate-900 truncate whitespace-nowrap">
              {activeNav.label}
            </h1>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            <button
              type="button"
              disabled={refreshing}
              onClick={() => {
                setRefreshing(true);
                void loadAll().finally(() => setRefreshing(false));
              }}
              aria-label={t('Actualizar', 'Refresh')}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-2xl border-2 border-slate-200 border-b-[4px] bg-white text-slate-700 hover:bg-blue-50 hover:border-blue-300 disabled:opacity-60 text-sm font-bold transition-all cursor-pointer whitespace-nowrap"
            >
              <RefreshCw className={`w-4 h-4 ${refreshing ? 'animate-spin' : ''}`} />
              <span className="hidden sm:inline">{refreshing ? t('A actualizar...', 'Refreshing...') : t('Actualizar', 'Refresh')}</span>
            </button>
            <LanguageSwitcher compact />
          </div>
        </header>

        <main className="flex-1 min-w-0 p-4 sm:p-6 lg:p-8 max-w-[1280px] w-full mx-auto space-y-6">
          {error && (
            <div role="alert" className="p-4 bg-rose-50 border-2 border-rose-200 rounded-2xl text-sm font-bold text-rose-800">
              {error}
            </div>
          )}
          {notice && (
            <div className="p-4 bg-emerald-50 border-2 border-emerald-200 rounded-2xl text-sm font-bold text-emerald-900">
              {notice}
            </div>
          )}

          {/* TAB: OVERVIEW */}
          {tab === 'overview' && overview && (
            <div className="space-y-7">
              <section className="rounded-3xl bg-gradient-to-r from-[#2563EB] via-[#4F46E5] to-[#7C3AED] text-white p-6 sm:p-8 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-6 border-b-[6px] border-[#1E3A8A]/40 shadow-lg">
                <div className="space-y-2 max-w-xl">
                  <h2 className="font-display text-2xl sm:text-3xl font-bold tracking-tight !text-white">
                    {t('Olá Admin! Tudo sob controlo.', 'Hi Admin! Everything is clear.')}
                  </h2>
                  <p className="text-sm sm:text-base text-blue-100 leading-relaxed font-semibold">
                    {t(
                      'Veja quem está a usar o ApiGrade, se está tudo a funcionar e o que precisa de ajuda.',
                      'See who is using ApiGrade, whether everything is healthy, and who needs help.'
                    )}
                  </p>
                </div>
                <div className="flex flex-wrap gap-3 shrink-0">
                  {can('admin:read_users') && (
                    <button
                      type="button"
                      onClick={() => setTab('users')}
                      className="kid-btn-white !border-white/70 text-blue-800 whitespace-nowrap"
                    >
                      <Users className="w-4 h-4" />
                      <span>{t('Ver utilizadores', 'View users')}</span>
                    </button>
                  )}
                  {can('admin:manage_support') && (
                    <button
                      type="button"
                      onClick={() => setTab('support')}
                      className="kid-btn-green whitespace-nowrap"
                    >
                      <MessageSquare className="w-4 h-4" />
                      <span>{t('Abrir suporte', 'Open support')}</span>
                    </button>
                  )}
                </div>
              </section>

              {/* 4 Big Colorful KPI Tiles */}
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
                <div className="kid-card p-5 space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-extrabold uppercase tracking-wide text-slate-500">{t('Utilizadores', 'Users')}</span>
                    <span className="w-9 h-9 rounded-xl bg-blue-100 text-blue-600 flex items-center justify-center"><Users className="w-5 h-5" /></span>
                  </div>
                  <div className="font-display text-3xl sm:text-4xl font-bold tabular-nums text-slate-900">
                    {overview.stats.totalUsers}
                  </div>
                  <div className="text-xs font-bold text-blue-600">{overview.stats.activeUsers} {t('activos', 'active')}</div>
                </div>
                <div className="kid-card p-5 space-y-2 !border-sky-200">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-extrabold uppercase tracking-wide text-slate-500">{t('Apps e APIs', 'Apps & APIs')}</span>
                    <span className="w-9 h-9 rounded-xl bg-sky-100 text-sky-600 flex items-center justify-center"><Globe className="w-5 h-5" /></span>
                  </div>
                  <div className="font-display text-3xl sm:text-4xl font-bold tabular-nums text-slate-900">
                    {overview.stats.totalPrimaryApis}
                  </div>
                  <div className="text-xs font-bold text-sky-700">
                    {overview.stats.totalSecondaryApis} {t('cópias', 'copies')} · {overview.stats.totalWebhooks} {t('avisos', 'alerts')}
                  </div>
                </div>
                <div className="kid-card p-5 space-y-2 !border-violet-200">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-extrabold uppercase tracking-wide text-slate-500">{t('Entregas', 'Deliveries')}</span>
                    <span className="w-9 h-9 rounded-xl bg-violet-100 text-violet-600 flex items-center justify-center"><Activity className="w-5 h-5" /></span>
                  </div>
                  <div className="font-display text-3xl sm:text-4xl font-bold tabular-nums text-slate-900">
                    {overview.stats.totalDeliveries}
                  </div>
                  <div className={`text-xs font-bold ${overview.stats.deadLetters > 0 ? 'text-rose-600' : 'text-emerald-700'}`}>
                    {overview.stats.deadLetters} {t('com erro', 'failed')}
                  </div>
                </div>
                <div className="kid-card p-5 space-y-2 !border-emerald-200">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-extrabold uppercase tracking-wide text-slate-500">{t('Receita', 'Revenue')}</span>
                    <span className="w-9 h-9 rounded-xl bg-emerald-100 text-emerald-600 flex items-center justify-center"><CreditCard className="w-5 h-5" /></span>
                  </div>
                  <div className="font-display text-3xl sm:text-4xl font-bold tabular-nums text-emerald-700">
                    €{(overview.stats.totalRevenueEur || 0).toFixed(0)}
                  </div>
                  <div className="text-xs font-bold text-slate-600">
                    {overview.stats.openSupportTickets} {t('pedidos abertos', 'open tickets')}
                  </div>
                </div>
              </div>

              {/* System Health Strip */}
              {healthStatus && (
                <section className="kid-card p-6 space-y-4">
                  <h3 className="text-lg font-bold text-slate-900">
                    {t('Saúde do Sistema', 'System Health')}
                  </h3>
                  <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 text-sm">
                    <div className={`rounded-2xl p-4 border-2 ${healthStatus.database?.reachable ? 'bg-emerald-50 border-emerald-200' : 'bg-rose-50 border-rose-200'}`}>
                      <div className="text-xs font-bold text-slate-600">{t('Base de Dados', 'Database')}</div>
                      <div className={`mt-1 font-display text-lg font-bold tabular-nums ${healthStatus.database?.reachable ? 'text-emerald-700' : 'text-rose-700'}`}>
                        {healthStatus.database?.reachable ? t('OK', 'OK') : t('Erro', 'Error')} · {healthStatus.database?.latencyMs ?? 0}ms
                      </div>
                    </div>
                    <div className={`rounded-2xl p-4 border-2 ${healthStatus.encryptionConfigured ? 'bg-blue-50 border-blue-200' : 'bg-amber-50 border-amber-200'}`}>
                      <div className="text-xs font-bold text-slate-600">{t('Encriptação', 'Encryption')}</div>
                      <div className={`mt-1 font-display text-lg font-bold ${healthStatus.encryptionConfigured ? 'text-blue-700' : 'text-amber-700'}`}>
                        {healthStatus.encryptionConfigured ? t('Configurada', 'Configured') : t('Temporária', 'Temporary')}
                      </div>
                    </div>
                    <div className="rounded-2xl p-4 border-2 bg-violet-50 border-violet-200">
                      <div className="text-xs font-bold text-slate-600">{t('Tabelas prontas', 'Ready tables')}</div>
                      <div className="mt-1 font-display text-lg font-bold text-violet-800 tabular-nums">
                        {healthStatus.schemaTables ? `${healthStatus.schemaTables.present}/${healthStatus.schemaTables.required}` : '—'}
                      </div>
                    </div>
                    <div className="rounded-2xl p-4 border-2 bg-sky-50 border-sky-200">
                      <div className="text-xs font-bold text-slate-600">{t('Login externo', 'External login')}</div>
                      <div className={`mt-1 font-display text-lg font-bold ${healthStatus.betterAuthConfigured ? 'text-emerald-700' : 'text-sky-800'}`}>
                        {healthStatus.betterAuthConfigured ? t('Activo', 'Active') : t('Opcional', 'Optional')}
                      </div>
                    </div>
                  </div>
                </section>
              )}

              {/* Quick Admin Shortcuts */}
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                {[
                  { id: 'users' as AdminTab, perm: 'admin:read_users', title: t('Utilizadores', 'Users'), desc: t('Activar, suspender ou mudar papéis', 'Activate, suspend, or change roles'), icon: Users, tile: 'bg-emerald-100 text-emerald-600', border: 'border-emerald-200 hover:border-emerald-400' },
                  { id: 'platform' as AdminTab, perm: 'admin:read_platform', title: t('Apps e APIs', 'Apps & APIs'), desc: t('Pausar ou apagar ligações', 'Pause or delete connections'), icon: Globe, tile: 'bg-sky-100 text-sky-600', border: 'border-sky-200 hover:border-sky-400' },
                  { id: 'support' as AdminTab, perm: 'admin:manage_support', title: t('Suporte', 'Support'), desc: t('Responder a pedidos de ajuda', 'Reply to help tickets'), icon: MessageSquare, tile: 'bg-rose-100 text-rose-600', border: 'border-rose-200 hover:border-rose-400' },
                  { id: 'audit' as AdminTab, perm: 'admin:read_audit', title: t('Segurança', 'Security'), desc: t('Ver histórico de acções', 'Inspect action history'), icon: ShieldAlert, tile: 'bg-amber-100 text-amber-600', border: 'border-amber-200 hover:border-amber-400' },
                ]
                  .filter((c) => can(c.perm))
                  .map((card) => {
                    const Icon = card.icon;
                    return (
                      <button
                        key={card.id}
                        type="button"
                        onClick={() => setTab(card.id)}
                        className={`group text-left bg-white border-2 border-b-[5px] ${card.border} rounded-3xl p-5 space-y-3 transition-all hover:-translate-y-0.5 cursor-pointer`}
                      >
                        <span className={`w-12 h-12 rounded-2xl ${card.tile} flex items-center justify-center`}>
                          <Icon className="w-6 h-6" />
                        </span>
                        <div>
                          <div className="font-display text-base font-bold text-slate-900 flex items-center justify-between">
                            <span>{card.title}</span>
                            <ArrowRight className="w-4 h-4 text-slate-400 group-hover:translate-x-1 group-hover:text-blue-600 transition-all" />
                          </div>
                          <p className="text-xs font-semibold text-slate-500 mt-1">{card.desc}</p>
                        </div>
                      </button>
                    );
                  })}
              </div>

              {/* Real Breakdown */}
              {overview.breakdown && (
                <section className="bg-white border border-slate-200 rounded-3xl p-6 space-y-4">
                  <h3 className="text-base font-bold text-slate-900">
                    {t('Detalhes reais de utilização', 'Live usage breakdown')}
                  </h3>
                  <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-6 text-sm divide-y md:divide-y-0 md:divide-x divide-slate-100">
                    <div className="pt-2 md:pt-0 space-y-1">
                      <div className="text-xs font-semibold text-slate-500">{t('Contas', 'Accounts')}</div>
                      <div className="font-mono tabular-nums text-slate-900">{t('Clientes:', 'Customers:')} <strong>{overview.breakdown.users.customers}</strong></div>
                      <div className="font-mono tabular-nums text-slate-600 text-xs">{t('Equipa:', 'Team:')} {overview.breakdown.users.staff} · {t('Online 15m:', 'Online 15m:')} {overview.breakdown.users.onlineLast15m}</div>
                    </div>
                    <div className="pt-4 md:pt-0 md:pl-6 space-y-1">
                      <div className="text-xs font-semibold text-slate-500">{t('Eventos recebidos', 'Inbound events')}</div>
                      <div className="font-mono tabular-nums text-slate-900">{t('Total:', 'Total:')} <strong>{overview.breakdown.events.receivedTotal}</strong></div>
                      <div className="font-mono tabular-nums text-slate-600 text-xs">{t('Aceites:', 'Accepted:')} {overview.breakdown.events.receivedAccepted} · {t('Rejeitados:', 'Rejected:')} {overview.breakdown.events.receivedRejected}</div>
                    </div>
                    <div className="pt-4 md:pt-0 md:pl-6 space-y-1">
                      <div className="text-xs font-semibold text-slate-500">{t('Entregas', 'Deliveries')}</div>
                      <div className="font-mono tabular-nums text-slate-900">{t('OK:', 'OK:')} <strong>{overview.breakdown.deliveries.deliveredOk}</strong></div>
                      <div className="font-mono tabular-nums text-slate-600 text-xs">{t('Tentativas:', 'Retries:')} {overview.breakdown.deliveries.retryAttemptsTotal} · {t('Erro:', 'Failed:')} {overview.breakdown.deliveries.deadLetters}</div>
                    </div>
                    <div className="pt-4 md:pt-0 md:pl-6 space-y-1">
                      <div className="text-xs font-semibold text-slate-500">{t('APIs & Avisos', 'APIs & Alerts')}</div>
                      <div className="font-mono tabular-nums text-slate-900">{t('Criadas aqui:', 'Managed:')} <strong>{overview.breakdown.apis.primaryManaged}</strong></div>
                      <div className="font-mono tabular-nums text-slate-600 text-xs">{t('Externas:', 'External:')} {overview.breakdown.apis.primaryExternal} · {t('Cópias:', 'Copies:')} {overview.breakdown.apis.secondaryCopies}</div>
                    </div>
                  </div>
                </section>
              )}

              {/* Suspicious Logins */}
              <div className="bg-white border border-slate-200 rounded-3xl overflow-hidden">
                <div className="px-6 py-4 border-b border-slate-100 text-base font-bold text-slate-900">
                  {t('Tentativas de login falhadas', 'Failed login attempts')}
                </div>
                {overview.suspiciousLogins.length === 0 ? (
                  <div className="p-6 text-sm text-slate-500">{t('Sem alertas de segurança registados.', 'No suspicious login attempts recorded.')}</div>
                ) : (
                  <div className="divide-y divide-slate-100 text-sm">
                    {overview.suspiciousLogins.map((att) => (
                      <div key={att.id} className="px-6 py-3 flex flex-wrap items-center justify-between gap-3">
                        <div>
                          <span className="font-mono text-slate-900">{att.email}</span>
                          <span className="text-slate-300 mx-2">·</span>
                          <span className="text-red-700 text-xs font-medium">{att.reason}</span>
                        </div>
                        <div className="font-mono text-xs text-slate-500 tabular-nums">
                          {att.ipAddress} · {formatDateTime(att.createdAt)}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* TAB: STAFF */}
          {tab === 'staff' && can('admin:manage_staff') && (
            <div className="space-y-6">
              <div>
                <h2 className="font-display text-2xl font-bold text-slate-900">{t('Equipa e permissões', 'Team & permissions')}</h2>
                <p className="text-sm text-slate-500 mt-1">{t('Adicione pessoas para ajudar a gerir a plataforma.', 'Add people to help manage the platform.')}</p>
              </div>
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  setError(null);
                  try {
                    await apiRequest('/api/admin/staff', {
                      method: 'POST',
                      body: { fullName: newStaffName, email: newStaffEmail, password: newStaffPassword, role: newStaffRole, permissions: newStaffPermissions },
                    });
                    setNewStaffName(''); setNewStaffEmail(''); setNewStaffPassword('');
                    setNotice(t('Membro adicionado.', 'Team member added.'));
                    await loadAll();
                  } catch (err) {
                    setError(err instanceof ApiError ? err.message : t('Erro ao adicionar membro.', 'Failed to add member.'));
                  }
                }}
                className="bg-white border border-slate-200 rounded-3xl p-6 space-y-4"
              >
                <h3 className="text-base font-bold text-slate-900">{t('Adicionar membro', 'Add team member')}</h3>
                <div className="grid md:grid-cols-3 gap-3">
                  <input required value={newStaffName} onChange={(e) => setNewStaffName(e.target.value)} placeholder={t('Nome completo', 'Full name')} className="border border-slate-300 rounded-xl px-3.5 py-2.5 text-sm" />
                  <input required type="email" value={newStaffEmail} onChange={(e) => setNewStaffEmail(e.target.value)} placeholder={t('E-mail', 'Email')} className="border border-slate-300 rounded-xl px-3.5 py-2.5 text-sm" />
                  <input required type="password" value={newStaffPassword} onChange={(e) => setNewStaffPassword(e.target.value)} placeholder={t('Palavra-passe inicial', 'Initial password')} className="border border-slate-300 rounded-xl px-3.5 py-2.5 text-sm" />
                </div>
                <select value={newStaffRole} onChange={(e) => setNewStaffRole(e.target.value as 'admin' | 'manager' | 'operator' | 'support' | 'developer')} className="border border-slate-300 rounded-xl px-3.5 py-2 text-sm">
                  <option value="support">{t('Suporte', 'Support')}</option>
                  <option value="operator">{t('Operador', 'Operator')}</option>
                  <option value="manager">{t('Gestor', 'Manager')}</option>
                  <option value="developer">{t('Programador', 'Developer')}</option>
                  <option value="admin">{t('Administrador', 'Admin')}</option>
                </select>
                <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-2 text-xs text-slate-700">
                  {staffPermissions.map((p) => (
                    <label key={p} className="flex gap-2 items-center">
                      <input type="checkbox" checked={newStaffPermissions.includes(p)} onChange={(e) => setNewStaffPermissions((v) => (e.target.checked ? [...v, p] : v.filter((x) => x !== p)))} className="accent-[#1D4ED8]" />
                      <span>{p}</span>
                    </label>
                  ))}
                </div>
                <button className="px-5 py-2.5 rounded-xl bg-[#1D4ED8] hover:bg-[#1E40AF] text-white text-sm font-semibold cursor-pointer">
                  {t('Criar membro', 'Add member')}
                </button>
              </form>

              <div className="bg-white border border-slate-200 rounded-3xl overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-slate-100 text-left text-xs font-medium text-slate-500">
                      <th className="py-3.5 px-6">{t('Pessoa', 'Member')}</th>
                      <th className="py-3.5 px-6">{t('Papel', 'Role')}</th>
                      <th className="py-3.5 px-6">{t('Estado', 'Status')}</th>
                      <th className="py-3.5 px-6 text-right">{t('Acções', 'Actions')}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {staff.map((x) => (
                      <tr key={x.id} className="hover:bg-slate-50/70">
                        <td className="py-3.5 px-6">
                          <div className="font-semibold text-slate-900">{x.fullName}</div>
                          <div className="text-xs text-slate-500">{x.email}</div>
                        </td>
                        <td className="py-3.5 px-6 text-xs text-slate-700 capitalize">{x.role}</td>
                        <td className="py-3.5 px-6 text-xs font-semibold">
                          <span className={x.status === 'active' ? 'text-emerald-700' : 'text-amber-700'}>{x.status}</span>
                        </td>
                        <td className="py-3.5 px-6 text-right text-xs space-x-3 whitespace-nowrap">
                          <button type="button" onClick={async () => { const status = x.status === 'active' ? 'suspended' : 'active'; await apiRequest('/api/admin/staff/' + x.id + '/status', { method: 'PATCH', body: { status } }); await loadAll(); }} className="text-slate-700 hover:underline cursor-pointer">
                            {x.status === 'active' ? t('Suspender', 'Suspend') : t('Reactivar', 'Activate')}
                          </button>
                          <button type="button" onClick={() => setEditingStaff({ id: x.id, fullName: x.fullName, permissions: [...(x.adminPermissions || [])] })} className="text-[#1D4ED8] hover:underline cursor-pointer">
                            {t('Permissões', 'Permissions')}
                          </button>
                          <button type="button" onClick={() => setConfirmAction({ title: t(`Bloquear ${x.email}?`, `Block ${x.email}?`), run: async () => { await apiRequest('/api/admin/staff/' + x.id + '/status', { method: 'PATCH', body: { status: 'blocked' } }); setNotice(t('Membro bloqueado.', 'Member blocked.')); await loadAll(); } })} className="text-amber-700 hover:underline cursor-pointer">
                            {t('Bloquear', 'Block')}
                          </button>
                          <button type="button" onClick={() => setConfirmAction({ title: t(`Remover ${x.email}?`, `Remove ${x.email}?`), run: async () => { await apiRequest('/api/admin/staff/' + x.id + '/status', { method: 'PATCH', body: { status: 'deleted' } }); setNotice(t('Membro removido.', 'Member removed.')); await loadAll(); } })} className="text-red-700 hover:underline cursor-pointer">
                            {t('Eliminar', 'Delete')}
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* TAB: COMMUNICATIONS */}
          {tab === 'communications' && can('admin:manage_notifications') && (
            <div className="space-y-6">
              <div>
                <h2 className="font-display text-2xl font-bold text-slate-900">{t('Avisos e anúncios', 'Announcements')}</h2>
                <p className="text-sm text-slate-500 mt-1">{t('Publique mensagens visíveis para os utilizadores.', 'Publish messages visible to users.')}</p>
              </div>
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  setError(null);
                  try {
                    await apiRequest('/api/admin/communications', { method: 'POST', body: { title: messageTitle, message: messageBody, actionUrl: messageActionUrl, kind: messageKind, audience: 'all', active: true } });
                    setMessageTitle(''); setMessageBody(''); setMessageActionUrl('');
                    setNotice(t('Aviso publicado.', 'Announcement published.'));
                    await loadAll();
                  } catch (err) {
                    setError(err instanceof ApiError ? err.message : t('Erro ao publicar.', 'Failed to publish.'));
                  }
                }}
                className="bg-white border border-slate-200 rounded-3xl p-6 space-y-4"
              >
                <input required value={messageTitle} onChange={(e) => setMessageTitle(e.target.value)} placeholder={t('Título do aviso', 'Announcement title')} className="w-full border border-slate-300 rounded-xl px-3.5 py-2.5 text-sm" />
                <textarea required value={messageBody} onChange={(e) => setMessageBody(e.target.value)} placeholder={t('Escreva a mensagem...', 'Write the message...')} className="w-full border border-slate-300 rounded-xl px-3.5 py-2.5 text-sm min-h-28" />
                <div className="grid sm:grid-cols-2 gap-3">
                  <input value={messageActionUrl} onChange={(e) => setMessageActionUrl(e.target.value)} placeholder={t('Link do botão (opcional)', 'Button URL (optional)')} className="w-full border border-slate-300 rounded-xl px-3.5 py-2.5 text-sm" />
                  <select value={messageKind} onChange={(e) => setMessageKind(e.target.value)} className="border border-slate-300 rounded-xl px-3.5 py-2.5 text-sm">
                    <option value="announcement">{t('Anúncio', 'Announcement')}</option>
                    <option value="notification">{t('Notificação', 'Notification')}</option>
                    <option value="popup">Popup</option>
                    <option value="advertisement">{t('Publicidade', 'Banner')}</option>
                    <option value="cta">CTA</option>
                  </select>
                </div>
                <button className="px-5 py-2.5 bg-[#1D4ED8] hover:bg-[#1E40AF] text-white rounded-xl text-sm font-semibold cursor-pointer">
                  {t('Publicar', 'Publish')}
                </button>
              </form>

              <div className="space-y-3">
                {communications.map((n) => (
                  <div key={n.id} className="bg-white border border-slate-200 rounded-2xl p-5 flex flex-wrap justify-between gap-4">
                    <div className="space-y-1 min-w-0">
                      <div className="font-bold text-slate-900">{n.title}</div>
                      <p className="text-sm text-slate-600">{n.message}</p>
                      <div className="text-xs text-slate-500">{n.kind} · {n.audience} · {n.active ? t('Activa', 'Active') : t('Pausada', 'Inactive')}</div>
                    </div>
                    <div className="flex gap-3 items-start text-xs font-medium shrink-0">
                      <button type="button" onClick={() => setEditingComm({ id: n.id, title: n.title, message: n.message, actionUrl: n.actionUrl || '' })} className="text-[#1D4ED8] hover:underline cursor-pointer">{t('Editar', 'Edit')}</button>
                      <button type="button" onClick={async () => { await apiRequest('/api/admin/communications/' + n.id, { method: 'PATCH', body: { active: !n.active } }); await loadAll(); }} className="text-slate-700 hover:underline cursor-pointer">{n.active ? t('Pausar', 'Pause') : t('Activar', 'Enable')}</button>
                      <button type="button" onClick={() => setConfirmAction({ title: t(`Eliminar "${n.title}"?`, `Delete "${n.title}"?`), run: async () => { await apiRequest('/api/admin/communications/' + n.id, { method: 'DELETE' }); await loadAll(); } })} aria-label={t('Eliminar', 'Delete')} className="text-red-600 hover:text-red-800 cursor-pointer"><Trash2 className="w-4 h-4" /></button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* TAB: CONTENT */}
          {tab === 'content' && can('admin:manage_content') && (
            <div className="space-y-6">
              <div>
                <h2 className="font-display text-2xl font-bold text-slate-900">{t('Páginas do site', 'Site pages')}</h2>
                <p className="text-sm text-slate-500 mt-1">{t('Edite textos informativos publicados no site.', 'Edit informational text published on the site.')}</p>
              </div>
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  await apiRequest('/api/admin/content-pages', { method: 'POST', body: { path: pagePath, title: pageTitle, body: pageBody, published: true } });
                  setNotice(t('Página guardada.', 'Page saved.'));
                  await loadAll();
                }}
                className="bg-white border border-slate-200 rounded-3xl p-6 space-y-4"
              >
                <div className="grid sm:grid-cols-2 gap-3">
                  <input required value={pagePath} onChange={(e) => setPagePath(e.target.value)} placeholder="/sobre" className="w-full border border-slate-300 rounded-xl px-3.5 py-2.5 text-sm font-mono" />
                  <input required value={pageTitle} onChange={(e) => setPageTitle(e.target.value)} placeholder={t('Título da página', 'Page title')} className="w-full border border-slate-300 rounded-xl px-3.5 py-2.5 text-sm" />
                </div>
                <textarea value={pageBody} onChange={(e) => setPageBody(e.target.value)} placeholder={t('Conteúdo da página...', 'Page content...')} className="w-full border border-slate-300 rounded-xl px-3.5 py-2.5 text-sm min-h-40" />
                <button className="px-5 py-2.5 bg-[#1D4ED8] hover:bg-[#1E40AF] text-white rounded-xl text-sm font-semibold cursor-pointer">
                  {t('Guardar página', 'Save page')}
                </button>
              </form>
              <div className="bg-white border border-slate-200 rounded-3xl divide-y divide-slate-100">
                {contentPages.map((p) => (
                  <div key={p.id} className="px-6 py-4 flex items-center justify-between gap-4">
                    <div>
                      <div className="font-semibold text-slate-900">{p.title}</div>
                      <div className="text-xs text-slate-500 font-mono">{p.path} · {p.published ? t('Publicada', 'Published') : t('Rascunho', 'Draft')}</div>
                    </div>
                    <div className="text-xs font-medium space-x-3 shrink-0">
                      <button type="button" onClick={() => { setPagePath(p.path); setPageTitle(p.title); setPageBody(p.body); }} className="text-[#1D4ED8] hover:underline cursor-pointer">{t('Editar', 'Edit')}</button>
                      <button type="button" onClick={async () => { await apiRequest('/api/admin/content-pages/' + p.id, { method: 'PATCH', body: { published: !p.published } }); await loadAll(); }} className="text-slate-700 hover:underline cursor-pointer">{p.published ? t('Esconder', 'Unpublish') : t('Publicar', 'Publish')}</button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* TAB: TRAFFIC */}
          {tab === 'traffic' && can('admin:read_traffic') && traffic && (
            <div className="space-y-6">
              <h2 className="font-display text-2xl font-bold text-slate-900">{t('Visitas ao site', 'Site traffic')}</h2>
              <div className="grid sm:grid-cols-2 gap-4">
                <div className="bg-white border border-slate-200 rounded-2xl p-6">
                  <div className="text-xs font-medium text-slate-500">{t('Visualizações', 'Page views')}</div>
                  <div className="mt-2 font-mono text-3xl font-bold tabular-nums text-slate-900">{traffic.totalViews}</div>
                </div>
                <div className="bg-white border border-slate-200 rounded-2xl p-6">
                  <div className="text-xs font-medium text-slate-500">{t('Visitantes únicos', 'Unique visitors')}</div>
                  <div className="mt-2 font-mono text-3xl font-bold tabular-nums text-slate-900">{traffic.uniqueVisitors}</div>
                </div>
              </div>
              <div className="bg-white border border-slate-200 rounded-3xl p-6">
                <h3 className="text-base font-bold text-slate-900 mb-3">{t('Páginas mais visitadas', 'Top pages')}</h3>
                <div className="divide-y divide-slate-100">
                  {traffic.byPath.map((x: any) => (
                    <div key={x.path} className="flex justify-between py-3 text-sm">
                      <span className="font-mono text-slate-700">{x.path}</span>
                      <strong className="font-mono tabular-nums text-slate-900">{x.count}</strong>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}

          {/* TAB: SUPPORT */}
          {tab === 'support' && can('admin:manage_support') && (
            <div className="space-y-6">
              <div>
                <h2 className="font-display text-2xl font-bold text-slate-900">{t('Pedidos de suporte', 'Support tickets')}</h2>
                <p className="text-sm text-slate-500 mt-1">{t('Responda às dúvidas dos clientes.', 'Reply to customer questions.')}</p>
              </div>
              {supportTickets.length === 0 ? (
                <div className="bg-white border border-slate-200 rounded-3xl p-8 text-center text-sm text-slate-500">
                  {t('Não há pedidos de suporte abertos.', 'No support tickets yet.')}
                </div>
              ) : (
                <div className="space-y-3">
                  {supportTickets.map((ticket) => (
                    <div key={ticket.id} className="bg-white border border-slate-200 rounded-2xl p-5 space-y-3">
                      <div className="flex flex-wrap justify-between gap-3">
                        <div>
                          <div className="font-bold text-slate-900">{ticket.subject}</div>
                          <div className="text-xs text-slate-500">{ticket.ownerEmail} · {ticket.category}</div>
                        </div>
                        <span className="text-xs font-semibold text-slate-600">{ticket.status}</span>
                      </div>
                      <p className="text-sm text-slate-700 whitespace-pre-wrap">{ticket.message}</p>
                      {ticket.adminReply && (
                        <div className="text-xs text-blue-900 bg-blue-50 border border-blue-100 p-3 rounded-xl">
                          {t('Resposta:', 'Reply:')} {ticket.adminReply}
                        </div>
                      )}
                      <div className="flex flex-wrap gap-3 text-xs font-semibold pt-1">
                        <button type="button" onClick={() => setReplyingTicket({ id: ticket.id, subject: ticket.subject, reply: ticket.adminReply || '' })} className="text-[#1D4ED8] hover:underline cursor-pointer">
                          {t('Responder', 'Reply')}
                        </button>
                        <button type="button" onClick={async () => { await apiRequest('/api/admin/support-tickets/' + ticket.id, { method: 'PATCH', body: { status: 'resolved' } }); await loadAll(); }} className="text-emerald-700 hover:underline cursor-pointer">
                          {t('Marcar resolvido', 'Mark resolved')}
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* TAB: USERS */}
          {tab === 'users' && (
            <div className="space-y-6">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="font-display text-2xl font-bold text-slate-900">{t('Utilizadores', 'Users')}</h2>
                  <p className="text-sm text-slate-500 mt-1">{t('Pesquise contas, mude estados ou papéis.', 'Search accounts, update status, or adjust roles.')}</p>
                </div>
                <div className="flex gap-2">
                  <div className="relative">
                    <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="search"
                      value={userSearch}
                      onChange={(e) => setUserSearch(e.target.value)}
                      placeholder={t('Nome ou e-mail...', 'Name or email...')}
                      aria-label={t('Pesquisar utilizadores', 'Search users')}
                      className="pl-9 pr-3 py-2 text-sm bg-white border border-slate-300 rounded-xl"
                    />
                  </div>
                  <button
                    type="button"
                    onClick={() => loadAll(userSearch)}
                    className="px-4 py-2 text-sm font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-xl cursor-pointer whitespace-nowrap"
                  >
                    {t('Procurar', 'Search')}
                  </button>
                </div>
              </div>

              <div className="bg-white border border-slate-200 rounded-3xl overflow-x-auto">
                <table className="w-full text-left border-collapse text-sm">
                  <thead>
                    <tr className="border-b border-slate-100 text-xs font-medium text-slate-500">
                      <th className="py-3.5 px-6">{t('Utilizador', 'User')}</th>
                      <th className="py-3.5 px-6">{t('Papel', 'Role')}</th>
                      <th className="py-3.5 px-6">{t('Estado', 'Status')}</th>
                      <th className="py-3.5 px-6">{t('Uso', 'Usage')}</th>
                      <th className="py-3.5 px-6 text-right">{t('Acções', 'Actions')}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {users.map((u) => (
                      <tr key={u.id} className="hover:bg-slate-50/70">
                        <td className="py-3.5 px-6">
                          <div className="font-semibold text-slate-900">{u.fullName}</div>
                          <div className="text-xs text-slate-500 font-mono">{u.email}</div>
                        </td>
                        <td className="py-3.5 px-6">
                          {(admin.role === 'super_admin' || can('admin:manage_roles')) && u.id !== admin.id && (admin.role === 'super_admin' || u.role !== 'super_admin') ? (
                            <select
                              aria-label={t(`Alterar papel de ${u.email}`, `Change role of ${u.email}`)}
                              value={u.role}
                              onChange={(e) => handleRoleChange(u, e.target.value as RoleName)}
                              className="px-2.5 py-1.5 bg-white border border-slate-300 rounded-lg text-xs"
                            >
                              {(['super_admin', 'admin', 'manager', 'operator', 'support', 'developer', 'user', 'read_only'] as const)
                                .filter((r) => admin.role === 'super_admin' || r !== 'super_admin')
                                .map((r) => (
                                  <option key={r} value={r}>{r}</option>
                                ))}
                            </select>
                          ) : (
                            <span className="text-xs text-slate-700 capitalize">{u.role}</span>
                          )}
                        </td>
                        <td className="py-3.5 px-6 text-xs font-semibold">
                          <span className={u.status === 'active' ? 'text-emerald-700' : u.status === 'pending' ? 'text-amber-700' : 'text-red-700'}>
                            {u.status}
                          </span>
                        </td>
                        <td className="py-3.5 px-6 text-xs font-mono tabular-nums text-slate-600">
                          {u.usage.primaryApis} API · {u.usage.webhooks} WH
                        </td>
                        <td className="py-3.5 px-6 text-right whitespace-nowrap">
                          {u.id !== admin.id && (admin.role === 'super_admin' || admin.role === 'admin') && (
                            <div className="inline-flex gap-2 text-xs font-medium">
                              {u.status !== 'active' ? (
                                <button type="button" onClick={() => handleStatusChange(u, 'active')} className="px-2.5 py-1 text-emerald-700 border border-emerald-200 rounded-lg hover:bg-emerald-50 cursor-pointer">
                                  {t('Activar', 'Activate')}
                                </button>
                              ) : (
                                <>
                                  <button type="button" onClick={() => handleStatusChange(u, 'suspended')} className="px-2.5 py-1 text-amber-700 border border-amber-200 rounded-lg hover:bg-amber-50 cursor-pointer">
                                    {t('Suspender', 'Suspend')}
                                  </button>
                                  <button type="button" onClick={() => handleStatusChange(u, 'blocked')} className="px-2.5 py-1 text-red-700 border border-red-200 rounded-lg hover:bg-red-50 cursor-pointer">
                                    {t('Bloquear', 'Block')}
                                  </button>
                                  <button type="button" onClick={() => handleStatusChange(u, 'deleted')} className="px-2.5 py-1 text-red-900 border border-red-300 rounded-lg hover:bg-red-100 cursor-pointer">
                                    {t('Eliminar', 'Delete')}
                                  </button>
                                </>
                              )}
                            </div>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* TAB: PLATFORM */}
          {tab === 'platform' && platformData && (
            <div className="space-y-6">
              <div>
                <h2 className="font-display text-2xl font-bold text-slate-900">{t('Apps, APIs e Avisos', 'Apps, APIs & Alerts')}</h2>
                <p className="text-sm text-slate-500 mt-1">{t('Controle todas as ligações criadas na plataforma.', 'Manage all connections across the platform.')}</p>
              </div>

              {retryJobsSummary && (
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
                  <div className="bg-white border border-slate-200 rounded-2xl p-4"><div className="text-xs text-slate-500">{t('Pendentes', 'Pending')}</div><div className="mt-1 font-mono text-2xl font-bold tabular-nums">{retryJobsSummary.pending}</div></div>
                  <div className="bg-white border border-slate-200 rounded-2xl p-4"><div className="text-xs text-slate-500">{t('A enviar', 'Processing')}</div><div className="mt-1 font-mono text-2xl font-bold tabular-nums">{retryJobsSummary.processing}</div></div>
                  <div className="bg-white border border-slate-200 rounded-2xl p-4"><div className="text-xs text-slate-500">{t('Concluídos', 'Done')}</div><div className="mt-1 font-mono text-2xl font-bold tabular-nums text-emerald-700">{retryJobsSummary.done}</div></div>
                  <div className="bg-white border border-slate-200 rounded-2xl p-4"><div className="text-xs text-slate-500">{t('Com erro', 'Failed')}</div><div className="mt-1 font-mono text-2xl font-bold tabular-nums text-red-700">{retryJobsSummary.deadLetter}</div></div>
                </div>
              )}

              <div className="bg-white border border-slate-200 rounded-3xl overflow-hidden">
                <div className="px-6 py-4 border-b border-slate-100 text-base font-bold text-slate-900">
                  {t('APIs principais', 'Primary APIs')} ({platformData.primaryApis.length})
                </div>
                {platformData.primaryApis.length === 0 ? (
                  <div className="p-6 text-sm text-slate-500">{t('Nenhuma API registada.', 'No APIs registered.')}</div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse text-sm">
                      <thead>
                        <tr className="border-b border-slate-100 text-xs font-medium text-slate-500">
                          <th className="py-3 px-6">{t('Nome', 'Name')}</th>
                          <th className="py-3 px-6">URL</th>
                          <th className="py-3 px-6">{t('Cópias', 'Copies')}</th>
                          <th className="py-3 px-6">{t('Estado', 'Status')}</th>
                          <th className="py-3 px-6 text-right">{t('Acção', 'Action')}</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {platformData.primaryApis.map((api) => (
                          <tr key={api.id} className="hover:bg-slate-50/70">
                            <td className="py-3.5 px-6">
                              <div className="font-semibold text-slate-900">{api.name}</div>
                              <div className="text-xs text-slate-500">{api.ownerEmail}</div>
                            </td>
                            <td className="py-3.5 px-6 font-mono text-xs text-slate-600 max-w-[260px] truncate">{api.baseUrl}</td>
                            <td className="py-3.5 px-6 font-mono text-xs tabular-nums">{api.secondaryCount}/10</td>
                            <td className="py-3.5 px-6 text-xs font-semibold">
                              <span className={api.status === 'active' ? 'text-emerald-700' : 'text-red-700'}>{api.status}</span>
                            </td>
                            <td className="py-3.5 px-6 text-right space-x-2 whitespace-nowrap text-xs">
                              <button type="button" onClick={async () => { await apiRequest(`/api/admin/primary-apis/${api.id}/toggle-suspend`, { method: 'POST' }); await loadAll(); }} className="px-3 py-1.5 border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer">
                                {api.status === 'active' ? t('Pausar', 'Pause') : t('Reactivar', 'Activate')}
                              </button>
                              <button type="button" onClick={() => setConfirmAction({ title: t(`Eliminar "${api.name}"?`, `Delete "${api.name}"?`), run: async () => { await apiRequest('/api/admin/primary-apis/' + api.id, { method: 'DELETE' }); setNotice(t('API eliminada.', 'API deleted.')); await loadAll(); } })} className="px-3 py-1.5 border border-red-200 text-red-700 rounded-lg hover:bg-red-50 cursor-pointer">
                                {t('Eliminar', 'Delete')}
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>

              <div className="bg-white border border-slate-200 rounded-3xl overflow-hidden">
                <div className="px-6 py-4 border-b border-slate-100 text-base font-bold text-slate-900">
                  {t('Cópias de API', 'Secondary APIs')} ({platformData.secondaryApis.length})
                </div>
                <div className="divide-y divide-slate-100">
                  {platformData.secondaryApis.map((api) => (
                    <div key={api.id} className="px-6 py-3.5 flex flex-wrap items-center justify-between gap-3 text-sm">
                      <div className="min-w-0">
                        <div className="font-semibold text-slate-900">{api.name}</div>
                        <div className="text-xs text-slate-500 truncate">{api.ownerEmail} · {api.endpointUrl}</div>
                      </div>
                      <div className="flex gap-3 items-center text-xs shrink-0">
                        <span className={api.status === 'active' ? 'text-emerald-700 font-semibold' : 'text-slate-500'}>{api.status}</span>
                        <button type="button" onClick={async () => { await apiRequest('/api/admin/secondary-apis/' + api.id + '/status', { method: 'PATCH', body: { status: api.status === 'active' ? 'inactive' : 'active' } }); await loadAll(); }} className="text-slate-700 hover:underline cursor-pointer">{api.status === 'active' ? t('Pausar', 'Pause') : t('Activar', 'Enable')}</button>
                        <button type="button" onClick={() => setConfirmAction({ title: t(`Eliminar "${api.name}"?`, `Delete "${api.name}"?`), run: async () => { await apiRequest('/api/admin/secondary-apis/' + api.id, { method: 'DELETE' }); setNotice(t('Cópia eliminada.', 'Copy deleted.')); await loadAll(); } })} className="text-red-700 hover:underline cursor-pointer">{t('Eliminar', 'Delete')}</button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              <div className="bg-white border border-slate-200 rounded-3xl overflow-hidden">
                <div className="px-6 py-4 border-b border-slate-100 text-base font-bold text-slate-900">
                  {t('Avisos (Webhooks)', 'Webhooks')} ({platformData.webhooks.length})
                </div>
                <div className="divide-y divide-slate-100">
                  {platformData.webhooks.map((wh) => (
                    <div key={wh.id} className="px-6 py-3.5 flex flex-wrap items-center justify-between gap-3 text-sm">
                      <div className="min-w-0">
                        <div className="font-semibold text-slate-900">{wh.name}</div>
                        <div className="text-xs text-slate-500 truncate">{wh.ownerEmail} · {wh.brandedWebhookUrl}</div>
                      </div>
                      <div className="flex gap-3 items-center text-xs shrink-0">
                        <span className={wh.status === 'active' ? 'text-emerald-700 font-semibold' : 'text-slate-500'}>{wh.status}</span>
                        <button type="button" onClick={async () => { await apiRequest('/api/admin/webhooks/' + wh.id + '/status', { method: 'PATCH', body: { status: wh.status === 'active' ? 'inactive' : 'active' } }); await loadAll(); }} className="text-slate-700 hover:underline cursor-pointer">{wh.status === 'active' ? t('Pausar', 'Pause') : t('Activar', 'Enable')}</button>
                        <button type="button" onClick={() => setConfirmAction({ title: t(`Eliminar "${wh.name}"?`, `Delete "${wh.name}"?`), run: async () => { await apiRequest('/api/admin/webhooks/' + wh.id, { method: 'DELETE' }); setNotice(t('Aviso eliminado.', 'Webhook deleted.')); await loadAll(); } })} className="text-red-700 hover:underline cursor-pointer">{t('Eliminar', 'Delete')}</button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}

          {/* TAB: COMMERCIAL */}
          {tab === 'commercial' && commercial && (
            <div className="space-y-6">
              <div>
                <h2 className="font-display text-2xl font-bold text-slate-900">{t('Planos e promoções', 'Plans & promos')}</h2>
                <p className="text-sm text-slate-500 mt-1">{t('Defina preços, limites e códigos de desconto.', 'Configure prices, limits, and promo codes.')}</p>
              </div>
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                <form
                  onSubmit={async (e) => {
                    e.preventDefault();
                    await apiRequest('/api/admin/plans', { method: 'POST', body: { name: newPlanName, priceMonthlyEur: newPlanPrice, maxPrimaryApis: newPlanMaxPri } });
                    setNewPlanName('');
                    setNotice(t('Plano guardado.', 'Plan saved.'));
                    await loadAll();
                  }}
                  className="bg-white border border-slate-200 rounded-3xl p-6 space-y-4"
                >
                  <h3 className="text-base font-bold text-slate-900">{t('Criar plano', 'Create / update plan')}</h3>
                  <input type="text" required value={newPlanName} onChange={(e) => setNewPlanName(e.target.value)} placeholder={t('Nome do plano (ex: Business)', 'Plan name (e.g. Business)')} className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-xl" />
                  <div className="grid grid-cols-2 gap-3">
                    <input type="number" value={newPlanPrice} onChange={(e) => setNewPlanPrice(Number(e.target.value))} placeholder={t('Preço EUR/mês', 'Price EUR/mo')} className="px-3.5 py-2.5 text-sm font-mono border border-slate-300 rounded-xl" />
                    <input type="number" value={newPlanMaxPri} onChange={(e) => setNewPlanMaxPri(Number(e.target.value))} placeholder={t('Máx. APIs', 'Max APIs')} className="px-3.5 py-2.5 text-sm font-mono border border-slate-300 rounded-xl" />
                  </div>
                  <button type="submit" className="px-5 py-2.5 text-sm font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-xl cursor-pointer">
                    {t('Guardar plano', 'Save plan')}
                  </button>
                </form>

                <form
                  onSubmit={async (e) => {
                    e.preventDefault();
                    await apiRequest('/api/admin/promo-codes', { method: 'POST', body: { code: newPromoCode, discountPercent: newPromoDiscount } });
                    setNewPromoCode('');
                    setNotice(t('Código criado.', 'Promo code created.'));
                    await loadAll();
                  }}
                  className="bg-white border border-slate-200 rounded-3xl p-6 space-y-4"
                >
                  <h3 className="text-base font-bold text-slate-900">{t('Código de desconto', 'Promo code')}</h3>
                  <div className="grid grid-cols-2 gap-3">
                    <input type="text" required value={newPromoCode} onChange={(e) => setNewPromoCode(e.target.value.toUpperCase())} placeholder="EX: PRO30" className="px-3.5 py-2.5 text-sm font-mono border border-slate-300 rounded-xl" />
                    <input type="number" min={1} max={100} value={newPromoDiscount} onChange={(e) => setNewPromoDiscount(Number(e.target.value))} placeholder="%" className="px-3.5 py-2.5 text-sm font-mono border border-slate-300 rounded-xl" />
                  </div>
                  <button type="submit" className="px-5 py-2.5 text-sm font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-xl cursor-pointer">
                    {t('Criar código', 'Create code')}
                  </button>
                  <div className="pt-3 border-t border-slate-100 text-xs text-slate-600 space-y-1">
                    {commercial.promoCodes.map((c) => (
                      <div key={c.id} className="font-mono tabular-nums">
                        {c.code} · {c.discountPercent}% · {c.usesCount}/{c.maxUses} {t('usos', 'uses')}
                      </div>
                    ))}
                  </div>
                </form>
              </div>
            </div>
          )}

          {/* TAB: AUDIT */}
          {tab === 'audit' && (
            <div className="space-y-6">
              <div>
                <h2 className="font-display text-2xl font-bold text-slate-900">{t('Segurança e registos', 'Security & audit log')}</h2>
                <p className="text-sm text-slate-500 mt-1">{t('Histórico completo de acções importantes.', 'Complete history of important actions.')}</p>
              </div>
              <div className="bg-white border border-slate-200 rounded-3xl overflow-x-auto">
                <table className="w-full text-left border-collapse text-sm">
                  <thead>
                    <tr className="border-b border-slate-100 text-xs font-medium text-slate-500">
                      <th className="py-3.5 px-6">{t('Acção', 'Action')}</th>
                      <th className="py-3.5 px-6">{t('Quem fez', 'Actor')}</th>
                      <th className="py-3.5 px-6">IP</th>
                      <th className="py-3.5 px-6">{t('Data', 'Date')}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {auditLogs.map((a) => (
                      <tr key={a.id} className="hover:bg-slate-50/70">
                        <td className="py-3 px-6 font-mono text-xs text-slate-900">{a.action}</td>
                        <td className="py-3 px-6 text-xs text-slate-700">{a.actorEmail} · {a.actorRole}</td>
                        <td className="py-3 px-6 font-mono text-xs text-slate-500">{a.ipAddress}</td>
                        <td className="py-3 px-6 text-xs text-slate-500 tabular-nums">{formatDateTime(a.createdAt)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* TAB: SETTINGS */}
          {tab === 'settings' && settings && (
            <form onSubmit={handleSaveSettings} className="bg-white border border-slate-200 rounded-3xl p-6 max-w-2xl space-y-6">
              <h2 className="font-display text-xl font-bold text-slate-900">{t('Definições gerais', 'General settings')}</h2>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-sm">
                <div>
                  <label htmlFor="set-name" className="block text-xs font-medium text-slate-700 mb-1.5">{t('Nome da plataforma', 'Platform name')}</label>
                  <input id="set-name" type="text" value={settings.platformName} onChange={(e) => setSettings({ ...settings, platformName: e.target.value })} className="w-full px-3.5 py-2.5 border border-slate-300 rounded-xl" />
                </div>
                <div>
                  <label htmlFor="set-email" className="block text-xs font-medium text-slate-700 mb-1.5">{t('E-mail de suporte', 'Support email')}</label>
                  <input id="set-email" type="email" value={settings.supportEmail} onChange={(e) => setSettings({ ...settings, supportEmail: e.target.value })} className="w-full px-3.5 py-2.5 border border-slate-300 rounded-xl" />
                </div>
                <div>
                  <label htmlFor="set-rate" className="block text-xs font-medium text-slate-700 mb-1.5">{t('Limite por minuto', 'Rate limit (/min)')}</label>
                  <input id="set-rate" type="number" value={settings.defaultRateLimitPerMin} onChange={(e) => setSettings({ ...settings, defaultRateLimitPerMin: Number(e.target.value) })} className="w-full px-3.5 py-2.5 font-mono border border-slate-300 rounded-xl" />
                </div>
                <div>
                  <label htmlFor="set-lock" className="block text-xs font-medium text-slate-700 mb-1.5">{t('Tentativas máx. login', 'Max login attempts')}</label>
                  <input id="set-lock" type="number" value={settings.maxLoginAttempts} onChange={(e) => setSettings({ ...settings, maxLoginAttempts: Number(e.target.value) })} className="w-full px-3.5 py-2.5 font-mono border border-slate-300 rounded-xl" />
                </div>
              </div>

              <div className="space-y-3 pt-4 border-t border-slate-100 text-sm">
                <label className="flex items-center gap-2.5 cursor-pointer">
                  <input type="checkbox" checked={settings.enforceHttpsOutbound} onChange={(e) => setSettings({ ...settings, enforceHttpsOutbound: e.target.checked })} className="accent-[#1D4ED8]" />
                  <span>{t('Exigir HTTPS nas ligações externas', 'Require HTTPS for external links')}</span>
                </label>
                <label className="flex items-center gap-2.5 text-red-700 font-medium cursor-pointer">
                  <input type="checkbox" checked={settings.maintenanceMode} onChange={(e) => setSettings({ ...settings, maintenanceMode: e.target.checked })} className="accent-red-700" />
                  <span>{t('Modo de manutenção (bloqueia acesso de clientes)', 'Maintenance mode (blocks customer access)')}</span>
                </label>
              </div>

              <div className="space-y-3 pt-4 border-t border-slate-100">
                <h3 className="text-sm font-bold text-slate-900">{t('Tempo de retenção (dias)', 'Retention window (days)')}</h3>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 text-xs">
                  <div><label htmlFor="ret-req" className="block font-medium text-slate-600 mb-1">{t('Pedidos HTTP', 'HTTP logs')}</label><input id="ret-req" type="number" min={1} max={365} value={settings.retentionRequestLogsDays ?? 30} onChange={(e) => setSettings({ ...settings, retentionRequestLogsDays: Number(e.target.value) })} className="w-full px-3 py-2 font-mono border border-slate-300 rounded-xl" /></div>
                  <div><label htmlFor="ret-del" className="block font-medium text-slate-600 mb-1">{t('Entregas', 'Deliveries')}</label><input id="ret-del" type="number" min={3} max={365} value={settings.retentionDeliveryLogsDays ?? 30} onChange={(e) => setSettings({ ...settings, retentionDeliveryLogsDays: Number(e.target.value) })} className="w-full px-3 py-2 font-mono border border-slate-300 rounded-xl" /></div>
                  <div><label htmlFor="ret-inb" className="block font-medium text-slate-600 mb-1">{t('Entradas', 'Inbound')}</label><input id="ret-inb" type="number" min={1} max={180} value={settings.retentionInboundAttemptsDays ?? 14} onChange={(e) => setSettings({ ...settings, retentionInboundAttemptsDays: Number(e.target.value) })} className="w-full px-3 py-2 font-mono border border-slate-300 rounded-xl" /></div>
                  <div><label htmlFor="ret-notif" className="block font-medium text-slate-600 mb-1">{t('Notificações', 'Notifications')}</label><input id="ret-notif" type="number" min={7} max={365} value={settings.retentionNotificationsDays ?? 60} onChange={(e) => setSettings({ ...settings, retentionNotificationsDays: Number(e.target.value) })} className="w-full px-3 py-2 font-mono border border-slate-300 rounded-xl" /></div>
                  <div><label htmlFor="ret-pv" className="block font-medium text-slate-600 mb-1">{t('Visitas', 'Traffic')}</label><input id="ret-pv" type="number" min={7} max={730} value={settings.retentionMetricsDays ?? 90} onChange={(e) => setSettings({ ...settings, retentionMetricsDays: Number(e.target.value) })} className="w-full px-3 py-2 font-mono border border-slate-300 rounded-xl" /></div>
                  <div><label htmlFor="ret-aud" className="block font-medium text-slate-600 mb-1">{t('Auditoria', 'Audit')}</label><input id="ret-aud" type="number" min={30} max={1095} value={settings.retentionAuditLogsDays ?? 180} onChange={(e) => setSettings({ ...settings, retentionAuditLogsDays: Number(e.target.value) })} className="w-full px-3 py-2 font-mono border border-slate-300 rounded-xl" /></div>
                </div>
                <div className="flex flex-wrap gap-2 pt-1">
                  <button
                    type="button"
                    disabled={retentionBusy}
                    onClick={async () => {
                      setRetentionBusy(true); setRetentionReport(null);
                      try {
                        const res = await apiRequest<{ preview: { requestLogs: number; deliveryLogs: number; inboundAttempts: number; notifications: number; pageViews: number; auditLogs: number; totalRemovable: number } }>('/api/admin/retention/preview', { method: 'POST' });
                        setRetentionReport({ total: res.preview.totalRemovable, detail: t(`Prontos para limpar: ${res.preview.totalRemovable} registos antigos.`, `Eligible to remove: ${res.preview.totalRemovable} old records.`) });
                      } catch (err) {
                        setError(err instanceof ApiError ? err.message : t('Erro ao verificar limpeza.', 'Failed to preview cleanup.'));
                      } finally { setRetentionBusy(false); }
                    }}
                    className="px-3.5 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-xl cursor-pointer"
                  >
                    {t('Ver o que pode limpar', 'Preview cleanup')}
                  </button>
                  {admin.role === 'super_admin' && (
                    <button
                      type="button"
                      disabled={retentionBusy}
                      onClick={async () => {
                        setRetentionBusy(true); setError(null);
                        try {
                          const res = await apiRequest<{ removed: { totalRemoved: number } }>('/api/admin/retention/run', { method: 'POST', body: { confirm: true } });
                          setRetentionReport({ total: res.removed.totalRemoved, detail: t(`Limpeza feita: ${res.removed.totalRemoved} registos removidos.`, `Cleanup complete: ${res.removed.totalRemoved} records removed.`) });
                          await loadAll();
                        } catch (err) {
                          setError(err instanceof ApiError ? err.message : t('Erro na limpeza.', 'Cleanup failed.'));
                        } finally { setRetentionBusy(false); }
                      }}
                      className="px-3.5 py-2 text-xs font-semibold text-amber-900 bg-amber-50 border border-amber-300 hover:bg-amber-100 rounded-xl cursor-pointer"
                    >
                      {t('Limpar agora', 'Run cleanup')}
                    </button>
                  )}
                </div>
                {retentionReport && <div className="p-3 bg-slate-50 border border-slate-200 rounded-xl text-xs text-slate-700">{retentionReport.detail}</div>}
              </div>

              <button type="submit" className="px-5 py-2.5 text-sm font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-xl cursor-pointer">
                {t('Guardar definições', 'Save settings')}
              </button>
            </form>
          )}

          {/* Admin 2FA card */}
          {tab === 'settings' && adminMfaStatus && (
            <div className="bg-white border border-slate-200 rounded-3xl p-6 max-w-2xl space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h3 className="text-base font-bold text-slate-900">{t('Protecção 2FA da sua conta', '2FA protection for your account')}</h3>
                  <p className="text-xs text-slate-600 mt-0.5">
                    {adminMfaStatus.twoFactorEnabled
                      ? t(`Activo · ${adminMfaStatus.recoveryCodesRemaining} códigos restantes`, `Active · ${adminMfaStatus.recoveryCodesRemaining} codes left`)
                      : t('Por configurar', 'Not set up')}
                  </p>
                </div>
                {!adminMfaStatus.twoFactorEnabled && !adminSetupData && (
                  <button
                    type="button"
                    onClick={async () => {
                      setError(null);
                      try {
                        const res = await apiRequest<{ secret: string; qrCodeDataUrl: string }>('/api/admin/2fa/setup-init', { method: 'POST' });
                        setAdminSetupData(res);
                      } catch (err) {
                        setError(err instanceof ApiError ? err.message : t('Erro ao iniciar 2FA.', 'Error starting 2FA.'));
                      }
                    }}
                    className="px-4 py-2 text-xs font-semibold text-white bg-[#1D4ED8] rounded-xl cursor-pointer"
                  >
                    {t('Configurar 2FA', 'Set up 2FA')}
                  </button>
                )}
              </div>

              {adminSetupData && (
                <form
                  onSubmit={async (e) => {
                    e.preventDefault(); setError(null);
                    try {
                      const res = await apiRequest<{ recoveryCodes: string[]; message: string }>('/api/admin/2fa/setup-confirm', { method: 'POST', body: { totpCode: adminSetupCode } });
                      setAdminSetupData(null); setAdminSetupCode(''); setAdminNewCodes(res.recoveryCodes); setNotice(res.message); await loadAll();
                    } catch (err) {
                      setError(err instanceof ApiError ? err.message : t('Código inválido.', 'Invalid code.'));
                    }
                  }}
                  className="p-4 bg-slate-50 border border-slate-200 rounded-2xl space-y-3 text-xs"
                >
                  <img src={adminSetupData.qrCodeDataUrl} alt="QR Code 2FA" className="w-40 h-40 bg-white p-2 rounded-xl border border-slate-200" />
                  <div className="font-mono break-all">{adminSetupData.secret}</div>
                  <div className="flex gap-2 max-w-xs">
                    <input required maxLength={6} value={adminSetupCode} onChange={(e) => setAdminSetupCode(e.target.value)} placeholder="6 dígitos" className="flex-1 px-3 py-2 border border-slate-300 rounded-xl font-mono bg-white" />
                    <button type="submit" className="px-4 py-2 bg-emerald-700 text-white rounded-xl font-semibold cursor-pointer">{t('Activar', 'Enable')}</button>
                  </div>
                </form>
              )}

              {adminMfaStatus.twoFactorEnabled && (
                <form
                  onSubmit={async (e) => {
                    e.preventDefault(); setError(null);
                    try {
                      const res = await apiRequest<{ recoveryCodes: string[]; message: string }>('/api/admin/2fa/recovery-codes/regenerate', { method: 'POST', body: { totpCode: adminRegenCode } });
                      setAdminRegenCode(''); setAdminNewCodes(res.recoveryCodes); setNotice(res.message); await loadAll();
                    } catch (err) {
                      setError(err instanceof ApiError ? err.message : t('Código inválido.', 'Invalid code.'));
                    }
                  }}
                  className="flex flex-wrap gap-2 items-center pt-3 border-t border-slate-100 text-xs"
                >
                  <input required maxLength={6} value={adminRegenCode} onChange={(e) => setAdminRegenCode(e.target.value)} placeholder={t('Código 6 dígitos', '6-digit code')} className="px-3.5 py-2 border border-slate-300 rounded-xl font-mono" />
                  <button type="submit" className="px-4 py-2 bg-slate-900 text-white rounded-xl font-semibold cursor-pointer">{t('Gerar novos códigos', 'Regenerate codes')}</button>
                </form>
              )}

              {adminNewCodes && (
                <div className="p-4 bg-emerald-50 border border-emerald-200 rounded-2xl space-y-2 text-xs">
                  <div className="font-semibold text-emerald-900">{t('Novos códigos de recuperação:', 'New recovery codes:')}</div>
                  <div className="grid grid-cols-2 sm:grid-cols-5 gap-1.5 font-mono text-emerald-950">
                    {adminNewCodes.map((c) => <div key={c} className="bg-white border border-emerald-200 rounded-lg px-2 py-1 text-center">{c}</div>)}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Modals */}
          {editingStaff && (
            <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4" role="dialog" aria-modal="true">
              <div className="bg-white border border-slate-200 rounded-3xl p-6 max-w-lg w-full space-y-4">
                <h2 className="text-base font-bold text-slate-900">{t('Permissões de', 'Permissions for')} {editingStaff.fullName}</h2>
                <div className="grid sm:grid-cols-2 gap-2 max-h-72 overflow-y-auto text-xs">
                  {staffPermissions.map((p) => (
                    <label key={p} className="flex items-center gap-2">
                      <input type="checkbox" checked={editingStaff.permissions.includes(p)} onChange={(e) => setEditingStaff({ ...editingStaff, permissions: e.target.checked ? [...editingStaff.permissions, p] : editingStaff.permissions.filter((item) => item !== p) })} className="accent-[#1D4ED8]" />
                      <span className="font-mono">{p}</span>
                    </label>
                  ))}
                </div>
                <div className="flex justify-end gap-2">
                  <button type="button" onClick={() => setEditingStaff(null)} className="px-4 py-2 text-xs font-medium border border-slate-300 rounded-xl cursor-pointer">{t('Cancelar', 'Cancel')}</button>
                  <button type="button" onClick={async () => { await apiRequest('/api/admin/staff/' + editingStaff.id + '/permissions', { method: 'PATCH', body: { permissions: editingStaff.permissions } }); setEditingStaff(null); setNotice(t('Permissões actualizadas.', 'Permissions updated.')); await loadAll(); }} className="px-4 py-2 text-xs font-semibold text-white bg-[#1D4ED8] rounded-xl cursor-pointer">{t('Guardar', 'Save')}</button>
                </div>
              </div>
            </div>
          )}

          {editingComm && (
            <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4" role="dialog" aria-modal="true">
              <form onSubmit={async (e) => { e.preventDefault(); await apiRequest('/api/admin/communications/' + editingComm.id, { method: 'PATCH', body: { title: editingComm.title, message: editingComm.message, actionUrl: editingComm.actionUrl } }); setEditingComm(null); setNotice(t('Aviso actualizado.', 'Announcement updated.')); await loadAll(); }} className="bg-white border border-slate-200 rounded-3xl p-6 max-w-md w-full space-y-3">
                <h2 className="text-base font-bold text-slate-900">{t('Editar aviso', 'Edit announcement')}</h2>
                <input required value={editingComm.title} onChange={(e) => setEditingComm({ ...editingComm, title: e.target.value })} className="w-full border border-slate-300 rounded-xl px-3.5 py-2 text-sm" placeholder={t('Título', 'Title')} />
                <textarea required value={editingComm.message} onChange={(e) => setEditingComm({ ...editingComm, message: e.target.value })} className="w-full border border-slate-300 rounded-xl px-3.5 py-2 text-sm min-h-24" placeholder={t('Mensagem', 'Message')} />
                <input value={editingComm.actionUrl} onChange={(e) => setEditingComm({ ...editingComm, actionUrl: e.target.value })} className="w-full border border-slate-300 rounded-xl px-3.5 py-2 text-sm" placeholder="URL (opcional)" />
                <div className="flex justify-end gap-2">
                  <button type="button" onClick={() => setEditingComm(null)} className="px-4 py-2 text-xs font-medium border border-slate-300 rounded-xl cursor-pointer">{t('Cancelar', 'Cancel')}</button>
                  <button type="submit" className="px-4 py-2 text-xs font-semibold text-white bg-[#1D4ED8] rounded-xl cursor-pointer">{t('Guardar', 'Save')}</button>
                </div>
              </form>
            </div>
          )}

          {replyingTicket && (
            <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4" role="dialog" aria-modal="true">
              <form onSubmit={async (e) => { e.preventDefault(); await apiRequest('/api/admin/support-tickets/' + replyingTicket.id, { method: 'PATCH', body: { adminReply: replyingTicket.reply, status: 'in_progress' } }); setReplyingTicket(null); setNotice(t('Resposta enviada.', 'Reply sent.')); await loadAll(); }} className="bg-white border border-slate-200 rounded-3xl p-6 max-w-md w-full space-y-3">
                <h2 className="text-base font-bold text-slate-900">{t('Responder:', 'Reply:')} {replyingTicket.subject}</h2>
                <textarea required value={replyingTicket.reply} onChange={(e) => setReplyingTicket({ ...replyingTicket, reply: e.target.value })} className="w-full border border-slate-300 rounded-xl px-3.5 py-2 text-sm min-h-28" placeholder={t('Escreva a resposta...', 'Write your reply...')} />
                <div className="flex justify-end gap-2">
                  <button type="button" onClick={() => setReplyingTicket(null)} className="px-4 py-2 text-xs font-medium border border-slate-300 rounded-xl cursor-pointer">{t('Cancelar', 'Cancel')}</button>
                  <button type="submit" className="px-4 py-2 text-xs font-semibold text-white bg-[#1D4ED8] rounded-xl cursor-pointer">{t('Enviar', 'Send')}</button>
                </div>
              </form>
            </div>
          )}

          {confirmAction && (
            <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4" role="dialog" aria-modal="true">
              <div className="bg-white border border-slate-200 rounded-3xl p-6 max-w-md w-full space-y-4">
                <h2 className="text-base font-bold text-slate-900">{t('Confirmar acção', 'Confirm action')}</h2>
                <p className="text-sm text-slate-600">{confirmAction.title}</p>
                <div className="flex justify-end gap-2">
                  <button type="button" onClick={() => setConfirmAction(null)} className="px-4 py-2 text-xs font-medium text-slate-700 border border-slate-300 rounded-xl cursor-pointer">{t('Cancelar', 'Cancel')}</button>
                  <button type="button" onClick={async () => { const fn = confirmAction.run; setConfirmAction(null); await fn(); }} className="px-4 py-2 text-xs font-semibold text-white bg-red-600 hover:bg-red-700 rounded-xl cursor-pointer">{t('Confirmar', 'Confirm')}</button>
                </div>
              </div>
            </div>
          )}
        </main>
      </div>
    </div>
  );
};
