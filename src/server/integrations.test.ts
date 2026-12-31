import test from 'node:test';
import assert from 'node:assert/strict';
import { applyIntegrationRouteRules } from './integrationsRoutes.ts';

test('integration route filters match nested fields and reject non-matching events', () => {
  const payload = { type: 'payment.completed', data: { status: 'paid', id: 'pay_123' } };
  const accepted = applyIntegrationRouteRules(payload, { 'data.status': 'paid' }, {});
  assert.equal(accepted.matched, true);
  const rejected = applyIntegrationRouteRules(payload, { 'data.status': 'failed' }, {});
  assert.equal(rejected.matched, false);
});

test('integration route transformations rename, add and remove JSON fields without executing code', () => {
  const payload = { data: { paymentId: 'pay_123', internal: 'private' } };
  const result = applyIntegrationRouteRules(payload, {}, {
    rename: { 'data.paymentId': 'payment_id' },
    add: { source: 'ApiGrade' },
    remove: ['data.internal'],
  });
  assert.equal(result.matched, true);
  assert.deepEqual(result.payload, { data: {}, payment_id: 'pay_123', source: 'ApiGrade' });
});

test('integration route transformations reject prototype-pollution paths', () => {
  assert.throws(() => applyIntegrationRouteRules({ value: 1 }, {}, {
    add: { '__proto__.polluted': true },
  }), /Caminho de campo inválido/);
});
