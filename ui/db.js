// Dónde se guardan los datos. Con la configuración de Firebase (firebase-config.js): en Firestore, con login de
// Google; funciona sin conexión y se sincroniza solo. Sin configuración, o con el modo de prueba elegido en este
// dispositivo (enterTestMode): en este dispositivo (localStorage), con un usuario de prueba, sin tocar Firestore.
//
// En Firestore:
//   pantries/<alacena>               { name, owner, members: [uid], people: { uid: { name, email, photo } }, invites: [mail] }
//   pantries/<alacena>/items/<id>    { pantry, name, category, barcodes, units, min, uses, brands, log, createdAt }
//                                    brands: { <clave>: { name, units, codes } } (ver "Marcas" en pantry.js)
//                                    log: cada compra y uso [{ at, delta, by, brand? }] (ver "Historial" en pantry.js)
//   pantries/<alacena>/lists/<id>    listas del super: { pantry, createdAt, createdBy, status, finishedAt, added, items }
// Cada alacena se comparte por separado: la leen y la editan sus `members` (ver firestore.rules). Invitar es sumar
// un mail de Google a `invites`; quien entra con ese mail la ve en "Te invitaron" y al aceptar pasa a `members`.
//
// La pantalla recibe { pantries, items, lists, invitations } con subscribe(fn) y nunca escribe directo: usa las
// operaciones de abajo.

import { firebaseConfig } from './firebase-config.js';
import {
  DEFAULT_MIN, NO_ACCOUNT_DATA_KEY, TEST_MODE_KEY, brandKey, brandOfCode, brandUnits, changeBrand, cleanBarcode, cleanBrand,
  cleanEmail, cleanName, demoImport, hasDemoData, logEntry, outdatedPeople, personInfo, storageMode,
} from './pantry.js';
import { changeEvent } from './notify.js';

const newId = () => (crypto.randomUUID?.() ?? `${Date.now()}${Math.random()}`).replace(/[-.]/g, '').slice(0, 20);

export const isNative = () => Boolean(window.Capacitor?.isNativePlatform?.());
const mode = storageMode(Boolean(firebaseConfig), localStorage.getItem(TEST_MODE_KEY) === 'si');
/** Sin cuenta: los datos quedan en este dispositivo y no se toca Firestore. */
export const demoMode = mode.demo;
/** Modo de prueba elegido a propósito: se puede volver a la cuenta. */
export const testModeChosen = mode.canLeave;
/** Se puede elegir el modo de prueba (hay cuenta configurada y no se está en él). */
export const canEnterTestMode = Boolean(firebaseConfig) && !mode.demo;

/** Entra o sale del modo de prueba en este dispositivo. Hay que recargar la página para que tome efecto. */
export function setTestMode(on) {
  if (on) localStorage.setItem(TEST_MODE_KEY, 'si');
  else localStorage.removeItem(TEST_MODE_KEY);
}

let lib = null;
let backend = null;
let me = null; // { uid, name, email }
const empty = () => ({ pantries: [], items: [], lists: [], invitations: [] });
let data = empty();
const listeners = new Set();

function emit() {
  for (const fn of listeners) fn(data);
}

export function subscribe(fn) {
  listeners.add(fn);
  fn(data);
  return () => listeners.delete(fn);
}

export const current = () => data;
export const currentUser = () => me;

// Lo que hace una en una alacena, para avisarles a las demás (ver push.js y notify.js). Solo con cuenta.
const activityListeners = new Set();

/** fn(pantryId, event, { now }) con cada cosa que hace esta persona. `now`: avisar ya (antes de salir de la alacena). */
export function onActivity(fn) {
  activityListeners.add(fn);
  return () => activityListeners.delete(fn);
}

function activity(pantry, event, options = {}) {
  if (demoMode || !event) return Promise.resolve();
  return Promise.all([...activityListeners].map((fn) => Promise.resolve(fn(pantry, event, options)).catch(() => {})));
}

