import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import express from 'express';
import cookieParser from 'cookie-parser';

// Force isolated local_json mode so tests NEVER touch the live Neon PostgreSQL database.
const prevPersistence = process.env['PERSISTENCE_MODE'];
const prevLegacyPersistence = process.env['APIGRADE_PERSISTENCE'];
const prevNodeEnv = process.env['NODE_ENV'];
const prevDbUrl = process.env['DATABASE_URL'];
const prevResendKey = process.env['RESEND_API_KEY'];
const prevEncryptionKey = process.env['APIGRADE_ENCRYPTION_KEY'];

// Keep security tests isolated from Neon and give production-mode encryption tests a
// deterministic test-only key. Never reuse this value outside the test process.
process.env['PERSISTENCE_MODE'] = 'local_json';
process.env['APIGRADE_ENCRYPTION_KEY'] = 'apigrade-test-only-encryption-key-32chars-minimum';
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
  if (prevPersistence === undefined) delete process.env['PERSISTENCE_MODE'];
  else process.env['PERSISTENCE_MODE'] = prevPersistence;
  if (prevLegacyPersistence === undefined) delete process.env['APIGRADE_PERSISTENCE'];
  else process.env['APIGRADE_PERSISTENCE'] = prevLegacyPersistence;
  if (prevNodeEnv === undefined) delete process.env['NODE_ENV'];
  else process.env['NODE_ENV'] = prevNodeEnv;
  if (prevDbUrl === undefined) delete process.env['DATABASE_URL'];
  else process.env['DATABASE_URL'] = prevDbUrl;
  if (prevResendKey === undefined) delete process.env['RESEND_API_KEY'];
  else process.env['RESEND_API_KEY'] = prevResendKey;
  if (prevEncryptionKey === undefined) delete process.env['APIGRADE_ENCRYPTION_KEY'];
  else process.env['APIGRADE_ENCRYPTION_KEY'] = prevEncryptionKey;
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

