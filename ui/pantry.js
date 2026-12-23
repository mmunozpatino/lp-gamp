// Lógica de LP Gamp, sin pantalla ni base de datos: qué hay en cada alacena, qué falta, búsqueda y favoritos.
//
// Los datos (iguales en Firestore y en el modo de prueba):
// - pantries: { id, name, owner, members: [uid], people: { uid: { name, email, photo? } }, invites: [email], createdAt }
//   Cada alacena se comparte por separado: la ven y la editan las personas de `members`. `invites` son los mails
//   de Google invitados que todavía no aceptaron.
// - items: { id, pantry, name, category, barcodes: [], units, min, uses, brands, createdAt }
//   Un producto dentro de una alacena (en Firestore, pantries/<alacena>/items/<id>): cuántas unidades hay, desde
//   cuántas avisar ("min") y cuántas veces se usó ("uses", de ahí salen los favoritos). El producto es el tipo
//   ("Leche"); `brands` dice cuántas hay de cada marca (ver "Marcas"). El mismo producto en otra alacena es otro item;
//   el código de barras se reconoce en todas.

export const CATEGORIES = [
  'Almacén', 'Infusiones', 'Lácteos', 'Bebidas', 'Desayuno', 'Conservas', 'Condimentos', 'Congelados',
  'Frescos', 'Limpieza', 'Higiene', 'Mascotas', 'Otros',
];
export const DEFAULT_CATEGORY = 'Otros';
/**
 * Por defecto avisa cuando queda 1 (decisión de la usuaria, 2026-12-22; antes era 0, cuando se termina). En cada
 * producto se puede cambiar. Los productos que ya tienen `min` guardado lo conservan.
 */
export const DEFAULT_MIN = 1;

