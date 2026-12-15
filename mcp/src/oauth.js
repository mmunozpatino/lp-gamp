// El login: el asistente de IA (cualquiera que acepte servidores MCP remotos: Claude, ChatGPT, etc.) se conecta con
// OAuth y cada persona entra con su cuenta de Google, por Firebase, igual que en la app. El servidor no guarda nada: lo que necesita viaja cifrado (AES-GCM, con
// la clave SECRET, que solo tiene el servidor) dentro del id de cliente, el código y los tokens que le da al asistente.
//
// - access token: el ID token de Firebase de la persona (vale una hora), cifrado. Con él se habla con Firestore y
//   las reglas se aplican como en la app.
// - refresh token: el token de sesión de Firebase, cifrado. Con él se pide un ID token nuevo.

import { refreshSession, tokenClaims } from './firestore.js';

const enc = new TextEncoder();
const dec = new TextDecoder();

const b64url = (bytes) => btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const fromB64url = (text) => Uint8Array.from(atob(text.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));

const keys = new Map();
async function keyFor(secret) {
  if (!secret || secret.length < 32) throw new Error('Falta la clave SECRET del servidor (al menos 32 caracteres).');
  if (!keys.has(secret)) {
    const raw = await crypto.subtle.digest('SHA-256', enc.encode(`lp-gamp-mcp:${secret}`));
    keys.set(secret, await crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']));
  }
  return keys.get(secret);
}

/** Cifra un objeto: solo este servidor lo puede leer, y nadie lo puede cambiar sin que se note. */
export async function seal(payload, secret) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await keyFor(secret), enc.encode(JSON.stringify(payload)));
  const out = new Uint8Array(12 + data.byteLength);
  out.set(iv);
  out.set(new Uint8Array(data), 12);
  return b64url(out);
}

/** Lo contrario de seal, solo si es del tipo `kind` y no venció. null si no vale. */
export async function unseal(token, secret, kind) {
  try {
    const bytes = fromB64url(String(token));
    const data = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: bytes.slice(0, 12) }, await keyFor(secret), bytes.slice(12));
    const payload = JSON.parse(dec.decode(data));
    if (payload.t !== kind) return null;
    if (payload.exp && payload.exp < Date.now()) return null;
    return payload;
  } catch {
    return null;
  }
}

/**
 * A dónde puede volver el login: cualquier sitio con https (el del asistente, que se muestra en la página de login
 * para que la persona sepa a quién conecta), o la compu de la persona (localhost) para los asistentes de escritorio.
 */
export function allowedRedirect(uri) {
  let url;
  try {
    url = new URL(uri);
  } catch {
    return false;
  }
  if (url.hash || url.username || url.password) return false;
  if (url.protocol === 'https:') return true;
  return url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
}

const json = (body, status = 200, headers = {}) => new Response(JSON.stringify(body), {
  status,
  headers: { 'content-type': 'application/json', 'cache-control': 'no-store', 'access-control-allow-origin': '*', ...headers },
});
const oauthError = (error, description, status = 400) => json({ error, error_description: description }, status);

// Claude usa 'none' (cliente público, con PKCE). Si el asistente pide una clave al registrarse, se le da una que sale del
// id de cliente y de SECRET, así no hay que guardarla.
const AUTH_METHODS = ['none', 'client_secret_post', 'client_secret_basic'];

async function clientSecret(clientId, secret) {
  return b64url(await crypto.subtle.digest('SHA-256', enc.encode(`lp-gamp-mcp:client-secret:${secret}:${clientId}`)));
}

export function protectedResourceMetadata(origin) {
  return {
    resource: `${origin}/mcp`,
    authorization_servers: [origin],
    bearer_methods_supported: ['header'],
    resource_name: 'LP Gamp',
  };
}

export function authorizationServerMetadata(origin) {
  return {
    issuer: origin,
    authorization_endpoint: `${origin}/authorize`,
    token_endpoint: `${origin}/token`,
    registration_endpoint: `${origin}/register`,
    response_types_supported: ['code'],
    grant_types_supported: ['authorization_code', 'refresh_token'],
    code_challenge_methods_supported: ['S256'],
    token_endpoint_auth_methods_supported: AUTH_METHODS,
    scopes_supported: ['alacenas'],
  };
}

