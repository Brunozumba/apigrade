import crypto from 'node:crypto';
import QRCode from 'qrcode';
import type { Express, NextFunction, Request, Response } from 'express';
import {
  buildTotpUri,
  consumeRecoveryCode,
  decryptSecret,
  encryptSecret,
  generateOpaqueToken,
  generateRecoveryCodes,
  generateTotpCode,
  generateTotpSecret,
  hashPassword,
  hashToken,
  verifyPassword,
  verifyTotpCode,
} from './crypto.ts';
import { isAdminRole, SlidingWindowRateLimiter, validatePasswordStrength } from './engine.ts';
import { isEmailDeliveryConfigured, sendTransactionalEmail } from './emailService.ts';
import { provisionStarterWorkspaceForUser } from './managedRuntime.ts';
import { DEFAULT_PLANS, store, type SessionInternal, type UserInternal } from './store.ts';
import { detectLocaleFromHeaders } from './locale.ts';

export const USER_COOKIE_NAME = 'apigrade_session';
export const ADMIN_COOKIE_NAME = 'apigrade_admin_session';

const authRateLimiter = new SlidingWindowRateLimiter();

export interface AuthedRequest extends Request {
  currentUser?: UserInternal;
  currentSession?: SessionInternal;
}

export function getClientIp(req: Request): string {
  const fwd = req.headers['x-forwarded-for'];
  if (typeof fwd === 'string' && fwd.trim()) {
    return fwd.split(',')[0].trim();
  }
  return req.socket.remoteAddress || '127.0.0.1';
}

export function getBaseOrigin(req: Request): string {
  const envUrl = (process.env['PUBLIC_WEBHOOK_ORIGIN'] || process.env['APP_URL'])?.trim();
  if (envUrl && !envUrl.includes('MY_APP_URL')) {
    try { const parsed = new URL(envUrl); if (parsed.protocol === 'https:' || parsed.protocol === 'http:') return parsed.origin; } catch { /* fall back to request origin */ }
  }
  const proto = (req.headers['x-forwarded-proto'] as string) || req.protocol || 'http';
  const host = (req.headers['x-forwarded-host'] as string) || req.get('host') || 'localhost:3000';
  return `${proto}://${host}`;
}

export function setSessionCookie(req: Request, res: Response, name: string, rawToken: string): void {
  const isHttps = req.secure || req.headers['x-forwarded-proto'] === 'https';
  const maxAgeSec = 60 * 60 * 24 * 7;
  const parts = [`${name}=${encodeURIComponent(rawToken)}`, 'Path=/', 'HttpOnly', `Max-Age=${maxAgeSec}`];
  if (isHttps) {
    parts.push('SameSite=None', 'Secure', 'Partitioned');
  } else {
    parts.push('SameSite=Lax');
  }
  const existing = res.getHeader('Set-Cookie');
  const cookieHeader = parts.join('; ');
  if (Array.isArray(existing)) {
    res.setHeader('Set-Cookie', [...existing, cookieHeader]);
  } else if (typeof existing === 'string') {
    res.setHeader('Set-Cookie', [existing, cookieHeader]);
  } else {
    res.setHeader('Set-Cookie', [cookieHeader]);
  }
}

export function clearSessionCookie(req: Request, res: Response, name: string): void {
  const isHttps = req.secure || req.headers['x-forwarded-proto'] === 'https';
  const parts = [`${name}=`, 'Path=/', 'HttpOnly', 'Max-Age=0'];
  if (isHttps) {
    parts.push('SameSite=None', 'Secure', 'Partitioned');
  } else {
    parts.push('SameSite=Lax');
  }
  const existing = res.getHeader('Set-Cookie');
  const cookieHeader = parts.join('; ');
  if (Array.isArray(existing)) {
    res.setHeader('Set-Cookie', [...existing, cookieHeader]);
  } else if (typeof existing === 'string') {
    res.setHeader('Set-Cookie', [existing, cookieHeader]);
  } else {
    res.setHeader('Set-Cookie', [cookieHeader]);
  }
}

export function verifyCsrf(req: Request, res: Response, next: NextFunction): void {
  if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') {
    next();
    return;
  }
  const xRequestedWith = req.headers['x-requested-with'];
  if (xRequestedWith === 'ApiGrade' || xRequestedWith === 'XMLHttpRequest') {
    next();
    return;
  }
  const origin = req.headers.origin;
  const expectedHost = (req.headers['x-forwarded-host'] as string) || req.get('host');
  if (origin && expectedHost) {
    try {
      const originHost = new URL(origin).host;
      if (originHost === expectedHost) {
        next();
        return;
      }
    } catch {
      // fall through
    }
  }
  res.status(403).json({ error: 'Protecção CSRF: cabeçalho de origem inválido.' });
}

export function createSessionForUser(
  req: Request,
  res: Response,
  user: UserInternal,
  scope: 'user' | 'admin'
): { session: SessionInternal; rawToken: string } {
  const rawToken = generateOpaqueToken(32);
  const now = new Date();
  const expires = new Date(now.getTime() + 1000 * 60 * 60 * 24 * 7);
  const session: SessionInternal = {
    id: `ses_${crypto.randomBytes(8).toString('hex')}`,
    tokenHash: hashToken(rawToken),
    userId: user.id,
    scope,
    userAgent: String(req.headers['user-agent'] || 'Navegador desconhecido').slice(0, 180),
    ipAddress: getClientIp(req),
    createdAt: now.toISOString(),
    lastSeenAt: now.toISOString(),
    expiresAt: expires.toISOString(),
    revokedAt: null,
  };
  store.state.sessions.unshift(session);
  if (store.state.sessions.length > 500) {
    store.state.sessions.length = 500;
  }
  user.lastLoginAt = now.toISOString();
  user.lastActivityAt = now.toISOString();
  store.save();

  const cookieName = scope === 'admin' ? ADMIN_COOKIE_NAME : USER_COOKIE_NAME;
  setSessionCookie(req, res, cookieName, rawToken);
  return { session, rawToken };
}

