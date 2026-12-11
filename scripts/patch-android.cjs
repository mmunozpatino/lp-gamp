// Una sola vez, al crear el proyecto Android: versión y firma por variables de entorno, permiso para instalar
// actualizaciones y pantalla de inicio de un solo color. Queda commiteado; no hace falta volver a correrlo.
const fs = require('node:fs');
const path = require('node:path');

const app = path.join(__dirname, '..', 'android', 'app');
const edit = (file, fn) => fs.writeFileSync(file, fn(fs.readFileSync(file, 'utf8')));
const must = (text, from, to) => {
  if (!text.includes(from)) throw new Error('No encontré: ' + from.slice(0, 60));
  return text.replace(from, to);
};

edit(path.join(app, 'src/main/AndroidManifest.xml'), (m) =>
  must(m, '<uses-permission android:name="android.permission.INTERNET" />',
    '<uses-permission android:name="android.permission.INTERNET" />\n' +
    '    <!-- "Actualizar ahora": abre el cartel de Android para instalar el APK nuevo. Siempre pide confirmar. -->\n' +
    '    <uses-permission android:name="android.permission.REQUEST_INSTALL_PACKAGES" />'));

edit(path.join(app, 'build.gradle'), (g) => {
  g = must(g, "apply plugin: 'com.android.application'\n",
    "apply plugin: 'com.android.application'\n\n" +
    '// Versión y firma llegan por variables de entorno: el workflow de GitHub y scripts/build-apk.mjs.\n' +
    'def lpEnv = System.getenv()\n' +
    "def lpKeystore = lpEnv['LP_KEYSTORE_FILE']\n");
  g = must(g, 'versionCode 1\n        versionName "1.0"',
    "versionCode((lpEnv['LP_VERSION_CODE'] ?: '1') as Integer)\n        versionName(lpEnv['LP_VERSION_NAME'] ?: '0.0.0-dev')");
  g = must(g, '    buildTypes {\n        release {\n',
    '    signingConfigs {\n        release {\n            if (lpKeystore) {\n' +
    '                storeFile file(lpKeystore)\n' +
    "                storePassword lpEnv['LP_KEYSTORE_PASSWORD']\n" +
    "                keyAlias 'lp'\n" +
    "                keyPassword lpEnv['LP_KEYSTORE_PASSWORD']\n" +
    '            }\n        }\n    }\n' +
    '    buildTypes {\n        release {\n            if (lpKeystore) signingConfig signingConfigs.release\n');
  return g;
});

// Pantalla de inicio: el color de fondo de la app en vez del logo de Capacitor.
const res = path.join(app, 'src/main/res');
for (const dir of fs.readdirSync(res)) {
  const png = path.join(res, dir, 'splash.png');
  if (dir.startsWith('drawable') && fs.existsSync(png)) fs.rmSync(png);
}
fs.writeFileSync(path.join(res, 'drawable/splash.xml'),
  '<?xml version="1.0" encoding="utf-8"?>\n<layer-list xmlns:android="http://schemas.android.com/apk/res/android">\n' +
  '    <item android:drawable="@color/splash_background" />\n</layer-list>\n');
console.log('Listo');
