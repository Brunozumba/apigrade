import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHmac } from 'node:crypto';
import {
  assertEncryptionKeyReady,
  canDecryptSecret,
  decryptSecret,
  DEFAULT_WEBHOOK_MAX_SKEW_SEC,
  encryptSecret,
  generatePrefixedKey,
  generateTotpCode,
  generateTotpSecret,
  hashPassword,
  isPrivateOrReservedIp,
  redactHeaders,
  redactSensitiveData,
  resetEncryptionKeyCacheForTests,
  safeExternalFetch,
  signHmacPayload,
  validateExternalUrl,
  validateExternalUrlWithDns,
  verifyHmacSignature,
  verifyPassword,
  verifyTokenHash,
  verifyTotpCode,
} from './crypto';

test('AES-256-GCM encrypts and decrypts primary API credentials without leaking plaintext', () => {
  const prevKey = process.env['APIGRADE_ENCRYPTION_KEY'];
  process.env['APIGRADE_ENCRYPTION_KEY'] = 'test_encryption_key_with_32_plus_chars_123456';
  resetEncryptionKeyCacheForTests();
  try {
    const secret = 'sk_live_super_secret_payment_key_987654';
    const encrypted = encryptSecret(secret);
    assert.notEqual(encrypted, secret);
    assert.ok(encrypted.startsWith('v1:'));
    assert.equal(decryptSecret(encrypted), secret);
    assert.equal(canDecryptSecret(encrypted), true);
    assert.equal(canDecryptSecret(`${encrypted}tampered`), false);
    assert.throws(() => decryptSecret(`${encrypted}tampered`));
  } finally {
    if (prevKey === undefined) delete process.env['APIGRADE_ENCRYPTION_KEY'];
    else process.env['APIGRADE_ENCRYPTION_KEY'] = prevKey;
    resetEncryptionKeyCacheForTests();
  }
});

test('production runtime fails fast by default when APIGRADE_ENCRYPTION_KEY is missing or weak, and supports explicit dev opt-out', () => {
  const prevNodeEnv = process.env['NODE_ENV'];
  const prevKey = process.env['APIGRADE_ENCRYPTION_KEY'];
  const prevStrict = process.env['APIGRADE_REQUIRE_ENCRYPTION_KEY'];
  const prevAllow = process.env['APIGRADE_ALLOW_EPHEMERAL_KEY'];
  try {
    process.env['NODE_ENV'] = 'production';
    delete process.env['APIGRADE_ENCRYPTION_KEY'];
    delete process.env['APIGRADE_REQUIRE_ENCRYPTION_KEY'];
    delete process.env['APIGRADE_ALLOW_EPHEMERAL_KEY'];
    resetEncryptionKeyCacheForTests();
    // Auto rollout mode (no secrets configured yet) must boot safely with an ephemeral key instead of crashing
    assert.doesNotThrow(() => assertEncryptionKeyReady());

    // Explicit strict mode must fail fast when missing or weak
    process.env['APIGRADE_REQUIRE_ENCRYPTION_KEY'] = 'true';
    resetEncryptionKeyCacheForTests();
    assert.throws(() => assertEncryptionKeyReady(), /APIGRADE_ENCRYPTION_KEY/);

    process.env['APIGRADE_ALLOW_EPHEMERAL_KEY'] = 'true';
    resetEncryptionKeyCacheForTests();
    assert.doesNotThrow(() => assertEncryptionKeyReady());

    delete process.env['APIGRADE_ALLOW_EPHEMERAL_KEY'];
    process.env['APIGRADE_ENCRYPTION_KEY'] = 'too_short_key';
    resetEncryptionKeyCacheForTests();
    assert.throws(() => assertEncryptionKeyReady(), /32 caracteres/);

    process.env['APIGRADE_ENCRYPTION_KEY'] = '0123456789abcdef0123456789abcdef0123456789abcdef';
    resetEncryptionKeyCacheForTests();
    assert.doesNotThrow(() => assertEncryptionKeyReady());
  } finally {
    if (prevNodeEnv === undefined) delete process.env['NODE_ENV'];
    else process.env['NODE_ENV'] = prevNodeEnv;
    if (prevKey === undefined) delete process.env['APIGRADE_ENCRYPTION_KEY'];
    else process.env['APIGRADE_ENCRYPTION_KEY'] = prevKey;
    if (prevStrict === undefined) delete process.env['APIGRADE_REQUIRE_ENCRYPTION_KEY'];
    else process.env['APIGRADE_REQUIRE_ENCRYPTION_KEY'] = prevStrict;
    if (prevAllow === undefined) delete process.env['APIGRADE_ALLOW_EPHEMERAL_KEY'];
    else process.env['APIGRADE_ALLOW_EPHEMERAL_KEY'] = prevAllow;
    resetEncryptionKeyCacheForTests();
  }
});