/** Registro de un cliente (lo hace el asistente solo): el id de cliente lleva cifradas sus direcciones de vuelta. */
export async function register(request, secret) {
  const body = await request.json().catch(() => null);
  const uris = Array.isArray(body?.redirect_uris) ? body.redirect_uris.map(String) : [];
  if (!uris.length || uris.length > 10) return oauthError('invalid_redirect_uri', 'Faltan las direcciones de vuelta.');
  const bad = uris.find((uri) => !allowedRedirect(uri));
  if (bad) return oauthError('invalid_redirect_uri', `Esta dirección de vuelta no está permitida: ${bad}`);
  const name = String(body.client_name ?? '').trim().slice(0, 80);
  const method = AUTH_METHODS.includes(body.token_endpoint_auth_method) ? body.token_endpoint_auth_method : 'none';
  const clientId = await seal({ t: 'c', r: uris, n: name, ...(method !== 'none' && { m: method }) }, secret);
  return json({
    client_id: clientId,
    client_id_issued_at: Math.floor(Date.now() / 1000),
    ...(method !== 'none' && { client_secret: await clientSecret(clientId, secret), client_secret_expires_at: 0 }),
    client_name: name,
    redirect_uris: uris,
    grant_types: ['authorization_code', 'refresh_token'],
    response_types: ['code'],
    token_endpoint_auth_method: method,
  }, 201);
}

async function clientOf(clientId, secret) {
  return clientId ? unseal(clientId, secret, 'c') : null;
}

/** El cliente de un pedido a /token: el id (y la clave, si tiene) en el formulario o en el encabezado Basic. */
function credentialsOf(request, form) {
  const basic = /^Basic\s+(.+)$/i.exec(request.headers.get('authorization') ?? '');
  if (!basic) return { id: form.get('client_id'), secret: form.get('client_secret') };
  try {
    const [id, ...rest] = atob(basic[1].trim()).split(':');
    return { id: decodeURIComponent(id), secret: decodeURIComponent(rest.join(':')) };
  } catch {
    return { bad: true };
  }
}

/** Si el cliente se registró con clave, la tiene que mandar bien. */
async function secretOk(clientId, given, secret) {
  const client = await clientOf(clientId, secret);
  if (!client?.m) return true;
  return typeof given === 'string' && given === await clientSecret(clientId, secret);
}

const escapeHtml = (text) => String(text).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const PAGE_HEADERS = {
  'content-type': 'text/html; charset=utf-8',
  'cache-control': 'no-store',
  'x-frame-options': 'DENY',
  'content-security-policy': "frame-ancestors 'none'",
  'referrer-policy': 'no-referrer',
};

function page(title, body, status = 200) {
  return new Response(`<!doctype html>
<html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${escapeHtml(title)} · LP Gamp</title>
<style>
  :root { color-scheme: light dark; --bg:#F5F3EF; --card:#fff; --ink:#1F1B2D; --muted:#6B6578; --accent:#5B2FE0; --bad:#C62828; }
  @media (prefers-color-scheme: dark) { :root { --bg:#15131B; --card:#211E2A; --ink:#F1EEF8; --muted:#A9A3B8; --accent:#9C82FF; } }
  body { margin:0; min-height:100vh; display:grid; place-items:center; background:var(--bg); color:var(--ink);
    font:16px/1.5 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; }
  main { background:var(--card); border-radius:20px; padding:32px 28px; max-width:380px; margin:16px;
    box-shadow:0 8px 30px rgb(0 0 0 / .08); text-align:center; }
  h1 { font-size:22px; margin:0 0 8px; } p { color:var(--muted); margin:0 0 20px; }
  button { font:inherit; font-weight:600; border:0; border-radius:999px; padding:12px 22px; background:var(--accent);
    color:#fff; cursor:pointer; width:100%; } button:disabled { opacity:.6; cursor:wait; }
  .error { color:var(--bad); margin-top:16px; min-height:1.5em; }
</style></head><body><main>${body}</main></body></html>`, { status, headers: PAGE_HEADERS });
}

