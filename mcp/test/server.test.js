import { test } from 'node:test';
import assert from 'node:assert/strict';
import { handle } from '../src/server.js';
import { allowedRedirect, seal, unseal } from '../src/oauth.js';
import { decodeFields, encodeFields, fieldPath } from '../src/firestore.js';

const SECRET = 'una-clave-de-prueba-larga-de-32-caracteres-o-mas';
const ORIGIN = 'https://lp-gamp-mcp.ejemplo.workers.dev';
const env = { SECRET };
const firebaseConfig = { apiKey: 'clave-web', authDomain: 'lp-gamp.firebaseapp.com', projectId: 'lp-gamp' };
const REDIRECT = 'https://claude.ai/api/mcp/auth_callback';

const b64url = (bytes) => Buffer.from(bytes).toString('base64url');
const fakeIdToken = (uid) => `x.${b64url(JSON.stringify({ user_id: uid, email: 'yo@x.test' }))}.y`;

/** Lo que responderían Google (securetoken) y Firestore. */
function fakeFetch(calls) {
  return async (url, init = {}) => {
    calls.push({ url: String(url), init });
    if (String(url).startsWith('https://securetoken.googleapis.com/v1/token?key=clave-web')) {
      const rt = new URLSearchParams(init.body).get('refresh_token');
      if (rt !== 'sesion-buena') return new Response(JSON.stringify({ error: { message: 'INVALID_REFRESH_TOKEN' } }), { status: 400 });
      return Response.json({ id_token: fakeIdToken('yo'), refresh_token: 'sesion-buena', user_id: 'yo', expires_in: '3600' });
    }
    if (String(url).endsWith('/documents:runQuery')) {
      if (init.headers.authorization !== `Bearer ${fakeIdToken('yo')}`) return new Response('{}', { status: 401 });
      return Response.json([{ document: { name: 'projects/lp-gamp/databases/(default)/documents/pantries/casa', fields: encodeFields({ name: 'Casa', owner: 'yo', members: ['yo'], people: { yo: { name: 'Yo' } }, createdAt: 1 }) } }]);
    }
    if (String(url).includes('/documents/pantries/casa/items')) {
      return Response.json({ documents: [{ name: 'projects/lp-gamp/databases/(default)/documents/pantries/casa/items/leche', fields: encodeFields({ name: 'Leche', category: 'Lácteos', units: 2, min: 0, uses: 0, barcodes: [] }) }] });
    }
    if (String(url).endsWith('/documents:commit')) {
      return Response.json({ writeResults: [{ transformResults: [{ integerValue: '1' }, { integerValue: '1' }] }] });
    }
    return new Response('no', { status: 404 });
  };
}

const call = (path, init = {}, calls = []) => handle(new Request(`${ORIGIN}${path}`, init), env, { firebaseConfig, fetch: fakeFetch(calls), lookup: async () => null });
const form = (fields) => ({ method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(fields).toString() });

async function pkce() {
  const verifier = b64url(crypto.getRandomValues(new Uint8Array(32)));
  const challenge = b64url(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))));
  return { verifier, challenge };
}

/** Todo el login, como lo hace Claude: registro, autorización (con la página), código y tokens. */
async function login() {
  const reg = await (await call('/register', { method: 'POST', body: JSON.stringify({ redirect_uris: [REDIRECT], client_name: 'Claude' }) })).json();
  const { verifier, challenge } = await pkce();
  const params = new URLSearchParams({ response_type: 'code', client_id: reg.client_id, redirect_uri: REDIRECT, code_challenge: challenge, code_challenge_method: 'S256', state: 'abc' });
  const pageHtml = await (await call(`/authorize?${params}`)).text();
  assert.match(pageHtml, /<b>Claude \(claude\.ai\)<\/b> va a poder ver tus alacenas/);
  const request = /name="request" value="([^"]+)"/.exec(pageHtml)[1];
  const back = await call('/authorize', form({ request, session: 'sesion-buena' }));
  assert.equal(back.status, 303);
  const location = new URL(back.headers.get('location'));
  assert.equal(`${location.origin}${location.pathname}`, REDIRECT);
  assert.equal(location.searchParams.get('state'), 'abc');
  const tokens = await call('/token', form({ grant_type: 'authorization_code', code: location.searchParams.get('code'), client_id: reg.client_id, redirect_uri: REDIRECT, code_verifier: verifier }));
  assert.equal(tokens.status, 200);
  return { ...(await tokens.json()), clientId: reg.client_id, location, verifier };
}

