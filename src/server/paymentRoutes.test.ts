import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import test from 'node:test';
import type { Request as ExpressRequest } from 'express';
import { verifyPagueiServerRequest } from './paymentRoutes.ts';

test('Paguei server-to-server HMAC accepts the exact raw body and rejects stale or changed requests', () => {
  const names = ['APIGRADE_PAGUEI_SERVER_SECRET', 'APIGRADE_PAGUEI_APP_ID', 'APIGRADE_PAGUEI_ORG_ID'];
  const previous = new Map(names.map((name) => [name, process.env[name]]));
  const secret = 'paguei-server-hmac-secret-with-at-least-32-characters';
  try {
    process.env.APIGRADE_PAGUEI_SERVER_SECRET = secret;
    process.env.APIGRADE_PAGUEI_APP_ID = 'paguei-ao-core';
    process.env.APIGRADE_PAGUEI_ORG_ID = 'paguei-ao';
    const timestamp = String(Math.floor(Date.now() / 1000));
    const rawBody = JSON.stringify({ amountAoa: 2500, methodCode: 'mcx_express' });
    const signature = crypto.createHmac('sha256', secret).update(`${timestamp}.${rawBody}`).digest('hex');
    const request = new Request('https://api.apigrade.example/api/v1/payments/charges', {
      method: 'POST',
      headers: {
        'X-ApiGrade-App-Id': 'paguei-ao-core',
        'X-ApiGrade-Org-Id': 'paguei-ao',
        'X-ApiGrade-Timestamp': timestamp,
        'X-ApiGrade-Signature': `sha256=${signature}`,
        'Content-Type': 'application/json',
      },
      body: rawBody,
    }) as unknown as ExpressRequest & { rawBody?: string };
    request.rawBody = rawBody;
    assert.equal(verifyPagueiServerRequest(request), true);

    const tampered = new Request('https://api.apigrade.example/api/v1/payments/charges', {
      method: 'POST',
      headers: {
        'X-ApiGrade-App-Id': 'paguei-ao-core',
        'X-ApiGrade-Org-Id': 'paguei-ao',
        'X-ApiGrade-Timestamp': timestamp,
        'X-ApiGrade-Signature': `sha256=${signature}`,
        'Content-Type': 'application/json',
      },
      body: rawBody,
    }) as unknown as ExpressRequest & { rawBody?: string };
    tampered.rawBody = rawBody + ' ';
    assert.equal(verifyPagueiServerRequest(tampered), false);

    const wrongApp = new Request('https://api.apigrade.example/api/v1/payments/charges', {
      method: 'POST',
      headers: {
        'X-ApiGrade-App-Id': 'another-app',
        'X-ApiGrade-Org-Id': 'paguei-ao',
        'X-ApiGrade-Timestamp': timestamp,
        'X-ApiGrade-Signature': `sha256=${signature}`,
      },
      body: rawBody,
    }) as unknown as ExpressRequest & { rawBody?: string };
    wrongApp.rawBody = rawBody;
    assert.equal(verifyPagueiServerRequest(wrongApp), false);
  } finally {
    for (const name of names) {
      const value = previous.get(name);
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  }
});