/** Para buscar sin mayúsculas ni tildes: "Café" encuentra "cafe". */
export function normalize(text) {
  return String(text ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
}

const byName = (a, b) => a.localeCompare(b, 'es', { sensitivity: 'base' });

/** Unidades válidas: enteros desde 0. */
export function clampUnits(value) {
  const number = Math.floor(Number(value));
  return Number.isFinite(number) && number > 0 ? number : 0;
}

/** 'out' sin stock, 'low' llegó al mínimo, 'ok'. */
export function statusOf(units, min) {
  if (units <= 0) return 'out';
  if (units <= min) return 'low';
  return 'ok';
}

/** Los productos de una alacena: [{ product, units, min, uses, status }], por nombre. */
export function itemsOf(data, pantryId) {
  return data.items
    .filter((item) => item.pantry === pantryId)
    .map((product) => {
      const units = clampUnits(product.units);
      const min = clampUnits(product.min ?? DEFAULT_MIN);
      return { product, units, min, uses: clampUnits(product.uses), status: statusOf(units, min) };
    })
    .sort((a, b) => byName(a.product.name, b.product.name));
}

/** Busca por nombre (cada palabra, en cualquier orden), categoría, marca o código de barras. */
export function matches(product, query) {
  const words = normalize(query).split(/\s+/).filter(Boolean);
  if (!words.length) return true;
  const brands = Object.values(product.brands ?? {}).map((b) => b?.name ?? '').join(' ');
  const text = normalize(`${product.name} ${product.category ?? ''} ${brands}`);
  const codes = product.barcodes ?? [];
  return words.every((word) => text.includes(word) || codes.some((code) => code.includes(word)));
}

/** filter: 'all' | 'low' (al mínimo o sin stock) | 'out' (sin stock). */
export function filterItems(items, { query = '', filter = 'all' } = {}) {
  return items.filter((item) => {
    if (filter === 'out' && item.status !== 'out') return false;
    if (filter === 'low' && item.status === 'ok') return false;
    return matches(item.product, query);
  });
}

/** Agrupa por categoría, en orden alfabético y "Otros" al final: [{ category, items }]. */
export function groupByCategory(items) {
  const groups = new Map();
  for (const item of items) {
    const category = item.product.category?.trim() || DEFAULT_CATEGORY;
    if (!groups.has(category)) groups.set(category, []);
    groups.get(category).push(item);
  }
  return [...groups.entries()]
    .sort(([a], [b]) => (a === DEFAULT_CATEGORY) - (b === DEFAULT_CATEGORY) || byName(a, b))
    .map(([category, list]) => ({ category, items: list }));
}

/** Cuántos productos hay, cuántos están al mínimo y cuántos sin stock. */
export function summaryOf(items) {
  return {
    total: items.length,
    low: items.filter((i) => i.status === 'low').length,
    out: items.filter((i) => i.status === 'out').length,
  };
}

/** Lo que más se usa en la alacena: los primeros `count` por usos (solo los que se usaron alguna vez). */
export function favoritesOf(items, count = 6) {
  return items
    .filter((item) => item.uses > 0)
    .sort((a, b) => b.uses - a.uses || byName(a.product.name, b.product.name))
    .slice(0, count);
}

/** Para comprar: lo que está al mínimo o sin stock. Sin alacena, de todas: [{ pantry, items }]. */
export function shoppingList(data, pantryId = null) {
  const pantries = pantryId ? data.pantries.filter((p) => p.id === pantryId) : sortPantries(data.pantries);
  return pantries
    .map((pantry) => ({ pantry, items: itemsOf(data, pantry.id).filter((i) => i.status !== 'ok') }))
    .filter((group) => group.items.length);
}

export function sortPantries(pantries) {
  return [...pantries].sort((a, b) => (a.createdAt ?? 0) - (b.createdAt ?? 0) || byName(a.name, b.name));
}

/** Solo lo que viene en un código de barras. null si no parece un código. */
export function cleanBarcode(text) {
  const code = String(text ?? '').replace(/\s+/g, '');
  return /^[0-9A-Za-z-]{4,64}$/.test(code) ? code : null;
}

/**
 * El producto con ese código en esta alacena, o null. Con `anywhere`, si no está acá, el de cualquier otra alacena
 * (para copiar su nombre y categoría).
 */
export function findByBarcode(data, code, pantryId, { anywhere = false } = {}) {
  const clean = cleanBarcode(code);
  if (!clean) return null;
  const has = (item) => (item.barcodes ?? []).includes(clean);
  return data.items.find((i) => i.pantry === pantryId && has(i)) ?? (anywhere ? data.items.find(has) ?? null : null);
}

/**
 * Productos de otras alacenas que no están en esta (por nombre), para cargarlos al comprar: uno por nombre.
 */
export function elsewhereProducts(data, pantryId) {
  const here = new Set(data.items.filter((i) => i.pantry === pantryId).map((i) => normalize(i.name)));
  const seen = new Set();
  return data.items.filter((item) => {
    const key = normalize(item.name);
    if (item.pantry === pantryId || here.has(key) || seen.has(key)) return false;
    seen.add(key);
    return true;
  }).sort((a, b) => byName(a.name, b.name));
}

/** Un nombre de producto prolijo: sin espacios de más y con la primera letra en mayúscula. */
export function cleanName(text) {
  const name = String(text ?? '').replace(/\s+/g, ' ').trim().slice(0, 80);
  return name ? name[0].toLocaleUpperCase('es') + name.slice(1) : '';
}

/** Un mail en minúsculas, o null si no parece un mail. */
export function cleanEmail(text) {
  const email = String(text ?? '').trim().toLowerCase();
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? email : null;
}

/**
 * Las personas de una alacena, para mostrarlas: [{ uid, name, email, owner, me }], primero quien la creó.
 * `me` es el uid de quien mira.
 */
export function peopleOf(pantry, me) {
  return (pantry.members ?? []).map((uid) => {
    const info = pantry.people?.[uid] ?? {};
    return {
      uid, name: info.name || info.email || 'Sin nombre', email: info.email ?? '', photo: photoUrl(info.photo),
      owner: uid === pantry.owner, me: uid === me,
    };
  }).sort((a, b) => b.owner - a.owner || byName(a.name, b.name));
}

/** La foto de perfil de Google, solo si es una dirección https; si no, '' (se muestran las iniciales). */
export function photoUrl(url) {
  try {
    return new URL(url).protocol === 'https:' ? String(url) : '';
  } catch {
    return '';
  }
}

/** Lo que se guarda de una persona en `people` de cada alacena: nombre, mail y, si tiene, la foto. */
export function personInfo(me) {
  const photo = photoUrl(me.photo);
  return { name: me.name, email: me.email, ...(photo ? { photo } : {}) };
}

/** Las alacenas donde lo guardado de `me` (nombre, mail o foto) quedó viejo: hay que actualizarlo. */
export function outdatedPeople(pantries, me) {
  const info = personInfo(me);
  return pantries.filter((p) => (p.members ?? []).includes(me.uid)).filter((p) => {
    const saved = p.people?.[me.uid] ?? {};
    return saved.name !== info.name || saved.email !== info.email || (saved.photo ?? '') !== (info.photo ?? '');
  }).map((p) => p.id);
}

/** Si la alacena la comparten varias personas (o hay invitaciones pendientes). */
export const isShared = (pantry) => (pantry.members?.length ?? 0) > 1 || (pantry.invites?.length ?? 0) > 0;

/**
 * Qué puede hacer con una alacena quien mira (`me`, su uid): cambiarle el nombre puede cualquiera de sus personas;
 * borrarla, solo quien la creó; las demás pueden salir.
 */
export function pantryActions(pantry, me) {
  const owner = pantry.owner === me;
  return { rename: true, delete: owner, leave: !owner };
}

const count = (n, one, many) => `${n} ${n === 1 ? one : many}`;

/** El aviso antes de borrar una alacena: qué se pierde y quién deja de verla. Siempre termina en "No se puede deshacer." */
export function deletePantryWarning(data, pantryId, me) {
  const pantry = data.pantries.find((p) => p.id === pantryId);
  const items = (data.items ?? []).filter((i) => i.pantry === pantryId).length;
  const lists = (data.lists ?? []).filter((l) => l.pantry === pantryId).length;
  const products = items ? count(items, 'producto', 'productos') : 'ningún producto';
  const shopping = lists ? count(lists, 'lista del super', 'listas del super') : 'ninguna lista del super';
  const lines = [`Se borra todo lo que tiene: ${products} y ${shopping}.`];
  const others = pantry ? peopleOf(pantry, me).filter((p) => !p.me).map((p) => p.name.split(' ')[0]) : [];
  if (others.length) lines.push(`${others.length === 1 ? others[0] : `${others.slice(0, -1).join(', ')} y ${others.at(-1)}`} ${others.length === 1 ? 'deja' : 'dejan'} de verla.`);
  if (data.pantries.length === 1) lines.push('Es tu única alacena: vas a empezar con una nueva, vacía.');
  lines.push('No se puede deshacer.');
  return lines.join(' ');
}

/**
 * Antes de invitar a alguien a una alacena: { email } limpio si se puede, o { error } con el porqué (mail que no
 * parece un mail, alguien que ya está o que ya tiene la invitación).
 */
export function checkInvite(pantry, text) {
  const email = cleanEmail(text);
  if (!email) return { error: 'Ese mail no parece válido.' };
  const member = Object.values(pantry.people ?? {}).some((p) => String(p.email ?? '').toLowerCase() === email);
  if (member) return { error: `${email} ya está en ${pantry.name}.` };
  if ((pantry.invites ?? []).includes(email)) return { error: `${email} ya tiene la invitación: podés volver a mandarle el mensaje.` };
  return { email };
}

/** El mensaje para avisarle a alguien que lo invitaron a una alacena. */
export const inviteMessage = (pantryName, email, link) =>
  `Te invité a "${pantryName}" en LP Gamp, para ver y cargar juntos lo que hay. Entrá con tu cuenta de Google (${email}) desde ${link} o desde la app y aceptá la invitación.`;

/**
 * El cambio de stock al usar (-1) o comprar (+1) algo: nunca baja de 0, y usar suma uno a "uses" (de ahí salen
 * los favoritos). `changed` es false si no cambió nada (usar algo que ya está en 0).
 */
export function changeUnits(item, delta) {
  const units = clampUnits(item?.units);
  const next = clampUnits(units + delta);
  const used = delta < 0 && units > 0 ? 1 : 0;
  return { units: next, uses: clampUnits(item?.uses) + used, usesDelta: used, unitsDelta: next - units, changed: next !== units };
}

/**
 * Nombre de un producto según Open Food Facts (https://world.openfoodfacts.org/api/v2/product/<código>.json):
 * nombre, marca si no está ya en el nombre, y cantidad. null si no lo conoce.
 */
export function nameFromOpenFoodFacts(json) {
  const product = json?.status === 1 || json?.product ? json.product : null;
  if (!product) return null;
  const pick = (...keys) => keys.map((k) => String(product[k] ?? '').trim()).find(Boolean) ?? '';
  const name = pick('product_name_es', 'product_name', 'generic_name_es', 'generic_name');
  if (!name) return null;
  const brand = String(product.brands ?? '').split(',')[0].trim();
  const quantity = String(product.quantity ?? '').trim();
  const parts = [name];
  if (brand && !normalize(name).includes(normalize(brand))) parts.push(brand);
  if (quantity && !normalize(name).includes(normalize(quantity))) parts.push(quantity);
  return cleanName(parts.join(' '));
}

/** La marca según Open Food Facts (la primera de `brands`), o '' si no la dice. */
export function brandFromOpenFoodFacts(json) {
  const product = json?.status === 1 || json?.product ? json.product : null;
  return cleanBrand(String(product?.brands ?? '').split(',')[0]);
}

// ---------- Marcas ----------
//
// items.brands: { <clave>: { name, units, codes: [] } }. El producto es el tipo ("Leche") y `units` sigue siendo el
// total; adentro, cuántas hay de cada marca y qué códigos de barras son de cada una. "Sin marca" no se guarda: es el
// total menos lo que suman las marcas (los productos de antes de las marcas son todo "sin marca"). Usar y comprar
// suman a la vez en `units` y en `brands.<clave>.units` (increment), así el total no se desfasa.

export const NO_BRAND = 'Sin marca';

/** Un nombre de marca prolijo: sin espacios de más y con la primera letra en mayúscula. */
export function cleanBrand(text) {
  const brand = String(text ?? '').replace(/\s+/g, ' ').trim().slice(0, 40);
  return brand ? brand[0].toLocaleUpperCase('es') + brand.slice(1) : '';
}

/** La clave de una marca en `brands`: sin tildes, mayúsculas ni signos ("La Serenísima" → "la_serenisima"). */
export function brandKey(name) {
  return normalize(name).replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 40);
}