test('optional secret generation works for Primary APIs and webhook variants without leaking plaintext at rest', async () => {
  const now = new Date().toISOString();
  const ownerPassword = 'StrongPassword123!';
  store.state.users.push(
    {
      id: 'usr_sec_owner',
      fullName: 'Owner Secrets',
      email: 'sec-owner@test.apigrade.local',
      passwordHash: cryptoMod.hashPassword(ownerPassword),
      avatarUrl: null,
      role: 'user',
      status: 'active',
      emailVerified: true,
      twoFactorEnabled: false,
      twoFactorSecretEncrypted: null,
      planId: 'starter',
      quotas: { maxPrimaryApis: 5, maxSecondaryPerPrimary: 10, maxWebhooks: 20, maxEventsPerMonth: 25000, maxRequestsPerMonth: 50000 },
      preferences: { emailAlerts: true, webhookFailureAlerts: true, timezone: 'Africa/Luanda' },
      firebaseUid: null,
      failedLoginCount: 0,
      lockedUntil: null,
      createdAt: now,
      lastLoginAt: null,
      lastActivityAt: now,
    },
    {
      id: 'usr_sec_other',
      fullName: 'Other User',
      email: 'sec-other@test.apigrade.local',
      passwordHash: cryptoMod.hashPassword(ownerPassword),
      avatarUrl: null,
      role: 'user',
      status: 'active',
      emailVerified: true,
      twoFactorEnabled: false,
      twoFactorSecretEncrypted: null,
      planId: 'starter',
      quotas: { maxPrimaryApis: 5, maxSecondaryPerPrimary: 10, maxWebhooks: 20, maxEventsPerMonth: 25000, maxRequestsPerMonth: 50000 },
      preferences: { emailAlerts: true, webhookFailureAlerts: true, timezone: 'Africa/Luanda' },
      firebaseUid: null,
      failedLoginCount: 0,
      lockedUntil: null,
      createdAt: now,
      lastLoginAt: null,
      lastActivityAt: now,
    }
  );

  store.state.primaryApis.push({
    id: 'pri_sec_ext',
    ownerId: 'usr_sec_owner',
    name: 'External App API',
    description: 'Teste secrets opcionais',
    baseUrl: 'https://example.com/api',
    authType: 'none',
    authHeaderName: 'X-API-Key',
    secretEncrypted: '',
    maskedSecretHint: '',
    customHeaders: {},
    allowedMethods: ['GET', 'POST'],
    defaultParams: {},
    defaultPayload: '',
    endpoints: [{ id: 'ep_1', path: '/', method: 'GET', description: 'Root' }],
    inboundWebhookToken: 'ing_sec_test_token',
    webhookSigningSecretEncrypted: '',
    pollingEnabled: false,
    pollingIntervalSec: 60,
    pollingEventName: 'data.updated',
    lastPolledAt: null,
    lastPollHash: null,
    status: 'active',
    isManaged: false,
    totalRequests: 0,
    totalLatencyMs: 0,
    lastTestAt: null,
    lastTestError: null,
    createdAt: now,
    updatedAt: now,
  });

  store.state.webhooks.push({
    id: 'wh_sec_parent',
    ownerId: 'usr_sec_owner',
    name: 'Parent Optional WH',
    slug: 'parent-optional-wh',
    direction: 'inbound',
    targetUrl: '',
    ingestToken: 'parent-optional-wh',
    primaryApiId: 'pri_sec_ext',
    secondaryApiId: null,
    parentWebhookId: null,
    variantIndex: null,
    subscribedEvents: ['payment.created'],
    customHeaders: {},
    authType: 'hmac',
    authHeaderName: 'X-API-Key',
    signingSecretEncrypted: cryptoMod.encryptSecret('whsec_initial_parent_secret_123'),
    signingSecretHint: 'whsec_..._123',
    maxRetries: 3,
    retryBackoffMs: 1000,
    status: 'active',
    deliveredCount: 0,
    failedCount: 0,
    lastTriggeredAt: null,
    createdAt: now,
    updatedAt: now,
  });

  // Unauthenticated request rejected
  const unauthRes = await reqJson('/api/primary-apis/pri_sec_ext/generate-secrets', {
    method: 'POST',
    body: { generateApiSecret: true, generateWebhookSecret: true },
  });
  assert.equal(unauthRes.status, 401);

  // Login as owner & other user
  const ownerLogin = await reqJson('/api/auth/login', {
    method: 'POST',
    body: { email: 'sec-owner@test.apigrade.local', password: ownerPassword },
  });
  assert.equal(ownerLogin.status, 200);
  const ownerCookie = cookiePair(ownerLogin.setCookies, 'apigrade_session');
  assert.ok(ownerCookie);

  const otherLogin = await reqJson('/api/auth/login', {
    method: 'POST',
    body: { email: 'sec-other@test.apigrade.local', password: ownerPassword },
  });
  assert.equal(otherLogin.status, 200);
  const otherCookie = cookiePair(otherLogin.setCookies, 'apigrade_session');
  assert.ok(otherCookie);

  // Wrong owner gets 404
  const wrongOwnerRes = await reqJson('/api/primary-apis/pri_sec_ext/generate-secrets', {
    method: 'POST',
    cookie: otherCookie,
    body: { generateApiSecret: true, generateWebhookSecret: true },
  });
  assert.equal(wrongOwnerRes.status, 404);

  // Choosing neither secret returns 400
  const noneSelectedRes = await reqJson('/api/primary-apis/pri_sec_ext/generate-secrets', {
    method: 'POST',
    cookie: ownerCookie,
    body: { generateApiSecret: false, generateWebhookSecret: false },
  });
  assert.equal(noneSelectedRes.status, 400);

  // Generate both API and webhook secrets
  const genRes = await reqJson('/api/primary-apis/pri_sec_ext/generate-secrets', {
    method: 'POST',
    cookie: ownerCookie,
    body: { generateApiSecret: true, generateWebhookSecret: true },
  });
  assert.equal(genRes.status, 200);
  assert.ok(String(genRes.data.plainApiSecret).startsWith('ag_api_'));
  assert.ok(String(genRes.data.plainWebhookSecret).startsWith('whsec_'));
  assert.equal(genRes.data.primaryApi.authType, 'api_key');
  assert.equal(genRes.data.primaryApi.secretEncrypted, undefined);

  const storedPrimary = store.state.primaryApis.find((p) => p.id === 'pri_sec_ext')!;
  assert.notEqual(storedPrimary.secretEncrypted, genRes.data.plainApiSecret);
  assert.equal(cryptoMod.decryptSecret(storedPrimary.secretEncrypted), genRes.data.plainApiSecret);
  assert.notEqual(storedPrimary.webhookSigningSecretEncrypted, genRes.data.plainWebhookSecret);
  assert.equal(cryptoMod.decryptSecret(storedPrimary.webhookSigningSecretEncrypted), genRes.data.plainWebhookSecret);

  // Audit log must never contain plaintext secrets
  const genAudit = store.state.auditLogs.find((a) => a.action === 'primary_api.secrets_generated');
  assert.ok(genAudit);
  const auditJson = JSON.stringify(genAudit);
  assert.equal(auditJson.includes(genRes.data.plainApiSecret), false);
  assert.equal(auditJson.includes(genRes.data.plainWebhookSecret), false);

  // Generate 2 webhook variants WITHOUT secrets (optional)
  const varRes = await reqJson('/api/webhooks/wh_sec_parent/generate-variants', {
    method: 'POST',
    cookie: ownerCookie,
    body: {
      count: 2,
      prefix: 'opt-var',
      authType: 'hmac',
      generateSecrets: false,
      subscribedEvents: ['payment.created'],
      targetUrls: [],
    },
  });
  assert.equal(varRes.status, 201);
  assert.equal(varRes.data.created.length, 2);
  for (const item of varRes.data.created) {
    assert.equal(item.webhook.authType, 'none');
    assert.equal(item.plainSigningSecret, '');
  }

  // Generate a secret on demand for the first variant via PATCH rotateSigningSecret
  const variantId = varRes.data.created[0].webhook.id as string;
  const rotRes = await reqJson(`/api/webhooks/${variantId}`, {
    method: 'PATCH',
    cookie: ownerCookie,
    body: { rotateSigningSecret: true },
  });
  assert.equal(rotRes.status, 200);
  assert.ok(String(rotRes.data.plainSigningSecret).startsWith('whsec_'));
  assert.equal(rotRes.data.webhook.authType, 'hmac');

  const storedVariant = store.state.webhooks.find((w) => w.id === variantId)!;
  assert.equal(cryptoMod.decryptSecret(storedVariant.signingSecretEncrypted), rotRes.data.plainSigningSecret);
});

