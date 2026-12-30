import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { inspectExternalEndpoint, runSecondaryApiConformityTest, runWebhookConformityTest } from './discovery.ts';
import { executeManagedPrimaryApiRequest, provisionStarterWorkspaceForUser } from './managedRuntime.ts';
import { DEFAULT_PLANS, store, type UserInternal } from './store.ts';
import { hashPassword } from './crypto.ts';

function buildTempUser(): UserInternal {
  const starter = DEFAULT_PLANS[0];
  const now = new Date().toISOString();
  return {
    id: `usr_test_${crypto.randomBytes(6).toString('hex')}`,
    fullName: 'Joana Teste',
    email: `joana.${crypto.randomBytes(4).toString('hex')}@example.com`,
    passwordHash: hashPassword('Segura123!'),
    avatarUrl: null,
    role: 'user',
    status: 'active',
    emailVerified: true,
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
}

function cleanupTempUser(userId: string) {
  store.state.users = store.state.users.filter((u) => u.id !== userId);
  store.state.primaryApis = store.state.primaryApis.filter((p) => p.ownerId !== userId);
  store.state.secondaryApis = store.state.secondaryApis.filter((s) => s.ownerId !== userId);
  store.state.webhooks = store.state.webhooks.filter((w) => w.ownerId !== userId);
  store.state.deliveryLogs = store.state.deliveryLogs.filter((d) => d.ownerId !== userId);
  store.state.requestLogs = store.state.requestLogs.filter((r) => r.ownerId !== userId);
  store.state.auditLogs = store.state.auditLogs.filter((a) => a.actorId !== userId);
  store.save();
}

test('provisionStarterWorkspaceForUser creates live Primary API, Secondary API, and HMAC Webhook with passing conformity tests', async () => {
  await store.init();
  const user = buildTempUser();
  store.state.users.push(user);
  try {
    const bundle = await provisionStarterWorkspaceForUser(user, 'https://apigrade.example.com', '127.0.0.1');

    assert.equal(bundle.baseUrls.apiBaseUrl, 'https://apigrade.example.com/v1');
    assert.equal(bundle.baseUrls.webhookReceiveBaseUrl, 'https://apigrade.example.com/webhooks');
    assert.equal(bundle.primaryApi.isManaged, true);
    assert.ok(bundle.primaryApi.baseUrl.startsWith('https://apigrade.example.com/managed/'));
    assert.ok(bundle.plainApiKey.startsWith('ag_live_'));
    assert.ok(bundle.plainSigningSecret.startsWith('whsec_'));
    assert.equal(bundle.conformity.api.ok, true);
    assert.equal(bundle.conformity.api.httpStatus, 200);
    assert.equal(bundle.conformity.webhook.ok, true);
    assert.equal(bundle.conformity.webhook.httpStatus, 202);

    // Verify managed API CRUD works end-to-end
    const primaryInternal = store.state.primaryApis.find((p) => p.id === bundle.primaryApi.id)!;
    const postRes = executeManagedPrimaryApiRequest({
      primary: primaryInternal,
      method: 'POST',
      subPath: '',
      queryParams: {},
      bodyString: JSON.stringify({ cliente: 'Maria', total: 49.9 }),
      emitEvents: false,
    });
    assert.equal(postRes.status, 201);
    const createdRecord = JSON.parse(postRes.body).record as { id: string; cliente: string };
    assert.equal(createdRecord.cliente, 'Maria');

    const patchRes = executeManagedPrimaryApiRequest({
      primary: primaryInternal,
      method: 'PATCH',
      subPath: `/${createdRecord.id}`,
      queryParams: {},
      bodyString: JSON.stringify({ total: 59.9 }),
      emitEvents: false,
    });
    assert.equal(patchRes.status, 200);
    assert.equal(JSON.parse(patchRes.body).record.total, 59.9);

    const delRes = executeManagedPrimaryApiRequest({
      primary: primaryInternal,
      method: 'DELETE',
      subPath: `/${createdRecord.id}`,
      queryParams: {},
      bodyString: '',
      emitEvents: false,
    });
    assert.equal(delRes.status, 200);
    assert.equal(JSON.parse(delRes.body).deleted, true);

    // Verify re-running conformity tests passes cleanly
    const secInternal = store.state.secondaryApis.find((s) => s.id === bundle.secondaryApi.id)!;
    const whInternal = store.state.webhooks.find((w) => w.id === bundle.webhook.id)!;
    const secCheck = await runSecondaryApiConformityTest({
      secondary: secInternal,
      primary: primaryInternal,
      rawApiKey: bundle.plainApiKey,
      origin: 'https://apigrade.example.com',
    });
    assert.equal(secCheck.ok, true);

    const whCheck = await runWebhookConformityTest({
      webhook: whInternal,
      ownerId: user.id,
      origin: 'https://apigrade.example.com',
    });
    assert.equal(whCheck.ok, true);
  } finally {
    cleanupTempUser(user.id);
  }
});

test('inspectExternalEndpoint blocks private/loopback SSRF targets', async () => {
  const loopback = await inspectExternalEndpoint('http://127.0.0.1:3000/api/health', { requireHttps: false });
  assert.equal(loopback.ok, false);

  const metadata = await inspectExternalEndpoint('http://169.254.169.254/latest/meta-data/', { requireHttps: false });
  assert.equal(metadata.ok, false);
});