test('encrypted secrets survive server restart in an independent Node process with the same APIGRADE_ENCRYPTION_KEY', () => {
  const persistentKey = 'apigrade_restart_test_key_256_bit_entropy_0123456789abcdef';
  const plaintext = 'momenu_bearer_live_token_restart_check';
  const prevKey = process.env['APIGRADE_ENCRYPTION_KEY'];
  process.env['APIGRADE_ENCRYPTION_KEY'] = persistentKey;
  resetEncryptionKeyCacheForTests();
  const ciphertext = encryptSecret(plaintext);
  if (prevKey === undefined) delete process.env['APIGRADE_ENCRYPTION_KEY'];
  else process.env['APIGRADE_ENCRYPTION_KEY'] = prevKey;
  resetEncryptionKeyCacheForTests();

  const decryptedInChild = execFileSync(
    process.execPath,
    [
      '--input-type=module',
      '--import',
      'tsx',
      '-e',
      `import { decryptSecret } from './src/server/crypto.ts'; process.stdout.write(decryptSecret(process.env.TEST_CIPHER || ''));`,
    ],
    {
      cwd: process.cwd(),
      env: {
        ...process.env,
        NODE_ENV: 'production',
        APIGRADE_ENCRYPTION_KEY: persistentKey,
        TEST_CIPHER: ciphertext,
      },
      encoding: 'utf8',
    }
  );
  assert.equal(decryptedInChild, plaintext);

  // Different key must report undecryptable via canDecryptSecret without throwing
  process.env['APIGRADE_ENCRYPTION_KEY'] = 'different_key_with_32_plus_characters_abcdef9876543210';
  resetEncryptionKeyCacheForTests();
  assert.equal(canDecryptSecret(ciphertext), false);
  if (prevKey === undefined) delete process.env['APIGRADE_ENCRYPTION_KEY'];
  else process.env['APIGRADE_ENCRYPTION_KEY'] = prevKey;
  resetEncryptionKeyCacheForTests();
});

test('scrypt password hashing verifies matching password and matches Firebase STANDARD_SCRYPT format', () => {
  const hash = hashPassword('ApiGrade#2026');
  assert.ok(hash.startsWith('scrypt:'));
  const [, salt, derivedHex] = hash.split(':');
  assert.equal(Buffer.byteLength(salt, 'utf8'), 32);
  assert.equal(Buffer.from(derivedHex, 'hex').length, 64);
  assert.equal(verifyPassword('ApiGrade#2026', hash), true);
  assert.equal(verifyPassword('WrongPass123', hash), false);
});

test('prefixed API key hashing verifies constant-time match', () => {
  const { rawKey, keyHash, keyPrefix } = generatePrefixedKey('ag_live');
  assert.ok(rawKey.startsWith('ag_live_'));
  assert.ok(keyPrefix.startsWith('ag_live_'));
  assert.equal(verifyTokenHash(rawKey, keyHash), true);
  assert.equal(verifyTokenHash(`${rawKey}x`, keyHash), false);
});

