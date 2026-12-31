import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import test from 'node:test';
import {
  createGatewayPayment,
  AppyPayPaymentProviderAdapter,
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

const ENV_KEYS = ['PAYMENT_PROVIDER_CODE', 'PAYMENT_PROVIDER_FALLBACK_CODE', 'DATABASE_URL', 'APIGRADE_ENCRYPTION_KEY', 'APIGRADE_REQUIRE_ENCRYPTION_KEY', 'APIGRADE_ALLOW_EPHEMERAL_KEY', 'MOMENU_API_KEY', 'MOMENU_WEBHOOK_SECRET', 'APPYPAY_CLIENT_ID', 'APPYPAY_CLIENT_SECRET', 'APPYPAY_GPO_API_KEY', 'APPYPAY_REF_API_KEY', 'APPYPAY_WEBHOOK_USERNAME', 'APPYPAY_WEBHOOK_PASSWORD', 'APPYPAY_SANDBOX_CLIENT_ID', 'APPYPAY_SANDBOX_CLIENT_SECRET', 'APPYPAY_SANDBOX_GPO_API_KEY', 'APPYPAY_SANDBOX_REF_API_KEY', 'APPYPAY_SANDBOX_WEBHOOK_USERNAME', 'APPYPAY_SANDBOX_WEBHOOK_PASSWORD'];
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
  resetEnv();
  process.env.MOMENU_API_BASE_URL = 'https://api.momenu.online';
  process.env.MOMENU_API_KEY = 'momenu-test-key';
  process.env.MOMENU_WEBHOOK_SECRET = 'hook-test-secret';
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
    const provider = new MoMenuPaymentProviderAdapter(fetcher);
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
    resetEnv();
  }
});

test('MoMenu reference adapter uses the reference endpoint and never marks an issued reference as paid', async () => {
  resetEnv();
  process.env.MOMENU_API_BASE_URL = 'https://api.momenu.online';
  process.env.MOMENU_API_KEY = 'momenu-test-key';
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
  const provider = new MoMenuPaymentProviderAdapter(fetcher);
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
  resetEnv();
  process.env.MOMENU_API_BASE_URL = 'https://api.momenu.online';
  process.env.MOMENU_API_KEY = 'bad-key';
  const unauthorized = new MoMenuPaymentProviderAdapter(async () =>
    new Response(JSON.stringify({ error: 'INVALID_API_KEY' }), { status: 401 }));
  const rejected = await unauthorized.createPayment(input(), 'PG-401');
  assert.equal(rejected.safeToFallback, true);
  assert.equal(rejected.failureCode, 'INVALID_API_KEY');

  process.env.MOMENU_API_KEY = 'key';
  const unavailable = new MoMenuPaymentProviderAdapter(async () =>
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
  resetEnv();
  process.env.MOMENU_API_BASE_URL = 'https://api.momenu.online';
  process.env.MOMENU_API_KEY = 'key';
  process.env.MOMENU_WEBHOOK_SECRET = secret;
  const provider = new MoMenuPaymentProviderAdapter(fetch);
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
    (error: unknown) => error instanceof PaymentGatewayError && error.code === 'WEBHOOK_AMOUNT_MISMATCH',
  );

  // The amount mismatch is rejected before the event ID is reserved, so a corrected delivery can be processed.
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
  const reconciled = await reconcileGatewayPayment('int_paguei_test', String(created.payment.id));
  assert.equal(reconciled.status, 'succeeded');
});


