import crypto from 'node:crypto';
import QRCode from 'qrcode';
import type { Express, NextFunction, Response } from 'express';
import type { AccountStatus, PlanRecord, PromoCodeRecord, RoleName } from '../shared/types.ts';
import {
  ADMIN_COOKIE_NAME,
  clearSessionCookie,
  createSessionForUser,
  getBaseOrigin,
  getClientIp,
  requireAdminAuth,
  resolveSession,
  verifyCsrf,
  type AuthedRequest,
} from './authRoutes.ts';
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
import {
  hasPermission,
  isAdminRole,
  SlidingWindowRateLimiter,
  validatePasswordStrength,
  type Permission,
} from './engine.ts';
import { sendTransactionalEmail } from './emailService.ts';
import { retryDeliveryManually } from './dispatcher.ts';
import { DEFAULT_PLANS, store, type UserInternal } from './store.ts';

const adminLoginLimiter = new SlidingWindowRateLimiter();
const adminMfaLimiter = new SlidingWindowRateLimiter();
const VALID_ROLES: RoleName[] = [
  'super_admin',
  'admin',
  'manager',
  'operator',
  'support',
  'developer',
  'user',
  'read_only',
];
const VALID_STATUSES: AccountStatus[] = ['active', 'pending', 'suspended', 'blocked', 'deleted'];

async function resolveAdminMfaTarget(
  req: AuthedRequest
): Promise<
  | { ok: true; user: UserInternal; enrollmentRecord: NonNullable<typeof store.state.mfaEnrollmentTokens>[number] | null }
  | { ok: false; status: number; error: string }
> {
  const rawToken = typeof req.body?.enrollmentToken === 'string' ? req.body.enrollmentToken.trim() : '';
  if (rawToken) {
    store.state.mfaEnrollmentTokens ??= [];
    const tokenHash = hashToken(rawToken);
    const now = Date.now();
    const rec = store.state.mfaEnrollmentTokens.find(
      (t) =>
        t.scope === 'admin' &&
        t.tokenHash === tokenHash &&
        !t.usedAt &&
        t.failedAttempts < 5 &&
        Date.parse(t.expiresAt) > now
    );
    if (!rec) {
      return { ok: false, status: 401, error: 'Sessão de configuração 2FA inválida ou expirada. Inicie sessão novamente.' };
    }
    const user = store.state.users.find((u) => u.id === rec.userId && isAdminRole(u.role) && u.status === 'active');
    if (!user) {
      return { ok: false, status: 401, error: 'Conta administrativa indisponível para configuração 2FA.' };
    }
    return { ok: true, user, enrollmentRecord: rec };
  }
  const resolved = resolveSession(req, 'admin');
  if (!resolved) {
    return { ok: false, status: 401, error: 'Autenticação administrativa ou token de configuração 2FA obrigatório.' };
  }
  return { ok: true, user: resolved.user, enrollmentRecord: null };
}

function verifyBootstrapSecret(provided: unknown): boolean {
  const expected = process.env['APIGRADE_ADMIN_BOOTSTRAP_SECRET'] ?? '';
  if (expected.length < 32 || typeof provided !== 'string') return false;
  const expectedBytes = Buffer.from(expected, 'utf8');
  const providedBytes = Buffer.from(provided, 'utf8');
  return expectedBytes.length === providedBytes.length && crypto.timingSafeEqual(expectedBytes, providedBytes);
}

function requirePerm(permission: Permission) {
  return (req: AuthedRequest, res: Response, next: NextFunction): void => {
    const user = req.currentUser;
    if (!user || !hasPermission(user.role, permission, user.adminPermissions)) {
      res.status(403).json({ error: 'Permissões insuficientes para esta operação administrativa.' });
      return;
    }
    next();
  };
}

