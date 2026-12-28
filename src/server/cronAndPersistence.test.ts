import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import {
  parseFirebaseServiceAccountFromEnv,
  verifyCronSecret,
} from './firestoreAdapter.ts';
import { processCronTick } from './dispatcher.ts';
import { store } from './store.ts';

test('verifyCronSecret enforces minimum length and constant-time equality', () => {
  const strongSecret = 'apigrade_cron_secret_0123456789abcdef';
  assert.equal(verifyCronSecret(strongSecret, strongSecret), true);
  assert.equal(verifyCronSecret('apigrade_cron_secret_0123456789abcde0', strongSecret), false);
  assert.equal(verifyCronSecret('short', 'short'), false);
  assert.equal(verifyCronSecret('', strongSecret), false);
  assert.equal(verifyCronSecret(undefined, strongSecret), false);
  assert.equal(verifyCronSecret(strongSecret, undefined), false);
});

test('parseFirebaseServiceAccountFromEnv parses raw JSON and Base64 JSON and normalizes private_key newlines', () => {
  const sampleSa = {
    project_id: 'apigrade-001',
    client_email: 'firebase-adminsdk@apigrade-001.iam.gserviceaccount.com',
    private_key: '-----BEGIN PRIVATE KEY-----\\nMOCKKEYDATA\\n-----END PRIVATE KEY-----\\n',
  };
  const jsonStr = JSON.stringify(sampleSa);
  const b64Str = Buffer.from(jsonStr, 'utf8').toString('base64');

  const fromJson = parseFirebaseServiceAccountFromEnv({ FIREBASE_SERVICE_ACCOUNT_JSON: jsonStr });
  assert.ok(fromJson);
  assert.equal(fromJson.projectId, 'apigrade-001');
  assert.equal(fromJson.clientEmail, sampleSa.client_email);
  assert.equal(fromJson.privateKey.includes('\nMOCKKEYDATA\n'), true);

  const fromB64 = parseFirebaseServiceAccountFromEnv({ FIREBASE_SERVICE_ACCOUNT_BASE64: b64Str });
  assert.ok(fromB64);
  assert.equal(fromB64.projectId, 'apigrade-001');
  assert.equal(fromB64.privateKey.includes('\nMOCKKEYDATA\n'), true);

  assert.equal(parseFirebaseServiceAccountFromEnv({}), null);
  assert.throws(() => parseFirebaseServiceAccountFromEnv({ FIREBASE_SERVICE_ACCOUNT_JSON: '{invalid' }));
});

test('processCronTick cleans expired sessions, tokens, old idempotency keys, and leaves future retry jobs intact', async () => {
  const snapshotBefore = structuredClone(store.state);
  try {
    const nowMs = Date.UTC(2026, 11, 28, 12, 0, 0);
    const expiredIso = new Date(nowMs - 60_000).toISOString();
    const futureIso = new Date(nowMs + 300_000).toISOString();
    const oldIdemIso = new Date(nowMs - 10 * 24 * 60 * 60 * 1000).toISOString();
    const recentIdemIso = new Date(nowMs - 60_000).toISOString();

    store.state.sessions = [
      {
        id: 'ses_expired',
        tokenHash: 'h1',
        userId: 'u1',
        scope: 'user',
        userAgent: 'test',
        ipAddress: '127.0.0.1',
        createdAt: expiredIso,
        lastSeenAt: expiredIso,
        expiresAt: expiredIso,
        revokedAt: null,
      },
      {
        id: 'ses_active',
        tokenHash: 'h2',
        userId: 'u1',
        scope: 'user',
        userAgent: 'test',
        ipAddress: '127.0.0.1',
        createdAt: recentIdemIso,
        lastSeenAt: recentIdemIso,
        expiresAt: futureIso,
        revokedAt: null,
      },
    ];
    store.state.idempotencyKeys = {
      'u1:old_key': oldIdemIso,
      'u1:recent_key': recentIdemIso,
    };
    store.state.retryJobs = [
      {
        id: 'rjob_future',
        ownerId: 'u1',
        deliveryId: 'dlv_1',
        webhookId: 'wh_1',
        attempt: 1,
        maxAttempts: 3,
        nextRetryAt: futureIso,
        status: 'pending',
        lastError: 'HTTP 503',
        createdAt: recentIdemIso,
        updatedAt: recentIdemIso,
      },
    ];

    const summary = await processCronTick(nowMs);
    assert.equal(summary.retriesProcessed, 0);
    assert.equal(summary.cleanedExpiredRecords >= 2, true);
    assert.equal(store.state.sessions.length, 1);
    assert.equal(store.state.sessions[0]?.id, 'ses_active');
    assert.equal('u1:old_key' in store.state.idempotencyKeys, false);
    assert.equal('u1:recent_key' in store.state.idempotencyKeys, true);
    assert.equal(store.state.retryJobs.length, 1);
    assert.equal(store.state.retryJobs[0]?.id, 'rjob_future');
  } finally {
    store.state = snapshotBefore;
    store.save();
  }
});

test('exportStateSnapshot returns valid JSON with matching SHA-256 digest', () => {
  const snap = store.exportStateSnapshot();
  const recomputed = crypto.createHash('sha256').update(snap.json, 'utf8').digest('hex');
  assert.equal(snap.sha256, recomputed);
  const parsed = JSON.parse(snap.json) as Record<string, unknown>;
  assert.ok(Array.isArray(parsed['users']));
  assert.ok(Array.isArray(parsed['plans']));
});
