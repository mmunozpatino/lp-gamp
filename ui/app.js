import * as db from './db.js';
import {
  CATEGORIES, DEFAULT_MIN, checkInvite, cleanBarcode, cleanName, elsewhereProducts, favoritesOf, filterItems, findByBarcode, findSame,
  formatDay, formatMoney, formatTime, groupByCategory, inviteMessage, isShared, itemsOf, lastPrice, lineCost, listLines, listSuggestions,
  listSummary, matches, nameFromOpenFoodFacts, normalize, openList, parsePrice, pastLists, peopleOf, sortPantries,
  statusOf, summaryOf, typeOf, deletePantryWarning, pantryActions, NO_BRAND, brandFromOpenFoodFacts, brandKey, brandName,
  brandOfCode, brandsOf, cleanBrand, hasBrands, useChoices, addToListPlan, listCandidates, listLineOf, listedProducts,
  daysText, durationStats, logOf, logText, historyDays, FROM_TEXT,
} from './pantry.js';
import { NOTIFY_TYPES } from './notify.js';
import * as push from './push.js';
import { RELEASES_PAGE, changesOf, installUpdate, isNewer, latestRelease, loadBuildInfo, megabytes, openUrl, parseReleaseNotes } from './updates.js';

const KEYS = {
  // La alacena elegida, aparte en el modo de prueba: al salir se vuelve a la que se tenía en la cuenta.
  pantry: db.testModeChosen ? 'lp-gamp:alacena-prueba' : 'lp-gamp:alacena',
  closed: 'lp-gamp:categorias-cerradas',
  newsSeen: 'lp-gamp:novedades-vistas',
  dismissed: 'lp-gamp:aviso-descartado',
  theme: 'lp-gamp:tema',
};
/** Cada cuánto se busca una versión nueva. */
const UPDATE_EVERY = 6 * 60 * 60 * 1000;
/** Al volver a la app (Android la deja abierta detrás) se busca de nuevo, pero no más seguido que esto. */
const UPDATE_ON_RETURN = 2 * 60 * 1000;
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
    // El atributo style lo bloquea la política de seguridad de la página; por JS sí se puede.
    else if (key === 'style') node.style.cssText = value;
    else node.setAttribute(key, value === true ? '' : value);
  }
  node.append(...children.flat().filter((c) => c !== null && c !== undefined && c !== false));
  return node;
}

// Íconos de trazo (como en el diseño): cada uno, uno o más caminos.
const ICONS = {
  chevron: 'M6 9l6 6 6-6',
  next: 'M9 6l6 6-6 6',
  back: 'M15 6l-6 6 6 6',
  check: 'M5 12l5 5 9-10',
  plus: 'M12 5v14M5 12h14',
  list: 'M9 6h11M9 12h11M9 18h11M4 6l1 1 2-2M4 12l1 1 2-2M4 18l1 1 2-2',
  addPerson: 'M15 20v-1.5a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4V20M8.5 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7zM19 8v6M16 11h6',
  people: 'M16 20v-1.5a4 4 0 0 0-4-4H7a4 4 0 0 0-4 4V20M9.5 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7zM21 20v-1.5a4 4 0 0 0-3-3.9M15.5 4.1a3.5 3.5 0 0 1 0 6.8',
  share: 'M12 15V3M8 7l4-4 4 4M5 12v7a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-7',
  cart: 'M3 4h2.5l2.2 11h10.1L20 8H6.6M10 20h.01M17 20h.01',
  trash: 'M4 7h16M10 11v6M14 11v6M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12M9 7V4h6v3',
};
function icon(name) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('class', 'si');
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
/** Los productos ampliados en la Alacena (con el detalle por marca). */
const expanded = new Set();
/** Los productos de la alacena elegida que están en la lista en curso: id -> renglón. */
let listed = new Map();
let creatingFirstPantry = false;

const pantries = () => sortPantries(data.pantries);
const pantryById = (id) => data.pantries.find((p) => p.id === id);
const productById = (id) => data.items.find((i) => i.id === id);
/**
 * La cara de una persona: su foto de Google o, si no tiene o no carga, la inicial.
 * La foto va encima de la inicial; si falla, se saca y queda la inicial.
 */
function avatar(person, cls = '', tag = 'span') {
  const photo = person.photo ? el('img', {
    class: 'avatar-photo', src: person.photo, alt: '', referrerpolicy: 'no-referrer', loading: 'lazy', decoding: 'async',
    onerror: (event) => event.target.remove(),
  }) : null;
  return el(tag, { class: `avatar${cls ? ` ${cls}` : ''}`, 'aria-hidden': 'true' }, (person.name || '?')[0].toUpperCase(), photo);
}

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

// La búsqueda de Alacena: la lupa flotante la abre arriba. Cuenta como un diálogo más para "Atrás".
const searchBox = {
  id: 'search',
  open: false,
  contains: () => false,
  close() {
    if (!this.open) return;
    this.open = false;
    $('#search-bar').hidden = true;
    $('#search').value = '';
    query = '';
    render();
    const index = dialogStack.indexOf(this);
    if (index === -1) return;
    dialogStack.splice(index, 1);
    pendingBacks += 1;
    history.back();
  },
};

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

/** Confirmar algo que no se puede deshacer (o, con danger: false, una pregunta de sí o no). */
function confirmAction(title, text, okLabel, { cancelLabel = 'Cancelar', danger = true } = {}) {
  return new Promise((resolve) => {
    const dialog = $('#confirm-dialog');
    $('#confirm-title').textContent = title;
    $('#confirm-text').textContent = text;
    $('#confirm-ok').textContent = okLabel;
    $('#confirm-ok').classList.toggle('danger', danger);
    $('#confirm-cancel').textContent = cancelLabel;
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

/**
 * De qué marca: si el producto tiene stock de más de una (o de una marca y algo sin marca), lo pregunta. Devuelve
 * { key, name } (key null = sin marca), o undefined si cierra sin elegir.
 */
function askBrand(product, { title = '¿De cuál?', verb = 'usaste' } = {}) {
  const choices = useChoices(product);
  if (choices.length <= 1) return Promise.resolve(choices[0] ? { key: choices[0].key, name: choices[0].name } : { key: null, name: NO_BRAND });
  return new Promise((resolve) => {
    const dialog = $('#brand-dialog');
    let answer;
    $('#brand-title').textContent = title;
    $('#brand-sub').textContent = `${product.name}: ¿cuál ${verb}?`;
    $('#brand-choices').replaceChildren(...choices.map((choice) => el('button', {
      type: 'button',
      class: `row brand-choice${choice.key ? '' : ' none'}`,
      onclick: () => { answer = { key: choice.key, name: choice.name }; dialog.close(); },
    }, el('span', { class: 'row-main' },
      el('span', { class: 'row-name' }, choice.name),
      el('span', { class: 'row-sub' }, leftText(choice.units))),
    el('span', { class: 'round', 'aria-hidden': 'true' }, '−'))));
    dialog.addEventListener('close', () => resolve(answer), { once: true });
    openDialog(dialog);
  });
}

/** "Leche La Serenísima" (sin marca, solo el producto). */
const withBrand = (product, brand) => (brand?.key ? `${product.name} ${brand.name}` : product.name);

/**
 * Suma o resta una unidad, con aviso y "Deshacer". Devuelve el cambio (o null si no cambió). `brand`: { key, name }
 * (key null = sin marca); sin decirla, al sumar va a sin marca y al restar se pregunta de cuál si hay varias.
 */
async function change(pantry, productId, delta, { toast = true, brand, from = null } = {}) {
  const product = productById(productId);
  if (brand === undefined) {
    brand = delta < 0 && product ? await askBrand(product) : null;
    if (brand === undefined) return null;
  }
  const result = await db.changeStock(pantry, productId, delta, brand?.key ? brand : null, from);
  if (!result) {
    if (toast) showToast(`${product?.name ?? 'Eso'} ya está en 0.`);
    return null;
  }
  if (toast) {
    const sign = delta > 0 ? `+${delta}` : `−${-delta}`;
    showToast(`${withBrand(product, result.brand)} ${sign}, ${leftText(result.next.units)}`, () => db.restoreItem(result.previous));
  }
  return result;
}

/**
 * Suma un producto a la lista del super de su alacena, tenga stock o no, con aviso y "Deshacer". Si ya está (y no en
 * el carrito), una más; si no hay lista en curso, la empieza con ese renglón.
 */
async function addToList(product) {
  const pantry = product.pantry;
  const plan = addToListPlan(data, pantry, product);
  if (plan.action === 'create') {
    const id = await db.createList(pantry, [{ name: product.name, product: product.id, qty: 1 }]);
    showToast(`Empezaste la lista del super con ${product.name}`, () => db.deleteList(pantry, id));
  } else if (plan.action === 'more') {
    const { list, line } = plan;
    await db.bumpListLine(pantry, list.id, line.id, 1);
    showToast(`${product.name} ya estaba en la lista: ahora ${line.qty + 1}`, () => db.bumpListLine(pantry, list.id, line.id, -1));
  } else {
    const id = await db.addListLine(pantry, plan.list.id, { name: product.name, product: product.id, qty: 1 });
    showToast(`${product.name} está en la lista del super`, () => db.removeListLine(pantry, plan.list.id, id));
  }
}

// ---------- Inicio ----------

function renderFilters(summary) {
  const options = [
    ['all', 'Todo', summary.total],
    ['low', 'Queda poco', summary.low],
    ['out', 'Sin stock', summary.out],
  ];
  $('#filters').replaceChildren(...options.map(([value, label, count]) => el('button', {
    type: 'button',
    role: 'radio',
    class: `filter ${value}`,
    'aria-checked': String(filter === value),
    onclick: () => { filter = filter === value && value !== 'all' ? 'all' : value; render(); },
  }, value === 'all' ? null : el('span', { class: `dot ${value}`, 'aria-hidden': 'true' }), label, el('span', { class: 'count' }, String(count)))));
}

const unitsText = (units) => (units === 1 ? '1 unidad' : `${units} unidades`);

function itemRow(item, pantry) {
  const { product, units, status } = item;
  const sub = status === 'out' ? 'Sin stock' : status === 'low' ? 'Queda poco' : unitsText(units);
  const branded = hasBrands(product);
  const open = branded && expanded.has(product.id);
  const line = listed.get(product.id);
  // Mantener apretado el nombre lo suma a la lista del super; el carrito avisa que ya está.
  const main = longPress(el('button', { type: 'button', class: 'row-main' },
    el('span', { class: 'row-name' }, product.name,
      line ? el('span', { class: 'in-list', title: `En la lista del super: ${line.qty}` }, icon('cart')) : null),
    el('span', { class: `row-sub ${status}` }, sub,
      line ? el('span', { class: 'sr-only' }, `, en la lista del super (${line.qty})`) : null)),
  () => addToList(product), () => openProduct(product.id, pantry));
  const row = el('div', { class: 'row' },
    el('span', { class: `dot ${status}`, 'aria-hidden': 'true' }),
    main,
    branded ? el('button', {
      type: 'button',
      class: 'expand',
      'aria-expanded': String(open),
      'aria-label': `${open ? 'Ocultar' : 'Ver'} las marcas de ${product.name}`,
      onclick: () => {
        if (expanded.has(product.id)) expanded.delete(product.id); else expanded.add(product.id);
        render();
      },
    }, icon('chevron')) : null,
    el('div', { class: 'counter' },
      el('button', { type: 'button', class: 'round', 'aria-label': `Usé ${product.name}`, onclick: () => change(pantry, product.id, -1) }, '−'),
      el('span', { class: 'units' }, String(units)),
      el('button', { type: 'button', class: 'round plus', 'aria-label': `Compré ${product.name}`, onclick: () => change(pantry, product.id, 1) }, '+')));
  if (!open) return row;
  return el('div', { class: 'item open' }, row, brandLines(product, pantry));
}

/** El detalle por marca de un producto ampliado: cada marca (y lo sin marca) con su − y su +, y "Otra marca". */
function brandLines(product, pantry) {
  const { brands, none } = brandsOf(product);
  const line = (brand, units) => {
    const label = brand.key ? withBrand(product, brand) : `${product.name} sin marca`;
    return el('div', { class: `brand-line${units ? '' : ' zero'}` },
      el('span', { class: `brand-name${brand.key ? '' : ' none'}` }, brand.name),
      el('button', { type: 'button', class: 'mini', 'aria-label': `Usé ${label}`, disabled: !units, onclick: () => change(pantry, product.id, -1, { brand }) }, '−'),
      el('span', { class: 'brand-units' }, String(units)),
      el('button', { type: 'button', class: 'mini plus', 'aria-label': `Compré ${label}`, onclick: () => change(pantry, product.id, 1, { brand }) }, '+'));
  };
  return el('div', { class: 'brand-lines' },
    brands.map((b) => line({ key: b.key, name: b.name }, b.units)),
    none ? line({ key: null, name: NO_BRAND }, none) : null,
    el('button', {
      type: 'button',
      class: 'other-brand',
      onclick: async () => {
        const name = cleanBrand(await askText('Otra marca', '', { placeholder: 'Ilolay', hint: `Suma 1 ${product.name} de esa marca.` }));
        if (name && brandKey(name)) change(pantry, product.id, 1, { brand: { key: brandKey(name), name } });
      },
    }, '+ Otra marca'));
}

/** El botón grande de la lista del super: la que está en curso, o armar una con lo que falta. */
function renderListBanner(summary) {
  const open = openList(data, pantryId);
  const missing = summary.low + summary.out;
  const banner = $('#list-banner');
  let title;
  let sub;
  let progress = null;
  if (open) {
    const s = listSummary(open);
    title = 'Lista del super en curso';
    sub = `${s.done} de ${s.count} en el carrito`;
    progress = el('span', { class: 'bar' }, el('span', { style: `width: ${s.count ? Math.round((s.done / s.count) * 100) : 0}%` }));
    banner.onclick = openListScreen;
  } else {
    title = 'Armar la lista del super';
    sub = missing ? `Faltan ${missing} ${missing === 1 ? 'cosa' : 'cosas'}` : 'No falta nada por ahora';
    banner.onclick = openBuild;
  }
  banner.classList.toggle('quiet', !open && !missing);
  banner.replaceChildren(
    el('span', { class: 'badge-icon' }, icon('list')),
    el('span', { class: 'text' }, el('strong', {}, title), el('small', {}, el('span', {}, sub), progress)),
    icon('next'));
}

/** Arriba, siempre a la vista: el ícono de compartir si la ve solo una persona; si no, las caras de quienes la comparten. */
function renderShareButton(pantry) {
  const button = $('#people-button');
  const people = peopleOf(pantry, user.uid);
  const pending = pantry.invites?.length ?? 0;
  button.setAttribute('aria-label', isShared(pantry) ? `Compartir ${pantry.name}: ${sharedText(pantry)}` : `Compartir ${pantry.name}`);
  if (!isShared(pantry)) {
    button.classList.remove('with-people');
    button.replaceChildren(icon('addPerson'));
    return;
  }
  button.classList.add('with-people');
  button.replaceChildren(
    ...people.slice(0, 3).map((person, index) => avatar(person, index % 2 ? 'alt' : '')),
    ...(pending ? [el('span', { class: 'avatar pending' }, '?')] : []),
    el('span', { class: 'avatar add' }, icon('plus')));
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
  $('#search').placeholder = `Buscar en ${pantry.name}`;
  renderShareButton(pantry);
  renderInvitations();
  document.title = `${pantry.name} · LP Gamp`;

  const items = itemsOf(data, pantryId);
  const summary = summaryOf(items);
  listed = listedProducts(data, pantryId);
  renderFilters(summary);
  renderListBanner(summary);
  $('#list-dot').hidden = !openList(data, pantryId);
  $('#new-list').hidden = tab !== 'history' || Boolean(openList(data, pantryId));
  $('#open-search').hidden = tab !== 'pantry' || searchBox.open;

  // "Queda poco" muestra solo eso; "Sin stock", lo que se terminó.
  const shown = filterItems(items, { query, filter: filter === 'low' ? 'all' : filter }).filter((i) => filter !== 'low' || i.status === 'low');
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
      }, icon('chevron'), el('span', { class: 'group-name' }, category), el('span', { class: 'group-count' },
        out ? el('span', { class: 'out', title: `${out} sin stock` }, el('span', { class: 'dot out', 'aria-hidden': 'true' }), String(out)) : null,
        low ? el('span', { class: 'low', title: `${low} queda poco` }, el('span', { class: 'dot low', 'aria-hidden': 'true' }), String(low)) : null,
        el('span', {}, `${groupItems.length} ${groupItems.length === 1 ? 'producto' : 'productos'}`))),
      el('div', { class: 'rows' }, groupItems.map((item) => itemRow(item, pantryId))));
  }));

  const empty = $('#empty');
  empty.hidden = shown.length > 0;
  if (!items.length) {
    empty.replaceChildren(el('strong', {}, 'Tu alacena está vacía'), 'Tocá la bolsa violeta de abajo para cargar la compra, o agregá productos a mano.');
  } else if (!shown.length) {
    empty.replaceChildren(el('strong', {}, query.trim() ? `Nada con "${query.trim()}"` : filter === 'out' ? 'No falta nada' : 'Nada al mínimo'),
      query.trim() ? 'Podés agregarlo como producto nuevo.' : 'Todo tiene stock de sobra.');
  }
  $('#add-product').textContent = query.trim() && !shown.length ? `+ Agregar "${query.trim()}"` : '+ Agregar producto';

  if ($('#list-dialog').open) renderListTab();
  if (tab === 'history') renderHistory();
  if ($('#quick-dialog').open) renderQuick();
  renderMoves();
  if ($('#build-dialog').open) renderBuild();
  if ($('#product-dialog').open) { renderProductList(); renderProductHistory(); }
  if ($('#history-dialog').open) renderProductLog();
  if ($('#past-dialog').open) renderPast();
  if ($('#pantries-dialog').open) renderPantries();
  if ($('#pantry-dialog').open) renderPantry();
  if ($('#share-dialog').open) renderShare();
}

