import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyDeclarativeTransform,
  createEncryptedCredentialRecord,
  evaluateFilterRule,
  evaluateFilters,
  generateCredentialValueForType,
  getActiveCredentialSecrets,
  setNestedValue,
  slugifyIntegrationName,
  toPublicCredential,
  verifySecretAgainstCredential,
} from './integrationEngine.js';
import { encryptSecret, hashToken } from './crypto.js';

test('slugifyIntegrationName produces clean URL-safe slugs', () => {
  assert.equal(slugifyIntegrationName('Loja Online Principal!'), 'loja-online-principal');
  assert.equal(slugifyIntegrationName('   Pagamentos (AO) — v2  '), 'pagamentos-ao-v2');
});

test('evaluateFilterRule and evaluateFilters handle equality, numeric, contains, and exists', () => {
  const payload = {
    status: 'paid',
    amount: 15000,
    customer: { email: 'cliente@exemplo.ao', name: 'Ana' },
  };

  assert.equal(evaluateFilterRule(payload, { field: 'status', operator: 'eq', value: 'paid' }), true);
  assert.equal(evaluateFilterRule(payload, { field: 'status', operator: 'neq', value: 'pending' }), true);
  assert.equal(evaluateFilterRule(payload, { field: 'amount', operator: 'gt', value: 10000 }), true);
  assert.equal(evaluateFilterRule(payload, { field: 'amount', operator: 'lt', value: 5000 }), false);
  assert.equal(evaluateFilterRule(payload, { field: 'customer.email', operator: 'contains', value: '@exemplo.ao' }), true);
  assert.equal(evaluateFilterRule(payload, { field: 'customer.name', operator: 'exists' }), true);
  assert.equal(evaluateFilterRule(payload, { field: 'customer.phone', operator: 'exists' }), false);

  assert.equal(
    evaluateFilters(payload, [
      { field: 'status', operator: 'eq', value: 'paid' },
      { field: 'amount', operator: 'gte', value: 15000 },
    ]),
    true
  );
  assert.equal(
    evaluateFilters(payload, [
      { field: 'status', operator: 'eq', value: 'paid' },
      { field: 'amount', operator: 'gt', value: 20000 },
    ]),
    false
  );
});

test('applyDeclarativeTransform supports rename, set, default, remove, format, and templates safely', () => {
  const payload = {
    amount: 15000,
    currency: 'aoa',
    secret_internal: 'hide-me',
    customer: { email: 'cliente@exemplo.ao' },
  };

  const transformed = applyDeclarativeTransform(payload, {
    mode: 'rules',
    rules: [
      { op: 'rename', from: 'amount', to: 'total' },
      { op: 'remove', from: 'secret_internal' },
      { op: 'format', from: 'currency', to: 'currency', format: 'uppercase' },
      { op: 'set', to: 'source', value: 'apigrade' },
      { op: 'default', to: 'country', value: 'AO' },
    ],
  });

  assert.equal(transformed.total, 15000);
  assert.equal('amount' in transformed, false);
  assert.equal('secret_internal' in transformed, false);
  assert.equal(transformed.currency, 'AOA');
  assert.equal(transformed.source, 'apigrade');
  assert.equal(transformed.country, 'AO');

  const templated = applyDeclarativeTransform(payload, {
    mode: 'template',
    template: {
      order_total: '{{amount}}',
      email: '{{customer.email}}',
    },
  });
  assert.equal(templated.order_total, 15000);
  assert.equal(templated.email, 'cliente@exemplo.ao');
});

test('setNestedValue blocks prototype pollution keys', () => {
  const target: Record<string, unknown> = {};
  setNestedValue(target, '__proto__.polluted', true);
  setNestedValue(target, 'constructor.prototype.polluted', true);
  setNestedValue(target, 'safe.key', 'ok');

  assert.equal(({} as Record<string, unknown>).polluted, undefined);
  assert.equal((target.safe as Record<string, unknown>).key, 'ok');
});

