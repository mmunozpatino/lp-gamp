import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TOOLS, ToolError, runTool } from '../src/tools.js';
import { fakeStore, sampleDocs } from './fake-store.js';

const run = (store, name, args, lookup) => runTool(name, args, store, { lookup: lookup ?? (async () => null) });
const item = (store, path) => store.db[`pantries/${path}`];
const itemsNamed = (store, pantry, name) => Object.entries(store.db)
  .filter(([key, value]) => key.startsWith(`pantries/${pantry}/items/`) && value.name === name);

test('las herramientas tienen nombre, descripción y esquema', () => {
  for (const tool of TOOLS) {
    assert.match(tool.name, /^[a-z_]+$/);
    assert.ok(tool.description.length > 20);
    assert.equal(tool.inputSchema.type, 'object');
  }
});

test('esquemas que Gemini acepta y anotaciones completas', () => {
  const NOT_FOR_GEMINI = ['default', 'additionalProperties', 'anyOf', 'oneOf', 'allOf', '$schema', '$ref', 'exclusiveMinimum', 'exclusiveMaximum'];
  const walk = (schema, where) => {
    for (const key of Object.keys(schema)) assert.ok(!NOT_FOR_GEMINI.includes(key), `${where}: ${key}`);
    for (const [name, prop] of Object.entries(schema.properties ?? {})) {
      assert.match(name, /^[a-z]+(_[a-z]+)*$/, `${where}.${name}: los parámetros van en inglés, en snake_case`);
      assert.ok(prop.type, `${where}.${name} sin tipo`);
      assert.ok(prop.description, `${where}.${name} sin descripción`);
      walk(prop, `${where}.${name}`);
    }
  };
  // Los nombres de las herramientas y sus parámetros van en inglés (las descripciones y respuestas, en castellano).
  assert.deepEqual(TOOLS.map((t) => t.name), [
    'list_pantries', 'get_stock', 'search_product', 'add_purchase', 'record_usage', 'get_shopping_list', 'add_to_shopping_list',
  ]);
  for (const tool of TOOLS) {
    walk(tool.inputSchema, tool.name);
    for (const hint of ['readOnlyHint', 'destructiveHint', 'idempotentHint', 'openWorldHint']) {
      assert.equal(typeof tool.annotations[hint], 'boolean', `${tool.name}: ${hint}`);
    }
    assert.match(tool.description, /Ejemplo/);
  }
});

test('list_pantries: solo las de la persona, con resumen y personas', async () => {
  const text = await run(fakeStore('yo', sampleDocs()), 'list_pantries');
  assert.match(text, /Casa \(id casa\)/);
  assert.match(text, /3 productos · 1 quedan poco · 1 sin stock/);
  assert.match(text, /Personas: Yo, Ella/);
  assert.match(text, /Oficina/);
  assert.doesNotMatch(text, /Ajena/);
});

test('get_stock: con varias alacenas pide cuál; filtra lo que queda poco', async () => {
  const store = fakeStore('yo', sampleDocs());
  await assert.rejects(run(store, 'get_stock', {}), (e) => e instanceof ToolError && /"Casa", "Oficina"/.test(e.message));
  const low = await run(store, 'get_stock', { pantry: 'casa', filter: 'low_stock' });
  assert.match(low, /Yerba: 1 unidad \(queda poco\)/);
  assert.match(low, /Arroz: 0 unidades \(sin stock\)/);
  assert.doesNotMatch(low, /Leche/);
  const out = await run(store, 'get_stock', { pantry: 'Casa', filter: 'out_of_stock' });
  assert.match(out, /Arroz/);
  assert.doesNotMatch(out, /Yerba/);
  await assert.rejects(run(store, 'get_stock', { pantry: 'Ajena' }), /No hay una alacena "Ajena"/);
});

test('get_stock: con una sola alacena no hace falta nombrarla', async () => {
  const docs = sampleDocs();
  delete docs['pantries/oficina'];
  const text = await run(fakeStore('yo', docs), 'get_stock', {});
  assert.match(text, /^Casa:/);
});

test('search_product: la marca no importa y busca en todas', async () => {
  const store = fakeStore('yo', sampleDocs());
  assert.match(await run(store, 'search_product', { query: 'leche La Serenísima' }), /Leche: 3 unidades · avisa con 1 — en Casa/);
  assert.match(await run(store, 'search_product', { query: 'cafe' }), /Café: 2 unidades — en Oficina/);
  assert.match(await run(store, 'search_product', { query: 'fideos' }), /No encontré/);
});

