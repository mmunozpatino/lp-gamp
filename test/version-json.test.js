import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildVersionJson } from '../scripts/version-json.mjs';

test('version.json con tamaño y huella del APK', () => {
  const data = buildVersionJson({ version: '0.1.3', apkName: 'LP-Gamp.apk', apkBytes: Buffer.from('hola'), notes: '- Cambio\n' });
  assert.deepEqual(data, {
    version: '0.1.3',
    notes: '- Cambio',
    apk: { name: 'LP-Gamp.apk', size: 4, sha256: 'b221d9dbb083a7f33428d7c2a3c3198ae925614d70210e28716ccaa7cd4ddb79' },
  });
  assert.throws(() => buildVersionJson({ version: 'v0.1', apkName: 'x', apkBytes: Buffer.alloc(0) }));
});
