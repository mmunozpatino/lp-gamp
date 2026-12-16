// Notificaciones: qué avisar, cómo juntar las ráfagas y qué dice cada una. Sin pantalla ni red: lo usan la app (arma
// los eventos y guarda las preferencias) y el servidor (mcp/src/push.js, que junta y manda). Tiene tests.
//
// Un evento es algo que hizo una persona en una alacena:
//   { kind: 'cambio', product, delta, units, min }   sumó (delta > 0) o usó (delta < 0); units = cuántas quedaron
//   { kind: 'lista', action: 'empezo' | 'termino', added }
//   { kind: 'persona', action: 'entro' | 'salio' | 'saco', name }   saco: quien la creó sacó a `name`
//   { kind: 'invitacion', email }                     se manda enseguida, no se junta
// El servidor junta los de una misma persona en una misma alacena hasta que pasa un minuto sin nada nuevo (o cinco
// desde el primero) y manda una sola notificación a cada una de las demás personas de la alacena.

/** Los tipos que se pueden elegir en Ajustes > Notificaciones. */
export const NOTIFY_TYPES = [
  { key: 'invitaciones', label: 'Invitaciones', hint: 'Cuando alguien te invita a una alacena' },
  { key: 'compras', label: 'Compras', hint: 'Lo que cargan las demás personas' },
  { key: 'usos', label: 'Lo que se usa', hint: 'Lo que descuentan las demás personas' },
  { key: 'stock', label: 'Queda poco o se terminó', hint: 'Cuando algo llega al mínimo o a cero' },
  { key: 'listas', label: 'Listas del super', hint: 'Cuando alguien empieza o termina una' },
  { key: 'personas', label: 'Personas', hint: 'Cuando alguien entra o sale de una alacena' },
];

/** Dónde se guardan las preferencias en este dispositivo. */
export const NOTIFY_PREFS_KEY = 'lp-gamp:notificaciones';

/** Un minuto sin nada nuevo de esa persona en esa alacena: se manda. */
export const QUIET_MS = 60_000;
/** Aunque siga cargando, a los cinco minutos del primero se manda lo que hay. */
export const MAX_WAIT_MS = 5 * 60_000;

const MAX_TEXT = 80;
const clip = (text) => String(text ?? '').replace(/\s+/g, ' ').trim().slice(0, MAX_TEXT);

/** Preferencias por defecto: apagadas (se prenden en Ajustes), con todos los tipos y todas las alacenas. */
export function defaultPrefs() {
  return { on: false, types: Object.fromEntries(NOTIFY_TYPES.map((t) => [t.key, true])), off: [] };
}

/** Preferencias guardadas (o mandadas por la app) → siempre con la misma forma. */
export function cleanPrefs(prefs) {
  const base = defaultPrefs();
  if (!prefs || typeof prefs !== 'object') return base;
  const types = Object.fromEntries(NOTIFY_TYPES.map((t) => [t.key, prefs.types?.[t.key] !== false]));
  const off = Array.isArray(prefs.off) ? [...new Set(prefs.off.filter((id) => typeof id === 'string' && id).map((id) => id.slice(0, 64)))].slice(0, 100) : [];
  return { on: prefs.on === true, types, off };
}

/** Si a esa persona le interesa ese tipo en esa alacena. */
export function wants(prefs, type, pantry) {
  const clean = cleanPrefs(prefs);
  return clean.types[type] && !clean.off.includes(pantry);
}

// ---------- Eventos (los arma la app) ----------

/** Un cambio de stock: antes y después del producto (con `units`, `min` y `name`). Null si no cambió. */
export function changeEvent(previous, next) {
  const delta = (next?.units ?? 0) - (previous?.units ?? 0);
  if (!delta || !Number.isFinite(delta)) return null;
  return { kind: 'cambio', product: clip(next?.name ?? previous?.name), delta, units: next?.units ?? 0, min: next?.min ?? previous?.min ?? 0 };
}

/** Un evento que llega de afuera (la app) → limpio, o null si no sirve. */
export function cleanEvent(event) {
  if (!event || typeof event !== 'object') return null;
  const int = (n) => (Number.isFinite(Number(n)) ? Math.trunc(Number(n)) : 0);
  switch (event.kind) {
    case 'cambio': {
      const product = clip(event.product);
      const delta = Math.max(-9999, Math.min(9999, int(event.delta)));
      if (!product || !delta) return null;
      return { kind: 'cambio', product, delta, units: int(event.units), min: Math.max(0, int(event.min)) };
    }
    case 'lista':
      return ['empezo', 'termino'].includes(event.action) ? { kind: 'lista', action: event.action, added: event.added === true } : null;
    case 'persona':
      return ['entro', 'salio', 'saco'].includes(event.action) ? { kind: 'persona', action: event.action, name: clip(event.name) } : null;
    case 'invitacion': {
      const email = String(event.email ?? '').trim().toLowerCase();
      return /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email) ? { kind: 'invitacion', email } : null;
    }
    default:
      return null;
  }
}

// ---------- Juntar ----------

