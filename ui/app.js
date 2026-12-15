import * as db from './db.js';
import {
  CATEGORIES, DEFAULT_MIN, cleanBarcode, cleanName, elsewhereProducts, favoritesOf, filterItems, findByBarcode, findSame,
  groupByCategory, isShared, itemsOf, matches, nameFromOpenFoodFacts, normalize, peopleOf, shoppingList, sortPantries,
  statusOf, summaryOf, typeOf,
} from './pantry.js';
import { RELEASES_PAGE, changesOf, installUpdate, isNewer, latestRelease, loadBuildInfo, openUrl } from './updates.js';

const KEYS = {
  pantry: 'lp-gamp:alacena',
  closed: 'lp-gamp:categorias-cerradas',
  newsSeen: 'lp-gamp:novedades-vistas',
  dismissed: 'lp-gamp:aviso-descartado',
};
/** Cada cuánto se busca una versión nueva. */
const UPDATE_EVERY = 6 * 60 * 60 * 1000;
/** Mismo código leído otra vez antes de esto: es la misma lectura, no otra unidad. */
const SAME_CODE_MS = 1800;

const $ = (selector) => document.querySelector(selector);

function load(key) {
  try {
    return JSON.parse(localStorage.getItem(key));
  } catch {
    return null;
  }
}
const save = (key, value) => localStorage.setItem(key, JSON.stringify(value));

/** el('div', { class: 'x', onclick }, 'texto', otroNodo) */
function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs)) {
    if (value === undefined || value === null || value === false) continue;
    if (key.startsWith('on')) node.addEventListener(key.slice(2), value);
    else if (key === 'class') node.className = value;
    else node.setAttribute(key, value === true ? '' : value);
  }
  node.append(...children.flat().filter((c) => c !== null && c !== undefined && c !== false));
  return node;
}

const ICONS = {
  chevron: 'M7 10l5 5 5-5z',
  edit: 'M4 17.2V20h2.8l8.3-8.3-2.8-2.8L4 17.2zm13.7-7.6a1 1 0 0 0 0-1.4l-1.9-1.9a1 1 0 0 0-1.4 0l-1.5 1.5 2.8 2.8 2-2z',
  trash: 'M9 3h6l1 2h4v2H4V5h4l1-2zM6 9h12l-1 11a2 2 0 0 1-2 1.9H9A2 2 0 0 1 7 20L6 9z',
  people: 'M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8zm7.5 0a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7zM9 13c-3.3 0-7 1.6-7 4.5V20h14v-2.5C16 14.6 12.3 13 9 13zm7.5 0c-.6 0-1.3.1-2 .2 1.5 1 2.5 2.4 2.5 4.3V20h5v-2.5c0-2.9-2.9-4.5-5.5-4.5z',
};
function icon(name) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  path.setAttribute('d', ICONS[name]);
  svg.append(path);
  return svg;
}

const leftText = (units) => (units === 1 ? 'queda 1' : units === 0 ? 'sin stock' : `quedan ${units}`);

// ---------- Estado ----------

let user = null;
let data = db.current();
let pantryId = load(KEYS.pantry);
let filter = 'all';
let query = '';
const closed = new Set(load(KEYS.closed) ?? []);
let creatingFirstPantry = false;

const pantries = () => sortPantries(data.pantries);
const pantryById = (id) => data.pantries.find((p) => p.id === id);
const productById = (id) => data.items.find((i) => i.id === id);
const ownerName = (pantry) => pantry.people?.[pantry.owner]?.name || 'Alguien';

function selectPantry(id) {
  pantryId = id;
  save(KEYS.pantry, id);
  render();
}

// ---------- Diálogos y botón "atrás" de Android ----------
// Cada diálogo abierto agrega un paso al historial: "atrás" lo cierra en vez de salir de la app.

const dialogStack = [];
let pendingBacks = 0;
const waitingToOpen = [];

function openDialog(dialog) {
  if (dialog.open) return;
  // Con la cámara prendida la página es transparente: cualquier otra ventana se vería mezclada con la imagen.
  if (dialog.id !== 'move-dialog') stopScan();
  if (pendingBacks > 0) {
    if (!waitingToOpen.includes(dialog)) waitingToOpen.push(dialog);
    return;
  }
  dialog.showModal();
  dialogStack.push(dialog);
  history.pushState({ lpDialog: dialogStack.length }, '');
}

document.querySelectorAll('dialog').forEach((dialog) => {
  dialog.addEventListener('close', () => {
    const index = dialogStack.indexOf(dialog);
    if (index === -1) return;
    dialogStack.splice(index, 1);
    // El aviso estaba dentro de este diálogo: vuelve al de abajo (o a la página) para no perderse.
    if (dialog.contains($('#toast'))) (dialogStack.at(-1) ?? document.body).append($('#toast'));
    pendingBacks += 1;
    history.back();
  });
  dialog.querySelectorAll('[data-close]').forEach((button) => button.addEventListener('click', () => dialog.close()));
});

window.addEventListener('popstate', () => {
  if (pendingBacks > 0) {
    pendingBacks -= 1;
    if (pendingBacks === 0) waitingToOpen.splice(0).forEach(openDialog);
    return;
  }
  const top = dialogStack.pop();
  if (top?.open) top.close();
});

/** Escribir un nombre. Devuelve el texto o null si cancela. */
function askText(title, value = '', { type = 'text', placeholder = '', hint = '' } = {}) {
  return new Promise((resolve) => {
    const dialog = $('#prompt-dialog');
    $('#prompt-title').textContent = title;
    $('#prompt-hint').textContent = hint;
    $('#prompt-input').type = type;
    $('#prompt-input').placeholder = placeholder;
    $('#prompt-input').value = value;
    let answer = null;
    const onSubmit = () => { answer = $('#prompt-input').value.trim() || null; };
    $('#prompt-form').addEventListener('submit', onSubmit, { once: true });
    dialog.addEventListener('close', () => {
      $('#prompt-form').removeEventListener('submit', onSubmit);
      resolve(answer);
    }, { once: true });
    openDialog(dialog);
    $('#prompt-input').focus();
  });
}