/** El ID token de Firebase de quien entró (para el servidor de notificaciones), o null. */
export async function idToken() {
  return demoMode || !auth?.currentUser ? null : auth.currentUser.getIdToken();
}

// Cambios de campos que no pisan lo que escribió otra persona: sumar, agregar o sacar de una lista, borrar.
const inc = (n) => ({ __op: 'inc', n });
const union = (...values) => ({ __op: 'union', values });
const remove = (...values) => ({ __op: 'remove', values });
const drop = () => ({ __op: 'delete' });
/** Un renglón para el historial del producto (compra o uso), de quien entró. */
const logged = (delta, brand = null, from = null) => union(logEntry({ at: Date.now(), delta, by: me?.uid, brand, from }));

// Una escritura: { type: 'set' | 'update' | 'delete', pantry, item?, list?, doc? }. Sin `item` ni `list`, es la alacena.

// ---------- Modo de prueba ----------


function applyField(target, key, value) {
  const parts = key.split('.');
  const last = parts.pop();
  let node = target;
  for (const part of parts) node = node[part] = { ...(node[part] ?? {}) };
  if (value?.__op === 'inc') node[last] = (Number(node[last]) || 0) + value.n;
  else if (value?.__op === 'union') node[last] = [...new Set([...(node[last] ?? []), ...value.values])];
  else if (value?.__op === 'remove') node[last] = (node[last] ?? []).filter((v) => !value.values.includes(v));
  else if (value?.__op === 'delete') delete node[last];
  else node[last] = value;
}

function localBackend() {
  let saved = null;
  try {
    saved = JSON.parse(localStorage.getItem(mode.key));
  } catch { /* datos rotos: empieza de cero */ }
  // Todo lo guardado; la pantalla ve, como en Firestore, solo sus alacenas y las invitaciones a su mail.
  let all = { pantries: saved?.pantries ?? [], items: saved?.items ?? [], lists: saved?.lists ?? [] };
  const show = () => {
    const pantries = all.pantries.filter((p) => (p.members ?? []).includes(me.uid));
    const visible = new Set(pantries.map((p) => p.id));
    data = {
      pantries,
      items: all.items.filter((i) => visible.has(i.pantry)),
      lists: all.lists.filter((l) => visible.has(l.pantry)),
      invitations: all.pantries.filter((p) => !visible.has(p.id) && (p.invites ?? []).includes(me.email)),
    };
    emit();
  };
  show();
  return {
    async write(ops) {
      const next = { ...all };
      for (const { type, pantry, item, list: listId, doc } of ops) {
        const key = item ? 'items' : listId ? 'lists' : 'pantries';
        const child = item ?? listId;
        const id = child ?? pantry;
        const index = next[key].findIndex((d) => d.id === id && (!child || d.pantry === pantry));
        const docs = next[key].slice();
        if (type === 'delete') {
          if (index !== -1) docs.splice(index, 1);
        } else if (type === 'set') {
          const value = { ...doc, id, ...(child ? { pantry } : {}) };
          if (index === -1) docs.push(value); else docs[index] = value;
        } else if (index !== -1) {
          const value = structuredClone(docs[index]);
          for (const [field, change] of Object.entries(doc)) applyField(value, field, change);
          docs[index] = value;
        }
        next[key] = docs;
      }
      all = next;
      localStorage.setItem(mode.key, JSON.stringify(all));
      show();
    },
  };
}

// ---------- Firestore ----------

function toFirestore(doc) {
  const out = {};
  for (const [key, value] of Object.entries(doc)) {
    if (value?.__op === 'inc') out[key] = lib.increment(value.n);
    else if (value?.__op === 'union') out[key] = lib.arrayUnion(...value.values);
    else if (value?.__op === 'remove') out[key] = lib.arrayRemove(...value.values);
    else if (value?.__op === 'delete') out[key] = lib.deleteField();
    else out[key] = value;
  }
  return out;
}

