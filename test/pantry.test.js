import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  changeUnits, checkInvite, cleanBarcode, cleanEmail, cleanName, inviteMessage, elsewhereProducts, favoritesOf, filterItems, findByBarcode, findSame, typeOf,
  groupByCategory, isShared, itemsOf, matches, nameFromOpenFoodFacts, peopleOf, shoppingList, statusOf, summaryOf,
} from '../ui/pantry.js';

const data = {
  pantries: [
    { id: 'casa', name: 'Casa', createdAt: 1, owner: 'u1', members: ['u1', 'u2'], people: { u1: { name: 'Mer', email: 'mer@x.com' }, u2: { name: 'Ana', email: 'ana@x.com' } }, invites: [] },
    { id: 'ofi', name: 'Oficina', createdAt: 2, owner: 'u1', members: ['u1'], people: {}, invites: [] },
  ],
  items: [
    { id: 'yerba', pantry: 'casa', name: 'Yerba 1 kg', category: 'Infusiones', barcodes: ['7790387010359'], units: 1, min: 1, uses: 9 },
    { id: 'leche', pantry: 'casa', name: 'Leche', category: 'Lácteos', barcodes: [], units: 0, min: 2, uses: 4 },
    { id: 'cafe', pantry: 'casa', name: 'Café molido', category: 'Infusiones', barcodes: [], units: 3, min: 1, uses: 0 },
    { id: 'jabon', pantry: 'casa', name: 'Jabón', category: '', barcodes: [], units: 2 },
    { id: 'cafe2', pantry: 'ofi', name: 'Café molido', category: 'Infusiones', barcodes: ['123456'], units: 0, min: 1, uses: 2 },
    { id: 'te', pantry: 'ofi', name: 'Té verde', category: 'Infusiones', barcodes: ['999999'], units: 4 },
  ],
};

test('estado según unidades y mínimo', () => {
  assert.equal(statusOf(0, 1), 'out');
  assert.equal(statusOf(1, 1), 'low');
  assert.equal(statusOf(2, 1), 'ok');
  assert.equal(statusOf(1, 0), 'ok');
});

test('los productos de una alacena, por nombre', () => {
  const items = itemsOf(data, 'casa');
  assert.deepEqual(items.map((i) => i.product.id), ['cafe', 'jabon', 'leche', 'yerba']);
  assert.equal(items.find((i) => i.product.id === 'jabon').min, 1, 'mínimo por defecto');
  assert.deepEqual(summaryOf(items), { total: 4, low: 1, out: 1 });
});

test('buscar sin tildes, por palabras, categoría o código', () => {
  const cafe = data.items[2];
  assert.ok(matches(cafe, 'cafe'));
  assert.ok(matches(cafe, 'MOLIDO caf'));
  assert.ok(matches(cafe, 'infusion'));
  assert.ok(!matches(cafe, 'yerba'));
  assert.ok(matches(data.items[0], '77903'));
});

test('filtros Poco y Sin stock', () => {
  const items = itemsOf(data, 'casa');
  assert.deepEqual(filterItems(items, { filter: 'low' }).map((i) => i.product.id), ['leche', 'yerba']);
  assert.deepEqual(filterItems(items, { filter: 'out' }).map((i) => i.product.id), ['leche']);
  assert.deepEqual(filterItems(items, { query: 'le' }).map((i) => i.product.id), ['leche']);
});

test('categorías en orden y "Otros" al final', () => {
  const groups = groupByCategory(itemsOf(data, 'casa'));
  assert.deepEqual(groups.map((g) => g.category), ['Infusiones', 'Lácteos', 'Otros']);
  assert.deepEqual(groups[0].items.map((i) => i.product.id), ['cafe', 'yerba']);
});

test('favoritos: lo más usado primero', () => {
  assert.deepEqual(favoritesOf(itemsOf(data, 'casa')).map((i) => i.product.id), ['yerba', 'leche']);
});

test('para comprar, de una alacena o de todas', () => {
  assert.deepEqual(shoppingList(data, 'casa')[0].items.map((i) => i.product.id), ['leche', 'yerba']);
  const all = shoppingList(data);
  assert.deepEqual(all.map((g) => g.pantry.id), ['casa', 'ofi']);
  assert.deepEqual(all[1].items.map((i) => i.product.id), ['cafe2']);
});

test('código de barras: en esta alacena o, si se pide, en cualquiera', () => {
  assert.equal(findByBarcode(data, '7790387010359', 'casa').id, 'yerba');
  assert.equal(findByBarcode(data, '999999', 'casa'), null);
  assert.equal(findByBarcode(data, '999999', 'casa', { anywhere: true }).id, 'te');
  assert.equal(findByBarcode(data, '12', 'casa', { anywhere: true }), null);
});

