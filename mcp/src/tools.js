// Las herramientas que ve el asistente de IA: leer las alacenas de la persona y sumar o descontar productos. Usan la misma lógica
// que la app (ui/pantry.js): el producto es el tipo ("Leche La Serenísima" es Leche) y adentro se lleva cuántas hay de
// cada marca; las sumas se escriben como `increment` (el total y la marca juntos) para no pisar lo que carga otra
// persona a la vez.
//
// store: { uid, pantriesOf(uid), list(path), commit(writes) } (ver firestore.js); lookup(code) → { name, brand }, el
// nombre solo (texto) o null.

import {
  DEFAULT_MIN, NO_BRAND, brandKey, brandName, brandOfCode, brandUnits, brandsOf, brandsText, cleanBarcode, cleanBrand,
  cleanName, filterItems, findByBarcode, findSame, groupByCategory, itemsOf, listLines, listSuggestions, listSummary,
  matches, normalize, openList, peopleOf, sortPantries, summaryOf, typeOf, useChoices, useFrom, formatMoney, logEntry,
} from '../../ui/pantry.js';

const MAX_UNITS = 999;
const newId = () => crypto.randomUUID().replace(/-/g, '').slice(0, 20);

/** Un error para mostrarle al asistente tal cual (no es una falla del servidor). */
export class ToolError extends Error {}

// Los esquemas son simples a propósito (tipos, enum, minimum/maximum, required): Gemini acepta solo una parte de JSON
// Schema. Nada de `default`, `additionalProperties`, `anyOf` ni `$schema`; el valor por defecto va en la descripción.
// Las anotaciones van completas: Gemini toma la que falta como la más peligrosa (que borra).
const PANTRY_ARG = {
  type: 'string',
  description: 'Nombre (o id) de la alacena, por ejemplo "Casa" u "Oficina". Se puede omitir si la persona tiene una sola; si tiene varias y no dice cuál, preguntale o usá list_pantries.',
};
const QTY_ARG = {
  type: 'integer', minimum: 1, maximum: MAX_UNITS,
  description: 'Cuántas unidades (paquetes, botellas, latas…), no gramos ni litros. Si no se dice, 1. Ejemplo: "compré 3 leches" → 3.',
};
const BARCODE_ARG = {
  type: 'string',
  description: 'El código de barras (EAN/UPC, solo números), si se tiene. Ejemplo: "7790742656018". Si no se conoce, va solo "product".',
};
const BRAND_ARG = {
  type: 'string',
  description: 'Opcional: la marca, si se dice. Ejemplo: "La Serenísima". Para lo que no tiene marca anotada: "sin marca".',
};
const READ = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };
const WRITE = { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false };

