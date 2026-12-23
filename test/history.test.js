import test from 'node:test';
import assert from 'node:assert/strict';
import { FROM_TEXT, dayTitle, daysText, durationStats, historyDays, logEntry, logOf, logText, whenText } from '../ui/pantry.js';

const DAY = 24 * 60 * 60 * 1000;
const t0 = new Date(2026, 11, 1, 10, 0).getTime(); // 1 de diciembre, 10:00
const at = (days, hours = 0) => t0 + days * DAY + hours * 60 * 60 * 1000;

test('logEntry: la marca solo si tiene', () => {
  assert.deepEqual(logEntry({ at: 1, delta: 2, by: 'ana' }), { at: 1, delta: 2, by: 'ana' });
  assert.deepEqual(logEntry({ at: 1, delta: -1, by: 'ana', brand: 'serenisima' }), { at: 1, delta: -1, by: 'ana', brand: 'serenisima' });
});

test('logOf: del más nuevo al más viejo, sin renglones rotos', () => {
  const log = logOf({ log: [{ at: 1, delta: 1, by: 'a' }, { at: 3, delta: -1, by: 'b' }, { at: 'x', delta: 1 }, { at: 2, delta: 0 }] });
  assert.deepEqual(log.map((e) => e.at), [3, 1]);
  assert.deepEqual(logOf({}), []);
});

test('durationStats: sin datos no inventa nada', () => {
  const stats = durationStats({ id: 'leche', pantry: 'casa', units: 2 });
  assert.equal(stats.buyEvery, null);
  assert.equal(stats.perUnit, null);
  assert.equal(stats.lastsFor, null);
});

test('durationStats: cada cuánto se compra, por días (dos compras el mismo día son una)', () => {
  const product = { id: 'leche', pantry: 'casa', units: 0, log: [
    { at: at(0), delta: 2, by: 'a' }, { at: at(0, 3), delta: 1, by: 'b' }, { at: at(7), delta: 2, by: 'a' }, { at: at(14), delta: 2, by: 'a' },
  ] };
  const stats = durationStats(product);
  assert.equal(stats.buys, 3);
  assert.equal(stats.buyEvery, 7);
});

test('durationStats: las listas del super terminadas también son compras', () => {
  const product = { id: 'leche', pantry: 'casa', units: 1, log: [{ at: at(10), delta: 1, by: 'a' }] };
  const lists = [
    { pantry: 'casa', status: 'done', finishedAt: at(0), items: { r: { name: 'Leche', product: 'leche', qty: 2, done: true } } },
    { pantry: 'casa', status: 'done', finishedAt: at(5), items: { r: { name: 'Leche', product: 'leche', qty: 2, done: false } } },
    { pantry: 'otra', status: 'done', finishedAt: at(3), items: { r: { name: 'Leche', product: 'leche', qty: 2, done: true } } },
    { pantry: 'casa', status: 'open', createdAt: at(4), items: { r: { name: 'Leche', product: 'leche', qty: 2, done: true } } },
  ];
  const stats = durationStats(product, lists);
  assert.equal(stats.buys, 2);
  assert.equal(stats.buyEvery, 10);
});

test('durationStats: cuánto dura una unidad y para cuántos días alcanza lo que hay', () => {
  const product = { id: 'leche', pantry: 'casa', units: 2, log: [
    { at: at(0), delta: 4, by: 'a' }, { at: at(2), delta: -1, by: 'a' }, { at: at(5), delta: -2, by: 'b' }, { at: at(6), delta: -1, by: 'a' },
  ] };
  const stats = durationStats(product);
  assert.equal(stats.used, 4);
  assert.equal(stats.perUnit, 1.5);
  assert.equal(stats.lastsFor, 3);
});

test('durationStats: con un solo uso, o todo el mismo día, todavía no sabe cuánto dura', () => {
  assert.equal(durationStats({ id: 'x', pantry: 'casa', units: 1, log: [{ at: at(0), delta: 2, by: 'a' }, { at: at(3), delta: -1, by: 'a' }] }).perUnit, null);
  assert.equal(durationStats({ id: 'x', pantry: 'casa', units: 1, log: [{ at: at(0), delta: -1, by: 'a' }, { at: at(0, 5), delta: -1, by: 'a' }] }).perUnit, null);
});

