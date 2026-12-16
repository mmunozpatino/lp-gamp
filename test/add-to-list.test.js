import assert from 'node:assert/strict';
import { test } from 'node:test';
import { addToListPlan, listCandidates, listLineOf, listedProducts } from '../ui/pantry.js';

const data = {
  pantries: [{ id: 'casa', name: 'Casa' }, { id: 'ofi', name: 'Oficina' }],
  items: [
    { id: 'yerba', pantry: 'casa', name: 'Yerba', units: 4, min: 1 },
    { id: 'leche', pantry: 'casa', name: 'Leche', units: 0, min: 2 },
    { id: 'pan', pantry: 'casa', name: 'Pan', units: 2, min: 0 },
    { id: 'cafe', pantry: 'casa', name: 'Café', units: 3, min: 1, brands: { cabrales: { name: 'Cabrales', units: 1 } } },
    { id: 'te', pantry: 'casa', name: 'Té', units: 5, min: 0 },
    { id: 'yerba2', pantry: 'ofi', name: 'Yerba', units: 1, min: 0 },
  ],
  lists: [
    { id: 'hoy', pantry: 'casa', createdAt: 2, status: 'open', items: {
      a: { name: 'Leche', product: 'leche', qty: 2, price: null, done: false, order: 1 },
      b: { name: 'pan', product: null, qty: 1, price: null, done: false, order: 2 },
      c: { name: 'Café', product: 'cafe', qty: 1, price: 900, done: true, order: 3 },
    } },
    { id: 'vieja', pantry: 'casa', createdAt: 1, status: 'done', items: {
      a: { name: 'Yerba', product: 'yerba', qty: 1, price: 100, done: true, order: 1 },
    } },
  ],
};
const product = (id) => data.items.find((i) => i.id === id);
const open = data.lists[0];

test('listLineOf: por id del producto, o por nombre si se anotó a mano', () => {
  assert.equal(listLineOf(open, product('leche')).id, 'a');
  assert.equal(listLineOf(open, product('pan')).id, 'b');
  assert.equal(listLineOf(open, product('cafe')).id, 'c');
  assert.equal(listLineOf(open, product('yerba')), null);
  assert.equal(listLineOf(null, product('leche')), null);
});

test('listLineOf: un renglón con otro producto no cuenta aunque se llame igual', () => {
  const list = { items: { a: { name: 'Yerba', product: 'yerba2', qty: 1 } } };
  assert.equal(listLineOf(list, product('yerba')), null);
});

test('listLineOf: si está dos veces, el que no está en el carrito', () => {
  const list = { items: {
    a: { name: 'Leche', product: 'leche', qty: 1, done: true, order: 1 },
    b: { name: 'Leche', product: 'leche', qty: 3, done: false, order: 2 },
  } };
  assert.equal(listLineOf(list, product('leche')).id, 'b');
});

test('listedProducts: lo de la lista en curso, sin la anterior ni otras alacenas', () => {
  const listed = listedProducts(data, 'casa');
  assert.deepEqual([...listed.keys()].sort(), ['cafe', 'leche', 'pan']);
  assert.equal(listed.get('leche').qty, 2);
  assert.equal(listedProducts(data, 'ofi').size, 0);
});

test('addToListPlan: sin lista en curso se arma una', () => {
  const plan = addToListPlan(data, 'ofi', product('yerba2'));
  assert.equal(plan.action, 'create');
  assert.equal(plan.list, null);
});

test('addToListPlan: si ya está, sube la cantidad; si no, renglón nuevo', () => {
  const more = addToListPlan(data, 'casa', product('leche'));
  assert.equal(more.action, 'more');
  assert.equal(more.list.id, 'hoy');
  assert.equal(more.line.id, 'a');
  const add = addToListPlan(data, 'casa', product('yerba'));
  assert.equal(add.action, 'add');
  assert.equal(add.list.id, 'hoy');
});

test('addToListPlan: lo que ya está en el carrito va en un renglón nuevo', () => {
  const plan = addToListPlan(data, 'casa', product('cafe'));
  assert.equal(plan.action, 'add');
  assert.equal(plan.line, null);
});

test('listCandidates: busca en toda la alacena, tenga stock o no, sin lo que ya está', () => {
  assert.deepEqual(listCandidates(data, 'casa', 'e').map((i) => i.product.id), ['cafe', 'leche', 'te', 'yerba']);
  assert.deepEqual(listCandidates(data, 'casa', 'yer').map((i) => i.product.id), ['yerba']);
  assert.deepEqual(listCandidates(data, 'casa', 'e', ['leche', 'cafe']).map((i) => i.product.id), ['te', 'yerba']);
  assert.deepEqual(listCandidates(data, 'casa', 'cabrales').map((i) => i.product.id), ['cafe']);
  assert.equal(listCandidates(data, 'casa', 'yerba')[0].status, 'ok');
});

test('listCandidates: sin buscar nada no muestra nada, y respeta el límite', () => {
  assert.deepEqual(listCandidates(data, 'casa', '  '), []);
  assert.equal(listCandidates(data, 'casa', 'e', [], 2).length, 2);
});
