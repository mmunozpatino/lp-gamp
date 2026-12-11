// La configuración del proyecto de Firebase (consola de Firebase > Configuración del proyecto > Tus apps > Web).
// No es secreta: va en toda app web. Lo que protege los datos son las reglas de firestore.rules (cada usuario lee
// y escribe solo lo suyo).
//
// En null, la app anda en modo de prueba: los datos quedan solo en este dispositivo y no pide login.
export const firebaseConfig = null;