/** Si el producto tiene alguna marca anotada (aunque esté en 0). */
export const hasBrands = (product) => Object.keys(product?.brands ?? {}).length > 0;

/**
 * El desglose por marca: { brands: [{ key, name, units, codes }], none } (`none`: las unidades sin marca), las marcas
 * de la que más hay a la que menos. Si las marcas suman más que el total (alguien descontó con una versión de la app
 * de antes de las marcas, que solo baja el total), lo que sobra se saca de las que menos tienen.
 */
export function brandsOf(product) {
  const total = clampUnits(product?.units);
  const order = (a, b) => b.units - a.units || byName(a.name, b.name);
  const brands = Object.entries(product?.brands ?? {})
    .filter(([key, brand]) => key && brand && typeof brand === 'object')
    .map(([key, brand]) => ({ key, name: cleanBrand(brand.name) || key, units: clampUnits(brand.units), codes: brand.codes ?? [] }))
    .sort(order);
  let extra = brands.reduce((sum, b) => sum + b.units, 0) - total;
  for (let i = brands.length - 1; i >= 0 && extra > 0; i -= 1) {
    const take = Math.min(extra, brands[i].units);
    brands[i].units -= take;
    extra -= take;
  }
  brands.sort(order);
  return { brands, none: total - brands.reduce((sum, b) => sum + b.units, 0) };
}

/** Cuántas hay de una marca (null = sin marca). */
export function brandUnits(product, key) {
  const { brands, none } = brandsOf(product);
  return key ? brands.find((b) => b.key === key)?.units ?? 0 : none;
}

/** El nombre de una marca del producto (null = "Sin marca"). */
export const brandName = (product, key) => (key ? cleanBrand(product?.brands?.[key]?.name) || key : NO_BRAND);

/** De qué marca es un código en ese producto: su clave, o null si no es de ninguna. */
export function brandOfCode(product, code) {
  const clean = cleanBarcode(code);
  if (!clean) return null;
  return Object.entries(product?.brands ?? {}).find(([, brand]) => (brand?.codes ?? []).includes(clean))?.[0] ?? null;
}

/**
 * De dónde puede salir lo que se usa: las marcas con stock y, si hay, lo que no tiene marca:
 * [{ key (null = sin marca), name, units }]. Con más de una opción, al usar a mano se pregunta de cuál.
 */
