// Notificaciones push en la app. Dos partes:
// - Avisar: lo que hace una en una alacena compartida (db.onActivity) se junta unos segundos y se manda al servidor
//   (mcp/src/push.js), que lo junta por ráfaga y les avisa a las demás. Desde la app y desde la web, con cuenta.
// - Recibir: solo en la app de Android, si se activan en Ajustes > Notificaciones. El celular se registra en el
//   servidor con su token de Firebase Cloud Messaging y sus preferencias (qué tipos, qué alacenas).
// Qué se avisa y qué dice: notify.js.

import * as db from './db.js';
import { NOTIFY_PREFS_KEY, cleanPrefs } from './notify.js';

/** El servidor de LP Gamp en Cloudflare (el mismo de los asistentes de IA). */
export const PUSH_SERVER = 'https://lp-gamp-mcp.ladypurple.workers.dev';
const SEND_AFTER_MS = 2500;
const RETRY_AFTER_MS = 5000;

let plugin = null;
let started = false;

/** Si en este dispositivo se pueden recibir: la app de Android, con cuenta. */
export const canReceive = () => db.isNative() && !db.demoMode;

// Las preferencias son de cada cuenta en cada dispositivo: si entra otra persona en el mismo celular, empieza de cero.
const prefsKey = () => `${NOTIFY_PREFS_KEY}:${db.currentUser()?.uid ?? ''}`;
const tokenKey = () => `${NOTIFY_PREFS_KEY}:token:${db.currentUser()?.uid ?? ''}`;

/** Las preferencias de este dispositivo: { on, types, off }. */
export function prefs() {
  try {
    return cleanPrefs(JSON.parse(localStorage.getItem(prefsKey())));
  } catch {
    return cleanPrefs(null);
  }
}

function savePrefs(next) {
  localStorage.setItem(prefsKey(), JSON.stringify(cleanPrefs(next)));
}

async function messaging() {
  if (!plugin) plugin = (await import('./vendor/lib.js')).registerPlugin('FirebaseMessaging');
  return plugin;
}

async function post(path, body, { keepalive = false } = {}) {
  const token = await db.idToken();
  if (!token) throw new Error('Hay que entrar con Google.');
  const response = await fetch(`${PUSH_SERVER}${path}`, {
    method: 'POST',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: JSON.stringify(body),
    keepalive,
  });
  const json = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(json.error || `El servidor respondió ${response.status}.`);
    error.status = response.status;
    throw error;
  }
  return json;
}

// ---------- Recibir (Android) ----------

/** El permiso del sistema: 'granted', 'denied', 'prompt' (todavía no se pidió) o 'unsupported' (web, modo de prueba). */
export async function permission() {
  if (!canReceive()) return 'unsupported';
  const { receive } = await (await messaging()).checkPermissions();
  return receive === 'granted' ? 'granted' : receive === 'denied' ? 'denied' : 'prompt';
}

async function createChannels(m) {
  await m.createChannel({ id: 'invitaciones', name: 'Invitaciones', description: 'Cuando alguien te invita a una alacena', importance: 4 });
  await m.createChannel({ id: 'actividad', name: 'Lo que hacen las demás', description: 'Compras, usos, lo que se termina, listas y personas de tus alacenas compartidas', importance: 3 });
}

async function register(next) {
  const m = await messaging();
  const { token } = await m.getToken();
  localStorage.setItem(tokenKey(), token);
  await post('/push/dispositivo', { token, prefs: next });
}

/**
 * Las activa: pide el permiso de Android (recién ahora) y registra el celular. Devuelve 'on' o 'denied' (no dio
 * el permiso). Si el servidor no responde, tira el error y quedan apagadas.
 */
export async function enable() {
  const m = await messaging();
  let state = await permission();
  if (state !== 'granted') state = (await m.requestPermissions()).receive;
  if (state !== 'granted') return 'denied';
  await createChannels(m);
  const next = { ...prefs(), on: true };
  await register(next);
  savePrefs(next);
  return 'on';
}

/** Si se activaron pero falta el permiso de Android (todavía no se registró el celular). */
export const waitingPermission = () => prefs().on && !localStorage.getItem(tokenKey());

/** Las apaga en este celular (el servidor lo borra). */
export async function disable() {
  savePrefs({ ...prefs(), on: false });
  await forgetDevice();
}

/** Cambia qué tipos o qué alacenas: { types } o { off }. Se guarda acá y, si están activadas, en el servidor. */
export async function update(changes) {
  const next = cleanPrefs({ ...prefs(), ...changes });
  savePrefs(next);
  if (next.on && canReceive()) await register(next);
}

/** Antes de cerrar sesión: que no le lleguen más a este celular (las preferencias quedan para cuando vuelva). */
export async function forgetDevice() {
  const token = localStorage.getItem(tokenKey());
  if (!token) return;
  localStorage.removeItem(tokenKey());
  await post('/push/borrar', { token }).catch(() => {});
}

/**
 * Al entrar: escucha cuando se toca una notificación (onOpen({ tipo, alacena })) y, si están activadas, vuelve a
 * registrar el celular (el token de Firebase puede cambiar, o se entró con otra cuenta).
 */
export async function start(onOpen) {
  if (!canReceive()) return;
  const m = await messaging();
  if (!started) {
    started = true;
    await m.addListener('notificationActionPerformed', (event) => onOpen(event?.notification?.data ?? {}));
    await m.addListener('tokenReceived', () => {
      if (prefs().on) register(prefs()).catch(() => {});
    });
  }
  if (prefs().on) {
    if ((await permission()) === 'granted') register(prefs()).catch(() => {});
  }
}

// ---------- Avisar (app y web) ----------

const pending = new Map(); // alacena → [eventos]
let timer = null;

async function sendPantry(pantry, events, retry = true) {
  try {
    await post('/push/eventos', { pantry, events }, { keepalive: true });
  } catch (error) {
    // Lo recién escrito puede no haber llegado a Firestore (por ejemplo, al aceptar una invitación): una vez más.
    if (retry && (error.status === 403 || !error.status)) setTimeout(() => sendPantry(pantry, events, false), RETRY_AFTER_MS);
  }
}

function sendAll() {
  clearTimeout(timer);
  timer = null;
  const batch = [...pending];
  pending.clear();
  return Promise.all(batch.map(([pantry, events]) => sendPantry(pantry, events)));
}

/** Lo que hizo esta persona: se manda junto a los pocos segundos (o enseguida con { now }). */
function report(pantry, event, { now = false } = {}) {
  const shared = (db.current().pantries.find((p) => p.id === pantry)?.members?.length ?? 0) > 1;
  if (event.kind !== 'invitacion' && !shared) return undefined;
  if (!pending.has(pantry)) pending.set(pantry, []);
  pending.get(pantry).push(event);
  if (now) return sendAll();
  clearTimeout(timer);
  timer = setTimeout(sendAll, SEND_AFTER_MS);
  return undefined;
}

if (!db.demoMode) {
  db.onActivity(report);
  // Si se va de la app antes de los segundos de espera, que salga igual.
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden' && pending.size) sendAll();
  });
}
