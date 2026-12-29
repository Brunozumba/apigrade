import test from 'node:test';
import assert from 'node:assert/strict';
import { store } from './store';

test('store initializes cleanly in local JSON persistence mode', async () => {
  await store.init();
  assert.equal(store.getPersistenceStatus().mode, 'local_json');
  assert.ok(Array.isArray(store.state.plans));
  assert.ok(Array.isArray(store.state.eventDefinitions));
});