export const TOOLS = [
  {
    name: 'list_pantries',
    title: 'Listar alacenas',
    description: 'Lista las alacenas de LP Gamp de la persona (por ejemplo "Casa" y "Oficina"): nombre, id, con quién se comparten y cuántos productos hay, cuántos quedan poco y cuántos están sin stock. Usala para saber qué alacenas hay antes de elegir una. Ejemplos: "¿qué alacenas tengo?", "¿con quién comparto la de la oficina?".',
    inputSchema: { type: 'object', properties: {} },
    annotations: READ,
  },
  {
    name: 'get_stock',
    title: 'Ver el stock',
    description: 'Muestra cuántas unidades hay de cada producto de una alacena, agrupado por categoría, y cuántas son de cada marca. Con filter "low_stock" trae lo que está en el mínimo o sin stock, y con "out_of_stock" solo lo que se terminó. Ejemplos: "¿qué hay en la alacena?" → filter "all"; "¿qué se está por terminar?" → "low_stock"; "¿qué no hay?" → "out_of_stock"; "¿cuántos lácteos hay?" → query "lácteos".',
    inputSchema: {
      type: 'object',
      properties: {
        pantry: PANTRY_ARG,
        filter: {
          type: 'string', enum: ['all', 'low_stock', 'out_of_stock'],
          description: 'Qué productos mostrar: "all" (si no se dice), "low_stock" (en el mínimo o sin stock) o "out_of_stock".',
        },
        query: { type: 'string', description: 'Opcional: palabras del nombre, la categoría o un código de barras. Ejemplo: "fideos".' },
      },
    },
    annotations: READ,
  },
  {
    name: 'search_product',
    title: 'Buscar un producto',
    description: 'Busca un producto en todas las alacenas (o en una) y dice cuántas unidades hay en cada una y de qué marcas. El producto es el tipo: "leche La Serenísima" encuentra Leche. Ejemplos: "¿queda yerba?" → query "yerba"; "¿cuánto arroz hay en Casa?" → query "arroz", pantry "Casa".',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Nombre, parte del nombre o código de barras. Ejemplo: "café".' },
        pantry: { ...PANTRY_ARG, description: 'Opcional: nombre (o id) de la alacena donde buscar. Si no se da, busca en todas.' },
      },
      required: ['query'],
    },
    annotations: READ,
  },
  {
    name: 'add_purchase',
    title: 'Sumar lo que se compró',
    description: 'Suma unidades a un producto de la alacena porque se compró. El producto es el tipo, sin la marca ("Yerba Playadito 1 kg" es Yerba); si se dice la marca, va en "brand" y se suma a esa marca (si no, queda sin marca; con código de barras, la marca de ese código). Si el producto no existe, lo da de alta con su categoría. Hace falta "product" o "barcode". Llamala una vez por producto. Ejemplos: "compré 2 leches" → product "leche", quantity 2; "traje un paquete de fideos Matarazzo para la oficina" → product "fideos", brand "Matarazzo", quantity 1, pantry "Oficina".',
    inputSchema: {
      type: 'object',
      properties: {
        product: { type: 'string', description: 'Qué se compró. Ejemplo: "leche" o "yerba".' },
        brand: BRAND_ARG,
        barcode: BARCODE_ARG,
        quantity: QTY_ARG,
        pantry: PANTRY_ARG,
      },
    },
    annotations: WRITE,
  },
  {
    name: 'record_usage',
    title: 'Descontar lo que se usó',
    description: 'Resta unidades de un producto de la alacena porque se usó, se abrió o se terminó. Nunca queda en negativo. Hace falta "product" o "barcode". Si el producto tiene stock de varias marcas y no se dice cuál, responde con las marcas para preguntarle a la persona y volver a llamarla con "brand". Llamala una vez por producto. Ejemplos: "usé una lata de tomate" → product "tomate", quantity 1; "se terminaron los 3 yogures" → product "yogur", quantity 3; "abrí la leche Ilolay" → product "leche", brand "Ilolay".',
    inputSchema: {
      type: 'object',
      properties: {
        product: { type: 'string', description: 'Qué se usó. Ejemplo: "leche".' },
        brand: BRAND_ARG,
        barcode: BARCODE_ARG,
        quantity: QTY_ARG,
        pantry: PANTRY_ARG,
      },
    },
    annotations: WRITE,
  },
  {
    name: 'get_shopping_list',
    title: 'Ver la lista del super',
    description: 'Muestra la lista del super en curso de una alacena (qué hay que comprar, qué ya está en el carrito y cuánto se gastó) y lo que falta en la alacena y todavía no está en la lista. Ejemplos: "¿qué tengo que comprar?", "¿qué me falta anotar en la lista?".',
    inputSchema: { type: 'object', properties: { pantry: PANTRY_ARG } },
    annotations: READ,
  },
  {
    name: 'add_to_shopping_list',
    title: 'Agregar a la lista del super',
    description: 'Agrega un producto a la lista del super en curso de la alacena (si no hay una, la empieza). Si ya estaba en la lista, suma la cantidad. No cambia el stock. Llamala una vez por producto. Ejemplos: "anotá 2 leches en la lista" → product "leche", quantity 2; "agregá café a la lista de la oficina" → product "café", pantry "Oficina".',
    inputSchema: {
      type: 'object',
      properties: {
        product: { type: 'string', description: 'Qué hay que comprar. Ejemplo: "pan lactal".' },
        quantity: QTY_ARG,
        pantry: PANTRY_ARG,
      },
      required: ['product'],
    },
    annotations: WRITE,
  },
];

// ---------- Datos ----------

/** Las alacenas de la persona y sus productos, como los usa ui/pantry.js. Con `lists`, también las listas de una. */
export async function loadData(store, { listsOf = null } = {}) {
  const pantries = sortPantries(await store.pantriesOf(store.uid));
  const items = (await Promise.all(pantries.map(async (p) => (await store.list(`pantries/${p.id}/items`)).map((i) => ({ ...i, pantry: p.id }))))).flat();
  const lists = listsOf ? (await store.list(`pantries/${listsOf}/lists`)).map((l) => ({ ...l, pantry: listsOf })) : [];
  return { pantries, items, lists };
}