test('credentials encrypt at rest, mask publicly, and honor grace-period rotation', () => {
  const rawInitial = generateCredentialValueForType('api_key');
  const cred = createEncryptedCredentialRecord({
    integrationId: 'int_test_1',
    ownerId: 'usr_test_1',
    name: 'Chave Principal',
    type: 'api_key',
    origin: 'apigrade',
    direction: 'both',
    environment: 'production',
    rawValue: rawInitial,
    actorEmail: 'owner@example.com',
  });

  // Public view must never expose plaintext or encrypted fields
  const pub = toPublicCredential(cred);
  assert.equal('valueEncrypted' in pub, false);
  assert.equal('valueHash' in pub, false);
  assert.ok(pub.valueHint.length > 0);
  assert.equal(pub.valueHint.includes(rawInitial), false);

  // Verify initial secret succeeds
  assert.equal(verifySecretAgainstCredential(cred, rawInitial), true);
  assert.equal(verifySecretAgainstCredential(cred, 'wrong_key'), false);

  // Simulate rotation with active grace period
  const rawNew = generateCredentialValueForType('api_key');
  cred.previousValueEncrypted = cred.valueEncrypted;
  cred.previousValueHash = cred.valueHash;
  cred.valueEncrypted = encryptSecret(rawNew);
  cred.valueHash = hashToken(rawNew);
  cred.graceUntil = new Date(Date.now() + 60 * 60_000).toISOString();

  const activeSecrets = getActiveCredentialSecrets(cred);
  assert.equal(activeSecrets.includes(rawNew), true);
  assert.equal(activeSecrets.includes(rawInitial), true);
  assert.equal(verifySecretAgainstCredential(cred, rawNew), true);
  assert.equal(verifySecretAgainstCredential(cred, rawInitial), true);

  // Once grace period expires, old secret stops working
  cred.graceUntil = new Date(Date.now() - 1000).toISOString();
  assert.equal(verifySecretAgainstCredential(cred, rawNew), true);
  assert.equal(verifySecretAgainstCredential(cred, rawInitial), false);
});