test('custom name and accentColor editing works with validation on Primary APIs, Secondary APIs, and Webhooks', async () => {
  const now = new Date().toISOString();
  const ownerPassword = 'StrongPassword123!';
  store.state.users.push({
    id: 'usr_color_owner',
    fullName: 'Color Owner',
    email: 'color-owner@test.apigrade.local',
    passwordHash: cryptoMod.hashPassword(ownerPassword),
    avatarUrl: null,
    role: 'user',
    status: 'active',
    emailVerified: true,
    twoFactorEnabled: false,
    twoFactorSecretEncrypted: null,
    planId: 'starter',
    quotas: { maxPrimaryApis: 5, maxSecondaryPerPrimary: 10, maxWebhooks: 20, maxEventsPerMonth: 25000, maxRequestsPerMonth: 50000 },
    preferences: { emailAlerts: true, webhookFailureAlerts: true, timezone: 'Africa/Luanda' },
    firebaseUid: null,
    failedLoginCount: 0,
    lockedUntil: null,
    createdAt: now,
    lastLoginAt: null,
    lastActivityAt: now,
  });

  store.state.primaryApis.push({
    id: 'pri_color_1',
    ownerId: 'usr_color_owner',
    name: 'API Original',
    accentColor: null,
    description: '',
    baseUrl: 'https://example.com/v1',
    authType: 'none',
    authHeaderName: 'X-API-Key',
    secretEncrypted: '',
    maskedSecretHint: '',
    customHeaders: {},
    allowedMethods: ['GET'],
    defaultParams: {},
    defaultPayload: '',
    endpoints: [{ id: 'ep_c1', path: '/', method: 'GET', description: '' }],
    inboundWebhookToken: 'ing_color_1',
    webhookSigningSecretEncrypted: '',
    pollingEnabled: false,
    pollingIntervalSec: 60,
    pollingEventName: 'data.updated',
    lastPolledAt: null,
    lastPollHash: null,
    status: 'active',
    isManaged: true,
    totalRequests: 0,
    totalLatencyMs: 0,
    createdAt: now,
    updatedAt: now,
  });

  store.state.secondaryApis.push({
    id: 'sec_color_1',
    ownerId: 'usr_color_owner',
    primaryApiId: 'pri_color_1',
    name: 'Copia 01',
    accentColor: null,
    slug: 'copia-01-color',
    webhookIngestToken: 'wh_ing_color_1',
    apiKeyHash: cryptoMod.generatePrefixedKey('ag_live').keyHash,
    keyPrefix: 'ag_live_..._dummy',
    status: 'active',
    subscribedEvents: ['payment.created'],
    allowedMethods: ['GET'],
    rateLimitPerMin: 60,
    totalRequests: 0,
    successCount: 0,
    failureCount: 0,
    totalLatencyMs: 0,
    lastUsedAt: null,
    createdAt: now,
    updatedAt: now,
  });

  store.state.webhooks.push({
    id: 'wh_color_1',
    ownerId: 'usr_color_owner',
    name: 'Webhook Original',
    accentColor: null,
    slug: 'webhook-color-1',
    direction: 'inbound',
    targetUrl: '',
    ingestToken: 'webhook-color-1',
    primaryApiId: 'pri_color_1',
    secondaryApiId: 'sec_color_1',
    parentWebhookId: null,
    variantIndex: null,
    subscribedEvents: ['payment.created'],
    customHeaders: {},
    authType: 'hmac',
    authHeaderName: 'X-API-Key',
    signingSecretEncrypted: cryptoMod.encryptSecret('whsec_color_test_123456'),
    signingSecretHint: 'whsec_..._3456',
    maxRetries: 3,
    retryBackoffMs: 1000,
    status: 'active',
    deliveredCount: 0,
    failedCount: 0,
    lastTriggeredAt: null,
    createdAt: now,
    updatedAt: now,
  });

  const loginRes = await reqJson('/api/auth/login', {
    method: 'POST',
    body: { email: 'color-owner@test.apigrade.local', password: ownerPassword },
  });
  assert.equal(loginRes.status, 200);
  const cookie = cookiePair(loginRes.setCookies, 'apigrade_session');

  // Invalid color rejected with 400
  const badPri = await reqJson('/api/primary-apis/pri_color_1', {
    method: 'PATCH',
    cookie,
    body: { accentColor: 'not-a-hex' },
  });
  assert.equal(badPri.status, 400);

  // Valid update on Primary API
  const okPri = await reqJson('/api/primary-apis/pri_color_1', {
    method: 'PATCH',
    cookie,
    body: { name: 'Loja Principal Luanda', accentColor: '#F43F5E' },
  });
  assert.equal(okPri.status, 200);
  assert.equal(okPri.data.primaryApi.name, 'Loja Principal Luanda');
  assert.equal(okPri.data.primaryApi.accentColor, '#f43f5e');

  // Valid update on Secondary API
  const okSec = await reqJson('/api/secondary-apis/sec_color_1', {
    method: 'PATCH',
    cookie,
    body: { name: 'App Entregas', accentColor: '#0EA5E9' },
  });
  assert.equal(okSec.status, 200);
  assert.equal(okSec.data.secondaryApi.name, 'App Entregas');
  assert.equal(okSec.data.secondaryApi.accentColor, '#0ea5e9');

  // Valid update & reset to null on Webhook
  const okWh = await reqJson('/api/webhooks/wh_color_1', {
    method: 'PATCH',
    cookie,
    body: { name: 'Avisos Facturação', accentColor: '#F59E0B' },
  });
  assert.equal(okWh.status, 200);
  assert.equal(okWh.data.webhook.name, 'Avisos Facturação');
  assert.equal(okWh.data.webhook.accentColor, '#f59e0b');

  const resetWh = await reqJson('/api/webhooks/wh_color_1', {
    method: 'PATCH',
    cookie,
    body: { accentColor: null },
  });
  assert.equal(resetWh.status, 200);
  assert.equal(resetWh.data.webhook.accentColor, null);
});