export function resolveSession(req: Request, scope: 'user' | 'admin'): { user: UserInternal; session: SessionInternal } | null {
  const cookieName = scope === 'admin' ? ADMIN_COOKIE_NAME : USER_COOKIE_NAME;
  const rawToken = req.cookies?.[cookieName];
  if (!rawToken || typeof rawToken !== 'string') return null;
  const tokenHash = hashToken(rawToken);
  const now = Date.now();
  const session = store.state.sessions.find(
    (s) => s.scope === scope && s.tokenHash === tokenHash && !s.revokedAt && Date.parse(s.expiresAt) > now
  );
  if (!session) return null;
  const user = store.state.users.find((u) => u.id === session.userId);
  if (!user || user.status === 'suspended' || user.status === 'blocked' || user.status === 'deleted') {
    return null;
  }
  if (scope === 'admin' && !isAdminRole(user.role)) return null;
  if (scope === 'user' && (isAdminRole(user.role) || user.isStaff)) return null;
  session.lastSeenAt = new Date().toISOString();
  user.lastActivityAt = session.lastSeenAt;
  return { user, session };
}

export async function requireUserAuth(req: AuthedRequest, res: Response, next: NextFunction): Promise<void> {
  if (store.state.settings.maintenanceMode) {
    res.status(503).json({
      error: 'A plataforma encontra-se temporariamente em modo de manutenção.',
      maintenanceMode: true,
    });
    return;
  }
  let resolved = resolveSession(req, 'user');
  if (!resolved && typeof req.cookies?.[USER_COOKIE_NAME] === 'string' && req.cookies[USER_COOKIE_NAME]) {
    const updated = await store.syncFromPostgresIfNewer();
    if (updated) {
      resolved = resolveSession(req, 'user');
    }
  }
  if (resolved) {
    req.currentUser = resolved.user;
    req.currentSession = resolved.session;
    next();
    return;
  }
  res.status(401).json({ error: 'Sessão inválida ou expirada. Inicie sessão novamente.' });
}

export async function requireAdminAuth(req: AuthedRequest, res: Response, next: NextFunction): Promise<void> {
  let resolved = resolveSession(req, 'admin');
  if (!resolved && typeof req.cookies?.[ADMIN_COOKIE_NAME] === 'string' && req.cookies[ADMIN_COOKIE_NAME]) {
    const updated = await store.syncFromPostgresIfNewer();
    if (updated) {
      resolved = resolveSession(req, 'admin');
    }
  }
  if (!resolved) {
    res.status(401).json({ error: 'Autenticação administrativa obrigatória.' });
    return;
  }
  req.currentUser = resolved.user;
  req.currentSession = resolved.session;
  next();
}

export function isProductionRuntime(): boolean {
  return process.env['NODE_ENV'] === 'production';
}

