import assert from 'node:assert/strict';
import { test } from 'node:test';
import { NO_ACCOUNT_DATA_KEY, TEST_DATA_KEY, storageMode } from '../ui/pantry.js';

test('con cuenta configurada y sin elegir el modo de prueba: Firestore', () => {
  assert.deepEqual(storageMode(true, false), { demo: false, key: null, canLeave: false });
});

test('sin configuración: sin cuenta, con los datos que se ofrecen pasar a la cuenta', () => {
  assert.deepEqual(storageMode(false, false), { demo: true, key: NO_ACCOUNT_DATA_KEY, canLeave: false });
  assert.deepEqual(storageMode(false, true), { demo: true, key: NO_ACCOUNT_DATA_KEY, canLeave: false });
});

test('modo de prueba elegido: datos aparte, que nunca se ofrecen pasar a la cuenta, y se puede salir', () => {
  const mode = storageMode(true, true);
  assert.deepEqual(mode, { demo: true, key: TEST_DATA_KEY, canLeave: true });
  assert.notEqual(mode.key, NO_ACCOUNT_DATA_KEY);
});
