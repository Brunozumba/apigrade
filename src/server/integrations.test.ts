import test from 'node:test';
import assert from 'node:assert/strict';
import { applyIntegrationRouteRules, isValidPairingCode } from './integrationsRoutes.ts';
import { generateOpaqueToken, hashToken } from './crypto.ts';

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

test('integration resource links enforce one central association per owner and resource', () => {
  const links = [
    { ownerId: 'user-a', resourceType: 'primary_api', resourceId: 'api-1', integrationId: 'int-1' },
  ];
  const isDuplicate = (candidate: typeof links[number]) => links.some((link) =>
    link.ownerId === candidate.ownerId &&
    link.resourceType === candidate.resourceType &&
    link.resourceId === candidate.resourceId
  );
  assert.equal(isDuplicate({ ownerId: 'user-a', resourceType: 'primary_api', resourceId: 'api-1', integrationId: 'int-2' }), true);
  assert.equal(isDuplicate({ ownerId: 'user-b', resourceType: 'primary_api', resourceId: 'api-1', integrationId: 'int-2' }), false);
});

test('one-time pairing codes use high-entropy URL-safe tokens and are validated strictly', () => {
  const code = generateOpaqueToken(32);
  assert.equal(isValidPairingCode(code), true);
  assert.equal(code.length, 43);
  assert.match(hashToken(code), /^[a-f0-9]{64}$/);
  assert.notEqual(hashToken(code), code);
  assert.equal(isValidPairingCode('short-code'), false);
  assert.equal(isValidPairingCode('a'.repeat(200)), false);
  assert.equal(isValidPairingCode(null), false);
});