/**
 * Qué grupos ya se pueden mandar. rows = [{ group, created }] (group: alacena + persona). Un grupo está listo si su
 * último evento tiene más de QUIET_MS, o el primero más de MAX_WAIT_MS.
 */
export function readyGroups(rows, now) {
  const times = new Map();
  for (const { group, created } of rows) {
    const t = times.get(group) ?? { first: created, last: created };
    t.first = Math.min(t.first, created);
    t.last = Math.max(t.last, created);
    times.set(group, t);
  }
  return [...times].filter(([, t]) => now - t.last >= QUIET_MS || now - t.first >= MAX_WAIT_MS).map(([group]) => group);
}

/**
 * Los eventos de una persona en una alacena (en orden) → qué pasó: { compras, usos, stock, listas, personas }.
 * Las sumas y restas de un mismo producto se compensan (sumar y "Deshacer" no avisa nada).
 */
export function summarize(events) {
  const products = new Map();
  const listas = [];
  const personas = [];
  for (const event of events) {
    if (event.kind === 'cambio') {
      const key = event.product.toLowerCase();
      const p = products.get(key) ?? { product: event.product, before: event.units - event.delta, delta: 0 };
      p.delta += event.delta;
      p.after = event.units;
      p.min = event.min;
      products.set(key, p);
    } else if (event.kind === 'lista') {
      const last = listas.at(-1);
      if (event.action === 'termino' && last?.action === 'empezo') listas.pop(); // la armó y la terminó: solo "terminó"
      listas.push({ action: event.action, added: event.added });
    } else if (event.kind === 'persona') {
      personas.push({ action: event.action, name: event.name });
    }
  }
  const all = [...products.values()];
  const stock = all.flatMap((p) => {
    if (p.before > 0 && p.after <= 0) return [{ product: p.product, state: 'sin' }];
    if (p.before > p.min && p.after <= p.min && p.after > 0) return [{ product: p.product, state: 'poco' }];
    return [];
  });
  return {
    compras: all.filter((p) => p.delta > 0).map((p) => ({ product: p.product, qty: p.delta })),
    usos: all.filter((p) => p.delta < 0).map((p) => ({ product: p.product, qty: -p.delta })),
    stock,
    listas,
    personas,
  };
}

// ---------- Texto ----------

/** El nombre de pila ("Julieta Pérez" → "Julieta"). */
export function firstName(name) {
  return clip(name).split(' ')[0] || 'Alguien';
}

/** "leche", "leche y arroz", "leche, arroz y fideos". */
export function joinNames(names) {
  if (names.length <= 1) return names[0] ?? '';
  return `${names.slice(0, -1).join(', ')} y ${names.at(-1)}`;
}

const MAX_NAMED = 3;
const withQty = ({ product, qty }) => (qty > 1 ? `${product} (${qty})` : product);
const many = (n) => `${n} productos`;

/**
 * El texto para una persona: { title, body }, o null si no hay nada que le interese. `types` son sus tipos
 * (cleanPrefs(...).types); `actor` el nombre de quien lo hizo, `pantry` el de la alacena.
 */
export function activityText(summary, { actor, pantry }, types = defaultPrefs().types) {
  const who = firstName(actor);
  const lines = [];
  if (types.compras && summary.compras.length) {
    lines.push(summary.compras.length > MAX_NAMED ? `${who} cargó ${many(summary.compras.length)}` : `${who} compró ${joinNames(summary.compras.map(withQty))}`);
  }
  if (types.usos && summary.usos.length) {
    lines.push(summary.usos.length > MAX_NAMED ? `${who} usó ${many(summary.usos.length)}` : `${who} usó ${joinNames(summary.usos.map(withQty))}`);
  }
  if (types.stock) {
    for (const [state, one, several] of [['sin', 'Se terminó', 'Se terminaron'], ['poco', 'Queda poco de', 'Queda poco de']]) {
      const names = summary.stock.filter((s) => s.state === state).map((s) => s.product);
      if (!names.length) continue;
      lines.push(names.length > MAX_NAMED
        ? `${several} ${names.length} productos: ${names.slice(0, MAX_NAMED).join(', ')} y más`
        : `${names.length > 1 ? several : one} ${joinNames(names)}`);
    }
  }
  if (types.listas) {
    for (const { action, added } of summary.listas) {
      lines.push(action === 'empezo' ? `${who} empezó una lista del super`
        : `${who} terminó la lista del super${added ? ' y sumó lo comprado' : ''}`);
    }
  }
  if (types.personas) {
    for (const { action, name } of summary.personas) {
      if (action === 'entro') lines.push(`${who} se sumó a la alacena`);
      else if (action === 'salio') lines.push(`${who} salió de la alacena`);
      else lines.push(`${who} sacó a ${firstName(name)} de la alacena`);
    }
  }
  if (!lines.length) return null;
  return { title: clip(pantry) || 'Tu alacena', body: lines.join('. ') };
}

/** La notificación de una invitación. */
export function inviteText({ actor, pantry }) {
  return { title: 'Te invitaron a una alacena', body: `${firstName(actor)} te invitó a ${clip(pantry) || 'su alacena'}. Tocá para verla.` };
}
