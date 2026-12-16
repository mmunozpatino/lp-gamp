// Firestore por su API REST, con el token de la persona: las reglas de firestore.rules se aplican igual que en la
// app (solo ve y cambia las alacenas de las que es parte). También el canje del token de sesión de Firebase.
//
// config: { projectId, apiKey, emulator?: { firestore: 'host:puerto', auth: 'host:puerto' } }

/** Un valor de Firestore → JS. */
export function decodeValue(value) {
  if (!value || 'nullValue' in value) return null;
  if ('stringValue' in value) return value.stringValue;
  if ('integerValue' in value) return Number(value.integerValue);
  if ('doubleValue' in value) return Number(value.doubleValue);
  if ('booleanValue' in value) return value.booleanValue;
  if ('timestampValue' in value) return Date.parse(value.timestampValue);
  if ('arrayValue' in value) return (value.arrayValue.values ?? []).map(decodeValue);
  if ('mapValue' in value) return decodeFields(value.mapValue.fields);
  if ('referenceValue' in value) return value.referenceValue;
  return null;
}

export function decodeFields(fields = {}) {
  return Object.fromEntries(Object.entries(fields).map(([key, value]) => [key, decodeValue(value)]));
}

/** JS → un valor de Firestore. Los enteros van como enteros, como los escribe la app. */
export function encodeValue(value) {
  if (value === null || value === undefined) return { nullValue: null };
  if (typeof value === 'string') return { stringValue: value };
  if (typeof value === 'boolean') return { booleanValue: value };
  if (typeof value === 'number') return Number.isSafeInteger(value) ? { integerValue: String(value) } : { doubleValue: value };
  if (Array.isArray(value)) return { arrayValue: { values: value.map(encodeValue) } };
  return { mapValue: { fields: encodeFields(value) } };
}

export function encodeFields(doc) {
  return Object.fromEntries(Object.entries(doc).filter(([, v]) => v !== undefined).map(([k, v]) => [k, encodeValue(v)]));
}

/** Un nombre de campo en una ruta ("items.abc"): con comillas si no es un nombre simple. */
export const fieldPath = (...parts) => parts.map((p) => (/^[A-Za-z_][A-Za-z_0-9]*$/.test(p) ? p : `\`${p.replace(/[`\\]/g, '\\$&')}\``)).join('.');

export class FirestoreError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

const base = (config) => (config.emulator?.firestore
  ? `http://${config.emulator.firestore}/v1/projects/${config.projectId}/databases/(default)/documents`
  : `https://firestore.googleapis.com/v1/projects/${config.projectId}/databases/(default)/documents`);