/** La alacena que nombró (por id o nombre), o la única que hay. */
export function pickPantry(data, ref) {
  const names = data.pantries.map((p) => `"${p.name}"`).join(', ');
  if (!data.pantries.length) throw new ToolError('Todavía no tenés alacenas en LP Gamp. Creá una desde la app.');
  const text = String(ref ?? '').trim();
  if (!text) {
    if (data.pantries.length === 1) return data.pantries[0];
    throw new ToolError(`¿En qué alacena? Hay varias: ${names}.`);
  }
  const key = normalize(text);
  const byId = data.pantries.find((p) => p.id === text);
  if (byId) return byId;
  const exact = data.pantries.filter((p) => normalize(p.name) === key);
  const found = exact.length ? exact : data.pantries.filter((p) => normalize(p.name).includes(key));
  if (!found.length) throw new ToolError(`No hay una alacena "${text}". Las que hay: ${names}.`);
  if (found.length > 1) {
    // Dos alacenas con el mismo nombre (o parecido): no adivinar, que elija por id.
    const options = found.map((p) => `"${p.name}" (id ${p.id}, ${itemsOf(data, p.id).length} productos)`).join(', ');
    throw new ToolError(`Hay más de una alacena que coincide con "${text}": ${options}. Decime cuál, con su id.`);
  }
  return found[0];
}

const quantity = (value) => {
  const n = value === undefined || value === null || value === '' ? 1 : Math.floor(Number(value));
  if (!Number.isFinite(n) || n < 1 || n > MAX_UNITS) throw new ToolError(`La cantidad tiene que ser un número entre 1 y ${MAX_UNITS}.`);
  return n;
};

const STATUS = { ok: '', low: ' (queda poco)', out: ' (sin stock)' };
const unitsText = (n) => (n === 1 ? '1 unidad' : `${n} unidades`);
const itemLine = ({ product, units, min, status }) => {
  const brands = brandsText(product);
  return `- ${product.name}: ${unitsText(units)}${brands ? ` (${brands})` : ''}${STATUS[status]}${min ? ` · avisa con ${min}` : ''}`;
};

// ---------- Herramientas ----------

function listPantries(data) {
  if (!data.pantries.length) return 'Todavía no tenés alacenas en LP Gamp.';
  return data.pantries.map((pantry) => {
    const summary = summaryOf(itemsOf(data, pantry.id));
    const people = peopleOf(pantry, null).map((p) => p.name);
    return [
      `${pantry.name} (id ${pantry.id})`,
      `  ${summary.total} productos · ${summary.low} quedan poco · ${summary.out} sin stock`,
      `  Personas: ${people.join(', ') || '—'}`,
    ].join('\n');
  }).join('\n\n');
}

function showStock(data, args) {
  const pantry = pickPantry(data, args.pantry);
  const filter = { low_stock: 'low', out_of_stock: 'out' }[args.filter] ?? 'all';
  const items = filterItems(itemsOf(data, pantry.id), { query: args.query ?? '', filter });
  const summary = summaryOf(itemsOf(data, pantry.id));
  const head = `${pantry.name}: ${summary.total} productos · ${summary.low} quedan poco · ${summary.out} sin stock`;
  if (!items.length) return `${head}\n\nNo hay productos${filter === 'all' && !args.query ? '' : ' con ese filtro'}.`;
  const groups = groupByCategory(items).map(({ category, items: list }) => `${category}\n${list.map(itemLine).join('\n')}`);
  return `${head}\n\n${groups.join('\n\n')}`;
}

/** Los productos que coinciden con el texto en esas alacenas; si no hay, el del mismo tipo (la marca no importa). */
function search(data, text, pantries) {
  const found = [];
  for (const pantry of pantries) {
    const items = itemsOf(data, pantry.id);
    let hits = items.filter((i) => matches(i.product, text));
    if (!hits.length) {
      const same = findSame(data, text, pantry.id);
      if (same) hits = items.filter((i) => i.product.id === same.id);
    }
    found.push(...hits.map((item) => ({ pantry, item })));
  }
  return found;
}

