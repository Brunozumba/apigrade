import test from 'node:test';
import assert from 'node:assert/strict';
import {
  decryptSecret,
  encryptSecret,
  generatePrefixedKey,
  generateTotpCode,
  generateTotpSecret,
  hashPassword,
  redactHeaders,
  redactSensitiveData,
  signHmacPayload,
  validateExternalUrl,
  verifyHmacSignature,
  verifyPassword,
  verifyTokenHash,
  verifyTotpCode,
} from './crypto';

test('AES-256-GCM encrypts and decrypts primary API credentials without leaking plaintext', () => {
  const secret = 'sk_live_super_secret_payment_key_987654';
  const encrypted = encryptSecret(secret);
  assert.notEqual(encrypted, secret);
  assert.ok(encrypted.startsWith('v1:'));
  assert.equal(decryptSecret(encrypted), secret);
  assert.throws(() => decryptSecret(`${encrypted}tampered`));
});

test('scrypt password hashing verifies matching password and rejects wrong password', () => {
  const hash = hashPassword('ApiGrade#2026');
  assert.ok(hash.startsWith('scrypt:'));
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

test('HMAC-SHA256 signing and replay attack protection', () => {
  const secret = 'whsec_test_secret_123';
  const body = JSON.stringify({ event: 'payment.success', amount: 1200 });
  const nowSec = 1_750_000_000;
  const signed = signHmacPayload(secret, body, nowSec);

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

test('SSRF validator blocks internal, loopback, metadata, and non-HTTPS targets', () => {
  assert.equal(validateExternalUrl('http://127.0.0.1:3000/admin').ok, false);
  assert.equal(validateExternalUrl('http://localhost/api').ok, false);
  assert.equal(validateExternalUrl('http://169.254.169.254/latest/meta-data/').ok, false);
  assert.equal(validateExternalUrl('https://10.0.0.5/internal').ok, false);
  assert.equal(validateExternalUrl('https://192.168.1.10/api').ok, false);
  assert.equal(validateExternalUrl('file:///etc/passwd').ok, false);
  assert.equal(validateExternalUrl('http://api.stripe.com/v1/charges', { requireHttps: true }).ok, false);
  assert.equal(validateExternalUrl('https://jsonplaceholder.typicode.com/posts', { requireHttps: true }).ok, true);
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