/** Confirmar algo que no se puede deshacer. */
function confirmAction(title, text, okLabel) {
  return new Promise((resolve) => {
    const dialog = $('#confirm-dialog');
    $('#confirm-title').textContent = title;
    $('#confirm-text').textContent = text;
    $('#confirm-ok').textContent = okLabel;
    let ok = false;
    $('#confirm-ok').onclick = () => { ok = true; dialog.close(); };
    dialog.addEventListener('close', () => resolve(ok), { once: true });
    openDialog(dialog);
  });
}

// ---------- Aviso con "Deshacer" ----------

let toastTimer = 0;
let undoAction = null;

function showToast(text, undo = null) {
  const toast = $('#toast');
  // Dentro del diálogo de arriba: lo que queda fuera de un diálogo abierto no se puede tocar.
  const top = dialogStack.at(-1);
  (top ?? document.body).append(toast);
  toast.classList.toggle('in-dialog', Boolean(top));
  $('#toast-text').textContent = text;
  undoAction = undo;
  $('#toast-undo').hidden = !undo;
  toast.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(hideToast, 5000);
}

function hideToast() {
  $('#toast').hidden = true;
  undoAction = null;
}

$('#toast-undo').addEventListener('click', async () => {
  const action = undoAction;
  hideToast();
  await action?.();
});

/** Suma o resta una unidad, con aviso y "Deshacer". Devuelve el cambio (o null si no cambió). */
async function change(pantry, productId, delta, { toast = true } = {}) {
  const product = productById(productId);
  const result = await db.changeStock(pantry, productId, delta);
  if (!result) {
    if (toast) showToast(`${product?.name ?? 'Eso'} ya está en 0.`);
    return null;
  }
  if (toast) {
    const sign = delta > 0 ? `+${delta}` : `−${-delta}`;
    showToast(`${product.name} ${sign} · ${leftText(result.next.units)}`, () => db.restoreItem(result.previous));
  }
  return result;
}

// ---------- Inicio ----------

function renderFilters(summary) {
  const options = [
    ['all', 'Todo', summary.total, ''],
    ['low', 'Poco', summary.low + summary.out, 'low'],
    ['out', 'Sin stock', summary.out, 'out'],
  ];
  $('#filters').replaceChildren(...options.map(([value, label, count, kind]) => el('button', {
    type: 'button',
    role: 'radio',
    class: `chip ${kind}`,
    'aria-checked': String(filter === value),
    onclick: () => { filter = value; render(); },
  }, label, el('span', { class: 'n' }, String(count)))));
}

function itemRow(item, pantry) {
  const { product, units, status } = item;
  const sub = status === 'out' ? 'Sin stock' : status === 'low' ? 'Queda poco' : '';
  return el('div', { class: 'row' },
    el('button', { type: 'button', class: 'row-main', onclick: () => openProduct(product.id, pantry) },
      el('span', { class: 'row-name' }, product.name),
      sub ? el('span', { class: `row-sub ${status}` }, sub) : null),
    el('div', { class: 'counter' },
      el('button', { type: 'button', class: 'round', 'aria-label': `Usé ${product.name}`, onclick: () => change(pantry, product.id, -1) }, '−'),
      el('span', { class: `units ${status}` }, String(units)),
      el('button', { type: 'button', class: 'round plus', 'aria-label': `Compré ${product.name}`, onclick: () => change(pantry, product.id, 1) }, '+')));
}

function render() {
  if (!user) return;
  const list = pantries();
  if (!list.length) {
    renderInvitations();
    // La primera vez: una alacena "Casa" para empezar (salvo que tenga invitaciones: puede aceptar una).
    if (!creatingFirstPantry && !data.invitations.length) {
      creatingFirstPantry = true;
      db.createPantry('Casa').then(selectPantry);
    }
    return;
  }
  if (!pantryById(pantryId)) {
    pantryId = list[0].id;
    save(KEYS.pantry, pantryId);
  }
  const pantry = pantryById(pantryId);
  $('#pantry-name').textContent = pantry.name;
  $('#shared-mark').toggleAttribute('hidden', !isShared(pantry));
  renderInvitations();
  document.title = `${pantry.name} · LP Gamp`;

  const items = itemsOf(data, pantryId);
  const summary = summaryOf(items);
  renderFilters(summary);
  const toBuy = summary.low + summary.out;
  $('#shopping-badge').hidden = !toBuy;
  $('#shopping-badge').textContent = String(toBuy);

  const shown = filterItems(items, { query, filter });
  const searching = Boolean(query.trim()) || filter !== 'all';
  const groups = groupByCategory(shown);
  $('#list').replaceChildren(...groups.map(({ category, items: groupItems }) => {
    const isClosed = !searching && closed.has(category);
    const low = groupItems.filter((i) => i.status === 'low').length;
    const out = groupItems.filter((i) => i.status === 'out').length;
    return el('section', { class: `group${isClosed ? ' closed' : ''}` },
      el('button', {
        type: 'button',
        class: 'group-head',
        'aria-expanded': String(!isClosed),
        onclick: () => {
          if (searching) return;
          if (closed.has(category)) closed.delete(category); else closed.add(category);
          save(KEYS.closed, [...closed]);
          render();
        },
      }, icon('chevron'), category, el('span', { class: 'group-count' },
        out ? el('span', { class: 'out' }, `${out} sin stock · `) : null,
        low ? el('span', { class: 'low' }, `${low} poco · `) : null,
        String(groupItems.length))),
      el('div', { class: 'rows' }, groupItems.map((item) => itemRow(item, pantryId))));
  }));

  const empty = $('#empty');
  empty.hidden = shown.length > 0;
  if (!items.length) {
    empty.replaceChildren(el('strong', {}, 'Tu alacena está vacía'), 'Tocá "Compré" para escanear la compra o agregá productos a mano.');
  } else if (!shown.length) {
    empty.replaceChildren(el('strong', {}, query.trim() ? `Nada con "${query.trim()}"` : filter === 'out' ? 'No falta nada' : 'Nada al mínimo'),
      query.trim() ? 'Podés agregarlo como producto nuevo.' : 'Todo tiene stock de sobra.');
  }
  $('#add-product').textContent = query.trim() && !shown.length ? `+ Agregar "${query.trim()}"` : '+ Agregar producto';

  if ($('#move-dialog').open) renderMove();
  if ($('#pantries-dialog').open) renderPantries();
  if ($('#pantry-dialog').open) renderPantry();
  if ($('#shopping-dialog').open) renderShopping();
}

