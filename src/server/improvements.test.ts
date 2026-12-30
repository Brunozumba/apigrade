import assert from 'node:assert/strict';
import http from 'node:http';
import test from 'node:test';
import { detectLocaleFromHeaders } from './locale.ts';
import { createApp } from '../../server.ts';
import { store } from './store.ts';
import { generateOpaqueToken, hashToken } from './crypto.ts';

test('detectLocaleFromHeaders detects PT/EN from geo headers and falls back to Accept-Language', () => {
  assert.deepEqual(detectLocaleFromHeaders({ 'cf-ipcountry': 'AO' }), {
    locale: 'pt',
    country: 'AO',
    source: 'geo_header',
  });
  assert.deepEqual(detectLocaleFromHeaders({ 'x-appengine-country': 'pt' }), {
    locale: 'pt',
    country: 'PT',
    source: 'geo_header',
  });
  assert.deepEqual(detectLocaleFromHeaders({ 'x-vercel-ip-country': 'BR' }), {
    locale: 'pt',
    country: 'BR',
    source: 'geo_header',
  });
  assert.deepEqual(detectLocaleFromHeaders({ 'cf-ipcountry': 'US' }), {
    locale: 'en',
    country: 'US',
    source: 'geo_header',
  });
  assert.deepEqual(detectLocaleFromHeaders({ 'cloudfront-viewer-country': 'DE' }), {
    locale: 'en',
    country: 'DE',
    source: 'geo_header',
  });

  // Unknown geo placeholder falls through to Accept-Language
  assert.deepEqual(
    detectLocaleFromHeaders({ 'cf-ipcountry': 'XX', 'accept-language': 'en-US,en;q=0.9,pt;q=0.4' }),
    { locale: 'en', country: null, source: 'accept_language' }
  );
  assert.deepEqual(
    detectLocaleFromHeaders({ 'accept-language': 'fr-FR;q=0.8,pt-PT;q=0.9' }),
    { locale: 'pt', country: null, source: 'accept_language' }
  );
  assert.deepEqual(detectLocaleFromHeaders({}), {
    locale: 'pt',
    country: null,
    source: 'default',
  });
});

test('GET /api/public/locale returns geo-detected locale and sets Vary header', async () => {
  await store.init();
  const app = createApp({ serveStaticFrontend: false });
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address();
  assert.ok(addr && typeof addr === 'object');
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  try {
    const usRes = await fetch(`${baseUrl}/api/public/locale`, {
      headers: { 'CF-IPCountry': 'US' },
    });
    assert.equal(usRes.status, 200);
    assert.ok((usRes.headers.get('vary') ?? '').toLowerCase().includes('accept-language'));
    const usJson = (await usRes.json()) as { locale: string; country: string; source: string };
    assert.equal(usJson.locale, 'en');
    assert.equal(usJson.country, 'US');
    assert.equal(usJson.source, 'geo_header');

    const aoRes = await fetch(`${baseUrl}/api/public/locale`, {
      headers: { 'X-AppEngine-Country': 'AO' },
    });
    const aoJson = (await aoRes.json()) as { locale: string; country: string; source: string };
    assert.equal(aoJson.locale, 'pt');
    assert.equal(aoJson.country, 'AO');
    assert.equal(aoJson.source, 'geo_header');
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('POST /api/deliveries/retry-failed requires auth and returns clean summary for empty queue', async () => {
  await store.init();
  const app = createApp({ serveStaticFrontend: false });
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address();
  assert.ok(addr && typeof addr === 'object');
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  const rawToken = generateOpaqueToken(24);
  const userId = `usr_bulk_test_${Date.now()}`;
  const sessionId = `ses_bulk_test_${Date.now()}`;
  const now = new Date();
  const expires = new Date(now.getTime() + 60_000);

  store.state.users.push({
    id: userId,
    fullName: 'Bulk Retry Test',
    email: `bulk_${Date.now()}@apigrade.test`,
    passwordHash: 'scrypt:00:00',
    avatarUrl: null,
    role: 'user',
    status: 'active',
    emailVerified: true,
    twoFactorEnabled: false,
    twoFactorSecretEncrypted: null,
    planId: 'starter',
    quotas: {
      maxPrimaryApis: 3,
      maxSecondaryPerPrimary: 10,
      maxWebhooks: 10,
      maxEventsPerMonth: 25000,
      maxRequestsPerMonth: 50000,
    },
    preferences: { emailAlerts: true, webhookFailureAlerts: true, timezone: 'UTC' },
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
    userAgent: 'test-runner',
    ipAddress: '127.0.0.1',
    createdAt: now.toISOString(),
    lastSeenAt: now.toISOString(),
    expiresAt: expires.toISOString(),
    revokedAt: null,
  });

  try {
    const unauth = await fetch(`${baseUrl}/api/deliveries/retry-failed`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'ApiGrade' },
      body: JSON.stringify({ limit: 10 }),
    });
    assert.equal(unauth.status, 401);

    const cookie = `apigrade_session=${encodeURIComponent(rawToken)}`;
    const authed = await fetch(`${baseUrl}/api/deliveries/retry-failed`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'ApiGrade',
        Cookie: cookie,
      },
      body: JSON.stringify({ limit: 10 }),
    });
    assert.equal(authed.status, 200);
    const json = (await authed.json()) as {
      retriedCount: number;
      succeededCount: number;
      failedCount: number;
      results: unknown[];
    };
    assert.equal(json.retriedCount, 0);
    assert.equal(json.succeededCount, 0);
    assert.equal(json.failedCount, 0);
    assert.deepEqual(json.results, []);
  } finally {
    store.state.sessions = store.state.sessions.filter((s) => s.id !== sessionId);
    store.state.users = store.state.users.filter((u) => u.id !== userId);
    store.save();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
