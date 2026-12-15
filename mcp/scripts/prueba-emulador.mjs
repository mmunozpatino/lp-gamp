// Prueba de punta a punta contra los emuladores de Firebase (npm run emulador en otra terminal), con las reglas de
// firestore.rules: dos personas, una alacena compartida y otra no; login por OAuth como lo hace Claude y las
// herramientas por MCP. No toca el Firebase real.

import assert from 'node:assert/strict';
import { handle } from '../src/server.js';
import { firestore } from '../src/firestore.js';

const AUTH = '127.0.0.1:9099';
const FIRESTORE = '127.0.0.1:8080';
const PROJECT = 'demo-lp-gamp';
const env = { SECRET: 'clave-solo-para-el-emulador-de-32-caracteres', FIRESTORE_EMULATOR: FIRESTORE, FIREBASE_AUTH_EMULATOR: AUTH, FIREBASE_PROJECT_ID: PROJECT };
const ORIGIN = 'http://localhost:8787';
const REDIRECT = 'http://localhost:33418/callback';
const config = { projectId: PROJECT, apiKey: 'demo-key', emulator: { firestore: FIRESTORE, auth: AUTH } };

const b64url = (bytes) => Buffer.from(bytes).toString('base64url');
const call = (path, init) => handle(new Request(`${ORIGIN}${path}`, init), env);
const form = (fields) => ({ method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(fields).toString() });

await fetch(`http://${FIRESTORE}/emulator/v1/projects/${PROJECT}/databases/(default)/documents`, { method: 'DELETE' });
await fetch(`http://${AUTH}/emulator/v1/projects/${PROJECT}/accounts`, { method: 'DELETE' });

async function person(email) {
  const response = await fetch(`http://${AUTH}/identitytoolkit.googleapis.com/v1/accounts:signUp?key=demo-key`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email, password: 'clave-de-prueba', returnSecureToken: true }),
  });
  const json = await response.json();
  return { uid: json.localId, idToken: json.idToken, refreshToken: json.refreshToken, email };
}

const yo = await person('yo@lp-gamp.test');
const ella = await person('ella@lp-gamp.test');
const otro = await person('otro@lp-gamp.test');

// Los datos, escritos con cada persona (las reglas tienen que dejar).
const asYo = firestore(config, yo.idToken);
const asOtro = firestore(config, otro.idToken);
await asYo.commit([
  { path: 'pantries/casa', mustNotExist: true, set: { name: 'Casa', owner: yo.uid, members: [yo.uid], people: { [yo.uid]: { name: 'Yo', email: yo.email } }, invites: [ella.email], createdAt: 1 } },
]);
await asYo.commit([
  { path: 'pantries/casa/items/leche', mustNotExist: true, set: { pantry: 'casa', name: 'Leche', category: 'Lácteos', barcodes: [], units: 2, min: 1, uses: 0, createdAt: 1 } },
  { path: 'pantries/casa/items/yerba', mustNotExist: true, set: { pantry: 'casa', name: 'Yerba', category: 'Infusiones', barcodes: [], units: 0, min: 0, uses: 0, createdAt: 1 } },
]);
await asOtro.commit([
  { path: 'pantries/ajena', mustNotExist: true, set: { name: 'De otro', owner: otro.uid, members: [otro.uid], people: {}, invites: [], createdAt: 1 } },
]);
await asOtro.commit([
  { path: 'pantries/ajena/items/x', mustNotExist: true, set: { pantry: 'ajena', name: 'Leche', category: 'Lácteos', barcodes: [], units: 7, min: 0, uses: 0, createdAt: 1 } },
]);

