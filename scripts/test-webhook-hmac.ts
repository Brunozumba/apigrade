/**
 * Automated HMAC-SHA256 webhook & idempotency verification script for ApiGrade.
 *
 * Default mode (safe, self-contained, never touches Neon PostgreSQL):
 *   npm run test:webhook
 *
 * Optional live mode (targets a real deployed webhook endpoint without logging the secret):
 *   WEBHOOK_TEST_URL="https://.../webhooks/<slug>" WEBHOOK_TEST_SECRET="<secret>" npm run test:webhook
 */
import assert from 'node:assert/strict';
import { createHmac, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';

interface ScenarioResult {
  name: string;
  status: number;
  ok: boolean;
  detail: string;
}

const liveUrl = process.env['WEBHOOK_TEST_URL']?.trim() ?? '';
const liveSecret = process.env['WEBHOOK_TEST_SECRET']?.trim() ?? '';
const isLiveMode = Boolean(liveUrl);

async function sendSignedWebhook(
  url: string,
  body: string,
  headers: Record<string, string>
): Promise<{ status: number; data: Record<string, unknown> }> {
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...headers,
    },
    body,
  });
  let data: Record<string, unknown> = {};
  try {
    data = (await res.json()) as Record<string, unknown>;
  } catch {
    data = { raw: await res.text().catch(() => '') };
  }
  return { status: res.status, data };
}