test('add_purchase: suma con increment al producto del mismo tipo', async () => {
  const store = fakeStore('yo', sampleDocs());
  const text = await run(store, 'add_purchase', { pantry: 'Casa', product: 'Leche Serenísima 1 L', quantity: 2 });
  assert.match(text, /Leche en Casa: \+2, ahora hay 5 unidades/);
  assert.equal(item(store, 'casa/items/leche').units, 5);
  assert.deepEqual(store.commits.at(-1), [{ path: 'pantries/casa/items/leche', increments: { units: 2 } }]);
});

test('add_purchase: si no existe lo da de alta sin la marca y con su categoría', async () => {
  const store = fakeStore('yo', sampleDocs());
  const text = await run(store, 'add_purchase', { pantry: 'Casa', product: 'fideos Matarazzo tirabuzón', quantity: 3 });
  assert.match(text, /Fideos no estaba en Casa: lo di de alta en Almacén con 3 unidades/);
  const [[path, doc]] = itemsNamed(store, 'casa', 'Fideos');
  assert.match(path, /^pantries\/casa\/items\/\w{20}$/);
  assert.equal(doc.units, 3);
  assert.equal(doc.min, 1);
  assert.equal(doc.uses, 0);
  assert.equal(doc.category, 'Almacén');
  assert.equal(doc.pantry, 'casa');
  // Algo sin tipo conocido queda con el nombre que dio.
  await run(store, 'add_purchase', { pantry: 'Casa', product: 'alfajores' });
  assert.equal(itemsNamed(store, 'casa', 'Alfajores').length, 1);
});

test('add_purchase con código: conocido suma; de otra alacena copia nombre; desconocido pregunta a Open Food Facts', async () => {
  const store = fakeStore('yo', sampleDocs());
  assert.match(await run(store, 'add_purchase', { pantry: 'Casa', barcode: '7790742000017' }), /Leche en Casa: \+1/);
  // El café se conoce en Oficina: en Casa se da de alta como Café, con su código.
  assert.match(await run(store, 'add_purchase', { pantry: 'Casa', barcode: '7790150000011' }), /Café no estaba en Casa/);
  const [[, cafe]] = itemsNamed(store, 'casa', 'Café');
  assert.deepEqual(cafe.barcodes, ['7790150000011']);
  // Desconocido: Open Food Facts dice que es yerba de una marca → suma a Yerba y le guarda el código.
  const lookup = async () => 'Yerba Mate Playadito 1 kg';
  assert.match(await run(store, 'add_purchase', { pantry: 'Casa', barcode: '7791234567890' }, lookup), /Yerba en Casa: \+1, ahora hay 2/);
  assert.deepEqual(item(store, 'casa/items/yerba').barcodes, ['7791234567890']);
  // Desconocido y sin nombre: pide el nombre.
  await assert.rejects(run(store, 'add_purchase', { pantry: 'Casa', barcode: '1111111111' }), /Decime qué producto es/);
  await assert.rejects(run(store, 'add_purchase', { pantry: 'Casa', barcode: '¡no!' }), /no parece un código/);
});

test('record_usage: resta y suma usos; nunca baja de 0', async () => {
  const store = fakeStore('yo', sampleDocs());
  assert.match(await run(store, 'record_usage', { pantry: 'Casa', product: 'leche entera' }), /Leche en Casa: −1, quedan 2 unidades/);
  assert.deepEqual(store.commits.at(-1), [{ path: 'pantries/casa/items/leche', increments: { units: -1, uses: 1 } }]);
  assert.equal(item(store, 'casa/items/leche').uses, 6);
  assert.match(await run(store, 'record_usage', { pantry: 'Casa', product: 'leche', quantity: 5 }), /−2 \(había 2 unidades, descontaste esas\), se terminó/);
  assert.equal(item(store, 'casa/items/leche').units, 0);
  assert.match(await run(store, 'record_usage', { pantry: 'Casa', product: 'arroz' }), /Arroz ya está en 0/);
  await assert.rejects(run(store, 'record_usage', { pantry: 'Casa', product: 'fideos' }), /No encontré "fideos" en Casa/);
  await assert.rejects(run(store, 'record_usage', { pantry: 'Casa', product: 'leche', quantity: 0 }), /entre 1 y 999/);
});

test('record_usage: si otra persona usó lo último a la vez y queda negativo, vuelve a 0', async () => {
  const store = fakeStore('yo', sampleDocs());
  const commit = store.commit;
  let first = true;
  store.commit = async (writes) => {
    // Justo antes, otra persona usó las 3 leches.
    if (first && writes[0].increments?.units < 0) store.db['pantries/casa/items/leche'].units = 0;
    first = false;
    return commit(writes);
  };
  assert.match(await run(store, 'record_usage', { pantry: 'Casa', product: 'leche' }), /se terminó/);
  assert.equal(item(store, 'casa/items/leche').units, 0);
  assert.deepEqual(store.commits.at(-1), [{ path: 'pantries/casa/items/leche', update: { units: 0 } }]);
});

