// Arma version.json, que se publica junto al APK en cada versión. La app lo baja de
// github.com/<repo>/releases/download/<tag>/version.json, que no cuenta para el límite de la API de GitHub
// (60 consultas por hora por IP, compartidas por todos los dispositivos de la casa). Trae las novedades y el tamaño
// y la huella SHA-256 del APK, para comprobarlo antes de instalarlo.
//
// node scripts/version-json.mjs <versión> <apk> <novedades.md> <salida>
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export function buildVersionJson({ version, apkName, apkBytes, notes }) {
  if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error(`Versión inválida: ${version}`);
  return {
    version,
    notes: String(notes ?? '').trim(),
    apk: { name: apkName, size: apkBytes.length, sha256: createHash('sha256').update(apkBytes).digest('hex') },
  };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [version, apk, notesFile, output] = process.argv.slice(2);
  if (!output) {
    console.error('Uso: node scripts/version-json.mjs <versión> <apk> <novedades.md> <salida>');
    process.exit(1);
  }
  const data = buildVersionJson({ version, apkName: path.basename(apk), apkBytes: readFileSync(apk), notes: readFileSync(notesFile, 'utf8') });
  writeFileSync(output, JSON.stringify(data, null, 2) + '\n');
  console.log(`version.json: ${data.version}, ${data.apk.name} ${data.apk.size} bytes, sha256 ${data.apk.sha256}`);
}