function firestoreBackend(db, user) {
  const itemListeners = new Map(); // alacena -> cancelar
  const itemsByPantry = new Map();
  const listsByPantry = new Map();
  const update = () => {
    data = { ...data, items: [...itemsByPantry.values()].flat(), lists: [...listsByPantry.values()].flat() };
    emit();
  };

  let resolveReady;
  const ready = new Promise((resolve) => { resolveReady = resolve; });
  const firstItems = new Map(); // alacena -> promesa de su primera lectura

  // Una alacena recién creada (o pasada desde el dispositivo) se ve antes de que llegue al servidor; escuchar sus
  // productos en ese momento lo rechazan las reglas (todavía no figura como miembro) y Firestore no reintenta solo.
  // Entonces, si falla, se vuelve a escuchar al rato mientras la alacena siga en la lista.
  let stopped = false;
  const retries = new Map(); // alacena -> intentos
  const retry = (pantryId, error) => {
    console.warn('Firestore: se vuelve a intentar', pantryId, error?.code ?? error);
    itemListeners.get(pantryId)?.();
    itemListeners.delete(pantryId);
    const tries = (retries.get(pantryId) ?? 0) + 1;
    retries.set(pantryId, tries);
    setTimeout(() => {
      if (!stopped && !itemListeners.has(pantryId) && data.pantries.some((p) => p.id === pantryId)) watchItems(pantryId);
    }, Math.min(30000, 1000 * 2 ** (tries - 1)));
  };

  const watchItems = (pantryId) => {
    let resolveFirst;
    let failed = false;
    const fail = (error) => {
      resolveFirst();
      if (failed) return;
      failed = true;
      retry(pantryId, error);
    };
    if (!firstItems.has(pantryId)) firstItems.set(pantryId, new Promise((resolve) => { resolveFirst = resolve; }));
    else resolveFirst = () => {};
    const stopLists = lib.onSnapshot(lib.collection(db, 'pantries', pantryId, 'lists'), (snapshot) => {
      listsByPantry.set(pantryId, snapshot.docs.map((d) => ({ ...d.data(), id: d.id, pantry: pantryId })));
      update();
    }, fail);
    const stopItems = lib.onSnapshot(lib.collection(db, 'pantries', pantryId, 'items'), (snapshot) => {
      const items = snapshot.docs.map((d) => ({ ...d.data(), id: d.id, pantry: pantryId }));
      itemsByPantry.set(pantryId, items);
      if (!snapshot.metadata.fromCache) retries.delete(pantryId);
      resolveFirst();
      update();
      // Dos personas usaron lo último a la vez: no queda en negativo (ni el total ni una marca).
      for (const item of items) {
        if (snapshot.metadata.hasPendingWrites) break;
        const doc = {};
        if (Number(item.units) < 0) doc.units = 0;
        for (const [key, brand] of Object.entries(item.brands ?? {})) if (Number(brand?.units) < 0) doc[`brands.${key}.units`] = 0;
        if (Object.keys(doc).length) backend?.write([{ type: 'update', pantry: pantryId, item: item.id, doc }]);
      }
    }, fail);
    itemListeners.set(pantryId, () => { stopItems(); stopLists(); });
  };

  const stopPantry = (pantryId) => {
    itemListeners.get(pantryId)?.();
    itemListeners.delete(pantryId);
    itemsByPantry.delete(pantryId);
    listsByPantry.delete(pantryId);
    firstItems.delete(pantryId);
  };

  const profileSaved = new Set(); // alacenas donde ya se actualizó el perfil en esta sesión
  const pantriesQuery = lib.query(lib.collection(db, 'pantries'), lib.where('members', 'array-contains', user.uid));
  const stopPantries = lib.onSnapshot(pantriesQuery, async (snapshot) => {
    const pantries = snapshot.docs.map((d) => ({ ...d.data(), id: d.id }));
    const ids = new Set(pantries.map((p) => p.id));
    for (const id of [...itemListeners.keys()]) if (!ids.has(id)) stopPantry(id);
    for (const id of ids) if (!itemListeners.has(id)) watchItems(id);
    data = { ...data, pantries };
    update();
    // El nombre o la foto de Google cambiaron: se actualiza lo que ven las demás personas (una vez por alacena).
    const outdated = outdatedPeople(pantries, user).filter((id) => !profileSaved.has(id));
    if (outdated.length && !snapshot.metadata.fromCache) {
      outdated.forEach((id) => profileSaved.add(id));
      backend?.write(outdated.map((id) => ({ type: 'update', pantry: id, doc: { [`people.${user.uid}`]: personInfo(user) } })))
        .catch((error) => console.warn('Firestore: no se actualizó el perfil', error));
    }
    await Promise.all(firstItems.values());
    resolveReady();
  }, (error) => {
    console.error('Firestore', error);
    resolveReady();
  });

  const invitesQuery = lib.query(lib.collection(db, 'pantries'), lib.where('invites', 'array-contains', user.email));
  const stopInvites = user.email ? lib.onSnapshot(invitesQuery, (snapshot) => {
    data = { ...data, invitations: snapshot.docs.map((d) => ({ ...d.data(), id: d.id })).filter((p) => !(p.members ?? []).includes(user.uid)) };
    emit();
  }, (error) => console.error('Firestore', error)) : () => {};

  return {
    ready,
    async write(ops) {
      const batch = lib.writeBatch(db);
      for (const { type, pantry, item, list, doc } of ops) {
        const ref = item ? lib.doc(db, 'pantries', pantry, 'items', item)
          : list ? lib.doc(db, 'pantries', pantry, 'lists', list) : lib.doc(db, 'pantries', pantry);
        if (type === 'delete') batch.delete(ref);
        else if (type === 'set') batch.set(ref, toFirestore(doc));
        else batch.update(ref, toFirestore(doc));
      }
      // Sin conexión, la promesa no termina hasta que se sincroniza; el cambio ya se ve por los listeners.
      batch.commit().catch((error) => console.error('Firestore', error));
    },
    stop() {
      stopped = true;
      stopPantries();
      stopInvites();
      for (const id of [...itemListeners.keys()]) stopPantry(id);
    },
  };
}