test('POST /api/primary-apis/:id/test runs managed API probe, logs request, and dispatches api.test event', async () => {
  const { store } = await import('./store.ts');
  const { hashPassword } = await import('./crypto.ts');

  const ownerId = 'usr_apitest_1';
  const otherId = 'usr_apitest_2';
  const password = 'TestPassword!2026';
  const now = new Date().toISOString();

  store.state.users = store.state.users.filter((u) => u.id !== ownerId && u.id !== otherId);
  for (const [id, email] of [
    [ownerId, 'apitest-owner@test.apigrade.local'],
    [otherId, 'apitest-other@test.apigrade.local'],
  ] as const) {
    store.state.users.push({
      id,
      fullName: 'API Test User',
      email,
      passwordHash: hashPassword(password),
      avatarUrl: null,
      role: 'user',
      status: 'active',
      emailVerified: true,
      twoFactorEnabled: false,
      twoFactorSecretEncrypted: null,
      planId: 'pro',
      quotas: {
        maxPrimaryApis: 10,
        maxSecondaryPerPrimary: 10,
        maxWebhooks: 20,
        maxEventsPerMonth: 100000,
        maxRequestsPerMonth: 250000,
      },
      preferences: { emailAlerts: true, webhookFailureAlerts: true, timezone: 'Africa/Luanda' },
      firebaseUid: null,
      failedLoginCount: 0,
      lockedUntil: null,
      createdAt: now,
      lastLoginAt: null,
      lastActivityAt: now,
    });
  }

  const ownerLogin = await reqJson('/api/auth/login', {
    method: 'POST',
    body: { email: 'apitest-owner@test.apigrade.local', password },
  });
  assert.equal(ownerLogin.status, 200);
  const ownerCookie = cookiePair(ownerLogin.setCookies, 'apigrade_session');

  const otherLogin = await reqJson('/api/auth/login', {
    method: 'POST',
    body: { email: 'apitest-other@test.apigrade.local', password },
  });
  assert.equal(otherLogin.status, 200);
  const otherCookie = cookiePair(otherLogin.setCookies, 'apigrade_session');

  // Create a real managed Primary API
  const createPri = await reqJson('/api/primary-apis', {
    method: 'POST',
    cookie: ownerCookie,
    body: { mode: 'managed', name: 'Managed Test API', accentColor: '#10b981' },
  });
  assert.equal(createPri.status, 201);
  const priId = createPri.data.primaryApi.id;

  // Create a subscribed Webhook (inbound mode, subscribed to '*')
  const createWh = await reqJson('/api/webhooks', {
    method: 'POST',
    cookie: ownerCookie,
    body: {
      name: 'Test Receiver WH',
      direction: 'inbound',
      primaryApiId: priId,
      subscribedEvents: ['*'],
      authType: 'hmac',
    },
  });
  assert.equal(createWh.status, 201);

  // Unauthenticated rejected
  const unauthRes = await reqJson(`/api/primary-apis/${priId}/test`, {
    method: 'POST',
    body: { emitTestEvent: true },
  });
  assert.equal(unauthRes.status, 401);

  // Another user rejected (tenant isolation)
  const wrongOwnerRes = await reqJson(`/api/primary-apis/${priId}/test`, {
    method: 'POST',
    cookie: otherCookie,
    body: { emitTestEvent: true },
  });
  assert.equal(wrongOwnerRes.status, 404);

  // Owner runs real test with event emission
  const beforeLogs = store.state.requestLogs.filter((r) => r.primaryApiId === priId).length;
  const testRes = await reqJson(`/api/primary-apis/${priId}/test`, {
    method: 'POST',
    cookie: ownerCookie,
    body: { emitTestEvent: true },
  });
  assert.equal(testRes.status, 200);
  assert.equal(testRes.data.ok, true);
  assert.equal(testRes.data.probe.ok, true);
  assert.equal(testRes.data.primaryApi.lastTestStatus, 'passed');
  assert.ok(testRes.data.dispatchedCount >= 1, 'Expected at least 1 subscribed webhook to receive api.test');

  const afterLogs = store.state.requestLogs.filter((r) => r.primaryApiId === priId).length;
  assert.equal(afterLogs, beforeLogs + 1);
});