/** Un cliente de Firestore con el token (ID token de Firebase) de una persona. */
export function firestore(config, idToken, fetchImpl = fetch) {
  const root = base(config);
  const docPrefix = root.replace(/^https?:\/\/[^/]+\/v1\//, '');
  const call = async (url, init = {}) => {
    const response = await fetchImpl(url, {
      ...init,
      headers: { 'content-type': 'application/json', authorization: `Bearer ${idToken}`, ...init.headers },
    });
    const json = await response.json().catch(() => ({}));
    if (!response.ok) throw new FirestoreError(response.status, json?.error?.message ?? `Firestore respondió ${response.status}`);
    return json;
  };
  const toDoc = (doc) => ({ ...decodeFields(doc.fields), id: doc.name.split('/').pop() });

  return {
    /** El nombre completo de un documento ("pantries/x/items/y" → projects/.../documents/pantries/x/items/y). */
    name: (path) => `${docPrefix}/${path}`,

    /** Las alacenas de las que es parte esa persona. */
    async pantriesOf(uid) {
      const rows = await call(`${root}:runQuery`, {
        method: 'POST',
        body: JSON.stringify({
          structuredQuery: {
            from: [{ collectionId: 'pantries' }],
            where: { fieldFilter: { field: { fieldPath: 'members' }, op: 'ARRAY_CONTAINS', value: { stringValue: uid } } },
          },
        }),
      });
      return rows.filter((row) => row.document).map((row) => toDoc(row.document));
    },

    /** Un documento ("pantries/x"), o null si no existe. */
    async get(path) {
      try {
        return toDoc(await call(`${root}/${path}`));
      } catch (error) {
        if (error instanceof FirestoreError && error.status === 404) return null;
        throw error;
      }
    },

    /** Todos los documentos de una colección ("pantries/x/items"). */
    async list(path) {
      const docs = [];
      let pageToken = '';
      do {
        const url = `${root}/${path}?pageSize=300${pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : ''}`;
        const page = await call(url);
        docs.push(...(page.documents ?? []).map(toDoc));
        pageToken = page.nextPageToken ?? '';
      } while (pageToken);
      return docs;
    },

    /**
     * Escribe todo junto: writes = [{ path, set?, update?, increments?, mustNotExist? }].
     * - set: el documento entero; update: solo esos campos (claves con puntos = dentro de un mapa).
     * - increments: { campo: n }, sumas que no pisan lo que escribió otra persona a la vez.
     * - unions: { campo: [valores] }, agregar a una lista sin repetir (como arrayUnion).
     * Devuelve, por escritura, el valor final de cada campo sumado.
     */
    async commit(writes) {
      const body = {
        writes: writes.map(({ path, set, update: changes, increments, unions, mustNotExist }) => {
          const transforms = [
            ...Object.entries(increments ?? {}).map(([field, n]) => ({ fieldPath: fieldPath(...field.split('.')), increment: encodeValue(n) })),
            ...Object.entries(unions ?? {}).map(([field, values]) => ({ fieldPath: fieldPath(...field.split('.')), appendMissingElements: { values: values.map(encodeValue) } })),
          ];
          const name = `${docPrefix}/${path}`;
          // Solo sumas: como hace la app, un update sin campos que exige que el documento exista.
          const update = !set && !changes ? {} : changes;
          const write = { update: { name, fields: {} } };
          if (set) write.update.fields = encodeFields(set);
          if (update) {
            const nested = {};
            const paths = [];
            for (const [key, value] of Object.entries(update)) {
              const parts = key.split('.');
              let node = nested;
              for (const part of parts.slice(0, -1)) node = node[part] ??= {};
              node[parts.at(-1)] = value;
              paths.push(fieldPath(...parts));
            }
            write.update.fields = encodeFields(nested);
            write.updateMask = { fieldPaths: paths };
            if (!mustNotExist) write.currentDocument = { exists: true };
          }
          if (mustNotExist) write.currentDocument = { exists: false };
          if (transforms.length) write.updateTransforms = transforms;
          return write;
        }),
      };
      const result = await call(`${root}:commit`, { method: 'POST', body: JSON.stringify(body) });
      return (result.writeResults ?? []).map((res, i) => {
        const fields = Object.keys(writes[i].increments ?? {});
        return Object.fromEntries(fields.map((field, n) => [field, decodeValue(res.transformResults?.[n])]));
      });
    },
  };
}

/**
 * Canjea el token de sesión de Firebase (refresh token) por uno nuevo para entrar: { idToken, refreshToken, uid,
 * expiresAt }. Si la sesión ya no vale (se cerró, se borró la cuenta), tira un error.
 */
export async function refreshSession(config, refreshToken, fetchImpl = fetch) {
  const host = config.emulator?.auth ? `http://${config.emulator.auth}/securetoken.googleapis.com` : 'https://securetoken.googleapis.com';
  const response = await fetchImpl(`${host}/v1/token?key=${encodeURIComponent(config.apiKey)}`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: refreshToken }).toString(),
  });
  const json = await response.json().catch(() => ({}));
  if (!response.ok || !json.id_token) throw new FirestoreError(401, 'La sesión de Google ya no vale: hay que volver a entrar.');
  return {
    idToken: json.id_token,
    refreshToken: json.refresh_token ?? refreshToken,
    uid: json.user_id,
    expiresAt: Date.now() + Number(json.expires_in ?? 3600) * 1000,
  };
}

/** Lo que dice el ID token (sin verificar la firma: solo para leer el mail de un token que ya dio Google). */
export function tokenClaims(idToken) {
  try {
    const payload = idToken.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
    return JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(payload), (c) => c.charCodeAt(0))));
  } catch {
    return {};
  }
}
