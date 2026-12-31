import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { loadConfig, validateConfig } from './config.ts';
import {
  decryptSecret,
  encryptSecret,
  reencryptSecret,
  resetEncryptionKeyCacheForTests,
} from './crypto.ts';
import { classifyOutboundError, ProviderCircuitBreaker } from './reliability.ts';
import { LocalStorageAdapter, validateUploadInput } from './storage.ts';
import * as schema from '../db/schema.ts';
import {
  parseSafeMigrationStatements,
  REQUIRED_POSTGRES_TABLES,
  sanitizeDbError,
} from '../db/index.ts';
import { createApp } from '../../server.ts';
import { store } from './store.ts';
import { generateOpaqueToken, hashToken } from './crypto.ts';
import workerAdapter from '../../workers/index.ts';

test('config validation fails closed when production database or persistent encryption key is missing', () => {
  const prodAutoNoSecrets = validateConfig(
    loadConfig({ NODE_ENV: 'production', APP_ENV: 'production' })
  );
  assert.equal(prodAutoNoSecrets.ok, false);
  assert.ok(prodAutoNoSecrets.errors.some((e) => e.includes('APIGRADE_ENCRYPTION_KEY')));
  assert.ok(prodAutoNoSecrets.errors.some((e) => e.includes('Neon/PostgreSQL')));
  assert.ok(prodAutoNoSecrets.errors.some((e) => e.includes('DATABASE_URL')));

  const prodStrictMissingKey = validateConfig(
    loadConfig({
      NODE_ENV: 'production',
      APP_ENV: 'production',
      APIGRADE_REQUIRE_ENCRYPTION_KEY: 'true',
      PERSISTENCE_MODE: 'postgres',
    })
  );
  assert.equal(prodStrictMissingKey.ok, false);
  assert.ok(prodStrictMissingKey.errors.some((e) => e.includes('APIGRADE_ENCRYPTION_KEY')));
  assert.ok(prodStrictMissingKey.errors.some((e) => e.includes('DATABASE_URL')));

  const prodLocalJsonBlocked = validateConfig(
    loadConfig({
      NODE_ENV: 'production',
      APP_ENV: 'production',
      PERSISTENCE_MODE: 'local_json',
      APIGRADE_ENCRYPTION_KEY: 'a_very_strong_encryption_key_with_over_32_characters',
    })
  );
  assert.equal(prodLocalJsonBlocked.ok, false);
  assert.ok(prodLocalJsonBlocked.errors.some((e) => e.includes('Neon/PostgreSQL')));
  assert.ok(prodLocalJsonBlocked.errors.some((e) => e.includes('DATABASE_URL')));

  const prodOptInLocal = validateConfig(
    loadConfig({
      NODE_ENV: 'production',
      APP_ENV: 'production',
      PERSISTENCE_MODE: 'local_json',
      ALLOW_LOCAL_JSON_IN_PRODUCTION: 'true',
      APIGRADE_ENCRYPTION_KEY: 'a_very_strong_encryption_key_with_over_32_characters',
    })
  );
  assert.equal(prodOptInLocal.ok, false);
  assert.ok(prodOptInLocal.errors.some((e) => e.includes('Neon/PostgreSQL')));
  assert.ok(prodOptInLocal.errors.some((e) => e.includes('DATABASE_URL')));

  const pgMissingUrl = validateConfig(
    loadConfig({ NODE_ENV: 'development', PERSISTENCE_MODE: 'postgres' })
  );
  assert.equal(pgMissingUrl.ok, false);
  assert.ok(pgMissingUrl.errors.some((e) => e.includes('DATABASE_URL')));

  const r2MissingEndpoint = validateConfig(
    loadConfig({
      NODE_ENV: 'development',
      STORAGE_PROVIDER: 'r2',
      STORAGE_BUCKET: 'my-bucket',
      STORAGE_ACCESS_KEY: 'abc',
      STORAGE_SECRET_KEY: 'xyz',
    })
  );
  assert.equal(r2MissingEndpoint.ok, false);
  assert.ok(r2MissingEndpoint.errors.some((e) => e.includes('STORAGE_ENDPOINT')));

  const validProd = validateConfig(
    loadConfig({
      NODE_ENV: 'production',
      APP_ENV: 'production',
      PERSISTENCE_MODE: 'postgres',
      DATABASE_URL: 'postgresql://user:pass@db.example.com/apigrade?sslmode=require',
      APIGRADE_ENCRYPTION_KEY: 'a_very_strong_encryption_key_with_over_32_characters',
      APP_URL: 'https://apigrade.example.com',
      CRON_SECRET: 'strong_cron_secret_123456',
    })
  );
  assert.equal(validProd.ok, true);
  assert.equal(validProd.errors.length, 0);

  const neonCfg = loadConfig({
    NODE_ENV: 'development',
    DATABASE_URL: 'postgresql://user:pass@ep-demo-pooler.us-east-2.aws.neon.tech/neondb?sslmode=require',
    DATABASE_URL_UNPOOLED: 'postgresql://user:pass@ep-demo.us-east-2.aws.neon.tech/neondb?sslmode=require',
    AWS_ENDPOINT_URL_S3: 'https://storage.us-east-2.aws.neon.tech',
    AWS_REGION: 'us-east-2',
    AWS_ACCESS_KEY_ID: 'neon_s3_key',
    AWS_SECRET_ACCESS_KEY: 'neon_s3_secret',
    NEON_REALTIME_URL: 'wss://rt.us-east-2.aws.neon.tech',
    NEON_REALTIME_SECRET: 'neon_rt_secret_server_only',
  });
  assert.equal(neonCfg.effectivePersistence, 'postgres');
  assert.equal(
    neonCfg.directUrl,
    'postgresql://user:pass@ep-demo.us-east-2.aws.neon.tech/neondb?sslmode=require'
  );
  assert.equal(neonCfg.storageProvider, 's3');
  assert.equal(neonCfg.storageBucket, 'uploads');
  assert.equal(neonCfg.storageEndpoint, 'https://storage.us-east-2.aws.neon.tech');
  assert.equal(neonCfg.storageRegion, 'us-east-2');
  assert.equal(neonCfg.storageAccessKey, 'neon_s3_key');
  assert.equal(neonCfg.storageSecretKey, 'neon_s3_secret');
  assert.equal(neonCfg.neonRealtimeUrl, 'wss://rt.us-east-2.aws.neon.tech');
  assert.equal(neonCfg.neonRealtimeSecret, 'neon_rt_secret_server_only');
  assert.equal(validateConfig(neonCfg).ok, true);
});