function searchProduct(data, args) {
  const text = String(args.query ?? '').trim();
  if (!text) throw new ToolError('Decime qué producto buscar.');
  const pantries = args.pantry ? [pickPantry(data, args.pantry)] : data.pantries;
  const found = search(data, text, pantries);
  if (!found.length) return `No encontré "${text}" en ${pantries.length === 1 ? pantries[0].name : 'ninguna alacena'}.`;
  return found.slice(0, 40).map(({ pantry, item }) => `${itemLine(item).slice(2)} — en ${pantry.name}`).join('\n');
}

const isNoBrand = (text) => ['sin marca', 'ninguna', 'no tiene', 'no brand', 'none'].includes(normalize(text));

/**
 * La marca que dijo (`marca`): { key, name }, { key: null } si dijo "sin marca", o null si no dijo. Si el producto ya
 * tiene una marca parecida, la de ese producto.
 */
function namedBrand(args, product) {
  const text = cleanBrand(args.brand);
  if (!text) return null;
  if (isNoBrand(text)) return { key: null, name: NO_BRAND };
  const key = brandKey(text);
  if (!key) return null;
  return { key, name: product?.brands?.[key]?.name ? brandName(product, key) : text };
}

/**
 * El producto de la alacena al que se refiere (por código o nombre), o null. Con `name`, el nombre que se supo; con
 * `codeBrand`, la marca del código ({ key, name }), si se sabe.
 */
async function resolveProduct(data, pantry, args, lookup) {
  const code = args.barcode ? cleanBarcode(args.barcode) : null;
  if (args.barcode && !code) throw new ToolError(`"${args.barcode}" no parece un código de barras.`);
  const named = String(args.product ?? '').trim();
  if (!code && !named) throw new ToolError('Decime qué producto (el nombre o el código de barras).');
  if (code) {
    const here = findByBarcode(data, code, pantry.id);
    if (here) {
      const key = brandOfCode(here, code);
      return { item: here, code, byCode: true, codeBrand: key ? { key, name: brandName(here, key) } : null };
    }
    // Lo conoce otra alacena, o lo dice Open Food Facts, o el nombre que dio.
    const other = findByBarcode(data, code, pantry.id, { anywhere: true });
    const otherKey = other ? brandOfCode(other, code) : null;
    let name = other?.name || named;
    let brand = otherKey ? brandName(other, otherKey) : '';
    if (!name) {
      const found = await lookup(code);
      name = typeof found === 'string' ? found : found?.name ?? '';
      brand = typeof found === 'string' ? '' : cleanBrand(found?.brand);
    }
    const same = name ? findSame(data, name, pantry.id) : null;
    return { item: same, code, name, other, codeBrand: brand && brandKey(brand) ? { key: brandKey(brand), name: brand } : null };
  }
  return { item: findSame(data, named, pantry.id), name: named };
}

/** Lo que se escribe en la marca al sumar o restar `n` (además del total): increments, updates y unions. */
function brandWrite(write, item, brand, n, code) {
  if (!brand?.key) return write;
  write.increments[`brands.${brand.key}.units`] = n;
  if (!item?.brands?.[brand.key]?.name) (write.update ??= {})[`brands.${brand.key}.name`] = brand.name;
  if (code) (write.unions ??= {})[`brands.${brand.key}.codes`] = [code];
  return write;
}

const brandList = (product) => useChoices(product).map((c) => `${c.name} (${c.units})`).join(', ');

