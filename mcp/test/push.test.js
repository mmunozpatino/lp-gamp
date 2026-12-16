import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { handle } from '../src/server.js';
import { flush, forgetAccessToken } from '../src/push.js';
import { encodeFields } from '../src/firestore.js';

const ORIGIN = 'https://lp-gamp-mcp.ejemplo.workers.dev';
const firebaseConfig = { apiKey: 'clave-web', authDomain: 'lp-gamp.firebaseapp.com', projectId: 'lp-gamp' };

/** Una base D1 de mentira, sobre SQLite en memoria. */
function fakeD1() {
  const db = new DatabaseSync(':memory:');
  const stmt = (sql, args = []) => ({
    bind: (...values) => stmt(sql, values),
    run: async () => { db.prepare(sql).run(...args); return { success: true }; },
    all: async () => ({ results: db.prepare(sql).all(...args) }),
    first: async () => db.prepare(sql).get(...args) ?? null,
  });
  return { prepare: (sql) => stmt(sql), batch: async (list) => Promise.all(list.map((s) => s.run())), sql: db };
}

/** Una cuenta de servicio de mentira, con una clave RSA de verdad. */
async function serviceAccount() {
  const { privateKey } = await crypto.subtle.generateKey({ name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, true, ['sign', 'verify']);
  const der = Buffer.from(await crypto.subtle.exportKey('pkcs8', privateKey)).toString('base64');
  return JSON.stringify({ project_id: 'lp-gamp', client_email: 'notificar@lp-gamp.iam.gserviceaccount.com', private_key: `-----BEGIN PRIVATE KEY-----\n${der}\n-----END PRIVATE KEY-----\n` });
}

const USERS = {
  'token-juli': { localId: 'juli', email: 'juli@x.test', displayName: 'Julieta Pérez' },
  'token-mechi': { localId: 'mechi', email: 'mechi@x.test', displayName: 'Mechi' },
  'token-afuera': { localId: 'afuera', email: 'afuera@x.test', displayName: 'Afuera' },
};
const PANTRY = {
  name: 'Casa', owner: 'mechi', members: ['mechi', 'juli'],
  people: { mechi: { name: 'Mechi' }, juli: { name: 'Juli' } }, invites: ['nueva@x.test'],
};

/** Lo que responderían Google (login, token de acceso), Firestore y FCM. */
function fakeGoogle(sent, { unregistered = [] } = {}) {
  return async (url, init = {}) => {
    url = String(url);
    if (url.startsWith('https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=clave-web')) {
      const user = USERS[JSON.parse(init.body).idToken];
      return user ? Response.json({ users: [user] }) : Response.json({ error: { message: 'INVALID_ID_TOKEN' } }, { status: 400 });
    }
    if (url.endsWith('/documents/pantries/casa')) {
      const token = init.headers.authorization.replace('Bearer ', '');
      if (!['token-juli', 'token-mechi'].includes(token)) return Response.json({ error: { message: 'PERMISSION_DENIED' } }, { status: 403 });
      return Response.json({ name: 'projects/lp-gamp/databases/(default)/documents/pantries/casa', fields: encodeFields(PANTRY) });
    }
    if (url === 'https://oauth2.googleapis.com/token') {
      const assertion = new URLSearchParams(init.body).get('assertion');
      assert.equal(assertion.split('.').length, 3);
      return Response.json({ access_token: 'acceso', expires_in: 3600 });
    }
    if (url === 'https://fcm.googleapis.com/v1/projects/lp-gamp/messages:send') {
      assert.equal(init.headers.authorization, 'Bearer acceso');
      const { message } = JSON.parse(init.body);
      if (unregistered.includes(message.token)) return Response.json({ error: { status: 'NOT_FOUND', details: [{ errorCode: 'UNREGISTERED' }] } }, { status: 404 });
      sent.push(message);
      return Response.json({ name: 'ok' });
    }
    return new Response('no', { status: 404 });
  };
}

async function setup(options) {
  forgetAccessToken();
  const env = { SECRET: 'x'.repeat(40), DB: fakeD1(), FCM_SERVICE_ACCOUNT: await serviceAccount() };
  const sent = [];
  let now = 1_000_000;
  const deps = { firebaseConfig, fetch: fakeGoogle(sent, options), lookup: async () => null, now: () => now };
  const post = (path, token, body) => handle(new Request(`${ORIGIN}${path}`, {
    method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify(body),
  }), env, deps);
  return { env, sent, deps, post, tick: (ms) => { now += ms; }, flushNow: () => flush(env, deps) };
}

const on = { on: true };

test('push: sin entrar con Google, nada', async () => {
  const { post } = await setup();
  const response = await post('/push/dispositivo', 'token-trucho', { token: 'cel', prefs: on });
  assert.equal(response.status, 401);
});

test('push: sin la base D1, avisa que falta armarlo', async () => {
  const { deps } = await setup();
  const response = await handle(new Request(`${ORIGIN}/push/eventos`, { method: 'POST', body: '{}' }), { SECRET: 'x' }, deps);
  assert.equal(response.status, 503);
});

test('push: una ráfaga de 15 compras es una sola notificación, y no a quien las hizo', async () => {
  const { post, sent, tick, flushNow } = await setup();
  assert.equal((await post('/push/dispositivo', 'token-mechi', { token: 'cel-mechi', prefs: on })).status, 200);
  await post('/push/dispositivo', 'token-juli', { token: 'cel-juli', prefs: on });
  const events = Array.from({ length: 15 }, (_, i) => ({ kind: 'cambio', product: `Producto ${i}`, delta: 1, units: 1, min: 0 }));
  const response = await post('/push/eventos', 'token-juli', { pantry: 'casa', events });
  assert.deepEqual(await response.json(), { ok: true, queued: 15, invited: 0 });
  tick(30_000);
  assert.equal(await flushNow(), 0, 'todavía no pasó un minuto quieto');
  tick(31_000);
  assert.equal(await flushNow(), 1);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].token, 'cel-mechi');
  assert.deepEqual(sent[0].notification, { title: 'Casa', body: 'Juli cargó 15 productos' });
  assert.deepEqual(sent[0].data, { tipo: 'actividad', alacena: 'casa' });
  assert.equal(sent[0].android.notification.channel_id, 'actividad');
  tick(120_000);
  assert.equal(await flushNow(), 0, 'no se manda dos veces');
});

