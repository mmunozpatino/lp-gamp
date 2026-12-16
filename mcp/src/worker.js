// La entrada de Cloudflare Workers (solo puede exportar los handlers): todo está en server.js y push.js.
import { flush } from './push.js';
import { handle } from './server.js';

export default {
  fetch: (request, env) => handle(request, env),
  // Cada minuto (wrangler.toml): manda las notificaciones de las ráfagas que ya terminaron.
  scheduled: (controller, env, ctx) => ctx.waitUntil(flush(env)),
};