async function run(): Promise<void> {
  if (isLiveMode && !liveSecret) {
    console.error('ERRO: Em modo real, defina também WEBHOOK_TEST_SECRET (sem mostrar no código ou logs).');
    process.exit(1);
  }

  let server: Server | null = null;
  let targetUrl = liveUrl;
  let secret = liveSecret;

  const stateFile = path.resolve(process.cwd(), '.apigrade-data', 'state.json');
  const hadStateFile = fs.existsSync(stateFile);
  const originalStateContent = hadStateFile ? fs.readFileSync(stateFile, 'utf8') : null;
  const hadDataDir = fs.existsSync(path.dirname(stateFile));

  if (!isLiveMode) {
    process.env['APIGRADE_PERSISTENCE'] = 'local_json';
    delete process.env['DATABASE_URL'];
    process.env['APIGRADE_ALLOW_EPHEMERAL_KEY'] = 'true';
    secret = `whsec_script_${randomUUID().replace(/-/g, '')}`;
  }

  try {
    if (!isLiveMode) {
      const [{ encryptSecret, resetEncryptionKeyCacheForTests }, { store }, { createApp }] = await Promise.all([
        import('../src/server/crypto.ts'),
        import('../src/server/store.ts'),
        import('../server.ts'),
      ]);
      resetEncryptionKeyCacheForTests();
      const slug = 'script-hmac-test';
      const nowIso = new Date().toISOString();
      store.state.webhooks = store.state.webhooks.filter((w) => w.slug !== slug);
      store.state.webhooks.push({
        id: 'wh_script_hmac_test',
        ownerId: 'usr_script_hmac_owner',
        primaryApiId: null,
        secondaryApiId: null,
        name: 'Script HMAC Test Webhook',
        slug,
        ingestToken: slug,
        targetUrl: '',
        authType: 'hmac',
        authHeaderName: 'X-Webhook-Signature',
        signingSecretEncrypted: encryptSecret(secret),
        signingSecretHint: 'whse••••test',
        subscribedEvents: ['*'],
        status: 'active',
        maxRetries: 3,
        timeoutMs: 5000,
        deliveryCount: 0,
        failureCount: 0,
        lastDeliveredAt: null,
        lastStatusCode: null,
        createdAt: nowIso,
        updatedAt: nowIso,
      } as any);

      const app = createApp({ serveStaticFrontend: false });
      server = app.listen(0, '127.0.0.1');
      await new Promise<void>((resolve) => server!.once('listening', resolve));
      const port = (server.address() as AddressInfo).port;
      targetUrl = `http://127.0.0.1:${port}/webhooks/${slug}`;
    }

    const runId = randomUUID().slice(0, 8).toUpperCase();
    const sharedEventId = `test-${randomUUID()}`;
    const nowSec = Math.floor(Date.now() / 1000);
    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();

    const momenuPayload = JSON.stringify({
      event: 'webhook.test',
      test: true,
      merchantTransactionId: `TEST-${runId}`,
      ekwanzaTransactionId: null,
      operationStatus: 'test',
      operationData: { status: 'test' },
      message: 'Evento de teste enviado a partir do portal MoMenu. Responda 2xx e não o trate como pagamento.',
      sentAt: nowIso,
    });

    const results: ScenarioResult[] = [];
    const check = async (name: string, fn: () => Promise<{ status: number; detail: string }>) => {
      try {
        const res = await fn();
        results.push({ name, status: res.status, ok: true, detail: res.detail });
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        results.push({ name, status: 0, ok: false, detail: message });
      }
    };

    // 1. Valid HMAC-SHA256 (sha256=<hex>) + Unix seconds timestamp + x-webhook-id
    await check('1. HMAC-SHA256 válido (Unix s) + x-webhook-id', async () => {
      const sig = createHmac('sha256', secret).update(`${nowSec}.${momenuPayload}`).digest('hex');
      const { status, data } = await sendSignedWebhook(targetUrl, momenuPayload, {
        'x-webhook-id': sharedEventId,
        'x-webhook-timestamp': String(nowSec),
        'x-webhook-signature': `sha256=${sig}`,
      });
      assert.ok(status >= 200 && status < 300, `Esperado HTTP 2xx, recebido HTTP ${status} (${JSON.stringify(data)})`);
      assert.equal(data.deduplicated, false, 'Primeira entrega não deve ser deduplicada');
      return { status, detail: `HTTP ${status}, deduplicated=false` };
    });

    // 2. Redelivery with same x-webhook-id + x-webhook-redelivery: true + Unix ms timestamp
    await check('2. Redelivery idempotente (x-webhook-redelivery: true, Unix ms)', async () => {
      const sig = createHmac('sha256', secret).update(momenuPayload).digest('hex');
      const { status, data } = await sendSignedWebhook(targetUrl, momenuPayload, {
        'x-webhook-id': sharedEventId,
        'x-webhook-redelivery': 'true',
        'x-webhook-timestamp': String(nowMs),
        'x-webhook-signature': `sha256=${sig}`,
      });
      assert.ok(status >= 200 && status < 300, `Esperado HTTP 2xx, recebido HTTP ${status} (${JSON.stringify(data)})`);
      assert.equal(data.deduplicated, true, 'Reenvio com o mesmo x-webhook-id deve ser deduplicado');
      return { status, detail: `HTTP ${status}, deduplicated=true` };
    });

    // 3. MoMenu exact webhook.test payload with ISO 8601 timestamp and fresh x-webhook-id
    await check('3. MoMenu webhook.test (ISO 8601) com novo x-webhook-id', async () => {
      const freshId = `test-iso-${randomUUID()}`;
      const sig = createHmac('sha256', secret).update(`${nowIso}.${momenuPayload}`).digest('hex');
      const { status, data } = await sendSignedWebhook(targetUrl, momenuPayload, {
        'x-webhook-id': freshId,
        'x-webhook-redelivery': 'true',
        'x-webhook-timestamp': nowIso,
        'x-webhook-signature': `sha256=${sig}`,
      });
      assert.ok(status >= 200 && status < 300, `Esperado HTTP 2xx, recebido HTTP ${status} (${JSON.stringify(data)})`);
      assert.equal(data.test, true, 'Resposta deve assinalar test=true');
      return { status, detail: `HTTP ${status}, test=true` };
    });

    // 4. Timestamp 270s ago (4m30s — INSIDE 5-minute window)
    await check('4. Timestamp 4m30s atrás (dentro da janela de 5 min)', async () => {
      const ts270 = nowSec - 270;
      const freshId = `test-270s-${randomUUID()}`;
      const sig = createHmac('sha256', secret).update(`${ts270}.${momenuPayload}`).digest('hex');
      const { status, data } = await sendSignedWebhook(targetUrl, momenuPayload, {
        'x-webhook-id': freshId,
        'x-webhook-timestamp': String(ts270),
        'x-webhook-signature': `t=${ts270},v1=${sig}`,
      });
      assert.ok(status >= 200 && status < 300, `Esperado HTTP 2xx, recebido HTTP ${status} (${JSON.stringify(data)})`);
      return { status, detail: `HTTP ${status} (aceite dentro dos 300s)` };
    });

    // 5. Timestamp 360s ago (6m — OUTSIDE 5-minute window -> must return HTTP 401)
    await check('5. Timestamp 6m atrás (fora da janela de 5 min → rejeitado)', async () => {
      const ts360 = nowSec - 360;
      const freshId = `test-360s-${randomUUID()}`;
      const sig = createHmac('sha256', secret).update(`${ts360}.${momenuPayload}`).digest('hex');
      const { status, data } = await sendSignedWebhook(targetUrl, momenuPayload, {
        'x-webhook-id': freshId,
        'x-webhook-timestamp': String(ts360),
        'x-webhook-signature': `t=${ts360},v1=${sig}`,
      });
      assert.equal(status, 401, `Esperado HTTP 401 para timestamp expirado, recebido HTTP ${status} (${JSON.stringify(data)})`);
      return { status, detail: `HTTP ${status} (protecção contra replay activa)` };
    });

    // 6. Wrong HMAC signature -> must return HTTP 401
    await check('6. Assinatura HMAC errada (rejeitada)', async () => {
      const freshId = `test-bad-sig-${randomUUID()}`;
      const badSig = createHmac('sha256', 'wrong_signing_secret_xyz').update(momenuPayload).digest('hex');
      const { status, data } = await sendSignedWebhook(targetUrl, momenuPayload, {
        'x-webhook-id': freshId,
        'x-webhook-timestamp': String(nowSec),
        'x-webhook-signature': `sha256=${badSig}`,
      });
      assert.equal(status, 401, `Esperado HTTP 401 para assinatura inválida, recebido HTTP ${status} (${JSON.stringify(data)})`);
      return { status, detail: `HTTP ${status} (verificação HMAC activa)` };
    });

    // 7. Svix / Standard Webhooks format (`${webhookId}.${timestamp}.${body}` Base64)
    await check('7. Formato Svix/Standard Webhooks (webhookId.ts.body Base64)', async () => {
      const freshId = `msg_${randomUUID().replace(/-/g, '')}`;
      const sigB64 = createHmac('sha256', secret).update(`${freshId}.${nowSec}.${momenuPayload}`).digest('base64');
      const { status, data } = await sendSignedWebhook(targetUrl, momenuPayload, {
        'webhook-id': freshId,
        'webhook-timestamp': String(nowSec),
        'webhook-signature': `v1=${sigB64}`,
      });
      assert.ok(status >= 200 && status < 300, `Esperado HTTP 2xx, recebido HTTP ${status} (${JSON.stringify(data)})`);
      return { status, detail: `HTTP ${status} (Base64 aceite)` };
    });

    console.log(`\nApiGrade HMAC Webhook Test Suite (${isLiveMode ? 'MODO LIVE' : 'MODO ISOLADO LOCAL'})`);
    console.log(`Destino: ${targetUrl}`);
    console.log('─'.repeat(72));
    for (const r of results) {
      const badge = r.ok ? 'PASS' : 'FAIL';
      console.log(`[${badge}] ${r.name} -> ${r.detail}`);
    }
    const passed = results.filter((r) => r.ok).length;
    console.log('─'.repeat(72));
    console.log(`Resultado: ${passed}/${results.length} cenários aprovados.\n`);

    if (passed !== results.length) {
      process.exitCode = 1;
    }
  } finally {
    if (server) {
      await new Promise<void>((resolve) => server!.close(() => resolve()));
    }
    if (!isLiveMode) {
      if (hadStateFile && originalStateContent !== null) {
        fs.writeFileSync(stateFile, originalStateContent, 'utf8');
      } else if (!hadStateFile && fs.existsSync(stateFile)) {
        fs.unlinkSync(stateFile);
      }
      if (!hadDataDir && fs.existsSync(path.dirname(stateFile))) {
        try {
          fs.rmdirSync(path.dirname(stateFile));
        } catch {
          // Ignore if non-empty
        }
      }
    }
  }
}

run().catch((err) => {
  console.error('Erro inesperado no script de teste HMAC:', err instanceof Error ? err.message : String(err));
  process.exit(1);
});