$('#search').addEventListener('input', (event) => { query = event.target.value; render(); });

function openSearch() {
  if (searchBox.open) { $('#search').focus(); return; }
  searchBox.open = true;
  $('#search-bar').hidden = false;
  $('#search').focus();
  window.scrollTo(0, 0);
  dialogStack.push(searchBox);
  history.pushState({ lpDialog: dialogStack.length }, '');
  render();
}

$('#open-search').addEventListener('click', openSearch);
$('#close-search').addEventListener('click', () => searchBox.close());
$('#pantry-button').addEventListener('click', () => { renderPantries(); openDialog($('#pantries-dialog')); });
$('#people-button').addEventListener('click', () => openShare(pantryId));
$('#open-settings').addEventListener('click', () => { renderTheme(); setupAgentCard(); renderNotifySummary(); openDialog($('#settings-dialog')); });
$('#open-use').addEventListener('click', () => openQuick('use'));
$('#open-buy').addEventListener('click', () => openQuick('buy'));
$('#add-product').addEventListener('click', () => newProduct({ pantry: pantryId, name: query.trim(), units: 1 }));

// ---------- Pestañas: Alacena y Listas (la lista en curso se abre como pantalla propia) ----------

let tab = 'pantry';

function showTab(name) {
  if (name !== 'pantry') searchBox.close();
  tab = name;
  for (const t of ['pantry', 'history']) $(`#tab-${t}`).hidden = t !== name;
  document.querySelectorAll('.tabbar button[data-tab]').forEach((b) => b.toggleAttribute('aria-current', b.dataset.tab === name));
  document.querySelectorAll('.tabbar button[aria-current]').forEach((b) => b.setAttribute('aria-current', 'page'));
  window.scrollTo(0, 0);
  render();
}

document.querySelectorAll('.tabbar button[data-tab]').forEach((b) => b.addEventListener('click', () => showTab(b.dataset.tab)));

/** La lista del super en curso, sobre la pestaña que esté abierta ("Atrás" vuelve ahí). */
function openListScreen() {
  if (!openList(data, pantryId)) return;
  renderListTab();
  openDialog($('#list-dialog'));
  $('#tab-list').scrollTop = 0;
}

// ---------- Usé / Compré ----------
// Una hoja rápida (un toque = una unidad) y, para cargar mucho de una vez o escanear, la pantalla completa.

let moveMode = 'use';
let movePantry = null;
let moveQuery = '';
let quickQuery = '';
/** Lo que se cargó con la hoja o la pantalla abierta: [{ product, delta, note }]. */
let moveLog = [];

const moving = () => $('#quick-dialog').open || $('#move-dialog').open;

function openQuick(mode) {
  moveMode = mode;
  movePantry = pantryId;
  quickQuery = '';
  moveLog = [];
  $('#quick-search').value = '';
  $('#quick-scan').hidden = !scannerAvailable();
  $('#quick-more').hidden = mode !== 'buy';
  renderQuick();
  openDialog($('#quick-dialog'));
}

function openMove(mode, { scan = false } = {}) {
  moveMode = mode;
  movePantry ??= pantryId;
  moveQuery = '';
  $('#move-search').value = '';
  $('#scan-area').hidden = !scannerAvailable();
  renderMove();
  openDialog($('#move-dialog'));
  if (scan) startScan();
}

function renderMoves() {
  if ($('#quick-dialog').open) renderQuick();
  if ($('#move-dialog').open) renderMove();
}

function clearMoveSearch() {
  moveQuery = '';
  quickQuery = '';
  $('#move-search').value = '';
  $('#quick-search').value = '';
}

/** brand: { key, name } (key null = sin marca), o null. Cada producto y marca va en su renglón. */
function logMove(productId, delta, note = '', brand = null) {
  const key = brand?.key ?? null;
  const entry = moveLog.find((e) => e.product === productId && (e.brand?.key ?? null) === key);
  if (entry) {
    entry.delta += delta;
    entry.note = note || entry.note;
    if (!entry.delta) moveLog.splice(moveLog.indexOf(entry), 1);
  } else if (delta) {
    moveLog.unshift({ product: productId, delta, note, brand: key ? brand : null });
  }
}

/** Usar o comprar una unidad. `brand` como en change(): sin decirla, al usar se pregunta si hay varias. */
async function moveOne(productId, brand, from = null) {
  const delta = moveMode === 'use' ? -1 : 1;
  const result = await change(movePantry, productId, delta, { brand, from });
  if (!result) return null;
  const note = moveMode === 'use' && statusOf(result.next.units, result.next.min) !== 'ok'
    ? (result.next.units === 0 ? 'Se terminó: va a la lista del super.' : 'Queda poco: va a la lista del super.')
    : '';
  logMove(productId, delta, note, result.brand);
  renderMoves();
  return result;
}