test('AppyPay Sandbox adapter obtains and caches OAuth token, then creates an MCX charge using API v2.0', async () => {
  resetEnv();
  resetPaymentProvidersForTests();
  process.env.APPYPAY_SANDBOX_CLIENT_ID = 'sandbox-client-id';
  process.env.APPYPAY_SANDBOX_CLIENT_SECRET = 'sandbox-client-secret';
  process.env.APPYPAY_SANDBOX_GPO_API_KEY = 'sandbox-gpo-api-key';
  process.env.APPYPAY_SANDBOX_REF_API_KEY = 'sandbox-ref-api-key';
  let tokenCalls = 0;
  const calls: Array<{ url: string; method: string; headers: Record<string, string>; body?: string }> = [];
  const fetcher: typeof fetch = async (url, init) => {
    const target = String(url);
    const method = String(init?.method || 'GET');
    const headers = (init?.headers || {}) as Record<string, string>;
    calls.push({ url: target, method, headers, body: typeof init?.body === 'string' ? init.body : undefined });
    if (target.includes('/oauth2/token')) {
      tokenCalls++;
      return new Response(JSON.stringify({ access_token: 'appy-sandbox-token', expires_in: '3599' }), { status: 200 });
    }
    return new Response(JSON.stringify({
      id: 'appy-charge-uuid-1',
      merchantTransactionId: 'ABCDEF123456789',
      responseStatus: { successful: true, status: 'Success', code: 101, message: 'Accepted', source: 'GPO' },
    }), { status: 200 });
  };
  const provider = new AppyPayPaymentProviderAdapter(fetcher);
  const first = await provider.createPayment(input({ environment: 'test' }), 'PG-APPY-001');
  const second = await provider.createPayment(input({ environment: 'test', idempotencyKey: 'idem-appy-0002' }), 'PG-APPY-002');
  assert.equal(tokenCalls, 1);
  assert.equal(calls[0].url, 'https://login.microsoftonline.com/appypaydev.onmicrosoft.com/oauth2/token');
  assert.equal(calls[1].url, 'https://gwy-api-tst.appypay.co.ao/v2.0/charges');
  assert.equal(calls[1].headers.Authorization, 'Bearer appy-sandbox-token');
  assert.equal(first.providerCode, 'appypay');
  assert.equal(first.status, 'pending');
  assert.equal(first.providerTransactionId?.length, 15);
  const payload = JSON.parse(String(calls[1].body));
  assert.equal(payload.currency, 'AOA');
  assert.equal(payload.paymentMethod, 'GPO_sandbox-gpo-api-key');
  assert.equal(payload.paymentInfo.phoneNumber, '923456789');
  assert.equal(second.status, 'pending');
});

test('AppyPay Sandbox bank reference uses REF method, stable numeric reference and 72-hour due date', async () => {
  resetEnv();
  process.env.APPYPAY_SANDBOX_CLIENT_ID = 'sandbox-client-id-ref';
  process.env.APPYPAY_SANDBOX_CLIENT_SECRET = 'sandbox-client-secret-ref';
  process.env.APPYPAY_SANDBOX_REF_API_KEY = 'sandbox-ref-api-key';
  let requestPayload: Record<string, any> = {};
  const fetcher: typeof fetch = async (url, init) => {
    if (String(url).includes('/oauth2/token')) {
      return new Response(JSON.stringify({ access_token: 'appy-ref-token', expires_in: '3599' }), { status: 200 });
    }
    requestPayload = JSON.parse(String(init?.body));
    return new Response(JSON.stringify({
      id: 'appy-reference-id',
      responseStatus: {
        successful: true,
        status: 'Success',
        code: 101,
        source: 'REF',
        reference: { entity: '00348', referenceNumber: requestPayload.paymentInfo.referenceNumber },
      },
    }), { status: 200 });
  };
  const provider = new AppyPayPaymentProviderAdapter(fetcher);
  const result = await provider.createPayment(input({ environment: 'test', methodCode: 'bank_reference' }), 'PG-APPY-REF');
  assert.equal(result.status, 'pending');
  assert.equal(result.entityCode, '00348');
  assert.equal(result.referenceNumber, requestPayload.paymentInfo.referenceNumber);
  assert.match(requestPayload.paymentInfo.referenceNumber, /^\d{9}$/);
  assert.equal(requestPayload.paymentMethod, 'REF_sandbox-ref-api-key');
  const dueDate = Date.parse(requestPayload.paymentInfo.dueDate);
  assert.ok(dueDate > Date.now() + 71 * 60 * 60 * 1000);
  assert.ok(dueDate < Date.now() + 73 * 60 * 60 * 1000);
});

