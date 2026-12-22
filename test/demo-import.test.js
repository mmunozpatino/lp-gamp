import assert from 'node:assert/strict';
import { test } from 'node:test';
import { demoImport, hasDemoData } from '../ui/pantry.js';

const me = { uid: 'ana123', name: 'Ana', email: 'ana@example.com' };

const saved = {
  pantries: [
    { id: 'casa', name: 'Casa', owner: 'demo', members: ['demo', 'otra'], people: { demo: { name: 'Modo de prueba' } }, invites: ['x@lp-gamp.test'], createdAt: 5 },
    { id: 'ajena', name: 'Ajena', owner: 'otra', members: ['otra'], invites: ['prueba@lp-gamp.test'] },
  ],
  items: [
    { id: 'leche', pantry: 'casa', name: 'Leche', category: 'Lácteos', barcodes: ['779'], units: 3, min: 1, uses: 7, createdAt: 9 },
    { id: 'arroz', pantry: 'ajena', name: 'Arroz', units: 1 },
  ],
  lists: [
    {
      id: 'super', pantry: 'casa', createdAt: 10, createdBy: 'demo', status: 'done', finishedAt: 11, added: true,
      items: { r1: { name: 'Leche', product: 'leche', qty: 2, price: 1500, done: true, order: 0 } },
    },
    { id: 'otra', pantry: 'ajena', createdAt: 1, status: 'open', items: {} },
  ],
};

test('hasDemoData: solo si hay alacenas del usuario de prueba', () => {
  assert.equal(hasDemoData(saved), true);
  assert.equal(hasDemoData({ pantries: [saved.pantries[1]] }), false);
  assert.equal(hasDemoData(null), false);
});

test('demoImport: las alacenas pasan a ser de la cuenta, sin invitaciones ni otras personas', () => {
  const { pantries } = demoImport(saved, me, 99);
  assert.deepEqual(pantries, [{
    type: 'set',
    pantry: 'casa',
    doc: { name: 'Casa', owner: 'ana123', members: ['ana123'], people: { ana123: { name: 'Ana', email: 'ana@example.com' } }, invites: [], createdAt: 5 },
  }]);
});

test('demoImport: productos y listas de esas alacenas, con los mismos ids', () => {
  const { children } = demoImport(saved, me, 99);
  assert.deepEqual(children, [
    {
      type: 'set', pantry: 'casa', item: 'leche',
      doc: { pantry: 'casa', name: 'Leche', category: 'Lácteos', barcodes: ['779'], units: 3, min: 1, uses: 7, createdAt: 9 },
    },
    {
      type: 'set', pantry: 'casa', list: 'super',
      doc: {
        pantry: 'casa', createdAt: 10, createdBy: 'ana123', status: 'done', finishedAt: 11, added: true,
        items: { r1: { name: 'Leche', product: 'leche', qty: 2, price: 1500, done: true, order: 0 } },
      },
    },
  ]);
});

test('demoImport: sin campos undefined (Firestore no los acepta)', () => {
  const { children } = demoImport({ pantries: [{ id: 'p', members: ['demo'] }], items: [{ id: 'i', pantry: 'p' }], lists: [{ id: 'l', pantry: 'p' }] }, me, 7);
  for (const op of children) for (const value of Object.values(op.doc)) assert.notEqual(value, undefined);
  assert.deepEqual(children[0].doc, { pantry: 'p', name: 'Producto', category: '', barcodes: [], units: 0, min: 1, uses: 0, createdAt: 7 });
  assert.deepEqual(children[1].doc, { pantry: 'p', createdAt: 7, createdBy: 'ana123', status: 'open', items: {} });
});

test('demoImport: un 0 guardado en "avisar cuando queden" se respeta', () => {
  const { children } = demoImport({ pantries: [{ id: 'p', members: ['demo'] }], items: [{ id: 'i', pantry: 'p', min: 0 }] }, me, 7);
  assert.equal(children[0].doc.min, 0);
});