test('encryption key rotation decrypts secrets encrypted with previous key and re-encrypts with current key', () => {
  const oldKey = 'old_encryption_key_0123456789abcdef_rotation_test';
  const newKey = 'new_encryption_key_fedcba9876543210_rotation_test';
  const prevPrimary = process.env['APIGRADE_ENCRYPTION_KEY'];
  const prevOld = process.env['APIGRADE_ENCRYPTION_KEYS_PREVIOUS'];

  try {
    process.env['APIGRADE_ENCRYPTION_KEY'] = oldKey;
    delete process.env['APIGRADE_ENCRYPTION_KEYS_PREVIOUS'];
    resetEncryptionKeyCacheForTests();
    const cipherOld = encryptSecret('provider_secret_value_abc');

    process.env['APIGRADE_ENCRYPTION_KEY'] = newKey;
    process.env['APIGRADE_ENCRYPTION_KEYS_PREVIOUS'] = oldKey;
    resetEncryptionKeyCacheForTests();

    assert.equal(decryptSecret(cipherOld), 'provider_secret_value_abc');
    const rotated = reencryptSecret(cipherOld);
    assert.equal(rotated.rotated, true);
    assert.notEqual(rotated.ciphertext, cipherOld);

    delete process.env['APIGRADE_ENCRYPTION_KEYS_PREVIOUS'];
    resetEncryptionKeyCacheForTests();
    assert.equal(decryptSecret(rotated.ciphertext), 'provider_secret_value_abc');
  } finally {
    if (prevPrimary === undefined) delete process.env['APIGRADE_ENCRYPTION_KEY'];
    else process.env['APIGRADE_ENCRYPTION_KEY'] = prevPrimary;
    if (prevOld === undefined) delete process.env['APIGRADE_ENCRYPTION_KEYS_PREVIOUS'];
    else process.env['APIGRADE_ENCRYPTION_KEYS_PREVIOUS'] = prevOld;
    resetEncryptionKeyCacheForTests();
  }
});

test('outbound error classifier and circuit breaker isolate provider outages cleanly', () => {
  assert.equal(classifyOutboundError({ httpStatus: 401 }), 'auth_failure');
  assert.equal(classifyOutboundError({ httpStatus: 429 }), 'rate_limit_exceeded');
  assert.equal(classifyOutboundError({ httpStatus: 504 }), 'timeout');
  assert.equal(classifyOutboundError({ httpStatus: 503 }), 'provider_unavailable');
  assert.equal(classifyOutboundError({ error: new Error('request timed out') }), 'timeout');
  assert.equal(classifyOutboundError({ error: new Error('Acesso bloqueado (protecção SSRF)') }), 'ssrf_blocked');

  const breaker = new ProviderCircuitBreaker({ failureThreshold: 3, cooldownMs: 1000 });
  const key = 'host:down.example.com';

  // Auth errors must not trip circuit
  breaker.recordFailure(key, 'auth_failure', 0);
  breaker.recordFailure(key, 'auth_failure', 0);
  breaker.recordFailure(key, 'auth_failure', 0);
  assert.equal(breaker.canExecute(key, 0).allowed, true);

  // 3 provider_unavailable errors open circuit
  breaker.recordFailure(key, 'provider_unavailable', 0);
  breaker.recordFailure(key, 'provider_unavailable', 10);
  breaker.recordFailure(key, 'provider_unavailable', 20);
  assert.equal(breaker.canExecute(key, 500).allowed, false);
  assert.equal(breaker.getStatus(key).state, 'open');

  // After cooldown -> half_open -> success closes circuit
  assert.equal(breaker.canExecute(key, 1500).state, 'half_open');
  breaker.recordSuccess(key);
  assert.equal(breaker.getStatus(key).state, 'closed');
});

