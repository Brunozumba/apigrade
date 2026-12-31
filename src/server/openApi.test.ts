import test from 'node:test';
import assert from 'node:assert/strict';
import { parseOpenApiDocument } from './openApi.ts';

test('parses OpenAPI endpoints and chooses a GET polling URL', () => {
  const parsed = parseOpenApiDocument({
    openapi: '3.0.3',
    info: { title: 'Orders API', version: '1.0' },
    servers: [{ url: '/v1' }],
    paths: {
      '/orders': {
        get: { summary: 'List orders' },
        post: { operationId: 'createOrder' },
      },
      '/orders/{id}': {
        get: { description: 'Get one order' },
        delete: { summary: 'Delete order' },
      },
    },
  }, 'https://api.example.com/openapi.json');

  assert.ok(parsed);
  assert.equal(parsed.title, 'Orders API');
  assert.deepEqual(parsed.endpoints.map((item) => item.method), ['GET', 'POST', 'GET', 'DELETE']);
  assert.equal(parsed.pollingUrl, 'https://api.example.com/v1/orders');
});

test('supports Swagger 2 and ignores unrelated or malformed path entries', () => {
  const parsed = parseOpenApiDocument({
    swagger: '2.0',
    info: { title: 'Legacy API' },
    paths: {
      '/customers': { get: { operationId: 'listCustomers' } },
      'invalid': { post: {} },
      '/ignored': 'not-an-object',
    },
  }, 'https://api.example.com/swagger.json');

  assert.ok(parsed);
  assert.equal(parsed.endpoints.length, 1);
  assert.equal(parsed.pollingUrl, 'https://api.example.com/customers');
});

test('never trusts a cross-origin OpenAPI server URL for automatic polling', () => {
  const parsed = parseOpenApiDocument({
    openapi: '3.1.0',
    info: { title: 'Unsafe server' },
    servers: [{ url: 'https://internal.example.net/api' }],
    paths: { '/records': { get: {} } },
  }, 'https://api.example.com/openapi.json');

  assert.ok(parsed);
  assert.equal(parsed.pollingUrl, 'https://api.example.com/records');
});

test('returns null for non-OpenAPI or invalid documents', () => {
  assert.equal(parseOpenApiDocument({ paths: {} }, 'https://api.example.com/openapi.json'), null);
  assert.equal(parseOpenApiDocument(null, 'https://api.example.com/openapi.json'), null);
});

test('keeps a versioned base path when the OpenAPI spec has no servers', () => {
  const parsed = parseOpenApiDocument({
    openapi: '3.0.0',
    info: { title: 'Versioned API' },
    paths: { '/records': { get: { summary: 'List records' } } },
  }, 'https://api.example.com/v2/openapi.json');
  assert.ok(parsed);
  assert.equal(parsed.pollingUrl, 'https://api.example.com/v2/records');
});

test('does not choose a parameterized GET endpoint for automatic polling', () => {
  const parsed = parseOpenApiDocument({
    openapi: '3.0.0',
    info: { title: 'Parameterized API' },
    paths: { '/records/{recordId}': { get: { summary: 'Get record' } } },
  }, 'https://api.example.com/openapi.json');
  assert.ok(parsed);
  assert.equal(parsed.pollingUrl, null);
});
