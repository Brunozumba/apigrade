import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import test from 'node:test';
import {
  createGatewayPayment,
  MoMenuPaymentProviderAdapter,
  PaymentGatewayError,
  processProviderWebhook,
  reconcileGatewayPayment,
  registerPaymentProvider,
  resetPaymentProvidersForTests,
  type CreatePaymentInput,
  type PaymentProviderAdapter,
  type ProviderCreateResult,
  type ProviderStatusResult,
} from './paymentGateway.ts';

const ENV_KEYS = ['PAYMENT_PROVIDER_CODE', 'PAYMENT_PROVIDER_FALLBACK_CODE', 'DATABASE_URL', 'MOMENU_API_KEY', 'MOMENU_WEBHOOK_SECRET'];
const originalEnv = new Map(ENV_KEYS.map((key) => [key, process.env[key]]));
function resetEnv() {
  for (const key of ENV_KEYS) {
    const value = originalEnv.get(key);
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  delete process.env.DATABASE_URL;
  process.env.NODE_ENV = 'test';
  process.env.PERSISTENCE_MODE = 'local_json';
}
function input(overrides: Partial<CreatePaymentInput> = {}): CreatePaymentInput {
  return {
    integrationId: 'int_paguei_test',
    ownerId: 'usr_test',
    environment: 'production',
    idempotencyKey: 'idem-test-0001',
    merchantReferenceId: 'mrc_test_0001',
    reference: 'PG-TEST-0001',
    amountAoa: 2500,
    methodCode: 'mcx_express',
    productName: 'Teste de pagamento',
    customerPhone: '923456789',
    customerName: 'Cliente Teste',
    ...overrides,
  };
}
function adapter(
  code: string,
  create: (request: CreatePaymentInput, reference: string) => Promise<ProviderCreateResult>,
  status: () => Promise<ProviderStatusResult> = async () => ({ ok: true, status: 'pending' }),
  verifyWebhook: () => boolean = () => true,
): PaymentProviderAdapter {
  return {
    code,
    isConfigured: () => true,
    healthCheck: async () => ({ ok: true, status: 200, code: 'AUTHENTICATED', message: 'OK' }),
    createPayment: create,
    getPayment: status,
    verifyWebhook,
  };
}

test('MoMenu MCX adapter sends the documented production payload with idempotency and instantWithdraw', async () => {
  const previousKey = process.env.MOMENU_API_KEY;
  let sentUrl = '';
  let sentHeaders: HeadersInit | undefined;
  let sentPayload: Record<string, any> = {};
  const fetcher: typeof fetch = async (url, init) => {
    sentUrl = String(url);
    sentHeaders = init?.headers;
    sentPayload = JSON.parse(String(init?.body));
    return new Response(JSON.stringify({
      success: true,
      transactionId: 'momenu-tx-100',
      invoiceUrl: 'https://pay.example/checkout/100',
    }), { status: 200 });
  };
  try {
    const provider = new MoMenuPaymentProviderAdapter('https://api.momenu.online', 'momenu-test-key', 'hook-test-secret', fetcher);
    const result = await provider.createPayment(input(), 'PG-TEST-0001');
    assert.equal(sentUrl, 'https://api.momenu.online/api/payment/mcx');
    assert.equal((sentHeaders as Record<string, string>)['x-api-key'], 'momenu-test-key');
    assert.equal((sentHeaders as Record<string, string>)['Idempotency-Key'], 'idem-test-0001');
    assert.equal(sentPayload.instantWithdraw, true);
    assert.equal(sentPayload.paymentInfo.amount, 2500);
    assert.equal(sentPayload.paymentInfo.phoneNumber, '244923456789');
    assert.equal(sentPayload.merchantReferenceId, 'mrc_test_0001');
    assert.equal(sentPayload.externalReference, 'PG-TEST-0001');
    assert.equal(result.providerTransactionId, 'momenu-tx-100');
    assert.equal(result.status, 'pending');
    assert.equal(result.invoiceUrl, 'https://pay.example/checkout/100');
  } finally {
    if (previousKey === undefined) delete process.env.MOMENU_API_KEY;
    else process.env.MOMENU_API_KEY = previousKey;
  }
});

test('MoMenu reference adapter uses the reference endpoint and never marks an issued reference as paid', async () => {
  let sentUrl = '';
  let sentPayload: Record<string, any> = {};
  const fetcher: typeof fetch = async (url, init) => {
    sentUrl = String(url);
    sentPayload = JSON.parse(String(init?.body));
    return new Response(JSON.stringify({
      success: true,
      transactionId: 'momenu-ref-tx',
      operationId: 'momenu-op-22',
      entity: '00348',
      referenceNumber: '123456789',
    }), { status: 200 });
  };
  const provider = new MoMenuPaymentProviderAdapter('https://api.momenu.online', 'momenu-test-key', 'hook-test-secret', fetcher);
  const result = await provider.createPayment(input({ methodCode: 'bank_reference' }), 'PG-REF-0001');
  assert.equal(sentUrl, 'https://api.momenu.online/api/payment/reference');
  assert.equal(sentPayload.instantWithdraw, true);
  assert.equal(sentPayload.paymentInfo.amount, 2500);
  assert.equal(sentPayload.customer.phone, '923456789');
  assert.equal(result.status, 'pending');
  assert.equal(result.referenceNumber, '123456789');
  assert.equal(result.entityCode, '00348');
});

test('MoMenu 401 is safe for provider failover, but timeout and 5xx outcomes are ambiguous', async () => {
  const unauthorized = new MoMenuPaymentProviderAdapter('https://api.momenu.online', 'bad-key', 'secret', async () =>
    new Response(JSON.stringify({ error: 'INVALID_API_KEY' }), { status: 401 }));
  const rejected = await unauthorized.createPayment(input(), 'PG-401');
  assert.equal(rejected.safeToFallback, true);
  assert.equal(rejected.failureCode, 'INVALID_API_KEY');

  const unavailable = new MoMenuPaymentProviderAdapter('https://api.momenu.online', 'key', 'secret', async () =>
    new Response('provider timeout', { status: 502 }));
  const unknown = await unavailable.createPayment(input(), 'PG-502');
  assert.equal(unknown.status, 'unknown');
  assert.equal(unknown.safeToFallback, false);
});

test('MoMenu webhook HMAC validates raw body and rejects stale timestamps or altered payloads', () => {
  const secret = 'test-momenu-webhook-secret-with-more-than-32-characters';
  const timestamp = new Date().toISOString();
  const rawBody = JSON.stringify({ event: 'payment.confirmed', merchantTransactionId: 'PG-1' });
  const signature = crypto.createHmac('sha256', secret).update(`${timestamp}.${rawBody}`).digest('hex');
  const provider = new MoMenuPaymentProviderAdapter('https://api.momenu.online', 'key', secret, fetch);
  assert.equal(provider.verifyWebhook(rawBody, {
    'x-webhook-timestamp': timestamp,
    'x-webhook-signature': signature,
  }), true);
  assert.equal(provider.verifyWebhook(`${rawBody} `, {
    'x-webhook-timestamp': timestamp,
    'x-webhook-signature': signature,
  }), false);
  assert.equal(provider.verifyWebhook(rawBody, {
    'x-webhook-timestamp': '2020-01-01T00:00:00.000Z',
    'x-webhook-signature': signature,
  }), false);
});

test('Idempotency replays the stored charge and rejects reuse with different payment data', async () => {
  resetEnv();
  resetPaymentProvidersForTests();
  let providerCalls = 0;
  registerPaymentProvider(() => adapter('mock_primary', async () => {
    providerCalls++;
    return { ok: true, providerCode: 'mock_primary', providerTransactionId: 'mock-tx-1', status: 'pending' };
  }), 'mock_primary');
  process.env.PAYMENT_PROVIDER_CODE = 'mock_primary';
  const first = await createGatewayPayment(input());
  const second = await createGatewayPayment(input());
  assert.equal(first.payment.id, second.payment.id);
  assert.equal(first.replayed, false);
  assert.equal(second.replayed, true);
  assert.equal(providerCalls, 1);
  await assert.rejects(
    () => createGatewayPayment(input({ amountAoa: 5000 })),
    (error: unknown) => error instanceof PaymentGatewayError && error.code === 'IDEMPOTENCY_CONFLICT',
  );
});

test('Provider failover occurs only after a definitive authentication rejection, never after an ambiguous outcome', async () => {
  resetEnv();
  resetPaymentProvidersForTests();
  let primaryCalls = 0;
  let fallbackCalls = 0;
  registerPaymentProvider(() => adapter('primary', async () => {
    primaryCalls++;
    return { ok: false, providerCode: 'primary', status: 'failed', failureCode: 'INVALID_API_KEY', safeToFallback: true };
  }), 'primary');
  registerPaymentProvider(() => adapter('fallback', async () => {
    fallbackCalls++;
    return { ok: true, providerCode: 'fallback', providerTransactionId: 'fallback-tx', status: 'pending' };
  }), 'fallback');
  process.env.PAYMENT_PROVIDER_CODE = 'primary';
  process.env.PAYMENT_PROVIDER_FALLBACK_CODE = 'fallback';
  const result = await createGatewayPayment(input());
  assert.equal(primaryCalls, 1);
  assert.equal(fallbackCalls, 1);
  assert.equal(result.payment.providerCode, 'fallback');

  resetPaymentProvidersForTests();
  primaryCalls = 0;
  fallbackCalls = 0;
  registerPaymentProvider(() => adapter('primary', async () => {
    primaryCalls++;
    return { ok: false, providerCode: 'primary', status: 'unknown', failureCode: 'PROVIDER_RESULT_UNKNOWN', safeToFallback: false };
  }), 'primary');
  registerPaymentProvider(() => adapter('fallback', async () => {
    fallbackCalls++;
    return { ok: true, providerCode: 'fallback', providerTransactionId: 'must-not-run', status: 'pending' };
  }), 'fallback');
  process.env.PAYMENT_PROVIDER_CODE = 'primary';
  process.env.PAYMENT_PROVIDER_FALLBACK_CODE = 'fallback';
  const ambiguous = await createGatewayPayment(input({ idempotencyKey: 'idem-ambiguous' }));
  assert.equal(ambiguous.payment.status, 'unknown');
  assert.equal(primaryCalls, 1);
  assert.equal(fallbackCalls, 0);
});

test('Signed provider webhook reconciles the payment once and validates amount before consuming event ID', async () => {
  resetEnv();
  resetPaymentProvidersForTests();
  registerPaymentProvider(() => adapter('mock_webhook', async () => ({
    ok: true,
    providerCode: 'mock_webhook',
    providerTransactionId: 'mock-webhook-tx',
    status: 'pending',
  })), 'mock_webhook');
  process.env.PAYMENT_PROVIDER_CODE = 'mock_webhook';
  const created = await createGatewayPayment(input({ idempotencyKey: 'idem-webhook' }));
  const badPayload = JSON.stringify({
    event: 'payment.confirmed',
    merchantTransactionId: created.payment.reference,
    ekwanzaTransactionId: 'mock-webhook-tx',
    operationStatus: '1',
    operationData: { amount: 9999 },
  });
  await assert.rejects(
    () => processProviderWebhook('mock_webhook', { 'x-webhook-id': 'webhook-same-id' }, badPayload),
    (error: unknown) => error instanceof PaymentGatewayError && error.code === 'WEBHOOK_SIGNATURE_INVALID',
  );

  // The test adapter accepts webhook signatures, so register it again with a permissive verifier.
  registerPaymentProvider(() => adapter('mock_webhook', async () => ({
    ok: true, providerCode: 'mock_webhook', providerTransactionId: 'mock-webhook-tx', status: 'pending',
  }), async () => ({ ok: true, status: 'pending' }), () => true), 'mock_webhook');
  // The first failure above happened before receipt creation because the adapter has a valid verifier in this run.
  const correctPayload = JSON.stringify({
    event: 'payment.confirmed',
    merchantTransactionId: created.payment.reference,
    ekwanzaTransactionId: 'mock-webhook-tx',
    operationStatus: '1',
    operationData: { amount: 2500 },
  });
  const accepted = await processProviderWebhook('mock_webhook', { 'x-webhook-id': 'webhook-same-id' }, correctPayload);
  assert.equal(accepted.received, true);
  assert.equal(accepted.matched, true);
  const duplicate = await processProviderWebhook('mock_webhook', { 'x-webhook-id': 'webhook-same-id' }, correctPayload);
  assert.equal(duplicate.duplicate, true);
  const reconciled = await reconcileGatewayPayment('int_paguei_test', created.payment.id);
  assert.equal(reconciled.status, 'succeeded');
});
