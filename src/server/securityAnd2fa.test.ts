import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import express from 'express';
import cookieParser from 'cookie-parser';

// Force isolated local_json mode so tests NEVER touch the live Neon PostgreSQL database.
const prevPersistence = process.env['APIGRADE_PERSISTENCE'];
const prevNodeEnv = process.env['NODE_ENV'];
const prevDbUrl = process.env['DATABASE_URL'];
const prevResendKey = process.env['RESEND_API_KEY'];

process.env['APIGRADE_PERSISTENCE'] = 'local_json';
delete process.env['DATABASE_URL'];
delete process.env['RESEND_API_KEY'];

const stateFile = path.resolve(process.cwd(), '.apigrade-data', 'state.json');
let originalStateRaw: string | null = null;

let server: import('node:http').Server;
let baseUrl = '';
let store: typeof import('./store.ts').store;
let cryptoMod: typeof import('./crypto.ts');
let engineMod: typeof import('./engine.ts');
let emailMod: typeof import('./emailService.ts');

async function reqJson(
  urlPath: string,
  options: { method?: string; body?: unknown; cookie?: string } = {}
): Promise<{ status: number; data: Record<string, any>; setCookies: string[] }> {
  const headers: Record<string, string> = {
    'X-Requested-With': 'ApiGrade',
  };
  if (options.body !== undefined) headers['Content-Type'] = 'application/json';
  if (options.cookie) headers['Cookie'] = options.cookie;
  const res = await fetch(`${baseUrl}${urlPath}`, {
    method: options.method ?? 'GET',
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });
  const setCookies =
    typeof res.headers.getSetCookie === 'function'
      ? res.headers.getSetCookie()
      : res.headers.get('set-cookie')
      ? [res.headers.get('set-cookie') as string]
      : [];
  const data = (await res.json().catch(() => ({}))) as Record<string, any>;
  return { status: res.status, data, setCookies };
}

function cookiePair(setCookies: string[], name: string): string {
  for (const raw of setCookies) {
    const part = raw.split(';')[0];
    if (part.startsWith(`${name}=`) && part.length > name.length + 1) {
      return part;
    }
  }
  return '';
}

before(async () => {
  originalStateRaw = fs.existsSync(stateFile) ? fs.readFileSync(stateFile, 'utf8') : null;
  cryptoMod = await import('./crypto.ts');
  engineMod = await import('./engine.ts');
  emailMod = await import('./emailService.ts');
  ({ store } = await import('./store.ts'));
  const { registerAuthRoutes } = await import('./authRoutes.ts');
  const { registerAdminRoutes } = await import('./adminRoutes.ts');
  const { registerWorkspaceRoutes } = await import('./workspaceRoutes.ts');

  // Seed fresh isolated state for tests
  store.state.users = [];
  store.state.sessions = [];
  store.state.mfaEnrollmentTokens = [];
  store.state.emailChangeTokens = [];
  store.state.userNotifications = [];
  store.state.invoices = [];
  store.state.loginAttempts = [];
  store.state.auditLogs = [];

  const app = express();
  app.use(express.json());
  app.use(cookieParser());
  registerAuthRoutes(app);
  registerAdminRoutes(app);
  registerWorkspaceRoutes(app);

  server = app.listen(0);
  const addr = server.address() as AddressInfo;
  baseUrl = `http://127.0.0.1:${addr.port}`;
});

after(() => {
  server?.close();
  if (originalStateRaw !== null) {
    fs.writeFileSync(stateFile, originalStateRaw, 'utf8');
  } else if (fs.existsSync(stateFile)) {
    fs.unlinkSync(stateFile);
  }
  if (prevPersistence === undefined) delete process.env['APIGRADE_PERSISTENCE'];
  else process.env['APIGRADE_PERSISTENCE'] = prevPersistence;
  if (prevNodeEnv === undefined) delete process.env['NODE_ENV'];
  else process.env['NODE_ENV'] = prevNodeEnv;
  if (prevDbUrl === undefined) delete process.env['DATABASE_URL'];
  else process.env['DATABASE_URL'] = prevDbUrl;
  if (prevResendKey === undefined) delete process.env['RESEND_API_KEY'];
  else process.env['RESEND_API_KEY'] = prevResendKey;
});