const mcp = (accessToken, body) => call('/mcp', {
  method: 'POST',
  headers: { authorization: `Bearer ${accessToken}`, 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
  body: JSON.stringify(body),
});

test('seal/unseal: ida y vuelta, tipo, vencimiento y otra clave', async () => {
  const token = await seal({ t: 'a', uid: 'yo' }, SECRET);
  assert.deepEqual(await unseal(token, SECRET, 'a'), { t: 'a', uid: 'yo' });
  assert.equal(await unseal(token, SECRET, 'r'), null);
  assert.equal(await unseal(token, `${SECRET}-otra`, 'a'), null);
  assert.equal(await unseal(await seal({ t: 'a', exp: Date.now() - 1 }, SECRET), SECRET, 'a'), null);
  assert.equal(await unseal(`${token.slice(0, -4)}AAAA`, SECRET, 'a'), null);
});

test('direcciones de vuelta permitidas: cualquier asistente con https, y localhost', () => {
  assert.ok(allowedRedirect('https://claude.ai/api/mcp/auth_callback'));
  assert.ok(allowedRedirect('https://chatgpt.com/connector_platform_oauth_redirect'));
  assert.ok(allowedRedirect('http://localhost:53682/callback'));
  assert.ok(allowedRedirect('http://127.0.0.1:4000/cb'));
  assert.ok(!allowedRedirect('http://asistente.test/callback'));
  assert.ok(!allowedRedirect('https://asistente.test/cb#x'));
  assert.ok(!allowedRedirect('https://usuario:clave@asistente.test/cb'));
  assert.ok(!allowedRedirect('javascript:alert(1)'));
  assert.ok(!allowedRedirect('no es url'));
});

test('metadatos de OAuth', async () => {
  const resource = await (await call('/.well-known/oauth-protected-resource')).json();
  assert.equal(resource.resource, `${ORIGIN}/mcp`);
  assert.deepEqual(resource.authorization_servers, [ORIGIN]);
  const server = await (await call('/.well-known/oauth-authorization-server')).json();
  assert.equal(server.token_endpoint, `${ORIGIN}/token`);
  assert.deepEqual(server.code_challenge_methods_supported, ['S256']);
  assert.ok(server.registration_endpoint && server.response_types_supported.includes('code'));
  assert.deepEqual(server.token_endpoint_auth_methods_supported, ['none', 'client_secret_post', 'client_secret_basic']);
  assert.deepEqual(await (await call('/.well-known/openid-configuration')).json(), server);
});

test('/mcp sin token: 401 con dónde entrar', async () => {
  const response = await call('/mcp', { method: 'POST', body: '{}' });
  assert.equal(response.status, 401);
  assert.match(response.headers.get('www-authenticate'), /resource_metadata="https:\/\/lp-gamp-mcp\.ejemplo\.workers\.dev\/\.well-known\/oauth-protected-resource"/);
});

test('registro: rechaza direcciones de vuelta sin https', async () => {
  const response = await call('/register', { method: 'POST', body: JSON.stringify({ redirect_uris: ['http://malo.test/cb'] }) });
  assert.equal(response.status, 400);
});

test('login completo y herramientas por MCP', async () => {
  const { access_token: access, refresh_token: refresh, clientId } = await login();
  assert.ok(access && refresh);

  const init = await (await mcp(access, { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } } })).json();
  assert.equal(init.result.protocolVersion, '2025-06-18');
  assert.equal(init.result.serverInfo.name, 'lp-gamp');
  assert.equal((await mcp(access, { jsonrpc: '2.0', method: 'notifications/initialized' })).status, 202);

  const list = await (await mcp(access, { jsonrpc: '2.0', id: 2, method: 'tools/list' })).json();
  assert.ok(list.result.tools.some((t) => t.name === 'add_purchase'));

  const calls = [];
  const response = await call('/mcp', {
    method: 'POST',
    headers: { authorization: `Bearer ${access}`, 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'record_usage', arguments: { product: 'leche' } } }),
  }, calls);
  const used = await response.json();
  assert.equal(used.result.isError, undefined);
  assert.match(used.result.content[0].text, /Leche en Casa: −1, queda/);
  const commit = calls.find((c) => c.url.endsWith(':commit'));
  const body = JSON.parse(commit.init.body);
  // El uso queda en el historial del producto (con la hora, que cambia): se mira aparte.
  const [log] = body.writes[0].updateTransforms.splice(2, 1);
  assert.equal(log.fieldPath, 'log');
  const entry = log.appendMissingElements.values[0].mapValue.fields;
  assert.deepEqual([entry.delta, entry.by, entry.brand], [{ integerValue: '-1' }, { stringValue: 'yo' }, undefined]);
  assert.ok(Number(entry.at.integerValue) > 0);
  assert.deepEqual(body, {
    writes: [{
      update: { name: 'projects/lp-gamp/databases/(default)/documents/pantries/casa/items/leche', fields: {} },
      updateMask: { fieldPaths: [] },
      currentDocument: { exists: true },
      updateTransforms: [{ fieldPath: 'units', increment: { integerValue: '-1' } }, { fieldPath: 'uses', increment: { integerValue: '1' } }],
    }],
  });

  const unknown = await (await mcp(access, { jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'get_stock', arguments: { pantry: 'Playa' } } })).json();
  assert.equal(unknown.result.isError, true);
  assert.match(unknown.result.content[0].text, /No hay una alacena "Playa"/);

  // Renovar con el refresh token.
  const renewed = await call('/token', form({ grant_type: 'refresh_token', refresh_token: refresh, client_id: clientId }));
  assert.equal(renewed.status, 200);
  const renewedTokens = await renewed.json();
  assert.ok(renewedTokens.access_token);
  assert.equal(renewedTokens.refresh_token, refresh);
  const otherClient = await call('/token', form({ grant_type: 'refresh_token', refresh_token: refresh, client_id: 'otro' }));
  assert.equal(otherClient.status, 400);
});

