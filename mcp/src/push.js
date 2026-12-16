// Notificaciones push de LP Gamp: la app avisa lo que hace (POST /push/eventos), acá se junta por persona y alacena y,
// cada minuto (el cron de wrangler.toml), se manda una sola notificación por ráfaga a las demás personas de la
// alacena, por Firebase Cloud Messaging (FCM). Qué avisar y qué dice: ui/notify.js.
//
//   POST /push/dispositivo  { token, prefs }  guarda este celular (token de FCM) y sus preferencias; prefs.on = false lo borra
//   POST /push/borrar       { token }         lo borra (al cerrar sesión)
//   POST /push/eventos      { pantry, events } lo que hizo la persona en esa alacena (ver ui/notify.js)
// Todas con `Authorization: Bearer <ID token de Firebase>` de la persona. La alacena se lee con ese token, así que las
// reglas de firestore.rules deciden: solo quien es parte de la alacena avisa, y solo a las demás personas de esa alacena.
//
// Guarda en D1 (binding DB): los celulares con sus preferencias y los eventos que esperan su minuto (se borran al
// mandar). Manda con una cuenta de servicio de Google que solo puede mandar notificaciones (secreto
// FCM_SERVICE_ACCOUNT, el JSON de la clave; nunca en el repo).

import { activityText, cleanEvent, cleanPrefs, inviteText, readyGroups, summarize, wants } from '../../ui/notify.js';
import { FirestoreError, firestore } from './firestore.js';

const MAX_EVENTS = 200;
const INVITE_AGAIN_MS = 10 * 60_000;
const QUEUE_TTL_MS = 24 * 60 * 60_000;

// ---------- Dónde se guarda (D1) ----------

const SCHEMA = [
  'CREATE TABLE IF NOT EXISTS devices (token TEXT PRIMARY KEY, uid TEXT NOT NULL, email TEXT NOT NULL, prefs TEXT NOT NULL, updated INTEGER NOT NULL)',
  'CREATE INDEX IF NOT EXISTS devices_uid ON devices (uid)',
  'CREATE INDEX IF NOT EXISTS devices_email ON devices (email)',
  'CREATE TABLE IF NOT EXISTS queue (id INTEGER PRIMARY KEY AUTOINCREMENT, grp TEXT NOT NULL, pantry TEXT NOT NULL, pantry_name TEXT NOT NULL, actor TEXT NOT NULL, actor_name TEXT NOT NULL, members TEXT NOT NULL, event TEXT NOT NULL, created INTEGER NOT NULL)',
  'CREATE TABLE IF NOT EXISTS invites_sent (key TEXT PRIMARY KEY, sent INTEGER NOT NULL)',
];

const ready = new WeakSet();