$('#search').addEventListener('input', (event) => { query = event.target.value; render(); });
$('#pantry-button').addEventListener('click', () => { renderPantries(); openDialog($('#pantries-dialog')); });
$('#open-shopping').addEventListener('click', () => { shoppingScope = 'one'; renderShopping(); openDialog($('#shopping-dialog')); });
$('#open-settings').addEventListener('click', () => openDialog($('#settings-dialog')));
$('#open-use').addEventListener('click', () => openMove('use'));
$('#open-buy').addEventListener('click', () => openMove('buy'));
$('#add-product').addEventListener('click', () => newProduct({ pantry: pantryId, name: query.trim(), units: 1 }));

// ---------- Usé / Compré ----------

let moveMode = 'use';
let movePantry = null;
let moveQuery = '';
/** Lo que se cargó con el diálogo abierto: [{ product, delta, note }]. */
let moveLog = [];

function openMove(mode) {
  moveMode = mode;
  movePantry = pantryId;
  moveQuery = '';
  moveLog = [];
  $('#move-search').value = '';
  $('#scan-area').hidden = !scannerAvailable();
  renderMove();
  openDialog($('#move-dialog'));
}

function logMove(productId, delta, note = '') {
  const entry = moveLog.find((e) => e.product === productId);
  if (entry) {
    entry.delta += delta;
    entry.note = note || entry.note;
  } else {
    moveLog.unshift({ product: productId, delta, note });
  }
}

/** Usar o comprar una unidad desde este diálogo. */
async function moveOne(productId) {
  const delta = moveMode === 'use' ? -1 : 1;
  const result = await change(movePantry, productId, delta);
  if (!result) return null;
  const note = moveMode === 'use' && statusOf(result.next.units, result.next.min) !== 'ok'
    ? (result.next.units === 0 ? 'Se terminó: pasó a "Para comprar".' : 'Queda poco: pasó a "Para comprar".')
    : '';
  logMove(productId, delta, note);
  renderMove();
  return result;
}

/** Mantener apretado en "Usé": se terminó (queda en 0). */
async function finishProduct(productId) {
  const previous = productById(productId);
  const units = previous?.units ?? 0;
  if (!units) return;
  await db.updateItem(movePantry, productId, { units: 0, uses: (previous.uses ?? 0) + 1 });
  logMove(productId, -units, 'Se terminó: pasó a "Para comprar".');
  showToast(`${previous.name}: se terminó`, () => db.restoreItem(previous));
  renderMove();
}

function longPress(node, onLong, onTap) {
  let timer = 0;
  let fired = false;
  node.addEventListener('pointerdown', () => {
    fired = false;
    timer = setTimeout(() => { fired = true; navigator.vibrate?.(30); onLong(); }, 550);
  });
  const cancel = () => clearTimeout(timer);
  node.addEventListener('pointerup', cancel);
  node.addEventListener('pointerleave', cancel);
  node.addEventListener('pointercancel', cancel);
  node.addEventListener('contextmenu', (event) => event.preventDefault());
  node.addEventListener('click', () => { if (!fired) onTap(); });
  return node;
}

/** Comprar algo que hasta ahora estaba solo en otra alacena: se copia a esta con 1 unidad. */
async function buyFromElsewhere(other, barcode = null) {
  const barcodes = [...new Set([...(other.barcodes ?? []), ...(barcode ? [barcode] : [])])];
  const id = await db.createItem(movePantry, { name: other.name, category: other.category ?? '', barcodes, units: 1, min: other.min ?? DEFAULT_MIN });
  logMove(id, 1, `Nuevo en ${pantryById(movePantry)?.name}.`);
  renderMove();
  return id;
}

function moveRow(product, units, status) {
  const label = moveMode === 'use' ? '−' : '+';
  const elsewhere = units === undefined;
  const act = () => (elsewhere ? buyFromElsewhere(product) : moveOne(product.id));
  return el('div', { class: 'row' },
    el('button', { type: 'button', class: 'row-main', onclick: act },
      el('span', { class: 'row-name' }, product.name),
      el('span', { class: `row-sub ${status}` }, elsewhere ? `Está en ${pantryById(product.pantry)?.name ?? 'otra alacena'}` : leftText(units))),
    el('button', { type: 'button', class: `round${moveMode === 'buy' ? ' plus' : ''}`, 'aria-label': `${moveMode === 'use' ? 'Usé' : 'Compré'} ${product.name}`, onclick: act }, label));
}

/** Para lo que no tiene código o el escáner no lee: un producto nuevo solo con el nombre. */
function manualButton(name = '') {
  return el('button', {
    type: 'button',
    class: 'button soft manual-add',
    onclick: () => newProduct({ pantry: movePantry, name, units: 1, fromMove: true }),
  }, '+ Agregar a mano, sin código');
}