export function registerAdminRoutes(app: Express): void {
  // Check if first-run Super Admin bootstrap is required
  app.get('/api/admin/bootstrap-status', (_req, res) => {
    const hasSuperAdmin = store.hasSuperAdmin();
    res.json({
      needsBootstrap: !hasSuperAdmin,
      platformName: store.state.settings.platformName,
    });
  });

  // Generate temporary TOTP secret + QR code for first-run Super Admin bootstrap (only works when NO Super Admin exists)
  app.post('/api/admin/bootstrap/totp-init', verifyCsrf, async (req, res) => {
    if ((process.env['APIGRADE_ADMIN_BOOTSTRAP_SECRET'] ?? '').length < 32) { res.status(503).json({ error: 'Configure APIGRADE_ADMIN_BOOTSTRAP_SECRET (mínimo 32 caracteres) no servidor antes do primeiro bootstrap.' }); return; }
    if (!verifyBootstrapSecret(req.body?.bootstrapSecret)) { res.status(403).json({ error: 'Segredo de bootstrap administrativo inválido.' }); return; }
    if (store.hasSuperAdmin()) {
      res.status(403).json({ error: 'Bootstrap administrativo já concluído e bloqueado.' });
      return;
    }
    const email = String(req.body?.email ?? 'admin@apigrade.com').trim().toLowerCase();
    const secret = generateTotpSecret();
    const otpauthUrl = buildTotpUri(secret, email, 'ApiGrade Admin');
    const qrCodeDataUrl = await QRCode.toDataURL(otpauthUrl, { width: 220, margin: 1 });
    const payload: Record<string, unknown> = {
      secret,
      otpauthUrl,
      qrCodeDataUrl,
    };
    if (process.env['NODE_ENV'] !== 'production') {
      payload.currentCodePreview = generateTotpCode(secret);
    }
    res.json(payload);
  });

  // One-time atomic Super Admin bootstrap (locked permanently once claimed)
  app.post('/api/admin/bootstrap', verifyCsrf, async (req, res) => {
    if ((process.env['APIGRADE_ADMIN_BOOTSTRAP_SECRET'] ?? '').length < 32) { res.status(503).json({ error: 'Configure APIGRADE_ADMIN_BOOTSTRAP_SECRET (mínimo 32 caracteres) no servidor antes do primeiro bootstrap.' }); return; }
    if (!verifyBootstrapSecret(req.body?.bootstrapSecret)) { res.status(403).json({ error: 'Segredo de bootstrap administrativo inválido.' }); return; }
    if (store.hasSuperAdmin()) {
      res.status(403).json({ error: 'O Super Admin já foi configurado. Esta rota está permanentemente bloqueada.' });
      return;
    }

    const fullName = String(req.body?.fullName ?? '').trim();
    const email = String(req.body?.email ?? '').trim().toLowerCase();
    const password = String(req.body?.password ?? '');
    const totpSecret = String(req.body?.totpSecret ?? '').trim().toUpperCase();
    const totpCode = String(req.body?.totpCode ?? '').trim();

    if (fullName.length < 2 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      res.status(400).json({ error: 'Introduza nome e e-mail válidos para o Super Admin.' });
      return;
    }
    const pwdCheck = validatePasswordStrength(password);
    if (!pwdCheck.valid) {
      res.status(400).json({ error: pwdCheck.reason });
      return;
    }
    if (!totpSecret || !verifyTotpCode(totpSecret, totpCode)) {
      res.status(400).json({
        error: '2FA obrigatório para Super Admin: valide o código TOTP de 6 dígitos antes de concluir.',
      });
      return;
    }

    const enterprise = store.state.plans.find((p) => p.id === 'enterprise') ?? DEFAULT_PLANS[2];
    const now = new Date().toISOString();
    const adminUser: UserInternal = {
      id: `adm_${crypto.randomBytes(8).toString('hex')}`,
      fullName,
      email,
      passwordHash: hashPassword(password),
      avatarUrl: null,
      role: 'super_admin',
      status: 'active',
      emailVerified: true,
      twoFactorEnabled: true,
      twoFactorSecretEncrypted: encryptSecret(totpSecret),
      planId: enterprise.id,
      quotas: {
        maxPrimaryApis: enterprise.maxPrimaryApis,
        maxSecondaryPerPrimary: enterprise.maxSecondaryPerPrimary,
        maxWebhooks: enterprise.maxWebhooks,
        maxEventsPerMonth: enterprise.maxEventsPerMonth,
        maxRequestsPerMonth: enterprise.maxRequestsPerMonth,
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
      lastLoginAt: now,
      lastActivityAt: now,
    };

    const recovery = generateRecoveryCodes(10);
    adminUser.twoFactorRecoveryCodeHashes = recovery.hashes;

    store.state.users.push(adminUser);
    createSessionForUser(req, res, adminUser, 'admin');
    store.addAudit({
      actorId: adminUser.id,
      actorEmail: adminUser.email,
      actorRole: 'super_admin',
      scope: 'admin',
      action: 'admin.bootstrap_completed',
      targetType: 'user',
      targetId: adminUser.id,
      metadata: { twoFactorEnforced: true, recoveryCodesGenerated: recovery.codes.length },
      ipAddress: getClientIp(req),
    });

    await store.flush();
    res.status(201).json({ admin: store.toPublicUser(adminUser), recoveryCodes: recovery.codes });
  });

  // Independent Admin Login (strictly separate session cookie, mandatory 2FA for super_admin)
  app.post('/api/admin/login', verifyCsrf, async (req, res) => {
    const ip = getClientIp(req);
    const email = String(req.body?.email ?? '').trim().toLowerCase();
    const password = String(req.body?.password ?? '');
    const totpCode = String(req.body?.totpCode ?? '').trim();

    const rate = adminLoginLimiter.check(`admin_login:${ip}:${email}`, 10, 60_000);
    if (!rate.allowed) {
      res.status(429).json({ error: `Demasiadas tentativas administrativas. Aguarde ${rate.retryAfterSec}s.` });
      return;
    }

    const user = store.state.users.find(
      (u) => u.email === email && isAdminRole(u.role) && u.status !== 'deleted'
    );

    const recordAttempt = (success: boolean, reason: string) => {
      store.state.loginAttempts.unshift({
        id: `att_${crypto.randomBytes(6).toString('hex')}`,
        email,
        ipAddress: ip,
        scope: 'admin',
        success,
        reason,
        createdAt: new Date().toISOString(),
      });
      if (store.state.loginAttempts.length > 300) store.state.loginAttempts.length = 300;
      store.save();
    };

    if (!user || !verifyPassword(password, user.passwordHash)) {
      if (user) {
        user.failedLoginCount += 1;
        if (user.failedLoginCount >= 5) {
          user.lockedUntil = new Date(Date.now() + 15 * 60_000).toISOString();
          user.failedLoginCount = 0;
        }
      }
      recordAttempt(false, 'Credenciais administrativas inválidas');
      res.status(401).json({ error: 'Credenciais administrativas inválidas.' });
      return;
    }

    if (user.lockedUntil && Date.parse(user.lockedUntil) > Date.now()) {
      recordAttempt(false, 'Conta administrativa bloqueada');
      res.status(423).json({ error: 'Conta administrativa temporariamente bloqueada.' });
      return;
    }

    if (user.status !== 'active') {
      recordAttempt(false, `Conta ${user.status}`);
      res.status(403).json({ error: 'Conta administrativa inactiva.' });
      return;
    }

    if (user.role === 'super_admin' && !user.twoFactorEnabled && process.env['NODE_ENV'] === 'production') {
      // Never bypass mandatory 2FA in production: issue a short-lived single-purpose enrollment token (NO admin cookie!)
      store.state.mfaEnrollmentTokens ??= [];
      const nowMs = Date.now();
      store.state.mfaEnrollmentTokens = store.state.mfaEnrollmentTokens.filter(
        (t) => !(t.userId === user.id && t.scope === 'admin') && Date.parse(t.expiresAt) > nowMs
      );
      const rawEnrollmentToken = generateOpaqueToken(32);
      store.state.mfaEnrollmentTokens.unshift({
        tokenHash: hashToken(rawEnrollmentToken),
        userId: user.id,
        scope: 'admin',
        failedAttempts: 0,
        expiresAt: new Date(nowMs + 10 * 60_000).toISOString(),
        usedAt: null,
        createdAt: new Date(nowMs).toISOString(),
      });
      user.failedLoginCount = 0;
      user.lockedUntil = null;
      recordAttempt(false, 'Configuração 2FA obrigatória iniciada para Super Admin');
      store.addAudit({
        actorId: user.id,
        actorEmail: user.email,
        actorRole: user.role,
        scope: 'security',
        action: 'admin.2fa_enrollment_required',
        targetType: 'user',
        targetId: user.id,
        metadata: {},
        ipAddress: ip,
      });
      await store.flush();
      res.status(200).json({
        requires2faSetup: true,
        enrollmentToken: rawEnrollmentToken,
        message:
          '2FA obrigatório para Super Admin em produção. Configure agora a sua app autenticadora (Google ou Microsoft Authenticator) para aceder ao painel.',
      });
      return;
    }

    if (user.twoFactorEnabled && user.twoFactorSecretEncrypted) {
      const recoveryCodeInput = String(req.body?.recoveryCode ?? '').trim();
      const isTotpFormat = /^\d{6}$/.test(totpCode);
      const candidateRecovery = recoveryCodeInput || (totpCode && !isTotpFormat ? totpCode : '');

      if (!totpCode && !candidateRecovery) {
        res.json({
          requires2fa: true,
          recoveryCodesAvailable: (user.twoFactorRecoveryCodeHashes ?? []).length > 0,
          message: 'Código 2FA ou código de recuperação obrigatório para acesso administrativo.',
        });
        return;
      }

      if (candidateRecovery) {
        const consumed = consumeRecoveryCode(candidateRecovery, user.twoFactorRecoveryCodeHashes ?? []);
        if (!consumed.matched) {
          recordAttempt(false, 'Código de recuperação 2FA administrativo inválido');
          await store.flush();
          res.status(401).json({ error: 'Código de recuperação 2FA inválido ou já utilizado.' });
          return;
        }
        user.twoFactorRecoveryCodeHashes = consumed.remainingHashes;
        store.addAudit({
          actorId: user.id,
          actorEmail: user.email,
          actorRole: user.role,
          scope: 'security',
          action: 'admin.2fa_recovery_code_used',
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
            error: 'Segredo 2FA administrativo indisponível sob a chave de encriptação actual.',
          });
          return;
        }
        if (!verifyTotpCode(secret, totpCode)) {
          recordAttempt(false, 'Código 2FA administrativo inválido');
          await store.flush();
          res.status(401).json({ error: 'Código 2FA inválido.' });
          return;
        }
      }
    }

    user.failedLoginCount = 0;
    user.lockedUntil = null;
    recordAttempt(true, 'Login administrativo bem-sucedido');
    createSessionForUser(req, res, user, 'admin');

    store.addAudit({
      actorId: user.id,
      actorEmail: user.email,
      actorRole: user.role,
      scope: 'admin',
      action: 'admin.login',
      targetType: 'session',
      targetId: user.id,
      metadata: { twoFactorEnabled: user.twoFactorEnabled },
      ipAddress: ip,
    });

    await store.flush();
    res.json({ admin: store.toPublicUser(user) });
  });

  // Admin 2FA Enrollment & Recovery Codes (works both with enrollmentToken for locked Super Admin AND authenticated admin)
  app.post('/api/admin/2fa/setup-init', verifyCsrf, async (req: AuthedRequest, res) => {
    const ip = getClientIp(req);
    const rate = adminMfaLimiter.check(`admin_mfa_init:${ip}`, 15, 60_000);
    if (!rate.allowed) {
      res.status(429).json({ error: `Demasiados pedidos. Aguarde ${rate.retryAfterSec}s.` });
      return;
    }
    const target = await resolveAdminMfaTarget(req);
    if (!target.ok) {
      res.status(target.status).json({ error: target.error });
      return;
    }
    const { user } = target;
    // Prevent hijacking an already-enabled 2FA account through an enrollment token
    if (target.enrollmentRecord && user.twoFactorEnabled) {
      target.enrollmentRecord.usedAt = new Date().toISOString();
      await store.flush();
      res.status(403).json({ error: '2FA já está activo para esta conta.' });
      return;
    }

    const secret = generateTotpSecret();
    user.twoFactorPendingSecretEncrypted = encryptSecret(secret);
    const otpauthUrl = buildTotpUri(secret, user.email, 'ApiGrade Admin');
    const qrCodeDataUrl = await QRCode.toDataURL(otpauthUrl, { width: 220, margin: 1 });
    await store.flush();

    const payload: Record<string, unknown> = {
      secret,
      otpauthUrl,
      qrCodeDataUrl,
    };
    if (process.env['NODE_ENV'] !== 'production') {
      payload.currentCodePreview = generateTotpCode(secret);
    }
    res.json(payload);
  });

  app.post('/api/admin/2fa/setup-confirm', verifyCsrf, async (req: AuthedRequest, res) => {
    const ip = getClientIp(req);
    const rate = adminMfaLimiter.check(`admin_mfa_confirm:${ip}`, 15, 60_000);
    if (!rate.allowed) {
      res.status(429).json({ error: `Demasiadas tentativas. Aguarde ${rate.retryAfterSec}s.` });
      return;
    }
    const target = await resolveAdminMfaTarget(req);
    if (!target.ok) {
      res.status(target.status).json({ error: target.error });
      return;
    }
    const { user, enrollmentRecord } = target;
    if (enrollmentRecord && user.twoFactorEnabled) {
      enrollmentRecord.usedAt = new Date().toISOString();
      await store.flush();
      res.status(403).json({ error: '2FA já está activo para esta conta.' });
      return;
    }
    if (!user.twoFactorPendingSecretEncrypted) {
      res.status(400).json({ error: 'Inicie primeiro a configuração 2FA para gerar o QR Code.' });
      return;
    }
    let secret: string;
    try {
      secret = decryptSecret(user.twoFactorPendingSecretEncrypted);
    } catch {
      res.status(400).json({ error: 'Reinicie a configuração 2FA antes de confirmar.' });
      return;
    }
    const totpCode = String(req.body?.totpCode ?? req.body?.code ?? '').trim();
    if (!verifyTotpCode(secret, totpCode)) {
      if (enrollmentRecord) {
        enrollmentRecord.failedAttempts += 1;
        if (enrollmentRecord.failedAttempts >= 5) {
          enrollmentRecord.usedAt = new Date().toISOString();
        }
      }
      store.addAudit({
        actorId: user.id,
        actorEmail: user.email,
        actorRole: user.role,
        scope: 'security',
        action: 'admin.2fa_setup_failed',
        targetType: 'user',
        targetId: user.id,
        metadata: { attempts: enrollmentRecord?.failedAttempts ?? 1 },
        ipAddress: ip,
      });
      await store.flush();
      res.status(400).json({ error: 'Código TOTP inválido. Verifique a hora do dispositivo e tente novamente.' });
      return;
    }

    const recovery = generateRecoveryCodes(10);
    user.twoFactorSecretEncrypted = encryptSecret(secret);
    user.twoFactorPendingSecretEncrypted = null;
    user.twoFactorEnabled = true;
    user.twoFactorRecoveryCodeHashes = recovery.hashes;
    user.failedLoginCount = 0;
    user.lockedUntil = null;

    if (enrollmentRecord) {
      enrollmentRecord.usedAt = new Date().toISOString();
      // Invalidate any other pending enrollment tokens for this user
      for (const t of store.state.mfaEnrollmentTokens ?? []) {
        if (t.userId === user.id && !t.usedAt) t.usedAt = new Date().toISOString();
      }
      createSessionForUser(req, res, user, 'admin');
    }

    store.addAudit({
      actorId: user.id,
      actorEmail: user.email,
      actorRole: user.role,
      scope: 'security',
      action: 'admin.2fa_enabled',
      targetType: 'user',
      targetId: user.id,
      metadata: { viaEnrollmentToken: Boolean(enrollmentRecord), recoveryCodesGenerated: recovery.codes.length },
      ipAddress: ip,
    });
    await store.flush();

    void sendTransactionalEmail({
      to: user.email,
      subject: 'ApiGrade — Autenticação 2FA activada na conta administrativa',
      text: 'A autenticação de dois factores (2FA) foi activada na sua conta administrativa ApiGrade. Guarde os seus códigos de recuperação num local seguro.',
    });

    res.json({
      admin: store.toPublicUser(user),
      recoveryCodes: recovery.codes,
      message: 'Autenticação 2FA activada com sucesso. Guarde os 10 códigos de recuperação em local seguro.',
    });
  });

  app.get('/api/admin/2fa/status', requireAdminAuth, (req: AuthedRequest, res) => {
    const user = req.currentUser!;
    res.json({
      twoFactorEnabled: user.twoFactorEnabled,
      recoveryCodesRemaining: (user.twoFactorRecoveryCodeHashes ?? []).length,
      requiredForRole: user.role === 'super_admin' && process.env['NODE_ENV'] === 'production',
    });
  });

  app.post('/api/admin/2fa/recovery-codes/regenerate', verifyCsrf, requireAdminAuth, async (req: AuthedRequest, res) => {
    const user = req.currentUser!;
    if (!user.twoFactorEnabled || !user.twoFactorSecretEncrypted) {
      res.status(400).json({ error: 'Active primeiro a autenticação 2FA.' });
      return;
    }
    const totpCode = String(req.body?.totpCode ?? req.body?.code ?? '').trim();
    let secret: string;
    try {
      secret = decryptSecret(user.twoFactorSecretEncrypted);
    } catch {
      res.status(503).json({ error: 'Segredo 2FA indisponível sob a chave de encriptação actual.' });
      return;
    }
    if (!verifyTotpCode(secret, totpCode)) {
      res.status(400).json({ error: 'Código TOTP inválido para regenerar códigos de recuperação.' });
      return;
    }
    const recovery = generateRecoveryCodes(10);
    user.twoFactorRecoveryCodeHashes = recovery.hashes;
    store.addAudit({
      actorId: user.id,
      actorEmail: user.email,
      actorRole: user.role,
      scope: 'security',
      action: 'admin.2fa_recovery_codes_regenerated',
      targetType: 'user',
      targetId: user.id,
      metadata: { count: recovery.codes.length },
      ipAddress: getClientIp(req),
    });
    await store.flush();
    res.json({
      recoveryCodes: recovery.codes,
      recoveryCodesRemaining: recovery.codes.length,
      message: 'Novos códigos de recuperação gerados. Os códigos anteriores deixaram de ser válidos.',
    });
  });

  app.post('/api/admin/logout', verifyCsrf, async (req, res) => {
    const rawToken = req.cookies?.[ADMIN_COOKIE_NAME];
    if (typeof rawToken === 'string' && rawToken) {
      const tokenHash = hashToken(rawToken);
      const session = store.state.sessions.find((s) => s.scope === 'admin' && s.tokenHash === tokenHash);
      if (session) {
        session.revokedAt = new Date().toISOString();
        store.save();
      }
    }
    await store.flush();
    clearSessionCookie(req, res, ADMIN_COOKIE_NAME);
    res.json({ ok: true });
  });

  app.get('/api/admin/me', async (req, res) => {
    let resolved = resolveSession(req, 'admin');
    if (!resolved && typeof req.cookies?.[ADMIN_COOKIE_NAME] === 'string' && req.cookies[ADMIN_COOKIE_NAME]) {
      const updated = await store.syncFromPostgresIfNewer();
      if (updated) {
        resolved = resolveSession(req, 'admin');
      }
    }
    if (!resolved) {
      res.json({ authenticated: false, admin: null });
      return;
    }
    res.json({ authenticated: true, admin: store.toPublicUser(resolved.user) });
  });

  const PRIVILEGED_PERMISSIONS: Permission[] = [
    'admin:manage_roles',
    'admin:manage_staff',
    'admin:manage_settings',
  ];

  const countActiveSuperAdmins = (): number =>
    store.state.users.filter((u) => u.role === 'super_admin' && u.status === 'active').length;

  const getRetentionPolicy = () => {
    const s = store.state.settings;
    return {
      retentionRequestLogsDays: s.retentionRequestLogsDays ?? 30,
      retentionDeliveryLogsDays: s.retentionDeliveryLogsDays ?? 30,
      retentionInboundAttemptsDays: s.retentionInboundAttemptsDays ?? 14,
      retentionNotificationsDays: s.retentionNotificationsDays ?? 60,
      retentionMetricsDays: s.retentionMetricsDays ?? 90,
      retentionAuditLogsDays: Math.max(30, s.retentionAuditLogsDays ?? 180),
    };
  };

  const computeRetentionCandidates = (policy: ReturnType<typeof getRetentionPolicy>) => {
    const nowMs = Date.now();
    const isOlder = (iso: string | undefined | null, days: number): boolean => {
      if (!iso) return false;
      const t = new Date(iso).getTime();
      return Number.isFinite(t) && nowMs - t > days * 86_400_000;
    };
    const requestLogs = store.state.requestLogs.filter((r) => isOlder(r.createdAt, policy.retentionRequestLogsDays)).length;
    const deliveryLogs = store.state.deliveryLogs.filter((d) => isOlder(d.createdAt, policy.retentionDeliveryLogsDays)).length;
    const inboundList = store.state.inboundWebhookAttempts ?? [];
    const inboundAttempts = inboundList.filter((a) => isOlder(a.createdAt, policy.retentionInboundAttemptsDays)).length;
    const notifications = store.state.notifications.filter((n) => isOlder(n.createdAt, policy.retentionNotificationsDays)).length;
    const pageViews = store.state.pageViews.filter((v) => isOlder(v.createdAt, policy.retentionMetricsDays)).length;
    const auditLogs = store.state.auditLogs.filter((a) => isOlder(a.createdAt, policy.retentionAuditLogsDays)).length;
    return {
      requestLogs,
      deliveryLogs,
      inboundAttempts,
      notifications,
      pageViews,
      auditLogs,
      totalRemovable: requestLogs + deliveryLogs + inboundAttempts + notifications + pageViews + auditLogs,
    };
  };

  // Global Platform Overview with strictly separated REAL measurements (never mixes retries or rejected requests into billable events)
  app.get('/api/admin/overview', requireAdminAuth, requirePerm('admin:read_overview'), (_req, res) => {
    const nowMs = Date.now();
    const onlineWindowMs = 15 * 60_000;
    const nonDeletedUsers = store.state.users.filter((u) => u.status !== 'deleted');
    const customerAccounts = nonDeletedUsers.filter((u) => !u.isStaff && !isAdminRole(u.role));
    const staffAccounts = nonDeletedUsers.filter((u) => (Boolean(u.isStaff) || isAdminRole(u.role)) && u.role !== 'super_admin');
    const superAdminAccounts = nonDeletedUsers.filter((u) => u.role === 'super_admin');
    const activeUsers = nonDeletedUsers.filter((u) => u.status === 'active').length;
    const totalUsers = nonDeletedUsers.length;
    const onlineLast15m = nonDeletedUsers.filter((u) => {
      const t = u.lastActivityAt ? new Date(u.lastActivityAt).getTime() : 0;
      return Number.isFinite(t) && nowMs - t <= onlineWindowMs;
    }).length;

    // Inbound events received (strictly distinct from outbound deliveries and retries)
    const inboundList = store.state.inboundWebhookAttempts ?? [];
    const receivedTotal = inboundList.length;
    const receivedAccepted = inboundList.filter((a) => a.outcome === 'accepted').length;
    const receivedDeduplicated = inboundList.filter((a) => a.outcome === 'deduplicated').length;
    const receivedRejected = inboundList.filter((a) => a.outcome === 'rejected').length;

    // Outbound deliveries vs retry attempts
    const uniqueDeliveries = store.state.deliveryLogs.length;
    const deliveredOk = store.state.deliveryLogs.filter((d) => d.status === 'delivered').length;
    const failedDeliveries = store.state.deliveryLogs.filter((d) => d.status !== 'delivered').length;
    const deadLetters = store.state.deliveryLogs.filter((d) => d.status === 'dead_letter').length;
    const retryAttemptsTotal = store.state.deliveryLogs.reduce(
      (sum, d) => sum + Math.max(0, (d.attempts || 1) - 1),
      0
    );
    const pendingRetryJobs = store.state.retryJobs.filter((j) => j.status === 'pending' || j.status === 'processing').length;

    // APIs & Webhooks separated by origin
    const primaryManaged = store.state.primaryApis.filter((p) => p.isManaged).length;
    const primaryExternal = store.state.primaryApis.filter((p) => !p.isManaged).length;
    const webhooksPrincipal = store.state.webhooks.filter((w) => !w.parentWebhookId).length;
    const webhooksVariants = store.state.webhooks.filter((w) => Boolean(w.parentWebhookId)).length;

    const totalPrimaryApis = store.state.primaryApis.length;
    const totalSecondaryApis = store.state.secondaryApis.length;
    const totalWebhooks = store.state.webhooks.length;
    const totalRequests = store.state.requestLogs.length;
    const suspiciousLogins = store.state.loginAttempts.filter((a) => !a.success).slice(0, 20);
    const totalRevenueEur = store.state.invoices
      .filter((i) => i.status === 'paid')
      .reduce((sum, i) => sum + i.amountEur, 0);

    const retentionPolicy = getRetentionPolicy();
    const retentionPreview = computeRetentionCandidates(retentionPolicy);

    res.json({
      stats: {
        totalUsers,
        activeUsers,
        totalPrimaryApis,
        totalSecondaryApis,
        totalWebhooks,
        totalRequests,
        totalDeliveries: uniqueDeliveries,
        failedDeliveries,
        deadLetters,
        totalRevenueEur,
        openSupportTickets: store.state.supportTickets.filter((t) => t.status !== 'resolved').length,
      },
      breakdown: {
        users: {
          totalAccounts: totalUsers,
          customers: customerAccounts.length,
          staff: staffAccounts.length,
          superAdmins: superAdminAccounts.length,
          activeAccounts: activeUsers,
          onlineLast15m,
        },
        companies: {
          // Accounts explicitly structured as companies/organizations (tracked without inventing fake data)
          totalOrganizations: 0,
          note: 'Contas empresariais/organizações serão contabilizadas à medida que forem criadas.',
        },
        events: {
          receivedTotal,
          receivedAccepted,
          receivedDeduplicated,
          receivedRejected,
        },
        deliveries: {
          uniqueDeliveries,
          deliveredOk,
          failedDeliveries,
          deadLetters,
          retryAttemptsTotal,
          pendingRetryJobs,
        },
        apis: {
          primaryManaged,
          primaryExternal,
          secondaryCopies: totalSecondaryApis,
          webhooksPrincipal,
          webhooksVariants,
          proxyRequests: totalRequests,
        },
        storageRows: {
          requestLogs: store.state.requestLogs.length,
          deliveryLogs: store.state.deliveryLogs.length,
          inboundAttempts: inboundList.length,
          notifications: store.state.notifications.length,
          pageViews: store.state.pageViews.length,
          auditLogs: store.state.auditLogs.length,
        },
        retentionPolicy,
        retentionPreview,
      },
      suspiciousLogins,
      settings: store.state.settings,
    });
  });

  // User Management (Never exposes password hashes or primary API secrets!)
  app.get('/api/admin/users', requireAdminAuth, requirePerm('admin:read_users'), (req, res) => {
    const q = String(req.query.q ?? '').trim().toLowerCase();
    const users = store.state.users
      .filter((u) => u.status !== 'deleted')
      .filter((u) => {
        if (!q) return true;
        return (
          u.fullName.toLowerCase().includes(q) ||
          u.email.toLowerCase().includes(q) ||
          u.id.toLowerCase().includes(q)
        );
      })
      .map((u) => ({
        ...store.toPublicUser(u),
        usage: {
          primaryApis: store.state.primaryApis.filter((p) => p.ownerId === u.id).length,
          secondaryApis: store.state.secondaryApis.filter((s) => s.ownerId === u.id).length,
          webhooks: store.state.webhooks.filter((w) => w.ownerId === u.id).length,
          requests: store.state.requestLogs.filter((r) => r.ownerId === u.id).length,
        },
      }));
    res.json({ users });
  });

  app.patch(
    '/api/admin/users/:id/status',
    verifyCsrf,
    requireAdminAuth,
    requirePerm('admin:manage_users'),
    async (req: AuthedRequest, res) => {
      const actor = req.currentUser!;
      const target = store.state.users.find((u) => u.id === req.params.id);
      if (!target) {
        res.status(404).json({ error: 'Utilizador não encontrado.' });
        return;
      }
      if (target.id === actor.id) {
        res.status(400).json({ error: 'Não pode alterar o estado da sua própria conta administrativa.' });
        return;
      }
      if (target.role === 'super_admin' && actor.role !== 'super_admin') {
        res.status(403).json({ error: 'Apenas um Super Admin pode gerir outro Super Admin.' });
        return;
      }
      const nextStatus = req.body?.status as AccountStatus;
      if (!VALID_STATUSES.includes(nextStatus)) {
        res.status(400).json({ error: 'Estado de conta inválido.' });
        return;
      }
      if (target.role === 'super_admin' && target.status === 'active' && nextStatus !== 'active' && countActiveSuperAdmins() <= 1) {
        res.status(400).json({ error: 'Operação bloqueada: não é possível desactivar o último Super Admin activo da plataforma.' });
        return;
      }
      const prevStatus = target.status;
      target.status = nextStatus;
      if (nextStatus === 'active') {
        target.lockedUntil = null;
        target.failedLoginCount = 0;
      }
      if (nextStatus === 'suspended' || nextStatus === 'blocked' || nextStatus === 'deleted') {
        for (const s of store.state.sessions) {
          if (s.userId === target.id && !s.revokedAt) s.revokedAt = new Date().toISOString();
        }
      }
      store.addAudit({
        actorId: actor.id,
        actorEmail: actor.email,
        actorRole: actor.role,
        scope: 'admin',
        action: 'admin.user_status_changed',
        targetType: 'user',
        targetId: target.id,
        metadata: { from: prevStatus, to: nextStatus, targetEmail: target.email },
        ipAddress: getClientIp(req),
      });
      await store.flush();
      res.json({ user: store.toPublicUser(target) });
    }
  );

  app.patch(
    '/api/admin/users/:id/role',
    verifyCsrf,
    requireAdminAuth,
    requirePerm('admin:manage_roles'),
    async (req: AuthedRequest, res) => {
      const actor = req.currentUser!;
      const target = store.state.users.find((u) => u.id === req.params.id);
      if (!target) {
        res.status(404).json({ error: 'Utilizador não encontrado.' });
        return;
      }
      if (target.id === actor.id) {
        res.status(400).json({ error: 'Não pode alterar o seu próprio nível de acesso.' });
        return;
      }
      const nextRole = req.body?.role as RoleName;
      if ((target.role === 'super_admin' || nextRole === 'super_admin') && actor.role !== 'super_admin') {
        res.status(403).json({ error: 'Apenas o Super Admin pode atribuir ou alterar o nível Super Admin.' });
        return;
      }
      if (!VALID_ROLES.includes(nextRole)) {
        res.status(400).json({ error: 'Nível de permissão RBAC inválido.' });
        return;
      }
      if (target.role === 'super_admin' && nextRole !== 'super_admin' && target.status === 'active' && countActiveSuperAdmins() <= 1) {
        res.status(400).json({ error: 'Operação bloqueada: não é possível rebaixar o último Super Admin activo.' });
        return;
      }
      const prevRole = target.role;
      target.role = nextRole;
      store.addAudit({
        actorId: actor.id,
        actorEmail: actor.email,
        actorRole: actor.role,
        scope: 'admin',
        action: 'admin.user_role_changed',
        targetType: 'user',
        targetId: target.id,
        metadata: { from: prevRole, to: nextRole, targetEmail: target.email },
        ipAddress: getClientIp(req),
      });
      await store.flush();
      res.json({ user: store.toPublicUser(target) });
    }
  );

  app.patch(
    '/api/admin/users/:id/quotas',
    verifyCsrf,
    requireAdminAuth,
    requirePerm('admin:manage_users'),
    async (req: AuthedRequest, res) => {
      const actor = req.currentUser!;
      const target = store.state.users.find((u) => u.id === req.params.id);
      if (!target) {
        res.status(404).json({ error: 'Utilizador não encontrado.' });
        return;
      }
      if (target.role === 'super_admin' && actor.role !== 'super_admin') {
        res.status(403).json({ error: 'Apenas o Super Admin pode alterar limites de uma conta Super Admin.' });
        return;
      }
      const q = req.body?.quotas ?? {};
      target.quotas = {
        maxPrimaryApis: Math.max(1, Number(q.maxPrimaryApis) || target.quotas.maxPrimaryApis),
        maxSecondaryPerPrimary: Math.max(1, Math.min(10, Number(q.maxSecondaryPerPrimary) || target.quotas.maxSecondaryPerPrimary)),
        maxWebhooks: Math.max(1, Number(q.maxWebhooks) || target.quotas.maxWebhooks),
        maxEventsPerMonth: Math.max(100, Number(q.maxEventsPerMonth) || target.quotas.maxEventsPerMonth),
        maxRequestsPerMonth: Math.max(100, Number(q.maxRequestsPerMonth) || target.quotas.maxRequestsPerMonth),
      };
      store.addAudit({
        actorId: actor.id,
        actorEmail: actor.email,
        actorRole: actor.role,
        scope: 'admin',
        action: 'admin.user_quotas_updated',
        targetType: 'user',
        targetId: target.id,
        metadata: { quotas: target.quotas },
        ipAddress: getClientIp(req),
      });
      await store.flush();
      res.json({ user: store.toPublicUser(target) });
    }
  );

  app.post(
    '/api/admin/users/:id/revoke-sessions',
    verifyCsrf,
    requireAdminAuth,
    requirePerm('admin:manage_users'),
    async (req: AuthedRequest, res) => {
      const actor = req.currentUser!;
      const target = store.state.users.find((u) => u.id === req.params.id);
      if (!target) {
        res.status(404).json({ error: 'Utilizador não encontrado.' });
        return;
      }
      if (target.role === 'super_admin' && actor.role !== 'super_admin') {
        res.status(403).json({ error: 'Operação bloqueada: apenas um Super Admin pode encerrar sessões de um Super Admin.' });
        return;
      }
      if (target.id === actor.id) {
        res.status(400).json({ error: 'Use Terminar Sessão para encerrar a sua própria sessão.' });
        return;
      }
      const now = new Date().toISOString();
      let revoked = 0;
      for (const s of store.state.sessions) {
        if (s.userId === target.id && !s.revokedAt) {
          s.revokedAt = now;
          revoked += 1;
        }
      }
      store.addAudit({
        actorId: actor.id,
        actorEmail: actor.email,
        actorRole: actor.role,
        scope: 'admin',
        action: 'admin.user_sessions_revoked',
        targetType: 'user',
        targetId: target.id,
        metadata: { revokedCount: revoked },
        ipAddress: getClientIp(req),
      });
      await store.flush();
      res.json({ revokedCount: revoked });
    }
  );

  // Platform Operations (All APIs, Webhooks, Deliveries — metadata only, zero credentials!)
  app.get('/api/admin/platform', requireAdminAuth, requirePerm('admin:read_platform'), (req, res) => {
    const origin = getBaseOrigin(req);
    const ownerMap = new Map(store.state.users.map((u) => [u.id, u.email]));
    res.json({
      primaryApis: store.state.primaryApis.map((p) => ({
        ...store.toPublicPrimaryApi(p, origin),
        ownerEmail: ownerMap.get(p.ownerId) ?? 'desconhecido',
      })),
      secondaryApis: store.state.secondaryApis.map((s) => ({
        ...store.toPublicSecondaryApi(s, origin),
        ownerEmail: ownerMap.get(s.ownerId) ?? 'desconhecido',
      })),
      webhooks: store.state.webhooks.map((w) => ({
        ...store.toPublicWebhook(w, origin),
        ownerEmail: ownerMap.get(w.ownerId) ?? 'desconhecido',
      })),
      deliveries: store.state.deliveryLogs.slice(0, 100),
      requestLogs: store.state.requestLogs.slice(0, 100),
      supportTickets: store.state.supportTickets,
    });
  });

  app.get('/api/admin/retry-jobs', requireAdminAuth, requirePerm('admin:read_platform'), (_req, res) => {
    const jobs = store.state.retryJobs ?? [];
    res.json({
      summary: {
        pending: jobs.filter((j) => j.status === 'pending').length,
        processing: jobs.filter((j) => j.status === 'processing').length,
        done: jobs.filter((j) => j.status === 'done').length,
        deadLetter: jobs.filter((j) => j.status === 'dead_letter').length,
      },
      jobs: jobs.slice(0, 100),
    });
  });

  app.post(
    '/api/admin/primary-apis/:id/toggle-suspend',
    verifyCsrf,
    requireAdminAuth,
    requirePerm('admin:suspend_integrations'),
    async (req: AuthedRequest, res) => {
      const actor = req.currentUser!;
      const api = store.state.primaryApis.find((p) => p.id === req.params.id);
      if (!api) {
        res.status(404).json({ error: 'Integração não encontrada.' });
        return;
      }
      api.status = api.status === 'active' ? 'suspended' : 'active';
      api.updatedAt = new Date().toISOString();
      store.addAudit({
        actorId: actor.id,
        actorEmail: actor.email,
        actorRole: actor.role,
        scope: 'admin',
        action: 'admin.integration_status_toggled',
        targetType: 'primary_api',
        targetId: api.id,
        metadata: { status: api.status, name: api.name },
        ipAddress: getClientIp(req),
      });
      await store.flush();
      res.json({ primaryApi: store.toPublicPrimaryApi(api, getBaseOrigin(req)) });
    }
  );

  app.post(
    '/api/admin/deliveries/:id/retry',
    verifyCsrf,
    requireAdminAuth,
    requirePerm('admin:suspend_integrations'),
    async (req: AuthedRequest, res) => {
      const result = await retryDeliveryManually(req.currentUser!.id, String(req.params.id), true);
      if (!result.ok) {
        res.status(400).json({ error: result.error });
        return;
      }
      await store.flush();
      res.json({ delivery: result.delivery });
    }
  );

  app.patch(
    '/api/admin/support-tickets/:id',
    verifyCsrf,
    requireAdminAuth,
    requirePerm('admin:manage_support'),
    async (req: AuthedRequest, res) => {
      const ticket = store.state.supportTickets.find((t) => t.id === req.params.id);
      if (!ticket) {
        res.status(404).json({ error: 'Ticket não encontrado.' });
        return;
      }
      if (['open', 'in_progress', 'resolved'].includes(req.body?.status)) {
        ticket.status = req.body.status;
      }
      if (typeof req.body?.adminReply === 'string') {
        ticket.adminReply = req.body.adminReply.trim().slice(0, 2000);
      }
      ticket.updatedAt = new Date().toISOString();
      store.save();
      await store.flush();
      res.json({ ticket });
    }
  );

  // Commercial Management (Plans, Promo Codes, Invoices)
  app.get('/api/admin/commercial', requireAdminAuth, requirePerm('admin:manage_billing'), (_req, res) => {
    res.json({
      plans: store.state.plans,
      promoCodes: store.state.promoCodes,
      invoices: store.state.invoices,
    });
  });

  app.post(
    '/api/admin/plans',
    verifyCsrf,
    requireAdminAuth,
    requirePerm('admin:manage_billing'),
    async (req: AuthedRequest, res) => {
      const actor = req.currentUser!;
      const name = String(req.body?.name ?? '').trim();
      if (name.length < 2) {
        res.status(400).json({ error: 'Nome do plano obrigatório.' });
        return;
      }
      const plan: PlanRecord = {
        id: String(req.body?.id ?? name.toLowerCase().replace(/[^a-z0-9]+/g, '_')).slice(0, 40),
        name: name.slice(0, 80),
        audience: String(req.body?.audience ?? 'Para equipas profissionais').trim().slice(0, 120),
        priceMonthlyEur: Math.max(0, Number(req.body?.priceMonthlyEur) || 0),
        maxPrimaryApis: Math.max(1, Number(req.body?.maxPrimaryApis) || 5),
        maxSecondaryPerPrimary: Math.max(1, Math.min(10, Number(req.body?.maxSecondaryPerPrimary) || 10)),
        maxWebhooks: Math.max(1, Number(req.body?.maxWebhooks) || 20),
        maxEventsPerMonth: Math.max(1000, Number(req.body?.maxEventsPerMonth) || 100_000),
        maxRequestsPerMonth: Math.max(1000, Number(req.body?.maxRequestsPerMonth) || 200_000),
        trialDays: Math.max(0, Number(req.body?.trialDays) || 0),
        active: true,
      };
      const existingIdx = store.state.plans.findIndex((p) => p.id === plan.id);
      if (existingIdx >= 0) {
        store.state.plans[existingIdx] = plan;
      } else {
        store.state.plans.push(plan);
      }
      store.addAudit({
        actorId: actor.id,
        actorEmail: actor.email,
        actorRole: actor.role,
        scope: 'admin',
        action: 'admin.plan_saved',
        targetType: 'plan',
        targetId: plan.id,
        metadata: { name: plan.name, priceMonthlyEur: plan.priceMonthlyEur },
        ipAddress: getClientIp(req),
      });
      await store.flush();
      res.status(201).json({ plan });
    }
  );

  app.post(
    '/api/admin/promo-codes',
    verifyCsrf,
    requireAdminAuth,
    requirePerm('admin:manage_billing'),
    async (req: AuthedRequest, res) => {
      const actor = req.currentUser!;
      const code = String(req.body?.code ?? '').trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '');
      const discountPercent = Math.max(1, Math.min(100, Number(req.body?.discountPercent) || 10));
      const maxUses = Math.max(1, Number(req.body?.maxUses) || 50);
      if (code.length < 3) {
        res.status(400).json({ error: 'Código promocional deve ter pelo menos 3 caracteres.' });
        return;
      }
      const promo: PromoCodeRecord = {
        id: `promo_${crypto.randomBytes(4).toString('hex')}`,
        code,
        discountPercent,
        maxUses,
        usesCount: 0,
        expiresAt: typeof req.body?.expiresAt === 'string' && req.body.expiresAt ? req.body.expiresAt : null,
        active: true,
        createdAt: new Date().toISOString(),
      };
      store.state.promoCodes.unshift(promo);
      store.addAudit({
        actorId: actor.id,
        actorEmail: actor.email,
        actorRole: actor.role,
        scope: 'admin',
        action: 'admin.promo_created',
        targetType: 'promo_code',
        targetId: promo.id,
        metadata: { code: promo.code, discountPercent },
        ipAddress: getClientIp(req),
      });
      await store.flush();
      res.status(201).json({ promo });
    }
  );

  // Audit & Security Logs
  app.get('/api/admin/audit-logs', requireAdminAuth, requirePerm('admin:read_audit'), (_req, res) => {
    res.json({
      auditLogs: store.state.auditLogs.slice(0, 200),
      loginAttempts: store.state.loginAttempts.slice(0, 100),
    });
  });

  // Platform Settings (Super Admin)
  app.get('/api/admin/settings', requireAdminAuth, requirePerm('admin:read_overview'), (_req, res) => {
    res.json({ settings: store.state.settings });
  });

  app.patch(
    '/api/admin/settings',
    verifyCsrf,
    requireAdminAuth,
    requirePerm('admin:manage_settings'),
    async (req: AuthedRequest, res) => {
      const actor = req.currentUser!;
      const s = store.state.settings;
      if (typeof req.body?.platformName === 'string' && req.body.platformName.trim()) {
        s.platformName = req.body.platformName.trim().slice(0, 60);
      }
      if (typeof req.body?.supportEmail === 'string' && req.body.supportEmail.includes('@')) {
        s.supportEmail = req.body.supportEmail.trim().slice(0, 120);
      }
      if (typeof req.body?.smtpFrom === 'string' && req.body.smtpFrom.includes('@')) {
        s.smtpFrom = req.body.smtpFrom.trim().slice(0, 120);
      }
      if (typeof req.body?.maintenanceMode === 'boolean') s.maintenanceMode = req.body.maintenanceMode;
      if (typeof req.body?.maxLoginAttempts === 'number') {
        s.maxLoginAttempts = Math.max(3, Math.min(20, req.body.maxLoginAttempts));
      }
      if (typeof req.body?.lockoutMinutes === 'number') {
        s.lockoutMinutes = Math.max(1, Math.min(120, req.body.lockoutMinutes));
      }
      if (typeof req.body?.defaultRateLimitPerMin === 'number') {
        s.defaultRateLimitPerMin = Math.max(10, Math.min(10_000, req.body.defaultRateLimitPerMin));
      }
      if (typeof req.body?.defaultWebhookRetries === 'number') {
        s.defaultWebhookRetries = Math.max(1, Math.min(10, req.body.defaultWebhookRetries));
      }
      if (typeof req.body?.webhookTimeoutMs === 'number') {
        s.webhookTimeoutMs = Math.max(2000, Math.min(30_000, req.body.webhookTimeoutMs));
      }
      if (typeof req.body?.enforceHttpsOutbound === 'boolean') {
        s.enforceHttpsOutbound = req.body.enforceHttpsOutbound;
      }
      if (typeof req.body?.notificationsEnabled === 'boolean') {
        s.notificationsEnabled = req.body.notificationsEnabled;
      }
      // Configurable retention policies to control DB storage & operational costs
      if (typeof req.body?.retentionRequestLogsDays === 'number') {
        s.retentionRequestLogsDays = Math.max(1, Math.min(365, Math.floor(req.body.retentionRequestLogsDays)));
      }
      if (typeof req.body?.retentionDeliveryLogsDays === 'number') {
        s.retentionDeliveryLogsDays = Math.max(3, Math.min(365, Math.floor(req.body.retentionDeliveryLogsDays)));
      }
      if (typeof req.body?.retentionInboundAttemptsDays === 'number') {
        s.retentionInboundAttemptsDays = Math.max(1, Math.min(180, Math.floor(req.body.retentionInboundAttemptsDays)));
      }
      if (typeof req.body?.retentionNotificationsDays === 'number') {
        s.retentionNotificationsDays = Math.max(7, Math.min(365, Math.floor(req.body.retentionNotificationsDays)));
      }
      if (typeof req.body?.retentionMetricsDays === 'number') {
        s.retentionMetricsDays = Math.max(7, Math.min(730, Math.floor(req.body.retentionMetricsDays)));
      }
      if (typeof req.body?.retentionAuditLogsDays === 'number') {
        s.retentionAuditLogsDays = Math.max(30, Math.min(1095, Math.floor(req.body.retentionAuditLogsDays)));
      }

      store.addAudit({
        actorId: actor.id,
        actorEmail: actor.email,
        actorRole: actor.role,
        scope: 'admin',
        action: 'admin.settings_updated',
        targetType: 'settings',
        targetId: 'global',
        metadata: {
          maintenanceMode: s.maintenanceMode,
          enforceHttpsOutbound: s.enforceHttpsOutbound,
          retention: getRetentionPolicy(),
        },
        ipAddress: getClientIp(req),
      });
      await store.flush();
      res.json({ settings: s });
    }
  );

  // Configurable Data Retention Preview (dry-run — never deletes anything)
  app.post(
    '/api/admin/retention/preview',
    verifyCsrf,
    requireAdminAuth,
    requirePerm('admin:read_overview'),
    (_req: AuthedRequest, res) => {
      const policy = getRetentionPolicy();
      const preview = computeRetentionCandidates(policy);
      res.json({ policy, preview });
    }
  );

  // Controlled Data Retention Cleanup (Super Admin ONLY + explicit confirmation)
  app.post(
    '/api/admin/retention/run',
    verifyCsrf,
    requireAdminAuth,
    requirePerm('admin:manage_settings'),
    async (req: AuthedRequest, res) => {
      const actor = req.currentUser!;
      if (actor.role !== 'super_admin') {
        res.status(403).json({
          error: 'Apenas o Super Admin pode executar a limpeza controlada de dados antigos.',
        });
        return;
      }
      if (req.body?.confirm !== true) {
        res.status(400).json({ error: 'Confirmação explícita obrigatória (confirm: true).' });
        return;
      }
      const policy = getRetentionPolicy();
      const nowMs = Date.now();
      const keepRecent = (iso: string | undefined | null, days: number): boolean => {
        if (!iso) return true;
        const t = new Date(iso).getTime();
        if (!Number.isFinite(t)) return true;
        return nowMs - t <= days * 86_400_000;
      };

      const beforeReq = store.state.requestLogs.length;
      store.state.requestLogs = store.state.requestLogs.filter((r) => keepRecent(r.createdAt, policy.retentionRequestLogsDays));
      const removedRequestLogs = beforeReq - store.state.requestLogs.length;

      const beforeDel = store.state.deliveryLogs.length;
      store.state.deliveryLogs = store.state.deliveryLogs.filter((d) => keepRecent(d.createdAt, policy.retentionDeliveryLogsDays));
      const removedDeliveryLogs = beforeDel - store.state.deliveryLogs.length;

      const inboundList = store.state.inboundWebhookAttempts ?? [];
      const beforeInb = inboundList.length;
      store.state.inboundWebhookAttempts = inboundList.filter((a) => keepRecent(a.createdAt, policy.retentionInboundAttemptsDays));
      const removedInboundAttempts = beforeInb - store.state.inboundWebhookAttempts.length;

      const beforeNotif = store.state.notifications.length;
      store.state.notifications = store.state.notifications.filter((n) => keepRecent(n.createdAt, policy.retentionNotificationsDays));
      const removedNotifications = beforeNotif - store.state.notifications.length;

      const beforePv = store.state.pageViews.length;
      store.state.pageViews = store.state.pageViews.filter((v) => keepRecent(v.createdAt, policy.retentionMetricsDays));
      const removedPageViews = beforePv - store.state.pageViews.length;

      const beforeAud = store.state.auditLogs.length;
      store.state.auditLogs = store.state.auditLogs.filter((a) => keepRecent(a.createdAt, policy.retentionAuditLogsDays));
      const removedAuditLogs = beforeAud - store.state.auditLogs.length;

      const removed = {
        requestLogs: removedRequestLogs,
        deliveryLogs: removedDeliveryLogs,
        inboundAttempts: removedInboundAttempts,
        notifications: removedNotifications,
        pageViews: removedPageViews,
        auditLogs: removedAuditLogs,
        totalRemoved:
          removedRequestLogs +
          removedDeliveryLogs +
          removedInboundAttempts +
          removedNotifications +
          removedPageViews +
          removedAuditLogs,
      };

      store.addAudit({
        actorId: actor.id,
        actorEmail: actor.email,
        actorRole: actor.role,
        scope: 'admin',
        action: 'admin.retention_cleanup_executed',
        targetType: 'system',
        targetId: 'retention',
        metadata: { policy, removed },
        ipAddress: getClientIp(req),
      });
      await store.flush();
      res.json({ ok: true, policy, removed });
    }
  );

  app.get(
    '/api/admin/persistence-status',
    requireAdminAuth,
    requirePerm('admin:read_overview'),
    (_req: AuthedRequest, res) => {
      res.json({ persistence: store.getPersistenceStatus() });
    }
  );

  app.get(
    '/api/admin/export-backup',
    requireAdminAuth,
    requirePerm('admin:manage_settings'),
    (req: AuthedRequest, res) => {
      const actor = req.currentUser!;
      const snapshot = store.exportStateSnapshot();
      const stamp = new Date().toISOString().replace(/[:.]/g, '-');

      store.addAudit({
        actorId: actor.id,
        actorEmail: actor.email,
        actorRole: actor.role,
        scope: 'admin',
        action: 'admin.backup_exported',
        targetType: 'system',
        targetId: 'state_snapshot',
        metadata: {
          sha256: snapshot.sha256,
          bytes: Buffer.byteLength(snapshot.json, 'utf8'),
          mode: store.getPersistenceStatus().mode,
        },
        ipAddress: getClientIp(req),
      });

      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="apigrade-backup-${stamp}.json"`);
      res.setHeader('X-Backup-SHA256', snapshot.sha256);
      res.setHeader('Cache-Control', 'no-store');
      res.send(snapshot.json);
    }
  );

  // Staff directory and per-person permissions. Only Super Admin receives admin:manage_staff by default.
  const allowedStaffRoles: RoleName[] = ['admin', 'manager', 'operator', 'support', 'developer'];
  const allowedPermissions: Permission[] = [
    'admin:read_overview','admin:read_users','admin:manage_users','admin:manage_roles',
    'admin:read_platform','admin:suspend_integrations','admin:manage_billing','admin:manage_settings',
    'admin:read_audit','admin:manage_staff','admin:manage_content','admin:manage_notifications',
    'admin:read_traffic','admin:manage_platform_data','admin:manage_commercial','admin:manage_support',
    'user:manage_own_apis','user:read_own_data'
  ];

  app.get('/api/admin/support-tickets', requireAdminAuth, requirePerm('admin:manage_support'), (_req, res) => res.json({ supportTickets: store.state.supportTickets }));

  app.get('/api/admin/staff', requireAdminAuth, requirePerm('admin:manage_staff'), (_req, res) => {
    const staff = store.state.users.filter(u => u.isStaff && u.status !== 'deleted').map(u => store.toPublicUser(u));
    res.json({ staff, permissions: allowedPermissions, roles: allowedStaffRoles });
  });

  app.post('/api/admin/staff', verifyCsrf, requireAdminAuth, requirePerm('admin:manage_staff'), async (req: AuthedRequest, res) => {
    const actor = req.currentUser!;
    const fullName = String(req.body?.fullName ?? '').trim();
    const email = String(req.body?.email ?? '').trim().toLowerCase();
    const password = String(req.body?.password ?? '');
    const role = req.body?.role as RoleName;
    const permissions: Permission[] = Array.isArray(req.body?.permissions) ? (req.body.permissions.filter((p: unknown) => typeof p === 'string' && allowedPermissions.includes(p as Permission)) as Permission[]) : [];
    if (fullName.length < 2 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || !allowedStaffRoles.includes(role)) {
      res.status(400).json({ error: 'Nome, e-mail ou função de funcionário inválidos.' }); return;
    }
    if (actor.role !== 'super_admin' && permissions.some((p) => PRIVILEGED_PERMISSIONS.includes(p))) {
      res.status(403).json({ error: 'Apenas o Super Admin pode conceder permissões de gestão de funções, equipa ou configurações globais.' });
      return;
    }
    const pwd = validatePasswordStrength(password);
    if (!pwd.valid) { res.status(400).json({ error: pwd.reason }); return; }
    if (store.state.users.some(u => u.email === email && u.status !== 'deleted')) {
      res.status(409).json({ error: 'Já existe uma conta com este e-mail.' }); return;
    }
    const plan = store.state.plans.find(p => p.id === 'enterprise') ?? DEFAULT_PLANS[2];
    const now = new Date().toISOString();
    const staff: UserInternal = {
      id: `stf_${crypto.randomBytes(8).toString('hex')}`, fullName, email, passwordHash: hashPassword(password),
      avatarUrl: null, role, adminPermissions: [...new Set(permissions)], isStaff: true, status: 'active',
      emailVerified: true, twoFactorEnabled: false, twoFactorSecretEncrypted: null, planId: plan.id,
      quotas: { maxPrimaryApis: 0, maxSecondaryPerPrimary: 0, maxWebhooks: 0, maxEventsPerMonth: 0, maxRequestsPerMonth: 0 },
      preferences: { emailAlerts: true, webhookFailureAlerts: true, timezone: 'Africa/Luanda' },
      firebaseUid: null, failedLoginCount: 0, lockedUntil: null, createdAt: now, lastLoginAt: null, lastActivityAt: now
    };
    store.state.users.push(staff);
    store.addAudit({ actorId: actor.id, actorEmail: actor.email, actorRole: actor.role, scope: 'admin', action: 'admin.staff_created', targetType: 'staff', targetId: staff.id, metadata: { email, role, permissions }, ipAddress: getClientIp(req) });
    await store.flush();
    res.status(201).json({ staff: store.toPublicUser(staff) });
  });

  app.patch('/api/admin/staff/:id/permissions', verifyCsrf, requireAdminAuth, requirePerm('admin:manage_staff'), async (req: AuthedRequest, res) => {
    const actor = req.currentUser!;
    const staff = store.state.users.find(u => u.id === req.params.id && u.isStaff);
    if (!staff) { res.status(404).json({ error: 'Funcionário não encontrado.' }); return; }
    if (staff.role === 'super_admin' && actor.role !== 'super_admin') {
      res.status(403).json({ error: 'Protecção Super Admin: apenas um Super Admin pode alterar permissões de um Super Admin.' }); return;
    }
    if (!Array.isArray(req.body?.permissions) || req.body.permissions.some((p: unknown) => typeof p !== 'string' || !allowedPermissions.includes(p as Permission))) {
      res.status(400).json({ error: 'Lista de permissões inválida.' }); return;
    }
    const nextPermissions = [...new Set(req.body.permissions as Permission[])];
    if (actor.role !== 'super_admin' && nextPermissions.some((p) => PRIVILEGED_PERMISSIONS.includes(p))) {
      res.status(403).json({ error: 'Protecção contra escalada de privilégios: apenas o Super Admin pode atribuir permissões críticas.' }); return;
    }
    staff.adminPermissions = nextPermissions;
    store.addAudit({ actorId: actor.id, actorEmail: actor.email, actorRole: actor.role, scope: 'admin', action: 'admin.staff_permissions_updated', targetType: 'staff', targetId: staff.id, metadata: { permissions: staff.adminPermissions }, ipAddress: getClientIp(req) });
    await store.flush();
    res.json({ staff: store.toPublicUser(staff) });
  });

  app.patch('/api/admin/staff/:id/status', verifyCsrf, requireAdminAuth, requirePerm('admin:manage_staff'), async (req: AuthedRequest, res) => {
    const actor = req.currentUser!;
    const staff = store.state.users.find(u => u.id === req.params.id && u.isStaff);
    if (!staff) { res.status(404).json({ error: 'Funcionário não encontrado.' }); return; }
    if (staff.id === actor.id) {
      res.status(400).json({ error: 'Não pode suspender ou remover a sua própria conta.' }); return;
    }
    if (staff.role === 'super_admin' && actor.role !== 'super_admin') {
      res.status(403).json({ error: 'Protecção Super Admin: apenas um Super Admin pode alterar o estado de um Super Admin.' }); return;
    }
    const status = req.body?.status as AccountStatus;
    if (!['active','suspended','blocked','deleted'].includes(status)) { res.status(400).json({ error: 'Estado inválido.' }); return; }
    if (staff.role === 'super_admin' && staff.status === 'active' && status !== 'active' && countActiveSuperAdmins() <= 1) {
      res.status(400).json({ error: 'Operação bloqueada: não é possível remover o último Super Admin activo.' }); return;
    }
    staff.status = status;
    if (status !== 'active') for (const session of store.state.sessions) if (session.userId === staff.id && !session.revokedAt) session.revokedAt = new Date().toISOString();
    store.addAudit({ actorId: actor.id, actorEmail: actor.email, actorRole: actor.role, scope: 'admin', action: 'admin.staff_status_updated', targetType: 'staff', targetId: staff.id, metadata: { status }, ipAddress: getClientIp(req) });
    await store.flush();
    res.json({ staff: store.toPublicUser(staff) });
  });

  // Notifications, announcements, popups, advertising and CTA messages.
  app.get('/api/admin/communications', requireAdminAuth, requirePerm('admin:manage_notifications'), (_req, res) => res.json({ notifications: store.state.notifications }));
  app.post('/api/admin/communications', verifyCsrf, requireAdminAuth, requirePerm('admin:manage_notifications'), async (req: AuthedRequest, res) => {
    const title = String(req.body?.title ?? '').trim().slice(0, 140);
    const message = String(req.body?.message ?? '').trim().slice(0, 5000);
    const kind = req.body?.kind;
    const actionUrl = typeof req.body?.actionUrl === 'string' && req.body.actionUrl.trim() ? req.body.actionUrl.trim() : null;
    if (actionUrl) { try { const parsed = new URL(actionUrl); if (!['http:','https:'].includes(parsed.protocol)) throw new Error('invalid'); } catch { res.status(400).json({ error: 'URL da CTA inválido.' }); return; } }
    if (!title || !message || !['notification','popup','announcement','advertisement','cta'].includes(kind)) { res.status(400).json({ error: 'Título, mensagem e tipo são obrigatórios.' }); return; }
    const item = { id: `msg_${crypto.randomBytes(8).toString('hex')}`, title, message, kind, audience: ['all','users','staff'].includes(req.body?.audience) ? req.body.audience : 'all', actionUrl, active: req.body?.active !== false, startsAt: typeof req.body?.startsAt === 'string' ? req.body.startsAt : null, endsAt: typeof req.body?.endsAt === 'string' ? req.body.endsAt : null, createdAt: new Date().toISOString() };
    store.state.notifications.unshift(item);
    store.addAudit({ actorId: req.currentUser!.id, actorEmail: req.currentUser!.email, actorRole: req.currentUser!.role, scope: 'admin', action: 'admin.communication_created', targetType: 'communication', targetId: item.id, metadata: { kind, audience: item.audience }, ipAddress: getClientIp(req) });
    await store.flush();
    res.status(201).json({ notification: item });
  });
  app.patch('/api/admin/communications/:id', verifyCsrf, requireAdminAuth, requirePerm('admin:manage_notifications'), async (req: AuthedRequest, res) => {
    const item = store.state.notifications.find(n => n.id === req.params.id);
    if (!item) { res.status(404).json({ error: 'Comunicação não encontrada.' }); return; }
    if (typeof req.body?.title === 'string') item.title = req.body.title.trim().slice(0,140);
    if (typeof req.body?.message === 'string') item.message = req.body.message.trim().slice(0,5000);
    if (typeof req.body?.active === 'boolean') item.active = req.body.active;
    if (typeof req.body?.actionUrl === 'string') { const candidate = req.body.actionUrl.trim(); if (candidate) { try { const parsed = new URL(candidate); if (!['http:','https:'].includes(parsed.protocol)) throw new Error('invalid'); item.actionUrl = parsed.toString(); } catch { res.status(400).json({ error: 'URL da CTA inválido.' }); return; } } else item.actionUrl = null; }
    if (['notification','popup','announcement','advertisement','cta'].includes(req.body?.kind)) item.kind = req.body.kind;
    if (['all','users','staff'].includes(req.body?.audience)) item.audience = req.body.audience;
    store.save();
    await store.flush();
    res.json({ notification: item });
  });
  app.delete('/api/admin/communications/:id', verifyCsrf, requireAdminAuth, requirePerm('admin:manage_notifications'), async (req: AuthedRequest, res) => {
    const index = store.state.notifications.findIndex(n => n.id === req.params.id);
    if (index < 0) { res.status(404).json({ error: 'Comunicação não encontrada.' }); return; }
    const [item] = store.state.notifications.splice(index,1);
    store.save();
    await store.flush();
    res.json({ deleted: true, id: item.id });
  });

  // CMS: public content is read-only to visitors; writes are permission-gated.
  app.get('/api/admin/content-pages', requireAdminAuth, requirePerm('admin:manage_content'), (_req, res) => res.json({ pages: store.state.contentPages }));
  app.post('/api/admin/content-pages', verifyCsrf, requireAdminAuth, requirePerm('admin:manage_content'), async (req: AuthedRequest, res) => {
    const path = String(req.body?.path ?? '').trim();
    const title = String(req.body?.title ?? '').trim();
    if (!path.startsWith('/') || path.includes('..') || !title) { res.status(400).json({ error: 'Caminho e título inválidos.' }); return; }
    const page = { id: `pg_${crypto.randomBytes(8).toString('hex')}`, path, title: title.slice(0,160), body: String(req.body?.body ?? '').slice(0,30000), metaDescription: String(req.body?.metaDescription ?? '').slice(0,300), published: Boolean(req.body?.published), updatedAt: new Date().toISOString() };
    const existing = store.state.contentPages.find(p => p.path === path);
    if (existing) { existing.title = page.title; existing.body = page.body; existing.metaDescription = page.metaDescription; existing.published = page.published; existing.updatedAt = page.updatedAt; await store.flush(); res.json({ page: existing }); }
    else { store.state.contentPages.push(page); await store.flush(); res.status(201).json({ page }); }
  });
  app.patch('/api/admin/content-pages/:id', verifyCsrf, requireAdminAuth, requirePerm('admin:manage_content'), async (req: AuthedRequest, res) => {
    const page = store.state.contentPages.find(p => p.id === req.params.id);
    if (!page) { res.status(404).json({ error: 'Página não encontrada.' }); return; }
    if (typeof req.body?.title === 'string') page.title = req.body.title.trim().slice(0,160);
    if (typeof req.body?.body === 'string') page.body = req.body.body.slice(0,30000);
    if (typeof req.body?.metaDescription === 'string') page.metaDescription = req.body.metaDescription.slice(0,300);
    if (typeof req.body?.published === 'boolean') page.published = req.body.published;
    page.updatedAt = new Date().toISOString();
    await store.flush();
    res.json({ page });
  });
  app.delete('/api/admin/content-pages/:id', verifyCsrf, requireAdminAuth, requirePerm('admin:manage_content'), async (req, res) => {
    const index = store.state.contentPages.findIndex(p => p.id === req.params.id);
    if (index < 0) { res.status(404).json({ error: 'Página não encontrada.' }); return; }
    store.state.contentPages.splice(index,1);
    await store.flush();
    res.json({ deleted: true });
  });

  app.get('/api/admin/traffic', requireAdminAuth, requirePerm('admin:read_traffic'), (_req, res) => {
    const views = store.state.pageViews;
    const byPath = new Map<string,number>();
    for (const view of views) byPath.set(view.path,(byPath.get(view.path) ?? 0)+1);
    res.json({ totalViews: views.length, uniqueVisitors: new Set(views.map(v => v.visitorHash)).size, byPath: Array.from(byPath.entries()).map(([path,count]) => ({path,count})).sort((a,b)=>b.count-a.count).slice(0,30), recent: views.slice(0,100) });
  });

  const isOwnerSuperAdmin = (ownerId: string): boolean =>
    store.state.users.some((u) => u.id === ownerId && u.role === 'super_admin');

  app.patch('/api/admin/secondary-apis/:id/status', verifyCsrf, requireAdminAuth, requirePerm('admin:manage_platform_data'), async (req: AuthedRequest, res) => {
    const actor = req.currentUser!;
    const api = store.state.secondaryApis.find(x => x.id === req.params.id);
    if (!api) { res.status(404).json({ error: 'API secundária não encontrada.' }); return; }
    if (isOwnerSuperAdmin(api.ownerId) && actor.role !== 'super_admin') {
      res.status(403).json({ error: 'Apenas o Super Admin pode alterar recursos do Super Admin.' }); return;
    }
    if (!['active','inactive'].includes(req.body?.status)) { res.status(400).json({ error: 'Estado inválido.' }); return; }
    api.status = req.body.status; api.updatedAt = new Date().toISOString();
    store.addAudit({ actorId: actor.id, actorEmail: actor.email, actorRole: actor.role, scope: 'admin', action: 'admin.secondary_api_status_changed', targetType: 'secondary_api', targetId: api.id, metadata: { status: api.status }, ipAddress: getClientIp(req) });
    await store.flush();
    res.json({ api: store.toPublicSecondaryApi(api,getBaseOrigin(req)) });
  });
  app.delete('/api/admin/secondary-apis/:id', verifyCsrf, requireAdminAuth, requirePerm('admin:manage_platform_data'), async (req: AuthedRequest, res) => {
    const actor = req.currentUser!;
    const i = store.state.secondaryApis.findIndex(x => x.id === req.params.id);
    if (i < 0) { res.status(404).json({ error: 'API secundária não encontrada.' }); return; }
    const target = store.state.secondaryApis[i];
    if (isOwnerSuperAdmin(target.ownerId) && actor.role !== 'super_admin') {
      res.status(403).json({ error: 'Apenas o Super Admin pode eliminar recursos do Super Admin.' }); return;
    }
    store.state.secondaryApis.splice(i,1);
    store.markDeleted('secondaryApis', target.id);
    for (const w of store.state.webhooks) {
      if (w.secondaryApiId === req.params.id) store.markDeleted('webhooks', w.id);
    }
    store.state.webhooks = store.state.webhooks.filter(w => w.secondaryApiId !== req.params.id);
    store.addAudit({ actorId: actor.id, actorEmail: actor.email, actorRole: actor.role, scope: 'admin', action: 'admin.secondary_api_deleted', targetType: 'secondary_api', targetId: target.id, metadata: { name: target.name }, ipAddress: getClientIp(req) });
    await store.flush();
    res.json({ deleted: true });
  });
  app.patch('/api/admin/webhooks/:id/status', verifyCsrf, requireAdminAuth, requirePerm('admin:manage_platform_data'), async (req: AuthedRequest, res) => {
    const actor = req.currentUser!;
    const wh = store.state.webhooks.find(x => x.id === req.params.id);
    if (!wh) { res.status(404).json({ error: 'Webhook não encontrado.' }); return; }
    if (isOwnerSuperAdmin(wh.ownerId) && actor.role !== 'super_admin') {
      res.status(403).json({ error: 'Apenas o Super Admin pode alterar webhooks do Super Admin.' }); return;
    }
    if (!['active','inactive'].includes(req.body?.status)) { res.status(400).json({ error: 'Estado inválido.' }); return; }
    wh.status = req.body.status; wh.updatedAt = new Date().toISOString();
    store.addAudit({ actorId: actor.id, actorEmail: actor.email, actorRole: actor.role, scope: 'admin', action: 'admin.webhook_status_changed', targetType: 'webhook', targetId: wh.id, metadata: { status: wh.status }, ipAddress: getClientIp(req) });
    await store.flush();
    res.json({ webhook: store.toPublicWebhook(wh,getBaseOrigin(req)) });
  });
  app.delete('/api/admin/webhooks/:id', verifyCsrf, requireAdminAuth, requirePerm('admin:manage_platform_data'), async (req: AuthedRequest, res) => {
    const actor = req.currentUser!;
    const i = store.state.webhooks.findIndex(x => x.id === req.params.id);
    if (i < 0) { res.status(404).json({ error: 'Webhook não encontrado.' }); return; }
    const target = store.state.webhooks[i];
    if (isOwnerSuperAdmin(target.ownerId) && actor.role !== 'super_admin') {
      res.status(403).json({ error: 'Apenas o Super Admin pode eliminar webhooks do Super Admin.' }); return;
    }
    store.state.webhooks.splice(i,1);
    store.markDeleted('webhooks', target.id);
    store.addAudit({ actorId: actor.id, actorEmail: actor.email, actorRole: actor.role, scope: 'admin', action: 'admin.webhook_deleted', targetType: 'webhook', targetId: target.id, metadata: { name: target.name }, ipAddress: getClientIp(req) });
    await store.flush();
    res.json({ deleted: true });
  });
  app.delete('/api/admin/primary-apis/:id', verifyCsrf, requireAdminAuth, requirePerm('admin:manage_platform_data'), async (req: AuthedRequest, res) => {
    const actor = req.currentUser!;
    const api = store.state.primaryApis.find(x => x.id === req.params.id);
    if (!api) { res.status(404).json({ error: 'API principal não encontrada.' }); return; }
    if (isOwnerSuperAdmin(api.ownerId) && actor.role !== 'super_admin') {
      res.status(403).json({ error: 'Apenas o Super Admin pode eliminar APIs do Super Admin.' }); return;
    }
    const secondaryIds = new Set(store.state.secondaryApis.filter(x => x.primaryApiId === api.id).map(x => x.id));
    store.markDeleted('primaryApis', api.id);
    for (const sid of secondaryIds) store.markDeleted('secondaryApis', sid);
    for (const w of store.state.webhooks) {
      if (w.primaryApiId === api.id || (w.secondaryApiId && secondaryIds.has(w.secondaryApiId))) {
        store.markDeleted('webhooks', w.id);
      }
    }
    store.state.primaryApis = store.state.primaryApis.filter(x => x.id !== api.id);
    store.state.secondaryApis = store.state.secondaryApis.filter(x => x.primaryApiId !== api.id);
    store.state.webhooks = store.state.webhooks.filter(w => w.primaryApiId !== api.id && (!w.secondaryApiId || !secondaryIds.has(w.secondaryApiId)));
    store.addAudit({ actorId: actor.id, actorEmail: actor.email, actorRole: actor.role, scope: 'admin', action: 'admin.primary_api_deleted', targetType: 'primary_api', targetId: api.id, metadata: { name: api.name }, ipAddress: getClientIp(req) });
    await store.flush();
    res.json({ deleted: true });
  });

}
