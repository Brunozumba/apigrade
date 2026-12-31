import test from 'node:test';
import assert from 'node:assert/strict';
import { store } from './store';

test('store initializes cleanly using the configured persistence provider', async () => {
  await store.init();

  const databaseUrl = (process.env['DATABASE_URL'] ?? '').trim();
  const persistenceMode = (process.env['PERSISTENCE_MODE'] ?? 'auto').trim().toLowerCase();
  const hasPostgresUrl = databaseUrl.startsWith('postgres://') || databaseUrl.startsWith('postgresql://');
  const postgresEnabled = persistenceMode !== 'local_json' && hasPostgresUrl;
  const expectedMode = postgresEnabled
    ? databaseUrl.toLowerCase().includes('neon.tech')
      ? 'neon_postgres'
      : 'postgres'
    : 'local_json';

  assert.equal(store.getPersistenceStatus().mode, expectedMode);
  assert.ok(Array.isArray(store.state.plans));
  assert.ok(Array.isArray(store.state.eventDefinitions));
  assert.ok(Array.isArray(store.state.integrations));
});
