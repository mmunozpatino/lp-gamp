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
