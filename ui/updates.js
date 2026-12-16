// Versiones y actualizaciones, igual que en LP Cine Vault: cada push a main publica una versión en GitHub
// Releases con el APK. La app sabe su versión por build-info.json (lo escribe el workflow; sin él es de desarrollo y
// no busca nada). La última versión y la descarga las resuelve la parte nativa (LpUpdaterPlugin.java), nunca la
// interfaz: esta solo pide "¿hay una nueva?" y "actualizá".

export const REPO = 'mmunozpatino/lp-gamp';
export const RELEASES_PAGE = `https://github.com/${REPO}/releases`;

const native = () => Boolean(window.Capacitor?.isNativePlatform?.());

/** "v0.1.12" -> [0, 1, 12]. null si no es una versión. */
export function versionParts(text) {
  const match = /^v?(\d+)\.(\d+)\.(\d+)$/.exec(String(text ?? '').trim());
  return match ? match.slice(1).map(Number) : null;
}

/** Si `candidate` es más nueva que `current`. */
export function isNewer(candidate, current) {
  const [a, b] = [versionParts(candidate), versionParts(current)];
  if (!a || !b) return false;
  for (let i = 0; i < 3; i += 1) if (a[i] !== b[i]) return a[i] > b[i];
  return false;
}

async function bundledJson(name) {
  try {
    const response = await fetch(name, { cache: 'no-store' });
    return response.ok ? await response.json() : null;
  } catch {
    return null;
  }
}

/** { version, commit } o null si es una versión de desarrollo. */
export async function loadBuildInfo() {
  const info = await bundledJson('build-info.json');
  return info && versionParts(info.version) ? info : null;
}

/** Las novedades de una versión, de changelog.json (viaja con la app). [{ title, body }] */
export async function changesOf(version) {
  const data = await bundledJson('changelog.json');
  const entry = (data?.versions ?? []).find((v) => v.version === version);
  return Array.isArray(entry?.changes) ? entry.changes.filter((c) => typeof c?.title === 'string') : [];
}

/**
 * El texto de una release (lo arma releaseNotes de scripts/changelog.mjs: "- título" y debajo la explicación con
 * sangría) -> [{ title, body }], para mostrarlo igual que las novedades. "Sin cambios en la app." -> [].
 */
export function parseReleaseNotes(text) {
  const changes = [];
  let gap = false;
  for (const raw of String(text ?? '').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) {
      gap = true;
      continue;
    }
    const item = /^[-*•]\s+(.*)$/.exec(raw);
    if (item || !changes.length) {
      changes.push({ title: (item ? item[1] : line).trim(), body: '' });
    } else {
      const change = changes.at(-1);
      change.body += change.body ? (gap ? '\n\n' : ' ') + line : line;
    }
    gap = false;
  }
  return changes.filter((change) => change.title && !/^sin cambios en la app\.?$/i.test(change.title));
}

/** 4404019 -> "4,2 MB". */
export function megabytes(bytes) {
  const value = Math.max(0, Number(bytes) || 0) / (1024 * 1024);
  return `${value.toLocaleString('es-AR', { minimumFractionDigits: 1, maximumFractionDigits: 1 })} MB`;
}

/**
 * { tag: "v0.1.7", notes }: la última publicada y sus novedades. La parte nativa lo saca de la redirección de
 * github.com y de version.json, sin la API de GitHub (que tiene un límite de consultas por IP).
 */
export async function latestRelease() {
  if (!native()) throw new Error('Solo en la app instalada.');
  const result = await window.Capacitor.nativePromise('LpUpdater', 'latestRelease', {});
  return { tag: result.tag, notes: typeof result.notes === 'string' ? result.notes.trim() : '' };
}

/**
 * Baja el APK nuevo, lo comprueba y abre el cartel de instalación de Android.
 * onProgress({ state: 'progress', received, total } | { state: 'permission' } | { state: 'installing', version }).
 */
export function installUpdate(onProgress) {
  return new Promise((resolve, reject) => {
    if (!native()) {
      reject(new Error('Solo en la app instalada.'));
      return;
    }
    window.Capacitor.nativeCallback('LpUpdater', 'installUpdate', {}, (result, error) => {
      if (error) {
        reject(new Error(error.message || 'No se pudo actualizar.'));
        return;
      }
      onProgress?.(result);
      if (result?.state !== 'progress') resolve(result);
    });
  });
}

/** Abre una página de GitHub en el navegador. */
export async function openUrl(url) {
  if (native()) {
    await window.Capacitor.nativePromise('LpUpdater', 'openUrl', { url });
  } else {
    window.open(url, '_blank', 'noopener');
  }
}