test('Super Admin protection, separated overview metrics, and configurable retention policy are strictly enforced', async () => {
  process.env['NODE_ENV'] = 'test';
  const now = new Date().toISOString();
  const oldIso = new Date(Date.now() - 120 * 86_400_000).toISOString();
  const pw = 'StrongStage1Pass!2026';

  store.state.users.push(
    {
      id: 'adm_stage1_super',
      fullName: 'Root Super Admin',
      email: 'stage1-super@test.apigrade.local',
      passwordHash: cryptoMod.hashPassword(pw),
      avatarUrl: null,
      role: 'super_admin',
      isStaff: true,
      status: 'active',
      emailVerified: true,
      twoFactorEnabled: false,
      twoFactorSecretEncrypted: null,
      planId: 'enterprise',
      quotas: { maxPrimaryApis: 100, maxSecondaryPerPrimary: 10, maxWebhooks: 500, maxEventsPerMonth: 100000, maxRequestsPerMonth: 100000 },
      preferences: { emailAlerts: true, webhookFailureAlerts: true, timezone: 'Africa/Luanda' },
      firebaseUid: null,
      failedLoginCount: 0,
      lockedUntil: null,
      createdAt: now,
      lastLoginAt: null,
      lastActivityAt: now,
    },
    {
      id: 'adm_stage1_normal',
      fullName: 'Normal Admin',
      email: 'stage1-admin@test.apigrade.local',
      passwordHash: cryptoMod.hashPassword(pw),
      avatarUrl: null,
      role: 'admin',
      isStaff: true,
      adminPermissions: ['admin:read_overview', 'admin:manage_users', 'admin:manage_roles', 'admin:manage_staff', 'admin:manage_settings'],
      status: 'active',
      emailVerified: true,
      twoFactorEnabled: false,
      twoFactorSecretEncrypted: null,
      planId: 'pro',
      quotas: { maxPrimaryApis: 20, maxSecondaryPerPrimary: 10, maxWebhooks: 100, maxEventsPerMonth: 50000, maxRequestsPerMonth: 50000 },
      preferences: { emailAlerts: true, webhookFailureAlerts: true, timezone: 'Africa/Luanda' },
      firebaseUid: null,
      failedLoginCount: 0,
      lockedUntil: null,
      createdAt: now,
      lastLoginAt: null,
      lastActivityAt: now,
    }
  );

  // Seed one old request log (> 30 days) to verify retention preview & cleanup
  store.state.requestLogs.push({
    id: 'req_stage1_old',
    ownerId: 'usr_apitest_1',
    primaryApiId: 'pri_stage1_old',
    secondaryApiId: null,
    method: 'GET',
    path: '/old',
    httpStatus: 200,
    latencyMs: 12,
    requestHeaders: {},
    responsePreview: 'ok',
    errorMessage: null,
    createdAt: oldIso,
  });

  // Login both admins
  const superLogin = await reqJson('/api/admin/login', {
    method: 'POST',
    body: { email: 'stage1-super@test.apigrade.local', password: pw },
  });
  assert.equal(superLogin.status, 200);
  const superCookie = cookiePair(superLogin.setCookies, 'apigrade_admin_session');
  assert.ok(superCookie);

  const normalLogin = await reqJson('/api/admin/login', {
    method: 'POST',
    body: { email: 'stage1-admin@test.apigrade.local', password: pw },
  });
  assert.equal(normalLogin.status, 200);
  const normalCookie = cookiePair(normalLogin.setCookies, 'apigrade_admin_session');
  assert.ok(normalCookie);

  // 1. Normal admin cannot alter Super Admin status, quotas, sessions, or staff permissions
  const badStatus = await reqJson('/api/admin/staff/adm_stage1_super/status', {
    method: 'PATCH',
    cookie: normalCookie,
    body: { status: 'suspended' },
  });
  assert.equal(badStatus.status, 403);

  const badPerms = await reqJson('/api/admin/staff/adm_stage1_super/permissions', {
    method: 'PATCH',
    cookie: normalCookie,
    body: { permissions: ['admin:read_overview'] },
  });
  assert.equal(badPerms.status, 403);

  const badQuotas = await reqJson('/api/admin/users/adm_stage1_super/quotas', {
    method: 'PATCH',
    cookie: normalCookie,
    body: { maxPrimaryApis: 1 },
  });
  assert.equal(badQuotas.status, 403);

  const badRevoke = await reqJson('/api/admin/users/adm_stage1_super/revoke-sessions', {
    method: 'POST',
    cookie: normalCookie,
  });
  assert.equal(badRevoke.status, 403);

  // Normal admin cannot escalate a staff member with privileged permissions
  const badEscalate = await reqJson('/api/admin/staff', {
    method: 'POST',
    cookie: normalCookie,
    body: {
      fullName: 'Escalation Attempt',
      email: 'escalate@test.apigrade.local',
      password: pw,
      role: 'manager',
      permissions: ['admin:read_overview', 'admin:manage_settings'],
    },
  });
  assert.equal(badEscalate.status, 403);

  // 2. Real separated measurements on GET /api/admin/overview
  const overview = await reqJson('/api/admin/overview', { cookie: superCookie });
  assert.equal(overview.status, 200);
  assert.ok(overview.data.breakdown);
  assert.ok(overview.data.breakdown.users.superAdmins >= 1);
  assert.ok(overview.data.breakdown.users.staff >= 1);
  assert.equal(typeof overview.data.breakdown.events.receivedTotal, 'number');
  assert.equal(typeof overview.data.breakdown.deliveries.uniqueDeliveries, 'number');
  assert.equal(typeof overview.data.breakdown.deliveries.retryAttemptsTotal, 'number');
  assert.equal(overview.data.breakdown.companies.totalOrganizations, 0);

  // 3. Configurable retention preview & Super-Admin-only cleanup
  const preview = await reqJson('/api/admin/retention/preview', {
    method: 'POST',
    cookie: normalCookie,
  });
  assert.equal(preview.status, 200);
  assert.ok(preview.data.preview.requestLogs >= 1);

  const normalRun = await reqJson('/api/admin/retention/run', {
    method: 'POST',
    cookie: normalCookie,
    body: { confirm: true },
  });
  assert.equal(normalRun.status, 403);

  const noConfirm = await reqJson('/api/admin/retention/run', {
    method: 'POST',
    cookie: superCookie,
    body: { confirm: false },
  });
  assert.equal(noConfirm.status, 400);

  const superRun = await reqJson('/api/admin/retention/run', {
    method: 'POST',
    cookie: superCookie,
    body: { confirm: true },
  });
  assert.equal(superRun.status, 200);
  assert.ok(superRun.data.removed.requestLogs >= 1);
});

