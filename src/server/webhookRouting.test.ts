import assert from 'node:assert/strict';
import test from 'node:test';
import { resolveUniqueDefaultInboundWebhook } from './webhookRouting.ts';

const webhook = {
  id: 'wh_test',
  name: 'MoMenu receiver',
  slug: 'bruno-webhook',
  ingestToken: 'token_test',
  direction: 'inbound',
  status: 'active',
};

test('bare /webhooks resolves to the only active inbound webhook', () => {
  const result = resolveUniqueDefaultInboundWebhook([webhook]);
  assert.equal(result.ok, true);
  if (result.ok) {
    assert.equal(result.webhook.slug, 'bruno-webhook');
    assert.equal(result.webhook.id, 'wh_test');
  }
});

test('bare /webhooks rejects when there is no active inbound webhook', () => {
  assert.deepEqual(resolveUniqueDefaultInboundWebhook([]), {
    ok: false,
    reason: 'not_found',
    count: 0,
  });
  assert.deepEqual(resolveUniqueDefaultInboundWebhook([{ ...webhook, status: 'disabled' }]), {
    ok: false,
    reason: 'not_found',
    count: 0,
  });
  assert.deepEqual(resolveUniqueDefaultInboundWebhook([{ ...webhook, direction: 'outbound' }]), {
    ok: false,
    reason: 'not_found',
    count: 0,
  });
});

test('bare /webhooks rejects ambiguous active inbound webhooks', () => {
  const result = resolveUniqueDefaultInboundWebhook([
    webhook,
    { ...webhook, id: 'wh_test_2', slug: 'another-webhook' },
  ]);
  assert.deepEqual(result, { ok: false, reason: 'ambiguous', count: 2 });
});

test('inactive and outbound webhooks do not create ambiguity', () => {
  const result = resolveUniqueDefaultInboundWebhook([
    webhook,
    { ...webhook, id: 'wh_disabled', slug: 'disabled-hook', status: 'disabled' },
    { ...webhook, id: 'wh_out', slug: 'outbound-hook', direction: 'outbound' },
  ]);
  assert.equal(result.ok, true);
});