test('recovery codes are generated normalized, stored strictly as hashes, and single-use', () => {
  const { codes, hashes } = cryptoMod.generateRecoveryCodes(10);
  assert.equal(codes.length, 10);
  assert.equal(hashes.length, 10);
  for (let i = 0; i < codes.length; i += 1) {
    assert.notEqual(hashes[i], codes[i]);
    assert.equal(hashes[i].length, 64);
  }
  // Consume first code (even lowercase without dash)
  const firstAttempt = cryptoMod.consumeRecoveryCode(codes[0].replace('-', '').toLowerCase(), hashes);
  assert.equal(firstAttempt.matched, true);
  assert.equal(firstAttempt.remainingHashes.length, 9);

  // Replay must fail
  const replay = cryptoMod.consumeRecoveryCode(codes[0], firstAttempt.remainingHashes);
  assert.equal(replay.matched, false);
  assert.equal(replay.remainingHashes.length, 9);
});

test('emailService reports unconfigured cleanly without leaking keys or failing', async () => {
  assert.equal(emailMod.isEmailDeliveryConfigured(), false);
  const res = await emailMod.sendTransactionalEmail({
    to: 'teste@apigrade.local',
    subject: 'Teste',
    text: 'Mensagem de teste',
  });
  assert.equal(res.configured, false);
  assert.equal(res.delivered, false);
  assert.equal(res.provider, 'none');
});

test('RBAC matrix enforces manager and operator roles cleanly', () => {
  assert.equal(engineMod.isAdminRole('manager'), true);
  assert.equal(engineMod.isAdminRole('operator'), true);
  assert.equal(engineMod.hasPermission('manager', 'admin:manage_users'), true);
  assert.equal(engineMod.hasPermission('manager', 'admin:manage_settings'), false);
  assert.equal(engineMod.hasPermission('manager', 'admin:manage_staff'), false);
  assert.equal(engineMod.hasPermission('operator', 'admin:suspend_integrations'), true);
  assert.equal(engineMod.hasPermission('operator', 'admin:manage_users'), false);
  assert.equal(engineMod.hasPermission('operator', 'admin:manage_billing'), false);
});