test('POST /api/primary-apis/test-all, POST /api/webhooks/test-all, and GET /api/mcp/config work cleanly without leaking secrets', async () => {
  const login = await reqJson('/api/auth/login', {
    method: 'POST',
    body: { email: 'apitest-owner@test.apigrade.local', password: 'TestPassword!2026' },
  });
  assert.equal(login.status, 200);
  const cookie = cookiePair(login.setCookies, 'apigrade_session');
  assert.ok(cookie);

  // Batch test all active Primary APIs
  const testAllApis = await reqJson('/api/primary-apis/test-all', {
    method: 'POST',
    cookie,
    body: { emitTestEvent: false },
  });
  assert.equal(testAllApis.status, 200);
  assert.ok(testAllApis.data.total >= 1);
  assert.ok(testAllApis.data.passed >= 1);
  assert.equal(testAllApis.data.failed, 0);
  assert.equal(Array.isArray(testAllApis.data.results), true);

  // Batch test all active Webhooks
  const testAllWh = await reqJson('/api/webhooks/test-all', {
    method: 'POST',
    cookie,
  });
  assert.equal(testAllWh.status, 200);
  assert.ok(testAllWh.data.total >= 1);
  assert.equal(Array.isArray(testAllWh.data.results), true);

  // MCP config endpoint exposes live tools and zero plaintext secrets
  const mcp = await reqJson('/api/mcp/config', { cookie });
  assert.equal(mcp.status, 200);
  assert.equal(mcp.data.protocolVersion, '2025-03-26');
  assert.ok(Array.isArray(mcp.data.tools) && mcp.data.tools.length >= 1);
  const mcpRaw = JSON.stringify(mcp.data);
  assert.equal(mcpRaw.includes('whsec_'), false);
  assert.equal(mcpRaw.includes('secretEncrypted'), false);
});