export function useChoices(product) {
  const { brands, none } = brandsOf(product);
  const choices = brands.filter((b) => b.units > 0).map(({ key, name, units }) => ({ key, name, units }));
  if (none > 0) choices.push({ key: null, name: NO_BRAND, units: none });
  return choices;
}

/**
 * De qué marca se descuenta al usar `key` (null = sin marca): de esa si tiene; si no (por ejemplo, se escaneó una
 * marca que figura en 0), de lo que no tiene marca y después de la marca con más unidades.
 */
export function useFrom(product, key = null) {
  const { brands, none } = brandsOf(product);
  if ((key ? brands.find((b) => b.key === key)?.units ?? 0 : none) > 0) return key;
  if (none > 0) return null;
  return brands.find((b) => b.units > 0)?.key ?? key;
}

/**
 * El cambio de stock de una marca (null = sin marca) al usar (delta < 0) o comprar (delta > 0): el total y la marca se
 * mueven juntos y nunca bajan de 0. Usar suma uno a "uses". { key, units, uses, unitsDelta, usesDelta, changed }; `key`
 * es la marca que se tocó (al usar, la que dice useFrom).
 */
export function changeBrand(product, delta, key = null) {
  const from = delta < 0 ? useFrom(product, key) : key;
  const total = clampUnits(product?.units);
  const unitsDelta = delta < 0 ? -Math.min(brandUnits(product, from), -delta) : Math.max(0, Math.floor(delta) || 0);
  const used = delta < 0 && unitsDelta < 0 ? 1 : 0;
  return {
    key: from, units: total + unitsDelta, uses: clampUnits(product?.uses) + used, unitsDelta, usesDelta: used, changed: unitsDelta !== 0,
  };
}

/** "Leche: 2 La Serenísima y 1 sin marca", o '' si no tiene marcas con stock. */
export function brandsText(product) {
  const { brands, none } = brandsOf(product);
  const parts = brands.filter((b) => b.units > 0).map((b) => `${b.units} ${b.name}`);
  if (!parts.length) return '';
  if (none > 0) parts.push(`${none} sin marca`);
  return parts.length === 1 ? parts[0] : `${parts.slice(0, -1).join(', ')} y ${parts.at(-1)}`;
}

// ---------- Tipos de producto: la marca no importa ----------

/**
 * Qué es un producto sin importar la marca: [nombre, categoría, palabras]. Lo que de verdad es otra cosa va aparte
 * ("dulce de leche" no es "leche"). Las palabras van sin tildes.
 */
const TYPES = [
  ['Yerba', 'Infusiones', ['yerba', 'yerba mate']],
  ['Mate cocido', 'Infusiones', ['mate cocido']],
  ['Café', 'Infusiones', ['cafe']],
  ['Té', 'Infusiones', ['te']],
  ['Leche', 'Lácteos', ['leche']],
  ['Leche en polvo', 'Lácteos', ['leche en polvo', 'leche entera en polvo', 'leche descremada en polvo']],
  ['Leche condensada', 'Lácteos', ['leche condensada']],
  ['Leche chocolatada', 'Lácteos', ['leche chocolatada', 'chocolatada']],
  ['Leche de coco', 'Almacén', ['leche de coco']],
  ['Leche de almendras', 'Bebidas', ['leche de almendras', 'leche de almendra']],
  ['Crema de leche', 'Lácteos', ['crema de leche']],
  ['Dulce de leche', 'Desayuno', ['dulce de leche']],
  ['Arroz con leche', 'Lácteos', ['arroz con leche']],
  ['Yogur', 'Lácteos', ['yogur', 'yogurt', 'yoghurt']],
  ['Queso crema', 'Lácteos', ['queso crema']],
  ['Queso rallado', 'Lácteos', ['queso rallado']],
  ['Queso', 'Lácteos', ['queso']],
  ['Manteca', 'Lácteos', ['manteca']],
  ['Margarina', 'Lácteos', ['margarina']],
  ['Arroz', 'Almacén', ['arroz']],
  ['Harina', 'Almacén', ['harina']],
  ['Harina leudante', 'Almacén', ['harina leudante', 'harina de trigo leudante']],
  ['Harina integral', 'Almacén', ['harina integral', 'harina de trigo integral']],
  ['Harina de maíz', 'Almacén', ['harina de maiz']],
  ['Polenta', 'Almacén', ['polenta']],
  ['Fideos', 'Almacén', ['fideos', 'fideo', 'spaghetti', 'espagueti', 'tallarines', 'tirabuzon', 'mostachol']],
  ['Azúcar', 'Almacén', ['azucar']],
  ['Azúcar impalpable', 'Almacén', ['azucar impalpable']],
  ['Edulcorante', 'Almacén', ['edulcorante']],
  ['Aceite', 'Almacén', ['aceite']],
  ['Aceite de oliva', 'Almacén', ['aceite de oliva', 'aceite de oliva extra virgen']],
  ['Lentejas', 'Almacén', ['lentejas']],
  ['Garbanzos', 'Almacén', ['garbanzos']],
  ['Porotos', 'Almacén', ['porotos']],
  ['Avena', 'Desayuno', ['avena']],
  ['Pan rallado', 'Almacén', ['pan rallado']],
  ['Pan', 'Almacén', ['pan']],
  ['Galletitas', 'Almacén', ['galletitas', 'galletita', 'galletas']],
  ['Sal', 'Condimentos', ['sal']],
  ['Vinagre', 'Condimentos', ['vinagre']],
  ['Mayonesa', 'Condimentos', ['mayonesa']],
  ['Ketchup', 'Condimentos', ['ketchup']],
  ['Mostaza', 'Condimentos', ['mostaza']],
  ['Puré de tomate', 'Conservas', ['pure de tomate', 'pure de tomates']],
  ['Salsa de tomate', 'Conservas', ['salsa de tomate']],
  ['Tomate en lata', 'Conservas', ['tomate perita', 'tomates peritas', 'tomate cubeteado']],
  ['Atún', 'Conservas', ['atun']],
  ['Arvejas', 'Conservas', ['arvejas']],
  ['Choclo', 'Conservas', ['choclo']],
  ['Mermelada', 'Desayuno', ['mermelada']],
  ['Miel', 'Desayuno', ['miel']],
  ['Cacao', 'Desayuno', ['cacao', 'cacao en polvo']],
  ['Huevos', 'Frescos', ['huevos']],
  ['Agua', 'Bebidas', ['agua mineral', 'agua de mesa']],
  ['Gaseosa', 'Bebidas', ['gaseosa']],
  ['Cerveza', 'Bebidas', ['cerveza']],
  ['Vino', 'Bebidas', ['vino']],
  ['Lavandina', 'Limpieza', ['lavandina']],
  ['Detergente', 'Limpieza', ['detergente']],
  ['Papel higiénico', 'Higiene', ['papel higienico']],
  ['Rollo de cocina', 'Limpieza', ['rollo de cocina']],
  ['Esponja', 'Limpieza', ['esponja', 'esponjas']],
  ['Suavizante', 'Limpieza', ['suavizante']],
  ['Jabón en polvo', 'Limpieza', ['jabon en polvo']],
  ['Jabón líquido para ropa', 'Limpieza', ['jabon liquido para ropa']],
  ['Limpiador', 'Limpieza', ['limpiador', 'limpiador de pisos', 'limpiador multiuso']],
  ['Desodorante de ambientes', 'Limpieza', ['desodorante de ambientes', 'desodorante de ambiente']],
  ['Bolsas de residuos', 'Limpieza', ['bolsas de residuos', 'bolsas de consorcio']],
  ['Trapo', 'Limpieza', ['trapo de piso', 'trapo rejilla', 'rejilla', 'trapo']],
  ['Jabón', 'Higiene', ['jabon', 'jabon de tocador']],
  ['Shampoo', 'Higiene', ['shampoo', 'champu']],
  ['Acondicionador', 'Higiene', ['acondicionador']],
  ['Pasta dental', 'Higiene', ['pasta dental', 'crema dental', 'dentifrico']],
];
const TYPE_WORDS = TYPES.flatMap(([name, category, words]) => words.map((w) => ({ name, category, words: w.split(' ') })));
/** "Galletitas con sal" no es sal: una palabra después de estas no dice qué es el producto. */
const JOINERS = new Set(['con', 'de', 'del', 'sin', 'para', 'sabor', 'a', 'al', 'y', 'e']);