test('AppyPay status lookup only marks code 100 as paid and checks the same environment', async () => {
  resetEnv();
  process.env.APPYPAY_SANDBOX_CLIENT_ID = 'sandbox-status-id';
  process.env.APPYPAY_SANDBOX_CLIENT_SECRET = 'sandbox-status-secret';
  const urls: string[] = [];
  let paid = false;
  const fetcher: typeof fetch = async (url) => {
    const target = String(url);
    urls.push(target);
    if (target.includes('/oauth2/token')) return new Response(JSON.stringify({ access_token: 'appy-status-token', expires_in: 3600 }), { status: 200 });
    return new Response(JSON.stringify({
      merchantTransactionId: 'ABCDEF123456789',
      responseStatus: { successful: true, status: 'Success', code: paid ? 100 : 101 },
    }), { status: 200 });
  };
  const provider = new AppyPayPaymentProviderAdapter(fetcher);
  const pending = await provider.getPayment('ABCDEF123456789', 'test');
  assert.equal(pending.status, 'pending');
  paid = true;
  // Cached token means only GET calls are repeated; status code is read on each query.
  const confirmed = await provider.getPayment('ABCDEF123456789', 'test');
  assert.equal(confirmed.status, 'succeeded');
  assert.ok(urls.includes('https://gwy-api-tst.appypay.co.ao/v2.0/charges/ABCDEF123456789'));
  assert.ok(!urls.some((url) => url.includes('gwy-api.appypay.co.ao/v2.0')));
});

test('AppyPay Basic webhook authentication validates configured account credentials', () => {
  resetEnv();
  process.env.APPYPAY_WEBHOOK_USERNAME = 'paguei-webhook';
  process.env.APPYPAY_WEBHOOK_PASSWORD = 'correct-basic-password';
  const provider = new AppyPayPaymentProviderAdapter(async () => new Response('{}', { status: 200 }));
  const header = `Basic ${Buffer.from('paguei-webhook:correct-basic-password').toString('base64')}`;
  assert.equal(provider.verifyWebhook('{}', { authorization: header }), true);
  assert.equal(provider.verifyWebhook('{}', { authorization: `Basic ${Buffer.from('wrong:correct-basic-password').toString('base64')}` }), false);
  assert.equal(provider.verifyWebhook('{}', { authorization: 'Bearer invalid' }), false);
});

test('AppyPay fallback is used after a definitive MoMenu API-key rejection, not a timeout', async () => {
  resetEnv();
  resetPaymentProvidersForTests();
  process.env.PAYMENT_PROVIDER_CODE = 'mock_momenu';
  process.env.PAYMENT_PROVIDER_FALLBACK_CODE = 'appypay';
  process.env.APPYPAY_SANDBOX_CLIENT_ID = 'fallback-client';
  process.env.APPYPAY_SANDBOX_CLIENT_SECRET = 'fallback-secret';
  process.env.APPYPAY_SANDBOX_GPO_API_KEY = 'fallback-gpo-key';
  let fallbackCalls = 0;
  registerPaymentProvider(() => adapter('mock_momenu', async () => ({
    ok: false, providerCode: 'mock_momenu', status: 'failed', failureCode: 'INVALID_API_KEY', safeToFallback: true,
  })), 'mock_momenu');
  registerPaymentProvider(() => new AppyPayPaymentProviderAdapter(async (url, init) => {
    fallbackCalls++;
    if (String(url).includes('/oauth2/token')) return new Response(JSON.stringify({ access_token: 'fallback-token', expires_in: 3600 }), { status: 200 });
    return new Response(JSON.stringify({
      id: 'appy-fallback-id',
      responseStatus: { successful: true, status: 'Success', code: 101, source: 'GPO' },
    }), { status: 200 });
  }), 'appypay');
  const result = await createGatewayPayment(input({ environment: 'test', idempotencyKey: 'idem-appypay-fallback' }));
  assert.equal(result.payment.providerCode, 'appypay');
  assert.equal(result.payment.status, 'pending');
  assert.equal(fallbackCalls, 2);
});


