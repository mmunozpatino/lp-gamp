import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  NO_BRAND, brandFromOpenFoodFacts, brandKey, brandName, brandOfCode, brandUnits, brandsOf, brandsText, changeBrand,
  cleanBrand, demoImport, hasBrands, matches, useChoices, useFrom,
} from '../ui/pantry.js';

const leche = {
  id: 'leche',
  name: 'Leche',
  units: 3,
  uses: 4,
  barcodes: ['7790742000017', '7791111111111', '7792222222222'],
  brands: {
    la_serenisima: { name: 'La Serenísima', units: 2, codes: ['7790742000017'] },
    ilolay: { name: 'Ilolay', units: 0, codes: ['7791111111111'] },
  },
};

test('clave y nombre de una marca', () => {
  assert.equal(brandKey('La Serenísima'), 'la_serenisima');
  assert.equal(brandKey('  Sancor  '), 'sancor');
  assert.equal(brandKey('9 de Oro'), '9_de_oro');
  assert.equal(brandKey('Ñandú.'), 'nandu');
  assert.equal(cleanBrand('  la   serenísima '), 'La serenísima');
  assert.equal(cleanBrand(''), '');
  assert.equal(brandName(leche, 'la_serenisima'), 'La Serenísima');
  assert.equal(brandName(leche, null), NO_BRAND);
});

test('la marca según Open Food Facts', () => {
  assert.equal(brandFromOpenFoodFacts({ status: 1, product: { brands: 'Playadito,Liebig' } }), 'Playadito');
  assert.equal(brandFromOpenFoodFacts({ status: 1, product: { brands: '' } }), '');
  assert.equal(brandFromOpenFoodFacts({ status: 0 }), '');
});

test('desglose: lo que no tiene marca es el total menos las marcas', () => {
  const { brands, none } = brandsOf(leche);
  assert.deepEqual(brands.map((b) => [b.key, b.units]), [['la_serenisima', 2], ['ilolay', 0]]);
  assert.equal(none, 1);
  assert.equal(brandUnits(leche, 'la_serenisima'), 2);
  assert.equal(brandUnits(leche, null), 1);
  assert.equal(brandsText(leche), '2 La Serenísima y 1 sin marca');
  assert.equal(hasBrands(leche), true);
});

test('un producto de antes de las marcas es todo "sin marca"', () => {
  const old = { name: 'Yerba', units: 2 };
  assert.deepEqual(brandsOf(old), { brands: [], none: 2 });
  assert.equal(hasBrands(old), false);
  assert.equal(brandsText(old), '');
  assert.deepEqual(useChoices(old), [{ key: null, name: NO_BRAND, units: 2 }]);
});

test('si las marcas suman más que el total, se ajustan desde la que menos tiene', () => {
  const product = { units: 3, brands: { a: { name: 'A', units: 3 }, b: { name: 'B', units: 1 } } };
  assert.deepEqual(brandsOf(product), { brands: [{ key: 'a', name: 'A', units: 3, codes: [] }, { key: 'b', name: 'B', units: 0, codes: [] }], none: 0 });
  assert.deepEqual(brandsOf({ units: 0, brands: { a: { name: 'A', units: 2 } } }).brands[0].units, 0);
  assert.deepEqual(brandsOf({ units: 2, brands: { a: { name: 'A', units: -1 } } }), { brands: [{ key: 'a', name: 'A', units: 0, codes: [] }], none: 2 });
});

test('de qué marca es un código', () => {
  assert.equal(brandOfCode(leche, '7790742000017'), 'la_serenisima');
  assert.equal(brandOfCode(leche, '7791111111111'), 'ilolay');
  assert.equal(brandOfCode(leche, '7792222222222'), null);
  assert.equal(brandOfCode({ name: 'Yerba' }, '7792222222222'), null);
});

test('de dónde puede salir lo que se usa: se pregunta solo si hay más de una opción', () => {
  assert.deepEqual(useChoices(leche).map((c) => c.key), ['la_serenisima', null]);
  assert.deepEqual(useChoices({ units: 2, brands: { a: { name: 'A', units: 2 } } }).map((c) => c.key), ['a']);
  assert.deepEqual(useChoices({ units: 0 }), []);
});

test('usar una marca que está en 0 descuenta de lo sin marca y después de la que más hay', () => {
  assert.equal(useFrom(leche, 'la_serenisima'), 'la_serenisima');
  assert.equal(useFrom(leche, 'ilolay'), null);
  assert.equal(useFrom({ ...leche, units: 2 }, 'ilolay'), 'la_serenisima');
  assert.equal(useFrom({ ...leche, units: 2 }, null), 'la_serenisima');
  assert.equal(useFrom({ ...leche, units: 0 }, 'ilolay'), 'ilolay');
});

test('usar y comprar mueven el total y la marca juntos', () => {
  assert.deepEqual(changeBrand(leche, -1, 'la_serenisima'), { key: 'la_serenisima', units: 2, uses: 5, unitsDelta: -1, usesDelta: 1, changed: true });
  assert.deepEqual(changeBrand(leche, -1, null), { key: null, units: 2, uses: 5, unitsDelta: -1, usesDelta: 1, changed: true });
  assert.deepEqual(changeBrand(leche, 1, 'ilolay'), { key: 'ilolay', units: 4, uses: 4, unitsDelta: 1, usesDelta: 0, changed: true });
  assert.deepEqual(changeBrand(leche, 2, 'nueva'), { key: 'nueva', units: 5, uses: 4, unitsDelta: 2, usesDelta: 0, changed: true });
  // Nunca baja de 0: de una marca no se descuenta más de lo que tiene.
  assert.equal(changeBrand(leche, -5, 'la_serenisima').unitsDelta, -2);
  assert.equal(changeBrand({ units: 0 }, -1).changed, false);
  // Sin marcas, como antes.
  assert.deepEqual(changeBrand({ units: 1, uses: 0 }, -1), { key: null, units: 0, uses: 1, unitsDelta: -1, usesDelta: 1, changed: true });
});

test('la búsqueda también encuentra por marca', () => {
  assert.equal(matches(leche, 'serenisima'), true);
  assert.equal(matches(leche, 'ilolay leche'), true);
  assert.equal(matches(leche, 'sancor'), false);
});

test('pasar los datos del modo de prueba conserva las marcas', () => {
  const saved = {
    pantries: [{ id: 'p', name: 'Casa', members: ['demo'] }],
    items: [{ ...leche, pantry: 'p' }, { id: 'y', pantry: 'p', name: 'Yerba', units: 1 }],
  };
  const { children } = demoImport(saved, { uid: 'u', name: 'U', email: 'u@x.test' }, 5);
  assert.deepEqual(children[0].doc.brands, leche.brands);
  assert.equal('brands' in children[1].doc, false);
});