/** Qué es según el nombre: { name, category } ("Leche La Serenísima 1 L" → Leche), o null si no se reconoce. */
export function typeOf(text) {
  const words = normalize(text).split(/[^a-z0-9ñ]+/).filter(Boolean);
  for (let i = 0; i < words.length; i += 1) {
    if (i && JOINERS.has(words[i - 1])) continue;
    const found = TYPE_WORDS
      .filter((type) => type.words.every((word, n) => words[i + n] === word))
      .sort((a, b) => b.words.length - a.words.length)[0];
    if (found) return { name: found.name, category: found.category };
  }
  return null;
}

/**
 * El producto de esta alacena que es lo mismo que `name`, sin importar la marca, o null. Primero el que se llama
 * igual; si no, uno del mismo tipo (el que se llama como el tipo, o el más usado).
 */
export function findSame(data, name, pantryId) {
  const items = data.items.filter((i) => i.pantry === pantryId);
  const exact = items.find((i) => normalize(i.name) === normalize(name));
  if (exact) return exact;
  const type = typeOf(name);
  if (!type) return null;
  return items
    .filter((i) => typeOf(i.name)?.name === type.name)
    .sort((a, b) => (normalize(b.name) === normalize(type.name)) - (normalize(a.name) === normalize(type.name))
      || (b.uses ?? 0) - (a.uses ?? 0))[0] ?? null;
}

// ---------- Listas del super ----------
//
// lists: { id, pantry, createdAt, createdBy, status: 'open' | 'done', finishedAt, added,
//          items: { <id>: { name, product, qty, price, done, order } } }
// En Firestore, pantries/<alacena>/lists/<id>. Los renglones van en un mapa (no en una lista) para que dos personas
// puedan marcar cosas a la vez sin pisarse. `price` es el precio de una unidad; `product` es el id del producto de la
// alacena (o null si se agregó a mano). `added` dice si al terminar se sumó lo comprado a la alacena.

const DAYS = ['Domingo', 'Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado'];
const MONTHS = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];

/** "Lunes 15 de diciembre" (con el año si no es este). */
export function formatDay(time, now = Date.now()) {
  const date = new Date(time);
  const year = date.getFullYear() !== new Date(now).getFullYear() ? ` de ${date.getFullYear()}` : '';
  return `${DAYS[date.getDay()]} ${date.getDate()} de ${MONTHS[date.getMonth()]}${year}`;
}

/** "10:42" */
export function formatTime(time) {
  const date = new Date(time);
  return `${date.getHours()}:${String(date.getMinutes()).padStart(2, '0')}`;
}

/** "Diciembre 2026" */
export function monthName(time) {
  const date = new Date(time);
  const name = MONTHS[date.getMonth()];
  return `${name[0].toUpperCase()}${name.slice(1)} ${date.getFullYear()}`;
}