async function addPurchase(store, data, args, lookup) {
  const pantry = pickPantry(data, args.pantry);
  const qty = quantity(args.quantity);
  const { item, code, name, other, byCode, codeBrand } = await resolveProduct(data, pantry, args, lookup);
  const path = (id) => `pantries/${pantry.id}/items/${id}`;
  // La marca que dijo; si no, la del código; si no, sin marca.
  const brand = namedBrand(args, item) ?? codeBrand;
  const label = (product) => `${product}${brand?.key ? ` ${brand.name}` : ''}`;
  if (item) {
    const write = brandWrite({ path: path(item.id), increments: { units: qty } }, item, brand, qty, code);
    // Al historial del producto, como en la app (de ahí sale cada cuánto se compra).
    (write.unions ??= {}).log = [logEntry({ at: Date.now(), delta: qty, by: store.uid, brand: brand?.key ?? null, from: 'asistente' })];
    if (code && !byCode) (write.unions ??= {}).barcodes = [code];
    const [result] = await store.commit([write]);
    const after = { ...item, units: result.units, brands: { ...item.brands, ...(brand?.key ? { [brand.key]: { name: brand.name, units: result[`brands.${brand.key}.units`] } } : {}) } };
    const detail = brandsText(after);
    return `${label(item.name)} en ${pantry.name}: +${qty}, ahora hay ${unitsText(result.units)}${detail ? ` (${detail})` : ''}.`;
  }
  if (!name) throw new ToolError(`No conozco el código ${code}. Decime qué producto es (con "product") y lo doy de alta.`);
  // Alta como en la app: de otra alacena se copia el nombre y la categoría; si no, el tipo sin la marca.
  const type = typeOf(name);
  const finalName = other ? other.name : cleanName(type?.name ?? name);
  const category = other?.category ?? type?.category ?? '';
  const id = newId();
  const doc = { pantry: pantry.id, name: finalName, category, barcodes: code ? [code] : [], units: qty, min: DEFAULT_MIN, uses: 0, createdAt: Date.now() };
  if (brand?.key) doc.brands = { [brand.key]: { name: brand.name, units: qty, codes: code ? [code] : [] } };
  doc.log = [logEntry({ at: Date.now(), delta: qty, by: store.uid, brand: brand?.key ?? null, from: 'asistente' })];
  await store.commit([{ path: path(id), mustNotExist: true, set: doc }]);
  return `${label(finalName)} no estaba en ${pantry.name}: lo di de alta${category ? ` en ${category}` : ''} con ${unitsText(qty)}.`;
}

async function useUnits(store, data, args, lookup) {
  const pantry = pickPantry(data, args.pantry);
  const qty = quantity(args.quantity);
  const { item, code, byCode, name, codeBrand } = await resolveProduct(data, pantry, args, lookup);
  if (!item) {
    const similar = name ? search(data, name, [pantry]).map(({ item: i }) => i.product.name) : [];
    const hint = similar.length ? ` Parecidos: ${similar.slice(0, 8).join(', ')}.` : '';
    throw new ToolError(`No encontré ${name ? `"${name}"` : `el código ${code}`} en ${pantry.name}.${hint}`);
  }
  const units = Math.max(0, Math.floor(Number(item.units) || 0));
  if (!units) return `${item.name} ya está en 0 en ${pantry.name}.`;
  // De qué marca: la que dijo; si no, la del código; si no, si hay stock de varias, se pregunta.
  let brand = namedBrand(args, item);
  if (brand?.key && !item.brands?.[brand.key]) {
    throw new ToolError(`${item.name} en ${pantry.name} no tiene la marca "${brand.name}". Hay: ${brandList(item)}. ¿De cuál?`);
  }
  if (!brand) {
    const choices = useChoices(item);
    if (codeBrand || choices.length <= 1) brand = codeBrand ?? choices[0] ?? { key: null };
    else throw new ToolError(`Hay ${item.name} de varias marcas en ${pantry.name}: ${brandList(item)}. ¿De cuál se usó? Volvé a llamar con "brand" (o "sin marca").`);
  }
  // Si de esa marca no hay (por ejemplo, se escaneó una que figura en 0), sale de lo sin marca o de la que más hay.
  const key = useFrom(item, brand.key ?? null);
  const from = key ? { key, name: brandName(item, key) } : { key: null, name: NO_BRAND };
  const available = brandUnits(item, key);
  if (!available) return `${item.name} ya está en 0 en ${pantry.name}.`;
  const used = Math.min(available, qty);
  const write = brandWrite({ path: `pantries/${pantry.id}/items/${item.id}`, increments: { units: -used, uses: used } }, item, from, -used, null);
  (write.unions ??= {}).log = [logEntry({ at: Date.now(), delta: -used, by: store.uid, brand: from.key, from: 'asistente' })];
  if (code && !byCode) (write.unions ??= {}).barcodes = [code];
  const [result] = await store.commit([write]);
  let left = result.units;
  // Si otra persona usó lo último a la vez y quedó en negativo, vuelve a 0 (como hace la app).
  const fix = {};
  if (left < 0) fix.units = 0;
  if (key && result[`brands.${key}.units`] < 0) fix[`brands.${key}.units`] = 0;
  if (Object.keys(fix).length) await store.commit([{ path: write.path, update: fix }]);
  left = Math.max(0, left);
  const more = used < qty ? ` (había ${unitsText(available)}${key || brandsOf(item).brands.length ? ` de ${from.key ? from.name : 'sin marca'}` : ''}, descontaste esas)` : '';
  const label = from.key ? `${item.name} ${from.name}` : item.name;
  return `${label} en ${pantry.name}: −${used}${more}, ${left ? `quedan ${unitsText(left)}` : 'se terminó'}.`;
}