function renderMove() {
  $('#mode-toggle').querySelectorAll('button').forEach((b) => b.setAttribute('aria-checked', String(b.dataset.mode === moveMode)));
  if (!pantryById(movePantry)) movePantry = pantryId;
  const pantry = pantryById(movePantry);
  const several = data.pantries.length > 1;
  $('#move-pantry').replaceChildren(
    el('span', {}, `${moveMode === 'use' ? 'Sale de' : 'Va a'}: ${pantry?.name ?? ''}`),
    ...(several ? [el('small', {}, 'Cambiar')] : []));
  $('#move-pantry').disabled = !several;

  const items = itemsOf(data, movePantry);
  const results = $('#move-results');
  const text = moveQuery.trim();
  if (text) {
    // Al comprar se puede buscar entre todos los productos (también los de otras alacenas).
    const found = items.filter((i) => matches(i.product, text)).map((i) => moveRow(i.product, i.units, i.status));
    if (moveMode === 'buy') {
      found.push(...elsewhereProducts(data, movePantry).filter((p) => matches(p, text)).map((p) => moveRow(p)));
    }
    const code = cleanBarcode(text);
    const extra = [];
    if (code && /^\d{8,}$/.test(code) && !findByBarcode(data, code, movePantry)) {
      extra.push(el('button', { type: 'button', class: 'row row-main create-row', onclick: () => handleCode(code) }, `Usar el código ${code}`));
    } else if (moveMode === 'buy' && !data.items.some((i) => normalize(i.name) === normalize(text))) {
      extra.push(el('button', { type: 'button', class: 'row row-main create-row', onclick: () => newProduct({ pantry: movePantry, name: text, units: 1, fromMove: true }) }, `+ Agregar "${text}" como producto nuevo`));
    }
    results.replaceChildren(found.length || extra.length
      ? el('div', { class: 'rows card flat' }, found.slice(0, 30), extra)
      : el('p', { class: 'hint' }, `No hay nada con "${text}" en esta alacena.`));
  } else if (moveMode === 'use') {
    const favorites = favoritesOf(items, 9);
    results.replaceChildren(
      el('h3', { class: 'section-title' }, 'Lo que más usás'),
      favorites.length
        ? el('div', { class: 'favorites' }, favorites.map(({ product, units, status }) => longPress(
          el('button', { type: 'button', class: 'favorite' },
            el('span', { class: 'letter', 'aria-hidden': 'true' }, product.name[0]),
            el('span', { class: 'name' }, product.name),
            el('span', { class: `left ${status}` }, leftText(units))),
          () => finishProduct(product.id),
          () => moveOne(product.id))))
        : el('p', { class: 'hint' }, 'Acá van a aparecer las cosas que más usás. Mientras, buscalas o escaneá el paquete.'),
      favorites.length ? el('p', { class: 'hint' }, 'Un toque descuenta 1. Mantener apretado: se terminó.') : null);
  } else {
    const missing = items.filter((i) => i.status !== 'ok');
    results.replaceChildren(
      el('h3', { class: 'section-title' }, 'Lo que faltaba'),
      missing.length
        ? el('div', { class: 'rows card flat' }, missing.map((i) => moveRow(i.product, i.units, i.status)))
        : el('p', { class: 'hint' }, 'No faltaba nada. Escaneá o buscá lo que compraste.'),
      manualButton());
  }

  $('#move-log-wrap').hidden = !moveLog.length;
  $('#move-log').replaceChildren(...moveLog.map(({ product, delta, note }) => el('div', { class: 'row' },
    el('div', { class: 'row-main' },
      el('span', { class: 'row-name' }, productById(product)?.name ?? '—'),
      note ? el('span', { class: 'log-note' }, note) : null),
    el('span', { class: `log-delta ${delta < 0 ? 'minus' : 'plus'}` }, delta < 0 ? `−${-delta}` : `+${delta}`))));
}

$('#mode-toggle').addEventListener('click', (event) => {
  const mode = event.target.closest('button')?.dataset.mode;
  if (mode && mode !== moveMode) {
    moveMode = mode;
    renderMove();
  }
});
$('#move-pantry').addEventListener('click', () => {
  const list = pantries();
  const index = list.findIndex((p) => p.id === movePantry);
  movePantry = list[(index + 1) % list.length].id;
  renderMove();
});
$('#move-search').addEventListener('input', (event) => { moveQuery = event.target.value; renderMove(); });
$('#move-dialog').addEventListener('close', () => {
  stopScan();
  if (movePantry !== pantryId && moveLog.length) selectPantry(movePantry);
});

// ---------- Escáner ----------

let lib = null;
let scanning = false;
let lastCode = { code: '', at: 0 };

const scannerAvailable = () => db.isNative();

function setScanHint(text) {
  $('#scan-hint').hidden = !text;
  $('#scan-hint').textContent = text ?? '';
}

async function startScan() {
  if (scanning) return;
  try {
    lib ??= await import('./vendor/lib.js');
    const { camera } = await lib.BarcodeScanner.requestPermissions();
    if (camera !== 'granted' && camera !== 'limited') {
      showToast('Sin permiso para la cámara. Activalo en los ajustes de Android.');
      return;
    }
    await lib.BarcodeScanner.removeAllListeners();
    await lib.BarcodeScanner.addListener('barcodesScanned', ({ barcodes }) => {
      for (const barcode of barcodes ?? []) onScanned(barcode.rawValue);
    });
    document.documentElement.classList.add('scanning');
    scanning = true;
    $('#scan-start').hidden = true;
    setScanHint('Apuntá al código. ¿No lo lee? Escribí el nombre abajo.');
    const F = lib.BarcodeFormat;
    await lib.BarcodeScanner.startScan({ formats: [F.Ean13, F.Ean8, F.UpcA, F.UpcE, F.Code128, F.Code39, F.Itf] });
  } catch (error) {
    stopScan();
    showToast(`No se pudo abrir la cámara: ${error.message ?? error}`);
  }
}

async function stopScan() {
  if (!scanning) return;
  scanning = false;
  document.documentElement.classList.remove('scanning');
  $('#scan-start').hidden = false;
  setScanHint('');
  try {
    await lib.BarcodeScanner.removeAllListeners();
    await lib.BarcodeScanner.stopScan();
  } catch { /* ya estaba parado */ }
}

function onScanned(raw) {
  const code = cleanBarcode(raw);
  if (!code) return;
  const now = Date.now();
  if (lookingUp) return;
  if (code === lastCode.code && now - lastCode.at < SAME_CODE_MS) {
    lastCode.at = now;
    return;
  }
  lastCode = { code, at: now };
  handleCode(code);
}

$('#scan-start').addEventListener('click', startScan);
document.addEventListener('visibilitychange', () => { if (document.visibilityState !== 'visible') stopScan(); });

/** Mientras se averigua qué es un código nuevo no se leen otros. */
let lookingUp = false;

/** Un código nuevo de algo que ya está en la alacena (otra marca): se guarda en ese producto y se usa o compra. */
async function moveSame(product, code) {
  await db.addBarcode(movePantry, product.id, code);
  const result = await moveOne(product.id);
  setScanHint(result ? `${product.name} ${moveMode === 'use' ? '−1' : '+1'}` : `${product.name} ya está en 0`);
  navigator.vibrate?.(40);
}

