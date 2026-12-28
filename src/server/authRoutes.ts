import crypto from 'node:crypto';
import type { Express, NextFunction, Request, Response } from 'express';
import firebaseConfig from '../../firebase-applet-config.json';
import {
  buildTotpUri,
  decryptSecret,
  encryptSecret,
  generateOpaqueToken,
  generateTotpCode,
  generateTotpSecret,
  hashPassword,
  hashToken,
  verifyPassword,
  verifyTotpCode,
} from './crypto.ts';
import { isAdminRole, SlidingWindowRateLimiter, validatePasswordStrength } from './engine.ts';
import { verifyIdTokenWithFirebaseAdmin } from './firestoreAdapter.ts';
import { DEFAULT_PLANS, store, type SessionInternal, type UserInternal } from './store.ts';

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

async function resolveUserFromFirebaseBearer(req: Request): Promise<UserInternal | null> {
  const authHeader = typeof req.headers.authorization === 'string' ? req.headers.authorization.trim() : '';
  if (!authHeader.startsWith('Bearer ')) return null;
  const idToken = authHeader.slice('Bearer '.length).trim();
  if (!idToken || idToken.split('.').length !== 3) return null;

  const verified = await verifyFirebaseIdToken(idToken);
  if (!verified || !verified.emailVerified) return null;

  const user = store.state.users.find(
    (u) =>
      u.status !== 'deleted' &&
      u.status !== 'suspended' &&
      u.status !== 'blocked' &&
      !isAdminRole(u.role) && !u.isStaff &&
      (u.firebaseUid === verified.uid || (u.email === verified.email && u.emailVerified))
  );
  if (!user) return null;
  user.lastActivityAt = new Date().toISOString();
  return user;
}

export async function requireUserAuth(req: AuthedRequest, res: Response, next: NextFunction): Promise<void> {
  if (store.state.settings.maintenanceMode) {
    res.status(503).json({
      error: 'A plataforma encontra-se temporariamente em modo de manutenção.',
      maintenanceMode: true,
    });
    return;
  }
  const resolved = resolveSession(req, 'user');
  if (resolved) {
    req.currentUser = resolved.user;
    req.currentSession = resolved.session;
    next();
    return;
  }
  const fbUser = await resolveUserFromFirebaseBearer(req);
  if (fbUser) {
    req.currentUser = fbUser;
    next();
    return;
  }
  res.status(401).json({ error: 'Sessão inválida ou expirada. Inicie sessão novamente.' });
}

export function requireAdminAuth(req: AuthedRequest, res: Response, next: NextFunction): void {
  const resolved = resolveSession(req, 'admin');
  if (!resolved) {
    res.status(401).json({ error: 'Autenticação administrativa obrigatória.' });
    return;
  }
  req.currentUser = resolved.user;
  req.currentSession = resolved.session;
  next();
}

// Cryptographic Firebase ID token verification using Google public X509 certificates (no IAM required)
let googleCertsCache: { certs: Record<string, string>; expiresAt: number } | null = null;

async function getGoogleFirebaseCerts(): Promise<Record<string, string>> {
  if (googleCertsCache && Date.now() < googleCertsCache.expiresAt) {
    return googleCertsCache.certs;
  }
  const res = await fetch(
    'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com'
  );
  if (!res.ok) throw new Error('Unable to fetch Firebase public certificates');
  const cacheControl = res.headers.get('cache-control') || '';
  const maxAgeMatch = cacheControl.match(/max-age=(\d+)/i);
  const ttlSec = maxAgeMatch ? Math.max(60, Math.min(86400, Number(maxAgeMatch[1]))) : 1800;
  const certs = (await res.json()) as Record<string, string>;
  googleCertsCache = { certs, expiresAt: Date.now() + ttlSec * 1000 };
  return certs;
}

export function isProductionRuntime(): boolean {
  return process.env['NODE_ENV'] === 'production';
}

