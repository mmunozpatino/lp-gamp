// Arma ui/vendor/lib.js: Firebase (login y Firestore), Capacitor y los plugins de login con Google y del escáner (el de notificaciones se usa con registerPlugin, solo en el celular), en
// un solo archivo que la pantalla importa sin compilar nada más. Se commitea: solo hay que volver a correrlo
// (npm run vendor) al actualizar alguna de esas dependencias.
import { build } from 'esbuild';

const entry = `
export { initializeApp } from 'firebase/app';
export {
  initializeAuth, indexedDBLocalPersistence, browserLocalPersistence, browserPopupRedirectResolver,
  GoogleAuthProvider, signInWithPopup, signInWithCredential, signOut, onAuthStateChanged,
} from 'firebase/auth';
export {
  initializeFirestore, persistentLocalCache, persistentMultipleTabManager, collection, doc, onSnapshot,
  setDoc, deleteDoc, writeBatch, query, where, increment, arrayUnion, arrayRemove, deleteField,
} from 'firebase/firestore';
export { Capacitor, registerPlugin } from '@capacitor/core';
export { FirebaseAuthentication } from '@capacitor-firebase/authentication';
export { BarcodeScanner, BarcodeFormat } from '@capacitor-mlkit/barcode-scanning';
`;

await build({
  stdin: { contents: entry, resolveDir: process.cwd(), sourcefile: 'vendor-entry.js' },
  bundle: true,
  format: 'esm',
  minify: true,
  target: 'es2022',
  legalComments: 'none',
  outfile: 'ui/vendor/lib.js',
  logLevel: 'info',
});