test('POST /api/primary-apis/:id/generate-secondary and DELETE flush state immediately and survive logout/re-login', async () => {
  const login = await reqJson('/api/auth/login', {
    method: 'POST',
    body: { email: 'apitest-owner@test.apigrade.local', password: 'TestPassword!2026' },
  });
  assert.equal(login.status, 200);
  const cookie1 = cookiePair(login.setCookies, 'apigrade_session');
  assert.ok(cookie1);

  const listPri = await reqJson('/api/primary-apis', { cookie: cookie1 });
  assert.equal(listPri.status, 200);
  const priId = listPri.data.primaryApis[0].id as string;

  // Generate 10 secondary APIs + paired webhooks in one batch
  const gen = await reqJson(`/api/primary-apis/${priId}/generate-secondary`, {
    method: 'POST',
    cookie: cookie1,
    body: { count: 10, namePrefix: 'PersistCheck', alsoCreateWebhooks: true },
  });
  assert.equal(gen.status, 201);
  assert.equal(gen.data.created.length, 10);

  // Immediately inspect persisted state file (no delay/timeout wait!)
  assert.ok(fs.existsSync(stateFile), 'Expected state file to be flushed synchronously before HTTP 201');
  const persisted = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
  const persistedSecs = persisted.secondaryApis.filter((s: any) => s.primaryApiId === priId);
  assert.equal(persistedSecs.length, 10);

  // Logout & re-login -> all 10 secondary APIs and paired webhooks must still exist
  const logout = await reqJson('/api/auth/logout', { method: 'POST', cookie: cookie1 });
  assert.equal(logout.status, 200);

  const relogin = await reqJson('/api/auth/login', {
    method: 'POST',
    body: { email: 'apitest-owner@test.apigrade.local', password: 'TestPassword!2026' },
  });
  assert.equal(relogin.status, 200);
  const cookie2 = cookiePair(relogin.setCookies, 'apigrade_session');
  assert.ok(cookie2);

  const afterSec = await reqJson('/api/secondary-apis', { cookie: cookie2 });
  assert.equal(afterSec.status, 200);
  assert.equal(afterSec.data.secondaryApis.filter((s: any) => s.primaryApiId === priId).length, 10);

  // Delete one secondary API and verify immediate persistence
  const idToDelete = afterSec.data.secondaryApis.find((s: any) => s.primaryApiId === priId).id as string;
  const del = await reqJson(`/api/secondary-apis/${idToDelete}`, { method: 'DELETE', cookie: cookie2 });
  assert.equal(del.status, 200);
  const persistedAfterDel = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
  assert.equal(persistedAfterDel.secondaryApis.some((s: any) => s.id === idToDelete), false);

  // Concurrent flush calls must serialize cleanly without throwing
  await Promise.all([store.flush(), store.flush(), store.flush()]);
});

