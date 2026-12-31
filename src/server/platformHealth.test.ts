import assert from 'node:assert/strict';
import test from 'node:test';
import http from 'node:http';
import { createApp } from '../../server.ts';
import { store } from './store.ts';
import { betterAuthSchema } from '../db/schema.ts';

async function withTestServer(run: (baseUrl: string) => Promise<void>) {
  await store.init();
  const app = createApp({ serveStaticFrontend: false });
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address();
  assert.ok(addr && typeof addr === 'object');
  const baseUrl = `http://127.0.0.1:${addr.port}`;
  try {
    await run(baseUrl);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

test('Better Auth Drizzle schema exposes core user, session, account, and verification tables', () => {
  assert.ok(betterAuthSchema.user);
  assert.ok(betterAuthSchema.session);
  assert.ok(betterAuthSchema.account);
  assert.ok(betterAuthSchema.verification);
});

test('Security headers, /api/health, and /api/auth/providers respond safely', async () => {
  await withTestServer(async (baseUrl) => {
    const healthRes = await fetch(`${baseUrl}/api/health`);
    assert.equal(healthRes.status, 200);
    assert.equal(healthRes.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(healthRes.headers.get('referrer-policy'), 'strict-origin-when-cross-origin');
    assert.equal(healthRes.headers.get('cross-origin-resource-policy'), 'same-origin');
    assert.ok(healthRes.headers.get('permissions-policy')?.includes('camera=()'));

    const healthJson = (await healthRes.json()) as Record<string, unknown>;
    assert.equal(healthJson['status'], 'ok');
    assert.equal(typeof healthJson['betterAuthConfigured'], 'boolean');

    const providersRes = await fetch(`${baseUrl}/api/auth/providers`);
    assert.equal(providersRes.status, 200);
    const providers = (await providersRes.json()) as Record<string, unknown>;
    assert.equal(providers['basePath'], '/api/better-auth');
    assert.equal(providers['nativeAuthEnabled'], true);
  });
});

test('SEO and AI Search endpoints (/robots.txt, /sitemap.xml, /llms.txt) serve valid content without private paths', async () => {
  await withTestServer(async (baseUrl) => {
    const robots = await fetch(`${baseUrl}/robots.txt`);
    assert.equal(robots.status, 200);
    const robotsText = await robots.text();
    assert.ok(robotsText.includes('Disallow: /admin'));
    assert.ok(robotsText.includes('Disallow: /api/'));
    assert.ok(robotsText.includes('Sitemap:'));

    const sitemap = await fetch(`${baseUrl}/sitemap.xml`);
    assert.equal(sitemap.status, 200);
    const sitemapText = await sitemap.text();
    assert.ok(sitemapText.includes('<urlset'));
    assert.ok(!sitemapText.includes('/admin'));
    assert.ok(!sitemapText.includes('/dashboard'));

    const llms = await fetch(`${baseUrl}/llms.txt`);
    assert.equal(llms.status, 200);
    const llmsText = await llms.text();
    assert.ok(llmsText.includes('# ApiGrade'));
    assert.ok(llmsText.includes('HMAC-SHA256'));
  });
});

test('Cookie consent endpoint records minimal choices and bare /webhooks reports missing default receiver safely', async () => {
  await withTestServer(async (baseUrl) => {
    const beforeAuditLen = store.state.auditLogs.length;
    try {
      const consentRes = await fetch(`${baseUrl}/api/public/consent`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          visitorId: 'vis_test_consent_01',
          analytics: true,
          marketing: false,
          policyVersion: '2026-12',
          locale: 'pt-AO',
        }),
      });
      assert.equal(consentRes.status, 201);
      const consentJson = (await consentRes.json()) as {
        ok: boolean;
        preferences: { necessary: boolean; analytics: boolean; marketing: boolean };
      };
      assert.equal(consentJson.ok, true);
      assert.equal(consentJson.preferences.necessary, true);
      assert.equal(consentJson.preferences.analytics, true);
      assert.equal(consentJson.preferences.marketing, false);
    } finally {
      store.state.auditLogs.splice(0, store.state.auditLogs.length - beforeAuditLen);
      store.save();
    }

    const whGet = await fetch(`${baseUrl}/webhooks`);
    assert.equal(whGet.status, 200);
    const originalWebhooks = [...store.state.webhooks];
    try {
      // Ensure this diagnostics test exercises the no-default-webhook branch,
      // regardless of fixtures loaded by other tests.
      store.state.webhooks.splice(0, store.state.webhooks.length);
      const whPost = await fetch(`${baseUrl}/webhooks`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-webhook-id': 'test-evt-1' },
        body: JSON.stringify({ event: 'webhook.test', test: true }),
      });
      assert.equal(whPost.status, 404);
      const whPostJson = (await whPost.json()) as { ok: boolean; expectedPath: string };
      assert.equal(whPostJson.ok, false);
      assert.equal(whPostJson.expectedPath, '/webhooks/:slug');
    } finally {
      store.state.webhooks.splice(0, store.state.webhooks.length, ...originalWebhooks);
      store.save();
    }
  });
});