// ---------- Sesión ----------

let auth = null;
let db = null;

/**
 * Arranca. onUser(user | null) se llama al entrar y al salir: { uid, name, email, demo }. En modo de prueba entra
 * enseguida con un usuario de prueba.
 */
export async function start(onUser) {
  if (demoMode) {
    me = { uid: 'demo', name: 'Modo de prueba', email: 'prueba@lp-gamp.test', demo: true };
    backend = localBackend();
    onUser(me);
    return;
  }
  lib = await import('./vendor/lib.js');
  const app = lib.initializeApp(firebaseConfig);
  auth = lib.initializeAuth(app, {
    persistence: [lib.indexedDBLocalPersistence, lib.browserLocalPersistence],
    ...(isNative() ? {} : { popupRedirectResolver: lib.browserPopupRedirectResolver }),
  });
  db = lib.initializeFirestore(app, { localCache: lib.persistentLocalCache({ tabManager: lib.persistentMultipleTabManager() }) });
  lib.onAuthStateChanged(auth, async (user) => {
    backend?.stop?.();
    backend = null;
    data = empty();
    if (!user) {
      me = null;
      onUser(null);
      return;
    }
    me = { uid: user.uid, name: user.displayName || user.email || 'Sin nombre', email: (user.email ?? '').toLowerCase(), photo: user.photoURL ?? '' };
    backend = firestoreBackend(db, me);
    await backend.ready;
    onUser(me);
  });
}

/** Login con Google: en el celular, el selector de cuentas de Android; en la web, la ventana de Google. */
export async function signIn() {
  if (isNative()) {
    const result = await lib.FirebaseAuthentication.signInWithGoogle();
    const idToken = result?.credential?.idToken;
    if (!idToken) throw new Error('Google no devolvió la cuenta.');
    await lib.signInWithCredential(auth, lib.GoogleAuthProvider.credential(idToken));
  } else {
    await lib.signInWithPopup(auth, new lib.GoogleAuthProvider());
  }
}