test('GET /api/analytics returns real tenant-scoped statistics, 24h hourly distribution, status breakdown, and timestamped activity', async () => {
  // Unauthenticated rejected
  const unauth = await reqJson('/api/analytics?range=7d');
  assert.equal(unauth.status, 401);

  const login = await reqJson('/api/auth/login', {
    method: 'POST',
    body: { email: 'apitest-owner@test.apigrade.local', password: 'TestPassword!2026' },
  });
  assert.equal(login.status, 200);
  const cookie = cookiePair(login.setCookies, 'apigrade_session');

  const res = await reqJson('/api/analytics?range=24h', { cookie });
  assert.equal(res.status, 200);
  assert.equal(res.data.range, '24h');
  assert.ok(res.data.generatedAt);
  assert.ok(res.data.summary.totalOps >= 1);
  assert.equal(res.data.hourlyDistribution.length, 24);
  assert.equal(Array.isArray(res.data.timeline), true);
  assert.equal(res.data.statusBreakdown.length, 5);
  assert.equal(Array.isArray(res.data.byApi), true);
  assert.equal(Array.isArray(res.data.byWebhook), true);
  assert.equal(Array.isArray(res.data.byEvent), true);
  assert.ok(Array.isArray(res.data.recentActivity) && res.data.recentActivity.length >= 1);
  assert.ok(typeof res.data.recentActivity[0].timestamp === 'string');

  // Another user must NOT see apitest-owner's records
  const otherLogin = await reqJson('/api/auth/login', {
    method: 'POST',
    body: { email: 'apitest-other@test.apigrade.local', password: 'TestPassword!2026' },
  });
  const otherCookie = cookiePair(otherLogin.setCookies, 'apigrade_session');
  const otherRes = await reqJson('/api/analytics?range=all', { cookie: otherCookie });
  assert.equal(otherRes.status, 200);
  assert.equal(otherRes.data.summary.totalOps, 0);
  assert.equal(otherRes.data.recentActivity.length, 0);
});

test('PATCH /api/auth/profile persists basic profile and contact fields and validates website URLs', async () => {
  const login = await reqJson('/api/auth/login', {
    method: 'POST',
    body: { email: 'apitest-owner@test.apigrade.local', password: 'TestPassword!2026' },
  });
  assert.equal(login.status, 200);
  const cookie = cookiePair(login.setCookies, 'apigrade_session');

  // Reject invalid website protocol
  const badUrl = await reqJson('/api/auth/profile', {
    method: 'PATCH',
    cookie,
    body: { website: 'javascript:alert(1)' },
  });
  assert.equal(badUrl.status, 400);

  // Save full basic profile & contacts
  const save = await reqJson('/api/auth/profile', {
    method: 'PATCH',
    cookie,
    body: {
      fullName: 'Bruno Contacto',
      phone: '+351 912 345 678',
      company: 'ApiGrade Labs',
      jobTitle: 'Fundador',
      website: 'https://apigrade.example.com',
      city: 'Lisboa',
      country: 'Portugal',
      bio: 'Integração de pagamentos e webhooks.',
      preferences: { timezone: 'Africa/Luanda' },
    },
  });
  assert.equal(save.status, 200);
  assert.equal(save.data.user.fullName, 'Bruno Contacto');
  assert.equal(save.data.user.phone, '+351 912 345 678');
  assert.equal(save.data.user.company, 'ApiGrade Labs');
  assert.equal(save.data.user.jobTitle, 'Fundador');
  assert.equal(save.data.user.website, 'https://apigrade.example.com/');
  assert.equal(save.data.user.city, 'Lisboa');
  assert.equal(save.data.user.country, 'Portugal');
  assert.equal(save.data.user.bio, 'Integração de pagamentos e webhooks.');
  assert.equal(save.data.user.preferences.timezone, 'Africa/Luanda');

  // Verify persisted across GET /api/auth/me
  const me = await reqJson('/api/auth/me', { cookie });
  assert.equal(me.status, 200);
  assert.equal(me.data.user.phone, '+351 912 345 678');
  assert.equal(me.data.user.company, 'ApiGrade Labs');
});





