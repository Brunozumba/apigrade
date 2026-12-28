import test from 'node:test';
import assert from 'node:assert/strict';
import { assertProductionPersistenceAvailable } from './store';

test('production startup refuses to run without a Firestore persistence context', () => {
  assert.throws(
    () => assertProductionPersistenceAvailable(null, { NODE_ENV: 'production' }),
    /Persistência de produção indisponível/
  );
});

test('development may use local persistence when Firestore is not configured', () => {
  assert.doesNotThrow(
    () => assertProductionPersistenceAvailable(null, { NODE_ENV: 'development' })
  );
});

test('production accepts an initialized Firestore persistence context', () => {
  assert.doesNotThrow(
    () => assertProductionPersistenceAvailable({ mode: 'firestore' }, { NODE_ENV: 'production' })
  );
});