const errorPage = (text) => page('No se pudo entrar', `<h1>No se pudo entrar</h1><p>${escapeHtml(text)}</p>`, 400);

/** El paso 1 del login: valida lo que pide el asistente y muestra el botón de Google. */
export async function authorizePage(url, secret, firebase) {
  const q = url.searchParams;
  const client = await clientOf(q.get('client_id'), secret);
  const redirect = q.get('redirect_uri') ?? '';
  if (!client || !client.r.includes(redirect)) return errorPage('El pedido de conexión no es válido. Volvé a tu asistente y probá conectar de nuevo.');
  if (q.get('response_type') !== 'code') return errorPage('Tipo de pedido no soportado.');
  if (!q.get('code_challenge') || (q.get('code_challenge_method') ?? 'plain') !== 'S256') return errorPage('Falta la verificación PKCE (S256).');
  const request = await seal({
    t: 'q', cid: q.get('client_id'), ru: redirect, ch: q.get('code_challenge'), st: q.get('state') ?? null,
    exp: Date.now() + 15 * 60 * 1000,
  }, secret);
  const back = new URL(redirect);
  const where = ['localhost', '127.0.0.1', '[::1]'].includes(back.hostname) ? 'esta compu' : back.hostname;
  const app = client.n ? `${escapeHtml(client.n)} (${escapeHtml(where)})` : `El asistente de ${escapeHtml(where)}`;
  const config = { apiKey: firebase.apiKey, authDomain: firebase.authDomain, projectId: firebase.projectId };
  const emulator = firebase.emulator?.auth ? `http://${firebase.emulator.auth}` : '';
  return page('Conectar', `
<h1>Conectar LP Gamp</h1>
<p><b>${app}</b> va a poder ver tus alacenas y sumar o descontar productos, como vos en la app. Si no lo pediste vos, cerrá esta página. Entrá con la misma cuenta de Google que usás en LP Gamp.</p>
<form method="post" action="/authorize" id="form">
  <input type="hidden" name="request" value="${escapeHtml(request)}">
  <input type="hidden" name="session" id="session">
  <button type="button" id="google">Entrar con Google</button>
</form>
<div class="error" id="error"></div>
<script type="module">
  import { initializeApp } from 'https://www.gstatic.com/firebasejs/12.6.0/firebase-app.js';
  import { initializeAuth, inMemoryPersistence, browserPopupRedirectResolver, GoogleAuthProvider, signInWithPopup, connectAuthEmulator }
    from 'https://www.gstatic.com/firebasejs/12.6.0/firebase-auth.js';
  const auth = initializeAuth(initializeApp(${JSON.stringify(config)}), { persistence: inMemoryPersistence, popupRedirectResolver: browserPopupRedirectResolver });
  ${emulator ? `connectAuthEmulator(auth, ${JSON.stringify(emulator)}, { disableWarnings: true });` : ''}
  const button = document.getElementById('google');
  button.addEventListener('click', async () => {
    button.disabled = true;
    document.getElementById('error').textContent = '';
    try {
      const { user } = await signInWithPopup(auth, new GoogleAuthProvider());
      document.getElementById('session').value = user.refreshToken;
      document.getElementById('form').submit();
    } catch (error) {
      button.disabled = false;
      document.getElementById('error').textContent = error?.code === 'auth/popup-closed-by-user' ? 'Se cerró la ventana de Google.' : 'No se pudo entrar con Google. Probá de nuevo.';
    }
  });
</script>`);
}

/** El paso 2: ya entró con Google. Se comprueba la sesión con Firebase y se vuelve al asistente con un código. */
export async function authorizeFinish(request, secret, firebase, fetchImpl = fetch) {
  const form = await request.formData();
  const req = await unseal(form.get('request'), secret, 'q');
  if (!req) return errorPage('Pasó mucho tiempo. Volvé a tu asistente y probá conectar de nuevo.');
  let session;
  try {
    session = await refreshSession(firebase, String(form.get('session') ?? ''), fetchImpl);
  } catch {
    return errorPage('Google no confirmó la cuenta. Probá de nuevo.');
  }
  const code = await seal({ t: 'k', uid: session.uid, rt: session.refreshToken, cid: req.cid, ru: req.ru, ch: req.ch, exp: Date.now() + 5 * 60 * 1000 }, secret);
  const back = new URL(req.ru);
  back.searchParams.set('code', code);
  if (req.st !== null) back.searchParams.set('state', req.st);
  back.searchParams.set('iss', new URL(request.url).origin);
  return new Response(null, { status: 303, headers: { location: back.toString(), 'cache-control': 'no-store' } });
}

