import test from 'node:test';
import assert from 'node:assert/strict';
import {
  SlidingWindowRateLimiter,
  buildBrandedWebhookUrls,
  buildUniqueWebhookSlug,
  buildWorkspaceBaseUrls,
  calculateBackoffMs,
  hasPermission,
  matchesEventSubscription,
  normalizePrimaryAuthConfig,
  slugifyEndpointName,
  slugifyWebhookSlug,
  validatePasswordStrength,
} from './engine';

test('exponential backoff grows exponentially and respects max cap', () => {
  assert.equal(calculateBackoffMs(1, 1000, 10_000), 1000);
  assert.equal(calculateBackoffMs(2, 1000, 10_000), 2000);
  assert.equal(calculateBackoffMs(3, 1000, 10_000), 4000);
  assert.equal(calculateBackoffMs(6, 1000, 10_000), 10_000);
});

test('endpoint slug generator produces clean padded slugs', () => {
  assert.equal(slugifyEndpointName('API Pagamentos Stripe', 1), 'api-pagamentos-stripe-01');
  assert.equal(slugifyEndpointName('Faturação & IVA', 10), 'faturacao-iva-10');
});

test('event subscription matching supports exact, prefix wildcard, and global wildcard', () => {
  assert.equal(matchesEventSubscription(['payment.created', 'payment.success'], 'payment.success'), true);
  assert.equal(matchesEventSubscription(['payment.created'], 'payment.failed'), false);
  assert.equal(matchesEventSubscription(['payment.*'], 'payment.failed'), true);
  assert.equal(matchesEventSubscription(['*'], 'order.completed'), true);
});

test('RBAC permission matrix enforces strict separation across all 6 roles', () => {
  assert.equal(hasPermission('super_admin', 'admin:manage_settings'), true);
  assert.equal(hasPermission('super_admin', 'admin:manage_roles'), true);
  assert.equal(hasPermission('admin', 'admin:manage_users'), true);
  assert.equal(hasPermission('admin', 'admin:manage_roles'), true);
  assert.equal(hasPermission('support', 'admin:read_users'), true);
  assert.equal(hasPermission('support', 'admin:manage_users'), false);
  assert.equal(hasPermission('user', 'admin:read_overview'), false);
  assert.equal(hasPermission('user', 'user:manage_own_apis'), true);
  assert.equal(hasPermission('read_only', 'user:manage_own_apis'), false);
  assert.equal(hasPermission('read_only', 'user:read_own_data'), true);
});

test('sliding window rate limiter enforces burst limits and resets after window', () => {
  const limiter = new SlidingWindowRateLimiter();
  const t0 = 1_750_000_000_000;
  assert.equal(limiter.check('key_1', 2, 10_000, t0).allowed, true);
  assert.equal(limiter.check('key_1', 2, 10_000, t0 + 1000).allowed, true);
  assert.equal(limiter.check('key_1', 2, 10_000, t0 + 2000).allowed, false);
  assert.equal(limiter.check('key_1', 2, 10_000, t0 + 11_000).allowed, true);
});

test('password strength validation enforces length and complexity', () => {
  assert.equal(validatePasswordStrength('short1A').valid, false);
  assert.equal(validatePasswordStrength('alllowercase123').valid, false);
  assert.equal(validatePasswordStrength('StrongPass123').valid, true);
});

test('optional API key normalization defaults to none when secret is empty and upgrades to api_key when provided', () => {
  assert.deepEqual(normalizePrimaryAuthConfig('api_key', ''), { authType: 'none', secret: '' });
  assert.deepEqual(normalizePrimaryAuthConfig('none', '  sk_123  '), { authType: 'api_key', secret: 'sk_123' });
  assert.deepEqual(normalizePrimaryAuthConfig('bearer', 'tok_abc'), { authType: 'bearer', secret: 'tok_abc' });
});

test('workspace base URL builder strips trailing slashes cleanly', () => {
  assert.deepEqual(buildWorkspaceBaseUrls('https://api.apigrade.com///'), {
    apiBaseUrl: 'https://api.apigrade.com/v1',
    webhookReceiveBaseUrl: 'https://api.apigrade.com/webhooks',
  });
});

test('branded ApiGrade webhook slug & URL builders avoid random tokens and resolve collisions cleanly', () => {
  assert.equal(slugifyWebhookSlug('Pagamentos Loja & Facturação'), 'pagamentos-loja-facturacao');
  assert.equal(slugifyWebhookSlug('   '), 'webhook');

  const existing = new Set(['pagamentos-loja', 'pagamentos-loja-2']);
  assert.equal(buildUniqueWebhookSlug('Pagamentos Loja', existing), 'pagamentos-loja-3');
  assert.equal(buildUniqueWebhookSlug('pagamentos-loja-01', existing), 'pagamentos-loja-01');
  assert.equal(buildUniqueWebhookSlug('Encomendas App', existing), 'encomendas-app');

  assert.deepEqual(buildBrandedWebhookUrls('pagamentos-loja', 'https://preview.example.com///'), {
    brandedWebhookUrl: 'https://preview.example.com/webhooks/pagamentos-loja',
    liveIngestUrl: 'https://preview.example.com/webhooks/pagamentos-loja',
  });

  assert.deepEqual(
    buildBrandedWebhookUrls('pagamentos-loja', 'https://preview.example.com///', 'https://hooks.meudominio.pt/'),
    {
      brandedWebhookUrl: 'https://hooks.meudominio.pt/webhooks/pagamentos-loja',
      liveIngestUrl: 'https://preview.example.com/webhooks/pagamentos-loja',
    }
  );
});


test('administrator has full admin control and custom staff permissions override role defaults', () => {
  assert.equal(hasPermission('admin', 'admin:manage_staff'), true);
  assert.equal(hasPermission('admin', 'admin:manage_notifications'), true);
  assert.equal(hasPermission('admin', 'admin:read_traffic'), true);
  assert.equal(hasPermission('support', 'admin:read_users', ['admin:read_users']), true);
  assert.equal(hasPermission('support', 'admin:manage_users', ['admin:read_users']), false);
  assert.equal(hasPermission('super_admin', 'admin:manage_staff', []), true);
});
