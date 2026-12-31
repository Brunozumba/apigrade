import React, { useEffect, useState } from 'react';
import {
  Activity,
  CreditCard,
  Globe,
  LogOut,
  Search,
  Settings,
  Shield,
  ShieldAlert,
  Users,
  UserCog,
  Megaphone,
  FileText,
  Eye,
  Menu,
  RefreshCw,
  Trash2,
  MessageSquare,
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

  // Bootstrap fields
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [totpSecret, setTotpSecret] = useState('');
  const [totpQr, setTotpQr] = useState('');
  const [bootstrapSecret, setBootstrapSecret] = useState('');
  const [totpCode, setTotpCode] = useState('');
  const [totpPreview, setTotpPreview] = useState('');

  // Standard admin login + forced production 2FA enrollment + recovery codes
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
      setError(err instanceof ApiError ? err.message : 'Erro ao gerar chave 2FA.');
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
      setError(err instanceof ApiError ? err.message : 'Erro na inicialização do Super Admin.');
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
      setError(err instanceof ApiError ? err.message : 'Não foi possível iniciar a configuração 2FA.');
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
      setError(err instanceof ApiError ? err.message : 'Código TOTP inválido.');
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
      setError(err instanceof ApiError ? err.message : 'Falha na autenticação administrativa.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#0F172A] text-slate-100 flex flex-col justify-center items-center p-6">
      <div className="w-full max-w-md bg-slate-900 border border-slate-800 rounded-xl p-7 space-y-6">
        <div className="flex items-center justify-between border-b border-slate-800 pb-4">
          <div className="flex items-center gap-2.5">
            <Shield className="w-5 h-5 text-blue-400" />
            <div>
              <h1 className="font-display text-base font-bold text-white">
                {t('ApiGrade Administração', 'ApiGrade Admin')}
              </h1>
              <p className="text-xs text-slate-400">
                {t('Sessão administrativa isolada', 'Isolated admin session')}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <LanguageSwitcher variant="dark" compact />
            <button
              type="button"
              onClick={onBackToApp}
              className="text-xs text-slate-400 hover:text-white cursor-pointer"
            >
              {t('Voltar', 'Back')}
            </button>
          </div>
        </div>

        {error && (
          <div role="alert" className="p-3 bg-red-950/60 border border-red-800 rounded-lg text-xs text-red-200">
            {error}
          </div>
        )}

        {checking ? (
          <p className="text-xs text-slate-400 text-center py-6">A verificar estado administrativo...</p>
        ) : issuedRecoveryCodes && pendingAdminUser ? (
          <div className="space-y-4">
            <div className="p-3 bg-emerald-950/50 border border-emerald-700/70 rounded-lg text-xs text-emerald-100 space-y-1">
              <div className="font-semibold text-white">2FA Activado — Guarde os seus códigos de recuperação</div>
              <p>
                Estes 10 códigos são mostrados apenas uma vez. Cada código funciona apenas uma vez caso perca acesso ao telemóvel.
              </p>
            </div>
            <div className="grid grid-cols-2 gap-2 p-3 bg-slate-950 border border-slate-700 rounded-lg font-mono text-xs text-emerald-300">
              {issuedRecoveryCodes.map((code) => (
                <div key={code} className="px-2 py-1 bg-slate-900 rounded text-center">{code}</div>
              ))}
            </div>
            <button
              type="button"
              onClick={() => {
                void navigator.clipboard.writeText(issuedRecoveryCodes.join('\n'));
                setCopiedCodes(true);
              }}
              className="w-full py-2 px-3 text-xs font-medium bg-slate-800 hover:bg-slate-700 text-white rounded-lg border border-slate-600 cursor-pointer"
            >
              {copiedCodes ? 'Códigos copiados' : 'Copiar todos os códigos'}
            </button>
            <label className="flex items-start gap-2 text-xs text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={codesAcknowledged}
                onChange={(e) => setCodesAcknowledged(e.target.checked)}
                className="mt-0.5 accent-blue-500"
              />
              <span>Confirmo que guardei estes códigos de recuperação em local seguro.</span>
            </label>
            <button
              type="button"
              disabled={!codesAcknowledged}
              onClick={() => onAdminAuthenticated(pendingAdminUser)}
              className="w-full py-2.5 px-4 text-sm font-medium text-white bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:opacity-50 rounded-lg cursor-pointer"
            >
              Entrar na Consola Administrativa
            </button>
          </div>
        ) : enrollmentToken ? (
          <form onSubmit={handleConfirmEnrollment} className="space-y-4">
            <div className="p-3 bg-blue-950/50 border border-blue-800/70 rounded-lg text-xs text-blue-100 space-y-1">
              <div className="font-semibold text-white">Configuração 2FA Obrigatória (Super Admin)</div>
              <p>
                Digitalize o QR Code com Google Authenticator, Microsoft Authenticator ou Authy e introduza o código de 6 dígitos.
              </p>
            </div>
            {enrollmentQr && (
              <div className="flex justify-center p-3 bg-white rounded-lg">
                <img src={enrollmentQr} alt="QR Code 2FA Admin" className="w-44 h-44" />
              </div>
            )}
            <div className="p-3 bg-slate-950 border border-slate-800 rounded-lg text-xs space-y-2">
              <div className="text-slate-400">Chave manual (Base32):</div>
              <div className="flex items-center gap-2">
                <code className="font-mono text-emerald-300 break-all flex-1">{enrollmentSecret}</code>
                <button
                  type="button"
                  onClick={() => {
                    void navigator.clipboard.writeText(enrollmentSecret);
                    setCopiedKey(true);
                  }}
                  className="px-2 py-1 bg-slate-800 hover:bg-slate-700 text-slate-200 rounded text-[11px] shrink-0 cursor-pointer"
                >
                  {copiedKey ? 'Copiado' : 'Copiar'}
                </button>
              </div>
              {enrollmentPreview && (
                <div className="font-mono text-slate-400">
                  Código actual (ambiente de desenvolvimento): <strong className="text-white">{enrollmentPreview}</strong>
                </div>
              )}
            </div>
            <div>
              <label htmlFor="enroll-2fa-code" className="block text-xs font-medium text-slate-300 mb-1">
                Código de 6 dígitos da app autenticadora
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
                className="w-full px-3 py-2 text-sm font-mono tracking-widest bg-slate-950 border border-slate-700 rounded-lg text-white"
              />
            </div>
            <button
              type="submit"
              disabled={loading}
              className="w-full py-2.5 px-4 text-sm font-medium text-white bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:opacity-50 rounded-lg cursor-pointer"
            >
              {loading ? 'A validar...' : 'Activar 2FA e Gerar Códigos de Recuperação'}
            </button>
            <button
              type="button"
              onClick={() => {
                setEnrollmentToken(null);
                setEnrollmentSecret('');
                setEnrollmentQr('');
                setError(null);
              }}
              className="w-full py-1.5 text-xs text-slate-400 hover:text-white cursor-pointer"
            >
              Cancelar e voltar ao login
            </button>
          </form>
        ) : needsBootstrap ? (
          <form onSubmit={handleBootstrapSubmit} className="space-y-4">
            <div className="p-3 bg-blue-950/50 border border-blue-800/70 rounded-lg text-xs text-blue-200 space-y-1">
              <div className="font-semibold text-white">Bootstrap Seguro do Primeiro Super Admin</div>
              <p>
                Nenhum Super Admin está configurado ainda. Complete esta inicialização única com 2FA obrigatório; a rota ficará permanentemente bloqueada após a criação.
              </p>
            </div>

            <div>
              <label htmlFor="boot-name" className="block text-xs font-medium text-slate-300 mb-1">
                Nome do Super Admin
              </label>
              <input
                id="boot-name"
                type="text"
                required
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                placeholder="Ex: Administrador Principal"
                className="w-full px-3 py-2 text-sm bg-slate-950 border border-slate-700 rounded-lg text-white"
              />
            </div>
            <div>
              <label htmlFor="boot-secret" className="block text-xs font-medium text-slate-300 mb-1">Segredo de bootstrap (configurado no servidor)</label>
              <input id="boot-secret" type="password" required minLength={32} value={bootstrapSecret} onChange={(e) => setBootstrapSecret(e.target.value)} placeholder="APIGRADE_ADMIN_BOOTSTRAP_SECRET" className="w-full px-3 py-2 text-sm bg-slate-950 border border-slate-700 rounded-lg text-white" />
            </div>
            <div>
              <label htmlFor="boot-email" className="block text-xs font-medium text-slate-300 mb-1">
                E-mail Administrativo
              </label>
              <input
                id="boot-email"
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="admin@apigrade.com"
                className="w-full px-3 py-2 text-sm bg-slate-950 border border-slate-700 rounded-lg text-white"
              />
            </div>
            <div>
              <label htmlFor="boot-pwd" className="block text-xs font-medium text-slate-300 mb-1">
                Palavra-passe Forte
              </label>
              <input
                id="boot-pwd"
                type="password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Mín. 8 caracteres, maiúscula e número"
                className="w-full px-3 py-2 text-sm bg-slate-950 border border-slate-700 rounded-lg text-white"
              />
            </div>

            <div className="p-3.5 bg-slate-950 border border-slate-800 rounded-lg space-y-2.5 text-xs">
              <div className="flex items-center justify-between">
                <span className="font-medium text-slate-200">2FA TOTP Obrigatório (Super Admin)</span>
                {!totpSecret && (
                  <button
                    type="button"
                    onClick={initBootstrapTotp}
                    className="px-2.5 py-1 bg-blue-600 hover:bg-blue-700 text-white rounded text-xs"
                  >
                    Gerar Chave 2FA
                  </button>
                )}
              </div>
              {totpSecret && (
                <>
                  {totpQr && (
                    <div className="flex justify-center p-2.5 bg-white rounded-lg">
                      <img src={totpQr} alt="QR Code 2FA Bootstrap" className="w-40 h-40" />
                    </div>
                  )}
                  <div className="font-mono text-emerald-300 break-all">Chave: {totpSecret}</div>
                  {totpPreview && (
                    <div className="font-mono text-slate-400">
                      Código actual de validação: <strong className="text-white">{totpPreview}</strong>
                    </div>
                  )}
                  <input
                    type="text"
                    required
                    maxLength={6}
                    value={totpCode}
                    onChange={(e) => setTotpCode(e.target.value)}
                    placeholder="Introduza o código de 6 dígitos"
                    aria-label="Código 2FA do Super Admin"
                    className="w-full px-3 py-2 text-sm font-mono bg-slate-900 border border-slate-700 rounded-lg text-white"
                  />
                </>
              )}
            </div>

            <button
              type="submit"
              disabled={loading || !totpSecret}
              className="w-full py-2.5 px-4 text-sm font-medium text-white bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:opacity-50 rounded-lg"
            >
              {loading ? 'A inicializar...' : 'Concluir Bootstrap e Entrar'}
            </button>
          </form>
        ) : (
          <form onSubmit={handleAdminLogin} className="space-y-4">
            <div>
              <label htmlFor="adm-email" className="block text-xs font-medium text-slate-300 mb-1">
                E-mail Administrativo
              </label>
              <input
                id="adm-email"
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="w-full px-3 py-2 text-sm bg-slate-950 border border-slate-700 rounded-lg text-white"
              />
            </div>
            <div>
              <label htmlFor="adm-pwd" className="block text-xs font-medium text-slate-300 mb-1">
                Palavra-passe
              </label>
              <input
                id="adm-pwd"
                type="password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="w-full px-3 py-2 text-sm bg-slate-950 border border-slate-700 rounded-lg text-white"
              />
            </div>
            {requires2fa && (
              <div className="space-y-2">
                {!useRecoveryCode ? (
                  <div>
                    <label htmlFor="adm-2fa" className="block text-xs font-medium text-slate-300 mb-1">
                      Código 2FA (6 dígitos)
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
                      className="w-full px-3 py-2 text-sm font-mono tracking-widest bg-slate-950 border border-slate-700 rounded-lg text-white"
                    />
                  </div>
                ) : (
                  <div>
                    <label htmlFor="adm-recovery" className="block text-xs font-medium text-slate-300 mb-1">
                      Código de recuperação 2FA
                    </label>
                    <input
                      id="adm-recovery"
                      type="text"
                      required
                      value={recoveryCodeInput}
                      onChange={(e) => setRecoveryCodeInput(e.target.value)}
                      placeholder="XXXX-XXXX"
                      className="w-full px-3 py-2 text-sm font-mono bg-slate-950 border border-slate-700 rounded-lg text-white"
                    />
                  </div>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setUseRecoveryCode((v) => !v);
                    setError(null);
                  }}
                  className="text-xs text-blue-400 hover:text-blue-300 underline cursor-pointer"
                >
                  {useRecoveryCode ? 'Usar código de 6 dígitos da app' : 'Usar código de recuperação'}
                </button>
              </div>
            )}
            <button
              type="submit"
              disabled={loading}
              className="w-full py-2.5 px-4 text-sm font-medium text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-lg"
            >
              {loading ? 'A validar...' : 'Entrar na Consola Administrativa'}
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

type AdminTab = 'overview' | 'users' | 'platform' | 'commercial' | 'audit' | 'settings' | 'staff' | 'communications' | 'content' | 'traffic' | 'support';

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
  const [newStaffRole, setNewStaffRole] = useState<'admin'|'manager'|'operator'|'support'|'developer'>('support');
  const [newStaffPermissions, setNewStaffPermissions] = useState<string[]>(['admin:read_overview']);
  const [messageTitle, setMessageTitle] = useState('');
  const [messageBody, setMessageBody] = useState('');
  const [messageActionUrl, setMessageActionUrl] = useState('');
  const [messageKind, setMessageKind] = useState('announcement');
  const [pagePath, setPagePath] = useState('/sobre');
  const [pageTitle, setPageTitle] = useState('');
  const [pageBody, setPageBody] = useState('');

  // Inline / modal editor state (replaces window.prompt / window.confirm)
  const [editingStaff, setEditingStaff] = useState<{ id: string; fullName: string; permissions: string[] } | null>(null);
  const [editingComm, setEditingComm] = useState<{ id: string; title: string; message: string; actionUrl: string } | null>(null);
  const [replyingTicket, setReplyingTicket] = useState<{ id: string; subject: string; reply: string } | null>(null);
  const [retryJobsSummary, setRetryJobsSummary] = useState<{ pending: number; processing: number; done: number; deadLetter: number } | null>(null);

  // Admin 2FA management state (Settings tab)
  const [adminMfaStatus, setAdminMfaStatus] = useState<{ twoFactorEnabled: boolean; recoveryCodesRemaining: number } | null>(null);
  const [adminRegenCode, setAdminRegenCode] = useState('');
  const [adminNewCodes, setAdminNewCodes] = useState<string[] | null>(null);
  const [adminSetupData, setAdminSetupData] = useState<{ secret: string; qrCodeDataUrl: string } | null>(null);
  const [adminSetupCode, setAdminSetupCode] = useState('');

  // Commercial form state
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
    const defaults: Record<string,string[]> = {
      admin: ['admin:read_overview','admin:read_users','admin:manage_users','admin:manage_roles','admin:read_platform','admin:suspend_integrations','admin:manage_billing','admin:manage_settings','admin:read_audit','admin:manage_staff','admin:manage_content','admin:manage_notifications','admin:read_traffic','admin:manage_platform_data','admin:manage_commercial','admin:manage_support'],
      manager: ['admin:read_overview','admin:read_users','admin:manage_users','admin:read_platform','admin:suspend_integrations','admin:manage_billing','admin:read_audit','admin:manage_content','admin:manage_notifications','admin:read_traffic','admin:manage_support'],
      operator: ['admin:read_overview','admin:read_users','admin:read_platform','admin:suspend_integrations','admin:manage_support'],
      support: ['admin:read_overview','admin:read_users','admin:read_platform','admin:read_audit','admin:manage_support'],
      developer: ['admin:read_overview','admin:read_platform'],
    };
    return (defaults[admin.role] || []).includes(permission);
  };
  const loadAll = async (q = userSearch) => {
    const safe = async (path: string): Promise<any> => { try { return await apiRequest<any>(path); } catch { return null; } };
    const [ov,us,pl,au,st,mfa] = await Promise.all([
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
      title: `Confirmar alteração do estado de ${targetUser.email} para "${nextStatus}"?`,
      run: async () => {
        await apiRequest(`/api/admin/users/${targetUser.id}/status`, {
          method: 'PATCH',
          body: { status: nextStatus },
        });
        setNotice(`Estado de ${targetUser.email} actualizado para ${nextStatus}.`);
        await loadAll();
      },
    });
  };

  const handleRoleChange = (targetUser: UserPublic, nextRole: RoleName) => {
    setConfirmAction({
      title: `Confirmar alteração de permissão RBAC de ${targetUser.email} para "${nextRole}"?`,
      run: async () => {
        await apiRequest(`/api/admin/users/${targetUser.id}/role`, {
          method: 'PATCH',
          body: { role: nextRole },
        });
        setNotice(`Permissão RBAC de ${targetUser.email} actualizada para ${nextRole}.`);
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
      setNotice('Configurações globais guardadas com auditoria.');
      await loadAll();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Erro ao guardar configurações.');
    }
  };

  const navItems: Array<{ id: AdminTab; label: string; icon: React.ReactNode; permission: string }> = [
    { id: 'overview', label: 'Visão Global', icon: <Activity className="w-4 h-4" />, permission: 'admin:read_overview' },
    { id: 'users', label: 'Utilizadores & RBAC', icon: <Users className="w-4 h-4" />, permission: 'admin:read_users' },
    { id: 'staff', label: 'Funcionários & Permissões', icon: <UserCog className="w-4 h-4" />, permission: 'admin:manage_staff' },
    { id: 'platform', label: 'Plataforma & APIs', icon: <Globe className="w-4 h-4" />, permission: 'admin:read_platform' },
    { id: 'communications', label: 'Notificações & Anúncios', icon: <Megaphone className="w-4 h-4" />, permission: 'admin:manage_notifications' },
    { id: 'content', label: 'Conteúdos do Site', icon: <FileText className="w-4 h-4" />, permission: 'admin:manage_content' },
    { id: 'traffic', label: 'Visitas & Tráfego', icon: <Eye className="w-4 h-4" />, permission: 'admin:read_traffic' },
    { id: 'support', label: 'Apoio ao Cliente', icon: <MessageSquare className="w-4 h-4" />, permission: 'admin:manage_support' },
    { id: 'commercial', label: 'Gestão Comercial', icon: <CreditCard className="w-4 h-4" />, permission: 'admin:manage_billing' },
    { id: 'audit', label: 'Auditoria & Segurança', icon: <ShieldAlert className="w-4 h-4" />, permission: 'admin:read_audit' },
    { id: 'settings', label: 'Configurações Gerais', icon: <Settings className="w-4 h-4" />, permission: 'admin:manage_settings' },
  ];

  const activeNav = navItems.find((item) => item.id === tab) ?? navItems[0];

  const sidebarInner = (
    <div className="flex flex-col h-full justify-between">
      <div className="p-4 space-y-5 overflow-y-auto">
        <div className="flex items-center justify-between px-2 pt-1">
          <div className="flex items-center gap-2.5 min-w-0">
            <img src="/icon.svg" alt="" className="w-8 h-8 rounded-lg shrink-0" />
            <div className="min-w-0">
              <div className="font-display text-base font-bold text-white leading-tight truncate">ApiGrade</div>
              <div className="text-[11px] text-slate-400 font-mono uppercase truncate">{admin.role}</div>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setMobileNavOpen(false)}
            aria-label={t('Fechar menu', 'Close menu')}
            className="lg:hidden p-1 text-slate-400 hover:text-white cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>
        <nav className="space-y-1">
          {navItems.filter((item) => can(item.permission)).map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                setTab(item.id);
                setMobileNavOpen(false);
              }}
              className={`w-full flex items-center gap-2.5 px-3 py-2.5 text-xs font-semibold rounded-xl transition-colors text-left cursor-pointer ${
                tab === item.id
                  ? 'bg-[#1D4ED8] text-white shadow-sm'
                  : 'text-slate-300 hover:bg-slate-800/80 hover:text-white'
              }`}
            >
              {item.icon}
              <span className="truncate">{item.label}</span>
            </button>
          ))}
        </nav>
      </div>

      <div className="p-4 border-t border-slate-800 space-y-2 text-xs bg-slate-950/40">
        <div className="px-2 text-slate-400 truncate font-medium">{admin.email}</div>
        <button
          type="button"
          onClick={onBackToApp}
          className="w-full px-3 py-2 text-left text-slate-200 hover:text-white hover:bg-slate-800 rounded-xl transition-colors cursor-pointer"
        >
          {t('Ir para Área de Cliente', 'Go to User Workspace')}
        </button>
        <button
          type="button"
          onClick={onLogout}
          className="w-full px-3 py-2 text-left text-rose-300 hover:text-rose-200 hover:bg-rose-500/10 rounded-xl flex items-center gap-2 transition-colors cursor-pointer"
        >
          <LogOut className="w-3.5 h-3.5" />
          <span>{t('Terminar Sessão Admin', 'Sign Out Admin')}</span>
        </button>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen bg-[#F5F7FB] flex">
      {/* Desktop Admin Sidebar */}
      <aside className="hidden lg:block w-[264px] bg-[#0F172A] text-slate-200 shrink-0 sticky top-0 h-screen border-r border-slate-800">
        {sidebarInner}
      </aside>

      {/* Mobile Admin Drawer */}
      {mobileNavOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div className="w-[272px] bg-[#0F172A] text-slate-200 h-full shadow-2xl">{sidebarInner}</div>
          <div
            className="flex-1 bg-slate-900/50 backdrop-blur-[1px]"
            onClick={() => setMobileNavOpen(false)}
            aria-hidden="true"
          />
        </div>
      )}

      {/* Main Column */}
      <div className="flex-1 min-w-0 flex flex-col">
        <header className="h-16 bg-white/95 backdrop-blur-sm border-b border-slate-200/90 px-4 lg:px-8 flex items-center justify-between gap-4 sticky top-0 z-20">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileNavOpen(true)}
              aria-label={t('Abrir menu admin', 'Open admin menu')}
              className="lg:hidden p-2 text-slate-700 hover:bg-slate-100 rounded-lg cursor-pointer"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="w-9 h-9 rounded-xl bg-slate-100 text-slate-700 flex items-center justify-center shrink-0">
              {activeNav.icon}
            </div>
            <div className="min-w-0">
              <div className="text-sm font-semibold text-slate-900 truncate leading-tight">
                {activeNav.label}
              </div>
              <div className="text-[11px] text-slate-500 truncate hidden sm:block">
                {t('Consola Administrativa · Acesso restrito', 'Admin Console · Restricted access')}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              disabled={refreshing}
              onClick={() => {
                setRefreshing(true);
                void loadAll().finally(() => setRefreshing(false));
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 disabled:opacity-60 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
              <span className="hidden sm:inline">{refreshing ? t('A actualizar...', 'Refreshing...') : t('Actualizar', 'Refresh')}</span>
            </button>
            <LanguageSwitcher compact />
          </div>
        </header>

        {/* Main Admin Content */}
        <main className="flex-1 min-w-0 p-4 sm:p-6 lg:p-8 max-w-[1360px] w-full mx-auto space-y-6">
        {error && (
          <div role="alert" className="p-3.5 bg-red-50 border border-red-200 rounded-xl text-xs text-red-800">
            {error}
          </div>
        )}
        {notice && (
          <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-lg text-xs text-emerald-900">
            {notice}
          </div>
        )}

        {tab === 'staff' && can('admin:manage_staff') && (
          <div className="space-y-5">
            <h1 className="font-display text-2xl font-bold text-slate-900">Funcionários e permissões personalizadas</h1>
            <form onSubmit={async (e) => { e.preventDefault(); setError(null); try { await apiRequest('/api/admin/staff',{method:'POST',body:{fullName:newStaffName,email:newStaffEmail,password:newStaffPassword,role:newStaffRole,permissions:newStaffPermissions}}); setNewStaffName('');setNewStaffEmail('');setNewStaffPassword('');setNotice('Funcionário criado.');await loadAll(); } catch (err) { setError(err instanceof ApiError ? err.message : 'Erro ao criar funcionário.'); } }} className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
              <h2 className="font-semibold text-sm">Adicionar funcionário</h2>
              <div className="grid md:grid-cols-3 gap-3"><input required value={newStaffName} onChange={e=>setNewStaffName(e.target.value)} placeholder="Nome completo" className="border rounded-lg p-2 text-sm"/><input required type="email" value={newStaffEmail} onChange={e=>setNewStaffEmail(e.target.value)} placeholder="E-mail" className="border rounded-lg p-2 text-sm"/><input required type="password" value={newStaffPassword} onChange={e=>setNewStaffPassword(e.target.value)} placeholder="Palavra-passe inicial forte" className="border rounded-lg p-2 text-sm"/></div>
              <select value={newStaffRole} onChange={e=>setNewStaffRole(e.target.value as 'admin'|'manager'|'operator'|'support'|'developer')} className="border rounded-lg p-2 text-sm"><option value="support">Suporte</option><option value="operator">Operador</option><option value="manager">Gestor</option><option value="developer">Programador</option><option value="admin">Administrador</option></select>
              <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-2 text-xs">{staffPermissions.map(p=><label key={p} className="flex gap-2 items-center"><input type="checkbox" checked={newStaffPermissions.includes(p)} onChange={e=>setNewStaffPermissions(v=>e.target.checked?[...v,p]:v.filter(x=>x!==p))}/>{p}</label>)}</div>
              <button className="px-4 py-2 rounded-lg bg-slate-900 text-white text-xs">Criar funcionário</button>
            </form>
            <div className="bg-white border border-slate-200 rounded-xl overflow-x-auto"><table className="w-full text-xs"><thead><tr className="bg-slate-50 text-left"><th className="p-3">Funcionário</th><th className="p-3">Função</th><th className="p-3">Permissões</th><th className="p-3">Estado</th><th className="p-3">Acção</th></tr></thead><tbody>{staff.map(x=><tr key={x.id} className="border-t"><td className="p-3">{x.fullName}<div className="text-slate-500">{x.email}</div></td><td className="p-3">{x.role}</td><td className="p-3">{(x.adminPermissions||[]).join(', ')||'Sem permissões'}</td><td className="p-3">{x.status}</td><td className="p-3"><button type="button" onClick={async()=>{const status=x.status==='active'?'suspended':'active';await apiRequest('/api/admin/staff/'+x.id+'/status',{method:'PATCH',body:{status}});await loadAll();}} className="underline cursor-pointer">{x.status==='active'?'Suspender':'Reactivar'}</button><button type="button" onClick={()=>setEditingStaff({id:x.id,fullName:x.fullName,permissions:[...(x.adminPermissions||[])]})} className="ml-2 underline cursor-pointer">Editar permissões</button><button type="button" onClick={()=>setConfirmAction({title:`Bloquear o funcionário ${x.email}?`,run:async()=>{await apiRequest('/api/admin/staff/'+x.id+'/status',{method:'PATCH',body:{status:'blocked'}});setNotice('Funcionário bloqueado.');await loadAll();}})} className="ml-2 text-amber-700 underline cursor-pointer">Bloquear</button><button type="button" onClick={()=>setConfirmAction({title:`Remover o funcionário ${x.email}? A sessão será revogada imediatamente.`,run:async()=>{await apiRequest('/api/admin/staff/'+x.id+'/status',{method:'PATCH',body:{status:'deleted'}});setNotice('Funcionário removido.');await loadAll();}})} className="ml-2 text-red-700 underline cursor-pointer">Eliminar</button></td></tr>)}</tbody></table></div>
          </div>
        )}

        {tab === 'communications' && can('admin:manage_notifications') && (
          <div className="space-y-5"><h1 className="font-display text-2xl font-bold text-slate-900">Notificações, popups, anúncios e CTA</h1>
            <form onSubmit={async e=>{e.preventDefault();setError(null);try{await apiRequest('/api/admin/communications',{method:'POST',body:{title:messageTitle,message:messageBody,actionUrl:messageActionUrl,kind:messageKind,audience:'all',active:true}});setMessageTitle('');setMessageBody('');setMessageActionUrl('');setNotice('Comunicação publicada.');await loadAll();}catch(err){setError(err instanceof ApiError?err.message:'Erro ao publicar comunicação.');}}} className="bg-white border rounded-xl p-5 space-y-3">
              <input required value={messageTitle} onChange={e=>setMessageTitle(e.target.value)} placeholder="Título" className="w-full border rounded-lg p-2 text-sm"/><textarea required value={messageBody} onChange={e=>setMessageBody(e.target.value)} placeholder="Mensagem, anúncio ou chamada para acção" className="w-full border rounded-lg p-2 text-sm min-h-28"/><input value={messageActionUrl} onChange={e=>setMessageActionUrl(e.target.value)} placeholder="URL do botão CTA (opcional)" className="w-full border rounded-lg p-2 text-sm"/><select value={messageKind} onChange={e=>setMessageKind(e.target.value)} className="border rounded-lg p-2 text-sm"><option value="announcement">Anúncio</option><option value="notification">Notificação</option><option value="popup">Popup</option><option value="advertisement">Publicidade</option><option value="cta">CTA</option></select><button className="px-4 py-2 bg-slate-900 text-white rounded-lg text-xs">Publicar</button>
            </form><div className="space-y-2">{communications.map(n=><div key={n.id} className="bg-white border rounded-xl p-4 flex justify-between gap-4"><div><b>{n.title}</b><p className="text-sm text-slate-600">{n.message}</p><small>{n.kind} · {n.audience} · {n.active?'Activa':'Inactiva'}</small></div><div className="flex gap-2 items-start"><button type="button" onClick={()=>setEditingComm({id:n.id,title:n.title,message:n.message,actionUrl:n.actionUrl||''})} className="text-xs underline cursor-pointer">Editar</button><button type="button" onClick={async()=>{await apiRequest('/api/admin/communications/'+n.id,{method:'PATCH',body:{active:!n.active}});await loadAll();}} className="text-xs underline cursor-pointer">{n.active?'Desactivar':'Activar'}</button><button type="button" onClick={()=>setConfirmAction({title:`Eliminar a comunicação "${n.title}"?`,run:async()=>{await apiRequest('/api/admin/communications/'+n.id,{method:'DELETE'});await loadAll();}})} aria-label="Eliminar" className="cursor-pointer"><Trash2 className="w-4 h-4"/></button></div></div>)}</div>
          </div>
        )}

        {tab === 'content' && can('admin:manage_content') && (
          <div className="space-y-5"><h1 className="font-display text-2xl font-bold text-slate-900">Gestão de conteúdos e textos das páginas</h1>
            <form onSubmit={async e=>{e.preventDefault();await apiRequest('/api/admin/content-pages',{method:'POST',body:{path:pagePath,title:pageTitle,body:pageBody,published:true}});setNotice('Página guardada.');await loadAll();}} className="bg-white border rounded-xl p-5 space-y-3"><input required value={pagePath} onChange={e=>setPagePath(e.target.value)} placeholder="/sobre" className="w-full border rounded-lg p-2 text-sm"/><input required value={pageTitle} onChange={e=>setPageTitle(e.target.value)} placeholder="Título da página" className="w-full border rounded-lg p-2 text-sm"/><textarea value={pageBody} onChange={e=>setPageBody(e.target.value)} placeholder="Conteúdo da página" className="w-full border rounded-lg p-2 text-sm min-h-40"/><button className="px-4 py-2 bg-slate-900 text-white rounded-lg text-xs">Guardar / Publicar</button></form>
            <div className="bg-white border rounded-xl divide-y">{contentPages.map(p=><div key={p.id} className="p-3 flex justify-between"><div><b>{p.title}</b><div className="text-xs text-slate-500">{p.path} · {p.published?'Publicada':'Rascunho'}</div></div><div><button type="button" onClick={()=>{setPagePath(p.path);setPageTitle(p.title);setPageBody(p.body);}} className="text-xs underline mr-3 cursor-pointer">Editar</button><button type="button" onClick={async()=>{await apiRequest('/api/admin/content-pages/'+p.id,{method:'PATCH',body:{published:!p.published}});await loadAll();}} className="text-xs underline cursor-pointer">{p.published?'Despublicar':'Publicar'}</button></div></div>)}</div>
          </div>
        )}

        {tab === 'traffic' && can('admin:read_traffic') && traffic && (
          <div className="space-y-5"><h1 className="font-display text-2xl font-bold text-slate-900">Visitas e tráfego do sistema</h1><div className="grid sm:grid-cols-2 gap-4"><div className="bg-white border rounded-xl p-5"><div className="text-xs text-slate-500">Visualizações registadas</div><div className="text-3xl font-semibold">{traffic.totalViews}</div></div><div className="bg-white border rounded-xl p-5"><div className="text-xs text-slate-500">Visitantes únicos aproximados</div><div className="text-3xl font-semibold">{traffic.uniqueVisitors}</div></div></div><div className="bg-white border rounded-xl p-5"><h2 className="font-semibold mb-3">Páginas mais visitadas</h2>{traffic.byPath.map((x:any)=><div key={x.path} className="flex justify-between border-b py-2 text-sm"><span>{x.path}</span><b>{x.count}</b></div>)}</div></div>
        )}
        {tab === 'support' && can('admin:manage_support') && (
          <div className="space-y-5">
            <h1 className="font-display text-2xl font-bold text-slate-900">Tickets de suporte</h1>
            <div className="space-y-3">{supportTickets.map(ticket=><div key={ticket.id} className="bg-white border rounded-xl p-4 space-y-2"><div className="flex justify-between gap-3"><div><b>{ticket.subject}</b><div className="text-xs text-slate-500">{ticket.ownerEmail} · {ticket.category}</div></div><span className="text-xs">{ticket.status}</span></div><p className="text-sm text-slate-700 whitespace-pre-wrap">{ticket.message}</p>{ticket.adminReply && <p className="text-xs text-blue-800 bg-blue-50 p-2 rounded">Resposta: {ticket.adminReply}</p>}<div className="flex flex-wrap gap-2"><button type="button" onClick={()=>setReplyingTicket({id:ticket.id,subject:ticket.subject,reply:ticket.adminReply||''})} className="text-xs underline cursor-pointer">Responder</button><button type="button" onClick={async()=>{await apiRequest('/api/admin/support-tickets/'+ticket.id,{method:'PATCH',body:{status:'resolved'}});await loadAll();}} className="text-xs underline cursor-pointer">Marcar resolvido</button></div></div>)}</div>
          </div>
        )}

        {/* TAB: OVERVIEW */}
        {tab === 'overview' && overview && (
          <div className="space-y-6">
            <div>
              <h1 className="font-display text-2xl font-bold text-slate-900">Visão Global da Plataforma</h1>
              <p className="text-sm text-slate-600">
                Monitorização operacional sem exposição de palavras-passe ou credenciais originais de clientes.
              </p>
            </div>
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
              <div className="bg-white border border-slate-200 rounded-xl p-4">
                <div className="text-xs text-slate-500">Utilizadores Registados</div>
                <div className="mt-1 font-mono text-2xl font-semibold tabular-nums">{overview.stats.totalUsers}</div>
                <div className="text-xs text-slate-500">{overview.stats.activeUsers} activos</div>
              </div>
              <div className="bg-white border border-slate-200 rounded-xl p-4">
                <div className="text-xs text-slate-500">APIs Principais / Secundárias</div>
                <div className="mt-1 font-mono text-2xl font-semibold tabular-nums">
                  {overview.stats.totalPrimaryApis} / {overview.stats.totalSecondaryApis}
                </div>
                <div className="text-xs text-slate-500">{overview.stats.totalWebhooks} Webhooks</div>
              </div>
              <div className="bg-white border border-slate-200 rounded-xl p-4">
                <div className="text-xs text-slate-500">Entregas / DLQ</div>
                <div className="mt-1 font-mono text-2xl font-semibold tabular-nums">
                  {overview.stats.totalDeliveries} / {overview.stats.deadLetters}
                </div>
                <div className="text-xs text-slate-500">{overview.stats.totalRequests} pedidos HTTP</div>
              </div>
              <div className="bg-white border border-slate-200 rounded-xl p-4">
                <div className="text-xs text-slate-500">Receita Facturada</div>
                <div className="mt-1 font-mono text-2xl font-semibold tabular-nums text-emerald-700">
                  €{(overview.stats.totalRevenueEur || 0).toFixed(2)}
                </div>
                <div className="text-xs text-slate-500">{overview.stats.openSupportTickets} tickets abertos</div>
              </div>
            </div>

            {overview.breakdown && (
              <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h2 className="text-sm font-semibold text-slate-900">
                      Medição Real Separada (sem misturar tentativas nem dados fictícios)
                    </h2>
                    <p className="text-xs text-slate-500">
                      Cada categoria é medida de forma independente para estatísticas exactas e facturação justa.
                    </p>
                  </div>
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-5 gap-3 text-xs">
                  <div className="p-3.5 rounded-lg bg-slate-50 border border-slate-200 space-y-1">
                    <div className="font-semibold text-slate-700">Contas & Equipa</div>
                    <div className="font-mono text-slate-900">Clientes: <strong>{overview.breakdown.users.customers}</strong></div>
                    <div className="font-mono text-slate-700">Funcionários: {overview.breakdown.users.staff}</div>
                    <div className="font-mono text-emerald-700">Super Admins: {overview.breakdown.users.superAdmins}</div>
                    <div className="font-mono text-sky-700">Online (15m): {overview.breakdown.users.onlineLast15m}</div>
                  </div>
                  <div className="p-3.5 rounded-lg bg-slate-50 border border-slate-200 space-y-1">
                    <div className="font-semibold text-slate-700">Empresas / Org.</div>
                    <div className="font-mono text-xl font-semibold text-slate-900">{overview.breakdown.companies.totalOrganizations}</div>
                    <div className="text-[11px] text-slate-500">Contas empresariais reais registadas</div>
                  </div>
                  <div className="p-3.5 rounded-lg bg-sky-50/70 border border-sky-200 space-y-1">
                    <div className="font-semibold text-sky-900">Eventos Recebidos</div>
                    <div className="font-mono text-sky-950">Total: <strong>{overview.breakdown.events.receivedTotal}</strong></div>
                    <div className="font-mono text-emerald-700">Aceites: {overview.breakdown.events.receivedAccepted}</div>
                    <div className="font-mono text-amber-700">Duplicados: {overview.breakdown.events.receivedDeduplicated}</div>
                    <div className="font-mono text-red-700">Rejeitados: {overview.breakdown.events.receivedRejected}</div>
                  </div>
                  <div className="p-3.5 rounded-lg bg-violet-50/70 border border-violet-200 space-y-1">
                    <div className="font-semibold text-violet-900">Entregas vs Retries</div>
                    <div className="font-mono text-violet-950">Únicas: <strong>{overview.breakdown.deliveries.uniqueDeliveries}</strong></div>
                    <div className="font-mono text-emerald-700">Entregues: {overview.breakdown.deliveries.deliveredOk}</div>
                    <div className="font-mono text-amber-700">Repetições (Retries): {overview.breakdown.deliveries.retryAttemptsTotal}</div>
                    <div className="font-mono text-red-700">Dead Letter: {overview.breakdown.deliveries.deadLetters}</div>
                  </div>
                  <div className="p-3.5 rounded-lg bg-emerald-50/70 border border-emerald-200 space-y-1">
                    <div className="font-semibold text-emerald-900">APIs & Webhooks</div>
                    <div className="font-mono text-emerald-950">ApiGrade: <strong>{overview.breakdown.apis.primaryManaged}</strong></div>
                    <div className="font-mono text-violet-800">Externas: {overview.breakdown.apis.primaryExternal}</div>
                    <div className="font-mono text-slate-700">Cópias Sec.: {overview.breakdown.apis.secondaryCopies}</div>
                    <div className="font-mono text-slate-700">WH Princ./Var.: {overview.breakdown.apis.webhooksPrincipal}/{overview.breakdown.apis.webhooksVariants}</div>
                  </div>
                </div>
              </div>
            )}

            {healthStatus && (
              <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
                <div className="text-sm font-semibold text-slate-900">
                  {t('Estado Real da Infraestrutura', 'Live Infrastructure Readiness')}
                </div>
                <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 text-xs">
                  <div>
                    <div className="text-slate-500">{t('Base de Dados', 'Database')}</div>
                    <div className={`mt-1 font-mono font-semibold ${healthStatus.database?.reachable ? 'text-emerald-700' : 'text-red-700'}`}>
                      {healthStatus.persistence} ({healthStatus.database?.latencyMs ?? 0}ms)
                    </div>
                  </div>
                  <div>
                    <div className="text-slate-500">{t('Tabelas / Snapshot', 'Tables / Snapshot')}</div>
                    <div className="mt-1 font-mono font-semibold text-slate-900 tabular-nums">
                      {healthStatus.schemaTables
                        ? `${healthStatus.schemaTables.present}/${healthStatus.schemaTables.required}`
                        : '—'}{' '}
                      · v{healthStatus.snapshotVersion ?? 0}
                    </div>
                  </div>
                  <div>
                    <div className="text-slate-500">{t('Encriptação AES-256', 'AES-256 Encryption')}</div>
                    <div className={`mt-1 font-mono font-semibold ${healthStatus.encryptionConfigured ? 'text-emerald-700' : 'text-amber-700'}`}>
                      {healthStatus.encryptionConfigured ? t('Configurada', 'Configured') : t('Temporária', 'Ephemeral')}
                    </div>
                  </div>
                  <div>
                    <div className="text-slate-500">Better Auth</div>
                    <div className={`mt-1 font-mono font-semibold ${healthStatus.betterAuthConfigured ? 'text-emerald-700' : 'text-slate-600'}`}>
                      {healthStatus.betterAuthConfigured ? t('Activo', 'Active') : t('Opcional / Inactivo', 'Optional / Off')}
                    </div>
                  </div>
                </div>
              </div>
            )}

            <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
              <div className="px-5 py-3.5 border-b border-slate-200 text-sm font-semibold text-slate-900">
                Alertas de Acessos Falhados / Suspeitos
              </div>
              {overview.suspiciousLogins.length === 0 ? (
                <div className="p-6 text-xs text-slate-500">Sem tentativas de autenticação suspeitas registadas.</div>
              ) : (
                <div className="divide-y divide-slate-100 text-xs">
                  {overview.suspiciousLogins.map((att) => (
                    <div key={att.id} className="px-5 py-2.5 flex items-center justify-between gap-4">
                      <div>
                        <span className="font-mono text-slate-900">{att.email}</span>
                        <span className="text-slate-400 mx-2">·</span>
                        <span className="text-red-700">{att.reason}</span>
                      </div>
                      <div className="font-mono text-slate-500">
                        {att.ipAddress} · {formatDateTime(att.createdAt)}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}

        {/* TAB: USERS */}
        {tab === 'users' && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h1 className="font-display text-2xl font-bold text-slate-900">Gestão de Utilizadores & RBAC</h1>
              <div className="flex gap-2">
                <div className="relative">
                  <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="search"
                    value={userSearch}
                    onChange={(e) => setUserSearch(e.target.value)}
                    placeholder="Pesquisar nome, e-mail ou ID..."
                    aria-label="Pesquisar utilizadores"
                    className="pl-9 pr-3 py-1.5 text-xs bg-white border border-slate-300 rounded-lg"
                  />
                </div>
                <button
                  type="button"
                  onClick={() => loadAll(userSearch)}
                  className="px-3 py-1.5 text-xs font-medium text-white bg-[#1D4ED8] rounded-lg"
                >
                  Pesquisar
                </button>
              </div>
            </div>

            <div className="bg-white border border-slate-200 rounded-xl overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-slate-500">
                    <th className="py-3 px-4">Utilizador</th>
                    <th className="py-3 px-4">Perfil RBAC</th>
                    <th className="py-3 px-4">Estado</th>
                    <th className="py-3 px-4">Utilização</th>
                    <th className="py-3 px-4">Último Acesso</th>
                    <th className="py-3 px-4 text-right">Controlo</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {users.map((u) => (
                    <tr key={u.id}>
                      <td className="py-3 px-4">
                        <div className="font-medium text-slate-900">{u.fullName}</div>
                        <div className="text-slate-500 font-mono">{u.email} · {u.id}</div>
                      </td>
                      <td className="py-3 px-4">
                        {(admin.role === 'super_admin' || can('admin:manage_roles')) && u.id !== admin.id && (admin.role === 'super_admin' || u.role !== 'super_admin') ? (
                          <select
                            aria-label={`Alterar função de ${u.email}`}
                            value={u.role}
                            onChange={(e) => handleRoleChange(u, e.target.value as RoleName)}
                            className="px-2 py-1 bg-white border border-slate-300 rounded font-mono text-xs"
                          >
                            {(['super_admin', 'admin', 'manager', 'operator', 'support', 'developer', 'user', 'read_only'] as const).filter((r) => admin.role === 'super_admin' || r !== 'super_admin').map(
                              (r) => (
                                <option key={r} value={r}>
                                  {r}
                                </option>
                              )
                            )}
                          </select>
                        ) : (
                          <span className="font-mono text-slate-700">{u.role}</span>
                        )}
                      </td>
                      <td className="py-3 px-4 font-medium">
                        <span
                          className={
                            u.status === 'active'
                              ? 'text-emerald-700'
                              : u.status === 'pending'
                              ? 'text-amber-700'
                              : 'text-red-700'
                          }
                        >
                          {u.status}
                        </span>
                      </td>
                      <td className="py-3 px-4 font-mono tabular-nums text-slate-600">
                        {u.usage.primaryApis} pri · {u.usage.secondaryApis} sec · {u.usage.webhooks} wh
                      </td>
                      <td className="py-3 px-4 text-slate-500">{formatDateTime(u.lastLoginAt)}</td>
                      <td className="py-3 px-4 text-right">
                        {u.id !== admin.id && (admin.role === 'super_admin' || admin.role === 'admin') && (
                          <div className="inline-flex gap-1.5">
                            {u.status !== 'active' ? (
                              <button
                                type="button"
                                onClick={() => handleStatusChange(u, 'active')}
                                className="px-2 py-1 text-emerald-700 border border-emerald-200 rounded hover:bg-emerald-50"
                              >
                                Activar
                              </button>
                            ) : (
                              <>
                                <button
                                  type="button"
                                  onClick={() => handleStatusChange(u, 'suspended')}
                                  className="px-2 py-1 text-amber-700 border border-amber-200 rounded hover:bg-amber-50"
                                >
                                  Suspender
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleStatusChange(u, 'blocked')}
                                  className="px-2 py-1 text-red-700 border border-red-200 rounded hover:bg-red-50"
                                >
                                  Bloquear
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleStatusChange(u, 'deleted')}
                                  className="px-2 py-1 text-red-900 border border-red-300 rounded hover:bg-red-100"
                                >
                                  Eliminar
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
            <h1 className="font-display text-2xl font-bold text-slate-900">Monitorização Global de APIs & Webhooks</h1>
            <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
              <div className="px-5 py-3.5 border-b border-slate-200 text-sm font-semibold text-slate-900">
                APIs Principais Registadas ({platformData.primaryApis.length}) — Credenciais Redigidas
              </div>
              {platformData.primaryApis.length === 0 ? (
                <div className="p-6 text-xs text-slate-500">Nenhuma API principal registada na plataforma.</div>
              ) : (
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200 text-slate-500">
                      <th className="py-2.5 px-4">Nome & Proprietário</th>
                      <th className="py-2.5 px-4">URL</th>
                      <th className="py-2.5 px-4">Secundárias</th>
                      <th className="py-2.5 px-4">Estado</th>
                      <th className="py-2.5 px-4 text-right">Acção</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {platformData.primaryApis.map((api) => (
                      <tr key={api.id}>
                        <td className="py-2.5 px-4">
                          <div className="font-medium text-slate-900">{api.name}</div>
                          <div className="text-slate-500 font-mono">{api.ownerEmail}</div>
                        </td>
                        <td className="py-2.5 px-4 font-mono text-slate-600">{api.baseUrl}</td>
                        <td className="py-2.5 px-4 font-mono tabular-nums">{api.secondaryCount}/10</td>
                        <td className="py-2.5 px-4 font-medium">
                          <span className={api.status === 'active' ? 'text-emerald-700' : 'text-red-700'}>
                            {api.status}
                          </span>
                        </td>
                        <td className="py-2.5 px-4 text-right">
                          <button
                            type="button"
                            onClick={async () => {
                              await apiRequest(`/api/admin/primary-apis/${api.id}/toggle-suspend`, { method: 'POST' });
                              await loadAll();
                            }}
                            className="px-2.5 py-1 border border-slate-300 rounded hover:bg-slate-50"
                          >
                            {api.status === 'active' ? 'Suspender' : 'Reactivar'}
                          </button>
                          <button type="button" onClick={()=>setConfirmAction({title:`Eliminar definitivamente a API principal "${api.name}" e as APIs secundárias associadas?`,run:async()=>{await apiRequest('/api/admin/primary-apis/'+api.id,{method:'DELETE'});setNotice('API principal eliminada.');await loadAll();}})} className="ml-2 px-2.5 py-1 border border-red-200 text-red-700 rounded hover:bg-red-50 cursor-pointer">Eliminar</button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
            {retryJobsSummary && (
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                <div className="bg-white border border-slate-200 rounded-xl p-3.5"><div className="text-slate-500">Retries Pendentes</div><div className="mt-1 font-mono text-lg font-semibold">{retryJobsSummary.pending}</div></div>
                <div className="bg-white border border-slate-200 rounded-xl p-3.5"><div className="text-slate-500">Em Processamento</div><div className="mt-1 font-mono text-lg font-semibold">{retryJobsSummary.processing}</div></div>
                <div className="bg-white border border-slate-200 rounded-xl p-3.5"><div className="text-slate-500">Concluídos</div><div className="mt-1 font-mono text-lg font-semibold text-emerald-700">{retryJobsSummary.done}</div></div>
                <div className="bg-white border border-slate-200 rounded-xl p-3.5"><div className="text-slate-500">Dead Letter (DLQ)</div><div className="mt-1 font-mono text-lg font-semibold text-red-700">{retryJobsSummary.deadLetter}</div></div>
              </div>
            )}
            <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
              <div className="px-5 py-3.5 border-b text-sm font-semibold">APIs secundárias ({platformData.secondaryApis.length})</div>
              <div className="divide-y">{platformData.secondaryApis.map(api=><div key={api.id} className="p-4 flex flex-wrap items-center justify-between gap-3 text-xs"><div><b>{api.name}</b><div className="text-slate-500">{api.ownerEmail} · {api.endpointUrl}</div></div><div className="flex gap-2 items-center"><span>{api.status}</span><button type="button" onClick={async()=>{await apiRequest('/api/admin/secondary-apis/'+api.id+'/status',{method:'PATCH',body:{status:api.status==='active'?'inactive':'active'}});await loadAll();}} className="underline cursor-pointer">{api.status==='active'?'Suspender':'Reactivar'}</button><button type="button" onClick={()=>setConfirmAction({title:`Eliminar a API secundária "${api.name}"?`,run:async()=>{await apiRequest('/api/admin/secondary-apis/'+api.id,{method:'DELETE'});setNotice('API secundária eliminada.');await loadAll();}})} className="text-red-700 underline cursor-pointer">Eliminar</button></div></div>)}</div>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
              <div className="px-5 py-3.5 border-b text-sm font-semibold">Webhooks ({platformData.webhooks.length})</div>
              <div className="divide-y">{platformData.webhooks.map(wh=><div key={wh.id} className="p-4 flex flex-wrap items-center justify-between gap-3 text-xs"><div><b>{wh.name}</b><div className="text-slate-500">{wh.ownerEmail} · {wh.brandedWebhookUrl}</div></div><div className="flex gap-2 items-center"><span>{wh.status}</span><button type="button" onClick={async()=>{await apiRequest('/api/admin/webhooks/'+wh.id+'/status',{method:'PATCH',body:{status:wh.status==='active'?'inactive':'active'}});await loadAll();}} className="underline cursor-pointer">{wh.status==='active'?'Suspender':'Reactivar'}</button><button type="button" onClick={()=>setConfirmAction({title:`Eliminar o webhook "${wh.name}"?`,run:async()=>{await apiRequest('/api/admin/webhooks/'+wh.id,{method:'DELETE'});setNotice('Webhook eliminado.');await loadAll();}})} className="text-red-700 underline cursor-pointer">Eliminar</button></div></div>)}</div>
            </div>
          </div>
        )}

        {/* TAB: COMMERCIAL */}
        {tab === 'commercial' && commercial && (
          <div className="space-y-6">
            <h1 className="font-display text-2xl font-bold text-slate-900">Gestão Comercial — Planos & Promoções</h1>
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  await apiRequest('/api/admin/plans', {
                    method: 'POST',
                    body: { name: newPlanName, priceMonthlyEur: newPlanPrice, maxPrimaryApis: newPlanMaxPri },
                  });
                  setNewPlanName('');
                  setNotice('Plano comercial guardado.');
                  await loadAll();
                }}
                className="bg-white border border-slate-200 rounded-xl p-5 space-y-3"
              >
                <h2 className="text-sm font-semibold text-slate-900">Criar / Actualizar Plano</h2>
                <input
                  type="text"
                  required
                  value={newPlanName}
                  onChange={(e) => setNewPlanName(e.target.value)}
                  placeholder="Nome do plano (ex: Business)"
                  className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
                />
                <div className="grid grid-cols-2 gap-3">
                  <input
                    type="number"
                    value={newPlanPrice}
                    onChange={(e) => setNewPlanPrice(Number(e.target.value))}
                    placeholder="Preço EUR/mês"
                    className="px-3 py-2 text-xs font-mono border border-slate-300 rounded-lg"
                  />
                  <input
                    type="number"
                    value={newPlanMaxPri}
                    onChange={(e) => setNewPlanMaxPri(Number(e.target.value))}
                    placeholder="Máx. APIs Principais"
                    className="px-3 py-2 text-xs font-mono border border-slate-300 rounded-lg"
                  />
                </div>
                <button type="submit" className="px-4 py-2 text-xs font-medium text-white bg-[#1D4ED8] rounded-lg">
                  Guardar Plano
                </button>
              </form>

              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  await apiRequest('/api/admin/promo-codes', {
                    method: 'POST',
                    body: { code: newPromoCode, discountPercent: newPromoDiscount },
                  });
                  setNewPromoCode('');
                  setNotice('Código promocional criado.');
                  await loadAll();
                }}
                className="bg-white border border-slate-200 rounded-xl p-5 space-y-3"
              >
                <h2 className="text-sm font-semibold text-slate-900">Criar Código Promocional</h2>
                <div className="grid grid-cols-2 gap-3">
                  <input
                    type="text"
                    required
                    value={newPromoCode}
                    onChange={(e) => setNewPromoCode(e.target.value.toUpperCase())}
                    placeholder="EX: PRO30"
                    className="px-3 py-2 text-xs font-mono border border-slate-300 rounded-lg"
                  />
                  <input
                    type="number"
                    min={1}
                    max={100}
                    value={newPromoDiscount}
                    onChange={(e) => setNewPromoDiscount(Number(e.target.value))}
                    placeholder="Desconto %"
                    className="px-3 py-2 text-xs font-mono border border-slate-300 rounded-lg"
                  />
                </div>
                <button type="submit" className="px-4 py-2 text-xs font-medium text-white bg-[#0F172A] rounded-lg">
                  Criar Promoção
                </button>
                <div className="pt-2 border-t border-slate-100 text-xs text-slate-600 space-y-1">
                  {commercial.promoCodes.map((c) => (
                    <div key={c.id} className="font-mono">
                      {c.code} — {c.discountPercent}% ({c.usesCount}/{c.maxUses} usos)
                    </div>
                  ))}
                </div>
              </form>
            </div>
          </div>
        )}

        {/* TAB: AUDIT */}
        {tab === 'audit' && (
          <div className="space-y-4">
            <h1 className="font-display text-2xl font-bold text-slate-900">Registo de Auditoria & Segurança</h1>
            <div className="bg-white border border-slate-200 rounded-xl overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-slate-500">
                    <th className="py-2.5 px-4">Acção</th>
                    <th className="py-2.5 px-4">Actor</th>
                    <th className="py-2.5 px-4">Âmbito</th>
                    <th className="py-2.5 px-4">IP</th>
                    <th className="py-2.5 px-4">Data</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {auditLogs.map((a) => (
                    <tr key={a.id}>
                      <td className="py-2.5 px-4 font-mono text-slate-900">{a.action}</td>
                      <td className="py-2.5 px-4 text-slate-700">
                        {a.actorEmail} ({a.actorRole})
                      </td>
                      <td className="py-2.5 px-4 font-mono text-slate-500">{a.scope}</td>
                      <td className="py-2.5 px-4 font-mono text-slate-500">{a.ipAddress}</td>
                      <td className="py-2.5 px-4 text-slate-500">{formatDateTime(a.createdAt)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* TAB: SETTINGS */}
        {tab === 'settings' && settings && (
          <form onSubmit={handleSaveSettings} className="bg-white border border-slate-200 rounded-xl p-6 max-w-2xl space-y-5">
            <h1 className="font-display text-xl font-bold text-slate-900">Configurações Gerais da Plataforma</h1>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
              <div>
                <label htmlFor="set-name" className="block font-medium text-slate-700 mb-1">Nome da Plataforma</label>
                <input
                  id="set-name"
                  type="text"
                  value={settings.platformName}
                  onChange={(e) => setSettings({ ...settings, platformName: e.target.value })}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label htmlFor="set-email" className="block font-medium text-slate-700 mb-1">E-mail de Suporte</label>
                <input
                  id="set-email"
                  type="email"
                  value={settings.supportEmail}
                  onChange={(e) => setSettings({ ...settings, supportEmail: e.target.value })}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label htmlFor="set-rate" className="block font-medium text-slate-700 mb-1">Rate Limit Padrão (req/min)</label>
                <input
                  id="set-rate"
                  type="number"
                  value={settings.defaultRateLimitPerMin}
                  onChange={(e) => setSettings({ ...settings, defaultRateLimitPerMin: Number(e.target.value) })}
                  className="w-full px-3 py-2 font-mono border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label htmlFor="set-lock" className="block font-medium text-slate-700 mb-1">Tentativas Máx. Login</label>
                <input
                  id="set-lock"
                  type="number"
                  value={settings.maxLoginAttempts}
                  onChange={(e) => setSettings({ ...settings, maxLoginAttempts: Number(e.target.value) })}
                  className="w-full px-3 py-2 font-mono border border-slate-300 rounded-lg"
                />
              </div>
            </div>

            <div className="space-y-2.5 pt-3 border-t border-slate-100 text-xs">
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={settings.enforceHttpsOutbound}
                  onChange={(e) => setSettings({ ...settings, enforceHttpsOutbound: e.target.checked })}
                  className="accent-[#1D4ED8]"
                />
                <span>Exigir HTTPS obrigatório para ligações externas e Webhooks</span>
              </label>
              <label className="flex items-center gap-2 text-red-700 font-medium">
                <input
                  type="checkbox"
                  checked={settings.maintenanceMode}
                  onChange={(e) => setSettings({ ...settings, maintenanceMode: e.target.checked })}
                  className="accent-red-700"
                />
                <span>Activar Modo de Manutenção Global (bloqueia acesso de clientes)</span>
              </label>
            </div>

            <div className="space-y-3 pt-4 border-t border-slate-100">
              <div>
                <h2 className="text-sm font-semibold text-slate-900">Política de Retenção &amp; Controlo de Custos</h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Configure por quantos dias logs, notificações e métricas ficam guardados no Neon PostgreSQL para evitar custos desnecessários.
                </p>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 text-xs">
                <div>
                  <label htmlFor="ret-req" className="block font-medium text-slate-700 mb-1">Pedidos HTTP (dias)</label>
                  <input
                    id="ret-req"
                    type="number"
                    min={1}
                    max={365}
                    value={settings.retentionRequestLogsDays ?? 30}
                    onChange={(e) => setSettings({ ...settings, retentionRequestLogsDays: Number(e.target.value) })}
                    className="w-full px-3 py-2 font-mono border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label htmlFor="ret-del" className="block font-medium text-slate-700 mb-1">Entregas Webhook (dias)</label>
                  <input
                    id="ret-del"
                    type="number"
                    min={3}
                    max={365}
                    value={settings.retentionDeliveryLogsDays ?? 30}
                    onChange={(e) => setSettings({ ...settings, retentionDeliveryLogsDays: Number(e.target.value) })}
                    className="w-full px-3 py-2 font-mono border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label htmlFor="ret-inb" className="block font-medium text-slate-700 mb-1">Eventos Entrada (dias)</label>
                  <input
                    id="ret-inb"
                    type="number"
                    min={1}
                    max={180}
                    value={settings.retentionInboundAttemptsDays ?? 14}
                    onChange={(e) => setSettings({ ...settings, retentionInboundAttemptsDays: Number(e.target.value) })}
                    className="w-full px-3 py-2 font-mono border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label htmlFor="ret-notif" className="block font-medium text-slate-700 mb-1">Notificações (dias)</label>
                  <input
                    id="ret-notif"
                    type="number"
                    min={7}
                    max={365}
                    value={settings.retentionNotificationsDays ?? 60}
                    onChange={(e) => setSettings({ ...settings, retentionNotificationsDays: Number(e.target.value) })}
                    className="w-full px-3 py-2 font-mono border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label htmlFor="ret-pv" className="block font-medium text-slate-700 mb-1">Métricas / Visitas (dias)</label>
                  <input
                    id="ret-pv"
                    type="number"
                    min={7}
                    max={730}
                    value={settings.retentionMetricsDays ?? 90}
                    onChange={(e) => setSettings({ ...settings, retentionMetricsDays: Number(e.target.value) })}
                    className="w-full px-3 py-2 font-mono border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label htmlFor="ret-aud" className="block font-medium text-slate-700 mb-1">Auditoria (mín. 30 dias)</label>
                  <input
                    id="ret-aud"
                    type="number"
                    min={30}
                    max={1095}
                    value={settings.retentionAuditLogsDays ?? 180}
                    onChange={(e) => setSettings({ ...settings, retentionAuditLogsDays: Number(e.target.value) })}
                    className="w-full px-3 py-2 font-mono border border-slate-300 rounded-lg"
                  />
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2 pt-1">
                <button
                  type="button"
                  disabled={retentionBusy}
                  onClick={async () => {
                    setRetentionBusy(true);
                    setRetentionReport(null);
                    try {
                      const res = await apiRequest<{
                        preview: { requestLogs: number; deliveryLogs: number; inboundAttempts: number; notifications: number; pageViews: number; auditLogs: number; totalRemovable: number };
                      }>('/api/admin/retention/preview', { method: 'POST' });
                      setRetentionReport({
                        total: res.preview.totalRemovable,
                        detail: `Elegíveis para limpeza: ${res.preview.requestLogs} pedidos, ${res.preview.deliveryLogs} entregas, ${res.preview.inboundAttempts} entradas, ${res.preview.notifications} notificações, ${res.preview.pageViews} métricas, ${res.preview.auditLogs} auditorias.`,
                      });
                    } catch (err) {
                      setError(err instanceof ApiError ? err.message : 'Erro ao pré-visualizar retenção.');
                    } finally {
                      setRetentionBusy(false);
                    }
                  }}
                  className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg cursor-pointer"
                >
                  Pré-visualizar Limpeza
                </button>
                {admin.role === 'super_admin' && (
                  <button
                    type="button"
                    disabled={retentionBusy}
                    onClick={async () => {
                      setRetentionBusy(true);
                      setError(null);
                      try {
                        const res = await apiRequest<{
                          removed: { totalRemoved: number; requestLogs: number; deliveryLogs: number; inboundAttempts: number; notifications: number; pageViews: number; auditLogs: number };
                        }>('/api/admin/retention/run', { method: 'POST', body: { confirm: true } });
                        setRetentionReport({
                          total: res.removed.totalRemoved,
                          detail: `Limpeza concluída: ${res.removed.totalRemoved} registo(s) antigo(s) removido(s) segundo a política configurada.`,
                        });
                        await loadAll();
                      } catch (err) {
                        setError(err instanceof ApiError ? err.message : 'Erro ao executar limpeza.');
                      } finally {
                        setRetentionBusy(false);
                      }
                    }}
                    className="px-3 py-1.5 text-xs font-medium text-amber-900 bg-amber-50 border border-amber-300 hover:bg-amber-100 rounded-lg cursor-pointer"
                  >
                    Executar Limpeza (Super Admin)
                  </button>
                )}
              </div>
              {retentionReport && (
                <div className="p-2.5 bg-slate-50 border border-slate-200 rounded-lg text-xs text-slate-700">
                  {retentionReport.detail}
                </div>
              )}
            </div>

            <button
              type="submit"
              className="px-4 py-2 text-xs font-medium text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-lg cursor-pointer"
            >
              Guardar Configurações Globais
            </button>
          </form>
        )}

        {/* Admin 2FA Security Card inside Settings tab */}
        {tab === 'settings' && adminMfaStatus && (
          <div className="bg-white border border-slate-200 rounded-xl p-6 max-w-2xl space-y-4">
            <div className="flex items-center justify-between gap-3">
              <div>
                <h2 className="font-display text-base font-bold text-slate-900">Segurança 2FA da Sua Conta Administrativa</h2>
                <p className="text-xs text-slate-600 mt-0.5">
                  Estado: <strong className={adminMfaStatus.twoFactorEnabled ? 'text-emerald-700' : 'text-amber-700'}>{adminMfaStatus.twoFactorEnabled ? 'Activo' : 'Por configurar'}</strong>
                  {adminMfaStatus.twoFactorEnabled && ` · ${adminMfaStatus.recoveryCodesRemaining} código(s) de recuperação restante(s)`}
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
                      setError(err instanceof ApiError ? err.message : 'Erro ao iniciar 2FA.');
                    }
                  }}
                  className="px-3.5 py-2 text-xs font-medium text-white bg-[#1D4ED8] rounded-lg cursor-pointer"
                >
                  Configurar 2FA
                </button>
              )}
            </div>

            {adminSetupData && (
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  setError(null);
                  try {
                    const res = await apiRequest<{ recoveryCodes: string[]; message: string }>('/api/admin/2fa/setup-confirm', {
                      method: 'POST',
                      body: { totpCode: adminSetupCode },
                    });
                    setAdminSetupData(null);
                    setAdminSetupCode('');
                    setAdminNewCodes(res.recoveryCodes);
                    setNotice(res.message);
                    await loadAll();
                  } catch (err) {
                    setError(err instanceof ApiError ? err.message : 'Código TOTP inválido.');
                  }
                }}
                className="p-4 bg-slate-50 border border-slate-200 rounded-lg space-y-3 text-xs"
              >
                <img src={adminSetupData.qrCodeDataUrl} alt="QR Code 2FA Admin" className="w-40 h-40 bg-white p-2 rounded border" />
                <div className="font-mono break-all">Chave Base32: {adminSetupData.secret}</div>
                <div className="flex gap-2 max-w-xs">
                  <input required maxLength={6} value={adminSetupCode} onChange={(e) => setAdminSetupCode(e.target.value)} placeholder="6 dígitos" className="flex-1 px-3 py-1.5 border rounded font-mono" />
                  <button type="submit" className="px-3 py-1.5 bg-emerald-700 text-white rounded">Activar</button>
                </div>
              </form>
            )}

            {adminMfaStatus.twoFactorEnabled && (
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  setError(null);
                  try {
                    const res = await apiRequest<{ recoveryCodes: string[]; message: string }>('/api/admin/2fa/recovery-codes/regenerate', {
                      method: 'POST',
                      body: { totpCode: adminRegenCode },
                    });
                    setAdminRegenCode('');
                    setAdminNewCodes(res.recoveryCodes);
                    setNotice(res.message);
                    await loadAll();
                  } catch (err) {
                    setError(err instanceof ApiError ? err.message : 'Código TOTP inválido.');
                  }
                }}
                className="flex flex-wrap gap-2 items-center pt-2 border-t border-slate-100 text-xs"
              >
                <input required maxLength={6} value={adminRegenCode} onChange={(e) => setAdminRegenCode(e.target.value)} placeholder="Código TOTP actual (6 dígitos)" className="px-3 py-1.5 border border-slate-300 rounded-lg font-mono" />
                <button type="submit" className="px-3.5 py-1.5 bg-slate-900 text-white rounded-lg cursor-pointer">Regenerar 10 códigos de recuperação</button>
              </form>
            )}

            {adminNewCodes && (
              <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-lg space-y-2 text-xs">
                <div className="font-semibold text-emerald-900">Novos códigos de recuperação (guarde agora):</div>
                <div className="grid grid-cols-2 sm:grid-cols-5 gap-1.5 font-mono text-emerald-950">
                  {adminNewCodes.map((c) => <div key={c} className="bg-white border border-emerald-200 rounded px-2 py-1 text-center">{c}</div>)}
                </div>
              </div>
            )}
          </div>
        )}

        {/* Modal: Edit Staff Permissions */}
        {editingStaff && (
          <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4" role="dialog" aria-modal="true">
            <div className="bg-white border border-slate-200 rounded-xl p-6 max-w-lg w-full space-y-4">
              <h2 className="text-sm font-semibold text-slate-900">Permissões de {editingStaff.fullName}</h2>
              <div className="grid sm:grid-cols-2 gap-2 max-h-72 overflow-y-auto text-xs">
                {staffPermissions.map((p) => (
                  <label key={p} className="flex items-center gap-2">
                    <input
                      type="checkbox"
                      checked={editingStaff.permissions.includes(p)}
                      onChange={(e) =>
                        setEditingStaff({
                          ...editingStaff,
                          permissions: e.target.checked
                            ? [...editingStaff.permissions, p]
                            : editingStaff.permissions.filter((item) => item !== p),
                        })
                      }
                    />
                    <span className="font-mono">{p}</span>
                  </label>
                ))}
              </div>
              <div className="flex justify-end gap-2">
                <button type="button" onClick={() => setEditingStaff(null)} className="px-3.5 py-2 text-xs border rounded-lg">Cancelar</button>
                <button
                  type="button"
                  onClick={async () => {
                    await apiRequest('/api/admin/staff/' + editingStaff.id + '/permissions', {
                      method: 'PATCH',
                      body: { permissions: editingStaff.permissions },
                    });
                    setEditingStaff(null);
                    setNotice('Permissões actualizadas.');
                    await loadAll();
                  }}
                  className="px-3.5 py-2 text-xs text-white bg-[#1D4ED8] rounded-lg"
                >
                  Guardar Permissões
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Modal: Edit Communication */}
        {editingComm && (
          <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4" role="dialog" aria-modal="true">
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                await apiRequest('/api/admin/communications/' + editingComm.id, {
                  method: 'PATCH',
                  body: { title: editingComm.title, message: editingComm.message, actionUrl: editingComm.actionUrl },
                });
                setEditingComm(null);
                setNotice('Comunicação actualizada.');
                await loadAll();
              }}
              className="bg-white border border-slate-200 rounded-xl p-6 max-w-md w-full space-y-3"
            >
              <h2 className="text-sm font-semibold text-slate-900">Editar Comunicação</h2>
              <input required value={editingComm.title} onChange={(e) => setEditingComm({ ...editingComm, title: e.target.value })} className="w-full border rounded-lg p-2 text-xs" placeholder="Título" />
              <textarea required value={editingComm.message} onChange={(e) => setEditingComm({ ...editingComm, message: e.target.value })} className="w-full border rounded-lg p-2 text-xs min-h-24" placeholder="Mensagem" />
              <input value={editingComm.actionUrl} onChange={(e) => setEditingComm({ ...editingComm, actionUrl: e.target.value })} className="w-full border rounded-lg p-2 text-xs" placeholder="URL CTA (opcional)" />
              <div className="flex justify-end gap-2">
                <button type="button" onClick={() => setEditingComm(null)} className="px-3.5 py-2 text-xs border rounded-lg">Cancelar</button>
                <button type="submit" className="px-3.5 py-2 text-xs text-white bg-[#1D4ED8] rounded-lg">Guardar</button>
              </div>
            </form>
          </div>
        )}

        {/* Modal: Reply to Support Ticket */}
        {replyingTicket && (
          <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4" role="dialog" aria-modal="true">
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                await apiRequest('/api/admin/support-tickets/' + replyingTicket.id, {
                  method: 'PATCH',
                  body: { adminReply: replyingTicket.reply, status: 'in_progress' },
                });
                setReplyingTicket(null);
                setNotice('Resposta enviada ao ticket.');
                await loadAll();
              }}
              className="bg-white border border-slate-200 rounded-xl p-6 max-w-md w-full space-y-3"
            >
              <h2 className="text-sm font-semibold text-slate-900">Responder: {replyingTicket.subject}</h2>
              <textarea required value={replyingTicket.reply} onChange={(e) => setReplyingTicket({ ...replyingTicket, reply: e.target.value })} className="w-full border rounded-lg p-2 text-xs min-h-28" placeholder="Escreva a resposta para o cliente..." />
              <div className="flex justify-end gap-2">
                <button type="button" onClick={() => setReplyingTicket(null)} className="px-3.5 py-2 text-xs border rounded-lg">Cancelar</button>
                <button type="submit" className="px-3.5 py-2 text-xs text-white bg-[#1D4ED8] rounded-lg">Enviar Resposta</button>
              </div>
            </form>
          </div>
        )}

        {/* Confirmation Modal for Critical Admin Actions */}
        {confirmAction && (
          <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4" role="dialog" aria-modal="true">
            <div className="bg-white border border-slate-200 rounded-xl p-6 max-w-md w-full space-y-4">
              <h2 className="text-sm font-semibold text-slate-900">Confirmação de Operação Crítica</h2>
              <p className="text-xs text-slate-600">{confirmAction.title}</p>
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setConfirmAction(null)}
                  className="px-3.5 py-2 text-xs font-medium text-slate-700 border border-slate-300 rounded-lg"
                >
                  Cancelar
                </button>
                <button
                  type="button"
                  onClick={async () => {
                    const fn = confirmAction.run;
                    setConfirmAction(null);
                    await fn();
                  }}
                  className="px-3.5 py-2 text-xs font-medium text-white bg-red-700 hover:bg-red-800 rounded-lg"
                >
                  Confirmar Acção
                </button>
              </div>
            </div>
          </div>
        )}
      </main>
      </div>
    </div>
  );
};
