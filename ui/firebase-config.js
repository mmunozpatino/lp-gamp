// La configuración del proyecto de Firebase (consola de Firebase > Configuración del proyecto > Tus apps > Web).
// No es secreta: va en toda app web. Lo que protege los datos son las reglas de firestore.rules (cada usuario lee
// y escribe solo lo suyo).
//
// En null, la app anda en modo de prueba: los datos quedan solo en este dispositivo y no pide login.
export const firebaseConfig = {
  apiKey: 'AIzaSyDzNAn8mYL6NFUqbKNjJ1Tw9Z9NYjmRCKA',
  authDomain: 'lp-gamp.firebaseapp.com',
  projectId: 'lp-gamp',
  storageBucket: 'lp-gamp.firebasestorage.app',
  messagingSenderId: '386833187629',
  appId: '1:386833187629:web:230b4a98a55d34255c09a4',
};
