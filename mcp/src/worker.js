// La entrada de Cloudflare Workers (solo puede exportar el handler): todo está en server.js.
import { handle } from './server.js';

export default {
  fetch: (request, env) => handle(request, env),
};