/** Mantener apretado en "Usé": se terminó (si tiene varias marcas, la que se elija). */
async function finishProduct(productId) {
  const product = productById(productId);
  if (!product?.units) return;
  const brand = await askBrand(product, { title: '¿Cuál se terminó?', verb: 'se terminó' });
  if (!brand) return;
  const left = brand.key ? brandsOf(product).brands.find((b) => b.key === brand.key)?.units ?? 0 : brandsOf(product).none;
  const previous = await db.finishStock(movePantry, productId, brand.key);
  if (!previous) return;
  const after = productById(productId);
  const note = after && after.units > 0 ? `${brand.name}: se terminó.` : 'Se terminó: va a la lista del super.';
  logMove(productId, -left, note, brand);
  showToast(`${withBrand(product, brand)}: se terminó`, () => db.restoreItem(previous));
  renderMoves();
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

/**
 * Comprar algo que hasta ahora estaba solo en otra alacena: se copia a esta con 1 unidad, con las marcas que se conocen
 * (en 0) y, si se escaneó, la de ese código.
 */
async function buyFromElsewhere(other, barcode = null) {
  const barcodes = [...new Set([...(other.barcodes ?? []), ...(barcode ? [barcode] : [])])];
  const brands = Object.fromEntries(Object.entries(other.brands ?? {}).map(([key, b]) => [key, { name: b.name ?? key, units: 0, codes: b.codes ?? [] }]));
  const key = barcode ? brandOfCode(other, barcode) : null;
  if (key) brands[key].units = 1;
  const id = await db.createItem(movePantry, { name: other.name, category: other.category ?? '', barcodes, units: 1, min: other.min ?? DEFAULT_MIN, brands, from: barcode ? 'escaner' : null });
  logMove(id, 1, `Nuevo en ${pantryById(movePantry)?.name}.`, key ? { key, name: brands[key].name } : null);
  renderMoves();
  return id;
}

function moveRow(product, units, status) {
  const elsewhere = units === undefined;
  const act = () => (elsewhere ? buyFromElsewhere(product) : moveOne(product.id));
  return el('div', { class: 'row' },
    el('span', { class: `dot ${status ?? 'ok'}`, 'aria-hidden': 'true' }),
    el('button', { type: 'button', class: 'row-main', onclick: act },
      el('span', { class: 'row-name' }, product.name),
      el('span', { class: `row-sub ${status}` }, elsewhere ? `Está en ${pantryById(product.pantry)?.name ?? 'otra alacena'}` : leftText(units))),
    el('button', { type: 'button', class: `round${moveMode === 'buy' ? ' plus' : ''}`, 'aria-label': `${moveMode === 'use' ? 'Usé' : 'Compré'} ${product.name}`, onclick: act }, moveMode === 'use' ? '−' : '+'));
}

/** Para lo que no tiene código o el escáner no lee: un producto nuevo solo con el nombre. */
function manualButton(name = '') {
  return el('button', {
    type: 'button',
    class: 'dashed manual-add',
    onclick: () => newProduct({ pantry: movePantry, name, units: 1, fromMove: true }),
  }, '+ Agregar a mano, sin código');
}

/** Lo que se ve debajo del buscador: lo encontrado, o los favoritos (Usé) o lo que faltaba (Compré). */
function renderResults(container, text, { quick = false } = {}) {
  const items = itemsOf(data, movePantry);
  text = text.trim();
  if (text) {
    // Al comprar se puede buscar entre todos los productos (también los de otras alacenas).
    const found = items.filter((i) => matches(i.product, text)).map((i) => moveRow(i.product, i.units, i.status));
    if (moveMode === 'buy') {
      found.push(...elsewhereProducts(data, movePantry).filter((p) => matches(p, text)).map((p) => moveRow(p)));
    }
    const code = cleanBarcode(text);
    const extra = [];
    if (code && /^\d{8,}$/.test(code) && !findByBarcode(data, code, movePantry)) {
      extra.push(el('button', { type: 'button', class: 'create-row', onclick: () => handleCode(code) }, `Usar el código ${code}`));
    } else if (moveMode === 'buy' && !data.items.some((i) => normalize(i.name) === normalize(text))) {
      extra.push(el('button', { type: 'button', class: 'create-row', onclick: () => newProduct({ pantry: movePantry, name: text, units: 1, fromMove: true }) }, `+ Agregar "${text}" como producto nuevo`));
    }
    container.replaceChildren(found.length || extra.length
      ? el('div', { class: 'rows' }, found.slice(0, 30), extra)
      : el('p', { class: 'hint' }, `No hay nada con "${text}" en esta alacena.`));
  } else if (moveMode === 'use') {
    const favorites = favoritesOf(items, 9);
    const rest = favorites.length ? [] : items.filter((i) => i.units > 0).slice(0, 12);
    container.replaceChildren(
      el('h3', { class: 'section-title' }, favorites.length ? 'Lo que más usás' : 'En la alacena'),
      favorites.length
        ? el('div', { class: 'favorites' }, favorites.map(({ product, units, status }) => longPress(
          el('button', { type: 'button', class: 'favorite', 'aria-label': `${product.name}, ${leftText(units)}` },
            el('span', { class: 'minus', 'aria-hidden': 'true' }, '−1'),
            el('span', { class: `left ${status}`, 'aria-hidden': 'true' },
              el('span', { class: 'n' }, String(units)), units === 0 ? 'sin stock' : units === 1 ? 'queda' : 'quedan'),
            el('span', { class: 'name', 'aria-hidden': 'true' }, product.name)),
          () => finishProduct(product.id),
          () => moveOne(product.id))))
        : rest.length
          ? el('div', { class: 'rows' }, rest.map((i) => moveRow(i.product, i.units, i.status)))
          : el('p', { class: 'hint' }, 'No hay nada con stock. Buscá o escaneá lo que usaste.'),
      ...(favorites.length ? [el('p', { class: 'hint center' }, 'Un toque descuenta 1. Mantené apretado si se terminó.')] : []));
  } else {
    const missing = items.filter((i) => i.status !== 'ok');
    container.replaceChildren(
      el('h3', { class: 'section-title' }, 'Lo que faltaba'),
      missing.length
        ? el('div', { class: 'rows' }, missing.map((i) => moveRow(i.product, i.units, i.status)))
        : el('p', { class: 'hint' }, 'No faltaba nada. Buscá lo que compraste.'),
      ...(quick ? [] : [manualButton()]));
  }
}

function renderQuick() {
  if (!pantryById(movePantry)) movePantry = pantryId;
  const pantry = pantryById(movePantry);
  $('#quick-title').textContent = moveMode === 'use' ? '¿Qué usaste?' : '¿Qué compraste?';
  $('#quick-sub').textContent = `${moveMode === 'use' ? 'Sale de' : 'Va a'} ${pantry?.name ?? ''}`;
  renderResults($('#quick-results'), quickQuery, { quick: true });
}

// Tocar afuera de la hoja la cierra.
$('#quick-dialog').addEventListener('click', (event) => { if (event.target === event.currentTarget) $('#quick-dialog').close(); });
$('#quick-search').addEventListener('input', (event) => { quickQuery = event.target.value; renderQuick(); });
$('#quick-scan').addEventListener('click', () => {
  const mode = moveMode;
  $('#quick-dialog').close();
  openMove(mode, { scan: true });
});
$('#quick-more').addEventListener('click', () => {
  $('#quick-dialog').close();
  openMove('buy');
});

/** Lo cargado en esta vuelta, con − y + para corregir (en la misma marca). */
function logRow({ product, delta, note, brand }) {
  const name = productById(product)?.name ?? '—';
  const sign = delta < 0 ? -1 : 1;
  const fix = async (more) => {
    const step = more ? sign : -sign;
    const result = await change(movePantry, product, step, { toast: false, brand });
    if (result) logMove(product, step, '', brand);
    renderMove();
  };
  return el('div', { class: 'row' },
    el('div', { class: 'row-main' },
      el('span', { class: 'row-name' }, name),
      brand ? el('span', { class: 'row-sub' }, brand.name) : null,
      note ? el('span', { class: 'log-note' }, note) : null),
    el('div', { class: 'stepper' },
      el('button', { type: 'button', 'aria-label': `Uno menos de ${name}`, onclick: () => fix(false) }, '−'),
      el('span', { class: 'n' }, String(Math.abs(delta))),
      el('button', { type: 'button', 'aria-label': `Uno más de ${name}`, onclick: () => fix(true) }, '+')));
}

function renderMove() {
  if (!pantryById(movePantry)) movePantry = pantryId;
  const pantry = pantryById(movePantry);
  const several = data.pantries.length > 1;
  const buying = moveMode === 'buy';
  $('#move-title').textContent = buying ? 'Cargar la compra' : 'Usé';
  $('#move-pantry').replaceChildren(
    el('span', {}, `${buying ? 'Va a' : 'Sale de'}: ${pantry?.name ?? ''}`),
    ...(several ? [el('small', {}, 'Cambiar')] : []));
  $('#move-pantry').disabled = !several;
  $('#move-new').hidden = !buying;
  renderResults($('#move-results'), moveQuery);

  const total = moveLog.reduce((sum, e) => sum + Math.abs(e.delta), 0);
  $('#move-log-wrap').hidden = !moveLog.length;
  $('#move-log-title').textContent = `${buying ? 'En esta compra' : 'Esta vez'}: ${unitsText(total)}`;
  $('#move-log').replaceChildren(...moveLog.map(logRow));
  $('#move-done').textContent = total ? `Listo, ${unitsText(total)} ${buying ? 'en' : 'de'} ${pantry?.name ?? ''}` : 'Listo';
}

$('#move-pantry').addEventListener('click', () => {
  const list = pantries();
  const index = list.findIndex((p) => p.id === movePantry);
  movePantry = list[(index + 1) % list.length].id;
  renderMove();
});
$('#move-search').addEventListener('input', (event) => { moveQuery = event.target.value; renderMove(); });
$('#move-new').addEventListener('click', () => newProduct({ pantry: movePantry, name: moveQuery.trim(), units: 1, fromMove: true }));
$('#move-dialog').addEventListener('close', () => {
  stopScan();
  if (movePantry !== pantryId && moveLog.length) selectPantry(movePantry);
  movePantry = null;
});
$('#quick-dialog').addEventListener('close', () => {
  if (!$('#move-dialog').open && movePantry !== pantryId && moveLog.length) selectPantry(movePantry);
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
  hideFlash();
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

// ---------- El widget de la pantalla de inicio (Android) ----------
// Sus botones, Usé y Compré, abren la app directo en el escáner (ScanWidget.java y LpWidgetPlugin.java).

let widgetMode = null; // 'use' o 'buy': lo que se tocó y todavía no se abrió
let openingWidget = false;
/** El escáner abierto vino del widget: al salir de él se cierra la app, en vez de quedar en la alacena. */
let scanFromWidget = false;

/** ¿Se tocó el widget? Al abrir la app y cada vez que llega un toque con la app ya abierta. */
async function takeWidget() {
  if (!db.isNative()) return;
  try {
    const { mode } = await window.Capacitor.nativePromise('LpWidget', 'take', {});
    if (mode === 'use' || mode === 'buy') widgetMode = mode;
  } catch (error) {
    console.error('Widget', error);
  }
  openFromWidget();
}

/** Abre el escáner apenas se pueda: con la sesión iniciada, la alacena cargada y la app a la vista. */
async function openFromWidget() {
  if (!widgetMode || openingWidget || !user || $('#app-view').hidden || !pantryById(pantryId) || document.visibilityState !== 'visible') return;
  openingWidget = true;
  try {
    scanFromWidget = false;
    await stopScan();
    // Si ya estaba cargando lo mismo, sigue ahí, con lo que llevaba cargado.
    if (!(dialogStack.at(-1)?.id === 'move-dialog' && moveMode === widgetMode)) {
      for (const dialog of [...dialogStack].reverse()) dialog.close();
      // Cerrar termina un instante después (vuelve un paso en el historial por cada diálogo).
      for (let i = 0; i < 40 && (dialogStack.length || pendingBacks > 0); i += 1) await new Promise((resolve) => setTimeout(resolve, 25));
      moveLog = [];
      movePantry = pantryId;
      openMove(widgetMode);
    }
    widgetMode = null;
    scanFromWidget = true;
    await startScan();
  } finally {
    openingWidget = false;
  }
}

const widgetTaken = takeWidget();
window.addEventListener('lpWidget', takeWidget);
document.addEventListener('visibilitychange', openFromWidget);

/** Las ventanas que se abren solas (novedades, actualización) esperan a que termine de escanear. */
const afterMove = [];
function whenNotMoving(show) {
  if (widgetMode || openingWidget || $('#move-dialog').open) afterMove.push(show);
  else show();
}
$('#move-dialog').addEventListener('close', () => {
  if (scanFromWidget) {
    scanFromWidget = false;
    window.Capacitor.nativePromise('LpWidget', 'leave', {}).catch((error) => console.error('Widget', error));
  }
  setTimeout(() => afterMove.splice(0).forEach(whenNotMoving), 300);
});

/** Mientras se averigua qué es un código nuevo no se leen otros. */
let lookingUp = false;

/**
 * El aviso grande sobre la cámara después de cada lectura (el toast no se ve mientras escanea): qué se sumó o descontó,
 * de qué producto y cuántas hay ahora. tone: 'buy' (albahaca), 'use' (violeta), 'warn' (tomate, no se cargó nada) o
 * 'wait' (buscando).
 */
let flashTimer = 0;
function flashScan({ tone, sign, name, brand = '', sub = '' }) {
  const flash = $('#scan-flash');
  clearTimeout(flashTimer);
  flash.className = `scan-flash ${tone}`;
  flash.replaceChildren(
    el('span', { class: 'flash-sign', 'aria-hidden': tone === 'wait' ? 'true' : null }, sign),
    el('span', { class: 'flash-text' },
      el('span', { class: 'flash-name' }, name),
      brand ? el('span', { class: 'flash-brand' }, brand) : null,
      sub ? el('span', { class: 'flash-sub' }, sub) : null));
  flash.hidden = false;
  // Para que la animación arranque de nuevo con cada lectura.
  flash.style.animation = 'none';
  void flash.offsetWidth;
  flash.style.animation = '';
  if (tone === 'warn') navigator.vibrate?.([60, 80, 60]);
  else if (tone !== 'wait') navigator.vibrate?.(60);
  if (tone !== 'wait') flashTimer = setTimeout(hideFlash, tone === 'warn' ? 3500 : 2600);
}

function hideFlash() {
  clearTimeout(flashTimer);
  $('#scan-flash').hidden = true;
}

/** Después de usar o comprar lo leído. */
function scanned(product, result) {
  if (!result) {
    flashScan({ tone: 'warn', sign: '0', name: product.name, sub: 'Ya estaba en 0: no se descontó nada' });
    return;
  }
  const units = result.next.units;
  const use = moveMode === 'use';
  flashScan({
    tone: use ? 'use' : 'buy',
    sign: use ? '−1' : '+1',
    name: product.name,
    brand: result.brand?.key ? result.brand.name : '',
    sub: use ? (units === 0 ? 'Se terminó: va a la lista del super' : `Ahora ${leftText(units)}`) : `Ahora hay ${units}`,
  });
}

/**
 * Un código nuevo de algo que ya está en la alacena: se guarda en ese producto (como de esa marca, si se sabe) y se usa
 * o compra de esa marca.
 */
async function moveSame(product, code, brandText = '') {
  const brand = db.brandRef(brandText);
  await db.addBarcode(movePantry, product.id, code, brand);
  scanned(product, await moveOne(product.id, brand ?? { key: null, name: NO_BRAND }, 'escaner'));
}

/**
 * Un código leído o escrito: si se conoce, usa o compra una unidad. Si no, averigua qué es: si ya hay de eso en la
 * alacena (de cualquier marca) lo suma ahí; si no, pregunta.
 */
async function handleCode(code) {
  const product = findByBarcode(data, code, movePantry);
  if (product) {
    // Escaneado: de la marca de ese código (sin preguntar), o sin marca.
    const key = brandOfCode(product, code);
    scanned(product, await moveOne(product.id, { key, name: brandName(product, key) }, 'escaner'));
    return;
  }
  // Lo conoce otra alacena: al comprar, se suma a esta; al usar, no hay de dónde descontar.
  const other = findByBarcode(data, code, movePantry, { anywhere: true });
  if (other) {
    const same = findSame(data, other.name, movePantry);
    const key = brandOfCode(other, code);
    if (same) {
      await moveSame(same, code, key ? brandName(other, key) : '');
    } else if (moveMode === 'buy') {
      await buyFromElsewhere(other, code);
      flashScan({ tone: 'buy', sign: '+1', name: other.name, brand: key ? brandName(other, key) : '', sub: `Nuevo en ${pantryById(movePantry)?.name}` });
    } else {
      flashScan({ tone: 'warn', sign: '!', name: other.name, sub: `No está en ${pantryById(movePantry)?.name}: no se descontó nada` });
      showToast(`${other.name} no está en ${pantryById(movePantry)?.name}.`);
    }
    return;
  }
  if (lookingUp) return;
  const [mode, pantry] = [moveMode, movePantry];
  let found = null;
  lookingUp = true;
  if (scanning) flashScan({ tone: 'wait', sign: '…', name: 'Buscando qué es…', sub: `Código ${code}` });
  if (!scanning) showToast('Buscando qué es…');
  try {
    found = await lookupName(code);
  } finally {
    lookingUp = false;
    lastCode = { code, at: Date.now() };
  }
  // Se cerró o se cambió algo mientras buscaba: no se carga nada.
  if (!moving() || mode !== moveMode || pantry !== movePantry) {
    hideFlash();
    return;
  }
  clearMoveSearch();
  const same = found?.name && findSame(data, found.name, movePantry);
  if (same) {
    await moveSame(same, code, found.brand);
    return;
  }
  await stopScan();
  if (moveMode === 'buy') {
    const type = found?.name && typeOf(found.name);
    newProduct({ pantry: movePantry, name: type?.name ?? found?.name ?? '', category: type?.category ?? '', barcode: code, brand: found?.brand ?? '', units: 1, fromMove: true });
  } else {
    pickProductFor(code);
  }
}

/** Qué es según Open Food Facts: { name, brand } (brand puede ser ''), o null. */
async function lookupName(code) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 6000);
  try {
    const fields = 'product_name,product_name_es,generic_name,generic_name_es,brands,quantity';
    const response = await fetch(`https://world.openfoodfacts.org/api/v2/product/${encodeURIComponent(code)}.json?fields=${fields}`, { signal: controller.signal });
    if (!response.ok) return null;
    const json = await response.json();
    const name = nameFromOpenFoodFacts(json);
    return name ? { name, brand: brandFromOpenFoodFacts(json) } : null;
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
    if (!items.length) $('#pick-results').replaceChildren(el('p', { class: 'hint' }, 'No hay productos con ese nombre en esta alacena.'));
  };
  $('#pick-search').oninput = renderPick;
  renderPick();
  openDialog($('#pick-dialog'));
}

// ---------- Ficha de producto ----------

// units: las que no tienen marca; brands: [{ key, name, units }]; removed: claves de marcas que se sacaron.
let editing = null; // { productId | null, pantry, barcode, fromMove, units, min, category, brands, removed }

const editingTotal = () => editing.units + editing.brands.reduce((sum, b) => sum + b.units, 0);

function renderProductForm() {
  $('#product-units').textContent = String(editing.units);
  const branded = editing.brands.length > 0;
  const pantryName = pantryById(editing.pantry)?.name ?? '';
  $('#product-units-label').textContent = branded ? NO_BRAND : 'Unidades';
  $('#product-pantry-hint').textContent = branded ? `En ${pantryName}: ${unitsText(editingTotal())} en total.` : `En ${pantryName}.`;
  $('#product-brands').replaceChildren(...editing.brands.map((brand) => el('div', { class: 'stepper-row brand-row' },
    el('div', { class: 'brand-label' },
      el('strong', {}, brand.name),
      el('button', {
        type: 'button',
        class: 'remove-brand',
        'aria-label': `Quitar la marca ${brand.name}`,
        onclick: () => {
          // Sus unidades quedan sin marca.
          editing.units += brand.units;
          editing.brands = editing.brands.filter((b) => b !== brand);
          if (productById(editing.productId)?.brands?.[brand.key]) editing.removed.push(brand.key);
          renderProductForm();
        },
      }, '✕')),
    el('div', { class: 'stepper' },
      el('button', { type: 'button', 'aria-label': `Una menos de ${brand.name}`, onclick: () => { brand.units = Math.max(0, brand.units - 1); renderProductForm(); } }, '−'),
      el('output', {}, String(brand.units)),
      el('button', { type: 'button', 'aria-label': `Una más de ${brand.name}`, onclick: () => { brand.units = Math.min(999, brand.units + 1); renderProductForm(); } }, '+')))));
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
  $('#product-scan').hidden = !!product || !!editing.barcode || !scannerAvailable();
  const brandOf = (code) => {
    const key = product ? brandOfCode(product, code) : null;
    const brand = key && editing.brands.find((b) => b.key === key);
    return brand ? el('small', {}, brand.name) : null;
  };
  $('#product-codes').replaceChildren(...codes.map((code) => el('span', { class: 'code' }, code, brandOf(code),
    product ? el('button', { type: 'button', 'aria-label': `Quitar el código ${code}`, onclick: async () => { await db.removeBarcode(product.pantry, product.id, code); renderProductForm(); } }, '✕') : null)));
}

/**
 * En la ficha de un producto que ya está en la alacena: si está en la lista del super, cuántos y "Sacar"; si no,
 * "Agregar a la lista". Esto se escribe al momento (no espera a "Guardar").
 */
function renderProductList() {
  const box = $('#product-list');
  const product = editing?.productId ? productById(editing.productId) : null;
  box.hidden = !product;
  if (!product) return;
  const line = listLineOf(openList(data, product.pantry), product);
  if (!line) {
    box.replaceChildren(el('button', { type: 'button', class: 'add-to-list', onclick: () => addToList(product) },
      icon('cart'), el('span', {}, 'Agregar a la lista del super')),
    el('p', { class: 'hint' }, 'Aunque todavía tengas. También podés mantener apretado el producto en la alacena.'));
    return;
  }
  const list = openList(data, product.pantry);
  const step = (n) => {
    if (line.qty + n < 1) return;
    db.bumpListLine(product.pantry, list.id, line.id, n);
  };
  box.replaceChildren(el('div', { class: 'stepper-row in-list-row' },
    el('div', { class: 'in-list-label' },
      el('span', { class: 'in-list' }, icon('cart')),
      el('div', {},
        el('strong', {}, line.done ? 'En el carrito' : 'En la lista del super'),
        el('button', {
          type: 'button',
          class: 'link-button',
          onclick: async () => {
            await db.removeListLine(product.pantry, list.id, line.id);
            showToast(`${product.name} salió de la lista`, () => db.restoreListLine(product.pantry, list.id, line));
          },
        }, 'Sacar de la lista'))),
    el('div', { class: 'stepper' },
      el('button', { type: 'button', 'aria-label': `Una menos de ${product.name} en la lista`, disabled: line.qty <= 1, onclick: () => step(-1) }, '−'),
      el('output', {}, String(line.qty)),
      el('button', { type: 'button', 'aria-label': `Una más de ${product.name} en la lista`, onclick: () => step(1) }, '+'))));
}

/**
 * En la ficha: cada cuánto se compra, cuánto dura y lo último que pasó (quién compró o usó y cuándo). Sale del
 * historial del producto y de las listas del super terminadas.
 */
function renderProductHistory() {
  const box = $('#product-history');
  const product = editing?.productId ? productById(editing.productId) : null;
  box.hidden = !product;
  if (!product) return;
  const stats = durationStats(product, data.lists);
  const log = logOf(product);
  const facts = [
    stats.buyEvery !== null ? ['Lo comprás cada', daysText(stats.buyEvery), `en promedio, en ${stats.buys} compras`] : null,
    stats.perUnit !== null ? ['Usás una cada', daysText(stats.perUnit), null] : null,
    stats.lastsFor !== null ? ['Te alcanza para', daysText(stats.lastsFor), `con ${product.units === 1 ? 'la que hay' : `las ${product.units} que hay`}`] : null,
  ].filter(Boolean);
  const pantry = pantryById(product.pantry);
  box.replaceChildren(
    el('h3', { class: 'history-title' }, 'Cuánto dura'),
    facts.length
      ? el('div', { class: 'history-facts' }, facts.map(([label, value, note]) => el('div', { class: 'history-fact' },
        el('span', { class: 'fact-label' }, label),
        el('strong', { class: 'fact-value' }, value),
        note ? el('span', { class: 'fact-note' }, note) : null)))
      : el('p', { class: 'hint' }, 'Todavía no hay datos suficientes. Se van juntando con cada compra y cada uso.'),
    // Todo lo que pasó va en su propia pantalla (puede ser muy largo); acá, solo lo último.
    log.length ? el('button', { type: 'button', class: 'history-open', onclick: () => openHistory(product.id) },
      el('span', { class: 'history-open-text' },
        el('span', { class: 'history-open-title' }, 'Ver el historial'),
        el('span', { class: 'history-open-last' }, `Lo último: ${logText(log[0], product, pantry, user?.uid)}`)),
      icon('next')) : null);
}

// ---------- Historial de un producto ----------

let historyOf = null; // { productId, filter }

function openHistory(productId) {
  historyOf = { productId, filter: 'all' };
  renderProductLog();
  openDialog($('#history-dialog'));
}

/** Por día, del más nuevo al más viejo, con la hora y de dónde vino. Todo / Compras / Usos. */
function renderProductLog() {
  const product = historyOf && productById(historyOf.productId);
  if (!product) {
    if ($('#history-dialog').open) $('#history-dialog').close();
    return;
  }
  const pantry = pantryById(product.pantry);
  $('#history-product').textContent = `${product.name}, en ${pantry?.name ?? ''}`;
  $('#history-filters').replaceChildren(...[['all', 'Todo'], ['buy', 'Compras'], ['use', 'Usos']].map(([key, label]) => el('button', {
    type: 'button', role: 'radio', class: 'chip', 'aria-checked': String(historyOf.filter === key),
    onclick: () => { historyOf.filter = key; renderProductLog(); },
  }, label)));
  const days = historyDays(product, historyOf.filter);
  const now = Date.now();
  $('#history-days').replaceChildren(...(days.length ? days.flatMap(({ title, entries }) => [
    el('h3', { class: 'section-title' }, title),
    el('div', { class: 'rows' }, entries.map((entry) => el('div', { class: `row history-row ${entry.delta > 0 ? 'buy' : 'use'}` },
      el('span', { class: 'log-sign', 'aria-hidden': 'true' }, entry.delta > 0 ? '+' : '−'),
      el('span', { class: 'row-main' },
        // Sin el "hoy" / "ayer" del final: ya lo dice el título del día.
        el('span', { class: 'row-name' }, logText(entry, product, pantry, user?.uid, now).replace(/ (hoy|ayer|el .+)$/, '')),
        entry.from && FROM_TEXT[entry.from] ? el('span', { class: 'row-sub' }, FROM_TEXT[entry.from]) : null),
      el('span', { class: 'history-time' }, formatTime(entry.at))))),
  ]) : [el('p', { class: 'hint' }, historyOf.filter === 'all' ? 'Todavía no hay nada.' : historyOf.filter === 'buy' ? 'Todavía no hay compras.' : 'Todavía no hay usos.')]));
}

function openProduct(productId, pantry) {
  const product = productById(productId);
  const { brands, none } = brandsOf(product);
  editing = {
    productId, pantry, units: none, min: product.min ?? DEFAULT_MIN, category: product.category ?? '',
    brands: brands.map(({ key, name, units }) => ({ key, name, units })), removed: [],
  };
  $('#product-dialog h2').textContent = 'Producto';
  $('#product-name').value = product.name;
  $('#product-error').textContent = '';
  $('#product-danger').hidden = false;
  renderProductForm();
  renderProductList();
  renderProductHistory();
  openDialog($('#product-dialog'));
}

/** Producto nuevo. Con `brand` (por ejemplo, la que dice Open Food Facts), las unidades van a esa marca. */
function newProduct({ pantry, name = '', category = '', barcode = null, brand = '', units = 1, fromMove = false }) {
  const ref = db.brandRef(brand);
  editing = {
    productId: null, pantry, barcode, fromMove, units: ref ? 0 : units, min: DEFAULT_MIN, category,
    brands: ref ? [{ ...ref, units }] : [], removed: [],
  };
  $('#product-dialog h2').textContent = 'Producto nuevo';
  $('#product-list').hidden = true;
  $('#product-history').hidden = true;
  $('#product-name').value = name;
  $('#product-name').placeholder = 'Yerba 1 kg';
  $('#product-error').textContent = '';
  $('#product-danger').hidden = true;
  renderProductForm();
  openDialog($('#product-dialog'));
  if (!name) $('#product-name').focus();
}

/** Una sola lectura con la pantalla de escaneo de Google (sin la cámara detrás de la página). El código, o null. */
async function scanOnce() {
  lib ??= await import('./vendor/lib.js');
  const { available } = await lib.BarcodeScanner.isGoogleBarcodeScannerModuleAvailable();
  if (!available) {
    await lib.BarcodeScanner.installGoogleBarcodeScannerModule();
    showToast('Preparando el escáner. Probá de nuevo en un ratito.');
    return null;
  }
  const F = lib.BarcodeFormat;
  const { barcodes } = await lib.BarcodeScanner.scan({ formats: [F.Ean13, F.Ean8, F.UpcA, F.UpcE, F.Code128, F.Code39, F.Itf] });
  return cleanBarcode(barcodes?.[0]?.rawValue);
}

/** En un producto nuevo: leer su código, y si Open Food Facts lo conoce, completar nombre, categoría y marca. */
$('#product-scan').addEventListener('click', async () => {
  const current = editing;
  let code = null;
  try {
    code = await scanOnce();
  } catch (error) {
    if (!/cancel/i.test(String(error?.message ?? error))) showToast(`No se pudo escanear: ${error.message ?? error}`);
    return;
  }
  if (!code || editing !== current) return;
  const known = findByBarcode(data, code, current.pantry);
  if (known) {
    showToast(`Ese código ya es de ${known.name}.`);
    return;
  }
  current.barcode = code;
  renderProductForm();
  showToast('Buscando qué es…');
  const found = await lookupName(code);
  if (!found || editing !== current) return;
  const type = typeOf(found.name);
  if (!$('#product-name').value.trim()) $('#product-name').value = type?.name ?? found.name;
  if (!current.category && type?.category) current.category = type.category;
  const ref = db.brandRef(found.brand);
  if (ref && !current.brands.some((b) => b.key === ref.key)) {
    current.brands.push({ ...ref, units: current.units });
    current.units = 0;
  }
  renderProductForm();
});

$('#product-dialog').querySelectorAll('.stepper').forEach((stepper) => {
  stepper.addEventListener('click', (event) => {
    const step = Number(event.target.closest('button')?.dataset.step);
    if (!step) return;
    const field = stepper.dataset.field;
    editing[field] = Math.max(0, Math.min(999, editing[field] + step));
    renderProductForm();
  });
});

$('#product-add-brand').addEventListener('click', async () => {
  const name = cleanBrand(await askText('Agregar marca', '', {
    placeholder: 'La Serenísima',
    hint: 'Después elegí cuántas hay de esa marca. Las demás quedan sin marca.',
  }));
  const key = brandKey(name);
  if (!name || !key || !editing) return;
  const existing = editing.brands.find((b) => b.key === key);
  if (!existing) {
    // Si hay sin marca, una pasa a esta marca; si no, empieza en 1.
    const moved = editing.units > 0 ? 1 : 0;
    editing.units -= moved;
    editing.brands.push({ key, name, units: 1 });
    editing.removed = editing.removed.filter((k) => k !== key);
  }
  renderProductForm();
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
      // Pasa todo al otro como quedó en la ficha: unidades, marcas y códigos.
      const from = productById(current.productId);
      for (const code of from.barcodes ?? []) await db.addBarcode(current.pantry, twin.id, code);
      await db.mergeItems(current.pantry, current.productId, twin.id, {
        units: editingTotal(),
        brands: current.brands.map((b) => ({ ...b, codes: from.brands?.[b.key]?.codes ?? [] })),
      });
      $('#product-dialog').close();
      showToast(`Quedaron juntos en ${twin.name}`);
      renderMoves();
      return;
    }
    await db.saveProduct(current.pantry, current.productId, { name, category: current.category, min: current.min, none: current.units, brands: current.brands, removed: current.removed });
  } else {
    const total = editingTotal();
    const brand = current.brands.find((b) => b.units > 0) ?? current.brands[0] ?? null;
    // Con código, otra marca de algo que ya está suma ahí; escrito a mano, solo si se llama igual.
    const same = findSame(data, name, current.pantry);
    if (same && (current.barcode || normalize(same.name) === normalize(name))) {
      if (current.barcode) await db.addBarcode(current.pantry, same.id, current.barcode, brand);
      for (const part of [{ key: null, name: NO_BRAND, units: current.units }, ...current.brands]) {
        if (!part.units) continue;
        await db.changeStock(current.pantry, same.id, part.units, part.key ? part : null);
        if (current.fromMove) logMove(same.id, part.units, '', part.key ? part : null);
      }
      if (current.fromMove) clearMoveSearch();
      $('#product-dialog').close();
      showToast(`${same.name}: +${total}`);
      renderMoves();
      return;
    }
    const barcodes = current.barcode ? [current.barcode] : [];
    const brands = Object.fromEntries(current.brands.map((b) => [b.key, {
      name: b.name, units: b.units, codes: current.barcode && b === brand ? [current.barcode] : [],
    }]));
    const id = await db.createItem(current.pantry, { name, category: current.category, barcodes, units: total, min: current.min, brands });
    if (current.fromMove) {
      if (current.units) logMove(id, current.units);
      for (const b of current.brands) if (b.units) logMove(id, b.units, '', b);
      clearMoveSearch();
    }
  }
  $('#product-dialog').close();
  if (!current.productId) showToast(`${cleanName(name)}: agregado`);
  renderMoves();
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
        el('span', {}, `${summary.total} ${summary.total === 1 ? 'producto' : 'productos'}, `,
          toBuy ? el('span', { class: 'low' }, `${toBuy} para comprar`) : el('span', { class: 'ok' }, 'todo bien')),
        shared ? el('span', { class: 'shared' }, icon('people'), shared) : null),
      el('button', { type: 'button', class: 'icon-button pantry-edit', 'aria-label': `Editar ${pantry.name}: nombre o borrar`, title: 'Cambiar el nombre o borrar', onclick: () => openPantryEdit(pantry.id) }, icon('edit')),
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