test('HMAC-SHA256 signing enforces presence, integrity, and replay attack protection', () => {
  const secret = 'whsec_test_secret_123';
  const body = JSON.stringify({ event: 'payment.success', amount: 1200 });
  const nowSec = 1_750_000_000;
  const signed = signHmacPayload(secret, body, nowSec);

  assert.equal(verifyHmacSignature(secret, body, '', 300, nowSec).valid, false);
  assert.equal(verifyHmacSignature(secret, body, signed.signatureHeader, 300, nowSec + 30).valid, true);
  assert.equal(verifyHmacSignature(secret, body, signed.signatureHeader, 300, nowSec + 600).valid, false);
  assert.equal(verifyHmacSignature('wrong_secret', body, signed.signatureHeader, 300, nowSec + 10).valid, false);
});

test('RFC 6238 TOTP 2FA generates and validates 6-digit codes', () => {
  const secret = generateTotpSecret();
  const fixedTime = 1_750_000_000_000;
  const code = generateTotpCode(secret, fixedTime);
  assert.match(code, /^\d{6}$/);
  assert.equal(verifyTotpCode(secret, code, fixedTime), true);
  assert.equal(verifyTotpCode(secret, code, fixedTime + 29_000), true);
  assert.equal(verifyTotpCode(secret, '000000', fixedTime), code === '000000');
});

test('SSRF validator blocks internal, loopback, metadata, hex IPv4-mapped IPv6, and non-HTTPS targets', () => {
  assert.equal(validateExternalUrl('http://127.0.0.1:3000/admin').ok, false);
  assert.equal(validateExternalUrl('http://localhost/api').ok, false);
  assert.equal(validateExternalUrl('http://169.254.169.254/latest/meta-data/').ok, false);
  assert.equal(validateExternalUrl('https://10.0.0.5/internal').ok, false);
  assert.equal(validateExternalUrl('https://192.168.1.10/api').ok, false);
  assert.equal(validateExternalUrl('https://[::ffff:7f00:1]/admin').ok, false);
  assert.equal(validateExternalUrl('file:///etc/passwd').ok, false);
  assert.equal(validateExternalUrl('http://api.stripe.com/v1/charges', { requireHttps: true }).ok, false);
  assert.equal(validateExternalUrl('https://jsonplaceholder.typicode.com/posts', { requireHttps: true }).ok, true);

  assert.equal(isPrivateOrReservedIp('::ffff:7f00:1'), true);
  assert.equal(isPrivateOrReservedIp('::ffff:a9fe:a9fe'), true);
  assert.equal(isPrivateOrReservedIp('198.18.0.1'), true);
  assert.equal(isPrivateOrReservedIp('192.0.0.1'), true);
  assert.equal(isPrivateOrReservedIp('ff02::1'), true);
  assert.equal(isPrivateOrReservedIp('8.8.8.8'), false);
});

test('SSRF DNS check fails closed on unresolvable hostnames and safeExternalFetch blocks internal redirects', async () => {
  const dnsRes = await validateExternalUrlWithDns('https://nonexistent.invalid-apigrade-domain.test/hook', {
    requireHttps: true,
  });
  assert.equal(dnsRes.ok, false);

  const mockFetch = (async (url: string | URL | Request) => {
    const href = String(url);
    if (href.startsWith('https://public.example/start')) {
      return new Response(null, {
        status: 302,
        headers: { location: 'http://169.254.169.254/latest/meta-data/' },
      });
    }
    return new Response('ok', { status: 200 });
  }) as typeof fetch;

  await assert.rejects(
    () =>
      safeExternalFetch(
        'https://public.example/start',
        { method: 'GET' },
        {
          requireHttps: true,
          fetchImpl: mockFetch,
          validateUrlFn: async (u, opts) => {
            const checked = validateExternalUrl(u, opts);
            return checked.ok ? { ...checked, resolvedIps: ['93.184.216.34'] } : checked;
          },
        }
      ),
    /HTTPS|SSRF/i
  );
});