/**
 * Un código leído o escrito: si se conoce, usa o compra una unidad. Si no, averigua qué es: si ya hay de eso en la
 * alacena (de cualquier marca) lo suma ahí; si no, pregunta.
 */
async function handleCode(code) {
  const product = findByBarcode(data, code, movePantry);
  if (product) {
    const result = await moveOne(product.id);
    setScanHint(result ? `${product.name} ${moveMode === 'use' ? '−1' : '+1'}` : `${product.name} ya está en 0`);
    navigator.vibrate?.(40);
    return;
  }
  // Lo conoce otra alacena: al comprar, se suma a esta; al usar, no hay de dónde descontar.
  const other = findByBarcode(data, code, movePantry, { anywhere: true });
  if (other) {
    const same = findSame(data, other.name, movePantry);
    if (same) {
      await moveSame(same, code);
    } else if (moveMode === 'buy') {
      await buyFromElsewhere(other);
      setScanHint(`${other.name} +1`);
      navigator.vibrate?.(40);
    } else {
      setScanHint(`${other.name} no está en ${pantryById(movePantry)?.name}`);
      showToast(`${other.name} no está en ${pantryById(movePantry)?.name}.`);
    }
    return;
  }
  if (lookingUp) return;
  const [mode, pantry] = [moveMode, movePantry];
  let found = null;
  lookingUp = true;
  setScanHint('Buscando qué es…');
  if (!scanning) showToast('Buscando qué es…');
  try {
    found = await lookupName(code);
  } finally {
    lookingUp = false;
    lastCode = { code, at: Date.now() };
  }
  // Se cerró o se cambió algo mientras buscaba: no se carga nada.
  if (!$('#move-dialog').open || mode !== moveMode || pantry !== movePantry) {
    if (scanning) setScanHint('Apuntá al código. ¿No lo lee? Escribí el nombre abajo.');
    return;
  }
  moveQuery = '';
  $('#move-search').value = '';
  const same = found && findSame(data, found, movePantry);
  if (same) {
    await moveSame(same, code);
    return;
  }
  await stopScan();
  if (moveMode === 'buy') {
    const type = found && typeOf(found);
    newProduct({ pantry: movePantry, name: type?.name ?? found ?? '', category: type?.category ?? '', barcode: code, units: 1, fromMove: true });
  } else {
    pickProductFor(code);
  }
}

/** Nombre del producto según Open Food Facts, o null. */
async function lookupName(code) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 6000);
  try {
    const fields = 'product_name,product_name_es,generic_name,generic_name_es,brands,quantity';
    const response = await fetch(`https://world.openfoodfacts.org/api/v2/product/${encodeURIComponent(code)}.json?fields=${fields}`, { signal: controller.signal });
    return response.ok ? nameFromOpenFoodFacts(await response.json()) : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/** Código desconocido al usar algo: elegir de qué producto es, guardarlo y descontar. */
function pickProductFor(code) {
  $('#pick-text').textContent = `No conozco el código ${code}. Elegí qué producto es y lo voy a reconocer la próxima vez.`;
  $('#pick-search').value = '';
  const renderPick = () => {
    const text = $('#pick-search').value;
    const items = itemsOf(data, movePantry).filter((i) => matches(i.product, text));
    $('#pick-results').replaceChildren(...items.slice(0, 40).map(({ product, units }) => el('div', { class: 'row' },
      el('button', {
        type: 'button',
        class: 'row-main',
        onclick: async () => {
          await db.addBarcode(movePantry, product.id, code);
          $('#pick-dialog').close();
          moveOne(product.id);
        },
      }, el('span', { class: 'row-name' }, product.name), el('span', { class: 'row-sub' }, leftText(units))))));
    if (!items.length) $('#pick-results').replaceChildren(el('p', { class: 'hint', style: undefined }, 'No hay productos con ese nombre en esta alacena.'));
  };
  $('#pick-search').oninput = renderPick;
  renderPick();
  openDialog($('#pick-dialog'));
}

// ---------- Ficha de producto ----------

let editing = null; // { productId | null, pantry, barcode, fromMove, units, min, category }

function renderProductForm() {
  $('#product-units').textContent = String(editing.units);
  $('#product-min').textContent = String(editing.min);
  $('#product-categories').replaceChildren(...CATEGORIES.map((category) => el('button', {
    type: 'button',
    role: 'radio',
    class: 'chip',
    'aria-checked': String(editing.category === category),
    onclick: () => { editing.category = editing.category === category ? '' : category; renderProductForm(); },
  }, category)));
  const product = editing.productId ? productById(editing.productId) : null;
  const codes = product ? product.barcodes ?? [] : editing.barcode ? [editing.barcode] : [];
  $('#product-codes-field').hidden = !codes.length;
  $('#product-codes').replaceChildren(...codes.map((code) => el('span', { class: 'code' }, code,
    product ? el('button', { type: 'button', 'aria-label': `Quitar el código ${code}`, onclick: async () => { await db.removeBarcode(product.pantry, product.id, code); renderProductForm(); } }, '✕') : null)));
}

function openProduct(productId, pantry) {
  const product = productById(productId);
  editing = { productId, pantry, units: product.units ?? 0, min: product.min ?? DEFAULT_MIN, category: product.category ?? '' };
  $('#product-dialog h2').textContent = 'Producto';
  $('#product-name').value = product.name;
  $('#product-pantry-hint').textContent = `En ${pantryById(pantry)?.name ?? ''}.`;
  $('#product-error').textContent = '';
  $('#product-danger').hidden = false;
  renderProductForm();
  openDialog($('#product-dialog'));
}

function newProduct({ pantry, name = '', category = '', barcode = null, units = 1, fromMove = false }) {
  editing = { productId: null, pantry, barcode, fromMove, units, min: DEFAULT_MIN, category };
  $('#product-dialog h2').textContent = 'Producto nuevo';
  $('#product-name').value = name;
  $('#product-name').placeholder = 'Yerba 1 kg';
  $('#product-pantry-hint').textContent = `En ${pantryById(pantry)?.name ?? ''}.`;
  $('#product-error').textContent = '';
  $('#product-danger').hidden = true;
  renderProductForm();
  openDialog($('#product-dialog'));
  if (!name) $('#product-name').focus();
}

$('#product-dialog').querySelectorAll('.stepper').forEach((stepper) => {
  stepper.addEventListener('click', (event) => {
    const step = Number(event.target.closest('button')?.dataset.step);
    if (!step) return;
    const field = stepper.dataset.field;
    editing[field] = Math.max(0, Math.min(999, editing[field] + step));
    renderProductForm();
  });
});

$('#product-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const name = $('#product-name').value.trim();
  if (!name) {
    $('#product-error').textContent = 'Escribí el nombre.';
    return;
  }
  const current = editing;
  // Sin categoría elegida, la del tipo de producto ("Lavandina" → Limpieza).
  if (!current.productId && !current.category) current.category = typeOf(name)?.category ?? '';
  if (current.productId) {
    // Ponerle el nombre de otro producto de la alacena los une: unidades y códigos juntos.
    const twin = data.items.find((i) => i.pantry === current.pantry && i.id !== current.productId && normalize(i.name) === normalize(name));
    if (twin) {
      for (const code of productById(current.productId).barcodes ?? []) await db.addBarcode(current.pantry, twin.id, code);
      if (current.units) await db.changeStock(current.pantry, twin.id, current.units);
      await db.deleteItem(current.pantry, current.productId);
      $('#product-dialog').close();
      showToast(`Quedaron juntos en ${twin.name}`);
      if ($('#move-dialog').open) renderMove();
      return;
    }
    await db.updateItem(current.pantry, current.productId, { name, category: current.category, units: current.units, min: current.min });
  } else {
    // Con código, otra marca de algo que ya está suma ahí; escrito a mano, solo si se llama igual.
    const same = findSame(data, name, current.pantry);
    if (same && (current.barcode || normalize(same.name) === normalize(name))) {
      if (current.barcode) await db.addBarcode(current.pantry, same.id, current.barcode);
      if (current.units) await db.changeStock(current.pantry, same.id, current.units);
      if (current.fromMove) {
        if (current.units) logMove(same.id, current.units);
        moveQuery = '';
        $('#move-search').value = '';
      }
      $('#product-dialog').close();
      showToast(`${same.name}: +${current.units}`);
      if ($('#move-dialog').open) renderMove();
      return;
    }
    const barcodes = current.barcode ? [current.barcode] : [];
    const id = await db.createItem(current.pantry, { name, category: current.category, barcodes, units: current.units, min: current.min });
    if (current.fromMove) {
      if (current.units) logMove(id, current.units);
      moveQuery = '';
      $('#move-search').value = '';
    }
  }
  $('#product-dialog').close();
  if (!current.productId) showToast(`${cleanName(name)}: agregado`);
  if ($('#move-dialog').open) renderMove();
});