export function registerAuthRoutes(app: Express): void {
  app.get('/api/public/pages/:slug(*)', (req, res) => {
    const requestedPath = '/' + String(req.params.slug ?? '').split('/').filter(Boolean).join('/');
    const page = store.state.contentPages.find(p => p.path === requestedPath && p.published);
    if (!page) { res.status(404).json({ error: 'Página não encontrada.' }); return; }
    res.setHeader('Cache-Control', 'public, max-age=60, stale-while-revalidate=300');
    res.json({ page: { path: page.path, title: page.title, body: page.body, metaDescription: page.metaDescription, updatedAt: page.updatedAt } });
  });

  app.post('/api/public/track-view', (req, res) => {
    const ip = getClientIp(req);
    const rate = authRateLimiter.check(`pageview:${ip}`, 90, 60_000);
    if (!rate.allowed) { res.status(429).json({ error: 'Limite de registo de visitas excedido.' }); return; }
    const path = String(req.body?.path ?? '').trim();
    if (!path.startsWith('/') || path.startsWith('/api/') || path.length > 300) { res.status(400).json({ error: 'Caminho inválido.' }); return; }
    const visitorHash = crypto.createHash('sha256').update(`${process.env['ANALYTICS_SALT'] || 'apigrade-analytics-v1'}:${ip}:${req.headers['user-agent'] || ''}`).digest('hex');
    let referrer = ''; try { referrer = new URL(String(req.body?.referrer ?? '')).origin; } catch { /* invalid referrer is ignored */ }
    store.state.pageViews.unshift({ id: `pv_${crypto.randomBytes(6).toString('hex')}`, path, visitorHash, referrer, userAgent: String(req.headers['user-agent'] || '').slice(0,300), createdAt: new Date().toISOString() });
    if (store.state.pageViews.length > 10000) store.state.pageViews.length = 10000;
    store.save();
    res.status(202).json({ accepted: true });
  });

  // Public platform status (for maintenance banner & branding)
  app.get('/api/public/config', (_req, res) => {
    res.json({
      platformName: store.state.settings.platformName,
      maintenanceMode: store.state.settings.maintenanceMode,
      supportEmail: store.state.settings.supportEmail,
      emailConfigured: isEmailDeliveryConfigured(),
      paymentsConfigured: false,
      plans: store.state.plans.filter((p) => p.active),
    });
  });

  // Public geo-based locale detection (zero external calls, respects CDN/proxy headers + Accept-Language)
  app.get('/api/public/locale', (req, res) => {
    const detected = detectLocaleFromHeaders(req.headers);
    res.setHeader('Cache-Control', 'private, max-age=300');
    res.setHeader('Vary', 'Accept-Language, CF-IPCountry, X-AppEngine-Country, X-Vercel-IP-Country');
    res.json(detected);
  });

  // Register new standard user (NEVER accepts role/admin fields from client)
  app.post('/api/auth/register', verifyCsrf, async (req, res) => {
    const ip = getClientIp(req);
    const rate = authRateLimiter.check(`register:${ip}`, 15, 60_000);
    if (!rate.allowed) {
      res.status(429).json({ error: `Demasiados pedidos. Tente novamente em ${rate.retryAfterSec}s.` });
      return;
    }

    const fullName = String(req.body?.fullName ?? '').trim();
    const email = String(req.body?.email ?? '').trim().toLowerCase();
    const password = String(req.body?.password ?? '');

    if (fullName.length < 2 || fullName.length > 120) {
      res.status(400).json({ error: 'Introduza o seu nome completo (mínimo 2 caracteres).' });
      return;
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      res.status(400).json({ error: 'Introduza um endereço de e-mail válido.' });
      return;
    }
    const pwdCheck = validatePasswordStrength(password);
    if (!pwdCheck.valid) {
      res.status(400).json({ error: pwdCheck.reason });
      return;
    }

    if (store.state.users.some((u) => u.email === email && u.status !== 'deleted')) {
      res.status(409).json({ error: 'Já existe uma conta registada com este endereço de e-mail.' });
      return;
    }

    const emailConfigured = isEmailDeliveryConfigured();
    if (isProductionRuntime() && !emailConfigured) {
      res.status(503).json({
        error: 'O registo está temporariamente indisponível: o serviço de e-mail transaccional não está configurado.',
        code: 'EMAIL_DELIVERY_NOT_CONFIGURED',
      });
      return;
    }

    const starter = store.state.plans.find((p) => p.id === 'starter') ?? DEFAULT_PLANS[0];
    const now = new Date().toISOString();
    const autoActivate = !emailConfigured && !isProductionRuntime();
    const user: UserInternal = {
      id: `usr_${crypto.randomBytes(8).toString('hex')}`,
      fullName,
      email,
      passwordHash: hashPassword(password),
      avatarUrl: null,
      role: 'user',
      status: autoActivate ? 'active' : 'pending',
      emailVerified: autoActivate,
      twoFactorEnabled: false,
      twoFactorSecretEncrypted: null,
      planId: starter.id,
      quotas: {
        maxPrimaryApis: starter.maxPrimaryApis,
        maxSecondaryPerPrimary: starter.maxSecondaryPerPrimary,
        maxWebhooks: starter.maxWebhooks,
        maxEventsPerMonth: starter.maxEventsPerMonth,
        maxRequestsPerMonth: starter.maxRequestsPerMonth,
      },
      preferences: {
        emailAlerts: true,
        webhookFailureAlerts: true,
        timezone: 'Europe/Lisbon',
      },
      firebaseUid: null,
      failedLoginCount: 0,
      lockedUntil: null,
      createdAt: now,
      lastLoginAt: null,
      lastActivityAt: now,
    };
    store.state.users.push(user);

    const rawVerifyToken = generateOpaqueToken(24);
    if (!autoActivate) {
      store.state.verificationTokens.push({
        tokenHash: hashToken(rawVerifyToken),
        userId: user.id,
        expiresAt: new Date(Date.now() + 1000 * 60 * 60 * 24).toISOString(),
        usedAt: null,
        createdAt: now,
      });
    }

    const origin = getBaseOrigin(req);

    // Automatically generate starter Base URL, Primary API, Secondary API, and HMAC Webhook — and run live conformity tests
    const onboardingBundle = await provisionStarterWorkspaceForUser(user, origin, ip);

    store.addAudit({
      actorId: user.id,
      actorEmail: user.email,
      actorRole: user.role,
      scope: 'user',
      action: 'auth.register',
      targetType: 'user',
      targetId: user.id,
      metadata: {
        emailVerified: user.emailVerified,
        autoProvisioned: true,
        primaryApiId: onboardingBundle.primaryApi.id,
        secondaryApiId: onboardingBundle.secondaryApi.id,
        webhookId: onboardingBundle.webhook.id,
      },
      ipAddress: ip,
    });

    if (autoActivate) {
      createSessionForUser(req, res, user, 'user');
    }

    await store.flush();

    let emailDelivered = false;
    if (!autoActivate && emailConfigured) {
      const verifyUrl = `${origin}/verify-email?token=${encodeURIComponent(rawVerifyToken)}`;
      const sent = await sendTransactionalEmail({
        to: user.email,
        subject: 'ApiGrade — Confirme o seu endereço de e-mail',
        text: `Olá ${user.fullName},\n\nConfirme o seu endereço de e-mail na ApiGrade através deste link:\n${verifyUrl}\n\nEste link expira em 24 horas.`,
      });
      emailDelivered = sent.delivered;
    }

    const registerPayload: Record<string, unknown> = {
      message: autoActivate
        ? 'Conta criada! A sua API Principal, API Secundária, Webhook HMAC e URL Base já foram gerados e testados.'
        : 'Conta criada! A sua API e Webhook iniciais foram preparados. Confirme o seu e-mail para activar o acesso.',
      user: store.toPublicUser(user),
      autoAuthenticated: autoActivate,
      smtpDelivered: emailDelivered,
      onboardingBundle,
    };
    if (!isProductionRuntime() && !autoActivate && !emailDelivered) {
      registerPayload.verificationToken = rawVerifyToken;
      registerPayload.verificationPreviewUrl = `${origin}/verify-email?token=${encodeURIComponent(rawVerifyToken)}`;
    }
    res.status(201).json(registerPayload);
  });

  // Resend verification email (anti-enumeration & rate-limited)
  app.post('/api/auth/resend-verification', verifyCsrf, async (req, res) => {
    const ip = getClientIp(req);
    const rate = authRateLimiter.check(`resend_verify:${ip}`, 8, 60_000);
    if (!rate.allowed) {
      res.status(429).json({ error: `Demasiados pedidos. Aguarde ${rate.retryAfterSec}s.` });
      return;
    }
    const email = String(req.body?.email ?? '').trim().toLowerCase();
    const user = store.state.users.find((u) => u.email === email && u.status !== 'deleted');
    const genericMsg = 'Se a conta existir e aguardar confirmação, enviámos um novo link de verificação.';
    if (!user || user.emailVerified || isAdminRole(user.role) || user.isStaff) {
      res.json({ message: genericMsg });
      return;
    }
    const rawVerifyToken = generateOpaqueToken(24);
    store.state.verificationTokens.push({
      tokenHash: hashToken(rawVerifyToken),
      userId: user.id,
      expiresAt: new Date(Date.now() + 1000 * 60 * 60 * 24).toISOString(),
      usedAt: null,
      createdAt: new Date().toISOString(),
    });
    await store.flush();
    const origin = getBaseOrigin(req);
    const verifyUrl = `${origin}/verify-email?token=${encodeURIComponent(rawVerifyToken)}`;
    const sent = await sendTransactionalEmail({
      to: user.email,
      subject: 'ApiGrade — Novo link de confirmação de e-mail',
      text: `Olá ${user.fullName},\n\nConfirme o seu endereço de e-mail através deste link:\n${verifyUrl}`,
    });
    const payload: Record<string, unknown> = { message: genericMsg, emailDelivered: sent.delivered };
    if (!isProductionRuntime() && !sent.delivered) {
      payload.verificationPreviewUrl = verifyUrl;
    }
    res.json(payload);
  });

  // Verify email token
  app.post('/api/auth/verify-email', verifyCsrf, async (req, res) => {
    const ip = getClientIp(req);
    const rate = authRateLimiter.check(`verify_email:${ip}`, 20, 60_000);
    if (!rate.allowed) {
      res.status(429).json({ error: `Demasiados pedidos. Aguarde ${rate.retryAfterSec}s.` });
      return;
    }
    const rawToken = String(req.body?.token ?? '').trim();
    if (!rawToken) {
      res.status(400).json({ error: 'Token de verificação em falta.' });
      return;
    }
    const tokenHash = hashToken(rawToken);
    const tokenRec = store.state.verificationTokens.find(
      (t) => t.tokenHash === tokenHash && !t.usedAt && Date.parse(t.expiresAt) > Date.now()
    );
    if (!tokenRec) {
      res.status(400).json({ error: 'Link de confirmação inválido ou expirado.' });
      return;
    }
    const user = store.state.users.find((u) => u.id === tokenRec.userId);
    if (!user) {
      res.status(404).json({ error: 'Conta de utilizador não encontrada.' });
      return;
    }
    tokenRec.usedAt = new Date().toISOString();
    user.emailVerified = true;
    if (user.status === 'pending') user.status = 'active';
    store.addAudit({
      actorId: user.id,
      actorEmail: user.email,
      actorRole: user.role,
      scope: 'user',
      action: 'auth.email_verified',
      targetType: 'user',
      targetId: user.id,
      metadata: {},
      ipAddress: ip,
    });
    await store.flush();
    res.json({ message: 'Endereço de e-mail confirmado com sucesso. Já pode iniciar sessão.' });
  });

  // Login user (email + password + optional 2FA TOTP)
  app.post('/api/auth/login', verifyCsrf, async (req, res) => {
    const ip = getClientIp(req);
    const email = String(req.body?.email ?? '').trim().toLowerCase();
    const password = String(req.body?.password ?? '');
    const totpCode = String(req.body?.totpCode ?? '').trim();

    const rate = authRateLimiter.check(`login:${ip}:${email}`, 20, 60_000);
    if (!rate.allowed) {
      res.status(429).json({ error: `Demasiadas tentativas. Aguarde ${rate.retryAfterSec}s.` });
      return;
    }

    const user = store.state.users.find((u) => u.email === email && u.status !== 'deleted');
    if (user && (isAdminRole(user.role) || user.isStaff)) {
      store.state.loginAttempts.unshift({ id: `att_${crypto.randomBytes(6).toString('hex')}`, email, ipAddress: ip, scope: 'user', success: false, reason: 'Conta reservada ao acesso administrativo', createdAt: new Date().toISOString() });
      store.save();
      res.status(403).json({ error: 'Esta conta utiliza o acesso administrativo separado.' });
      return;
    }

    const recordAttempt = (success: boolean, reason: string) => {
      store.state.loginAttempts.unshift({
        id: `att_${crypto.randomBytes(6).toString('hex')}`,
        email,
        ipAddress: ip,
        scope: 'user',
        success,
        reason,
        createdAt: new Date().toISOString(),
      });
      if (store.state.loginAttempts.length > 300) store.state.loginAttempts.length = 300;
      store.save();
    };

    if (!user) {
      recordAttempt(false, 'Credenciais inválidas');
      res.status(401).json({ error: 'E-mail ou palavra-passe incorrectos.' });
      return;
    }

    if (user.lockedUntil && Date.parse(user.lockedUntil) > Date.now()) {
      const mins = Math.ceil((Date.parse(user.lockedUntil) - Date.now()) / 60_000);
      recordAttempt(false, 'Conta bloqueada temporariamente');
      res.status(423).json({
        error: `Conta temporariamente bloqueada por excesso de tentativas. Tente novamente dentro de ${mins} minuto(s).`,
      });
      return;
    }

    if (user.status === 'suspended' || user.status === 'blocked') {
      recordAttempt(false, `Conta ${user.status}`);
      res.status(403).json({ error: 'A sua conta encontra-se suspensa ou bloqueada. Contacte o suporte.' });
      return;
    }

    if (!verifyPassword(password, user.passwordHash)) {
      user.failedLoginCount += 1;
      const maxAttempts = store.state.settings.maxLoginAttempts || 5;
      if (user.failedLoginCount >= maxAttempts) {
        const lockMs = (store.state.settings.lockoutMinutes || 15) * 60_000;
        user.lockedUntil = new Date(Date.now() + lockMs).toISOString();
        user.failedLoginCount = 0;
        store.addAudit({
          actorId: user.id,
          actorEmail: user.email,
          actorRole: user.role,
          scope: 'security',
          action: 'auth.account_locked',
          targetType: 'user',
          targetId: user.id,
          metadata: { reason: 'max_failed_attempts' },
          ipAddress: ip,
        });
      }
      recordAttempt(false, 'Palavra-passe incorrecta');
      res.status(401).json({ error: 'E-mail ou palavra-passe incorrectos.' });
      return;
    }

    if (!user.emailVerified) {
      recordAttempt(false, 'E-mail por confirmar');
      res.status(403).json({
        error: 'Confirme o seu endereço de e-mail antes de iniciar sessão.',
        code: 'EMAIL_NOT_VERIFIED',
      });
      return;
    }

    if (user.twoFactorEnabled && user.twoFactorSecretEncrypted) {
      const recoveryCodeInput = String(req.body?.recoveryCode ?? '').trim();
      const isTotpFormat = /^\d{6}$/.test(totpCode);
      const candidateRecovery = recoveryCodeInput || (totpCode && !isTotpFormat ? totpCode : '');

      if (!totpCode && !candidateRecovery) {
        res.status(200).json({
          requires2fa: true,
          recoveryCodesAvailable: (user.twoFactorRecoveryCodeHashes ?? []).length > 0,
          message: 'Introduza o código 2FA de 6 dígitos ou um código de recuperação.',
        });
        return;
      }

      if (candidateRecovery) {
        const consumed = consumeRecoveryCode(candidateRecovery, user.twoFactorRecoveryCodeHashes ?? []);
        if (!consumed.matched) {
          recordAttempt(false, 'Código de recuperação 2FA inválido');
          await store.flush();
          res.status(401).json({ error: 'Código de recuperação 2FA inválido ou já utilizado.' });
          return;
        }
        user.twoFactorRecoveryCodeHashes = consumed.remainingHashes;
        store.addUserNotification({
          userId: user.id,
          title: 'Código de recuperação 2FA utilizado',
          message: `Foi usado um código de recuperação para iniciar sessão (${consumed.remainingHashes.length} restante(s)).`,
          kind: 'security',
        });
        store.addAudit({
          actorId: user.id,
          actorEmail: user.email,
          actorRole: user.role,
          scope: 'security',
          action: 'auth.2fa_recovery_code_used',
          targetType: 'user',
          targetId: user.id,
          metadata: { remainingCodes: consumed.remainingHashes.length },
          ipAddress: ip,
        });
      } else {
        let secret: string;
        try {
          secret = decryptSecret(user.twoFactorSecretEncrypted);
        } catch {
          res.status(503).json({
            error: 'Configuração 2FA indisponível sob a chave de encriptação actual. Contacte o suporte.',
          });
          return;
        }
        if (!verifyTotpCode(secret, totpCode)) {
          recordAttempt(false, 'Código 2FA inválido');
          await store.flush();
          res.status(401).json({ error: 'Código de autenticação 2FA inválido ou expirado.' });
          return;
        }
      }
    }

    user.failedLoginCount = 0;
    user.lockedUntil = null;
    recordAttempt(true, 'Login bem-sucedido');
    createSessionForUser(req, res, user, 'user');

    store.addAudit({
      actorId: user.id,
      actorEmail: user.email,
      actorRole: user.role,
      scope: 'user',
      action: 'auth.login',
      targetType: 'user',
      targetId: user.id,
      metadata: { twoFactorUsed: user.twoFactorEnabled },
      ipAddress: ip,
    });

    await store.flush();
    res.json({ user: store.toPublicUser(user) });
  });

  app.post('/api/auth/logout', verifyCsrf, async (req, res) => {
    const rawToken = req.cookies?.[USER_COOKIE_NAME];
    if (typeof rawToken === 'string' && rawToken) {
      const tokenHash = hashToken(rawToken);
      const session = store.state.sessions.find((s) => s.scope === 'user' && s.tokenHash === tokenHash);
      if (session) {
        session.revokedAt = new Date().toISOString();
        store.save();
      }
    }
    await store.flush();
    clearSessionCookie(req, res, USER_COOKIE_NAME);
    res.json({ ok: true });
  });

  app.get('/api/auth/me', async (req, res) => {
    let resolved = resolveSession(req, 'user');
    if (!resolved && typeof req.cookies?.[USER_COOKIE_NAME] === 'string' && req.cookies[USER_COOKIE_NAME]) {
      const updated = await store.syncFromPostgresIfNewer();
      if (updated) {
        resolved = resolveSession(req, 'user');
      }
    }
    if (resolved) {
      res.json({ authenticated: true, user: store.toPublicUser(resolved.user) });
      return;
    }
    res.json({ authenticated: false, user: null });
  });

  // Password recovery request
  app.post('/api/auth/recover', verifyCsrf, async (req, res) => {
    const ip = getClientIp(req);
    const rate = authRateLimiter.check(`recover:${ip}`, 10, 60_000);
    if (!rate.allowed) {
      res.status(429).json({ error: `Demasiados pedidos. Aguarde ${rate.retryAfterSec}s.` });
      return;
    }
    const email = String(req.body?.email ?? '').trim().toLowerCase();
    const user = store.state.users.find((u) => u.email === email && u.status !== 'deleted');
    if (!user) {
      res.json({
        message: 'Se o endereço existir, enviámos instruções de recuperação de palavra-passe.',
      });
      return;
    }
    const rawToken = generateOpaqueToken(24);
    store.state.passwordResetTokens.push({
      tokenHash: hashToken(rawToken),
      userId: user.id,
      expiresAt: new Date(Date.now() + 1000 * 60 * 30).toISOString(),
      usedAt: null,
      createdAt: new Date().toISOString(),
    });
    store.addAudit({
      actorId: user.id,
      actorEmail: user.email,
      actorRole: user.role,
      scope: 'security',
      action: 'auth.password_reset_requested',
      targetType: 'user',
      targetId: user.id,
      metadata: {},
      ipAddress: ip,
    });
    await store.flush();
    const origin = getBaseOrigin(req);
    const resetUrl = `${origin}/reset-password?token=${encodeURIComponent(rawToken)}`;
    const sent = await sendTransactionalEmail({
      to: user.email,
      subject: 'ApiGrade — Recuperação de palavra-passe',
      text: `Olá ${user.fullName},\n\nRecebemos um pedido para redefinir a sua palavra-passe. Utilize o link abaixo (válido por 30 minutos):\n${resetUrl}\n\nSe não fez este pedido, ignore esta mensagem.`,
    });
    const recoverPayload: Record<string, unknown> = {
      message: 'Se o endereço existir, enviámos instruções de recuperação de palavra-passe.',
      smtpDelivered: sent.delivered,
    };
    if (!isProductionRuntime() && !sent.delivered) {
      recoverPayload.resetToken = rawToken;
      recoverPayload.resetPreviewUrl = resetUrl;
    }
    res.json(recoverPayload);
  });

  app.post('/api/auth/reset-password', verifyCsrf, async (req, res) => {
    const ip = getClientIp(req);
    const rate = authRateLimiter.check(`reset_pwd:${ip}`, 15, 60_000);
    if (!rate.allowed) {
      res.status(429).json({ error: `Demasiados pedidos. Aguarde ${rate.retryAfterSec}s.` });
      return;
    }
    const rawToken = String(req.body?.token ?? '').trim();
    const newPassword = String(req.body?.newPassword ?? '');
    const pwdCheck = validatePasswordStrength(newPassword);
    if (!pwdCheck.valid) {
      res.status(400).json({ error: pwdCheck.reason });
      return;
    }
    const tokenHash = hashToken(rawToken);
    const rec = store.state.passwordResetTokens.find(
      (t) => t.tokenHash === tokenHash && !t.usedAt && Date.parse(t.expiresAt) > Date.now()
    );
    if (!rec) {
      res.status(400).json({ error: 'Token de recuperação inválido ou expirado.' });
      return;
    }
    const user = store.state.users.find((u) => u.id === rec.userId);
    if (!user) {
      res.status(404).json({ error: 'Utilizador não encontrado.' });
      return;
    }
    rec.usedAt = new Date().toISOString();
    user.passwordHash = hashPassword(newPassword);
    user.failedLoginCount = 0;
    user.lockedUntil = null;
    // Revoke all sessions on password reset
    for (const s of store.state.sessions) {
      if (s.userId === user.id && !s.revokedAt) s.revokedAt = new Date().toISOString();
    }
    store.addAudit({
      actorId: user.id,
      actorEmail: user.email,
      actorRole: user.role,
      scope: 'security',
      action: 'auth.password_reset_completed',
      targetType: 'user',
      targetId: user.id,
      metadata: {},
      ipAddress: ip,
    });
    await store.flush();
    res.json({ message: 'Palavra-passe redefinida com sucesso. Todas as sessões anteriores foram terminadas.' });
  });

  // Update profile (strict allowlist: basic profile, contacts, and preferences only)
  app.patch('/api/auth/profile', verifyCsrf, requireUserAuth, async (req: AuthedRequest, res) => {
    const user = req.currentUser!;
    if (typeof req.body?.fullName === 'string') {
      const cleaned = req.body.fullName.trim();
      if (cleaned.length < 2 || cleaned.length > 120) {
        res.status(400).json({ error: 'Nome deve ter entre 2 e 120 caracteres.' });
        return;
      }
      user.fullName = cleaned;
    }
    const readText = (val: unknown, maxLen: number): string | undefined => {
      if (typeof val !== 'string') return undefined;
      return val.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '').trim().slice(0, maxLen);
    };
    const phone = readText(req.body?.phone, 40);
    if (phone !== undefined) user.phone = phone;
    const company = readText(req.body?.company, 120);
    if (company !== undefined) user.company = company;
    const jobTitle = readText(req.body?.jobTitle, 100);
    if (jobTitle !== undefined) user.jobTitle = jobTitle;
    const city = readText(req.body?.city, 80);
    if (city !== undefined) user.city = city;
    const country = readText(req.body?.country, 80);
    if (country !== undefined) user.country = country;
    const bio = readText(req.body?.bio, 400);
    if (bio !== undefined) user.bio = bio;
    if (typeof req.body?.website === 'string') {
      const rawUrl = req.body.website.trim();
      if (!rawUrl) {
        user.website = '';
      } else {
        if (rawUrl.length > 200) {
          res.status(400).json({ error: 'O website não pode ultrapassar 200 caracteres.' });
          return;
        }
        let parsed: URL;
        try {
          parsed = new URL(rawUrl);
        } catch {
          res.status(400).json({ error: 'Introduza um endereço de website válido (ex.: https://empresa.com).' });
          return;
        }
        if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
          res.status(400).json({ error: 'O website deve começar por https:// ou http://.' });
          return;
        }
        user.website = parsed.toString();
      }
    }
    if (req.body?.preferences && typeof req.body.preferences === 'object') {
      const p = req.body.preferences as Record<string, unknown>;
      if (typeof p.emailAlerts === 'boolean') user.preferences.emailAlerts = p.emailAlerts;
      if (typeof p.webhookFailureAlerts === 'boolean') {
        user.preferences.webhookFailureAlerts = p.webhookFailureAlerts;
      }
      if (typeof p.timezone === 'string' && p.timezone.trim().length > 0 && p.timezone.length <= 64) {
        user.preferences.timezone = p.timezone.trim();
      }
    }
    store.save();
    await store.flush();
    res.json({ user: store.toPublicUser(user) });
  });

  app.post('/api/auth/change-password', verifyCsrf, requireUserAuth, async (req: AuthedRequest, res) => {
    const user = req.currentUser!;
    const currentPassword = String(req.body?.currentPassword ?? '');
    const newPassword = String(req.body?.newPassword ?? '');
    if (!verifyPassword(currentPassword, user.passwordHash)) {
      res.status(400).json({ error: 'A palavra-passe actual está incorrecta.' });
      return;
    }
    const pwdCheck = validatePasswordStrength(newPassword);
    if (!pwdCheck.valid) {
      res.status(400).json({ error: pwdCheck.reason });
      return;
    }
    user.passwordHash = hashPassword(newPassword);
    store.addAudit({
      actorId: user.id,
      actorEmail: user.email,
      actorRole: user.role,
      scope: 'security',
      action: 'auth.password_changed',
      targetType: 'user',
      targetId: user.id,
      metadata: {},
      ipAddress: getClientIp(req),
    });
    await store.flush();
    res.json({ message: 'Palavra-passe actualizada com sucesso.' });
  });

  // Active sessions management
  app.get('/api/auth/sessions', requireUserAuth, (req: AuthedRequest, res) => {
    const user = req.currentUser!;
    const currentId = req.currentSession!.id;
    const now = Date.now();
    const sessions = store.state.sessions
      .filter((s) => s.userId === user.id && s.scope === 'user' && !s.revokedAt && Date.parse(s.expiresAt) > now)
      .map((s) => ({
        id: s.id,
        scope: s.scope,
        userAgent: s.userAgent,
        ipAddress: s.ipAddress,
        createdAt: s.createdAt,
        lastSeenAt: s.lastSeenAt,
        expiresAt: s.expiresAt,
        isCurrent: s.id === currentId,
      }));
    res.json({ sessions });
  });

  app.delete('/api/auth/sessions/:sessionId', verifyCsrf, requireUserAuth, async (req: AuthedRequest, res) => {
    const user = req.currentUser!;
    const session = store.state.sessions.find(
      (s) => s.id === req.params.sessionId && s.userId === user.id && s.scope === 'user'
    );
    if (!session) {
      res.status(404).json({ error: 'Sessão não encontrada.' });
      return;
    }
    session.revokedAt = new Date().toISOString();
    store.save();
    await store.flush();
    res.json({ ok: true });
  });

  app.post('/api/auth/sessions/revoke-all', verifyCsrf, requireUserAuth, async (req: AuthedRequest, res) => {
    const user = req.currentUser!;
    const keepCurrent = Boolean(req.body?.keepCurrent);
    const currentId = req.currentSession!.id;
    const now = new Date().toISOString();
    for (const s of store.state.sessions) {
      if (s.userId === user.id && s.scope === 'user' && !s.revokedAt) {
        if (keepCurrent && s.id === currentId) continue;
        s.revokedAt = now;
      }
    }
    if (!keepCurrent) {
      clearSessionCookie(req, res, USER_COOKIE_NAME);
    }
    store.addAudit({
      actorId: user.id,
      actorEmail: user.email,
      actorRole: user.role,
      scope: 'security',
      action: 'auth.sessions_revoked_all',
      targetType: 'user',
      targetId: user.id,
      metadata: { keepCurrent },
      ipAddress: getClientIp(req),
    });
    await store.flush();
    res.json({ ok: true });
  });

  // Change email with password confirmation + hashed single-use token
  app.post('/api/auth/change-email/request', verifyCsrf, requireUserAuth, async (req: AuthedRequest, res) => {
    const user = req.currentUser!;
    const currentPassword = String(req.body?.currentPassword ?? '');
    const newEmail = String(req.body?.newEmail ?? '').trim().toLowerCase();
    if (!verifyPassword(currentPassword, user.passwordHash)) {
      res.status(400).json({ error: 'A palavra-passe actual está incorrecta.' });
      return;
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(newEmail) || newEmail === user.email) {
      res.status(400).json({ error: 'Introduza um novo endereço de e-mail válido e diferente do actual.' });
      return;
    }
    if (store.state.users.some((u) => u.email === newEmail && u.status !== 'deleted')) {
      res.status(409).json({ error: 'Já existe uma conta registada com esse endereço de e-mail.' });
      return;
    }
    store.state.emailChangeTokens ??= [];
    const rawToken = generateOpaqueToken(24);
    store.state.emailChangeTokens = store.state.emailChangeTokens.filter((t) => t.userId !== user.id);
    store.state.emailChangeTokens.push({
      tokenHash: hashToken(rawToken),
      userId: user.id,
      newEmail,
      expiresAt: new Date(Date.now() + 1000 * 60 * 30).toISOString(),
      usedAt: null,
      createdAt: new Date().toISOString(),
    });
    store.addAudit({
      actorId: user.id,
      actorEmail: user.email,
      actorRole: user.role,
      scope: 'security',
      action: 'auth.email_change_requested',
      targetType: 'user',
      targetId: user.id,
      metadata: { newEmail },
      ipAddress: getClientIp(req),
    });
    await store.flush();
    const sent = await sendTransactionalEmail({
      to: newEmail,
      subject: 'ApiGrade — Confirme a alteração de endereço de e-mail',
      text: `Olá ${user.fullName},\n\nUtilize o código abaixo para confirmar a alteração do seu e-mail na ApiGrade (válido por 30 minutos):\n${rawToken}`,
    });
    const payload: Record<string, unknown> = {
      message: sent.delivered
        ? 'Enviámos um código de confirmação para o novo endereço de e-mail.'
        : 'Pedido registado. Confirme com o token de verificação para concluir a alteração.',
      emailDelivered: sent.delivered,
    };
    if (!sent.delivered && !isProductionRuntime()) {
      payload.token = rawToken;
    }
    res.json(payload);
  });

  app.post('/api/auth/change-email/confirm', verifyCsrf, requireUserAuth, async (req: AuthedRequest, res) => {
    const user = req.currentUser!;
    const rawToken = String(req.body?.token ?? '').trim();
    if (!rawToken) {
      res.status(400).json({ error: 'Token de confirmação obrigatório.' });
      return;
    }
    store.state.emailChangeTokens ??= [];
    const tokenHash = hashToken(rawToken);
    const rec = store.state.emailChangeTokens.find(
      (t) => t.userId === user.id && t.tokenHash === tokenHash && !t.usedAt && Date.parse(t.expiresAt) > Date.now()
    );
    if (!rec) {
      res.status(400).json({ error: 'Token de alteração de e-mail inválido ou expirado.' });
      return;
    }
    if (store.state.users.some((u) => u.email === rec.newEmail && u.id !== user.id && u.status !== 'deleted')) {
      res.status(409).json({ error: 'Este endereço de e-mail já está em uso.' });
      return;
    }
    const previousEmail = user.email;
    rec.usedAt = new Date().toISOString();
    user.email = rec.newEmail;
    user.emailVerified = true;
    store.addUserNotification({
      userId: user.id,
      title: 'Endereço de e-mail alterado',
      message: `O seu e-mail foi actualizado de ${previousEmail} para ${rec.newEmail}.`,
      kind: 'security',
    });
    store.addAudit({
      actorId: user.id,
      actorEmail: user.email,
      actorRole: user.role,
      scope: 'security',
      action: 'auth.email_changed',
      targetType: 'user',
      targetId: user.id,
      metadata: { from: previousEmail, to: rec.newEmail },
      ipAddress: getClientIp(req),
    });
    await store.flush();
    res.json({ user: store.toPublicUser(user), message: 'Endereço de e-mail alterado com sucesso.' });
  });

  // Self-service account closure (soft delete + revoke all sessions)
  app.post('/api/auth/delete-account', verifyCsrf, requireUserAuth, async (req: AuthedRequest, res) => {
    const user = req.currentUser!;
    const currentPassword = String(req.body?.currentPassword ?? '');
    if (!verifyPassword(currentPassword, user.passwordHash)) {
      res.status(400).json({ error: 'Confirme a sua palavra-passe actual para encerrar a conta.' });
      return;
    }
    user.status = 'deleted';
    const now = new Date().toISOString();
    for (const s of store.state.sessions) {
      if (s.userId === user.id && !s.revokedAt) s.revokedAt = now;
    }
    store.addAudit({
      actorId: user.id,
      actorEmail: user.email,
      actorRole: user.role,
      scope: 'security',
      action: 'auth.account_deleted',
      targetType: 'user',
      targetId: user.id,
      metadata: {},
      ipAddress: getClientIp(req),
    });
    await store.flush();
    clearSessionCookie(req, res, USER_COOKIE_NAME);
    res.json({ ok: true, message: 'Conta encerrada com sucesso.' });
  });

  // Login history & session refresh & in-app notifications
  app.get('/api/auth/login-history', requireUserAuth, (req: AuthedRequest, res) => {
    const user = req.currentUser!;
    const history = store.state.loginAttempts
      .filter((a) => a.email === user.email && a.scope === 'user')
      .slice(0, 30)
      .map((a) => ({
        id: a.id,
        ipAddress: a.ipAddress,
        scope: a.scope,
        success: a.success,
        reason: a.reason,
        createdAt: a.createdAt,
      }));
    res.json({ history });
  });

  app.post('/api/auth/sessions/refresh', verifyCsrf, requireUserAuth, async (req: AuthedRequest, res) => {
    const session = req.currentSession!;
    const now = new Date();
    session.lastSeenAt = now.toISOString();
    session.expiresAt = new Date(now.getTime() + 1000 * 60 * 60 * 24 * 7).toISOString();
    await store.flush();
    res.json({ ok: true, expiresAt: session.expiresAt });
  });

  app.get('/api/auth/notifications', requireUserAuth, (req: AuthedRequest, res) => {
    const user = req.currentUser!;
    const items = (store.state.userNotifications ?? []).filter((n) => n.userId === user.id).slice(0, 50);
    res.json({
      notifications: items,
      unreadCount: items.filter((n) => !n.read).length,
    });
  });

  app.post('/api/auth/notifications/read', verifyCsrf, requireUserAuth, async (req: AuthedRequest, res) => {
    const user = req.currentUser!;
    const targetId = typeof req.body?.id === 'string' ? req.body.id.trim() : '';
    let updated = 0;
    for (const n of store.state.userNotifications ?? []) {
      if (n.userId === user.id && !n.read && (!targetId || n.id === targetId)) {
        n.read = true;
        updated += 1;
      }
    }
    if (updated > 0) await store.flush();
    res.json({ ok: true, updated });
  });

  // 2FA TOTP enrollment & recovery codes management
  app.post('/api/auth/2fa/setup', verifyCsrf, requireUserAuth, async (req: AuthedRequest, res) => {
    const user = req.currentUser!;
    const secret = generateTotpSecret();
    user.twoFactorPendingSecretEncrypted = encryptSecret(secret);
    const otpauthUrl = buildTotpUri(secret, user.email);
    const qrCodeDataUrl = await QRCode.toDataURL(otpauthUrl, { width: 220, margin: 1 });
    store.save();
    await store.flush();
    const setupPayload: Record<string, unknown> = {
      secret,
      otpauthUrl,
      qrCodeDataUrl,
    };
    if (!isProductionRuntime()) {
      setupPayload.currentCodePreview = generateTotpCode(secret);
    }
    res.json(setupPayload);
  });

  app.post('/api/auth/2fa/enable', verifyCsrf, requireUserAuth, async (req: AuthedRequest, res) => {
    const user = req.currentUser!;
    const code = String(req.body?.code ?? '').trim();
    const encryptedPending = user.twoFactorPendingSecretEncrypted || (!user.twoFactorEnabled ? user.twoFactorSecretEncrypted : null);
    if (!encryptedPending) {
      res.status(400).json({ error: 'Inicie primeiro a configuração 2FA.' });
      return;
    }
    let secret: string;
    try {
      secret = decryptSecret(encryptedPending);
    } catch {
      res.status(400).json({ error: 'Reinicie a configuração 2FA antes de activar.' });
      return;
    }
    if (!verifyTotpCode(secret, code)) {
      res.status(400).json({ error: 'Código TOTP inválido. Verifique a hora do dispositivo.' });
      return;
    }
    const recovery = generateRecoveryCodes(10);
    user.twoFactorSecretEncrypted = encryptSecret(secret);
    user.twoFactorPendingSecretEncrypted = null;
    user.twoFactorEnabled = true;
    user.twoFactorRecoveryCodeHashes = recovery.hashes;
    store.addUserNotification({
      userId: user.id,
      title: 'Autenticação 2FA activada',
      message: 'A sua conta está agora protegida com código TOTP e 10 códigos de recuperação.',
      kind: 'security',
    });
    store.addAudit({
      actorId: user.id,
      actorEmail: user.email,
      actorRole: user.role,
      scope: 'security',
      action: 'auth.2fa_enabled',
      targetType: 'user',
      targetId: user.id,
      metadata: { recoveryCodesGenerated: recovery.codes.length },
      ipAddress: getClientIp(req),
    });
    await store.flush();
    void sendTransactionalEmail({
      to: user.email,
      subject: 'ApiGrade — Autenticação 2FA activada',
      text: 'A autenticação de dois factores (2FA) foi activada na sua conta ApiGrade.',
    });
    res.json({
      user: store.toPublicUser(user),
      recoveryCodes: recovery.codes,
      message: 'Autenticação de dois factores activada. Guarde os códigos de recuperação em local seguro.',
    });
  });

  app.post('/api/auth/2fa/recovery-codes/regenerate', verifyCsrf, requireUserAuth, async (req: AuthedRequest, res) => {
    const user = req.currentUser!;
    if (!user.twoFactorEnabled || !user.twoFactorSecretEncrypted) {
      res.status(400).json({ error: 'Active primeiro a autenticação 2FA.' });
      return;
    }
    const code = String(req.body?.code ?? '').trim();
    let secret: string;
    try {
      secret = decryptSecret(user.twoFactorSecretEncrypted);
    } catch {
      res.status(503).json({ error: 'Configuração 2FA indisponível sob a chave de encriptação actual.' });
      return;
    }
    if (!verifyTotpCode(secret, code)) {
      res.status(400).json({ error: 'Código 2FA inválido para regenerar os códigos de recuperação.' });
      return;
    }
    const recovery = generateRecoveryCodes(10);
    user.twoFactorRecoveryCodeHashes = recovery.hashes;
    store.addAudit({
      actorId: user.id,
      actorEmail: user.email,
      actorRole: user.role,
      scope: 'security',
      action: 'auth.2fa_recovery_codes_regenerated',
      targetType: 'user',
      targetId: user.id,
      metadata: { count: recovery.codes.length },
      ipAddress: getClientIp(req),
    });
    await store.flush();
    res.json({
      recoveryCodes: recovery.codes,
      recoveryCodesRemaining: recovery.codes.length,
      message: 'Novos códigos de recuperação gerados.',
    });
  });

  app.post('/api/auth/2fa/disable', verifyCsrf, requireUserAuth, async (req: AuthedRequest, res) => {
    const user = req.currentUser!;
    const code = String(req.body?.code ?? '').trim();
    if (user.twoFactorEnabled && user.twoFactorSecretEncrypted) {
      let secret: string;
      try {
        secret = decryptSecret(user.twoFactorSecretEncrypted);
      } catch {
        res.status(503).json({ error: 'Configuração 2FA indisponível sob a chave de encriptação actual.' });
        return;
      }
      if (!verifyTotpCode(secret, code)) {
        res.status(400).json({ error: 'Código 2FA inválido para desactivar.' });
        return;
      }
    }
    user.twoFactorEnabled = false;
    user.twoFactorSecretEncrypted = null;
    user.twoFactorPendingSecretEncrypted = null;
    user.twoFactorRecoveryCodeHashes = [];
    store.addUserNotification({
      userId: user.id,
      title: 'Autenticação 2FA desactivada',
      message: 'A protecção por dois factores foi removida da sua conta.',
      kind: 'security',
    });
    store.addAudit({
      actorId: user.id,
      actorEmail: user.email,
      actorRole: user.role,
      scope: 'security',
      action: 'auth.2fa_disabled',
      targetType: 'user',
      targetId: user.id,
      metadata: {},
      ipAddress: getClientIp(req),
    });
    await store.flush();
    res.json({ user: store.toPublicUser(user), message: 'Autenticação de dois factores desactivada.' });
  });
}