test('Super Admin in production without 2FA completes mandatory QR enrollment, gets 10 hashed recovery codes, and logs in with single-use recovery code', async () => {
  process.env['NODE_ENV'] = 'production';
  const email = 'superadmin@test.apigrade.local';
  const password = 'StrongPassword123!';
  const now = new Date().toISOString();
  store.state.users.push({
    id: 'adm_test_lockout',
    fullName: 'Super Admin Teste',
    email,
    passwordHash: cryptoMod.hashPassword(password),
    avatarUrl: null,
    role: 'super_admin',
    status: 'active',
    emailVerified: true,
    twoFactorEnabled: false,
    twoFactorSecretEncrypted: null,
    planId: 'enterprise',
    quotas: { maxPrimaryApis: 100, maxSecondaryPerPrimary: 10, maxWebhooks: 500, maxEventsPerMonth: 100000, maxRequestsPerMonth: 100000 },
    preferences: { emailAlerts: true, webhookFailureAlerts: true, timezone: 'Europe/Lisbon' },
    firebaseUid: null,
    failedLoginCount: 0,
    lockedUntil: null,
    createdAt: now,
    lastLoginAt: null,
    lastActivityAt: now,
  });

  // 1. Login does NOT issue admin cookie; returns enrollmentToken instead
  const loginRes = await reqJson('/api/admin/login', { method: 'POST', body: { email, password } });
  assert.equal(loginRes.status, 200);
  assert.equal(loginRes.data.requires2faSetup, true);
  assert.ok(typeof loginRes.data.enrollmentToken === 'string' && loginRes.data.enrollmentToken.length > 20);
  assert.equal(cookiePair(loginRes.setCookies, 'apigrade_admin_session'), '');

  const enrollmentToken = loginRes.data.enrollmentToken as string;

  // 2. Setup-init returns Base32 secret + QR code data URL (and NO currentCodePreview in production!)
  const initRes = await reqJson('/api/admin/2fa/setup-init', {
    method: 'POST',
    body: { enrollmentToken },
  });
  assert.equal(initRes.status, 200);
  assert.ok(initRes.data.secret);
  assert.ok(String(initRes.data.qrCodeDataUrl).startsWith('data:image/png;base64,'));
  assert.equal(initRes.data.currentCodePreview, undefined);

  // 3. Wrong TOTP code is rejected
  const badConfirm = await reqJson('/api/admin/2fa/setup-confirm', {
    method: 'POST',
    body: { enrollmentToken, totpCode: '000000' },
  });
  assert.equal(badConfirm.status, 400);
  assert.equal(cookiePair(badConfirm.setCookies, 'apigrade_admin_session'), '');

  // 4. Valid TOTP enables 2FA, returns 10 recovery codes, sets admin session cookie
  const validCode = cryptoMod.generateTotpCode(initRes.data.secret as string);
  const okConfirm = await reqJson('/api/admin/2fa/setup-confirm', {
    method: 'POST',
    body: { enrollmentToken, totpCode: validCode },
  });
  assert.equal(okConfirm.status, 200);
  assert.equal(okConfirm.data.admin.twoFactorEnabled, true);
  assert.equal(okConfirm.data.recoveryCodes.length, 10);
  assert.equal(okConfirm.data.admin.recoveryCodesRemaining, 10);
  const adminCookie = cookiePair(okConfirm.setCookies, 'apigrade_admin_session');
  assert.ok(adminCookie.startsWith('apigrade_admin_session='));

  // Recovery codes must NOT be stored plaintext
  const storedAdmin = store.state.users.find((u) => u.id === 'adm_test_lockout')!;
  assert.equal(storedAdmin.twoFactorRecoveryCodeHashes?.length, 10);
  assert.equal(storedAdmin.twoFactorRecoveryCodeHashes?.includes(okConfirm.data.recoveryCodes[0]), false);

  // 5. Reusing enrollmentToken is strictly blocked
  const reuseTokenRes = await reqJson('/api/admin/2fa/setup-init', {
    method: 'POST',
    body: { enrollmentToken },
  });
  assert.equal(reuseTokenRes.status, 401);

  // 6. Subsequent login requires 2FA (no cookie without code)
  const reloginPrompt = await reqJson('/api/admin/login', { method: 'POST', body: { email, password } });
  assert.equal(reloginPrompt.status, 200);
  assert.equal(reloginPrompt.data.requires2fa, true);
  assert.equal(cookiePair(reloginPrompt.setCookies, 'apigrade_admin_session'), '');

  // 7. Login with single-use recovery code succeeds once
  const firstRecovery = okConfirm.data.recoveryCodes[0] as string;
  const recoveryLogin = await reqJson('/api/admin/login', {
    method: 'POST',
    body: { email, password, recoveryCode: firstRecovery },
  });
  assert.equal(recoveryLogin.status, 200);
  assert.equal(recoveryLogin.data.admin.recoveryCodesRemaining, 9);

  // 8. Replaying same recovery code MUST fail
  const replayRecovery = await reqJson('/api/admin/login', {
    method: 'POST',
    body: { email, password, recoveryCode: firstRecovery },
  });
  assert.equal(replayRecovery.status, 401);

  // 9. Regenerating recovery codes requires valid TOTP and replaces old codes
  const regenCode = cryptoMod.generateTotpCode(initRes.data.secret as string);
  const regenRes = await reqJson('/api/admin/2fa/recovery-codes/regenerate', {
    method: 'POST',
    cookie: adminCookie,
    body: { totpCode: regenCode },
  });
  assert.equal(regenRes.status, 200);
  assert.equal(regenRes.data.recoveryCodes.length, 10);
  const oldCodeAfterRegen = await reqJson('/api/admin/login', {
    method: 'POST',
    body: { email, password, recoveryCode: okConfirm.data.recoveryCodes[1] },
  });
  assert.equal(oldCodeAfterRegen.status, 401);

  // 10. Staff creation accepts valid email & manager/operator roles and rejects invalid email (regex fix)
  const badEmailStaff = await reqJson('/api/admin/staff', {
    method: 'POST',
    cookie: adminCookie,
    body: { fullName: 'Staff Inválido', email: 'invalido', password: 'StrongPassword123!', role: 'manager', permissions: [] },
  });
  assert.equal(badEmailStaff.status, 400);

  const okStaff = await reqJson('/api/admin/staff', {
    method: 'POST',
    cookie: adminCookie,
    body: {
      fullName: 'Gestor Teste',
      email: 'gestor@test.apigrade.local',
      password: 'StrongPassword123!',
      role: 'manager',
      permissions: ['admin:read_overview', 'admin:manage_users'],
    },
  });
  assert.equal(okStaff.status, 201);
  assert.equal(okStaff.data.staff.role, 'manager');

  process.env['NODE_ENV'] = 'test';
});

