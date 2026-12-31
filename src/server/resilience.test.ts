import test from 'node:test';
import assert from 'node:assert/strict';
import { calculatePollingBackoffSeconds, isRetryableDeliveryFailure } from './dispatcher.ts';

test('automatic webhook retries only transient delivery failures', () => {
  assert.equal(isRetryableDeliveryFailure(0), true);
  assert.equal(isRetryableDeliveryFailure(408), true);
  assert.equal(isRetryableDeliveryFailure(429), true);
  assert.equal(isRetryableDeliveryFailure(503), true);
  assert.equal(isRetryableDeliveryFailure(401), false);
  assert.equal(isRetryableDeliveryFailure(403), false);
  assert.equal(isRetryableDeliveryFailure(404), false);
  assert.equal(isRetryableDeliveryFailure(422), false);
});

test('polling failures use capped exponential backoff', () => {
  assert.equal(calculatePollingBackoffSeconds(1, 60), 120);
  assert.equal(calculatePollingBackoffSeconds(2, 60), 240);
  assert.equal(calculatePollingBackoffSeconds(3, 60), 480);
  assert.equal(calculatePollingBackoffSeconds(10, 60), 3600);
  assert.equal(calculatePollingBackoffSeconds(1, 1), 30);
});