/** "$ 12.410" (con centavos solo si hay; el espacio no se corta de renglón). */
export function formatMoney(amount) {
  const value = Number(amount) || 0;
  const cents = Math.round(value * 100) % 100 !== 0;
  return `$\u00a0${value.toLocaleString('es-AR', { minimumFractionDigits: cents ? 2 : 0, maximumFractionDigits: 2 })}`;
}

/** Un precio escrito ("1.250", "1250,50", "$ 980") → número, o null si está vacío o no es un precio. */
export function parsePrice(text) {
  let clean = String(text ?? '').replace(/[^\d.,]/g, '');
  if (!clean) return null;
  // La coma es decimal; los puntos, de miles. Sin coma, un punto seguido de 1 o 2 cifras al final es decimal.
  if (clean.includes(',')) clean = clean.replace(/\./g, '').replace(',', '.');
  else if (!/\.\d{1,2}$/.test(clean)) clean = clean.replace(/\./g, '');
  const value = Number(clean);
  return Number.isFinite(value) && value >= 0 ? Math.round(value * 100) / 100 : null;
}

/** Cuántas unidades comprar de algo que falta: hasta pasar el mínimo, al menos 1. */
export const suggestedQty = ({ units, min }) => Math.max(1, (min ?? 0) + 1 - (units ?? 0));

/** Lo que conviene poner en una lista nueva: lo que está sin stock y lo que queda poco, cada uno con su cantidad. */
export function listSuggestions(data, pantryId) {
  const items = itemsOf(data, pantryId).filter((i) => i.status !== 'ok');
  return {
    out: items.filter((i) => i.status === 'out').map((i) => ({ ...i, qty: suggestedQty(i) })),
    low: items.filter((i) => i.status === 'low').map((i) => ({ ...i, qty: suggestedQty(i) })),
  };
}

/** Los renglones de una lista, en el orden en que se agregaron: [{ id, name, product, qty, price, done }]. */
export function listLines(list) {
  return Object.entries(list?.items ?? {})
    .map(([id, line]) => ({ id, name: line.name ?? '', product: line.product ?? null, qty: clampUnits(line.qty) || 1, price: line.price ?? null, done: Boolean(line.done), order: line.order ?? 0 }))
    .sort((a, b) => a.order - b.order || byName(a.name, b.name));
}

/**
 * El renglón de un producto en una lista (por su id o, si se anotó a mano, por el mismo nombre), o null. Si está dos
 * veces, el que todavía no está en el carrito.
 */
export function listLineOf(list, product) {
  if (!list || !product) return null;
  const key = normalize(product.name);
  const lines = listLines(list).filter((l) => (l.product ? l.product === product.id : normalize(l.name) === key));
  return lines.find((l) => !l.done) ?? lines[0] ?? null;
}

/** Los productos de una alacena que están en su lista en curso: Map id del producto -> renglón. */
export function listedProducts(data, pantryId) {
  const list = openList(data, pantryId);
  const listed = new Map();
  if (!list) return listed;
  for (const product of data.items.filter((i) => i.pantry === pantryId)) {
    const line = listLineOf(list, product);
    if (line) listed.set(product.id, line);
  }
  return listed;
}

/**
 * Qué hacer para sumar un producto a la lista del super: 'create' (no hay lista en curso: se arma con ese renglón),
 * 'more' (ya está y no en el carrito: sube la cantidad de `line`) o 'add' (renglón nuevo en `list`).
 */
export function addToListPlan(data, pantryId, product) {
  const list = openList(data, pantryId);
  if (!list) return { action: 'create', list: null, line: null };
  const line = listLineOf(list, product);
  if (line && !line.done) return { action: 'more', list, line };
  return { action: 'add', list, line: null };
}

/**
 * Productos de la alacena para sumar a una lista nueva, tenga stock o no: los que coinciden con lo buscado, menos los
 * que ya están (`taken`, ids). Sin buscar nada, ninguno. [{ product, units, status }], por nombre, hasta `limit`.
 */
export function listCandidates(data, pantryId, query, taken = [], limit = 8) {
  if (!normalize(query).trim()) return [];
  const skip = new Set(taken);
  return itemsOf(data, pantryId).filter((i) => !skip.has(i.product.id) && matches(i.product, query)).slice(0, limit);
}

/** Lo que pagó por un renglón (precio por cantidad), o 0 si no tiene precio. */
export const lineCost = (line) => (line.price === null || line.price === undefined ? 0 : line.price * line.qty);

/** Cuántos renglones hay, cuántos en el carrito y cuánto se gastó (lo que está en el carrito). */
export function listSummary(list) {
  const lines = listLines(list);
  const done = lines.filter((l) => l.done);
  return { count: lines.length, done: done.length, total: done.reduce((sum, l) => sum + lineCost(l), 0) };
}

/** La lista en curso de una alacena, o null. Si hubiera más de una, la más nueva. */
export function openList(data, pantryId) {
  return (data.lists ?? []).filter((l) => l.pantry === pantryId && l.status !== 'done')
    .sort((a, b) => (b.createdAt ?? 0) - (a.createdAt ?? 0))[0] ?? null;
}

/** Las listas terminadas de una alacena, por mes y de la más nueva a la más vieja: [{ month, total, lists }]. */
export function pastLists(data, pantryId) {
  const done = (data.lists ?? []).filter((l) => l.pantry === pantryId && l.status === 'done')
    .sort((a, b) => (b.createdAt ?? 0) - (a.createdAt ?? 0));
  const months = new Map();
  for (const list of done) {
    const month = monthName(list.createdAt);
    if (!months.has(month)) months.set(month, { month, total: 0, lists: [] });
    const group = months.get(month);
    group.lists.push(list);
    group.total += listSummary(list).total;
  }
  return [...months.values()];
}

