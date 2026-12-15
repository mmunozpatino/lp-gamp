import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  formatDay, formatMoney, lastPrice, listLines, listSuggestions, listSummary, monthName, openList, parsePrice, pastLists,
  suggestedQty,
} from '../ui/pantry.js';

const dec15 = new Date(2026, 11, 15, 10, 42).getTime();
const dec2 = new Date(2026, 11, 2, 18, 5).getTime();
const nov20 = new Date(2026, 10, 20, 9, 0).getTime();

const data = {
  pantries: [{ id: 'casa', name: 'Casa' }],
  items: [
    { id: 'yerba', pantry: 'casa', name: 'Yerba', units: 1, min: 1 },
    { id: 'leche', pantry: 'casa', name: 'Leche', units: 0, min: 2 },
    { id: 'cafe', pantry: 'casa', name: 'Café', units: 3, min: 1 },
  ],
  lists: [
    { id: 'hoy', pantry: 'casa', createdAt: dec15, status: 'open', items: {
      a: { name: 'Leche', product: 'leche', qty: 3, price: 1200, done: true, order: 1 },
      b: { name: 'Yerba', product: 'yerba', qty: 1, price: null, done: false, order: 2 },
      c: { name: 'Pan', product: null, qty: 2, price: 500, done: false, order: 3 },
    } },
    { id: 'dic', pantry: 'casa', createdAt: dec2, status: 'done', items: {
      a: { name: 'leche', qty: 2, price: 1100, done: true, order: 1 },
      b: { name: 'Arroz', qty: 1, price: 900, done: true, order: 2 },
      c: { name: 'Fideos', qty: 1, price: 700, done: false, order: 3 },
    } },
    { id: 'nov', pantry: 'casa', createdAt: nov20, status: 'done', items: {
      a: { name: 'Leche', qty: 1, price: 1000, done: true, order: 1 },
    } },
    { id: 'otra', pantry: 'ofi', createdAt: dec15, status: 'open', items: {} },
  ],
};

test('fechas y plata como se leen en Argentina', () => {
  assert.equal(formatDay(dec15, dec15), 'Martes 15 de diciembre');
  assert.equal(formatDay(dec15, new Date(2027, 0, 3).getTime()), 'Martes 15 de diciembre de 2026');
  assert.equal(monthName(dec2), 'Diciembre 2026');
  assert.equal(formatMoney(12410), '$\u00a012.410');
  assert.equal(formatMoney(980.5), '$\u00a0980,50');
  assert.equal(formatMoney(0), '$\u00a00');
});

test('precio escrito a mano', () => {
  assert.equal(parsePrice('1.250'), 1250);
  assert.equal(parsePrice('1250,50'), 1250.5);
  assert.equal(parsePrice('$ 980'), 980);
  assert.equal(parsePrice('12.5'), 12.5);
  assert.equal(parsePrice(''), null);
  assert.equal(parsePrice('abc'), null);
});

test('qué poner en una lista nueva y cuánto', () => {
  assert.equal(suggestedQty({ units: 0, min: 0 }), 1);
  assert.equal(suggestedQty({ units: 0, min: 2 }), 3);
  const { out, low } = listSuggestions(data, 'casa');
  assert.deepEqual(out.map((i) => [i.product.name, i.qty]), [['Leche', 3]]);
  assert.deepEqual(low.map((i) => [i.product.name, i.qty]), [['Yerba', 1]]);
});

test('renglones, carrito y gastado', () => {
  const list = openList(data, 'casa');
  assert.equal(list.id, 'hoy');
  assert.deepEqual(listLines(list).map((l) => l.name), ['Leche', 'Yerba', 'Pan']);
  // Solo cuenta lo que está en el carrito.
  assert.deepEqual(listSummary(list), { count: 3, done: 1, total: 3600 });
  assert.equal(openList(data, 'nada'), null);
});

test('listas anteriores por mes, con el total de cada mes', () => {
  const months = pastLists(data, 'casa');
  assert.deepEqual(months.map((m) => [m.month, m.total, m.lists.map((l) => l.id)]), [
    ['Diciembre 2026', 3100, ['dic']],
    ['Noviembre 2026', 1000, ['nov']],
  ]);
});

test('lo que costó la última vez', () => {
  assert.equal(lastPrice(data, 'casa', 'Leche', dec15), 1100);
  assert.equal(lastPrice(data, 'casa', 'Leche', dec2), 1000);
  assert.equal(lastPrice(data, 'casa', 'Fideos', dec15), null);
});
