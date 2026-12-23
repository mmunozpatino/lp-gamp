// Un Firestore de mentira en memoria, con lo que usan las herramientas: pantriesOf, list y commit (con sumas).

export function fakeStore(uid, docs = {}) {
  const db = structuredClone(docs); // { 'pantries/x': {...}, 'pantries/x/items/y': {...} }
  const commits = [];
  // Lo que va al historial de cada producto (con la hora, que cambia) se guarda aparte de commits: [{ path, at, delta, by, brand }].
  const logs = [];
  const children = (path) => Object.entries(db)
    .filter(([key]) => key.startsWith(`${path}/`) && !key.slice(path.length + 1).includes('/'))
    .map(([key, value]) => ({ ...structuredClone(value), id: key.split('/').pop() }));
  const setPath = (target, key, value) => {
    const parts = key.split('.');
    let node = target;
    for (const part of parts.slice(0, -1)) node = node[part] ??= {};
    node[parts.at(-1)] = value;
  };
  const getPath = (target, key) => key.split('.').reduce((node, part) => node?.[part], target);
  return {
    uid,
    db,
    commits,
    logs,
    async pantriesOf(who) {
      return children('pantries').filter((p) => (p.members ?? []).includes(who));
    },
    async list(path) {
      return children(path);
    },
    async commit(writes) {
      commits.push(structuredClone(writes).map((write) => {
        const log = write.unions?.log ?? write.set?.log;
        for (const entry of log ?? []) logs.push({ path: write.path, ...entry });
        if (write.unions?.log) {
          delete write.unions.log;
          if (!Object.keys(write.unions).length) delete write.unions;
        }
        return write;
      }));
      return writes.map(({ path, set, update, increments, unions, mustNotExist }) => {
        if (mustNotExist && db[path]) throw new Error('ya existe');
        if (!set && !mustNotExist && !db[path]) throw new Error('no existe');
        if (set) db[path] = structuredClone(set);
        for (const [key, value] of Object.entries(update ?? {})) setPath(db[path], key, structuredClone(value));
        const result = {};
        for (const [key, n] of Object.entries(increments ?? {})) {
          setPath(db[path], key, (Number(getPath(db[path], key)) || 0) + n);
          result[key] = getPath(db[path], key);
        }
        for (const [key, values] of Object.entries(unions ?? {})) {
          setPath(db[path], key, [...new Set([...(getPath(db[path], key) ?? []), ...values])]);
        }
        return result;
      });
    },
  };
}

/** Dos alacenas: Casa (con productos y una persona más) y Oficina; y una de otra persona que no se debe ver. */
export function sampleDocs() {
  return {
    'pantries/casa': { name: 'Casa', owner: 'yo', members: ['yo', 'ella'], people: { yo: { name: 'Yo', email: 'yo@x.test' }, ella: { name: 'Ella', email: 'ella@x.test' } }, invites: [], createdAt: 1 },
    'pantries/casa/items/leche': { pantry: 'casa', name: 'Leche', category: 'Lácteos', barcodes: ['7790742000017'], units: 3, min: 1, uses: 5, createdAt: 1 },
    'pantries/casa/items/yerba': { pantry: 'casa', name: 'Yerba', category: 'Infusiones', barcodes: [], units: 1, min: 1, uses: 2, createdAt: 1 },
    'pantries/casa/items/arroz': { pantry: 'casa', name: 'Arroz', category: 'Almacén', barcodes: [], units: 0, min: 0, uses: 0, createdAt: 1 },
    'pantries/oficina': { name: 'Oficina', owner: 'yo', members: ['yo'], people: { yo: { name: 'Yo', email: 'yo@x.test' } }, invites: [], createdAt: 2 },
    'pantries/oficina/items/cafe': { pantry: 'oficina', name: 'Café', category: 'Infusiones', barcodes: ['7790150000011'], units: 2, min: 0, uses: 1, createdAt: 1 },
    'pantries/ajena': { name: 'Ajena', owner: 'otro', members: ['otro'], people: {}, invites: [], createdAt: 3 },
    'pantries/ajena/items/x': { pantry: 'ajena', name: 'Leche', category: 'Lácteos', barcodes: [], units: 9, min: 0, uses: 0, createdAt: 1 },
  };
}