test('push: cada celular con sus tipos y sus alacenas', async () => {
  const { post, sent, tick, flushNow } = await setup();
  await post('/push/dispositivo', 'token-mechi', { token: 'cel-mechi', prefs: { on: true, types: { compras: false } } });
  await post('/push/eventos', 'token-juli', { pantry: 'casa', events: [
    { kind: 'cambio', product: 'Leche', delta: 2, units: 2, min: 0 },
    { kind: 'cambio', product: 'Yerba', delta: -1, units: 0, min: 0 },
  ] });
  tick(61_000);
  await flushNow();
  assert.equal(sent[0].notification.body, 'Juli usó Yerba. Se terminó Yerba');

  await post('/push/dispositivo', 'token-mechi', { token: 'cel-mechi', prefs: { on: true, off: ['casa'] } });
  await post('/push/eventos', 'token-juli', { pantry: 'casa', events: [{ kind: 'lista', action: 'empezo' }] });
  tick(61_000);
  assert.equal(await flushNow(), 0, 'Casa apagada');

  await post('/push/dispositivo', 'token-mechi', { token: 'cel-mechi', prefs: { on: false } });
  await post('/push/eventos', 'token-juli', { pantry: 'casa', events: [{ kind: 'lista', action: 'empezo' }] });
  tick(61_000);
  assert.equal(await flushNow(), 0, 'notificaciones apagadas: se borró el celular');
});

test('push: quien no es de la alacena no puede avisar', async () => {
  const { post } = await setup();
  const response = await post('/push/eventos', 'token-afuera', { pantry: 'casa', events: [{ kind: 'lista', action: 'empezo' }] });
  assert.equal(response.status, 403);
});

test('push: la invitación llega enseguida, solo si el mail está invitado, y no se repite al toque', async () => {
  const { env, post, sent, deps } = await setup();
  // La persona invitada ya usa LP Gamp con otra alacena: su celular está guardado con su mail.
  USERS['token-nueva'] = { localId: 'nueva', email: 'nueva@x.test', displayName: 'Nueva' };
  await post('/push/dispositivo', 'token-nueva', { token: 'cel-nueva', prefs: on });
  const invite = (email) => post('/push/eventos', 'token-mechi', { pantry: 'casa', events: [{ kind: 'invitacion', email }] });
  assert.equal((await (await invite('nueva@x.test')).json()).invited, 1);
  assert.deepEqual(sent[0].notification, { title: 'Te invitaron a una alacena', body: 'Mechi te invitó a Casa. Tocá para verla.' });
  assert.deepEqual(sent[0].data, { tipo: 'invitacion', alacena: 'casa' });
  assert.equal(sent[0].android.notification.channel_id, 'invitaciones');
  assert.equal((await (await invite('nueva@x.test')).json()).invited, 0, 'recién avisada');
  assert.equal((await (await invite('otra@x.test')).json()).invited, 0, 'no está invitada');
  assert.equal(await flush(env, deps), 0, 'las invitaciones no esperan en la cola');
});

test('push: un celular que ya no existe se borra', async () => {
  const { env, post, sent, tick, flushNow } = await setup({ unregistered: ['cel-viejo'] });
  await post('/push/dispositivo', 'token-mechi', { token: 'cel-viejo', prefs: on });
  await post('/push/eventos', 'token-juli', { pantry: 'casa', events: [{ kind: 'lista', action: 'empezo' }] });
  tick(61_000);
  assert.equal(await flushNow(), 0);
  assert.equal(sent.length, 0);
  assert.equal(env.DB.sql.prepare('SELECT COUNT(*) AS n FROM devices').get().n, 0);
});

test('push: borrar el celular al cerrar sesión', async () => {
  const { env, post } = await setup();
  await post('/push/dispositivo', 'token-mechi', { token: 'cel-mechi', prefs: on });
  await post('/push/borrar', 'token-juli', { token: 'cel-mechi' });
  assert.equal(env.DB.sql.prepare('SELECT COUNT(*) AS n FROM devices').get().n, 1, 'solo su dueña lo borra');
  await post('/push/borrar', 'token-mechi', { token: 'cel-mechi' });
  assert.equal(env.DB.sql.prepare('SELECT COUNT(*) AS n FROM devices').get().n, 0);
});