// ---------- Una alacena: nombre, compartir, salir o borrar ----------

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
  const shared = sharedText(pantry);
  $('#pantry-share').replaceChildren(
    el('span', { class: 'badge-icon' }, icon('addPerson')),
    el('span', { class: 'text' }, el('strong', {}, 'Compartir'), el('small', {}, shared || 'Por ahora la ves solo vos')),
    icon('next'));
  $('#pantry-leave').hidden = mine;
  $('#pantry-delete').hidden = !mine;
}

$('#pantry-rename').addEventListener('click', async () => {
  const pantry = pantryById(shownPantry);
  const name = await askText('Nombre de la alacena', pantry.name);
  if (name) db.renamePantry(pantry.id, name);
});

$('#pantry-share').addEventListener('click', () => openShare(shownPantry));

// ---------- Compartir una alacena: invitar, invitaciones pendientes y personas ----------

const APP_LINK = 'https://mmunozpatino.github.io/lp-gamp/';
let sharePantry = null;

function openShare(id) {
  sharePantry = id;
  $('#share-email').value = '';
  $('#share-error').textContent = '';
  renderShare();
  openDialog($('#share-dialog'));
}

/** Mandarle (o volver a mandarle) a alguien el mensaje con el link: la invitación ya quedó anotada. */
async function sendInvite(pantry, email) {
  const text = inviteMessage(pantry.name, email, APP_LINK);
  try {
    if (navigator.share) await navigator.share({ title: 'LP Gamp', text });
    else {
      await navigator.clipboard.writeText(text);
      showToast('El mensaje quedó copiado: pegalo en un chat o un mail para mandárselo.');
    }
  } catch { /* no quiso compartir: la invitación igual quedó */ }
}