test('durationStats: sin stock no dice para cuánto alcanza', () => {
  const product = { id: 'x', pantry: 'casa', units: 0, log: [{ at: at(0), delta: 2, by: 'a' }, { at: at(2), delta: -2, by: 'a' }] };
  assert.equal(durationStats(product).perUnit, 1);
  assert.equal(durationStats(product).lastsFor, null);
});

test('daysText: días, semanas o meses', () => {
  assert.equal(daysText(0.4), 'menos de un día');
  assert.equal(daysText(1), '1 día');
  assert.equal(daysText(3.4), '3 días');
  assert.equal(daysText(7), '7 días');
  assert.equal(daysText(15), '2 semanas');
  assert.equal(daysText(31), '4 semanas');
  assert.equal(daysText(60), '2 meses');
});

test('whenText: hoy, ayer, el día de la semana o la fecha', () => {
  const now = at(9, 2);
  assert.equal(whenText(at(9), now), 'hoy');
  assert.equal(whenText(at(8), now), 'ayer');
  assert.equal(whenText(at(5), now), `el ${['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'][new Date(at(5)).getDay()]}`);
  assert.equal(whenText(at(0), now), 'el 1 de diciembre');
});

test('logText: quién, qué y cuándo', () => {
  const pantry = { people: { ana: { name: 'Ana Pérez' } } };
  const product = { brands: { serenisima: { name: 'Serenísima' } } };
  const now = at(0, 1);
  assert.equal(logText({ at: at(0), delta: 2, by: 'yo' }, product, pantry, 'yo', now), 'Vos compraste 2 hoy');
  assert.equal(logText({ at: at(0), delta: -1, by: 'ana', brand: 'serenisima' }, product, pantry, 'yo', now), 'Ana usó 1 Serenísima hoy');
  assert.equal(logText({ at: at(0), delta: -1, by: 'otro' }, product, pantry, 'yo', now), 'Alguien usó 1 hoy');
});

test('logEntry: de dónde vino, solo si no fue a mano', () => {
  assert.deepEqual(logEntry({ at: 1, delta: 1, by: 'a', from: 'escaner' }), { at: 1, delta: 1, by: 'a', from: 'escaner' });
  assert.equal(logOf({ log: [{ at: 1, delta: 1, by: 'a', from: 'lista' }] })[0].from, 'lista');
  assert.equal(FROM_TEXT.lista, 'De la lista del super');
});

test('dayTitle: Hoy, Ayer, el día de esta semana o la fecha entera', () => {
  const now = at(9, 2);
  assert.equal(dayTitle(at(9), now), 'Hoy');
  assert.equal(dayTitle(at(8), now), 'Ayer');
  assert.match(dayTitle(at(5), now), /^[A-ZÁÉÍÓÚ][a-záéíóú]+ 6$/);
  assert.match(dayTitle(at(0), now), /^[A-Z][a-záéíóú]+ 1 de diciembre$/);
});

test('historyDays: por día, del más nuevo al más viejo, con filtro de compras o usos', () => {
  const product = { log: [
    { at: at(0), delta: 2, by: 'a' }, { at: at(0, 3), delta: -1, by: 'a' }, { at: at(1), delta: -1, by: 'b' },
  ] };
  const now = at(1, 5);
  const all = historyDays(product, 'all', now);
  assert.deepEqual(all.map((d) => [d.title, d.entries.length]), [['Hoy', 1], ['Ayer', 2]]);
  assert.equal(all[1].entries[0].delta, -1);
  assert.deepEqual(historyDays(product, 'buy', now).map((d) => d.title), ['Ayer']);
  assert.equal(historyDays(product, 'use', now).flatMap((d) => d.entries).length, 2);
  assert.deepEqual(historyDays({}, 'all', now), []);
});