test('AppyPay webhook is deduplicated and final status is confirmed by a second GET request', async () => {
  resetEnv();
  resetPaymentProvidersForTests();
  process.env.PAYMENT_PROVIDER_CODE = 'appypay';
  process.env.APPYPAY_CLIENT_ID = 'appy-webhook-client';
  process.env.APPYPAY_CLIENT_SECRET = 'appy-webhook-secret';
  process.env.APPYPAY_GPO_API_KEY = 'appy-webhook-gpo-key';
  process.env.APPYPAY_WEBHOOK_USERNAME = 'paguei-webhook';
  process.env.APPYPAY_WEBHOOK_PASSWORD = 'paguei-webhook-password';
  const urls: string[] = [];
  const fetcher: typeof fetch = async (url, init) => {
    const target = String(url);
    urls.push(target);
    if (target.includes('/oauth2/token')) {
      return new Response(JSON.stringify({ access_token: 'appy-webhook-token', expires_in: 3600 }), { status: 200 });
    }
    if (target.endsWith('/v2.0/charges')) {
      return new Response(JSON.stringify({
        id: 'appy-webhook-charge-id',
        responseStatus: { successful: true, status: 'Success', code: 101, source: 'GPO' },
      }), { status: 200 });
    }
    if (target.includes('/v2.0/charges/')) {
      return new Response(JSON.stringify({
        merchantTransactionId: target.split('/').pop(),
        amount: 2500,
        responseStatus: {
          successful: true,
          status: 'Success',
          code: 100,
          source: 'GPO',
          message: 'Payment completed',
        },
      }), { status: 200 });
    }
    return new Response('{}', { status: 404 });
  };
  registerPaymentProvider(() => new AppyPayPaymentProviderAdapter(fetcher), 'appypay');
  const created = await createGatewayPayment(input({ idempotencyKey: 'idem-appy-webhook' }));
  assert.equal(created.payment.status, 'pending');
  const merchantTransactionId = String(created.payment.providerTransactionId);
  const rawBody = JSON.stringify({
    id: 'appy-event-001',
    merchantTransactionId,
    amount: 2500,
    reference: { entity: '00348', referenceNumber: '123456789' },
    responseStatus: { successful: true, status: 'Success', code: 100, source: 'GPO' },
  });
  const authorization = `Basic ${Buffer.from('paguei-webhook:paguei-webhook-password').toString('base64')}`;
  const accepted = await processProviderWebhook('appypay', { authorization, 'x-webhook-id': 'appy-event-001' }, rawBody);
  assert.equal(accepted.received, true);
  assert.equal(accepted.matched, true);
  const duplicate = await processProviderWebhook('appypay', { authorization, 'x-webhook-id': 'appy-event-001' }, rawBody);
  assert.equal(duplicate.duplicate, true);
  const reconciled = await reconcileGatewayPayment('int_paguei_test', String(created.payment.id));
  assert.equal(reconciled.status, 'succeeded');
  assert.equal(reconciled.entityCode, '00348');
  assert.equal(reconciled.referenceNumber, '123456789');
  assert.ok(urls.some(url => url.endsWith(`/v2.0/charges/${merchantTransactionId}`)));
});


test('production callback payment is blocked when persistent encryption key is missing', async () => {
  const { assertEncryptionKeyReady } = await import('./crypto.ts');
  const previousNodeEnv = process.env.NODE_ENV;
  const previousKey = process.env.APIGRADE_ENCRYPTION_KEY;
  const previousStrict = process.env.APIGRADE_REQUIRE_ENCRYPTION_KEY;
  const previousEphemeral = process.env.APIGRADE_ALLOW_EPHEMERAL_KEY;
  try {
    process.env.NODE_ENV = 'production';
    process.env.APIGRADE_REQUIRE_ENCRYPTION_KEY = 'true';
    process.env.APIGRADE_ALLOW_EPHEMERAL_KEY = 'false';
    delete process.env.APIGRADE_ENCRYPTION_KEY;
    assert.throws(() => assertEncryptionKeyReady({ strict: true }));
    process.env.APIGRADE_ENCRYPTION_KEY = 'a'.repeat(64);
    assert.doesNotThrow(() => assertEncryptionKeyReady({ strict: true }));
  } finally {
    if (previousNodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = previousNodeEnv;
    if (previousKey === undefined) delete process.env.APIGRADE_ENCRYPTION_KEY;
    else process.env.APIGRADE_ENCRYPTION_KEY = previousKey;
    if (previousStrict === undefined) delete process.env.APIGRADE_REQUIRE_ENCRYPTION_KEY;
    else process.env.APIGRADE_REQUIRE_ENCRYPTION_KEY = previousStrict;
    if (previousEphemeral === undefined) delete process.env.APIGRADE_ALLOW_EPHEMERAL_KEY;
    else process.env.APIGRADE_ALLOW_EPHEMERAL_KEY = previousEphemeral;
  }
});