test('login como Gemini: cliente con clave (Basic), refresh token que no rota', async () => {
  const GEMINI = 'https://oauth-redirect.googleusercontent.com/r/lp-gamp';
  const reg = await (await call('/register', { method: 'POST', body: JSON.stringify({ redirect_uris: [GEMINI], client_name: 'Gemini', token_endpoint_auth_method: 'client_secret_basic' }) })).json();
  assert.equal(reg.token_endpoint_auth_method, 'client_secret_basic');
  assert.ok(reg.client_secret);
  const basic = (secret) => `Basic ${btoa(`${encodeURIComponent(reg.client_id)}:${encodeURIComponent(secret)}`)}`;
  const { verifier, challenge } = await pkce();
  const params = new URLSearchParams({ response_type: 'code', client_id: reg.client_id, redirect_uri: GEMINI, code_challenge: challenge, code_challenge_method: 'S256', state: 'g', scope: 'alacenas', resource: `${ORIGIN}/mcp` });
  const pageHtml = await (await call(`/authorize?${params}`)).text();
  assert.match(pageHtml, /<b>Gemini \(oauth-redirect\.googleusercontent\.com\)<\/b>/);
  const request = /name="request" value="([^"]+)"/.exec(pageHtml)[1];
  const code = new URL((await call('/authorize', form({ request, session: 'sesion-buena' }))).headers.get('location')).searchParams.get('code');
  const exchange = (secret) => call('/token', { ...form({ grant_type: 'authorization_code', code, redirect_uri: GEMINI, code_verifier: verifier }), headers: { 'content-type': 'application/x-www-form-urlencoded', authorization: basic(secret) } });
  const wrong = await exchange('otra-clave');
  assert.equal(wrong.status, 401);
  assert.equal((await wrong.json()).error, 'invalid_client');
  const tokens = await exchange(reg.client_secret);
  assert.equal(tokens.status, 200);
  const { access_token: access, refresh_token: refresh } = await tokens.json();
  assert.equal((await mcp(access, { jsonrpc: '2.0', id: 1, method: 'tools/list' })).status, 200);

  // Renovar: con la clave en el formulario, y devuelve el mismo refresh token.
  const renewed = await call('/token', form({ grant_type: 'refresh_token', refresh_token: refresh, client_id: reg.client_id, client_secret: reg.client_secret }));
  assert.equal(renewed.status, 200);
  assert.equal((await renewed.json()).refresh_token, refresh);
  const noSecret = await call('/token', form({ grant_type: 'refresh_token', refresh_token: refresh, client_id: reg.client_id }));
  assert.equal(noSecret.status, 401);
});

test('token: PKCE equivocado o sesión de Google inválida no entran', async () => {
  const reg = await (await call('/register', { method: 'POST', body: JSON.stringify({ redirect_uris: [REDIRECT] }) })).json();
  const { challenge } = await pkce();
  const params = new URLSearchParams({ response_type: 'code', client_id: reg.client_id, redirect_uri: REDIRECT, code_challenge: challenge, code_challenge_method: 'S256' });
  const request = /name="request" value="([^"]+)"/.exec(await (await call(`/authorize?${params}`)).text())[1];

  const bad = await call('/authorize', form({ request, session: 'sesion-falsa' }));
  assert.equal(bad.status, 400);

  const back = await call('/authorize', form({ request, session: 'sesion-buena' }));
  const code = new URL(back.headers.get('location')).searchParams.get('code');
  const wrong = await call('/token', form({ grant_type: 'authorization_code', code, client_id: reg.client_id, redirect_uri: REDIRECT, code_verifier: 'a'.repeat(43) }));
  assert.equal(wrong.status, 400);
  assert.equal((await wrong.json()).error, 'invalid_grant');

  // Una dirección de vuelta que no se registró.
  const other = new URLSearchParams({ response_type: 'code', client_id: reg.client_id, redirect_uri: 'http://localhost:1/cb', code_challenge: challenge, code_challenge_method: 'S256' });
  assert.equal((await call(`/authorize?${other}`)).status, 400);
});

test('Firestore: valores y rutas de campos', () => {
  const doc = { a: 1, b: 1.5, c: 'x', d: true, e: null, f: [1, 'y'], g: { h: 2 } };
  assert.deepEqual(decodeFields(encodeFields(doc)), doc);
  assert.equal(fieldPath('items', 'abc123', 'qty'), 'items.abc123.qty');
  assert.equal(fieldPath('items', 'a-b'), 'items.`a-b`');
});
