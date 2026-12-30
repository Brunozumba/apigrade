import React, { useEffect, useState } from 'react';
import { ArrowRight, CheckCircle2, KeyRound, Lock, Mail, Webhook } from 'lucide-react';
import type { OnboardingProvisionBundle, UserPublic } from '../shared/types';
import { apiRequest, ApiError } from '../lib/apiClient';
import { authClient } from '../lib/authClient';
import { trackConversionEvent } from '../lib/analytics';
import { LanguageSwitcher, useI18n } from '../lib/i18n';

interface AuthViewsProps {
  initialMode?: 'login' | 'register' | 'recover' | 'verify' | 'reset';
  initialToken?: string;
  onAuthenticated: (user: UserPublic, onboardingBundle?: OnboardingProvisionBundle | null) => void;
  onNavigateAdmin: () => void;
}

export const AuthViews: React.FC<AuthViewsProps> = ({
  initialMode = 'login',
  initialToken = '',
  onAuthenticated,
  onNavigateAdmin,
}) => {
  const { t } = useI18n();
  const [mode, setMode] = useState<'login' | 'register' | 'recover' | 'verify' | 'reset'>(initialMode);
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [totpCode, setTotpCode] = useState('');
  const [requires2fa, setRequires2fa] = useState(false);
  const [useRecoveryCode, setUseRecoveryCode] = useState(false);
  const [emailUnverified, setEmailUnverified] = useState(false);
  const [betterAuthActive, setBetterAuthActive] = useState(false);

  const [tokenInput, setTokenInput] = useState(initialToken);
  const [newPassword, setNewPassword] = useState('');

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [pendingVerifyToken, setPendingVerifyToken] = useState<string | null>(null);
  const [pendingResetToken, setPendingResetToken] = useState<string | null>(null);

  useEffect(() => {
    setMode(initialMode);
    if (initialToken) setTokenInput(initialToken);
  }, [initialMode, initialToken]);

  useEffect(() => {
    void apiRequest<{ betterAuthConfigured?: boolean }>('/api/auth/providers')
      .then((res) => setBetterAuthActive(Boolean(res.betterAuthConfigured)))
      .catch(() => setBetterAuthActive(false));
  }, []);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);
    setLoading(true);
    try {
      if (betterAuthActive && !requires2fa) {
        const baRes = await authClient.signIn.email({ email, password });
        if (baRes.error) {
          setError(baRes.error.message || 'Credenciais inválidas.');
          return;
        }
        const synced = await apiRequest<{ user: UserPublic; onboardingBundle?: OnboardingProvisionBundle | null }>(
          '/api/auth/better-sync',
          { method: 'POST' }
        );
        trackConversionEvent('login', { method: 'better_auth' });
        onAuthenticated(synced.user, synced.onboardingBundle ?? null);
        return;
      }

      const res = await apiRequest<{ user?: UserPublic; requires2fa?: boolean; message?: string }>(
        '/api/auth/login',
        {
          method: 'POST',
          body: {
            email,
            password,
            totpCode: requires2fa && !useRecoveryCode ? totpCode : undefined,
            recoveryCode: requires2fa && useRecoveryCode ? totpCode : undefined,
          },
        }
      );
      if (res.requires2fa) {
        setRequires2fa(true);
        setNotice(res.message || 'Introduza o código de 6 dígitos da sua aplicação 2FA ou um código de recuperação.');
      } else if (res.user) {
        setEmailUnverified(false);
        trackConversionEvent('login', { method: 'native' });
        onAuthenticated(res.user);
      }
    } catch (err) {
      if (err instanceof ApiError && err.message.toLowerCase().includes('confirme o seu endereço')) {
        setEmailUnverified(true);
      }
      setError(err instanceof ApiError ? err.message : 'Não foi possível iniciar sessão.');
    } finally {
      setLoading(false);
    }
  };

  const handleRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);
    setPendingVerifyToken(null);
    setLoading(true);
    try {
      const hasUpper = /[A-Z]/.test(password);
      const hasLower = /[a-z]/.test(password);
      const hasNumber = /\d/.test(password);
      if (password.length < 8 || !hasUpper || !hasLower || !hasNumber) {
        setError('A palavra-passe deve ter pelo menos 8 caracteres, incluindo maiúscula, minúscula e número.');
        return;
      }

      if (betterAuthActive) {
        const baRes = await authClient.signUp.email({
          name: fullName.trim(),
          email: email.trim(),
          password,
        });
        if (baRes.error) {
          setError(baRes.error.message || 'Não foi possível criar a conta.');
          return;
        }
        const synced = await apiRequest<{ user: UserPublic; onboardingBundle?: OnboardingProvisionBundle | null }>(
          '/api/auth/better-sync',
          { method: 'POST' }
        );
        trackConversionEvent('sign_up', { method: 'better_auth' });
        onAuthenticated(synced.user, synced.onboardingBundle ?? null);
        return;
      }

      const res = await apiRequest<{
        message: string;
        user?: UserPublic;
        autoAuthenticated?: boolean;
        verificationToken?: string;
        onboardingBundle?: OnboardingProvisionBundle;
      }>('/api/auth/register', {
        method: 'POST',
        body: { fullName, email, password },
      });

      if (res.autoAuthenticated && res.user) {
        trackConversionEvent('sign_up', { method: 'native' });
        onAuthenticated(res.user, res.onboardingBundle ?? null);
        return;
      }

      setNotice(res.message);
      if (res.verificationToken) {
        setPendingVerifyToken(res.verificationToken);
        setTokenInput(res.verificationToken);
      }
      setMode('login');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Não foi possível criar a conta.');
    } finally {
      setLoading(false);
    }
  };

  const handleVerifyEmail = async (tokenToUse?: string) => {
    const token = (tokenToUse ?? tokenInput).trim();
    if (!token) {
      setError('Introduza o código de confirmação de e-mail.');
      return;
    }
    setError(null);
    setNotice(null);
    setLoading(true);
    try {
      const res = await apiRequest<{ message: string }>('/api/auth/verify-email', {
        method: 'POST',
        body: { token },
      });
      setPendingVerifyToken(null);
      setNotice(res.message);
      setMode('login');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Falha na confirmação de e-mail.');
    } finally {
      setLoading(false);
    }
  };

  const handleRecover = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);
    setPendingResetToken(null);
    setLoading(true);
    try {
      const res = await apiRequest<{ message: string; resetToken?: string }>('/api/auth/recover', {
        method: 'POST',
        body: { email },
      });
      setNotice(res.message);
      if (res.resetToken) {
        setPendingResetToken(res.resetToken);
        setTokenInput(res.resetToken);
      }
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Não foi possível processar a recuperação.');
    } finally {
      setLoading(false);
    }
  };

  const handleResetPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);
    setLoading(true);
    try {
      const res = await apiRequest<{ message: string }>('/api/auth/reset-password', {
        method: 'POST',
        body: { token: tokenInput, newPassword },
      });
      setNotice(res.message);
      setPendingResetToken(null);
      setNewPassword('');
      setMode('login');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Erro ao redefinir palavra-passe.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#F8FAFC] flex flex-col">
      {/* Top Bar Contract: 3 zones */}
      <header className="w-full bg-white border-b border-slate-200">
        <div className="max-w-7xl mx-auto px-6 h-16 flex items-center justify-between gap-8">
          <a
            href="/"
            className="font-display text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0"
          >
            ApiGrade
          </a>
          <nav className="hidden md:flex items-center gap-6 text-sm font-medium text-slate-600">
            <span className="whitespace-nowrap shrink-0">Gateway Multi-Endpoint</span>
            <span className="text-slate-300" aria-hidden="true">/</span>
            <span className="whitespace-nowrap shrink-0">Distribuição HMAC</span>
            <span className="text-slate-300" aria-hidden="true">/</span>
            <span className="whitespace-nowrap shrink-0">Isolamento Zero-Trust</span>
          </nav>
          <div className="shrink-0 flex items-center gap-2">
            <LanguageSwitcher compact />
          </div>
        </div>
      </header>

      <main className="flex-1 max-w-7xl w-full mx-auto px-6 py-8 lg:py-10 grid grid-cols-1 lg:grid-cols-12 gap-10 items-start">
        {/* Left Architecture Column */}
        <section className="lg:col-span-7 space-y-6">
          <div className="space-y-4">
            <p className="text-xs font-medium text-[#1D4ED8]">
              Camada de Intermediação e Replicação de APIs
            </p>
            <h1 className="font-display text-3xl sm:text-4xl font-bold tracking-tight text-slate-900 leading-tight max-w-2xl">
              Uma API principal. Até 10 APIs secundárias independentes em tempo real.
            </h1>
            <p className="text-base text-slate-600 leading-relaxed max-w-xl">
              Ligue a sua API original uma única vez com credenciais encriptadas no servidor. Gere
              até 10 endpoints e Webhooks independentes com chaves próprias, controlo de eventos,
              filas de reenvio e documentação técnica automática.
            </p>
          </div>

          {/* Visual Mechanism Diagram */}
          <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-5">
            <div className="flex items-center justify-between border-b border-slate-100 pb-4">
              <div>
                <h2 className="text-sm font-semibold text-slate-900">Arquitectura de Distribuição</h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  As credenciais originais nunca são expostas às aplicações consumidoras
                </p>
              </div>
              <span className="text-xs font-mono text-slate-500 tabular-nums">AES-256-GCM · HMAC-SHA256</span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 text-sm">
              <div className="p-4 bg-slate-50 rounded-lg border border-slate-200">
                <div className="flex items-center gap-2 text-slate-900 font-semibold">
                  <Lock className="w-4 h-4 text-[#1D4ED8] shrink-0" />
                  <span>1. API Principal</span>
                </div>
                <p className="mt-2 text-xs text-slate-600 leading-relaxed">
                  Registo único com Bearer Token, API Key ou Headers personalizados guardados de forma encriptada.
                </p>
              </div>

              <div className="p-4 bg-slate-50 rounded-lg border border-slate-200">
                <div className="flex items-center gap-2 text-slate-900 font-semibold">
                  <KeyRound className="w-4 h-4 text-[#1D4ED8] shrink-0" />
                  <span>2. Até 10 APIs Secundárias</span>
                </div>
                <p className="mt-2 text-xs text-slate-600 leading-relaxed">
                  Cada aplicação recebe URL próprio (<code className="font-mono">/v1/endpoint-01..10</code>) e chave exclusiva.
                </p>
              </div>

              <div className="p-4 bg-slate-50 rounded-lg border border-slate-200">
                <div className="flex items-center gap-2 text-slate-900 font-semibold">
                  <Webhook className="w-4 h-4 text-[#1D4ED8] shrink-0" />
                  <span>3. Motor de Eventos</span>
                </div>
                <p className="mt-2 text-xs text-slate-600 leading-relaxed">
                  Polling automático, filas com backoff exponencial, Dead Letter Queue e reenvio manual.
                </p>
              </div>
            </div>

            <div className="bg-[#0F172A] text-slate-200 rounded-lg p-4 font-mono text-xs space-y-1.5 overflow-x-auto">
              <div className="text-slate-400">API Principal (Cofre Encriptado) → Gateway ApiGrade</div>
              <div className="flex items-center justify-between gap-4">
                <span className="text-emerald-400">API 01</span>
                <span className="truncate">https://api.apigrade.com/v1/pagamentos-01</span>
                <span className="text-slate-400 shrink-0">App Checkout</span>
              </div>
              <div className="flex items-center justify-between gap-4">
                <span className="text-emerald-400">API 02</span>
                <span className="truncate">https://api.apigrade.com/v1/pagamentos-02</span>
                <span className="text-slate-400 shrink-0">App Faturação</span>
              </div>
              <div className="flex items-center justify-between gap-4">
                <span className="text-emerald-400">API 10</span>
                <span className="truncate">https://api.apigrade.com/v1/pagamentos-10</span>
                <span className="text-slate-400 shrink-0">ERP Interno</span>
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-x-6 gap-y-2 text-xs text-slate-500">
            <span>Sessões HttpOnly com protecção CSRF</span>
            <span aria-hidden="true">·</span>
            <span>Autenticação 2FA TOTP</span>
            <span aria-hidden="true">·</span>
            <span>Protecção SSRF e Rate Limiting</span>
            <span aria-hidden="true">·</span>
            <span>Auditoria completa</span>
          </div>
        </section>

        {/* Right Auth Panel */}
        <section className="lg:col-span-5">
          <div className="bg-white border border-slate-200 rounded-xl p-6 sm:p-8">
            {/* Mode Switcher */}
            <div className="grid grid-cols-3 gap-1 p-1 bg-slate-100 rounded-lg mb-6" role="tablist">
              <button
                type="button"
                role="tab"
                aria-selected={mode === 'login'}
                onClick={() => {
                  setMode('login');
                  setError(null);
                  setRequires2fa(false);
                }}
                className={`py-2 px-3 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                  mode === 'login' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {t('Iniciar Sessão', 'Sign In')}
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={mode === 'register'}
                onClick={() => {
                  setMode('register');
                  setError(null);
                }}
                className={`py-2 px-3 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                  mode === 'register' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {t('Criar Conta', 'Sign Up')}
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={mode === 'recover' || mode === 'reset'}
                onClick={() => {
                  setMode('recover');
                  setError(null);
                }}
                className={`py-2 px-3 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                  mode === 'recover' || mode === 'reset'
                    ? 'bg-white text-slate-900 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {t('Recuperar', 'Recover')}
              </button>
            </div>

            {error && (
              <div
                role="alert"
                className="mb-4 p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-800"
              >
                {error}
              </div>
            )}

            {notice && (
              <div className="mb-4 p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-xs text-emerald-900 space-y-2">
                <div className="flex items-start gap-2">
                  <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" />
                  <span>{notice}</span>
                </div>
                {pendingVerifyToken && (
                  <div className="pt-2 border-t border-emerald-200 space-y-2">
                    <p className="text-[11px] text-emerald-800">
                      Link de confirmação transaccional pronto para validação imediata:
                    </p>
                    <button
                      type="button"
                      onClick={() => handleVerifyEmail(pendingVerifyToken)}
                      disabled={loading}
                      className="w-full py-2 px-3 text-xs font-medium text-white bg-emerald-700 hover:bg-emerald-800 rounded-md transition-colors"
                    >
                      Confirmar E-mail Agora
                    </button>
                  </div>
                )}
                {pendingResetToken && (
                  <div className="pt-2 border-t border-emerald-200 space-y-2">
                    <p className="text-[11px] text-emerald-800">
                      Link seguro de redefinição gerado:
                    </p>
                    <button
                      type="button"
                      onClick={() => setMode('reset')}
                      className="w-full py-2 px-3 text-xs font-medium text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-md transition-colors"
                    >
                      Avançar para Redefinir Palavra-passe
                    </button>
                  </div>
                )}
              </div>
            )}

            {/* LOGIN FORM */}
            {mode === 'login' && (
              <form onSubmit={handleLogin} className="space-y-4">
                <div>
                  <label htmlFor="login-email" className="block text-xs font-medium text-slate-700 mb-1.5">
                    Endereço de e-mail
                  </label>
                  <input
                    id="login-email"
                    type="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="nome@empresa.pt"
                    className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#1D4ED8] focus:border-[#1D4ED8]"
                  />
                </div>
                <div>
                  <label htmlFor="login-password" className="block text-xs font-medium text-slate-700 mb-1.5">
                    Palavra-passe
                  </label>
                  <input
                    id="login-password"
                    type="password"
                    required
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="••••••••"
                    className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#1D4ED8] focus:border-[#1D4ED8]"
                  />
                </div>

                {emailUnverified && (
                  <button
                    type="button"
                    onClick={async () => {
                      setError(null);
                      try {
                        const res = await apiRequest<{ message: string }>('/api/auth/resend-verification', {
                          method: 'POST',
                          body: { email },
                        });
                        setNotice(res.message);
                      } catch (err) {
                        setError(err instanceof ApiError ? err.message : 'Erro ao reenviar e-mail.');
                      }
                    }}
                    className="text-xs text-[#1D4ED8] hover:underline cursor-pointer"
                  >
                    Reenviar e-mail de confirmação
                  </button>
                )}

                {requires2fa && (
                  <div className="space-y-2">
                    <label htmlFor="login-2fa" className="block text-xs font-medium text-slate-700">
                      {useRecoveryCode ? 'Código de recuperação 2FA' : 'Código 2FA (6 dígitos)'}
                    </label>
                    <input
                      id="login-2fa"
                      type="text"
                      inputMode={useRecoveryCode ? 'text' : 'numeric'}
                      maxLength={useRecoveryCode ? 20 : 6}
                      required
                      value={totpCode}
                      onChange={(e) => setTotpCode(e.target.value)}
                      placeholder={useRecoveryCode ? 'XXXX-XXXX' : '123456'}
                      className="w-full px-3 py-2 text-sm font-mono tracking-widest bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        setUseRecoveryCode((v) => !v);
                        setTotpCode('');
                      }}
                      className="text-xs text-[#1D4ED8] hover:underline cursor-pointer"
                    >
                      {useRecoveryCode ? 'Usar código de 6 dígitos da app' : 'Usar código de recuperação'}
                    </button>
                  </div>
                )}

                <button
                  type="submit"
                  disabled={loading}
                  className="w-full py-2.5 px-4 text-sm font-medium text-white bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:opacity-60 rounded-lg transition-colors flex items-center justify-center gap-2 cursor-pointer"
                >
                  <span>{loading ? t('A autenticar...', 'Signing in...') : t('Entrar no Painel', 'Sign In to Workspace')}</span>
                  <ArrowRight className="w-4 h-4" />
                </button>
              </form>
            )}

            {/* REGISTER FORM */}
            {mode === 'register' && (
              <form onSubmit={handleRegister} className="space-y-4">
                <div>
                  <label htmlFor="reg-name" className="block text-xs font-medium text-slate-700 mb-1.5">
                    Nome completo
                  </label>
                  <input
                    id="reg-name"
                    type="text"
                    required
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                    placeholder="Ex: Marta Silva"
                    className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]"
                  />
                </div>
                <div>
                  <label htmlFor="reg-email" className="block text-xs font-medium text-slate-700 mb-1.5">
                    Endereço de e-mail
                  </label>
                  <input
                    id="reg-email"
                    type="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="marta@empresa.pt"
                    className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]"
                  />
                </div>
                <div>
                  <label htmlFor="reg-password" className="block text-xs font-medium text-slate-700 mb-1.5">
                    Palavra-passe
                  </label>
                  <input
                    id="reg-password"
                    type="password"
                    required
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder={t('Mínimo 8 caracteres, maiúscula e número', 'Min 8 chars, uppercase & number')}
                    className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]"
                  />
                  <div className="mt-2 grid grid-cols-2 gap-1.5 text-[11px]">
                    {[
                      { ok: password.length >= 8, label: t('8+ caracteres', '8+ characters') },
                      { ok: /[A-Z]/.test(password), label: t('Letra maiúscula', 'Uppercase letter') },
                      { ok: /[a-z]/.test(password), label: t('Letra minúscula', 'Lowercase letter') },
                      { ok: /\d/.test(password), label: t('Um número', 'One number') },
                    ].map((rule) => (
                      <div
                        key={rule.label}
                        className={`flex items-center gap-1 ${rule.ok ? 'text-emerald-700 font-medium' : 'text-slate-400'}`}
                      >
                        <span>{rule.ok ? '✓' : '·'}</span>
                        <span>{rule.label}</span>
                      </div>
                    ))}
                  </div>
                </div>
                <button
                  type="submit"
                  disabled={loading}
                  className="w-full py-2.5 px-4 text-sm font-medium text-white bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:opacity-60 rounded-lg transition-colors cursor-pointer"
                >
                  {loading
                    ? t('A criar conta e testar API + Webhook...', 'Creating account & testing API + Webhook...')
                    : t('Criar Conta e Gerar Minha API + Webhook', 'Create Account & Generate API + Webhook')}
                </button>
                <p className="text-[11px] text-slate-500 leading-relaxed">
                  {t(
                    'Ao concluir o cadastro, geramos e testamos automaticamente o seu URL Base, 1 API funcional e 1 Webhook seguro com assinatura HMAC.',
                    'Upon signup, we automatically generate and verify your Base URL, 1 working API, and 1 signed HMAC webhook.'
                  )}
                </p>
              </form>
            )}

            {/* RECOVER FORM */}
            {mode === 'recover' && (
              <form onSubmit={handleRecover} className="space-y-4">
                <p className="text-xs text-slate-600">
                  Introduza o e-mail associado à sua conta para gerar um link seguro de redefinição.
                </p>
                <div>
                  <label htmlFor="rec-email" className="block text-xs font-medium text-slate-700 mb-1.5">
                    Endereço de e-mail
                  </label>
                  <input
                    id="rec-email"
                    type="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="nome@empresa.pt"
                    className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]"
                  />
                </div>
                <button
                  type="submit"
                  disabled={loading}
                  className="w-full py-2.5 px-4 text-sm font-medium text-white bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:opacity-60 rounded-lg transition-colors flex items-center justify-center gap-2"
                >
                  <Mail className="w-4 h-4" />
                  <span>{loading ? 'A processar...' : 'Gerar Link de Recuperação'}</span>
                </button>
              </form>
            )}

            {/* VERIFY EMAIL DIRECT */}
            {mode === 'verify' && (
              <div className="space-y-4">
                <h2 className="text-base font-semibold text-slate-900">Confirmar Endereço de E-mail</h2>
                <div>
                  <label htmlFor="verify-token" className="block text-xs font-medium text-slate-700 mb-1.5">
                    Token de confirmação
                  </label>
                  <input
                    id="verify-token"
                    type="text"
                    value={tokenInput}
                    onChange={(e) => setTokenInput(e.target.value)}
                    className="w-full px-3 py-2 text-sm font-mono bg-white border border-slate-300 rounded-lg"
                  />
                </div>
                <button
                  type="button"
                  onClick={() => handleVerifyEmail()}
                  disabled={loading}
                  className="w-full py-2.5 px-4 text-sm font-medium text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-lg"
                >
                  {loading ? 'A validar...' : 'Confirmar Conta'}
                </button>
              </div>
            )}

            {/* RESET PASSWORD */}
            {mode === 'reset' && (
              <form onSubmit={handleResetPassword} className="space-y-4">
                <h2 className="text-base font-semibold text-slate-900">Redefinir Palavra-passe</h2>
                <div>
                  <label htmlFor="reset-token" className="block text-xs font-medium text-slate-700 mb-1.5">
                    Token seguro
                  </label>
                  <input
                    id="reset-token"
                    type="text"
                    required
                    value={tokenInput}
                    onChange={(e) => setTokenInput(e.target.value)}
                    className="w-full px-3 py-2 text-sm font-mono bg-white border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label htmlFor="reset-pwd" className="block text-xs font-medium text-slate-700 mb-1.5">
                    Nova palavra-passe
                  </label>
                  <input
                    id="reset-pwd"
                    type="password"
                    required
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    placeholder="Mínimo 8 caracteres, maiúscula e número"
                    className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg"
                  />
                </div>
                <button
                  type="submit"
                  disabled={loading}
                  className="w-full py-2.5 px-4 text-sm font-medium text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-lg"
                >
                  {loading ? 'A guardar...' : 'Guardar Nova Palavra-passe'}
                </button>
              </form>
            )}
          </div>
        </section>
      </main>
      <footer className="w-full border-t border-slate-200 bg-white">
        <div className="max-w-7xl mx-auto px-6 py-3 flex justify-end">
          <button
            type="button"
            onClick={onNavigateAdmin}
            aria-label="ApiGrade"
            title="ApiGrade"
            className="p-1.5 rounded-lg opacity-80 hover:opacity-100 hover:bg-slate-100 transition-all cursor-pointer"
          >
            <img src="/icon.svg" alt="ApiGrade" className="w-5 h-5 rounded" />
          </button>
        </div>
      </footer>
    </div>
  );
};