/**
 * Lo que costó lo mismo la última vez que se compró antes de esta lista (mismo nombre, sin importar mayúsculas ni
 * tildes), o null.
 */
export function lastPrice(data, pantryId, name, before) {
  const key = normalize(name);
  const lists = (data.lists ?? []).filter((l) => l.pantry === pantryId && l.status === 'done' && (l.createdAt ?? 0) < before)
    .sort((a, b) => (b.createdAt ?? 0) - (a.createdAt ?? 0));
  for (const list of lists) {
    const line = listLines(list).find((l) => l.done && l.price !== null && normalize(l.name) === key);
    if (line) return line.price;
  }
  return null;
}

// ---------- Pasar los datos del modo de prueba a la cuenta ----------

const DEMO_UID = 'demo';
const defined = (doc) => Object.fromEntries(Object.entries(doc).filter(([, value]) => value !== undefined));

/** Si lo guardado en modo de prueba tiene alguna alacena del usuario de prueba para pasar a una cuenta. */
export function hasDemoData(saved) {
  return (saved?.pantries ?? []).some((p) => (p.members ?? []).includes(DEMO_UID));
}

/**
 * Lo que hay que escribir para pasar a la cuenta `me` ({ uid, name, email }) lo guardado en modo de prueba:
 * { pantries, children }, dos listas de escrituras (primero las alacenas, después sus productos y listas). Pasan
 * las alacenas del usuario de prueba, con su dueña y única persona `me`; las invitaciones no. Se conservan los ids:
 * volver a pasarlo pisa lo mismo y no crea nada dos veces, y las listas siguen apuntando a sus productos.
 */
export function demoImport(saved, me, now = Date.now()) {
  const pantries = (saved?.pantries ?? []).filter((p) => (p.members ?? []).includes(DEMO_UID));
  const ids = new Set(pantries.map((p) => p.id));
  return {
    pantries: pantries.map((p) => ({
      type: 'set',
      pantry: p.id,
      doc: {
        name: cleanName(p.name) || 'Alacena',
        owner: me.uid,
        members: [me.uid],
        people: { [me.uid]: { name: me.name, email: me.email } },
        invites: [],
        createdAt: p.createdAt ?? now,
      },
    })),
    children: [
      ...(saved?.items ?? []).filter((i) => ids.has(i.pantry)).map((i) => ({
        type: 'set',
        pantry: i.pantry,
        item: i.id,
        doc: defined({
          pantry: i.pantry,
          name: cleanName(i.name) || 'Producto',
          category: i.category ?? '',
          barcodes: i.barcodes ?? [],
          units: Number(i.units) || 0,
          // Un 0 guardado (avisar cuando se termina) se respeta; solo lo que no tiene valor toma el de por defecto.
          min: i.min === undefined || i.min === null || Number.isNaN(Number(i.min)) ? DEFAULT_MIN : Number(i.min),
          uses: Number(i.uses) || 0,
          brands: i.brands,
          log: Array.isArray(i.log) && i.log.length ? i.log : undefined,
          createdAt: i.createdAt ?? now,
        }),
      })),
      ...(saved?.lists ?? []).filter((l) => ids.has(l.pantry)).map((l) => ({
        type: 'set',
        pantry: l.pantry,
        list: l.id,
        doc: defined({
          pantry: l.pantry,
          createdAt: l.createdAt ?? now,
          createdBy: me.uid,
          status: l.status ?? 'open',
          finishedAt: l.finishedAt,
          added: l.added,
          items: Object.fromEntries(Object.entries(l.items ?? {}).map(([id, line]) => [id, {
            name: line.name ?? '',
            product: line.product ?? null,
            qty: line.qty ?? 1,
            price: line.price ?? null,
            done: Boolean(line.done),
            order: line.order ?? 0,
          }])),
        }),
      })),
    ],
  };
}

// ---------- Modo de prueba ----------

/** En este dispositivo se eligió el modo de prueba aunque haya cuenta ('si' mientras dura). */
export const TEST_MODE_KEY = 'lp-gamp:modo-prueba';
/** Datos sin cuenta: sin configuración de Firebase (y en las versiones anteriores al login). Se ofrecen pasar a la cuenta. */
export const NO_ACCOUNT_DATA_KEY = 'lp-gamp:datos-v2';
/** Datos del modo de prueba elegido a propósito: aparte, nunca se ofrecen pasar a la cuenta. */
export const TEST_DATA_KEY = 'lp-gamp:datos-prueba';

/**
 * Dónde se guarda según haya configuración de Firebase y se haya elegido el modo de prueba:
 * { demo: sin cuenta (en este dispositivo), key: clave de localStorage o null (Firestore), canLeave: se puede volver
 * a la cuenta }. Lo que se carga en el modo de prueba elegido va aparte de los datos sin cuenta, así nunca termina
 * en la cuenta por la oferta de pasarlos.
 */
export function storageMode(configured, chosen) {
  if (!configured) return { demo: true, key: NO_ACCOUNT_DATA_KEY, canLeave: false };
  if (chosen) return { demo: true, key: TEST_DATA_KEY, canLeave: true };
  return { demo: false, key: null, canLeave: false };
}

// ---------- Historial: cuánto dura cada cosa ----------
// Cada compra y cada uso queda en el producto, en `log`: [{ at, delta, by, brand?, from? }] (at en ms, delta + compra /
// − uso, by el uid de quien lo hizo, brand la clave de la marca si tiene, from de dónde vino si no fue a mano:
// 'escaner', 'lista' o 'asistente'). Se escribe con arrayUnion junto con la suma,
// así no pisa lo que carga otra persona a la vez. "Deshacer" vuelve el producto (y su historial) a como estaba.
// Las listas del super terminadas también cuentan como compras (de antes del historial y de las que no se sumaron).