function renderShare() {
  const pantry = pantryById(sharePantry);
  if (!pantry) {
    $('#share-dialog').close();
    return;
  }
  const mine = pantry.owner === user.uid;
  const people = peopleOf(pantry, user.uid);
  const invites = pantry.invites ?? [];
  $('#share-title').textContent = `Compartir ${pantry.name}`;
  $('#share-demo').hidden = !user.demo;
  $('#share-pending-title').hidden = !invites.length;
  $('#share-pending').hidden = !invites.length;
  $('#share-pending').replaceChildren(...invites.map((email) => el('div', { class: 'row' },
    el('div', { class: 'avatar pending', 'aria-hidden': 'true' }, '?'),
    el('div', { class: 'row-main' },
      el('span', { class: 'row-name' }, email),
      el('span', { class: 'row-sub low' }, 'Todavía no aceptó')),
    el('button', { type: 'button', class: 'icon-button soft', 'aria-label': `Volver a mandarle el mensaje a ${email}`, onclick: () => sendInvite(pantry, email) }, icon('share')),
    el('button', {
      type: 'button', class: 'button small', onclick: async () => {
        await db.cancelInvite(pantry.id, email);
        showToast(`Invitación a ${email} cancelada`);
      },
    }, 'Cancelar'))));
  $('#share-people').replaceChildren(...people.map((person) => el('div', { class: 'row' },
    avatar(person, person.me ? '' : 'alt', 'div'),
    el('div', { class: 'row-main' },
      el('span', { class: 'row-name' }, person.me ? `${person.name} (vos)` : person.name),
      el('span', { class: 'row-sub' }, [person.owner ? 'La creó' : '', person.email].filter(Boolean).join(', '))),
    mine && !person.me ? el('button', {
      type: 'button', class: 'button small danger', onclick: async () => {
        const ok = await confirmAction(`¿Sacar a ${person.name}?`, `Deja de ver ${pantry.name}. Podés volver a invitarla cuando quieras.`, 'Sacar');
        if (ok) db.removeMember(pantry.id, person.uid);
      },
    }, 'Sacar') : null)));
  $('#share-alone').hidden = people.length > 1 || invites.length > 0;
}

$('#share-email').addEventListener('input', () => { $('#share-error').textContent = ''; });

$('#share-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const pantry = pantryById(sharePantry);
  const { email, error } = checkInvite(pantry, $('#share-email').value);
  if (error) {
    $('#share-error').textContent = error;
    return;
  }
  await db.invite(pantry.id, email);
  $('#share-email').value = '';
  $('#share-email').blur();
  showToast(`Invitaste a ${email}`);
  await sendInvite(pantry, email);
});

$('#pantry-leave').addEventListener('click', () => leavePantry(pantryById(shownPantry)));
$('#pantry-delete').addEventListener('click', () => deletePantry(pantryById(shownPantry)));

/** Salir de una alacena de otra persona (con confirmación). Devuelve si salió. */
async function leavePantry(pantry) {
  const ok = await confirmAction(`¿Salir de ${pantry.name}?`, `Dejás de verla. ${ownerName(pantry)} puede volver a invitarte.`, 'Salir');
  if (!ok) return false;
  closePantryDialogs();
  await db.leavePantry(pantry.id);
  showToast(`Saliste de ${pantry.name}.`);
  return true;
}

/** Borrar una alacena con todo lo que tiene (solo quien la creó; con confirmación). Devuelve si la borró. */
async function deletePantry(pantry) {
  const ok = await confirmAction(`¿Borrar ${pantry.name}?`, deletePantryWarning(data, pantry.id, user.uid), 'Borrar para siempre');
  if (!ok) return false;
  closePantryDialogs();
  // Si era la única, se empieza con una nueva (como la primera vez).
  if (pantries().length === 1) creatingFirstPantry = false;
  await db.deletePantry(pantry.id);
  showToast(`${pantry.name}: borrada.`);
  return true;
}

function closePantryDialogs() {
  ['#pantry-edit-dialog', '#pantry-dialog'].forEach((id) => { if ($(id).open) $(id).close(); });
}

// ---------- Editar una alacena: nombre, y borrarla o salir ----------

ICONS.edit = 'M4 20h4L19 9a2.8 2.8 0 0 0-4-4L4 16v4zM13.5 6.5l4 4';
let editingPantry = null;

function openPantryEdit(id) {
  const pantry = pantryById(id);
  if (!pantry) return;
  editingPantry = id;
  const can = pantryActions(pantry, user.uid);
  $('#pantry-edit-name').value = pantry.name;
  $('#pantry-edit-delete').hidden = !can.delete;
  $('#pantry-edit-leave').hidden = !can.leave;
  $('#pantry-edit-danger-hint').textContent = can.delete
    ? 'Borrarla saca todos sus productos y sus listas del super, también para quienes la comparten con vos.'
    : `La creó ${ownerName(pantry)} y solo quien la creó puede borrarla. Vos podés salir y dejar de verla.`;
  openDialog($('#pantry-edit-dialog'));
}

$('#pantry-edit-form').addEventListener('submit', () => {
  const pantry = pantryById(editingPantry);
  const name = cleanName($('#pantry-edit-name').value);
  if (pantry && name && name !== pantry.name) {
    db.renamePantry(pantry.id, name);
    showToast(`Ahora se llama ${name}.`);
  }
});
$('#pantry-edit-delete').addEventListener('click', () => deletePantry(pantryById(editingPantry)));
$('#pantry-edit-leave').addEventListener('click', () => leavePantry(pantryById(editingPantry)));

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

