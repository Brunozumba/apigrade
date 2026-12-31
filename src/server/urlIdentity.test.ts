import assert from 'node:assert/strict';
import test from 'node:test';
import { buildUrlDerivedIdentifier } from './urlIdentity.ts';

test('URL identifiers use hostname and resource path, not a person-entered name', () => {
  assert.equal(buildUrlDerivedIdentifier('https://api.example.com/v1/payments'), 'api-example-com-payments');
});

test('URL identifiers ignore version and numeric path segments', () => {
  assert.equal(buildUrlDerivedIdentifier('https://www.example.com/api/v2/123/orders'), 'example-com-api-orders');
});

test('URL identifiers are deterministic and bounded', () => {
  const url = 'https://api.example.com/' + 'a'.repeat(100);
  const first = buildUrlDerivedIdentifier(url);
  assert.equal(first, buildUrlDerivedIdentifier(url));
  assert.ok(first.length <= 72);
});

test('invalid URLs fall back to a neutral technical identifier', () => {
  assert.equal(buildUrlDerivedIdentifier('not a valid url'), 'external-api');
});