$('#product-delete').addEventListener('click', async () => {
  const previous = { ...productById(editing.productId) };
  await db.deleteItem(previous.pantry, previous.id);
  $('#product-dialog').close();
  showToast(`${previous.name}: borrado de ${pantryById(previous.pantry)?.name}`, () => db.restoreItem(previous));
});

// ---------- Alacenas ----------

function sharedText(pantry) {
  const others = peopleOf(pantry, user.uid).filter((p) => !p.me).map((p) => p.name.split(' ')[0]);
  if (others.length) return `Con ${others.join(', ')}`;
  return pantry.invites?.length ? 'Invitación pendiente' : '';
}

function renderPantries() {
  const list = pantries();
  $('#pantries-invitations').replaceChildren(...invitationCards());
  $('#pantries-list').replaceChildren(...list.map((pantry) => {
    const summary = summaryOf(itemsOf(data, pantry.id));
    const toBuy = summary.low + summary.out;
    const shared = sharedText(pantry);
    return el('div', { class: `pantry${pantry.id === pantryId ? ' selected' : ''}` },
      el('button', { type: 'button', class: 'pantry-main', onclick: () => { selectPantry(pantry.id); $('#pantries-dialog').close(); } },
        el('strong', {}, pantry.name),
        el('span', {}, `${summary.total} ${summary.total === 1 ? 'producto' : 'productos'} · `,
          toBuy ? el('span', { class: 'low' }, `${toBuy} para comprar`) : el('span', { class: 'ok' }, 'todo bien')),
        shared ? el('span', { class: 'shared' }, icon('people'), shared) : null),
      el('button', { type: 'button', class: 'icon-button', 'aria-label': `Personas y ajustes de ${pantry.name}`, onclick: () => openPantry(pantry.id) }, icon('people')));
  }));
}

$('#new-pantry').addEventListener('click', async () => {
  const name = await askText('Nueva alacena');
  if (!name) return;
  const id = await db.createPantry(name);
  selectPantry(id);
  $('#pantries-dialog').close();
});

// ---------- Una alacena: nombre, personas e invitaciones ----------

let shownPantry = null;

function openPantry(id) {
  shownPantry = id;
  renderPantry();
  openDialog($('#pantry-dialog'));
}

function renderPantry() {
  const pantry = pantryById(shownPantry);
  if (!pantry) {
    $('#pantry-dialog').close();
    return;
  }
  const mine = pantry.owner === user.uid;
  $('#pantry-title').textContent = pantry.name;
  $('#pantry-people').replaceChildren(...peopleOf(pantry, user.uid).map((person) => el('div', { class: 'row' },
    el('div', { class: 'avatar', 'aria-hidden': 'true' }, person.name[0].toUpperCase()),
    el('div', { class: 'row-main' },
      el('span', { class: 'row-name' }, person.me ? `${person.name} (vos)` : person.name),
      el('span', { class: 'row-sub' }, [person.owner ? 'La creó' : '', person.email].filter(Boolean).join(' · '))),
    mine && !person.me ? el('button', {
      type: 'button', class: 'button small', onclick: async () => {
        const ok = await confirmAction(`¿Sacar a ${person.name}?`, `Deja de ver ${pantry.name}. Podés volver a invitarla cuando quieras.`, 'Sacar');
        if (ok) db.removeMember(pantry.id, person.uid);
      },
    }, 'Sacar') : null)),
  ...(pantry.invites ?? []).map((email) => el('div', { class: 'row' },
    el('div', { class: 'avatar pending', 'aria-hidden': 'true' }, '?'),
    el('div', { class: 'row-main' },
      el('span', { class: 'row-name' }, email),
      el('span', { class: 'row-sub low' }, 'Invitación pendiente')),
    el('button', { type: 'button', class: 'button small', onclick: () => db.cancelInvite(pantry.id, email) }, 'Cancelar'))));
  $('#pantry-leave').hidden = mine;
  $('#pantry-delete').hidden = !mine;
  $('#pantry-demo').hidden = !user.demo;
}