// ---------- Lista del super ----------

/** Armar una lista nueva: lo que falta, con su cantidad, y lo que se agregue a mano. */
let build = null; // { lines: [{ key, name, product, qty, on, status, units }], open: Set de secciones abiertas }

/**
 * Las secciones de "Nueva lista": lo que falta (abierto y ya marcado), el resto de la alacena según cuántas quedan
 * (plegado) y lo anotado que no está en la alacena.
 */
const BUILD_SECTIONS = [
  ['out', 'Sin stock'],
  ['low', 'Queda poco'],
  ['one', 'Queda 1'],
  ['two', 'Quedan 2'],
  ['more', 'Quedan 3 o más'],
  ['extra', 'Además'],
];
const sectionOf = (line) => (line.status !== 'ok' ? line.status : line.units <= 1 ? 'one' : line.units === 2 ? 'two' : 'more');

function openBuild() {
  if (openList(data, pantryId)) {
    openListScreen();
    return;
  }
  const { out, low } = listSuggestions(data, pantryId);
  const rest = itemsOf(data, pantryId).filter((i) => i.status === 'ok');
  build = {
    lines: [
      ...[...out, ...low].map((i) => ({ key: i.product.id, name: i.product.name, product: i.product.id, qty: i.qty, on: true, status: i.status, units: i.units })),
      ...rest.map((i) => ({ key: i.product.id, name: i.product.name, product: i.product.id, qty: 1, on: false, status: 'ok', units: i.units }))
        .sort((a, b) => a.name.localeCompare(b.name, 'es', { sensitivity: 'base' })),
    ],
    open: new Set(['out', 'low', 'extra']),
  };
  $('#build-search').value = '';
  renderBuild();
  openDialog($('#build-dialog'));
}

function buildRow(line) {
  const sub = line.status === 'out' ? 'Sin stock' : line.status === 'low' ? `Queda${line.units === 1 ? '' : 'n'} ${line.units}`
    : line.status === 'ok' ? (sectionOf(line) === 'more' ? `Quedan ${line.units}` : null)
      : line.product ? (line.units ? unitsText(line.units) : 'Sin stock') : 'No está en la alacena';
  const step = (n) => { line.qty = Math.max(1, Math.min(99, line.qty + n)); renderBuild(); };
  return el('div', { class: `row build-line${line.on ? ' on' : ''}` },
    el('button', {
      type: 'button', class: 'check', role: 'checkbox', 'aria-checked': String(line.on), 'aria-label': `Llevar ${line.name}`,
      onclick: () => { line.on = !line.on; renderBuild(); },
    }, icon('check')),
    el('div', { class: 'row-main' },
      el('span', { class: 'row-name' }, line.name),
      sub ? el('span', { class: `row-sub ${line.status}` }, sub) : null),
    // La cantidad, solo para lo que se lleva.
    !line.on ? null : el('div', { class: 'stepper' },
      el('button', { type: 'button', 'aria-label': `Uno menos de ${line.name}`, onclick: () => step(-1) }, '−'),
      el('span', { class: 'n' }, String(line.qty)),
      el('button', { type: 'button', 'aria-label': `Uno más de ${line.name}`, onclick: () => step(1) }, '+')));
}

function renderBuild() {
  if (!build) return;
  $('#build-pantry').textContent = pantryById(pantryId)?.name ?? '';
  $('#build-date').textContent = formatDay(Date.now());
  const groups = BUILD_SECTIONS
    .map(([key, title]) => ({ key, title, lines: build.lines.filter((l) => sectionOf(l) === key) }))
    .filter((g) => g.lines.length);
  const missing = build.lines.some((l) => l.status === 'out' || l.status === 'low');
  $('#build-lines').replaceChildren(...[
    missing || !groups.length ? null : el('p', { class: 'hint' }, 'No falta nada en la alacena. Abrí una sección y marcá lo que quieras comprar, o buscalo arriba.'),
    ...groups.map(({ key, title, lines }) => {
      const open = build.open.has(key);
      const on = lines.filter((l) => l.on).length;
      return el('section', { class: `group build-group${open ? '' : ' closed'}` },
        el('button', {
          type: 'button',
          class: 'group-head',
          'aria-expanded': String(open),
          onclick: () => { if (open) build.open.delete(key); else build.open.add(key); renderBuild(); },
        }, icon('chevron'), el('span', { class: 'group-name' }, title), el('span', { class: 'group-count' }, `${on} de ${lines.length}`)),
        el('div', { class: 'rows' }, lines.map(buildRow)));
    })].filter(Boolean));
  renderBuildResults();
  const count = build.lines.filter((l) => l.on).length;
  $('#build-create').textContent = count ? `Crear lista con ${count} ${count === 1 ? 'cosa' : 'cosas'}` : 'Crear lista';
  $('#build-create').disabled = !count;
}

/** El producto de la alacena que se llama así (para poder sumarlo al terminar), o null. */
const productNamed = (name) => data.items.find((i) => i.pantry === pantryId && normalize(i.name) === normalize(name)) ?? null;

/**
 * Lo que se busca al armar la lista: productos de la alacena (tengan stock o no) que todavía no están, y si no hay
 * uno que se llame así, anotarlo tal cual.
 */
function renderBuildResults() {
  const text = $('#build-search').value.trim();
  // Lo que ya se lleva no aparece; tocar algo de la alacena lo marca y abre su sección, para verlo.
  const taken = build.lines.filter((l) => l.on).map((l) => l.product).filter(Boolean);
  const found = text ? listCandidates(data, pantryId, text, taken) : [];
  const add = (line) => {
    const known = line.product && build.lines.find((l) => l.product === line.product);
    if (known) known.on = true;
    else build.lines.push({ key: `extra${Date.now()}`, qty: 1, on: true, status: 'extra', ...line });
    build.open.add(sectionOf(known ?? { status: 'extra' }));
    $('#build-search').value = '';
    renderBuild();
  };
  const exact = text && (productNamed(text) || build.lines.some((l) => normalize(l.name) === normalize(text)));
  $('#build-results').replaceChildren(...[
    ...found.map(({ product, units, status }) => el('button', {
      type: 'button',
      class: 'row build-result',
      onclick: () => add({ name: product.name, product: product.id, units }),
    },
    el('span', { class: `dot ${status}`, 'aria-hidden': 'true' }),
    el('span', { class: 'row-main' },
      el('span', { class: 'row-name' }, product.name),
      el('span', { class: `row-sub ${status}` }, status === 'out' ? 'Sin stock' : unitsText(units))),
    el('span', { class: 'add-mark', 'aria-hidden': 'true' }, icon('plus')))),
    text && !exact ? el('button', {
      type: 'button',
      class: 'row build-result',
      onclick: () => add({ name: cleanName(text), product: null, units: 0 }),
    },
    el('span', { class: 'row-main' },
      el('span', { class: 'row-name' }, `Anotar "${cleanName(text)}"`),
      el('span', { class: 'row-sub' }, 'No está en la alacena')),
    el('span', { class: 'add-mark', 'aria-hidden': 'true' }, icon('plus'))) : null].filter(Boolean));
}

$('#build-search').addEventListener('input', () => { if (build) renderBuildResults(); });
$('#build-search').addEventListener('keydown', (event) => {
  if (event.key !== 'Enter') return;
  event.preventDefault();
  $('#build-results').querySelector('button')?.click();
});

$('#build-create').addEventListener('click', async () => {
  if (!build) return;
  const lines = build.lines.filter((l) => l.on).map(({ name, product, qty }) => ({ name, product, qty }));
  if (!lines.length) return;
  const open = openList(data, pantryId);
  if (open) for (const line of lines) await db.addListLine(pantryId, open.id, line);
  else await db.createList(pantryId, lines);
  build = null;
  $('#build-dialog').close();
  openListScreen();
});

/** Mientras se escribe un precio no se redibuja la lista (se perdería lo escrito); se hace al salir. */
let listDirty = false;

function lineRow(list, line) {
  const last = lastPrice(data, pantryId, line.name, list.createdAt);

  const input = el('input', {
    inputmode: 'decimal',
    placeholder: 'Precio',
    enterkeyhint: 'done',
    'aria-label': `Precio de ${line.name} (por unidad)`,
    value: line.price === null ? '' : line.price.toLocaleString('es-AR', { maximumFractionDigits: 2 }),
    onkeydown: (event) => { if (event.key === 'Enter') event.target.blur(); },
    onchange: (event) => {
      // Anotar el precio no lo pasa al carrito: eso se marca con la casilla.
      db.updateListLine(pantryId, list.id, line.id, { price: parsePrice(event.target.value) });
    },
  });
  // Arriba: la casilla, el nombre, el precio por unidad y la cantidad (el − / + de Alacena). Abajo, chiquito: el precio
  // de la vez anterior y, debajo de la cantidad, cuánto sale el renglón.
  // Con una sola, el − la saca de la lista (con "Deshacer").
  const step = (n) => {
    if (line.qty + n >= 1) return db.bumpListLine(pantryId, list.id, line.id, n);
    db.removeListLine(pantryId, list.id, line.id);
    showToast(`Sacaste ${line.name} de la lista`, () => db.restoreListLine(pantryId, list.id, line));
  };
  return el('div', { class: `row line${line.done ? ' done' : ''}` },
    el('div', { class: 'line-top' },
      el('button', {
        type: 'button', class: 'check', role: 'checkbox', 'aria-checked': String(line.done),
        'aria-label': line.done ? `Sacar del carrito: ${line.name}` : `Ya lo tengo: ${line.name}`,
        onclick: () => db.updateListLine(pantryId, list.id, line.id, { done: !line.done }),
      }, icon('check')),
      el('div', { class: 'row-main' }, el('span', { class: 'row-name' }, line.name)),
      el('label', { class: 'price' }, el('span', {}, '$'), input),
      el('div', { class: 'counter small' },
        el('button', { type: 'button', class: 'round', 'aria-label': line.qty <= 1 ? `Sacar ${line.name} de la lista` : `Una menos de ${line.name}`, onclick: () => step(-1) }, '−'),
        el('span', { class: 'units' }, String(line.qty)),
        el('button', { type: 'button', class: 'round plus', 'aria-label': `Una más de ${line.name}`, onclick: () => step(1) }, '+'))),
    el('div', { class: 'line-foot' },
      el('span', { class: 'line-last' }, last !== null ? `Antes ${formatMoney(last)}` : 'Primera vez'),
      el('span', { class: 'line-total' }, line.price !== null ? `Total ${formatMoney(lineCost(line))}` : '')));
}

function listText(list) {
  const lines = listLines(list);
  const summary = listSummary(list);
  return [
    `Lista del super · ${formatDay(list.createdAt)}`,
    ...lines.map((l) => `${l.done ? '✓' : '•'} ${l.name}${l.qty > 1 ? ` x${l.qty}` : ''}${l.done && l.price !== null ? ` — ${formatMoney(lineCost(l))}` : ''}`),
    summary.total ? `Total: ${formatMoney(summary.total)}` : '',
  ].filter(Boolean).join('\n');
}

async function shareText(text) {
  try {
    if (navigator.share) await navigator.share({ title: 'LP Gamp', text });
    else {
      await navigator.clipboard.writeText(text);
      showToast('Quedó copiada para pegarla donde quieras.');
    }
  } catch { /* no quiso compartir */ }
}