test('productos de otras alacenas que no están en esta', () => {
  assert.deepEqual(elsewhereProducts(data, 'casa').map((i) => i.id), ['te']);
  assert.deepEqual(elsewhereProducts(data, 'ofi').map((i) => i.id), ['jabon', 'leche', 'yerba']);
});

test('personas de una alacena compartida', () => {
  assert.deepEqual(peopleOf(data.pantries[0], 'u2').map((p) => [p.name, p.owner, p.me]), [['Mer', true, false], ['Ana', false, true]]);
  assert.ok(isShared(data.pantries[0]));
  assert.ok(!isShared(data.pantries[1]));
  assert.ok(isShared({ members: ['u1'], invites: ['a@b.com'] }));
});

test('invitar: mail válido, ni alguien que ya está ni una invitación repetida', () => {
  const casa = { ...data.pantries[0], invites: ['leo@x.com'] };
  assert.deepEqual(checkInvite(casa, '  Juli@X.com '), { email: 'juli@x.com' });
  assert.match(checkInvite(casa, 'juli').error, /no parece válido/);
  assert.match(checkInvite(casa, 'ANA@x.com').error, /ya está en Casa/);
  assert.match(checkInvite(casa, 'leo@x.com').error, /ya tiene la invitación/);
  const text = inviteMessage('Casa', 'juli@x.com', 'https://ejemplo.test/');
  assert.match(text, /"Casa"/);
  assert.match(text, /juli@x\.com/);
  assert.match(text, /https:\/\/ejemplo\.test\//);
});

test('usar y comprar: nunca baja de 0 y usar cuenta para favoritos', () => {
  assert.deepEqual(changeUnits({ units: 2, uses: 3 }, -1), { units: 1, uses: 4, usesDelta: 1, unitsDelta: -1, changed: true });
  assert.deepEqual(changeUnits({ units: 0, uses: 3 }, -1), { units: 0, uses: 3, usesDelta: 0, unitsDelta: 0, changed: false });
  assert.deepEqual(changeUnits({ units: 0 }, 1), { units: 1, uses: 0, usesDelta: 0, unitsDelta: 1, changed: true });
});

test('limpiar códigos, nombres y mails', () => {
  assert.equal(cleanBarcode(' 7790 387010359 '), '7790387010359');
  assert.equal(cleanBarcode('12'), null);
  assert.equal(cleanName('  yerba   suave '), 'Yerba suave');
  assert.equal(cleanEmail(' Ana.Perez@Gmail.com '), 'ana.perez@gmail.com');
  assert.equal(cleanEmail('ana'), null);
});

test('nombre desde Open Food Facts', () => {
  assert.equal(nameFromOpenFoodFacts({ status: 1, product: { product_name: 'Yerba mate suave', brands: 'Playadito,Liebig', quantity: '1 kg' } }),
    'Yerba mate suave Playadito 1 kg');
  assert.equal(nameFromOpenFoodFacts({ status: 1, product: { product_name_es: 'Leche La Serenísima', product_name: 'Milk', brands: 'La Serenísima' } }),
    'Leche La Serenísima');
  assert.equal(nameFromOpenFoodFacts({ status: 0 }), null);
  assert.equal(nameFromOpenFoodFacts({ status: 1, product: { brands: 'X' } }), null);
});

test('qué es un producto, sin importar la marca', () => {
  const type = (text) => typeOf(text)?.name ?? null;
  assert.equal(type('Leche La Serenísima 1 L'), 'Leche');
  assert.equal(type('Sancor Leche descremada'), 'Leche');
  assert.equal(type('Yerba mate suave Playadito 1 kg'), 'Yerba');
  assert.equal(type('Taragüí yerba con palo'), 'Yerba');
  assert.equal(type('Dulce de leche Ilolay'), 'Dulce de leche');
  assert.equal(type('Leche en polvo Nido'), 'Leche en polvo');
  assert.equal(type('Chocolate con leche'), null);
  assert.equal(type('Galletitas con sal'), 'Galletitas');
  assert.equal(type('Arroz con leche'), 'Arroz con leche');
  assert.equal(type('Té verde'), 'Té');
  assert.equal(type('Coca-Cola'), null);
});

test('otra marca es el mismo producto de la alacena', () => {
  assert.equal(findSame(data, 'Leche Sancor 1 L', 'casa').id, 'leche');
  assert.equal(findSame(data, 'Yerba mate Taragüí', 'casa').id, 'yerba');
  assert.equal(findSame(data, 'Dulce de leche', 'casa'), null);
  assert.equal(findSame(data, 'jabon', 'casa').id, 'jabon');
  assert.equal(findSame(data, 'Leche Sancor', 'ofi'), null);
});
