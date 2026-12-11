# LP Gamp

El stock de las alacenas de la casa: cuántas unidades hay de cada producto, cargar la compra escaneando códigos de
barras y descontar lo que se usa en uno o dos toques. Varias alacenas (Casa, Oficina…), conteo por unidades.
El nombre viene de la Ley de Gamp de Harry Potter: la comida no se crea de la nada, solo se multiplica si ya hay.

App Android hecha con Capacitor 8 (la pantalla es HTML/JS sin compilar en `ui/`, la parte nativa en `android/`) y la
misma pantalla como web en GitHub Pages (https://mmunozpatino.github.io/lp-gamp/). Base copiada de LP Exchange
(`C:\Develop\lp-cambio`); diseño en línea con LP Store y LP Cine Vault: oscuro por defecto, violeta `#9b5cff`,
dorado para "queda poco" y rojo para "sin stock".

## Datos
- `ui/pantry.js`: la lógica sin pantalla ni base (estado de cada producto, búsqueda, filtros, categorías, favoritos,
  para comprar, personas de una alacena, nombre desde Open Food Facts). Tiene tests.
- `ui/db.js`: dónde se guarda. Con `ui/firebase-config.js` completo: Firestore con login de Google y caché sin
  conexión. Con la configuración en `null`: **modo de prueba**, todo en localStorage, con un usuario de prueba
  (`prueba@lp-gamp.test`) que ve, como en Firestore, solo sus alacenas y las invitaciones a su mail.
- **Cada alacena se comparte por separado** (decisión de la usuaria, 2026-12-11): una persona tiene N alacenas y
  cada alacena tiene N personas.
  - `pantries/<id>`: `name`, `owner` (quien la creó), `members` (uids que la ven y la editan), `people` (nombre y mail
    de cada uno, para mostrarlos), `invites` (mails de Google invitados que todavía no aceptaron).
  - `pantries/<id>/items/<id>`: los productos de esa alacena: `name`, `category`, `barcodes`, `units`, `min` (avisar
    cuando queden esa cantidad o menos; por defecto 0 = cuando se termina), `uses` (de ahí salen los favoritos).
    El mismo producto en dos alacenas son dos items; un código de barras conocido en otra alacena se copia al comprar.
  - Usar y comprar escriben sumas (`increment`), no el total, para no pisar lo que carga otra persona a la vez. Si
    dos usan lo último a la vez y queda en negativo, el primero que lo ve lo vuelve a 0.
  - Invitar: se suma el mail a `invites` y se comparte un mensaje con el link. Quien entra con ese mail ve "Te
    invitó…" (inicio y lista de alacenas) y al aceptar pasa a `members`. La dueña saca personas y borra la alacena;
    las demás pueden salir.
- Reglas de seguridad en `firestore.rules`: solo `members` leen y escriben; invitados solo pueden leer, aceptar o
  rechazar. Sin probar contra Firestore real todavía. La configuración web de Firebase no es secreta y va en el repo.

## Pantallas
- Inicio: selector de alacena, buscador, filtros Todo / Poco / Sin stock, categorías plegables, − y + por producto
  con "Deshacer". Abajo, "Usé" y "Compré".
- Usé / Compré (`#move-dialog`): el mismo diálogo con interruptor. Escáner (solo en la app), buscador, favoritos (Usé;
  mantener apretado = se terminó) o lo que faltaba (Compré), y "Esta vez" con lo cargado.
- **La marca no importa** (decisión de la usuaria): dos leches de distintas marcas son "Leche". Un código desconocido
  se busca en Open Food Facts; `typeOf` (lista `TYPES` de `ui/pantry.js`) dice qué es y `findSame` encuentra el
  producto de la alacena: se guarda el código ahí y suma o resta sin preguntar. Si no hay de eso: al comprar, alta con
  el tipo como nombre; al usar, elegir de qué producto es. Ponerle a un producto el nombre de otro los une.
- Escáner: `@capacitor-mlkit/barcode-scanning` con `startScan` (la cámara va detrás de la página: clase `scanning` en
  `<html>` deja transparente lo necesario). El mismo código dentro de 1,8 s es la misma lectura.
- Login en Android: `@capacitor-firebase/authentication` con `skipNativeAuth` (selector de cuentas de Android) y el
  token se pasa al SDK web de Firebase. En la web, la ventana de Google.
- `ui/vendor/lib.js`: Firebase, Capacitor y los dos plugins en un archivo (`npm run vendor`, con esbuild). Se commitea;
  solo se regenera al actualizar esas dependencias.

## Firebase (lo arma la usuaria, una vez)
1. Proyecto en https://console.firebase.google.com, con Authentication > Google activado y Firestore Database.
2. App web: su configuración va en `ui/firebase-config.js`.
3. App Android con paquete `ar.lp.gamp` y las huellas SHA-1 de la clave de firma (y de la de depuración):
   `google-services.json` va en `android/app/`.
4. Authentication > Settings > Dominios autorizados: agregar `mmunozpatino.github.io`.
5. Reglas de `firestore.rules` en Firestore > Reglas.

## Desarrollo
- `npm test`: lógica de `ui/pantry.js` y `version.json`.
- `npm run dev`: la pantalla en http://localhost:5180 (en modo de prueba si no hay configuración de Firebase).
- `npm run apk`: APK en `dist\LP Gamp.apk`. **Gradle solo corre desde una pestaña del panel Terminal.**
- "Atrás" de Android: cada diálogo agrega un paso al historial y `MainActivity` hace `goBack()` si se puede.

## Versiones y actualizaciones
Igual que LP Exchange: cada push a `main` corre `.github/workflows/version.yml` (tests, APK firmado, release
`v0.1.<corrida>` con `LP-Gamp.apk` y `version.json`, y la web en GitHub Pages). `scripts/build-info.mjs` escribe
`ui/build-info.json` y `ui/changelog.json` (no se commitean; sin ellos la app es de desarrollo y no busca nada).
En la web no se buscan actualizaciones: siempre es la última.
- **Novedades = mensajes de commit**, públicos y leídos en la app: en español, entendibles, sin datos personales.
- **Firma:** `~/.lp-gamp-firma` (`lp-release.jks`, `clave.txt`), fuera del repo; en GitHub, secretos
  `ANDROID_KEYSTORE_BASE64` y `ANDROID_KEYSTORE_PASSWORD`. Si se pierde, hay que desinstalar en cada dispositivo.