function renderListTab() {
  const root = $('#tab-list');
  if (root.contains(document.activeElement) && document.activeElement.tagName === 'INPUT') {
    listDirty = true;
    return;
  }
  listDirty = false;
  const pantry = pantryById(pantryId);
  const list = openList(data, pantryId);
  if (!list) {
    // Se terminó o se borró (también desde otro celular): se vuelve a donde estaba.
    if ($('#list-dialog').open) $('#list-dialog').close();
    return;
  }
  const lines = listLines(list);
  const pending = lines.filter((l) => !l.done);
  const done = lines.filter((l) => l.done);
  const summary = listSummary(list);
  const today = formatDay(list.createdAt) === formatDay(Date.now());
  root.replaceChildren(
    el('header', { class: 'list-head' },
      el('div', { class: 'top' },
        el('button', { type: 'button', class: 'back-link', onclick: () => $('#list-dialog').close() },
          icon('back'), el('span', {}, `Lista del super de ${pantry.name}`)),
        el('div', { class: 'topbar-actions' },
          el('button', { type: 'button', class: 'icon-button', 'aria-label': 'Compartir la lista', onclick: () => shareText(listText(list)) }, icon('share')),
          el('button', {
            type: 'button', class: 'icon-button', 'aria-label': 'Borrar esta lista', onclick: async () => {
              const ok = await confirmAction('¿Borrar esta lista?', 'Se borra sin guardarse en las anteriores.', 'Borrar');
              if (ok) db.deleteList(pantryId, list.id);
            },
          }, icon('trash')))),
      el('h1', {}, formatDay(list.createdAt)),
      el('p', { class: 'hint' }, `Armada ${today ? 'hoy' : ''} a las ${formatTime(list.createdAt)}`.replace('  ', ' ')),
      el('div', { class: 'progress' },
        el('div', { class: 'bar' }, el('span', { style: `width: ${summary.count ? Math.round((summary.done / summary.count) * 100) : 0}%` })),
        el('span', {}, `${summary.done} de ${summary.count}`))),
    el('div', { class: 'list-body' },
      pending.length ? el('h3', { class: 'section-title' }, 'Falta') : null,
      pending.length ? el('div', { class: 'rows' }, pending.map((l) => lineRow(list, l))) : null,
      !pending.length && lines.length ? el('p', { class: 'hint' }, '¡Ya está todo en el carrito!') : null,
      done.length ? el('h3', { class: 'section-title ok' }, 'En el carrito') : null,
      done.length ? el('div', { class: 'rows' }, done.map((l) => lineRow(list, l))) : null,
      el('button', {
        type: 'button', class: 'dashed', onclick: async () => {
          const name = await askText('Agregar a la lista', '', { placeholder: 'Pan, tomates…' });
          if (name) db.addListLine(pantryId, list.id, { name, product: productNamed(name)?.id ?? null });
        },
      }, '+ Agregar a la lista')),
    el('div', { class: 'list-footer ticket-top' },
      el('div', { class: 'total-line' }, el('span', {}, 'Gastado hasta ahora'), el('span', { class: 'big' }, formatMoney(summary.total))),
      el('div', { class: 'finish-row' },
        el('button', { type: 'button', class: 'button soft large', onclick: () => finishCurrent(false) }, 'Solo terminar'),
        el('button', { type: 'button', class: 'button primary large', onclick: () => finishCurrent(true) }, `Sumar a ${pantry.name} y terminar`)),
      el('p', { class: 'hint center' }, 'Las dos guardan la lista con la fecha y los precios.')));
}

$('#tab-list').addEventListener('focusout', () => setTimeout(() => {
  if (listDirty && !$('#tab-list').contains(document.activeElement)) renderListTab();
}, 0));

/** Termina la lista en curso; con `add`, suma a la alacena lo que está en el carrito. */
async function finishCurrent(add) {
  const list = openList(data, pantryId);
  if (!list) return;
  const pantry = pantryById(pantryId);
  const bought = listLines(list).filter((l) => l.done);
  if (!bought.length) {
    const ok = await confirmAction('¿Terminar la lista?', 'No marcaste nada en el carrito. Igual queda guardada en las anteriores.', 'Terminar');
    if (!ok) return;
  }
  if (add) {
    for (const line of bought) {
      let item = line.product ? data.items.find((i) => i.id === line.product && i.pantry === pantryId) : null;
      item ??= findSame(data, line.name, pantryId);
      if (item) await db.changeStock(pantryId, item.id, line.qty, null, 'lista');
      else await db.createItem(pantryId, { name: line.name, category: typeOf(line.name)?.category ?? '', units: line.qty, from: 'lista' });
    }
  }
  await db.finishList(pantryId, list.id, add);
  if ($('#list-dialog').open) $('#list-dialog').close();
  showTab('history');
  showToast(add && bought.length ? `Listo: lo del carrito se sumó a ${pantry.name}.` : 'Lista guardada en las anteriores.');
}

// ---------- Listas anteriores ----------

const weekday = (time) => new Date(time).toLocaleDateString('es-AR', { weekday: 'short' }).replace('.', '');

function renderHistory() {
  const root = $('#tab-history');
  const pantry = pantryById(pantryId);
  const open = openList(data, pantryId);
  const months = pastLists(data, pantryId);
  const current = open ? listSummary(open) : null;
  root.replaceChildren(
    el('header', { class: 'page-head' }, el('h1', {}, 'Listas'), el('p', { class: 'hint' }, `De ${pantry.name}`)),
    el('div', { class: 'list-body' },
      open ? el('button', { type: 'button', class: 'list-banner current-card', onclick: openListScreen },
        el('span', { class: 'badge-icon day' }, el('span', { class: 'big' }, String(new Date(open.createdAt).getDate())), el('small', {}, weekday(open.createdAt))),
        el('span', { class: 'text' },
          el('small', { class: 'kicker' }, 'En curso'),
          el('strong', {}, formatDay(open.createdAt)),
          el('small', {}, `${current.done} de ${current.count} en el carrito, ${formatMoney(current.total)}`)),
        icon('next')) : null,
      months.map(({ month, total, lists }) => el('section', { class: 'ticket' },
        el('h2', { class: 'ticket-head' }, el('span', {}, month), el('span', { class: 'month-total' }, `${formatMoney(total)} en ${lists.length} ${lists.length === 1 ? 'compra' : 'compras'}`)),
        el('div', { class: 'ticket-rows' }, lists.map((list) => {
          const s = listSummary(list);
          return el('button', { type: 'button', class: 'row history-row', onclick: () => openPast(list.id) },
            el('span', { class: 'day-box' }, el('span', { class: 'big' }, String(new Date(list.createdAt).getDate())), el('small', {}, weekday(list.createdAt))),
            el('span', { class: 'row-main' },
              el('span', { class: 'row-name' }, formatDay(list.createdAt)),
              el('span', { class: 'row-sub' }, `${s.done} de ${s.count} compradas${list.added ? `, sumada a ${pantry.name}` : ''}`)),
            el('span', { class: 'amount' }, formatMoney(s.total)));
        })))),
      !open && !months.length ? el('div', { class: 'empty' },
        el('strong', {}, 'Todavía no hay listas'),
        'Tocá el + de abajo para armarla con lo que falta. Cuando la termines queda acá, con la fecha y lo que gastaste.') : null));
}

let shownList = null;

function openPast(id) {
  shownList = id;
  renderPast();
  openDialog($('#past-dialog'));
}

function renderPast() {
  const list = data.lists.find((l) => l.id === shownList);
  if (!list) {
    $('#past-dialog').close();
    return;
  }
  const pantry = pantryById(list.pantry);
  const lines = listLines(list);
  const summary = listSummary(list);
  $('#past-pantry').textContent = pantry?.name ?? '';
  $('#past-title').textContent = formatDay(list.createdAt);
  $('#past-body').replaceChildren(
    el('div', { class: 'past-total' },
      el('div', {}, el('p', { class: 'hint' }, 'Total'), el('span', { class: 'big' }, formatMoney(summary.total))),
      el('div', { style: 'text-align: right' },
        el('strong', {}, `${summary.done} de ${summary.count} compradas`),
        el('p', { class: 'hint' }, list.added ? `Sumada a ${pantry?.name ?? 'la alacena'}` : 'No se sumó a la alacena'))),
    el('div', { class: 'rows' }, lines.map((line) => {
      const last = line.done && line.price !== null ? lastPrice(data, list.pantry, line.name, list.createdAt) : null;
      const change = last ? Math.round(((line.price - last) / last) * 100) : 0;
      const sub = !line.done ? 'No se compró' : line.price === null ? `${line.qty}, sin precio` : `${line.qty} × ${formatMoney(line.price)}`;
      return el('div', { class: `row line${line.done ? '' : ' skipped'}` },
        el('span', { class: `dot ${line.done ? 'ok' : 'out'}`, 'aria-hidden': 'true' }),
        el('div', { class: 'row-main' }, el('span', { class: 'row-name' }, line.name), el('span', { class: 'row-sub' }, sub)),
        line.done && line.price !== null ? el('div', { class: 'paid' },
          el('strong', {}, formatMoney(lineCost(line))),
          change ? el('span', { class: `trend ${change > 0 ? 'up' : 'down'}` }, `${change > 0 ? '↑' : '↓'} ${Math.abs(change)}% que la vez anterior`) : null) : null);
    })));
}

$('#new-list').addEventListener('click', openBuild);

$('#past-share').addEventListener('click', () => {
  const list = data.lists.find((l) => l.id === shownList);
  if (list) shareText(listText(list));
});

$('#past-repeat').addEventListener('click', async () => {
  const list = data.lists.find((l) => l.id === shownList);
  if (!list) return;
  const lines = listLines(list).map(({ name, product, qty }) => ({
    name, qty, product: product && data.items.some((i) => i.id === product && i.pantry === list.pantry) ? product : productNamed(name)?.id ?? null,
  }));
  if (list.pantry !== pantryId) selectPantry(list.pantry);
  const open = openList(data, list.pantry);
  if (open) for (const line of lines) await db.addListLine(list.pantry, open.id, line);
  else await db.createList(list.pantry, lines);
  $('#past-dialog').close();
  showToast(open ? 'Se sumó a la lista en curso.' : 'Lista nueva armada.');
  openListScreen();
});

$('#past-delete').addEventListener('click', async () => {
  const list = data.lists.find((l) => l.id === shownList);
  if (!list) return;
  const ok = await confirmAction('¿Borrar esta lista?', `La lista del ${formatDay(list.createdAt)} se borra de las anteriores. No se puede deshacer.`, 'Borrar');
  if (!ok) return;
  $('#past-dialog').close();
  db.deleteList(list.pantry, list.id);
});

// ---------- Tema: claro, oscuro o como el celular ----------

function applyTheme() {
  const choice = load(KEYS.theme) ?? 'auto';
  if (choice === 'auto') delete document.documentElement.dataset.theme;
  else document.documentElement.dataset.theme = choice;
  const bg = getComputedStyle(document.documentElement).getPropertyValue('--bg').trim();
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', bg);
}

function renderTheme() {
  const choice = load(KEYS.theme) ?? 'auto';
  $('#theme-choice').querySelectorAll('button').forEach((b) => b.setAttribute('aria-checked', String(b.dataset.theme === choice)));
}

$('#theme-choice').addEventListener('click', (event) => {
  const value = event.target.closest('button')?.dataset.theme;
  if (!value) return;
  save(KEYS.theme, value);
  applyTheme();
  renderTheme();
});
matchMedia('(prefers-color-scheme: dark)').addEventListener('change', applyTheme);
applyTheme();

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

// Modo de prueba elegido a propósito: datos aparte, en este dispositivo. Se recarga para cambiar de dónde se lee.
$('#try-test-mode').addEventListener('click', () => {
  db.setTestMode(true);
  location.reload();
});

$('#enter-test-mode').addEventListener('click', async () => {
  const ok = await confirmAction('¿Usar el modo de prueba?',
    'Vas a ver alacenas de prueba, que quedan solo en este dispositivo y nunca pasan a tu cuenta. Tus datos no se tocan. Para volver: Ajustes > Salir del modo de prueba.',
    'Usar modo de prueba', { danger: false });
  if (!ok) return;
  db.setTestMode(true);
  location.reload();
});

$('#leave-test-mode').addEventListener('click', () => {
  db.setTestMode(false);
  location.reload();
});

$('#sign-out').addEventListener('click', async () => {
  const ok = await confirmAction('¿Cerrar sesión?', 'Tus alacenas quedan guardadas en tu cuenta de Google.', 'Cerrar sesión');
  if (!ok) return;
  $('#settings-dialog').close();
  await push.forgetDevice();
  await db.signOutUser();
});

// ---------- Notificaciones ----------
// Ajustes > Notificaciones: activarlas en este celular (recién ahí se pide el permiso de Android), qué tipos y en qué
// alacenas. Lo que hace una se avisa siempre (si la alacena es compartida): ver push.js.

function renderNotifySummary() {
  const prefs = push.prefs();
  $('#notify-summary').textContent = !push.canReceive()
    ? (db.demoMode ? 'En modo de prueba no hay notificaciones.' : 'Llegan a la app de Android. Desde acá igual les avisás a las demás lo que hacés.')
    : prefs.on ? 'Activadas en este celular.' : 'Apagadas en este celular.';
}

function switchRow(label, hint, checked, onToggle) {
  const button = el('button', { type: 'button', class: 'switch', role: 'switch', 'aria-checked': String(checked), 'aria-label': label });
  button.addEventListener('click', async () => {
    const next = button.getAttribute('aria-checked') !== 'true';
    button.setAttribute('aria-checked', String(next));
    try {
      await onToggle(next);
    } catch (error) {
      button.setAttribute('aria-checked', String(!next));
      showToast(`No se pudo guardar: ${error.message ?? error}`);
    }
  });
  return el('div', { class: 'switch-row' },
    el('div', { class: 'switch-text' }, el('strong', {}, label), hint ? el('p', { class: 'hint' }, hint) : null),
    button);
}

function sharedWith(pantry) {
  const others = (pantry.members?.length ?? 1) - 1;
  if (others > 0) return `La compartís con ${others === 1 ? 'una persona' : `${others} personas`}`;
  return pantry.invites?.length ? 'Invitaste a alguien que todavía no entró' : 'Por ahora la ves solo vos';
}

function notifyStatus(text, kind = '') {
  const status = $('#notify-status');
  status.textContent = text;
  status.className = `notify-status hint${kind ? ` ${kind}` : ''}`;
  status.hidden = !text;
}