test('lista del super: empieza una, agrega, suma cantidad y muestra lo que falta', async () => {
  const store = fakeStore('yo', sampleDocs());
  const before = await run(store, 'get_shopping_list', { pantry: 'Casa' });
  assert.match(before, /no tiene una lista del super en curso/);
  assert.match(before, /- Arroz: sin stock \(comprar 1\)/);
  assert.match(before, /- Yerba: quedan 1 \(comprar 1\)/);

  assert.match(await run(store, 'add_to_shopping_list', { pantry: 'Casa', product: 'yerba playadito', quantity: 2 }), /Empecé una lista del super en Casa con Yerba × 2/);
  const [[listPath, list]] = Object.entries(store.db).filter(([key]) => key.startsWith('pantries/casa/lists/'));
  assert.equal(list.status, 'open');
  assert.equal(list.createdBy, 'yo');
  const [line] = Object.values(list.items);
  assert.deepEqual({ ...line }, { name: 'Yerba', product: 'yerba', qty: 2, price: null, done: false, order: 0 });

  assert.match(await run(store, 'add_to_shopping_list', { pantry: 'Casa', product: 'Yerba' }), /ya estaba en la lista de Casa: ahora 3/);
  assert.match(await run(store, 'add_to_shopping_list', { pantry: 'Casa', product: 'galletitas de agua' }), /Agregué Galletitas de agua × 1/);
  assert.equal(Object.keys(store.db[listPath].items).length, 2);

  const after = await run(store, 'get_shopping_list', { pantry: 'Casa' });
  assert.match(after, /en curso: 2 renglones, 0 en el carrito/);
  assert.match(after, /- \[ \] Yerba × 3/);
  assert.match(after, /- Arroz: sin stock/);
  assert.doesNotMatch(after, /- Yerba: quedan/);
});

test('dos alacenas con el mismo nombre: pregunta cuál, y por id la encuentra', async () => {
  const docs = sampleDocs();
  docs['pantries/casa2'] = { name: 'Casa', owner: 'yo', members: ['yo'], people: {}, invites: [], createdAt: 5 };
  const store = fakeStore('yo', docs);
  await assert.rejects(run(store, 'get_stock', { pantry: 'Casa' }), /más de una alacena que coincide con "Casa": "Casa" \(id casa, 3 productos\), "Casa" \(id casa2, 0 productos\)/);
  assert.match(await run(store, 'get_stock', { pantry: 'casa2' }), /^Casa: 0 productos/);
});

// ---------- Marcas ----------

const withBrands = () => {
  const docs = sampleDocs();
  docs['pantries/casa/items/leche'] = {
    ...docs['pantries/casa/items/leche'],
    barcodes: ['7790742000017', '7791111111111'],
    brands: {
      la_serenisima: { name: 'La Serenísima', units: 2, codes: ['7790742000017'] },
      ilolay: { name: 'Ilolay', units: 0, codes: ['7791111111111'] },
    },
  };
  return docs;
};

test('get_stock y search_product muestran cuántas hay de cada marca', async () => {
  const store = fakeStore('yo', withBrands());
  assert.match(await run(store, 'get_stock', { pantry: 'Casa' }), /- Leche: 3 unidades \(2 La Serenísima y 1 sin marca\)/);
  assert.match(await run(store, 'search_product', { query: 'serenisima' }), /Leche: 3 unidades \(2 La Serenísima y 1 sin marca\)/);
  // Sin marcas, como antes.
  assert.match(await run(store, 'get_stock', { pantry: 'Casa' }), /- Yerba: 1 unidad \(queda poco\)/);
});

test('add_purchase: con marca suma el total y esa marca juntos; sin marca, solo el total', async () => {
  const store = fakeStore('yo', withBrands());
  assert.match(await run(store, 'add_purchase', { pantry: 'Casa', product: 'leche', brand: 'Ilolay', quantity: 2 }), /Leche Ilolay en Casa: \+2, ahora hay 5 unidades \(2 Ilolay, 2 La Serenísima y 1 sin marca\)/);
  assert.deepEqual(store.commits.at(-1), [{ path: 'pantries/casa/items/leche', increments: { units: 2, 'brands.ilolay.units': 2 } }]);
  await run(store, 'add_purchase', { pantry: 'Casa', product: 'leche', brand: 'Sancor' });
  assert.deepEqual(store.commits.at(-1), [{ path: 'pantries/casa/items/leche', increments: { units: 1, 'brands.sancor.units': 1 }, update: { 'brands.sancor.name': 'Sancor' } }]);
  await run(store, 'add_purchase', { pantry: 'Casa', product: 'leche' });
  assert.deepEqual(store.commits.at(-1), [{ path: 'pantries/casa/items/leche', increments: { units: 1 } }]);
  // Con el código de una marca, a esa marca.
  await run(store, 'add_purchase', { pantry: 'Casa', barcode: '7790742000017' });
  assert.deepEqual(store.commits.at(-1), [{ path: 'pantries/casa/items/leche', increments: { units: 1, 'brands.la_serenisima.units': 1 }, unions: { 'brands.la_serenisima.codes': ['7790742000017'] } }]);
  assert.equal(item(store, 'casa/items/leche').units, 8);
});