async function pkceOk(verifier, challenge) {
  if (!verifier || !/^[A-Za-z0-9\-._~]{43,128}$/.test(verifier)) return false;
  return b64url(await crypto.subtle.digest('SHA-256', enc.encode(verifier))) === challenge;
}

async function tokensFor(session, clientId, secret, sameRefresh = null) {
  const exp = session.expiresAt - 2 * 60 * 1000;
  const email = tokenClaims(session.idToken).email ?? '';
  return json({
    access_token: await seal({ t: 'a', uid: session.uid, email, id: session.idToken, exp }, secret),
    token_type: 'Bearer',
    expires_in: Math.max(60, Math.floor((exp - Date.now()) / 1000)),
    refresh_token: sameRefresh ?? await seal({ t: 'r', uid: session.uid, rt: session.refreshToken, cid: clientId }, secret),
    scope: 'alacenas',
  });
}

/** El endpoint de tokens: canjea el código (con PKCE) o el refresh token. */
export async function token(request, secret, firebase, fetchImpl = fetch) {
  const form = await request.formData().catch(() => null);
  if (!form) return oauthError('invalid_request', 'Se esperaba un formulario.');
  const grant = form.get('grant_type');
  const credentials = credentialsOf(request, form);
  if (credentials.bad) return oauthError('invalid_client', 'Las credenciales del cliente no se entienden.', 401);
  const clientId = credentials.id;
  if (grant === 'authorization_code') {
    const code = await unseal(form.get('code'), secret, 'k');
    if (!code) return oauthError('invalid_grant', 'El código no vale o venció.');
    if (clientId && clientId !== code.cid) return oauthError('invalid_grant', 'El código es de otro cliente.');
    if (form.get('redirect_uri') && form.get('redirect_uri') !== code.ru) return oauthError('invalid_grant', 'La dirección de vuelta no coincide.');
    if (!(await secretOk(code.cid, credentials.secret, secret))) return oauthError('invalid_client', 'La clave del cliente no coincide.', 401);
    if (!(await pkceOk(form.get('code_verifier'), code.ch))) return oauthError('invalid_grant', 'La verificación PKCE no coincide.');
    try {
      return await tokensFor(await refreshSession(firebase, code.rt, fetchImpl), code.cid, secret);
    } catch {
      return oauthError('invalid_grant', 'La sesión de Google ya no vale.');
    }
  }
  if (grant === 'refresh_token') {
    const refresh = await unseal(form.get('refresh_token'), secret, 'r');
    if (!refresh) return oauthError('invalid_grant', 'El refresh token no vale.');
    if (clientId && clientId !== refresh.cid) return oauthError('invalid_grant', 'El refresh token es de otro cliente.');
    if (!(await secretOk(refresh.cid, credentials.secret, secret))) return oauthError('invalid_client', 'La clave del cliente no coincide.', 401);
    try {
      // Mientras la sesión de Google sea la misma, se devuelve el mismo refresh token (Gemini pide no rotarlo).
      const session = await refreshSession(firebase, refresh.rt, fetchImpl);
      return await tokensFor(session, refresh.cid, secret, session.refreshToken === refresh.rt ? form.get('refresh_token') : null);
    } catch {
      return oauthError('invalid_grant', 'La sesión de Google ya no vale: hay que volver a conectar.');
    }
  }
  return oauthError('unsupported_grant_type', 'Solo authorization_code y refresh_token.');
}

/** La persona de un pedido a /mcp: { uid, email, idToken }, o null si el token no vale o venció. */
export async function bearer(request, secret) {
  const match = /^Bearer\s+(.+)$/i.exec(request.headers.get('authorization') ?? '');
  const access = match ? await unseal(match[1].trim(), secret, 'a') : null;
  return access ? { uid: access.uid, email: access.email, idToken: access.id } : null;
}
