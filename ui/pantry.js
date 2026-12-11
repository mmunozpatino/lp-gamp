// Lógica de LP Gamp, sin pantalla ni base de datos: qué hay en cada alacena, qué falta, búsqueda y favoritos.
//
// Los datos (iguales en Firestore y en el modo de prueba):
// - pantries: { id, name, owner, members: [uid], people: { uid: { name, email } }, invites: [email], createdAt }
//   Cada alacena se comparte por separado: la ven y la editan las personas de `members`. `invites` son los mails
//   de Google invitados que todavía no aceptaron.
// - items: { id, pantry, name, category, barcodes: [], units, min, uses, createdAt }
//   Un producto dentro de una alacena (en Firestore, pantries/<alacena>/items/<id>): cuántas unidades hay, desde
//   cuántas avisar ("min") y cuántas veces se usó ("uses", de ahí salen los favoritos). El mismo producto en otra
//   alacena es otro item; el código de barras se reconoce en todas.

export const CATEGORIES = [
  'Almacén', 'Infusiones', 'Lácteos', 'Bebidas', 'Desayuno', 'Conservas', 'Condimentos', 'Congelados',
  'Frescos', 'Limpieza', 'Higiene', 'Mascotas', 'Otros',
];
export const DEFAULT_CATEGORY = 'Otros';
/** Por defecto avisa cuando se termina; en cada producto se puede subir (por ejemplo, avisar cuando queda 1). */
export const DEFAULT_MIN = 0;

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

/** Busca por nombre (cada palabra, en cualquier orden), categoría o código de barras. */
export function matches(product, query) {
  const words = normalize(query).split(/\s+/).filter(Boolean);
  if (!words.length) return true;
  const text = normalize(`${product.name} ${product.category ?? ''}`);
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
    return { uid, name: info.name || info.email || 'Sin nombre', email: info.email ?? '', owner: uid === pantry.owner, me: uid === me };
  }).sort((a, b) => b.owner - a.owner || byName(a.name, b.name));
}

/** Si la alacena la comparten varias personas (o hay invitaciones pendientes). */
export const isShared = (pantry) => (pantry.members?.length ?? 0) > 1 || (pantry.invites?.length ?? 0) > 0;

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