$('#pantry-rename').addEventListener('click', async () => {
  const pantry = pantryById(shownPantry);
  const name = await askText('Nombre de la alacena', pantry.name);
  if (name) db.renamePantry(pantry.id, name);
});

$('#pantry-invite').addEventListener('click', async () => {
  const pantry = pantryById(shownPantry);
  const email = await askText(`Invitar a ${pantry.name}`, '', { type: 'email', placeholder: 'mail de Google', hint: 'Va a ver esta alacena cuando entre a LP Gamp con esa cuenta de Google y acepte.' });
  if (!email) return;
  const clean = await db.invite(pantry.id, email);
  if (!clean) {
    showToast('Ese mail no parece válido.');
    return;
  }
  const link = 'https://mmunozpatino.github.io/lp-gamp/';
  const text = `Te invité a "${pantry.name}" en LP Gamp. Entrá con tu cuenta de Google (${clean}) desde ${link} o desde la app.`;
  try {
    if (navigator.share) await navigator.share({ title: 'LP Gamp', text });
    else {
      await navigator.clipboard.writeText(text);
      showToast('Invitación lista: el mensaje quedó copiado para mandárselo.');
    }
  } catch { /* no quiso compartir: la invitación igual quedó */ }
});

$('#pantry-leave').addEventListener('click', async () => {
  const pantry = pantryById(shownPantry);
  const ok = await confirmAction(`¿Salir de ${pantry.name}?`, `Dejás de verla. ${ownerName(pantry)} puede volver a invitarte.`, 'Salir');
  if (!ok) return;
  $('#pantry-dialog').close();
  await db.leavePantry(pantry.id);
});

$('#pantry-delete').addEventListener('click', async () => {
  const pantry = pantryById(shownPantry);
  const total = itemsOf(data, pantry.id).length;
  const others = (pantry.members?.length ?? 1) - 1;
  const ok = await confirmAction(`¿Borrar ${pantry.name}?`,
    `Se borran sus ${total} ${total === 1 ? 'producto' : 'productos'}${others ? ` y deja de verla quien la comparte con vos` : ''}. No se puede deshacer.`, 'Borrar');
  if (!ok) return;
  $('#pantry-dialog').close();
  await db.deletePantry(pantry.id);
});

// ---------- Invitaciones recibidas ----------

function invitationCards() {
  return data.invitations.map((pantry) => el('div', { class: 'invitation' },
    el('div', {},
      el('strong', {}, `${ownerName(pantry)} te invitó a "${pantry.name}"`),
      el('span', { class: 'hint' }, 'Lo que cargue cualquiera lo ven quienes la comparten.')),
    el('div', { class: 'button-row' },
      el('button', { type: 'button', class: 'button small', onclick: () => db.declineInvite(pantry.id) }, 'Rechazar'),
      el('button', {
        type: 'button', class: 'button small primary', onclick: async () => {
          await db.acceptInvite(pantry.id);
          selectPantry(pantry.id);
          showToast(`Ya estás en ${pantry.name}.`);
        },
      }, 'Aceptar'))));
}

function renderInvitations() {
  $('#invitations').replaceChildren(...invitationCards());
}

// ---------- Para comprar ----------

let shoppingScope = 'one';

function renderShopping() {
  const pantry = pantryById(pantryId);
  const scope = $('#shopping-scope');
  scope.hidden = data.pantries.length < 2;
  scope.querySelector('[data-scope="one"]').textContent = pantry?.name ?? '';
  scope.querySelectorAll('button').forEach((b) => b.setAttribute('aria-checked', String(b.dataset.scope === shoppingScope)));
  const groups = shoppingList(data, shoppingScope === 'one' ? pantryId : null);
  if (!groups.length) {
    $('#shopping-list').replaceChildren(el('div', { class: 'empty' }, el('strong', {}, 'No falta nada'), 'Cuando algo llegue al mínimo, aparece acá.'));
    return;
  }
  $('#shopping-list').replaceChildren(...groups.map(({ pantry: group, items }) => el('section', { class: 'shopping-group' },
    shoppingScope === 'all' ? el('h3', { class: 'section-title' }, group.name) : null,
    el('div', { class: 'rows card flat' }, items.map(({ product, units, status }) => el('div', { class: 'row' },
      el('div', { class: 'row-main' },
        el('span', { class: 'row-name' }, product.name),
        el('span', { class: `row-sub ${status}` }, leftText(units))),
      el('button', { type: 'button', class: 'round plus', 'aria-label': `Compré ${product.name}`, onclick: () => change(group.id, product.id, 1) }, '+')))))));
}

$('#shopping-scope').addEventListener('click', (event) => {
  const value = event.target.closest('button')?.dataset.scope;
  if (value) { shoppingScope = value; renderShopping(); }
});

// ---------- Cuenta ----------

function showView(name) {
  $('#loading-view').hidden = name !== 'loading';
  $('#login-view').hidden = name !== 'login';
  $('#app-view').hidden = name !== 'app';
}

$('#sign-in').addEventListener('click', async () => {
  $('#sign-in-error').textContent = '';
  $('#sign-in').disabled = true;
  try {
    await db.signIn();
  } catch (error) {
    const text = String(error?.message ?? error);
    if (!/cancel|closed/i.test(text)) $('#sign-in-error').textContent = `No se pudo entrar: ${text}`;
  } finally {
    $('#sign-in').disabled = false;
  }
});

$('#sign-out').addEventListener('click', async () => {
  const ok = await confirmAction('¿Cerrar sesión?', 'Tus alacenas quedan guardadas en tu cuenta de Google.', 'Cerrar sesión');
  if (!ok) return;
  $('#settings-dialog').close();
  await db.signOutUser();
});

