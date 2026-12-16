import { test } from 'node:test';
import assert from 'node:assert/strict';
import { megabytes, parseReleaseNotes } from '../ui/updates.js';
import { releaseNotes } from '../scripts/changelog.mjs';

test('las novedades de la release vuelven a ser título y explicación', () => {
  const changes = [
    { title: 'Barra de progreso al actualizar', body: 'Muestra cuánto se bajó.\n\nY queda más linda.' },
    { title: 'Arreglo chico', body: '' },
  ];
  assert.deepEqual(parseReleaseNotes(releaseNotes({ changes })), changes);
});

test('sin cambios no muestra nada', () => {
  assert.deepEqual(parseReleaseNotes(releaseNotes({ changes: [] })), []);
  assert.deepEqual(parseReleaseNotes(''), []);
  assert.deepEqual(parseReleaseNotes(null), []);
});

test('un texto suelto es un cambio', () => {
  assert.deepEqual(parseReleaseNotes('Arreglos varios'), [{ title: 'Arreglos varios', body: '' }]);
});

test('megabytes con un decimal y coma', () => {
  assert.equal(megabytes(4404019), '4,2 MB');
  assert.equal(megabytes(0), '0,0 MB');
  assert.equal(megabytes(undefined), '0,0 MB');
});

test('CHANGELOG.md: cada versión con su fecha y sus cambios', async () => {
  const { changelogMarkdown } = await import('../scripts/changelog.mjs');
  const md = changelogMarkdown({ versions: [
    { version: '0.1.2', date: '2026-12-16', changes: [{ title: 'Algo nuevo', body: 'Explicación.' }] },
    { version: '0.1.1', date: '2026-12-15', changes: [] },
  ] });
  assert.match(md, /^# Novedades de LP Gamp\n/);
  assert.match(md, /## 0\.1\.2 \(2026-12-16\)\n\n- Algo nuevo\n\n  Explicación\.\n/);
  assert.match(md, /## 0\.1\.1 \(2026-12-15\)\n\nSin cambios en la app\.\n$/);
});