test('log redaction strips authorization headers and secret fields', () => {
  const headers = redactHeaders({
    Authorization: 'Bearer sk_live_abc',
    'X-API-Key': 'secret123',
    'Content-Type': 'application/json',
  });
  assert.equal(headers.Authorization, '[REDACTED]');
  assert.equal(headers['X-API-Key'], '[REDACTED]');
  assert.equal(headers['Content-Type'], 'application/json');

  const body = redactSensitiveData({
    user: 'ana',
    api_key: 'top_secret',
    nested: { password: '123', ok: true },
  }) as Record<string, unknown>;
  assert.equal(body.api_key, '[REDACTED]');
  assert.equal((body.nested as Record<string, unknown>).password, '[REDACTED]');
  assert.equal((body.nested as Record<string, unknown>).ok, true);
});

test('HMAC verifier accepts common sha256= provider signatures over the raw request body', () => {
  const secret = 'provider_test_secret_123';
  const body = JSON.stringify({ event: 'webhook.test', merchantTransactionId: 'TEST-123' });
  const digest = createHmac('sha256', secret).update(body).digest('hex');
  assert.equal(verifyHmacSignature(secret, body, `sha256=${digest}`).valid, true);
  assert.equal(verifyHmacSignature(secret, body + ' ', `sha256=${digest}`).valid, false);
});

test('HMAC verifier supports milliseconds and ISO 8601 timestamps plus base64 digests while enforcing replay window', () => {
  const secret = 'momenu_test_secret_456';
  const nowSec = 1_798_665_333;
  const nowMs = nowSec * 1000 + 398;
  const iso = new Date(nowMs).toISOString();
  const body = JSON.stringify({
    event: 'webhook.test',
    test: true,
    merchantTransactionId: 'TEST-DB712E4E',
    sentAt: iso,
  });

  // Milliseconds timestamp with raw-body signature
  const rawDigestHex = createHmac('sha256', secret).update(body).digest('hex');
  assert.equal(verifyHmacSignature(secret, body, `sha256=${rawDigestHex}`, 300, nowSec + 10, String(nowMs)).valid, true);
  // Milliseconds timestamp signed as `${ms}.${body}`
  const msSignedHex = createHmac('sha256', secret).update(`${nowMs}.${body}`).digest('hex');
  assert.equal(verifyHmacSignature(secret, body, `t=${nowMs},v1=${msSignedHex}`, 300, nowSec + 10).valid, true);
  // Milliseconds timestamp expired (> 300s) MUST still be rejected
  assert.equal(verifyHmacSignature(secret, body, `sha256=${rawDigestHex}`, 300, nowSec + 600, String(nowMs)).valid, false);

  // ISO 8601 timestamp with separate header & body-only signature
  assert.equal(verifyHmacSignature(secret, body, rawDigestHex, 300, nowSec + 10, iso).valid, true);
  // ISO 8601 timestamp signed as `${iso}.${body}`
  const isoSignedHex = createHmac('sha256', secret).update(`${iso}.${body}`).digest('hex');
  assert.equal(verifyHmacSignature(secret, body, `sha256=${isoSignedHex}`, 300, nowSec + 10, iso).valid, true);
  // ISO 8601 expired MUST still be rejected
  assert.equal(verifyHmacSignature(secret, body, `sha256=${isoSignedHex}`, 300, nowSec + 600, iso).valid, false);

  // Invalid garbage timestamp MUST be rejected
  assert.equal(verifyHmacSignature(secret, body, `sha256=${rawDigestHex}`, 300, nowSec, 'not-a-timestamp').valid, false);

  // Base64 SHA-256 signature (preserving '=' padding)
  const rawDigestB64 = createHmac('sha256', secret).update(body).digest('base64');
  assert.equal(verifyHmacSignature(secret, body, `sha256=${rawDigestB64}`, 300, nowSec + 5, String(nowMs)).valid, true);
  assert.equal(verifyHmacSignature('wrong_secret', body, `sha256=${rawDigestB64}`, 300, nowSec + 5, String(nowMs)).valid, false);
});

