import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  MAX_WAIT_MS, QUIET_MS, activityText, changeEvent, cleanEvent, cleanPrefs, defaultPrefs, firstName, inviteText, joinNames,
  readyGroups, summarize, wants,
} from '../ui/notify.js';

const buy = (product, delta, units, min = 0) => ({ kind: 'cambio', product, delta, units, min });
const ctx = { actor: 'Julieta Pérez', pantry: 'Casa' };

test('preferencias: por defecto apagadas, con todo; las raras se limpian', () => {
  const base = defaultPrefs();
  assert.equal(base.on, false);
  assert.ok(Object.values(base.types).every(Boolean));
  assert.deepEqual(cleanPrefs(null), base);
  const clean = cleanPrefs({ on: true, types: { usos: false, inventado: false }, off: ['casa', 'casa', 3, ''] });
  assert.equal(clean.on, true);
  assert.equal(clean.types.usos, false);
  assert.equal(clean.types.compras, true);
  assert.equal('inventado' in clean.types, false);
  assert.deepEqual(clean.off, ['casa']);
  assert.equal(wants(clean, 'compras', 'casa'), false);
  assert.equal(wants(clean, 'compras', 'oficina'), true);
  assert.equal(wants(clean, 'usos', 'oficina'), false);
});

test('changeEvent: antes y después del producto', () => {
  assert.deepEqual(changeEvent({ name: 'Leche', units: 1, min: 2 }, { name: 'Leche', units: 3, min: 2 }), buy('Leche', 2, 3, 2));
  assert.equal(changeEvent({ name: 'Leche', units: 1 }, { name: 'Leche', units: 1 }), null);
  assert.deepEqual(changeEvent(null, { name: 'Pan', units: 2 }), buy('Pan', 2, 2, 0));
});

test('cleanEvent: solo lo conocido, con largos acotados', () => {
  assert.equal(cleanEvent({ kind: 'borrar-todo' }), null);
  assert.equal(cleanEvent(buy('', 1, 1)), null);
  assert.equal(cleanEvent(buy('Leche', 0, 1)), null);
  assert.equal(cleanEvent(buy('x'.repeat(200), 1, 1)).product.length, 80);
  assert.deepEqual(cleanEvent({ kind: 'lista', action: 'empezo', extra: 1 }), { kind: 'lista', action: 'empezo', added: false });
  assert.equal(cleanEvent({ kind: 'lista', action: 'otra' }), null);
  assert.deepEqual(cleanEvent({ kind: 'invitacion', email: ' Ana@Mail.com ' }), { kind: 'invitacion', email: 'ana@mail.com' });
  assert.equal(cleanEvent({ kind: 'invitacion', email: 'no es mail' }), null);
});

test('readyGroups: un minuto quieto, o cinco desde el primero', () => {
  const now = 10 * 60_000;
  const rows = [
    { group: 'quieto', created: now - QUIET_MS - 1 },
    { group: 'cargando', created: now - 30_000 },
    { group: 'cargando', created: now - 10_000 },
    { group: 'largo', created: now - MAX_WAIT_MS },
    { group: 'largo', created: now - 5_000 },
  ];
  assert.deepEqual(readyGroups(rows, now).sort(), ['largo', 'quieto']);
});

test('summarize: junta por producto, compensa "Deshacer" y ve lo que se terminó o quedó poco', () => {
  const s = summarize([
    buy('Leche', 1, 1), buy('Leche', 1, 2), buy('Leche', 1, 3), // compró 3
    buy('Arroz', 1, 5), buy('Arroz', -1, 4), // sumó y deshizo: nada
    buy('Yerba', -1, 0), // se terminó
    buy('Café', -1, 1, 1), // quedó poco
    buy('Azúcar', -1, 3, 1), // usó, pero queda bien
  ]);
  assert.deepEqual(s.compras, [{ product: 'Leche', qty: 3 }]);
  assert.deepEqual(s.usos, [{ product: 'Yerba', qty: 1 }, { product: 'Café', qty: 1 }, { product: 'Azúcar', qty: 1 }]);
  assert.deepEqual(s.stock, [{ product: 'Yerba', state: 'sin' }, { product: 'Café', state: 'poco' }]);
});

test('summarize: armar y terminar una lista es solo "terminó"', () => {
  const s = summarize([{ kind: 'lista', action: 'empezo' }, { kind: 'lista', action: 'termino', added: true }]);
  assert.deepEqual(s.listas, [{ action: 'termino', added: true }]);
});

test('activityText: una ráfaga grande es una sola notificación', () => {
  const events = Array.from({ length: 15 }, (_, i) => buy(`Producto ${i}`, 1, 1));
  assert.deepEqual(activityText(summarize(events), ctx), { title: 'Casa', body: 'Julieta cargó 15 productos' });
});

test('activityText: pocos productos, con nombre y cantidad', () => {
  const s = summarize([buy('Leche', 2, 2), buy('Pan', 1, 1), buy('Yerba', -1, 0)]);
  assert.equal(activityText(s, ctx).body, 'Julieta compró Leche (2) y Pan. Julieta usó Yerba. Se terminó Yerba');
});

test('activityText: solo los tipos que eligió cada una', () => {
  const s = summarize([buy('Leche', 2, 2), buy('Yerba', -1, 0)]);
  const types = { ...defaultPrefs().types, compras: false, usos: false };
  assert.equal(activityText(s, ctx, types).body, 'Se terminó Yerba');
  assert.equal(activityText(s, ctx, { ...types, stock: false }), null);
  assert.equal(activityText(summarize([buy('Arroz', 1, 5), buy('Arroz', -1, 4)]), ctx), null);
});

test('activityText: listas y personas', () => {
  const s = summarize([
    { kind: 'lista', action: 'termino', added: true },
    { kind: 'persona', action: 'entro', name: '' },
    { kind: 'persona', action: 'saco', name: 'Pepe Argento' },
  ]);
  assert.equal(activityText(s, ctx).body,
    'Julieta terminó la lista del super y sumó lo comprado. Julieta se sumó a la alacena. Julieta sacó a Pepe de la alacena');
});

test('invitación y nombres', () => {
  assert.deepEqual(inviteText(ctx), { title: 'Te invitaron a una alacena', body: 'Julieta te invitó a Casa. Tocá para verla.' });
  assert.equal(firstName(''), 'Alguien');
  assert.equal(joinNames(['a', 'b', 'c']), 'a, b y c');
  assert.equal(joinNames([]), '');
});