test('storage validation and local adapter block unsafe uploads and path traversal', async () => {
  assert.equal(
    validateUploadInput({ filename: 'malware.exe', contentType: 'application/octet-stream', sizeBytes: 10 }).ok,
    false
  );
  assert.equal(
    validateUploadInput({ filename: 'script.sh', contentType: 'text/plain', sizeBytes: 10 }).ok,
    false
  );
  assert.equal(
    validateUploadInput({ filename: 'big.json', contentType: 'application/json', sizeBytes: 10_000_000, maxBytes: 1024 }).ok,
    false
  );

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'apigrade-storage-test-'));
  try {
    const adapter = new LocalStorageAdapter(tmpDir, 1024 * 1024);
    const saved = await adapter.put({
      ownerId: 'usr_test',
      filename: 'payload.json',
      contentType: 'application/json',
      data: Buffer.from('{"ok":true}', 'utf8'),
    });
    assert.equal(await adapter.exists(saved.objectKey), true);
    const loaded = await adapter.get(saved.objectKey);
    assert.equal(loaded?.toString('utf8'), '{"ok":true}');
    assert.equal(await adapter.get('../../etc/passwd').catch(() => 'blocked'), 'blocked');
    assert.equal(await adapter.delete(saved.objectKey), true);
    assert.equal(await adapter.exists(saved.objectKey), false);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('normalized Drizzle PostgreSQL schema exposes all required entities', () => {
  for (const key of [
    'user',
    'session',
    'account',
    'verification',
    'stateSnapshots',
    'plans',
    'apigradeUsers',
    'apigradeSessions',
    'promoCodes',
    'billingInvoices',
    'primaryApis',
    'secondaryApis',
    'apiKeyRecords',
    'webhooks',
    'eventDefinitions',
    'deliveryLogs',
    'requestLogs',
    'retryJobs',
    'idempotencyKeys',
    'notifications',
    'contentPages',
    'pageViews',
    'supportTickets',
    'platformSettings',
    'consentRecords',
    'auditLogs',
  ] as const) {
    assert.ok(schema[key], `Missing schema table: ${key}`);
  }
});

test('health/live, health/ready, and X-Request-Id header respond cleanly', async () => {
  await store.init();
  const app = createApp({ serveStaticFrontend: false });
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address();
  assert.ok(addr && typeof addr === 'object');
  const baseUrl = `http://127.0.0.1:${addr.port}`;
  try {
    const live = await fetch(`${baseUrl}/api/health/live`);
    assert.equal(live.status, 200);
    assert.ok(live.headers.get('x-request-id'));
    const liveJson = (await live.json()) as { status: string };
    assert.equal(liveJson.status, 'ok');

    const ready = await fetch(`${baseUrl}/api/health/ready`);
    assert.equal(ready.status, 200);
    const readyJson = (await ready.json()) as { status: string; persistence: string };
    assert.equal(readyJson.status, 'ready');
    assert.ok(['local_json', 'neon_postgres', 'postgres'].includes(readyJson.persistence));
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('Cloudflare Workers edge adapter serves /api/health/live and rejects missing origin safely', async () => {
  const liveRes = await workerAdapter.fetch(
    new Request('https://edge.apigrade.test/api/health/live'),
    {}
  );
  assert.equal(liveRes.status, 200);
  assert.equal(liveRes.headers.get('x-content-type-options'), 'nosniff');
  const liveJson = (await liveRes.json()) as { runtimeTarget: string; status: string };
  assert.equal(liveJson.runtimeTarget, 'cloudflare_workers_edge');
  assert.equal(liveJson.status, 'ok');

  const unconfiguredRes = await workerAdapter.fetch(
    new Request('https://edge.apigrade.test/api/health'),
    {}
  );
  assert.equal(unconfiguredRes.status, 503);
  const errJson = (await unconfiguredRes.json()) as { code: string };
  assert.equal(errJson.code, 'ORIGIN_NOT_CONFIGURED');
});

test('all numbered Drizzle migrations define every required normalized PostgreSQL table', () => {
  const migrationsDir = path.resolve(process.cwd(), 'drizzle');
  const migrationFiles = fs
    .readdirSync(migrationsDir)
    .filter((file) => /^\d+.*\.sql$/i.test(file))
    .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  const sql = migrationFiles
    .map((file) => fs.readFileSync(path.join(migrationsDir, file), 'utf8'))
    .join('\n');

  for (const table of REQUIRED_POSTGRES_TABLES) {
    assert.ok(
      sql.includes(`CREATE TABLE IF NOT EXISTS "${table}"`),
      `Missing CREATE TABLE statement across Drizzle migrations for "${table}" (checked: ${migrationFiles.join(', ')})`
    );
  }
});

test('admin logout revokes the server-side admin session immediately', async () => {
  await store.init();
  const app = createApp({ serveStaticFrontend: false });
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address();
  assert.ok(addr && typeof addr === 'object');
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  const rawToken = generateOpaqueToken(24);
  const sessionId = `ses_test_adm_${Date.now()}`;
  const adminId = `adm_test_${Date.now()}`;
  const now = new Date();
  const expires = new Date(now.getTime() + 60_000);

  store.state.users.push({
    id: adminId,
    fullName: 'Test Admin',
    email: `test_adm_${Date.now()}@apigrade.test`,
    passwordHash: 'scrypt:00:00',
    avatarUrl: null,
    role: 'admin',
    status: 'active',
    emailVerified: true,
    twoFactorEnabled: false,
    twoFactorSecretEncrypted: null,
    planId: 'enterprise',
    quotas: {
      maxPrimaryApis: 100,
      maxSecondaryPerPrimary: 10,
      maxWebhooks: 500,
      maxEventsPerMonth: 10_000_000,
      maxRequestsPerMonth: 25_000_000,
    },
    preferences: { emailAlerts: true, webhookFailureAlerts: true, timezone: 'UTC' },
    firebaseUid: null,
    failedLoginCount: 0,
    lockedUntil: null,
    createdAt: now.toISOString(),
    lastLoginAt: now.toISOString(),
    lastActivityAt: now.toISOString(),
  });
  store.state.sessions.push({
    id: sessionId,
    tokenHash: hashToken(rawToken),
    userId: adminId,
    scope: 'admin',
    userAgent: 'test-runner',
    ipAddress: '127.0.0.1',
    createdAt: now.toISOString(),
    lastSeenAt: now.toISOString(),
    expiresAt: expires.toISOString(),
    revokedAt: null,
  });

  try {
    const cookie = `apigrade_admin_session=${encodeURIComponent(rawToken)}`;
    const before = await fetch(`${baseUrl}/api/admin/me`, { headers: { Cookie: cookie } });
    const beforeJson = (await before.json()) as { authenticated: boolean };
    assert.equal(beforeJson.authenticated, true);

    const logoutRes = await fetch(`${baseUrl}/api/admin/logout`, {
      method: 'POST',
      headers: { Cookie: cookie, 'X-Requested-With': 'ApiGrade' },
    });
    assert.equal(logoutRes.status, 200);

    const after = await fetch(`${baseUrl}/api/admin/me`, { headers: { Cookie: cookie } });
    const afterJson = (await after.json()) as { authenticated: boolean };
    assert.equal(afterJson.authenticated, false);
  } finally {
    store.state.sessions = store.state.sessions.filter((s) => s.id !== sessionId);
    store.state.users = store.state.users.filter((u) => u.id !== adminId);
    store.save();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('sanitizeDbError strips Drizzle params, database URLs, and PEM keys from error logs', () => {
  const err = new Error(
    'Failed query: insert into "apigrade_state_snapshots" values ($1, $2)\nparams: primary,{"email":"-----begin private key-----\\nSECRET\\n-----end private key-----"} postgres://user:pass@ep-x.neon.tech/neondb'
  ) as Error & { code?: string };
  err.code = '42P01';
  const info = sanitizeDbError(err);
  assert.equal(info.code, '42P01');
  assert.ok(!info.summary.includes('params:'));
  assert.ok(!info.summary.toLowerCase().includes('private key'));
  assert.ok(!info.summary.includes('user:pass'));
});

test('parseSafeMigrationStatements accepts drizzle/0000_initial.sql and blocks destructive SQL', () => {
  const sql = fs.readFileSync(path.resolve(process.cwd(), 'drizzle', '0000_initial.sql'), 'utf8');
  const statements = parseSafeMigrationStatements(sql);
  assert.equal(statements.length, 97);
  assert.throws(() => parseSafeMigrationStatements('DROP TABLE "users";'));
  assert.throws(() => parseSafeMigrationStatements('TRUNCATE TABLE "plans";'));
  assert.throws(() => parseSafeMigrationStatements('DELETE FROM "plans";'));
  assert.throws(() => parseSafeMigrationStatements('INSERT INTO "plans" VALUES (1);'));
});