test('user account email change, billing honesty (pending for paid plans without gateway), and account closure work securely', async () => {
  process.env['NODE_ENV'] = 'test';
  const reg = await reqJson('/api/auth/register', {
    method: 'POST',
    body: { fullName: 'Cliente Teste', email: 'cliente1@test.apigrade.local', password: 'StrongPassword123!' },
  });
  assert.equal(reg.status, 201);
  const userCookie = cookiePair(reg.setCookies, 'apigrade_session');
  assert.ok(userCookie);

  // Billing: selecting a paid plan without trial or gateway must NOT mark invoice as 'paid'
  const paidPlan = store.state.plans.find((p) => p.priceMonthlyEur > 0 && p.trialDays === 0);
  if (!paidPlan) {
    store.state.plans.push({
      id: 'no_trial_pro',
      name: 'No Trial Pro',
      audience: 'Test',
      priceMonthlyEur: 79,
      maxPrimaryApis: 20,
      maxSecondaryPerPrimary: 10,
      maxWebhooks: 100,
      maxEventsPerMonth: 100000,
      maxRequestsPerMonth: 200000,
      trialDays: 0,
      active: true,
    });
  }
  const sub = await reqJson('/api/billing/subscribe', {
    method: 'POST',
    cookie: userCookie,
    body: { planId: paidPlan ? paidPlan.id : 'no_trial_pro' },
  });
  assert.equal(sub.status, 200);
  assert.equal(sub.data.invoiceStatus, 'pending');

  // Change email requires password + token
  const reqChange = await reqJson('/api/auth/change-email/request', {
    method: 'POST',
    cookie: userCookie,
    body: { currentPassword: 'WrongPassword!', newEmail: 'cliente2@test.apigrade.local' },
  });
  assert.equal(reqChange.status, 400);

  const okReqChange = await reqJson('/api/auth/change-email/request', {
    method: 'POST',
    cookie: userCookie,
    body: { currentPassword: 'StrongPassword123!', newEmail: 'cliente2@test.apigrade.local' },
  });
  assert.equal(okReqChange.status, 200);
  assert.ok(okReqChange.data.token);

  const confirmChange = await reqJson('/api/auth/change-email/confirm', {
    method: 'POST',
    cookie: userCookie,
    body: { token: okReqChange.data.token },
  });
  assert.equal(confirmChange.status, 200);
  assert.equal(confirmChange.data.user.email, 'cliente2@test.apigrade.local');

  // Account closure requires password and revokes session
  const delWrong = await reqJson('/api/auth/delete-account', {
    method: 'POST',
    cookie: userCookie,
    body: { currentPassword: 'wrong' },
  });
  assert.equal(delWrong.status, 400);

  const delOk = await reqJson('/api/auth/delete-account', {
    method: 'POST',
    cookie: userCookie,
    body: { currentPassword: 'StrongPassword123!' },
  });
  assert.equal(delOk.status, 200);

  const meAfterDelete = await reqJson('/api/auth/me', { cookie: userCookie });
  assert.equal(meAfterDelete.data.authenticated, false);
});