test('add_purchase: un código nuevo con la marca de Open Food Facts', async () => {
  const store = fakeStore('yo', withBrands());
  const lookup = async () => ({ name: 'Yerba Mate Playadito 1 kg', brand: 'Playadito' });
  assert.match(await run(store, 'add_purchase', { pantry: 'Casa', barcode: '7791234567890' }, lookup), /Yerba Playadito en Casa: \+1, ahora hay 2 unidades \(1 Playadito y 1 sin marca\)/);
  assert.deepEqual(item(store, 'casa/items/yerba').brands, { playadito: { name: 'Playadito', units: 1, codes: ['7791234567890'] } });
  // Lo que no está en la alacena se da de alta con esa marca.
  await run(store, 'add_purchase', { pantry: 'Oficina', product: 'yerba', brand: 'Taragüí', quantity: 2 });
  const created = Object.entries(store.db).find(([key, doc]) => key.startsWith('pantries/oficina/items/') && doc.name === 'Yerba')[1];
  assert.deepEqual(created.brands, { taragui: { name: 'Taragüí', units: 2, codes: [] } });
});

test('record_usage: con stock de varias marcas pregunta de cuál', async () => {
  const store = fakeStore('yo', withBrands());
  await assert.rejects(run(store, 'record_usage', { pantry: 'Casa', product: 'leche' }), /varias marcas en Casa: La Serenísima \(2\), Sin marca \(1\)\. ¿De cuál/);
  assert.equal(store.commits.length, 0);
  assert.match(await run(store, 'record_usage', { pantry: 'Casa', product: 'leche', brand: 'la serenisima' }), /Leche La Serenísima en Casa: −1, quedan 2 unidades/);
  assert.deepEqual(store.commits.at(-1), [{ path: 'pantries/casa/items/leche', increments: { units: -1, uses: 1, 'brands.la_serenisima.units': -1 } }]);
  assert.match(await run(store, 'record_usage', { pantry: 'Casa', product: 'leche', brand: 'sin marca' }), /Leche en Casa: −1, queda/);
  assert.deepEqual(store.commits.at(-1), [{ path: 'pantries/casa/items/leche', increments: { units: -1, uses: 1 } }]);
  await assert.rejects(run(store, 'record_usage', { pantry: 'Casa', product: 'leche', brand: 'Sancor' }), /no tiene la marca "Sancor"\. Hay: La Serenísima \(1\)/);
  // Queda una sola opción: no pregunta.
  assert.match(await run(store, 'record_usage', { pantry: 'Casa', product: 'leche' }), /Leche La Serenísima en Casa: −1, se terminó/);
});

test('record_usage: con el código de una marca que está en 0, sale de lo que hay', async () => {
  const store = fakeStore('yo', withBrands());
  assert.match(await run(store, 'record_usage', { pantry: 'Casa', barcode: '7791111111111' }), /Leche en Casa: −1/);
  assert.deepEqual(store.commits.at(-1), [{ path: 'pantries/casa/items/leche', increments: { units: -1, uses: 1 } }]);
  assert.match(await run(store, 'record_usage', { pantry: 'Casa', barcode: '7790742000017', quantity: 5 }), /Leche La Serenísima en Casa: −2 \(había 2 unidades de La Serenísima, descontaste esas\), se terminó/);
});

test('add_purchase y record_usage quedan en el historial del producto (quién, cuánto, de qué marca y cuándo)', async () => {
  const store = fakeStore('yo', sampleDocs());
  const before = Date.now();
  await run(store, 'add_purchase', { pantry: 'Casa', product: 'leche', quantity: 2 });
  await run(store, 'record_usage', { pantry: 'Casa', product: 'leche' });
  await run(store, 'add_purchase', { pantry: 'Casa', product: 'fideos', quantity: 3 });
  const [buy, use, created] = store.logs;
  assert.deepEqual([buy.path, buy.delta, buy.by], ['pantries/casa/items/leche', 2, 'yo']);
  assert.deepEqual([use.path, use.delta, use.by], ['pantries/casa/items/leche', -1, 'yo']);
  assert.equal(created.delta, 3);
  assert.ok(buy.at >= before);
  assert.equal(item(store, 'casa/items/leche').log.length, 2);
});