test('Integrations HTTP routes enforce auth, provision masked secrets, rotate credentials, preview transforms, and clean up', async () => {
  const { default: http } = await import('node:http');
  const { createApp } = await import('../../server.ts');
  const { store } = await import('./store.ts');
  const { generateOpaqueToken } = await import('./crypto.ts');

  await store.init();
  const app = createApp({ serveStaticFrontend: false });
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address();
  assert.ok(addr && typeof addr === 'object');
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  const rawToken = generateOpaqueToken(24);
  const stamp = Date.now();
  const userId = `usr_int_e2e_${stamp}`;
  const sessionId = `ses_int_e2e_${stamp}`;
  const now = new Date();
  const expires = new Date(now.getTime() + 60_000);
  let createdIntegrationId: string | null = null;

  store.state.users.push({
    id: userId,
    fullName: 'Integrations E2E User',
    email: `int_e2e_${stamp}@apigrade.test`,
    passwordHash: 'scrypt:00:00',
    avatarUrl: null,
    role: 'user',
    status: 'active',
    emailVerified: true,
    twoFactorEnabled: false,
    twoFactorSecretEncrypted: null,
    planId: 'starter',
    quotas: {
      maxPrimaryApis: 5,
      maxSecondaryPerPrimary: 10,
      maxWebhooks: 10,
      maxEventsPerMonth: 25000,
      maxRequestsPerMonth: 50000,
    },
    preferences: { emailAlerts: false, webhookFailureAlerts: false, timezone: 'UTC' },
    firebaseUid: null,
    failedLoginCount: 0,
    lockedUntil: null,
    createdAt: now.toISOString(),
    lastLoginAt: now.toISOString(),
    lastActivityAt: now.toISOString(),
  });
  store.state.sessions.push({
    id: sessionId,
    tokenHash: hashToken(rawToken),
    userId,
    scope: 'user',
    userAgent: 'integration-e2e',
    ipAddress: '127.0.0.1',
    createdAt: now.toISOString(),
    lastSeenAt: now.toISOString(),
    expiresAt: expires.toISOString(),
    revokedAt: null,
  });

  const cookie = `apigrade_session=${encodeURIComponent(rawToken)}`;
  const authedHeaders = {
    'Content-Type': 'application/json',
    'X-Requested-With': 'ApiGrade',
    Cookie: cookie,
  };

  try {
    // 1. Unauthenticated access must fail
    const unauth = await fetch(`${baseUrl}/api/integrations`);
    assert.equal(unauth.status, 401);

    // 2. Create integration
    const createRes = await fetch(`${baseUrl}/api/integrations`, {
      method: 'POST',
      headers: authedHeaders,
      body: JSON.stringify({
        name: 'Loja Teste E2E',
        color: '#1D4ED8',
        category: 'ecommerce',
        environment: 'test',
        description: 'App de teste automático',
        tags: ['teste', 'loja'],
      }),
    });
    assert.equal(createRes.status, 201);
    const created = (await createRes.json()) as {
      integration: { id: string; name: string; status: string };
      secrets: { apiKey: string; apiSecret: string; webhookSigningSecret: string };
    };
    createdIntegrationId = created.integration.id;
    assert.equal(created.integration.name, 'Loja Teste E2E');
    assert.ok(created.secrets.apiKey.length > 10);
    assert.ok(created.secrets.webhookSigningSecret.length > 10);

    // 3. Detail endpoint must never expose plaintext secrets
    const detailRes = await fetch(`${baseUrl}/api/integrations/${createdIntegrationId}`, {
      headers: authedHeaders,
    });
    assert.equal(detailRes.status, 200);
    const detailText = await detailRes.text();
    assert.equal(detailText.includes(created.secrets.apiKey), false);
    assert.equal(detailText.includes(created.secrets.webhookSigningSecret), false);

    // 4. Create & rotate credential
    const credRes = await fetch(`${baseUrl}/api/integrations/${createdIntegrationId}/credentials`, {
      method: 'POST',
      headers: authedHeaders,
      body: JSON.stringify({
        name: 'Chave E2E',
        type: 'api_key',
        origin: 'apigrade',
        direction: 'both',
      }),
    });
    assert.equal(credRes.status, 201);
    const credJson = (await credRes.json()) as {
      credential: { id: string };
      revealedSecret: string;
    };
    assert.ok(credJson.revealedSecret.length > 10);

    const rotRes = await fetch(
      `${baseUrl}/api/integrations/${createdIntegrationId}/credentials/${credJson.credential.id}/rotate`,
      {
        method: 'POST',
        headers: authedHeaders,
        body: JSON.stringify({ graceMinutes: 30 }),
      }
    );
    assert.equal(rotRes.status, 200);
    const rotJson = (await rotRes.json()) as { revealedSecret: string };
    assert.ok(rotJson.revealedSecret.length > 10);
    assert.notEqual(rotJson.revealedSecret, credJson.revealedSecret);

    // 5. Preview transform & filter endpoint
    const prevRes = await fetch(`${baseUrl}/api/integration-connections/preview-transform`, {
      method: 'POST',
      headers: authedHeaders,
      body: JSON.stringify({
        payload: { amount: 2500, status: 'paid' },
        filters: [{ field: 'status', operator: 'eq', value: 'paid' }],
        transform: { mode: 'rules', rules: [{ op: 'rename', from: 'amount', to: 'total' }] },
      }),
    });
    assert.equal(prevRes.status, 200);
    const prevJson = (await prevRes.json()) as { matched: boolean; transformed: Record<string, unknown> };
    assert.equal(prevJson.matched, true);
    assert.equal(prevJson.transformed.total, 2500);

    // 6. Delete integration cleanly
    const delRes = await fetch(`${baseUrl}/api/integrations/${createdIntegrationId}`, {
      method: 'DELETE',
      headers: authedHeaders,
    });
    assert.equal(delRes.status, 200);
    createdIntegrationId = null;
  } finally {
    if (createdIntegrationId) {
      store.state.integrations = (store.state.integrations ?? []).filter((i) => i.id !== createdIntegrationId);
    }
    store.state.sessions = store.state.sessions.filter((s) => s.id !== sessionId);
    store.state.users = store.state.users.filter((u) => u.id !== userId);
    store.save();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
