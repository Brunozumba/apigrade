import test from 'node:test';
import assert from 'node:assert/strict';
import { isCloudRunRuntime } from './firestoreAdapter';

test('Cloud Run runtime is detected from the platform K_SERVICE variable', () => {
  assert.equal(isCloudRunRuntime({ K_SERVICE: 'apigrade-api' }), true);
});

test('local and non-Cloud-Run environments do not use the Cloud Run runtime path', () => {
  assert.equal(isCloudRunRuntime({ NODE_ENV: 'production' }), false);
  assert.equal(isCloudRunRuntime({ K_SERVICE: '  ' }), false);
});