// ---------- Datos sin cuenta ----------
// Los de antes del login (o sin configuración), no los del modo de prueba elegido: esos van aparte y nunca se pasan.

// En este dispositivo ya se pasaron (o se dijo que no): no se vuelve a preguntar.
const DEMO_DONE_KEY = 'lp-gamp:datos-de-prueba';

function savedDemoData() {
  try {
    return JSON.parse(localStorage.getItem(NO_ACCOUNT_DATA_KEY));
  } catch {
    return null;
  }
}

/** Si hay que ofrecer pasar a la cuenta los datos del modo de prueba de este dispositivo. */
export function hasDemoDataToImport() {
  return !demoMode && Boolean(me) && !localStorage.getItem(DEMO_DONE_KEY) && hasDemoData(savedDemoData());
}

/** No pasarlos: no se vuelve a preguntar en este dispositivo. Los datos quedan guardados igual. */
export function skipDemoData() {
  localStorage.setItem(DEMO_DONE_KEY, 'no');
}

/**
 * Pasa a la cuenta los datos sin cuenta de este dispositivo. Devuelve enseguida { pantries, items, done }: lo escrito
 * ya se ve (Firestore lo aplica en el caché al momento) y `done` termina cuando el servidor lo guardó. Primero las
 * alacenas (las reglas de los productos miran la alacena ya guardada), después productos y listas. Sin conexión,
 * `done` espera a que vuelva. Si falla, no marca nada: se vuelve a ofrecer y reintentar no duplica (mismos ids).
 * Los datos locales no se borran.
 */
export function importDemoData() {
  const { pantries, children } = demoImport(savedDemoData(), me);
  const commit = (ops) => {
    const commits = [];
    for (let start = 0; start < ops.length; start += 400) {
      const batch = lib.writeBatch(db);
      for (const { pantry, item, list, doc } of ops.slice(start, start + 400)) {
        const ref = item ? lib.doc(db, 'pantries', pantry, 'items', item)
          : list ? lib.doc(db, 'pantries', pantry, 'lists', list) : lib.doc(db, 'pantries', pantry);
        batch.set(ref, doc);
      }
      commits.push(batch.commit());
    }
    return Promise.all(commits);
  };
  const done = commit(pantries)
    .then(() => commit(children))
    .then(() => localStorage.setItem(DEMO_DONE_KEY, 'si'));
  return { pantries: pantries.length, items: children.filter((op) => op.item).length, done };
}

export async function signOutUser() {
  if (demoMode) return;
  if (isNative()) await lib.FirebaseAuthentication.signOut().catch(() => {});
  await lib.signOut(auth);
}

// ---------- Alacenas y personas ----------

const write = (ops) => backend.write(ops);
const strip = ({ id, ...rest }) => rest;
const myInfo = () => personInfo(me);
const itemById = (pantry, id) => data.items.find((i) => i.pantry === pantry && i.id === id);

export async function createPantry(name) {
  const id = newId();
  await write([{
    type: 'set',
    pantry: id,
    doc: { name: cleanName(name) || 'Alacena', owner: me.uid, members: [me.uid], people: { [me.uid]: myInfo() }, invites: [], createdAt: Date.now() },
  }]);
  return id;
}

export function renamePantry(id, name) {
  if (cleanName(name)) return write([{ type: 'update', pantry: id, doc: { name: cleanName(name) } }]);
}

/** Borra la alacena con todo lo que tiene (solo quien la creó). */
export function deletePantry(id) {
  return write([
    ...data.items.filter((i) => i.pantry === id).map((i) => ({ type: 'delete', pantry: id, item: i.id })),
    ...data.lists.filter((l) => l.pantry === id).map((l) => ({ type: 'delete', pantry: id, list: l.id })),
    { type: 'delete', pantry: id },
  ]);
}

