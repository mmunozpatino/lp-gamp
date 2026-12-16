// LP Gamp para asistentes de IA: un servidor MCP (Streamable HTTP, sin estado) en Cloudflare Workers (la entrada es worker.js).
//
//   /mcp                                     el servidor MCP (pide el token del login)
//   /.well-known/oauth-protected-resource    dónde se entra
//   /.well-known/oauth-authorization-server  el login (OAuth 2.1 con PKCE y registro de clientes)
//   /register, /authorize, /token            ver oauth.js
//   /push/...                                las notificaciones push de la app (ver push.js)
//
// Variables (wrangler.toml y `wrangler secret put SECRET`):
//   SECRET                    clave para cifrar códigos y tokens (secreta, solo en Cloudflare)
//   FCM_SERVICE_ACCOUNT       la clave (JSON) de la cuenta de servicio que manda las notificaciones (secreta)
//   DB                        la base D1 de las notificaciones (celulares y eventos que esperan)
//   FIREBASE_AUTH_EMULATOR, FIRESTORE_EMULATOR  host:puerto de los emuladores, solo para probar
// La configuración de Firebase sale de ui/firebase-config.js, la misma de la app.

import { firebaseConfig } from '../../ui/firebase-config.js';
import { FirestoreError, firestore } from './firestore.js';
import {
  authorizationServerMetadata, authorizeFinish, authorizePage, bearer, protectedResourceMetadata, register, token,
} from './oauth.js';
import { handlePush } from './push.js';
import { TOOLS, ToolError, runTool } from './tools.js';
import { brandFromOpenFoodFacts, nameFromOpenFoodFacts } from '../../ui/pantry.js';

export const SERVER_VERSION = '1.0.0';
const PROTOCOL_VERSIONS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];

const INSTRUCTIONS = `LP Gamp lleva el stock de las alacenas de la casa (cuántas unidades hay de cada producto). Cada persona ve solo
las alacenas que comparte. La marca no importa: "Leche La Serenísima" y "Leche" son el mismo producto. Usá
sumar_compra cuando la persona compró algo y descontar_uso cuando usó o se terminó algo. Si tiene varias alacenas y no
dice cuál, preguntale (o usá listar_alacenas). Respondé en el idioma de la persona.`;

/** La configuración de Firebase: la de la app, o la de los emuladores para probar. */
export function firebaseFor(env, base = firebaseConfig) {
  const emulator = env.FIRESTORE_EMULATOR ? { firestore: env.FIRESTORE_EMULATOR, auth: env.FIREBASE_AUTH_EMULATOR } : null;
  if (emulator) return { apiKey: 'demo-key', authDomain: 'localhost', projectId: env.FIREBASE_PROJECT_ID || 'demo-lp-gamp', emulator };
  return base ? { apiKey: base.apiKey, authDomain: base.authDomain, projectId: base.projectId } : null;
}

const cors = {
  'access-control-allow-origin': '*',
  'access-control-allow-methods': 'GET, POST, OPTIONS',
  'access-control-allow-headers': 'authorization, content-type, mcp-protocol-version, mcp-session-id',
  'access-control-expose-headers': 'www-authenticate',
};
const json = (body, status = 200, headers = {}) => new Response(JSON.stringify(body), {
  status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store', ...cors, ...headers },
});

/** Qué es un producto según Open Food Facts: { name, brand }, o null (como la app). */
async function lookupOpenFoodFacts(code) {
  try {
    const fields = 'product_name,product_name_es,generic_name,generic_name_es,brands,quantity';
    const response = await fetch(`https://world.openfoodfacts.org/api/v2/product/${encodeURIComponent(code)}.json?fields=${fields}`, {
      headers: { 'user-agent': 'LP Gamp MCP (github.com/mmunozpatino/lp-gamp)' },
      signal: AbortSignal.timeout(6000),
    });
    if (!response.ok) return null;
    const json = await response.json();
    const name = nameFromOpenFoodFacts(json);
    return name ? { name, brand: brandFromOpenFoodFacts(json) } : null;
  } catch {
    return null;
  }
}