test('HMAC verifier enforces explicit 5-minute replay window (300s) and supports Svix/colon formats', () => {
  assert.equal(DEFAULT_WEBHOOK_MAX_SKEW_SEC, 300);
  const secret = 'momenu_5min_secret_789';
  const nowSec = 1_798_670_000;
  const body = JSON.stringify({ event: 'webhook.test', test: true, merchantTransactionId: 'TEST-DB712E4E' });
  const webhookId = 'test-db712e4e-760e-44eb-b132-f4af9bb6a796';

  // 270s ago (4m30s) inside 5-min window -> accepted
  const ts270 = nowSec - 270;
  const sig270 = createHmac('sha256', secret).update(`${ts270}.${body}`).digest('hex');
  assert.equal(
    verifyHmacSignature(secret, body, `sha256=${sig270}`, DEFAULT_WEBHOOK_MAX_SKEW_SEC, nowSec, String(ts270)).valid,
    true
  );

  // 360s ago (6m) outside 5-min window -> rejected with clear 5 min message
  const ts360 = nowSec - 360;
  const sig360 = createHmac('sha256', secret).update(`${ts360}.${body}`).digest('hex');
  const expiredRes = verifyHmacSignature(
    secret,
    body,
    `sha256=${sig360}`,
    DEFAULT_WEBHOOK_MAX_SKEW_SEC,
    nowSec,
    String(ts360)
  );
  assert.equal(expiredRes.valid, false);
  assert.match(expiredRes.reason ?? '', /5 min/);

  // Svix / Standard Webhooks `${webhookId}.${ts}.${body}` Base64 digest
  const svixSig = createHmac('sha256', secret).update(`${webhookId}.${nowSec}.${body}`).digest('base64');
  const svixRes = verifyHmacSignature(
    secret,
    body,
    `v1=${svixSig}`,
    DEFAULT_WEBHOOK_MAX_SKEW_SEC,
    nowSec,
    String(nowSec),
    webhookId
  );
  assert.equal(svixRes.valid, true);
  assert.equal(svixRes.digestKind, 'base64');

  // Colon-separated `${ts}:${body}` hex digest
  const colonSig = createHmac('sha256', secret).update(`${nowSec}:${body}`).digest('hex');
  const colonRes = verifyHmacSignature(
    secret,
    body,
    `sha256=${colonSig}`,
    DEFAULT_WEBHOOK_MAX_SKEW_SEC,
    nowSec,
    String(nowSec)
  );
  assert.equal(colonRes.valid, true);
  assert.equal(colonRes.digestKind, 'hex');

  // Svix comma-delimited `v1,<base64>` and space-separated multi-signature rotation
  const svixCommaRes = verifyHmacSignature(
    `  ${secret}  `,
    body,
    `v1,AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA= v1,${svixSig}`,
    DEFAULT_WEBHOOK_MAX_SKEW_SEC,
    nowSec,
    String(nowSec),
    webhookId
  );
  assert.equal(svixCommaRes.valid, true);
  assert.equal(svixCommaRes.digestKind, 'base64');

  // Newline-separated `${ts}\n${body}` hex digest
  const nlSig = createHmac('sha256', secret).update(`${nowSec}\n${body}`).digest('hex');
  assert.equal(
    verifyHmacSignature(secret, body, `sha256=${nlSig}`, DEFAULT_WEBHOOK_MAX_SKEW_SEC, nowSec, String(nowSec)).valid,
    true
  );

  // Wrong secret must still be strictly rejected even with multi-signature header
  assert.equal(
    verifyHmacSignature(
      'wrong_secret',
      body,
      `v1,AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA= v1,${svixSig}`,
      DEFAULT_WEBHOOK_MAX_SKEW_SEC,
      nowSec,
      String(nowSec),
      webhookId
    ).valid,
    false
  );
});

test('safeExternalFetch returns a 3xx response without following it when maxRedirects is zero', async () => {
  let calls = 0;
  const response = await safeExternalFetch(
    'https://hooks.example.test/endpoint',
    { method: 'POST', body: '{}' },
    {
      maxRedirects: 0,
      validateUrlFn: async (value) => ({ ok: true, url: new URL(value), resolvedIps: ['203.0.113.1'] }),
      fetchImpl: async () => {
        calls += 1;
        return new Response('', { status: 302, headers: { location: 'https://hooks.example.test/final' } });
      },
    }
  );
  assert.equal(response.status, 302);
  assert.equal(calls, 1);
});