/** Invita un mail de Google. Devuelve el mail limpio, o null si no parece un mail. */
export async function invite(pantryId, email) {
  const clean = cleanEmail(email);
  if (!clean) return null;
  await write([{ type: 'update', pantry: pantryId, doc: { invites: union(clean) } }]);
  activity(pantryId, { kind: 'invitacion', email: clean });
  return clean;
}

export function cancelInvite(pantryId, email) {
  return write([{ type: 'update', pantry: pantryId, doc: { invites: remove(email) } }]);
}

/** Saca a alguien de la alacena (quien la creó), o se va uno mismo. */
export async function removeMember(pantryId, uid) {
  const leaving = uid === me.uid;
  const name = data.pantries.find((p) => p.id === pantryId)?.people?.[uid]?.name ?? '';
  // Quien se va avisa antes: después ya no puede leer la alacena (y el servidor no le creería).
  if (leaving) await Promise.race([activity(pantryId, { kind: 'persona', action: 'salio', name }, { now: true }), new Promise((r) => setTimeout(r, 3000))]);
  await write([{ type: 'update', pantry: pantryId, doc: { members: remove(uid), [`people.${uid}`]: drop() } }]);
  if (!leaving) activity(pantryId, { kind: 'persona', action: 'saco', name });
}

export const leavePantry = (pantryId) => removeMember(pantryId, me.uid);

export async function acceptInvite(pantryId) {
  await write([{ type: 'update', pantry: pantryId, doc: { members: union(me.uid), invites: remove(me.email), [`people.${me.uid}`]: myInfo() } }]);
  activity(pantryId, { kind: 'persona', action: 'entro', name: me.name });
}

export function declineInvite(pantryId) {
  return write([{ type: 'update', pantry: pantryId, doc: { invites: remove(me.email) } }]);
}

// ---------- Productos ----------

/**
 * Crea un producto en la alacena. Devuelve su id. `units` es el total; `brands` ({ clave: { name, units, codes } })
 * dice cuántas son de cada marca (el resto, sin marca).
 */
export async function createItem(pantry, { name, category = '', barcodes = [], units = 0, min = DEFAULT_MIN, brands = null, from = null }) {
  const id = newId();
  const codes = [...new Set(barcodes.map(cleanBarcode).filter(Boolean))];
  const doc = { pantry, name: cleanName(name), category, barcodes: codes, units, min, uses: 0, createdAt: Date.now() };
  if (brands && Object.keys(brands).length) doc.brands = brands;
  if (units > 0) {
    const keys = Object.entries(brands ?? {}).filter(([, b]) => b.units > 0).map(([k]) => k);
    doc.log = [logEntry({ at: Date.now(), delta: units, by: me?.uid, brand: keys.length === 1 ? keys[0] : null, from })];
  }
  await write([{ type: 'set', pantry, item: id, doc }]);
  if (units > 0) activity(pantry, changeEvent(null, doc));
  return id;
}

/** Una marca para escribir: { key, name } a partir del nombre, o null si no hay marca. */
export function brandRef(name) {
  const clean = cleanBrand(name);
  return clean && brandKey(clean) ? { key: brandKey(clean), name: clean } : null;
}

export function updateItem(pantry, id, changes) {
  const doc = { ...changes };
  if (doc.name !== undefined) doc.name = cleanName(doc.name) || itemById(pantry, id)?.name || 'Producto';
  return write([{ type: 'update', pantry, item: id, doc }]);
}

/**
 * Un código es de un solo producto en cada alacena: si lo tenía otro, se lo saca. Con `brand` ({ key, name }), el código
 * queda como de esa marca (y deja de ser de otra marca del mismo producto).
 */
export function addBarcode(pantry, id, code, brand = null) {
  const clean = cleanBarcode(code);
  if (!clean) return undefined;
  const ops = data.items
    .filter((i) => i.pantry === pantry && i.id !== id && (i.barcodes ?? []).includes(clean))
    .map((i) => ({ type: 'update', pantry, item: i.id, doc: { barcodes: remove(clean) } }));
  const doc = { barcodes: union(clean) };
  if (brand) {
    const product = itemById(pantry, id);
    const before = brandOfCode(product, clean);
    if (before && before !== brand.key) doc[`brands.${before}.codes`] = remove(clean);
    doc[`brands.${brand.key}.codes`] = union(clean);
    if (!product?.brands?.[brand.key]?.name) doc[`brands.${brand.key}.name`] = brand.name;
  }
  ops.push({ type: 'update', pantry, item: id, doc });
  return write(ops);
}