/** Atiende un mensaje JSON-RPC. Devuelve la respuesta, o null si era una notificación. */
async function handleMessage(message, ctx) {
  const { id, method, params } = message ?? {};
  const isNotification = id === undefined || id === null;
  const reply = (result) => (isNotification ? null : { jsonrpc: '2.0', id, result });
  const fail = (code, text) => (isNotification ? null : { jsonrpc: '2.0', id, error: { code, message: text } });
  if (message?.jsonrpc !== '2.0' || typeof method !== 'string') return fail(-32600, 'Pedido JSON-RPC inválido.');
  switch (method) {
    case 'initialize': {
      const asked = params?.protocolVersion;
      return reply({
        protocolVersion: PROTOCOL_VERSIONS.includes(asked) ? asked : PROTOCOL_VERSIONS[0],
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: 'lp-gamp', title: 'LP Gamp', version: SERVER_VERSION },
        instructions: INSTRUCTIONS,
      });
    }
    case 'ping': return reply({});
    case 'tools/list': return reply({ tools: TOOLS });
    case 'tools/call': {
      const tool = TOOLS.find((t) => t.name === params?.name);
      if (!tool) return fail(-32602, `No existe la herramienta ${params?.name}.`);
      try {
        const text = await runTool(tool.name, params.arguments ?? {}, ctx.store(), { lookup: ctx.lookup });
        return reply({ content: [{ type: 'text', text }] });
      } catch (error) {
        if (error instanceof ToolError) return reply({ content: [{ type: 'text', text: error.message }], isError: true });
        if (error instanceof FirestoreError && error.status === 401) throw error;
        if (error instanceof FirestoreError && error.status === 403) {
          return reply({ content: [{ type: 'text', text: 'No tenés permiso para esa alacena.' }], isError: true });
        }
        console.error(error);
        return reply({ content: [{ type: 'text', text: `No se pudo: ${error.message}` }], isError: true });
      }
    }
    default:
      if (method.startsWith('notifications/')) return null;
      return fail(-32601, `Método no soportado: ${method}`);
  }
}

async function handleMcp(request, env, origin, deps) {
  if (request.method !== 'POST') return json({ error: 'Usá POST (este servidor no abre streams).' }, 405, { allow: 'POST' });
  const firebase = firebaseFor(env, deps.firebaseConfig);
  const unauthorized = (description) => json({ error: 'invalid_token', error_description: description }, 401, {
    'www-authenticate': `Bearer resource_metadata="${origin}/.well-known/oauth-protected-resource", error="invalid_token"`,
  });
  const user = await bearer(request, env.SECRET);
  if (!user) return unauthorized('Hay que entrar con Google.');
  if (!firebase) return json({ error: 'Falta la configuración de Firebase del servidor.' }, 503);
  let body;
  try {
    body = await request.json();
  } catch {
    return json({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'No es JSON.' } }, 400);
  }
  const ctx = {
    store: () => ({ uid: user.uid, ...firestore(firebase, user.idToken, deps.fetch) }),
    lookup: deps.lookup,
  };
  try {
    if (Array.isArray(body)) {
      const replies = (await Promise.all(body.map((m) => handleMessage(m, ctx)))).filter(Boolean);
      return replies.length ? json(replies) : new Response(null, { status: 202, headers: cors });
    }
    const replyMessage = await handleMessage(body, ctx);
    return replyMessage ? json(replyMessage) : new Response(null, { status: 202, headers: cors });
  } catch (error) {
    if (error instanceof FirestoreError && error.status === 401) return unauthorized('La sesión de Google venció.');
    throw error;
  }
}

/** El servidor entero. `deps` es para los tests (fetch, Open Food Facts, configuración). */
export async function handle(request, env, deps = {}) {
  const options = { fetch: deps.fetch ?? fetch, now: deps.now ?? Date.now, lookup: deps.lookup ?? lookupOpenFoodFacts, firebaseConfig: 'firebaseConfig' in deps ? deps.firebaseConfig : firebaseConfig };
  const url = new URL(request.url);
  const origin = url.origin;
  const firebase = firebaseFor(env, options.firebaseConfig);
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
  switch (url.pathname) {
    case '/':
      return new Response('LP Gamp: servidor MCP para asistentes de IA. Agregalo como conector con la dirección <este sitio>/mcp\n', { headers: { 'content-type': 'text/plain; charset=utf-8' } });
    case '/mcp':
      return handleMcp(request, env, origin, options);
    case '/.well-known/oauth-protected-resource':
    case '/.well-known/oauth-protected-resource/mcp':
      return json(protectedResourceMetadata(origin));
    case '/.well-known/oauth-authorization-server':
    case '/.well-known/openid-configuration':
      return json(authorizationServerMetadata(origin));
    case '/register':
      return request.method === 'POST' ? register(request, env.SECRET) : json({ error: 'Usá POST.' }, 405);
    case '/authorize':
      if (!firebase) return json({ error: 'Falta la configuración de Firebase del servidor.' }, 503);
      return request.method === 'POST' ? authorizeFinish(request, env.SECRET, firebase, options.fetch) : authorizePage(url, env.SECRET, firebase);
    case '/token':
      if (!firebase) return json({ error: 'Falta la configuración de Firebase del servidor.' }, 503);
      return request.method === 'POST' ? token(request, env.SECRET, firebase, options.fetch) : json({ error: 'Usá POST.' }, 405);
    case '/push/dispositivo':
    case '/push/borrar':
    case '/push/eventos':
      return handlePush(request, env, firebase, options, cors);
    default:
      return json({ error: 'No existe.' }, 404);
  }
}