/** Login por OAuth con la sesión de Firebase de esa persona, como lo haría la página después de entrar con Google. */
async function connect(who) {
  const reg = await (await call('/register', { method: 'POST', body: JSON.stringify({ redirect_uris: [REDIRECT], client_name: 'Claude Code' }) })).json();
  const verifier = b64url(crypto.getRandomValues(new Uint8Array(32)));
  const challenge = b64url(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))));
  const params = new URLSearchParams({ response_type: 'code', client_id: reg.client_id, redirect_uri: REDIRECT, code_challenge: challenge, code_challenge_method: 'S256', state: 's' });
  const html = await (await call(`/authorize?${params}`)).text();
  const request = /name="request" value="([^"]+)"/.exec(html)[1];
  const back = await call('/authorize', form({ request, session: who.refreshToken }));
  assert.equal(back.status, 303, 'el login vuelve a Claude');
  const code = new URL(back.headers.get('location')).searchParams.get('code');
  const tokens = await (await call('/token', form({ grant_type: 'authorization_code', code, client_id: reg.client_id, redirect_uri: REDIRECT, code_verifier: verifier }))).json();
  assert.ok(tokens.access_token, 'da un token');
  let id = 0;
  return async (name, args = {}) => {
    const response = await call('/mcp', {
      method: 'POST',
      headers: { authorization: `Bearer ${tokens.access_token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: ++id, method: 'tools/call', params: { name, arguments: args } }),
    });
    const json = await response.json();
    const text = json.result.content[0].text;
    console.log(`\n> ${name} ${JSON.stringify(args)}\n${text}`);
    return { text, error: Boolean(json.result.isError) };
  };
}

const tool = await connect(yo);
assert.match((await tool('listar_alacenas')).text, /Casa/);
assert.doesNotMatch((await tool('listar_alacenas')).text, /De otro/);
assert.match((await tool('sumar_compra', { producto: 'Leche La Serenísima 1 L', cantidad: 3 })).text, /ahora hay 5/);
assert.match((await tool('descontar_uso', { producto: 'leche' })).text, /quedan 4/);
assert.match((await tool('sumar_compra', { producto: 'Fideos Lucchetti tirabuzón', cantidad: 2 })).text, /lo di de alta en Almacén/);
assert.match((await tool('ver_stock', { filtro: 'sin_stock' })).text, /Yerba/);
assert.match((await tool('agregar_a_la_lista', { producto: 'yerba', cantidad: 2 })).text, /Empecé una lista/);
assert.match((await tool('agregar_a_la_lista', { producto: 'yerba' })).text, /ahora 3/);
assert.match((await tool('ver_lista_del_super')).text, /Yerba × 3/);
assert.match((await tool('buscar_producto', { texto: 'fideos' })).text, /Fideos: 2 unidades — en Casa/);

// Lo que quedó en Firestore: sumas, no totales; y el producto nuevo como lo crearía la app.
const items = await asYo.list('pantries/casa/items');
const leche = items.find((i) => i.id === 'leche');
assert.equal(leche.units, 4);
assert.equal(leche.uses, 1);
const fideos = items.find((i) => i.name === 'Fideos');
assert.deepEqual({ ...fideos, id: undefined, createdAt: undefined }, { id: undefined, createdAt: undefined, pantry: 'casa', name: 'Fideos', category: 'Almacén', barcodes: [], units: 2, min: 0, uses: 0 });

// Ella está invitada pero no aceptó: no ve nada. Al aceptar, ve Casa.
const toolElla = await connect(ella);
assert.match((await toolElla('listar_alacenas')).text, /Todavía no tenés alacenas/);
await firestore(config, ella.idToken).commit([{ path: 'pantries/casa', update: { members: [yo.uid, ella.uid], invites: [], [`people.${ella.uid}`]: { name: 'Ella', email: ella.email } } }]);
assert.match((await toolElla('descontar_uso', { producto: 'leche' })).text, /quedan 3/);

// Otra persona no puede tocar Casa aunque sepa el id: las reglas no la dejan.
await assert.rejects(asOtro.commit([{ path: 'pantries/casa/items/leche', increments: { units: 10 } }]), (error) => error.status === 403);
const toolOtro = await connect(otro);
assert.equal((await toolOtro('ver_stock', { alacena: 'casa' })).error, true);

console.log('\nTodo bien contra el emulador.');