export function removeBarcode(pantry, id, code) {
  return write([{ type: 'update', pantry, item: id, doc: { barcodes: remove(code) } }]);
}

export function deleteItem(pantry, id) {
  return write([{ type: 'delete', pantry, item: id }]);
}

/** Vuelve a poner un producto como estaba (para "Deshacer"). */
export async function restoreItem(previous) {
  const now = itemById(previous.pantry, previous.id);
  await write([{ type: 'set', pantry: previous.pantry, item: previous.id, doc: strip(previous) }]);
  // "Deshacer" de un − o un +: se avisa la vuelta (y se compensa con lo anterior). De un borrado, nada.
  if (now) activity(previous.pantry, changeEvent(now, previous));
}

/**
 * Suma o resta unidades de una marca (`brand`: { key, name }, o null para lo que no tiene marca). Devuelve el producto
 * anterior (para "Deshacer"), las unidades nuevas y la marca que se tocó ({ key, name } o null), o null si no cambió
 * nada (usar algo que ya está en 0). Al usar una marca que está en 0, sale de lo sin marca o de otra (ver useFrom).
 * Escribe sumas y no el total, así no pisa lo que cargó otra persona a la vez; el total y la marca, juntos.
 */
export async function changeStock(pantry, id, delta, brand = null, from = null) {
  const previous = itemById(pantry, id);
  if (!previous) return null;
  const { key, units, uses, unitsDelta, usesDelta, changed } = changeBrand(previous, delta, brand?.key ?? null);
  if (!changed) return null;
  const doc = { units: inc(unitsDelta), log: logged(unitsDelta, key, from) };
  if (usesDelta) doc.uses = inc(usesDelta);
  let touched = null;
  if (key) {
    doc[`brands.${key}.units`] = inc(unitsDelta);
    const name = previous.brands?.[key]?.name || (key === brand?.key ? brand.name : key);
    if (!previous.brands?.[key]?.name) doc[`brands.${key}.name`] = name;
    touched = { key, name };
  }
  await write([{ type: 'update', pantry, item: id, doc }]);
  activity(pantry, changeEvent(previous, { ...previous, units }));
  return { previous: { ...previous }, next: { ...previous, units, uses }, brand: touched };
}

/** "Se terminó" una marca (null = lo sin marca): descuenta todo lo que había de esa. Devuelve el producto anterior o null. */
export async function finishStock(pantry, id, key = null) {
  const previous = itemById(pantry, id);
  const left = previous ? brandUnits(previous, key) : 0;
  if (!left) return null;
  const doc = { units: inc(-left), uses: inc(1), log: logged(-left, key) };
  if (key) doc[`brands.${key}.units`] = inc(-left);
  await write([{ type: 'update', pantry, item: id, doc }]);
  activity(pantry, changeEvent(previous, { ...previous, units: previous.units - left }));
  return { ...previous };
}

/**
 * Guarda la ficha de un producto: nombre, categoría, mínimo y cuántas hay sin marca (`none`) y de cada marca
 * (`brands`: [{ key, name, units }]); `removed`: claves de marcas que se sacaron (sus unidades pasan a sin marca).
 */
export function saveProduct(pantry, id, { name, category, min, none, brands = [], removed = [] }) {
  const product = itemById(pantry, id);
  const doc = {
    name: cleanName(name) || product?.name || 'Producto',
    category,
    min,
    units: none + brands.reduce((sum, b) => sum + b.units, 0),
  };
  for (const brand of brands) {
    doc[`brands.${brand.key}.name`] = brand.name;
    doc[`brands.${brand.key}.units`] = brand.units;
  }
  for (const key of removed) if (product?.brands?.[key]) doc[`brands.${key}`] = drop();
  return write([{ type: 'update', pantry, item: id, doc }]);
}