function showList(data, args) {
  const pantry = pickPantry(data, args.pantry);
  const list = openList(data, pantry.id);
  const parts = [];
  const inList = new Set();
  if (list) {
    const lines = listLines(list);
    const summary = listSummary(list);
    for (const line of lines) {
      if (line.product) inList.add(line.product);
      inList.add(normalize(line.name));
    }
    parts.push(`Lista del super de ${pantry.name} en curso: ${summary.count} renglones, ${summary.done} en el carrito${summary.total ? `, ${formatMoney(summary.total)} gastado` : ''}.`);
    parts.push(lines.map((l) => `- [${l.done ? 'x' : ' '}] ${l.name} × ${l.qty}${l.price !== null ? ` · ${formatMoney(l.price)} c/u` : ''}`).join('\n') || '(vacía)');
  } else {
    parts.push(`${pantry.name} no tiene una lista del super en curso.`);
  }
  const { out, low } = listSuggestions(data, pantry.id);
  const missing = [...out, ...low].filter((i) => !inList.has(i.product.id) && !inList.has(normalize(i.product.name)));
  if (missing.length) {
    parts.push(`Falta en la alacena y no está en la lista:\n${missing.map((i) => `- ${i.product.name}: ${i.status === 'out' ? 'sin stock' : `quedan ${i.units}`} (comprar ${i.qty})`).join('\n')}`);
  }
  return parts.join('\n\n');
}

async function addToList(store, data, args) {
  const pantry = pickPantry(data, args.pantry);
  const qty = quantity(args.quantity);
  const named = String(args.product ?? '').trim();
  if (!named) throw new ToolError('Decime qué agregar a la lista.');
  const product = findSame(data, named, pantry.id);
  const name = product?.name ?? cleanName(named);
  const list = openList(data, pantry.id);
  if (list) {
    const line = listLines(list).find((l) => !l.done && ((product && l.product === product.id) || normalize(l.name) === normalize(name)));
    const path = `pantries/${pantry.id}/lists/${list.id}`;
    if (line) {
      await store.commit([{ path, increments: { [`items.${line.id}.qty`]: qty } }]);
      return `${line.name} ya estaba en la lista de ${pantry.name}: ahora ${line.qty + qty}.`;
    }
    await store.commit([{ path, update: { [`items.${newId()}`]: { name, product: product?.id ?? null, qty, price: null, done: false, order: Date.now() } } }]);
    return `Agregué ${name} × ${qty} a la lista del super de ${pantry.name}.`;
  }
  const id = newId();
  await store.commit([{
    path: `pantries/${pantry.id}/lists/${id}`,
    mustNotExist: true,
    set: {
      pantry: pantry.id, createdAt: Date.now(), createdBy: store.uid, status: 'open',
      items: { [newId()]: { name, product: product?.id ?? null, qty, price: null, done: false, order: 0 } },
    },
  }]);
  return `Empecé una lista del super en ${pantry.name} con ${name} × ${qty}.`;
}

/** Corre una herramienta: devuelve el texto de la respuesta o tira ToolError. */
export async function runTool(name, args, store, { lookup = async () => null } = {}) {
  const input = args ?? {};
  const pantryOfList = async () => {
    const base = await loadData(store);
    return loadData(store, { listsOf: pickPantry(base, input.pantry).id });
  };
  switch (name) {
    case 'list_pantries': return listPantries(await loadData(store));
    case 'get_stock': return showStock(await loadData(store), input);
    case 'search_product': return searchProduct(await loadData(store), input);
    case 'add_purchase': return addPurchase(store, await loadData(store), input, lookup);
    case 'record_usage': return useUnits(store, await loadData(store), input, lookup);
    case 'get_shopping_list': return showList(await pantryOfList(), input);
    case 'add_to_shopping_list': return addToList(store, await pantryOfList(), input);
    default: throw new ToolError(`No existe la herramienta ${name}.`);
  }
}