async function renderNotify() {
  const prefs = push.prefs();
  const main = $('#notify-main');
  const permission = await push.permission().catch(() => 'unsupported');
  main.disabled = permission === 'unsupported';
  main.setAttribute('aria-checked', String(prefs.on && permission === 'granted'));
  $('#notify-denied').hidden = true;
  if (permission === 'unsupported') {
    notifyStatus(db.demoMode ? 'En modo de prueba no hay notificaciones: probalas con tu cuenta.'
      : 'Las notificaciones llegan a la app de Android: activalas desde el celular. Desde acá igual les avisás a las demás lo que hacés.');
  } else if (prefs.on && permission !== 'granted') {
    notifyStatus('Android no deja que LP Gamp muestre notificaciones. Para recibirlas:', 'warn');
    $('#notify-denied').hidden = false;
  } else {
    notifyStatus('');
  }
  $('#notify-types').replaceChildren(...NOTIFY_TYPES.map((type) => switchRow(type.label, type.hint, prefs.types[type.key],
    (on) => push.update({ types: { ...push.prefs().types, [type.key]: on } }))));
  const list = pantries();
  $('#notify-pantries').replaceChildren(...list.map((pantry) => switchRow(pantry.name,
    sharedWith(pantry),
    !prefs.off.includes(pantry.id),
    (on) => {
      const off = push.prefs().off.filter((id) => id !== pantry.id);
      return push.update({ off: on ? off : [...off, pantry.id] });
    })));
  const dim = !(prefs.on && permission === 'granted');
  $('#notify-types').classList.toggle('off', dim);
  $('#notify-pantries').classList.toggle('off', dim);
}

$('#open-notify').addEventListener('click', () => {
  renderNotify();
  openDialog($('#notify-dialog'));
});

$('#notify-main').addEventListener('click', async () => {
  const main = $('#notify-main');
  const turnOn = main.getAttribute('aria-checked') !== 'true';
  main.disabled = true;
  try {
    if (turnOn) {
      notifyStatus('Activando…');
      const result = await push.enable();
      if (result === 'denied') {
        await push.update({ on: true }); // queda pedida: al dar el permiso en Android, se activa sola al volver
        await renderNotify();
        return;
      }
      showToast('Notificaciones activadas.');
    } else {
      await push.disable();
      showToast('Notificaciones apagadas en este celular.');
    }
    await renderNotify();
  } catch (error) {
    await renderNotify();
    notifyStatus(`No se pudo: ${error.message ?? error}`, 'warn');
  } finally {
    main.disabled = !push.canReceive();
    renderNotifySummary();
  }
});

// Volver de los Ajustes de Android con el permiso dado: se activan solas.
document.addEventListener('visibilitychange', async () => {
  if (document.visibilityState !== 'visible' || !push.canReceive() || !push.waitingPermission()) return;
  if ((await push.permission()) !== 'granted') return;
  await push.enable().catch(() => {});
  if ($('#notify-dialog').open) renderNotify();
});

/** Se tocó una notificación: abre la alacena (o la invitación, que se ve arriba de todo). */
function openFromNotification({ tipo, alacena } = {}) {
  scanFromWidget = false; // se cierra para ir a la alacena, no para salir
  for (const dialog of [...dialogStack].reverse()) dialog.close();
  if (tipo === 'invitacion') {
    showTab('pantry');
    window.scrollTo(0, 0);
    return;
  }
  if (alacena && pantryById(alacena)) selectPantry(alacena);
  showTab('pantry');
}

// ---------- Conectar un asistente de IA ----------

/**
 * La dirección del conector de LP Gamp para asistentes de IA (el servidor MCP de mcp/, en Cloudflare). Sirve para
 * cualquier asistente que acepte servidores MCP remotos. En null, la tarjeta de Ajustes no se muestra.
 */
const AGENT_CONNECTOR_URL = 'https://lp-gamp-mcp.ladypurple.workers.dev/mcp';

function setupAgentCard() {
  $('#agent-card').hidden = !AGENT_CONNECTOR_URL;
}

/** Muestra la guía de un asistente (gemini, claude u otro). */
function showAgentGuide(agent) {
  $('#agent-choice').querySelectorAll('button').forEach((b) => b.setAttribute('aria-checked', String(b.dataset.agent === agent)));
  document.querySelectorAll('[data-agent-guide]').forEach((card) => { card.hidden = card.dataset.agentGuide !== agent; });
}

$('#open-agent').addEventListener('click', () => {
  $('#agent-url').textContent = AGENT_CONNECTOR_URL;
  $('#agent-demo').hidden = !db.demoMode && !db.testModeChosen;
  $('#agent-share').hidden = !navigator.share;
  showAgentGuide('gemini');
  openDialog($('#agent-dialog'));
});

$('#agent-choice').addEventListener('click', (event) => {
  const agent = event.target.closest('button')?.dataset.agent;
  if (agent) showAgentGuide(agent);
});

$('#agent-copy').addEventListener('click', async () => {
  try {
    await navigator.clipboard.writeText(AGENT_CONNECTOR_URL);
    showToast('Dirección copiada: pegala en tu asistente.');
  } catch {
    showToast('No se pudo copiar: mantené apretada la dirección para copiarla.');
  }
});

$('#agent-share').addEventListener('click', async () => {
  const text = `Conector de LP Gamp para tu asistente de IA (servidor MCP): ${AGENT_CONNECTOR_URL}`;
  try {
    await navigator.share({ title: 'LP Gamp', text });
  } catch { /* no quiso compartir */ }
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
      if (!$('#update-dialog').open && (manual || load(KEYS.dismissed) !== tag)) whenNotMoving(() => showUpdateDialog(tag, notes));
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
  $('#update-dialog-from').textContent = buildInfo.version;
  $('#update-dialog-from').title = 'La que tenés';
  $('#update-dialog-to').textContent = versionOf(tag);
  $('#update-dialog-to').title = 'La nueva';
  const changes = parseReleaseNotes(notes);
  $('#update-dialog-notes').replaceChildren(...(changes.length ? [el('p', { class: 'eyebrow' }, 'Qué trae'), ...changeList(changes)] : []));
  $('#update-dialog-progress').textContent = '';
  $('#update-dialog-progress').classList.remove('error');
  showDownload($('#update-dialog-download'), null);
  $('#update-dialog-install').disabled = false;
  openDialog($('#update-dialog'));
}

$('#update-dialog').addEventListener('close', () => {
  if (availableTag) save(KEYS.dismissed, availableTag);
});

/**
 * La barra de la descarga. state: null (se esconde), 'preparing' (todavía sin tamaño: la barra va y viene),
 * 'progress' (con received y total) o 'done' (bajada y comprobada, se abre el instalador).
 */
function showDownload(node, progress) {
  if (!progress) {
    node.hidden = true;
    node.replaceChildren();
    return;
  }
  if (!node.firstChild) {
    node.append(
      el('div', { class: 'download-head' }, el('span', { class: 'download-label' }), el('span', { class: 'download-percent' })),
      el('div', { class: 'download-bar', role: 'progressbar', 'aria-label': 'Descarga de la versión nueva', 'aria-valuemin': '0', 'aria-valuemax': '100' }, el('span', { class: 'download-fill' })),
      el('p', { class: 'download-detail', 'aria-live': 'polite' }),
    );
  }
  node.hidden = false;
  const bar = node.querySelector('.download-bar');
  const { state, received = 0, total = 0 } = progress;
  const percent = state === 'done' ? 100 : total > 0 ? Math.min(100, Math.floor((received / total) * 100)) : null;
  node.dataset.state = state === 'progress' && percent === null ? 'preparing' : state;
  node.querySelector('.download-fill').style.width = percent === null ? '' : `${percent}%`;
  if (percent === null) bar.removeAttribute('aria-valuenow');
  else bar.setAttribute('aria-valuenow', String(percent));
  node.querySelector('.download-percent').textContent = percent === null ? '' : `${percent}%`;
  const version = availableTag ? ` ${versionOf(availableTag)}` : '';
  node.querySelector('.download-label').textContent =
    state === 'done' ? 'Lista y comprobada' : percent === null ? 'Preparando la descarga…' : `Bajando la versión${version}`;
  node.querySelector('.download-detail').textContent =
    state === 'done' ? 'Abriendo el instalador de Android…' : total > 0 ? `${megabytes(received)} de ${megabytes(total)}` : 'Conectando con GitHub…';
}

async function startInstall(statusNode, downloadNode, button) {
  const label = button.textContent;
  button.disabled = true;
  button.textContent = 'Bajando…';
  statusNode.classList.remove('error');
  statusNode.textContent = '';
  showDownload(downloadNode, { state: 'preparing' });
  try {
    await installUpdate((progress) => {
      if (progress?.state === 'progress') {
        showDownload(downloadNode, progress);
      } else if (progress?.state === 'permission') {
        showDownload(downloadNode, null);
        statusNode.textContent = 'Permití que LP Gamp instale apps y después tocá "Actualizar ahora" de nuevo.';
      } else if (progress?.state === 'installing') {
        showDownload(downloadNode, { state: 'done' });
      }
    });
  } catch (error) {
    showDownload(downloadNode, null);
    statusNode.textContent = `${error.message} Podés bajarla a mano desde GitHub.`;
    statusNode.classList.add('error');
  } finally {
    button.disabled = false;
    button.textContent = label;
  }
}

$('#update-dialog-install').addEventListener('click', () => startInstall($('#update-dialog-progress'), $('#update-dialog-download'), $('#update-dialog-install')));
$('#install-update').addEventListener('click', () => startInstall($('#update-status'), $('#update-download'), $('#install-update')));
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
    whenNotMoving(() => openDialog($('#news-dialog')));
  } else if (!seen || !db.isNative()) {
    save(KEYS.newsSeen, buildInfo.version);
  }
}

// ---------- Arranque ----------

db.subscribe((next) => {
  data = next;
  render();
  openFromWidget();
});

let appStarted = false;

/**
 * Al entrar con Google en un dispositivo que se usó en modo de prueba: ofrece pasar esos datos a la cuenta. Una sola
 * vez por dispositivo; si falla, vuelve a preguntar la próxima vez.
 */
async function offerDemoData() {
  if (!db.hasDemoDataToImport()) return;
  const ok = await confirmAction('Datos de prueba',
    'Tenés datos de prueba en este dispositivo (alacenas, productos y listas). ¿Pasarlos a tu cuenta?',
    'Pasarlos', { cancelLabel: 'No, gracias', danger: false });
  if (!ok) {
    db.skipDemoData();
    return;
  }
  // Se guarda en segundo plano: lo pasado ya se ve, y el aviso llega cuando el servidor lo guardó (sin conexión,
  // cuando vuelva). Esperar acá dejaría la pantalla cargando mientras tanto.
  const { pantries, items, done } = db.importDemoData();
  const many = (n, one, other) => `${n} ${n === 1 ? one : other}`;
  done.then(() => showToast(`Listo: ${many(pantries, 'alacena', 'alacenas')} y ${many(items, 'producto', 'productos')} en tu cuenta.`))
    .catch((error) => {
      console.error('Datos sin cuenta', error);
      showToast(`No se pudieron pasar los datos: ${error.message ?? error}. Se vuelve a ofrecer la próxima vez.`);
    });
  // Que las alacenas pasadas ya estén al mostrar la pantalla: si no, sin alacenas se crearía "Casa" vacía.
  await new Promise((resolve) => {
    const timer = setTimeout(finish, 3000);
    const stop = db.subscribe((next) => { if (next.pantries.length) finish(); });
    function finish() {
      clearTimeout(timer);
      queueMicrotask(() => stop());
      resolve();
    }
  });
}

db.start(async (signedIn) => {
  // Antes de mostrar la alacena: si no, sin alacenas se crearía "Casa" vacía antes de pasar las de prueba.
  if (signedIn && !signedIn.demo) await offerDemoData();
  user = signedIn;
  data = db.current();
  if (!user) {
    showView('login');
    return;
  }
  $('#account-name').textContent = user.name;
  $('#account-avatar').replaceChildren(avatar(user, 'large'));
  $('#account-email').textContent = db.testModeChosen ? 'Los datos de prueba quedan solo en este dispositivo, aparte de los de tu cuenta.'
    : user.demo ? 'Los datos quedan solo en este dispositivo.' : user.email;
  $('#sign-out').hidden = Boolean(user.demo);
  $('#enter-test-mode').hidden = !db.canEnterTestMode;
  $('#leave-test-mode').hidden = !db.testModeChosen;
  $('#demo-banner').textContent = db.testModeChosen
    ? 'Modo de prueba: estos datos no son los de tu cuenta y no pasan a ella. Para salir: Ajustes.'
    : 'Modo de prueba: los datos quedan solo en este dispositivo.';
  $('#demo-banner').hidden = !user.demo;
  showView('app');
  showTab(tab);
  openFromWidget();
  push.start(openFromNotification).catch((error) => console.error('Notificaciones', error));
  if (!appStarted) {
    appStarted = true;
    (async () => {
      buildInfo = await loadBuildInfo();
      await widgetTaken;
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
  if (document.visibilityState === 'visible' && buildInfo && Date.now() - lastUpdateCheck > UPDATE_ON_RETURN) checkUpdates();
});