/**
 * Junta un producto con otro de la misma alacena (ponerle el nombre de otro): pasan las unidades (`units`, el total) y
 * las marcas (`brands`: [{ key, name, units, codes }], como quedaron en la ficha), y se borra el primero. Los códigos
 * se pasan aparte con addBarcode.
 */
export function mergeItems(pantry, fromId, toId, { units = 0, brands = [] } = {}) {
  const doc = {};
  if (units) doc.units = inc(units);
  // El historial también pasa, así no se pierde cuánto dura.
  const log = itemById(pantry, fromId)?.log;
  if (Array.isArray(log) && log.length) doc.log = union(...log);
  for (const brand of brands) {
    if (brand.units) doc[`brands.${brand.key}.units`] = inc(brand.units);
    doc[`brands.${brand.key}.name`] = brand.name;
    if (brand.codes?.length) doc[`brands.${brand.key}.codes`] = union(...brand.codes);
  }
  return write([
    ...(Object.keys(doc).length ? [{ type: 'update', pantry, item: toId, doc }] : []),
    { type: 'delete', pantry, item: fromId },
  ]);
}

// ---------- Listas del super ----------

/** Arma una lista nueva: lines = [{ name, product, qty }]. Devuelve su id. */
export async function createList(pantry, lines) {
  const id = newId();
  const items = {};
  lines.forEach((line, index) => {
    items[newId()] = { name: cleanName(line.name), product: line.product ?? null, qty: Math.max(1, line.qty | 0), price: null, done: false, order: index };
  });
  await write([{ type: 'set', pantry, list: id, doc: { pantry, createdAt: Date.now(), createdBy: me.uid, status: 'open', items } }]);
  activity(pantry, { kind: 'lista', action: 'empezo' });
  return id;
}

/** Agrega un renglón a una lista. Devuelve su id. */
export async function addListLine(pantry, list, { name, product = null, qty = 1 }) {
  const order = Date.now();
  const id = newId();
  await write([{ type: 'update', pantry, list, doc: { [`items.${id}`]: { name: cleanName(name), product, qty: Math.max(1, qty | 0), price: null, done: false, order } } }]);
  return id;
}

/** Suma (o resta) a la cantidad de un renglón, sin pisar lo que sumó otra persona a la vez. */
export function bumpListLine(pantry, list, line, n) {
  return write([{ type: 'update', pantry, list, doc: { [`items.${line}.qty`]: inc(n) } }]);
}

/** Cambia un renglón: { done, price, qty }. Solo escribe esos campos, así dos personas no se pisan. */
export function updateListLine(pantry, list, line, changes) {
  const doc = {};
  for (const [key, value] of Object.entries(changes)) doc[`items.${line}.${key}`] = value;
  return write([{ type: 'update', pantry, list, doc }]);
}

/** Vuelve a poner un renglón que se sacó, tal como estaba (para "Deshacer"). line = { id, name, product, qty, price, done, order }. */
export function restoreListLine(pantry, list, { id, name, product = null, qty = 1, price = null, done = false, order = Date.now() }) {
  return write([{ type: 'update', pantry, list, doc: { [`items.${id}`]: { name, product, qty, price, done, order } } }]);
}

export function removeListLine(pantry, list, line) {
  return write([{ type: 'update', pantry, list, doc: { [`items.${line}`]: drop() } }]);
}

/** Termina la lista (queda en las anteriores, con su fecha y precios). `added`: si se sumó lo comprado a la alacena. */
export async function finishList(pantry, list, added) {
  await write([{ type: 'update', pantry, list, doc: { status: 'done', finishedAt: Date.now(), added: Boolean(added) } }]);
  activity(pantry, { kind: 'lista', action: 'termino', added: Boolean(added) });
}

export function deleteList(pantry, list) {
  return write([{ type: 'delete', pantry, list }]);
}