export async function verifyFirebaseIdToken(idToken: string): Promise<{
  uid: string;
  email: string;
  emailVerified: boolean;
  name: string;
  picture?: string;
} | null> {
  // Prefer Firebase Admin SDK when configured (production / Render Free)
  const adminVerified = await verifyIdTokenWithFirebaseAdmin(idToken);
  if (adminVerified) {
    return adminVerified;
  }

  try {
    const projectId = process.env['FIREBASE_PROJECT_ID']?.trim() || firebaseConfig.projectId;
    if (!projectId) return null;
    const parts = idToken.split('.');
    if (parts.length !== 3) return null;
    const [headerB64, payloadB64, sigB64] = parts;
    const header = JSON.parse(Buffer.from(headerB64, 'base64url').toString('utf8')) as {
      alg?: string;
      kid?: string;
    };
    const payload = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8')) as {
      aud?: string;
      iss?: string;
      sub?: string;
      exp?: number;
      iat?: number;
      auth_time?: number;
      email?: string;
      email_verified?: boolean;
      name?: string;
      picture?: string;
    };
    const nowSec = Math.floor(Date.now() / 1000);
    if (header.alg !== 'RS256' || !header.kid) return null;
    if (payload.aud !== projectId) return null;
    if (payload.iss !== `https://securetoken.google.com/${projectId}`) return null;
    if (!payload.sub || payload.sub.length > 128) return null;
    if (!payload.exp || payload.exp <= nowSec) return null;
    if (typeof payload.iat === 'number' && payload.iat > nowSec + 300) return null;
    if (typeof payload.auth_time === 'number' && payload.auth_time > nowSec + 300) return null;

    const certs = await getGoogleFirebaseCerts();
    const cert = certs[header.kid];
    if (!cert) return null;
    const verifier = crypto.createVerify('RSA-SHA256');
    verifier.update(`${headerB64}.${payloadB64}`);
    verifier.end();
    const signatureValid = verifier.verify(cert, Buffer.from(sigB64, 'base64url'));
    if (!signatureValid) return null;

    return {
      uid: payload.sub,
      email: (payload.email || '').toLowerCase(),
      emailVerified: Boolean(payload.email_verified),
      name: payload.name || payload.email?.split('@')[0] || 'Utilizador ApiGrade',
      picture: payload.picture,
    };
  } catch {
    return null;
  }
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
      plans: store.state.plans.filter((p) => p.active),
    });
  });

  // Register new standard user (NEVER accepts role/admin fields from client)
  app.post('/api/auth/register', verifyCsrf, (req, res) => {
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

    const starter = store.state.plans.find((p) => p.id === 'starter') ?? DEFAULT_PLANS[0];
    const now = new Date().toISOString();
    const user: UserInternal = {
      id: `usr_${crypto.randomBytes(8).toString('hex')}`,
      fullName,
      email,
      passwordHash: hashPassword(password),
      avatarUrl: null,
      role: 'user',
      status: 'pending',
      emailVerified: false,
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
    store.state.verificationTokens.push({
      tokenHash: hashToken(rawVerifyToken),
      userId: user.id,
      expiresAt: new Date(Date.now() + 1000 * 60 * 60 * 24).toISOString(),
      usedAt: null,
      createdAt: now,
    });

    store.addAudit({
      actorId: user.id,
      actorEmail: user.email,
      actorRole: user.role,
      scope: 'user',
      action: 'auth.register',
      targetType: 'user',
      targetId: user.id,
      metadata: { emailVerified: false },
      ipAddress: ip,
    });

    const origin = getBaseOrigin(req);
    const registerPayload: Record<string, unknown> = {
      message: 'Conta criada com sucesso. Confirme o seu endereço de e-mail para activar a conta.',
      user: store.toPublicUser(user),
      smtpDelivered: store.state.settings.smtpConfigured,
    };
    if (!isProductionRuntime() && !store.state.settings.smtpConfigured) {
      registerPayload.verificationToken = rawVerifyToken;
      registerPayload.verificationPreviewUrl = `${origin}/verify-email?token=${encodeURIComponent(rawVerifyToken)}`;
    }
    res.status(201).json(registerPayload);
  });

  // Verify email token
  app.post('/api/auth/verify-email', verifyCsrf, (req, res) => {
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
      ipAddress: getClientIp(req),
    });
    res.json({ message: 'Endereço de e-mail confirmado com sucesso. Já pode iniciar sessão.' });
  });

  // Login user (email + password + optional 2FA TOTP)
  app.post('/api/auth/login', verifyCsrf, (req, res) => {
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
      if (!totpCode) {
        res.status(200).json({ requires2fa: true, message: 'Introduza o código 2FA de 6 dígitos.' });
        return;
      }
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
        res.status(401).json({ error: 'Código de autenticação 2FA inválido ou expirado.' });
        return;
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

    res.json({ user: store.toPublicUser(user) });
  });

  // Firebase Auth cryptographic bridge (Google & Email/Password)
  app.post('/api/auth/firebase-sync', verifyCsrf, async (req, res) => {
    const idToken = String(req.body?.idToken ?? '').trim();
    const requestedFullName = String(req.body?.fullName ?? '').trim().slice(0, 120);
    const provider = req.body?.provider === 'password' ? 'password' : 'google';
    const isSignup = Boolean(req.body?.isSignup);
    const totpCode = String(req.body?.totpCode ?? '').trim();

    if (!idToken) {
      res.status(400).json({ error: 'Token Firebase ausente.' });
      return;
    }
    const verified = await verifyFirebaseIdToken(idToken);
    if (!verified || !verified.email) {
      res.status(401).json({ error: 'Não foi possível validar o token de autenticação Firebase.' });
      return;
    }

    let user = store.state.users.find((u) => u.firebaseUid === verified.uid && u.status !== 'deleted');
    if (!user) {
      const byEmail = store.state.users.find((u) => u.email === verified.email && u.status !== 'deleted');
      if (byEmail) {
        if (!verified.emailVerified) {
          res.status(403).json({
            error:
              'O e-mail desta conta Firebase precisa de estar verificado antes de ser associado a uma conta ApiGrade existente.',
            code: 'FIREBASE_EMAIL_NOT_VERIFIED',
          });
          return;
        }
        user = byEmail;
      }
    }
    if (user && (isAdminRole(user.role) || user.isStaff)) {
      res.status(403).json({ error: 'Esta conta utiliza o acesso administrativo separado.' });
      return;
    }

    const now = new Date().toISOString();
    let createdNew = false;

    if (!user) {
      const starter = store.state.plans.find((p) => p.id === 'starter') ?? DEFAULT_PLANS[0];
      user = {
        id: `usr_${crypto.randomBytes(8).toString('hex')}`,
        fullName: requestedFullName || verified.name,
        email: verified.email,
        passwordHash: hashPassword(generateOpaqueToken(24)),
        avatarUrl: verified.picture ?? null,
        role: 'user',
        status: 'active',
        emailVerified: verified.emailVerified,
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
        firebaseUid: verified.uid,
        failedLoginCount: 0,
        lockedUntil: null,
        createdAt: now,
        lastLoginAt: now,
        lastActivityAt: now,
      };
      store.state.users.push(user);
      createdNew = true;
    } else {
      if (user.status === 'suspended' || user.status === 'blocked') {
        res.status(403).json({ error: 'Esta conta encontra-se suspensa ou bloqueada.' });
        return;
      }
      user.firebaseUid = verified.uid;
      if (verified.emailVerified) user.emailVerified = true;
      if (verified.picture) user.avatarUrl = verified.picture;
      if (requestedFullName && !user.fullName) user.fullName = requestedFullName;
    }

    // Require email verification before opening a session on password-based accounts
    if (provider === 'password' && !verified.emailVerified && !user.emailVerified) {
      store.addAudit({
        actorId: user.id,
        actorEmail: user.email,
        actorRole: user.role,
        scope: 'user',
        action: createdNew ? 'auth.firebase_email_register' : 'auth.firebase_email_unverified_login',
        targetType: 'user',
        targetId: user.id,
        metadata: { firebaseUid: verified.uid, provider },
        ipAddress: getClientIp(req),
      });
      res.status(isSignup ? 201 : 403).json({
        requiresEmailVerification: true,
        message: isSignup
          ? 'Conta criada no Firebase Authentication. Verifique a sua caixa de entrada e clique no link de confirmação antes de iniciar sessão.'
          : 'Confirme primeiro o seu endereço de e-mail através do link enviado pelo Firebase antes de iniciar sessão.',
      });
      return;
    }

    // Enforce 2FA TOTP if enabled on the account
    if (user.twoFactorEnabled && user.twoFactorSecretEncrypted) {
      if (!totpCode) {
        res.json({
          requires2fa: true,
          message: 'Introduza o código de 6 dígitos da sua aplicação 2FA.',
        });
        return;
      }
      const secret = decryptSecret(user.twoFactorSecretEncrypted);
      if (!verifyTotpCode(secret, totpCode)) {
        res.status(401).json({ error: 'Código 2FA inválido ou expirado.' });
        return;
      }
    }

    createSessionForUser(req, res, user, 'user');
    store.addAudit({
      actorId: user.id,
      actorEmail: user.email,
      actorRole: user.role,
      scope: 'user',
      action: provider === 'password' ? 'auth.firebase_email_login' : 'auth.firebase_google_login',
      targetType: 'user',
      targetId: user.id,
      metadata: { firebaseUid: verified.uid, provider, twoFactorUsed: user.twoFactorEnabled },
      ipAddress: getClientIp(req),
    });

    res.json({ user: store.toPublicUser(user) });
  });

  app.post('/api/auth/logout', verifyCsrf, (req, res) => {
    const rawToken = req.cookies?.[USER_COOKIE_NAME];
    if (typeof rawToken === 'string' && rawToken) {
      const tokenHash = hashToken(rawToken);
      const session = store.state.sessions.find((s) => s.scope === 'user' && s.tokenHash === tokenHash);
      if (session) {
        session.revokedAt = new Date().toISOString();
        store.save();
      }
    }
    clearSessionCookie(req, res, USER_COOKIE_NAME);
    res.json({ ok: true });
  });

  app.get('/api/auth/me', async (req, res) => {
    const resolved = resolveSession(req, 'user');
    if (resolved) {
      res.json({ authenticated: true, user: store.toPublicUser(resolved.user) });
      return;
    }
    const fbUser = await resolveUserFromFirebaseBearer(req);
    if (fbUser) {
      res.json({ authenticated: true, user: store.toPublicUser(fbUser) });
      return;
    }
    res.json({ authenticated: false, user: null });
  });

  // Password recovery request
  app.post('/api/auth/recover', verifyCsrf, (req, res) => {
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
      ipAddress: getClientIp(req),
    });
    const origin = getBaseOrigin(req);
    const recoverPayload: Record<string, unknown> = {
      message: 'Se o endereço existir, enviámos instruções de recuperação de palavra-passe.',
      smtpDelivered: store.state.settings.smtpConfigured,
    };
    if (!isProductionRuntime() && !store.state.settings.smtpConfigured) {
      recoverPayload.resetToken = rawToken;
      recoverPayload.resetPreviewUrl = `${origin}/reset-password?token=${encodeURIComponent(rawToken)}`;
    }
    res.json(recoverPayload);
  });

  app.post('/api/auth/reset-password', verifyCsrf, (req, res) => {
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
      ipAddress: getClientIp(req),
    });
    res.json({ message: 'Palavra-passe redefinida com sucesso. Todas as sessões anteriores foram terminadas.' });
  });

  // Update profile (strict allowlist: fullName and preferences only)
  app.patch('/api/auth/profile', verifyCsrf, requireUserAuth, (req: AuthedRequest, res) => {
    const user = req.currentUser!;
    if (typeof req.body?.fullName === 'string') {
      const cleaned = req.body.fullName.trim();
      if (cleaned.length < 2 || cleaned.length > 120) {
        res.status(400).json({ error: 'Nome deve ter entre 2 e 120 caracteres.' });
        return;
      }
      user.fullName = cleaned;
    }
    if (req.body?.preferences && typeof req.body.preferences === 'object') {
      const p = req.body.preferences as Record<string, unknown>;
      if (typeof p.emailAlerts === 'boolean') user.preferences.emailAlerts = p.emailAlerts;
      if (typeof p.webhookFailureAlerts === 'boolean') {
        user.preferences.webhookFailureAlerts = p.webhookFailureAlerts;
      }
      if (typeof p.timezone === 'string' && p.timezone.length <= 64) {
        user.preferences.timezone = p.timezone;
      }
    }
    store.save();
    res.json({ user: store.toPublicUser(user) });
  });

  app.post('/api/auth/change-password', verifyCsrf, requireUserAuth, (req: AuthedRequest, res) => {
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

  app.delete('/api/auth/sessions/:sessionId', verifyCsrf, requireUserAuth, (req: AuthedRequest, res) => {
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
    res.json({ ok: true });
  });

  app.post('/api/auth/sessions/revoke-all', verifyCsrf, requireUserAuth, (req: AuthedRequest, res) => {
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
    res.json({ ok: true });
  });

  // 2FA TOTP enrollment & management
  app.post('/api/auth/2fa/setup', verifyCsrf, requireUserAuth, (req: AuthedRequest, res) => {
    const user = req.currentUser!;
    const secret = generateTotpSecret();
    user.twoFactorSecretEncrypted = encryptSecret(secret);
    store.save();
    const setupPayload: Record<string, unknown> = {
      secret,
      otpauthUrl: buildTotpUri(secret, user.email),
    };
    if (!isProductionRuntime()) {
      setupPayload.currentCodePreview = generateTotpCode(secret);
    }
    res.json(setupPayload);
  });

  app.post('/api/auth/2fa/enable', verifyCsrf, requireUserAuth, (req: AuthedRequest, res) => {
    const user = req.currentUser!;
    const code = String(req.body?.code ?? '').trim();
    if (!user.twoFactorSecretEncrypted) {
      res.status(400).json({ error: 'Inicie primeiro a configuração 2FA.' });
      return;
    }
    let secret: string;
    try {
      secret = decryptSecret(user.twoFactorSecretEncrypted);
    } catch {
      res.status(400).json({ error: 'Reinicie a configuração 2FA antes de activar.' });
      return;
    }
    if (!verifyTotpCode(secret, code)) {
      res.status(400).json({ error: 'Código TOTP inválido. Verifique a hora do dispositivo.' });
      return;
    }
    user.twoFactorEnabled = true;
    store.addAudit({
      actorId: user.id,
      actorEmail: user.email,
      actorRole: user.role,
      scope: 'security',
      action: 'auth.2fa_enabled',
      targetType: 'user',
      targetId: user.id,
      metadata: {},
      ipAddress: getClientIp(req),
    });
    res.json({ user: store.toPublicUser(user), message: 'Autenticação de dois factores activada.' });
  });

  app.post('/api/auth/2fa/disable', verifyCsrf, requireUserAuth, (req: AuthedRequest, res) => {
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
    res.json({ user: store.toPublicUser(user), message: 'Autenticação de dois factores desactivada.' });
  });
}