test('POST /webhooks/:slug accepts MoMenu webhook.test with ISO 8601 & ms timestamps, deduplicates redelivery, and rejects expired timestamps', async () => {
  const { createHmac } = await import('node:crypto');
  const { createApp } = await import('../../server.ts');

  const secret = 'whsec_momenu_integration_test_999';
  const slug = 'momenu-test-hook';
  const now = new Date().toISOString();
  store.state.webhooks.push({
    id: 'wh_momenu_test_1',
    ownerId: 'usr_momenu_owner',
    primaryApiId: null,
    secondaryApiId: null,
    name: 'MoMenu Test',
    slug,
    ingestToken: slug,
    targetUrl: '',
    authType: 'hmac',
    authHeaderName: 'X-Webhook-Signature',
    signingSecretEncrypted: cryptoMod.encryptSecret(secret),
    signingSecretHint: 'whse••••999',
    subscribedEvents: ['*'],
    status: 'active',
    maxRetries: 3,
    timeoutMs: 5000,
    deliveryCount: 0,
    failureCount: 0,
    lastDeliveredAt: null,
    lastStatusCode: null,
    createdAt: now,
    updatedAt: now,
  } as any);

  const app = createApp({ serveStaticFrontend: false });
  const whServer = app.listen(0, '127.0.0.1');
  try {
    await new Promise<void>((resolve) => whServer.once('listening', resolve));
    const whPort = (whServer.address() as AddressInfo).port;
    const url = `http://127.0.0.1:${whPort}/webhooks/${slug}`;

    const sentAtIso = new Date().toISOString();
    const body = JSON.stringify({
      event: 'webhook.test',
      test: true,
      merchantTransactionId: 'TEST-DB712E4E',
      ekwanzaTransactionId: null,
      operationStatus: 'test',
      operationData: { status: 'test' },
      message: 'Evento de teste enviado a partir do portal MoMenu. Responda 2xx e não o trate como pagamento.',
      sentAt: sentAtIso,
    });
    const sigHex = createHmac('sha256', secret).update(body).digest('hex');

    // 1. ISO 8601 timestamp header -> 202 Accepted
    const resIso = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-webhook-id': 'test-db712e4e-760e-44eb-b132-f4af9bb6a796',
        'x-webhook-timestamp': sentAtIso,
        'x-webhook-signature': `sha256=${sigHex}`,
      },
      body,
    });
    assert.equal(resIso.status, 202);
    const jsonIso = (await resIso.json()) as Record<string, any>;
    assert.equal(jsonIso.ok, true);
    assert.equal(jsonIso.test, true);
    assert.equal(jsonIso.deduplicated, false);

    // 2. Millisecond timestamp redelivery with same x-webhook-id -> 202 Accepted & deduplicated: true
    const resMsRedelivery = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-webhook-id': 'test-db712e4e-760e-44eb-b132-f4af9bb6a796',
        'x-webhook-redelivery': 'true',
        'x-webhook-timestamp': String(Date.now()),
        'x-momenu-signature': sigHex,
      },
      body,
    });
    assert.equal(resMsRedelivery.status, 202);
    const jsonMs = (await resMsRedelivery.json()) as Record<string, any>;
    assert.equal(jsonMs.ok, true);
    assert.equal(jsonMs.deduplicated, true);

    // 3. Expired timestamp (> 300s ago) -> 401 Rejected (replay protection strictly active)
    const expiredIso = new Date(Date.now() - 10 * 60_000).toISOString();
    const resExpired = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-webhook-id': 'test-expired-evt',
        'x-webhook-timestamp': expiredIso,
        'x-webhook-signature': `sha256=${sigHex}`,
      },
      body,
    });
    assert.equal(resExpired.status, 401);

    // 4. Live Inbound Webhook Inspector recorded all 3 attempts with REDACTED signatures
    const attempts = (store.state.inboundWebhookAttempts ?? []).filter((a) => a.slug === slug);
    assert.equal(attempts.length, 3);
    assert.equal(attempts[0].outcome, 'rejected');
    assert.equal(attempts[0].httpStatus, 401);
    assert.equal(attempts[0].signatureHeaderName, 'x-webhook-signature');
    assert.equal(attempts[0].timestampHeaderName, 'x-webhook-timestamp');
    assert.equal(attempts[0].timestampKind, 'iso');
    assert.equal(attempts[0].safeHeaders['x-webhook-signature'], '[REDACTED]');
    assert.equal(attempts[1].outcome, 'deduplicated');
    assert.equal(attempts[1].isRedelivery, true);
    assert.equal(attempts[1].safeHeaders['x-momenu-signature'], '[REDACTED]');
    assert.equal(attempts[2].outcome, 'accepted');

    // 5. Automatic in-app alert rule fires on 3rd rejection inside window (anti-spam: only 1 alert)
    store.state.users.push({
      id: 'usr_momenu_owner',
      fullName: 'Dono MoMenu',
      email: 'momenu-owner@test.apigrade.local',
      passwordHash: cryptoMod.hashPassword('StrongPassword123!'),
      avatarUrl: null,
      role: 'user',
      status: 'active',
      emailVerified: true,
      twoFactorEnabled: false,
      twoFactorSecretEncrypted: null,
      planId: 'starter',
      quotas: { maxPrimaryApis: 3, maxSecondaryPerPrimary: 10, maxWebhooks: 10, maxEventsPerMonth: 25000, maxRequestsPerMonth: 50000 },
      preferences: { emailAlerts: true, webhookFailureAlerts: true, timezone: 'Africa/Luanda' },
      firebaseUid: null,
      failedLoginCount: 0,
      lockedUntil: null,
      createdAt: now,
      lastLoginAt: null,
      lastActivityAt: now,
    });
    for (let i = 0; i < 3; i += 1) {
      await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-webhook-id': `test-spam-${i}`,
          'x-webhook-timestamp': expiredIso,
          'x-webhook-signature': `sha256=${sigHex}`,
        },
        body,
      });
    }
    const alerts = (store.state.userNotifications ?? []).filter(
      (n) => n.userId === 'usr_momenu_owner' && n.title.includes('MoMenu Test')
    );
    assert.equal(alerts.length, 1);
    assert.equal(alerts[0].read, false);
  } finally {
    await new Promise<void>((resolve) => whServer.close(() => resolve()));
  }
});