/** Las tablas en D1 (se crean solas la primera vez). */
export async function pushStore(db) {
  if (!ready.has(db)) {
    await db.batch(SCHEMA.map((sql) => db.prepare(sql)));
    ready.add(db);
  }
  const rows = async (stmt) => (await stmt.all()).results ?? [];
  const placeholders = (n) => Array(n).fill('?').join(', ');
  return {
    saveDevice: ({ token, uid, email, prefs }, now) => db.prepare(
      'INSERT INTO devices (token, uid, email, prefs, updated) VALUES (?, ?, ?, ?, ?) ON CONFLICT (token) DO UPDATE SET uid = excluded.uid, email = excluded.email, prefs = excluded.prefs, updated = excluded.updated',
    ).bind(token, uid, email, JSON.stringify(prefs), now).run(),
    deleteDevice: (token, uid) => db.prepare('DELETE FROM devices WHERE token = ? AND uid = ?').bind(token, uid).run(),
    forgetDevice: (token) => db.prepare('DELETE FROM devices WHERE token = ?').bind(token).run(),
    devicesOf: (uids) => (uids.length ? rows(db.prepare(`SELECT * FROM devices WHERE uid IN (${placeholders(uids.length)})`).bind(...uids)) : []),
    devicesByEmail: (email) => rows(db.prepare('SELECT * FROM devices WHERE email = ?').bind(email)),
    enqueue: (list) => (list.length ? db.batch(list.map((r) => db.prepare(
      'INSERT INTO queue (grp, pantry, pantry_name, actor, actor_name, members, event, created) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    ).bind(`${r.pantry}:${r.actor}`, r.pantry, r.pantryName, r.actor, r.actorName, JSON.stringify(r.members), JSON.stringify(r.event), r.created))) : null),
    queued: () => rows(db.prepare('SELECT * FROM queue ORDER BY id')),
    dropQueued: (grp, maxId) => db.prepare('DELETE FROM queue WHERE grp = ? AND id <= ?').bind(grp, maxId).run(),
    pruneQueue: (before) => db.prepare('DELETE FROM queue WHERE created < ?').bind(before).run(),
    /** true si esa invitación se puede avisar ahora (no se avisó hace poco); la marca como avisada. */
    async inviteAllowed(key, now) {
      const row = await db.prepare('SELECT sent FROM invites_sent WHERE key = ?').bind(key).first();
      if (row && now - row.sent < INVITE_AGAIN_MS) return false;
      await db.prepare('INSERT INTO invites_sent (key, sent) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET sent = excluded.sent').bind(key, now).run();
      return true;
    },
  };
}

// ---------- Quién es (con el ID token de Firebase) ----------

/** La persona del ID token: { uid, email, name }, o null si no vale. Lo dice Firebase (accounts:lookup). */
export async function verifyUser(firebase, idToken, fetchImpl = fetch) {
  if (!idToken) return null;
  const host = firebase.emulator?.auth ? `http://${firebase.emulator.auth}/identitytoolkit.googleapis.com` : 'https://identitytoolkit.googleapis.com';
  const response = await fetchImpl(`${host}/v1/accounts:lookup?key=${encodeURIComponent(firebase.apiKey)}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ idToken }),
  });
  if (!response.ok) return null;
  const user = (await response.json().catch(() => ({}))).users?.[0];
  if (!user?.localId) return null;
  return { uid: user.localId, email: String(user.email ?? '').toLowerCase(), name: user.displayName || user.email || '' };
}

// ---------- Firebase Cloud Messaging ----------

const b64url = (bytes) => btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const b64urlText = (text) => b64url(new TextEncoder().encode(text));
let cachedToken = null; // { email, token, expires }

/** Un token de acceso de Google para mandar notificaciones, firmado con la clave de la cuenta de servicio. */
async function accessToken(account, fetchImpl, now) {
  if (cachedToken && cachedToken.email === account.client_email && cachedToken.expires - 60_000 > now) return cachedToken.token;
  const iat = Math.floor(now / 1000);
  const audience = account.token_uri || 'https://oauth2.googleapis.com/token';
  const unsigned = `${b64urlText(JSON.stringify({ alg: 'RS256', typ: 'JWT' }))}.${b64urlText(JSON.stringify({
    iss: account.client_email, scope: 'https://www.googleapis.com/auth/firebase.messaging', aud: audience, iat, exp: iat + 3600,
  }))}`;
  const der = Uint8Array.from(atob(account.private_key.replace(/-----[^-]+-----|\s/g, '')), (c) => c.charCodeAt(0));
  const key = await crypto.subtle.importKey('pkcs8', der, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign']);
  const signature = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, new TextEncoder().encode(unsigned));
  const response = await fetchImpl(audience, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: `${unsigned}.${b64url(signature)}` }).toString(),
  });
  const json = await response.json().catch(() => ({}));
  if (!response.ok || !json.access_token) throw new Error(`Google no dio el token para notificar (${response.status}).`);
  cachedToken = { email: account.client_email, token: json.access_token, expires: now + Number(json.expires_in ?? 3600) * 1000 };
  return cachedToken.token;
}

/** Para los tests: olvida el token de acceso guardado. */
export const forgetAccessToken = () => { cachedToken = null; };

/**
 * Un cartero: send(device, { title, body }, data) manda una notificación a un celular. Si el token ya no vale (se
 * desinstaló la app, se borraron los datos), borra el celular. Sin cuenta de servicio, no manda nada.
 */
export function mailman(env, store, fetchImpl, now) {
  let account = null;
  try {
    account = env.FCM_SERVICE_ACCOUNT ? JSON.parse(env.FCM_SERVICE_ACCOUNT) : null;
  } catch {
    console.error('FCM_SERVICE_ACCOUNT no es el JSON de la clave.');
  }
  return async function send(device, text, data) {
    if (!account) {
      console.warn('Falta FCM_SERVICE_ACCOUNT: no se mandan notificaciones.');
      return false;
    }
    const token = await accessToken(account, fetchImpl, now);
    const response = await fetchImpl(`https://fcm.googleapis.com/v1/projects/${account.project_id}/messages:send`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
      body: JSON.stringify({
        message: {
          token: device.token,
          notification: text,
          data,
          android: { priority: 'high', notification: { channel_id: data.tipo === 'invitacion' ? 'invitaciones' : 'actividad' } },
        },
      }),
    });
    if (response.ok) return true;
    const json = await response.json().catch(() => ({}));
    const code = json?.error?.details?.find?.((d) => d.errorCode)?.errorCode ?? json?.error?.status;
    if (response.status === 404 || code === 'UNREGISTERED' || (response.status === 400 && code === 'INVALID_ARGUMENT')) {
      await store.forgetDevice(device.token);
      return false;
    }
    console.error(`FCM respondió ${response.status}: ${json?.error?.message ?? ''}`);
    return false;
  };
}

// ---------- Rutas ----------

const json = (body, status, headers) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store', ...headers } });

/** Atiende /push/... `headers`: los de CORS del servidor. */
export async function handlePush(request, env, firebase, deps, headers) {
  const reply = (body, status = 200) => json(body, status, headers);
  if (request.method !== 'POST') return reply({ error: 'Usá POST.' }, 405);
  if (!env.DB) return reply({ error: 'Las notificaciones todavía no están armadas en el servidor.' }, 503);
  if (!firebase) return reply({ error: 'Falta la configuración de Firebase del servidor.' }, 503);
  const idToken = (request.headers.get('authorization') ?? '').replace(/^Bearer\s+/i, '');
  const user = await verifyUser(firebase, idToken, deps.fetch);
  if (!user) return reply({ error: 'Hay que entrar con Google.' }, 401);
  let body;
  try {
    body = await request.json();
  } catch {
    return reply({ error: 'No es JSON.' }, 400);
  }
  const store = await pushStore(env.DB);
  const now = deps.now();
  const path = new URL(request.url).pathname;

  if (path === '/push/dispositivo' || path === '/push/borrar') {
    const token = typeof body?.token === 'string' ? body.token.trim() : '';
    if (!token || token.length > 4096) return reply({ error: 'Falta el token del celular.' }, 400);
    const prefs = cleanPrefs(body.prefs);
    if (path === '/push/borrar' || !prefs.on) {
      await store.deleteDevice(token, user.uid);
      return reply({ ok: true, on: false });
    }
    await store.saveDevice({ token, uid: user.uid, email: user.email, prefs }, now);
    return reply({ ok: true, on: true });
  }

  if (path === '/push/eventos') {
    const id = typeof body?.pantry === 'string' ? body.pantry : '';
    if (!/^[A-Za-z0-9_-]{1,64}$/.test(id)) return reply({ error: 'Falta la alacena.' }, 400);
    let pantry;
    try {
      pantry = await firestore(firebase, idToken, deps.fetch).get(`pantries/${id}`);
    } catch (error) {
      if (error instanceof FirestoreError && [403, 404].includes(error.status)) return reply({ error: 'No sos parte de esa alacena.' }, 403);
      throw error;
    }
    const members = Array.isArray(pantry?.members) ? pantry.members : [];
    if (!members.includes(user.uid)) return reply({ error: 'No sos parte de esa alacena.' }, 403);
    const actorName = pantry.people?.[user.uid]?.name || user.name;
    const pantryName = pantry.name || 'Alacena';
    const events = (Array.isArray(body.events) ? body.events : []).slice(0, MAX_EVENTS).map(cleanEvent).filter(Boolean);

    // Invitaciones: enseguida, a los celulares del mail invitado (si de verdad está invitado).
    let invited = 0;
    const send = mailman(env, store, deps.fetch, now);
    const invites = Array.isArray(pantry.invites) ? pantry.invites : [];
    for (const { email } of events.filter((e) => e.kind === 'invitacion')) {
      if (email === user.email || !invites.includes(email)) continue;
      if (!(await store.inviteAllowed(`${id}:${email}`, now))) continue;
      for (const device of await store.devicesByEmail(email)) {
        if (!wants(JSON.parse(device.prefs), 'invitaciones', '')) continue;
        try {
          if (await send(device, inviteText({ actor: actorName, pantry: pantryName }), { tipo: 'invitacion', alacena: id })) invited += 1;
        } catch (error) {
          console.error(error);
        }
      }
    }

    // Lo demás espera su minuto, si hay alguien más en la alacena.
    const rest = events.filter((e) => e.kind !== 'invitacion');
    const others = members.filter((uid) => uid !== user.uid);
    if (rest.length && others.length) {
      await store.enqueue(rest.map((event) => ({ pantry: id, pantryName, actor: user.uid, actorName, members, event, created: now })));
    }
    return reply({ ok: true, queued: others.length ? rest.length : 0, invited });
  }
  return reply({ error: 'No existe.' }, 404);
}

/** El cron (cada minuto): manda las ráfagas que ya terminaron. Devuelve cuántas notificaciones salieron. */
export async function flush(env, deps = {}) {
  if (!env.DB) return 0;
  const fetchImpl = deps.fetch ?? fetch;
  const now = (deps.now ?? Date.now)();
  const store = await pushStore(env.DB);
  await store.pruneQueue(now - QUEUE_TTL_MS);
  const rows = await store.queued();
  const send = mailman(env, store, fetchImpl, now);
  let sent = 0;
  for (const group of readyGroups(rows.map((r) => ({ group: r.grp, created: r.created })), now)) {
    const mine = rows.filter((r) => r.grp === group);
    const last = mine.at(-1);
    const summary = summarize(mine.map((r) => JSON.parse(r.event)));
    const others = JSON.parse(last.members).filter((uid) => uid !== last.actor);
    for (const device of await store.devicesOf(others)) {
      const prefs = cleanPrefs(JSON.parse(device.prefs));
      if (prefs.off.includes(last.pantry)) continue;
      const text = activityText(summary, { actor: last.actor_name, pantry: last.pantry_name }, prefs.types);
      if (!text) continue;
      try {
        if (await send(device, text, { tipo: 'actividad', alacena: last.pantry })) sent += 1;
      } catch (error) {
        console.error(error);
      }
    }
    await store.dropQueued(group, last.id);
  }
  return sent;
}