const DAY = 24 * 60 * 60 * 1000;

/** Un renglón del historial. */
export function logEntry({ at, delta, by, brand = null, from = null }) {
  const entry = { at, delta, by: by ?? null };
  if (brand) entry.brand = brand;
  if (from) entry.from = from;
  return entry;
}

/** De dónde vino un movimiento, para leer debajo (nada si fue a mano). */
export const FROM_TEXT = { escaner: 'Con el escáner', lista: 'De la lista del super', asistente: 'Desde el asistente de IA' };

/** El historial de un producto, del más nuevo al más viejo, sin renglones rotos. */
export function logOf(product) {
  return (Array.isArray(product?.log) ? product.log : [])
    .filter((e) => Number.isFinite(Number(e?.at)) && Number(e?.delta))
    .map((e) => ({ at: Number(e.at), delta: Number(e.delta), by: e.by ?? null, brand: e.brand ?? null, from: e.from ?? null }))
    .sort((a, b) => b.at - a.at);
}

/** El día (en la hora del celular) de un momento, para juntar lo que pasó el mismo día. */
const dayOf = (at) => {
  const d = new Date(at);
  return Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / DAY;
};

/**
 * Cada cuánto se compra y cuánto dura un producto. Devuelve:
 * - buyEvery: días entre compras, en promedio (null con menos de dos días de compra). buys: en cuántos días se compró.
 * - perUnit: cada cuántos días se usa una unidad (null si todavía no hay dos usos en al menos un día).
 * - lastsFor: con lo que hay ahora, para cuántos días alcanza más o menos (null si no se sabe o no hay).
 */
export function durationStats(product, lists = []) {
  const log = logOf(product);
  const buyDays = new Set(log.filter((e) => e.delta > 0).map((e) => dayOf(e.at)));
  for (const list of lists) {
    if (list.status !== 'done' || list.pantry !== product.pantry || !list.finishedAt) continue;
    if (listLines(list).some((l) => l.done && l.product === product.id)) buyDays.add(dayOf(list.finishedAt));
  }
  const days = [...buyDays].sort((a, b) => a - b);
  const buyEvery = days.length >= 2 ? (days[days.length - 1] - days[0]) / (days.length - 1) : null;

  const uses = log.filter((e) => e.delta < 0);
  const used = uses.reduce((sum, e) => sum - e.delta, 0);
  const start = log.length ? log[log.length - 1].at : null;
  const span = uses.length ? (uses[0].at - start) / DAY : 0;
  const perUnit = used >= 2 && span >= 1 ? span / used : null;
  const units = clampUnits(product.units);
  return { buyEvery, buys: days.length, perUnit, used, lastsFor: perUnit !== null && units > 0 ? units * perUnit : null };
}

/** "3 días", "2 semanas", "un mes y medio"… para leer de un vistazo. */
export function daysText(days) {
  if (days < 1) return 'menos de un día';
  if (days < 1.5) return '1 día';
  if (days < 13) return `${Math.round(days)} días`;
  if (days < 50) {
    const weeks = Math.round(days / 7);
    return weeks === 1 ? '1 semana' : `${weeks} semanas`;
  }
  const months = Math.round(days / 30);
  return months === 1 ? '1 mes' : `${months} meses`;
}

/** "hoy", "ayer", "el martes" (esta semana) o "el 3 de diciembre". */
export function whenText(at, now = Date.now()) {
  const ago = dayOf(now) - dayOf(at);
  if (ago <= 0) return 'hoy';
  if (ago === 1) return 'ayer';
  const date = new Date(at);
  if (ago < 7) return `el ${DAYS[date.getDay()].toLowerCase()}`;
  const year = date.getFullYear() !== new Date(now).getFullYear() ? ` de ${date.getFullYear()}` : '';
  return `el ${date.getDate()} de ${MONTHS[date.getMonth()]}${year}`;
}

/** Un renglón del historial para leer: "Vos compraste 2 hoy", "Ana usó 1 Serenísima ayer". */
export function logText(entry, product, pantry, me, now = Date.now()) {
  const mine = entry.by === me;
  const who = mine ? 'Vos' : (pantry?.people?.[entry.by]?.name ?? '').split(/\s+/)[0] || 'Alguien';
  const verb = entry.delta > 0 ? (mine ? 'compraste' : 'compró') : (mine ? 'usaste' : 'usó');
  const brand = entry.brand ? ` ${product?.brands?.[entry.brand]?.name ?? entry.brand}` : '';
  return `${who} ${verb} ${Math.abs(entry.delta)}${brand} ${whenText(entry.at, now)}`;
}

/** El título de un día en el historial: "Hoy", "Ayer", "Sábado 20" (esta semana) o "Lunes 8 de diciembre". */
export function dayTitle(at, now = Date.now()) {
  const ago = dayOf(now) - dayOf(at);
  if (ago <= 0) return 'Hoy';
  if (ago === 1) return 'Ayer';
  const date = new Date(at);
  if (ago < 7) return `${DAYS[date.getDay()]} ${date.getDate()}`;
  return formatDay(at, now);
}

/** El historial de un producto por día, del más nuevo al más viejo. filter: 'all', 'buy' (compras) o 'use' (usos). */
export function historyDays(product, filter = 'all', now = Date.now()) {
  const days = [];
  for (const entry of logOf(product)) {
    if (filter === 'buy' && entry.delta < 0) continue;
    if (filter === 'use' && entry.delta > 0) continue;
    const title = dayTitle(entry.at, now);
    const last = days[days.length - 1];
    if (last?.title === title) last.entries.push(entry);
    else days.push({ title, entries: [entry] });
  }
  return days;
}