// ---------- Versiones y actualizaciones ----------

let buildInfo = null;
let availableTag = null;
let lastUpdateCheck = 0;

const versionOf = (tag) => String(tag).replace(/^v/, '');

function changeList(changes) {
  if (!changes.length) return [el('p', { class: 'hint' }, 'Sin cambios que contar en esta versión.')];
  return changes.map(({ title, body }) => el('div', { class: 'change' }, el('strong', {}, title), body ? el('p', {}, body) : null));
}

function setUpdateStatus(text, isError = false) {
  const node = $('#update-status');
  node.textContent = text ?? '';
  node.classList.toggle('error', isError);
}

async function checkUpdates({ manual = false } = {}) {
  if (!db.isNative()) {
    if (manual) setUpdateStatus('En la web siempre tenés la última versión.');
    return;
  }
  if (!buildInfo) {
    if (manual) setUpdateStatus('Esta es una versión de desarrollo: no busca actualizaciones.');
    return;
  }
  lastUpdateCheck = Date.now();
  if (manual) setUpdateStatus('Buscando…');
  try {
    const { tag, notes } = await latestRelease();
    if (isNewer(tag, buildInfo.version)) {
      availableTag = tag;
      $('#install-update').hidden = false;
      setUpdateStatus(`Hay una versión nueva: ${versionOf(tag)}.`);
      if (manual || load(KEYS.dismissed) !== tag) showUpdateDialog(tag, notes);
    } else {
      availableTag = null;
      $('#install-update').hidden = true;
      setUpdateStatus(manual ? 'Tenés la última versión.' : '');
    }
  } catch (error) {
    if (manual) setUpdateStatus(error.message || 'No se pudo consultar GitHub. Revisá la conexión.', true);
  }
}

function showUpdateDialog(tag, notes) {
  if ($('#news-dialog').open) {
    $('#news-dialog').addEventListener('close', () => showUpdateDialog(tag, notes), { once: true });
    return;
  }
  $('#update-dialog-text').textContent = `Versión ${versionOf(tag)} (tenés la ${buildInfo.version}).`;
  $('#update-dialog-notes').replaceChildren();
  $('#update-dialog-progress').textContent = '';
  $('#update-dialog-install').disabled = false;
  openDialog($('#update-dialog'));
  if (notes) {
    $('#update-dialog-notes').replaceChildren(el('div', { class: 'change' }, el('p', {}, notes.replace(/^- /gm, '• ').replace(/^ {2}/gm, ''))));
  }
}

$('#update-dialog').addEventListener('close', () => {
  if (availableTag) save(KEYS.dismissed, availableTag);
});

async function startInstall(statusNode, button) {
  button.disabled = true;
  statusNode.classList?.remove('error');
  statusNode.textContent = 'Preparando…';
  try {
    await installUpdate((progress) => {
      if (progress?.state === 'progress' && progress.total > 0) {
        statusNode.textContent = `Bajando… ${Math.round((progress.received / progress.total) * 100)}%`;
      } else if (progress?.state === 'permission') {
        statusNode.textContent = 'Permití que LP Gamp instale apps y después tocá "Actualizar ahora" de nuevo.';
      } else if (progress?.state === 'installing') {
        statusNode.textContent = 'Abriendo el instalador de Android…';
      }
    });
  } catch (error) {
    statusNode.textContent = `${error.message} Podés bajarla a mano desde GitHub.`;
    statusNode.classList?.add('error');
  } finally {
    button.disabled = false;
  }
}

$('#update-dialog-install').addEventListener('click', () => startInstall($('#update-dialog-progress'), $('#update-dialog-install')));
$('#install-update').addEventListener('click', () => startInstall($('#update-status'), $('#install-update')));
$('#check-updates').addEventListener('click', () => checkUpdates({ manual: true }));

/** Novedades: solo las de la versión instalada, con el enlace a las anteriores en GitHub. */
async function setupNews() {
  const olderButton = el('button', { class: 'button', type: 'button', onclick: () => openUrl(RELEASES_PAGE) }, 'Ver versiones anteriores en GitHub');
  if (!buildInfo) {
    $('#version-text').textContent = 'Versión de desarrollo.';
    $('#settings-news').replaceChildren();
    return;
  }
  $('#version-text').textContent = `Versión ${buildInfo.version}.`;
  const changes = await changesOf(buildInfo.version);
  $('#settings-news').replaceChildren(
    el('h3', {}, `Novedades de la ${buildInfo.version}`),
    ...changeList(changes),
    el('div', { class: 'button-row' }, olderButton),
  );
  const seen = load(KEYS.newsSeen);
  if ((!seen || isNewer(buildInfo.version, seen)) && changes.length && db.isNative()) {
    $('#news-dialog-body').replaceChildren(el('p', { class: 'hint' }, `Versión ${buildInfo.version}`), ...changeList(changes));
    $('#news-dialog').addEventListener('close', () => save(KEYS.newsSeen, buildInfo.version), { once: true });
    openDialog($('#news-dialog'));
  } else if (!seen || !db.isNative()) {
    save(KEYS.newsSeen, buildInfo.version);
  }
}

// ---------- Arranque ----------

db.subscribe((next) => {
  data = next;
  render();
});

let appStarted = false;

db.start((signedIn) => {
  user = signedIn;
  data = db.current();
  if (!user) {
    showView('login');
    return;
  }
  $('#account-name').textContent = user.name;
  $('#account-email').textContent = user.demo ? 'Los datos quedan solo en este dispositivo.' : user.email;
  $('#sign-out').hidden = Boolean(user.demo);
  $('#demo-banner').hidden = !user.demo;
  showView('app');
  render();
  if (!appStarted) {
    appStarted = true;
    (async () => {
      buildInfo = await loadBuildInfo();
      await setupNews();
      checkUpdates();
      setInterval(() => checkUpdates(), UPDATE_EVERY);
    })();
  }
}).catch((error) => {
  showView('login');
  $('#sign-in-error').textContent = `No se pudo arrancar: ${error.message ?? error}`;
});

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && buildInfo && Date.now() - lastUpdateCheck > UPDATE_EVERY) checkUpdates();
});
