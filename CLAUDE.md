# LP Gamp

El stock de las alacenas de la casa: cuántas unidades hay de cada producto, cargar la compra escaneando códigos de
barras y descontar lo que se usa en uno o dos toques. Varias alacenas (Casa, Oficina…), conteo por unidades.
El nombre viene de la Ley de Gamp de Harry Potter: la comida no se crea de la nada, solo se multiplica si ya hay.

App Android hecha con Capacitor 8 (la pantalla es HTML/JS sin compilar en `ui/`, la parte nativa en `android/`) y la
misma pantalla como web en GitHub Pages (https://mmunozpatino.github.io/lp-gamp/). Base copiada de LP Exchange
(`C:\Develop\lp-cambio`). Diseño (pasada de 2026-12-15, canvas "LP Gamp: nueva pasada de diseño" en Claude): "una
despensa, no una planilla". Fondo lila grisáceo `#EFEDF3`, tarjetas blancas, texto `#22182E`, violeta `#5B2FE0`; en
oscuro, berenjena `#19141F`. Mostaza = "queda poco", tomate = "sin stock", albahaca = bien / en el carrito. Letras
propias en `ui/fonts/` (woff2, licencia OFL): Young Serif para nombres, títulos, precios y totales (solo tiene cifras
de estilo antiguo: los contadores chicos van en Onest) y Onest para el resto. La lista del super es un ticket (borde
en zigzag con `mask`). Sin rótulos en mayúsculas ni ` · ` en los textos. En Ajustes: Claro / Oscuro / Como el celular
(`data-theme` en `<html>`).

## Datos
- `ui/pantry.js`: la lógica sin pantalla ni base (estado de cada producto, búsqueda, filtros, categorías, favoritos,
  para comprar, personas de una alacena, nombre desde Open Food Facts). Tiene tests.
- `ui/db.js`: dónde se guarda. Con `ui/firebase-config.js` completo: Firestore con login de Google y caché sin
  conexión. Con la configuración en `null`: **modo de prueba**, todo en localStorage, con un usuario de prueba
  (`prueba@lp-gamp.test`) que ve, como en Firestore, solo sus alacenas y las invitaciones a su mail.
- **Modo de prueba a propósito** (con Firebase configurado): "Probar sin cuenta (modo de prueba)" en el login y "Usar
  modo de prueba" / "Salir del modo de prueba" en Ajustes. Se recuerda por dispositivo (`lp-gamp:modo-prueba`) y se
  recarga la página. No carga Firebase ni toca Firestore; la sesión de Google queda abierta y al salir vuelve a la
  cuenta. Sus datos van aparte (`lp-gamp:datos-prueba`, no `lp-gamp:datos-v2`), así nunca entran en la oferta de pasar
  los datos sin cuenta (los de antes del login) a la cuenta. `storageMode` en `ui/pantry.js` decide.
- **Cada alacena se comparte por separado** (decisión de la usuaria, 2026-12-11): una persona tiene N alacenas y
  cada alacena tiene N personas.
  - `pantries/<id>`: `name`, `owner` (quien la creó), `members` (uids que la ven y la editan), `people` (nombre y mail
    de cada uno, para mostrarlos), `invites` (mails de Google invitados que todavía no aceptaron).
  - `pantries/<id>/items/<id>`: los productos de esa alacena: `name`, `category`, `barcodes`, `units`, `min` (avisar
    cuando queden esa cantidad o menos; por defecto 1, desde 2026-12-22: antes era 0 = cuando se termina, y los
    productos que ya lo tienen guardado no cambian), `uses` (de ahí salen los favoritos) y
    `brands` (ver "Marcas") y `log` (ver "Historial"). El mismo producto en dos alacenas son dos items; un código de barras conocido en otra
    alacena se copia al comprar.
  - Usar y comprar escriben sumas (`increment`), no el total, para no pisar lo que carga otra persona a la vez (con
    marca, el total y `brands.<clave>.units` en la misma escritura). Si dos usan lo último a la vez y queda en
    negativo (el total o una marca), el primero que lo ve lo vuelve a 0.
  - `pantries/<id>/lists/<id>`: las listas del super: `createdAt`, `status` (`open` / `done`), `finishedAt`, `added`
    (si al terminar se sumó lo del carrito a la alacena) e `items`, un **mapa** de renglones (`name`, `product`, `qty`,
    `price` por unidad, `done`, `order`) para que dos personas marquen a la vez sin pisarse. Una lista en curso por alacena.
  - Compartir: arriba en Alacena, siempre a la vista, "Compartir" (o las caras de quienes la comparten, con un +), y
    la fila "Compartir" de cada alacena. Abren `#share-dialog`: invitar por mail, las invitaciones pendientes
    (volver a mandar el mensaje o cancelar) y las personas (la dueña saca). `checkInvite` e `inviteMessage` en `ui/pantry.js`.
  - Invitar: se suma el mail a `invites` y se comparte un mensaje con el link. Quien entra con ese mail ve "Te
    invitó…" (inicio y lista de alacenas) y al aceptar pasa a `members`. La dueña saca personas y borra la alacena;
    las demás pueden salir.
- Reglas de seguridad en `firestore.rules`: solo `members` leen y escriben; invitados solo pueden leer, aceptar o
  rechazar. Cargadas y probadas en Firestore (proyecto `lp-gamp`, 2026-12-15). La configuración web de Firebase y
  `android/app/google-services.json` no son secretos y van en el repo (el CI compila el APK con ese archivo).
- **Sin `CapacitorHttp`:** desvía los pedidos de la página por el lado nativo y corta las conexiones abiertas de
  Firestore (en Android nada llegaba al servidor). Open Food Facts acepta pedidos directos (CORS).
- Escuchar los productos de una alacena recién creada falla hasta que el servidor la recibe: `watchItems` reintenta.

## Pantallas
Una sola barra abajo: las pestañas Alacena y Listas y, en el medio, los botones Usé y Compré (decisión de la
usuaria: nada de dos barras).
- Alacena: selector de alacena, personas, una barra Todo / Queda poco / Sin stock (filtran), el aviso de la lista del
  super (talón de ticket), buscador, categorías plegables, − y + por producto con "Deshacer".
- Usé / Compré abren una hoja rápida (`#quick-dialog`): buscador, favoritos (Usé; mantener apretado = se terminó) o lo
  que faltaba (Compré). Escanear o "Cargar varios productos" abren la pantalla completa (`#move-dialog`): escáner
  (solo en la app), buscador, "+ Nuevo" y lo cargado con − y +. Todo se escribe al momento (no hay "guardar").
- Listas: arriba la en curso (si hay) y las anteriores por mes, cada mes un ticket con su total; cada una con el
  detalle, cuánto subió o bajó cada precio desde la vez anterior, Compartir y "Repetir esta lista". Sin lista en curso,
  un botón flotante "Nueva lista" arma una (`#build-dialog`, con lo que falta y cantidades); con una en curso, no.
- **Sumar a la lista algo que todavía hay** (aunque tenga stock): en la ficha del producto, "Agregar a la lista del
  super" (si ya está: cuántos, con − y +, y "Sacar de la lista"; se escribe al momento, sin "Guardar"), o mantener
  apretado el producto en Alacena (con "Deshacer"). Si ya está en la lista (y no en el carrito), sube la cantidad; si
  no hay lista en curso, la empieza con ese renglón (igual que `agregar_a_la_lista` del conector). Lo que está en la
  lista en curso lleva un carrito en albahaca al lado del nombre. En "Nueva lista" (decisión de la usuaria, 2026-12-22):
  arriba el buscador (toda la alacena, o anota lo que no está); después Sin stock y Queda poco, abiertas y ya marcadas,
  y el resto de la alacena plegado por cuántas quedan (Queda 1, Quedan 2, Quedan 3 o más), cada sección con "N de M"
  marcadas; la cantidad aparece solo en lo marcado. Lo que se marca buscando abre su sección. Lógica: `listLineOf`, `listedProducts`, `addToListPlan`, `listCandidates`.
- La lista en curso es una pantalla propia (`#list-dialog`, sin la barra de abajo; "Atrás" vuelve a donde estaba): en
  el super marcar lo que va al carrito (solo con la casilla) y anotar el precio por unidad. La cantidad, con − y + (con
  una sola, el − la saca de la lista, con "Deshacer"); tocar el nombre no hace nada. Al terminar: "Solo
  terminar" o "Sumar a <alacena> y terminar" (suma lo del carrito; lo que no está en la alacena se da de alta). Las dos
  la guardan con fecha y precios y llevan a Listas.
- **Historial: cuánto dura cada cosa** (decisión de la usuaria, 2026-12-22): cada compra y cada uso queda en el
  producto, en `log: [{ at, delta, by, brand?, from? }]` (`from`: `escaner`, `lista` o `asistente`; a mano, nada), con
  `arrayUnion` en la misma escritura que la suma (app y conector de IA; "Deshacer" vuelve el producto, y su historial,
  a como estaba; unir dos productos junta sus historiales). Las listas del super terminadas también cuentan como
  compras. En la ficha del producto, "Cuánto dura": cada cuánto se compra (días de compra, en promedio), cada cuánto
  se usa una y para cuántos días alcanza lo que hay, y "Ver el historial" con lo último. El historial entero es una
  pantalla aparte (`#history-dialog`, decisión de la usuaria: en la ficha quedaba muy cargado): por día, con la hora y
  de dónde vino, y Todo / Compras / Usos. Lógica: `durationStats`, `logOf`, `logText`, `historyDays` en `ui/pantry.js`. Arrancó en la 0.1.25:
  lo de antes no está (salvo las listas). Sin cambios en `firestore.rules`.
- **El producto es el tipo; adentro, las marcas** (decisión de la usuaria, 2026-12-15; antes la marca no importaba):
  dos leches de distintas marcas son una fila "Leche" con el total, y al ampliarla (la flechita, solo si tiene alguna
  marca) se ve cuántas hay de cada marca, cada una con su − y su +, y "+ Otra marca".
  - Datos: `brands: { <clave>: { name, units, codes } }` en el item (clave = `brandKey(nombre)`, sin tildes ni signos).
    `units` sigue siendo el total; "sin marca" no se guarda: es el total menos las marcas, así lo de antes es todo
    "sin marca" sin migrar. Si las marcas suman más que el total (alguien descontó con una versión vieja), `brandsOf`
    lo ajusta al mostrar. Lógica en la sección "Marcas" de `ui/pantry.js`.
  - Un código desconocido se busca en Open Food Facts (nombre y marca); `typeOf` (lista `TYPES`) dice qué es y
    `findSame` encuentra el producto de la alacena: se guarda el código ahí, como de esa marca, y suma o resta de esa
    marca sin preguntar. Si no hay de eso: al comprar, alta con el tipo como nombre y la marca; al usar, elegir de qué
    producto es. Ponerle a un producto el nombre de otro los une (con sus marcas).
  - Escanear: suma o resta de la marca del código; si esa marca está en 0, sale de lo sin marca y después de la que
    más hay (`useFrom`). A mano (el − de la fila, Usé, favoritos, "se terminó"): si hay stock de más de una marca (o
    de una marca y algo sin marca), pregunta "¿De cuál?" (`#brand-dialog`, `useChoices`). El + a mano va a sin marca.
  - En la ficha del producto: cuántas hay sin marca y de cada marca, "+ Agregar marca" y quitar una (sus unidades
    pasan a sin marca). Los códigos muestran de qué marca son.
  - La lista del super y los precios siguen por tipo; al sumar lo del carrito a la alacena va a sin marca.
- Escáner: `@capacitor-mlkit/barcode-scanning` con `startScan` (la cámara va detrás de la página: clase `scanning` en
  `<html>` deja transparente lo necesario). El mismo código dentro de 1,8 s es la misma lectura.
  Cada lectura muestra un aviso grande sobre la cámara (`#scan-flash`, el toast no se ve mientras escanea): +1 en
  albahaca al comprar, −1 en violeta al usar, en tomate si no se cargó nada, con el producto, la marca y cuántas hay ahora.
- Widget de Android (pedido de la usuaria, 2026-12-23: chico y lindo): 2x1, dos botones, Usé y Compré, que abren la app
  directo en el escáner. `ScanWidget.java` (sin datos, no se actualiza) abre `MainActivity` con una acción; `LpWidgetPlugin`
  la guarda hasta que la pantalla la toma (`takeWidget` / `openFromWidget` en `ui/app.js`: espera la sesión y la alacena, y
  cierra lo que haya abierto). Al salir de ese escáner ("Atrás", la flecha o "Listo") se cierra la app, no queda en la
  alacena (pedido de la usuaria; `scanFromWidget`). Novedades y actualización esperan a que termine de escanear (`whenNotMoving`).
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
- "Atrás" de Android: cada diálogo agrega un paso al historial y `MainActivity` hace `history.back()` si hay alguno (no
  `goBack()`: saltea los pasos agregados sin un toque en la página, como el escáner abierto desde el widget).

## LP Gamp para asistentes de IA (servidor MCP, `mcp/`)
Un conector para que cualquier asistente de IA que acepte servidores MCP remotos (Claude, ChatGPT, Cursor…) vea las
alacenas y sume o descuente productos. Está en internet (Cloudflare Workers, gratis) porque lo usan todas las personas
de las alacenas, cada una con su cuenta de Google: entra por OAuth 2.1 (PKCE y registro dinámico de clientes) con el
mismo login de Firebase que la app, y habla con Firestore con el token de esa persona, así que **las reglas de
`firestore.rules` se aplican igual** (solo ve lo suyo). Acepta volver a cualquier asistente con https (o localhost);
la página de login dice a qué sitio conecta.
- En la app: Ajustes > "Conectar con asistentes de IA" abre `#agent-dialog`: la dirección (Copiar y Compartir) y la guía para Gemini, Claude u otro asistente. Se muestra cuando
  `AGENT_CONNECTOR_URL` (en `ui/app.js`) tiene la dirección del servidor publicado, terminada en `/mcp`.
- Herramientas (nombres y parámetros en inglés, decisión de la usuaria 2026-12-16; descripciones, ejemplos y respuestas
  en castellano): `list_pantries`, `get_stock` (`filter`: `all` / `low_stock` / `out_of_stock`), `search_product`,
  `add_purchase`, `record_usage`, `get_shopping_list`, `add_to_shopping_list`. Parámetros: `pantry`, `product`,
  `brand`, `barcode`, `quantity`, `query`. Usan `ui/pantry.js` (el producto es el tipo: `findSame`/`typeOf`) y
  escriben sumas (`increment`) como la app; si queda en negativo, lo vuelve a 0. Marcas: `get_stock` y
  `search_product` muestran el desglose; `add_purchase` y `record_usage` aceptan `brand` (o "sin marca"); con
  código, la marca del código. Sin marca, sumar va a sin marca y descontar, si hay stock de varias, responde con las
  marcas para que el asistente pregunte.
- No guarda nada: los tokens que recibe el asistente llevan cifrado (clave `SECRET`, solo en Cloudflare) el ID token y el
  token de sesión de Firebase. Cambiar `SECRET` desconecta a todos (tienen que volver a conectar).
- La configuración de Firebase sale de `ui/firebase-config.js`: sin ella, el servidor no anda.
- Código: `src/server.js` (rutas y MCP por HTTP, sin estado), `src/oauth.js` (login), `src/firestore.js` (API REST),
  `src/tools.js` (herramientas). `src/worker.js` es solo la entrada de Cloudflare.
- Probar: `npm test` (también corre desde la raíz). Contra los emuladores de Firebase, con las reglas reales:
  `npm run emulador` en una terminal (necesita Java: el de Android Studio, `C:\Program Files\Android\Android Studio\jbr\bin`
  en el PATH; si Java falla con "Unable to establish loopback connection", `JAVA_TOOL_OPTIONS=-Djdk.net.unixdomain.tmpdir=<una carpeta>`)
  y `npm run prueba` en otra. `npm run dev` levanta el servidor en http://localhost:8787 con `mcp/.dev.vars` (no se
  commitea: `SECRET=...` y, para el emulador, `FIRESTORE_EMULATOR=127.0.0.1:8080`, `FIREBASE_AUTH_EMULATOR=127.0.0.1:9099`).

Publicarlo (una vez, y de nuevo cuando cambie `mcp/` o `ui/pantry.js`), desde `mcp/`:
1. `npm install` y `npx wrangler login` (cuenta de Cloudflare, gratis).
2. La clave, una sola vez: `node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))" | npx wrangler secret put SECRET`
3. `npm run publicar`: da la dirección, `https://lp-gamp-mcp.<cuenta>.workers.dev`.
4. Firebase > Authentication > Settings > Dominios autorizados: agregar `lp-gamp-mcp.<cuenta>.workers.dev`.
5. Poner la dirección (con `/mcp`) en `AGENT_CONNECTOR_URL` de `ui/app.js`, para que aparezca en Ajustes.

Conectarlo (cada persona, con su cuenta de Google de LP Gamp): en el asistente, agregar un conector o servidor MCP
remoto con la dirección `https://lp-gamp-mcp.<cuenta>.workers.dev/mcp` y entrar con Google al conectar. Por ejemplo:
- claude.ai: Configuración > Conectores > Agregar conector personalizado (queda también en Claude Desktop y el celular).
- Claude Code: `claude mcp add --transport http lp-gamp https://lp-gamp-mcp.<cuenta>.workers.dev/mcp` y `/mcp`.
- Gemini (en el navegador, cuenta personal de Google): https://gemini.google.com/devmode (Gemini Apps Developer Mode) >
  "+ Create new" > pegar la dirección > aceptar el aviso > nombre "LP Gamp" > Connect. Después, "@LP Gamp" en el chat.

Lo que pide Gemini (docs de Google "Connected Apps", revisado 2026-12-15) y cómo lo cumple el servidor:
- Streamable HTTP 2025-03-26 a 2025-11-25, solo POST con respuesta JSON (GET puede dar 405). Discovery por
  `/.well-known/oauth-authorization-server` y necesita `registration_endpoint` (registro dinámico) y PKCE S256.
- En el registro puede pedir `client_secret_basic`/`client_secret_post`: se le da una clave derivada del id de cliente
  y `SECRET` (no se guarda nada). Claude sigue con `none`.
- El refresh token no rota: al renovar se devuelve el mismo mientras la sesión de Firebase sea la misma.
- Esquemas simples (sin `default`, `additionalProperties`, `anyOf`…) y las cuatro anotaciones (`readOnlyHint`,
  `destructiveHint`, `idempotentHint`, `openWorldHint`) siempre: sin ellas Gemini supone que la herramienta borra.
  `structuredContent` todavía no lo usa: las respuestas van como texto. Un test lo controla.
- Para que lo use cualquiera sin devmode hay que publicarlo en Google Connected Console (en preview, con formulario de
  interés): política de privacidad y términos (URLs https), ícono 512×512, verificar el dominio con
  `/.well-known/google-connected-apps`, cuenta de prueba y revisión de Google. Una vez publicado, el esquema queda
  fijo: cambiarlo pide una dirección nueva (`/mcp/v2`).

## Notificaciones push (decisión de la usuaria, 2026-12-16: el Worker de Cloudflare, solo Android, con el producto)
Avisan cuando te invitan a una alacena y lo que hacen las demás personas en una alacena compartida (compras, usos,
lo que se terminó o quedó poco, listas del super, gente que entra o sale). Nunca lo que hace una misma.
- **Lógica pura** en `ui/notify.js` (con tests): tipos, preferencias (`{ on, types, off }`), eventos, cómo se junta
  una ráfaga (`summarize`: sumar y "Deshacer" se compensa) y el texto (`activityText`, `inviteText`). La usan la app y
  el Worker.
- **Avisar** (app y web, con cuenta): `ui/db.js` llama a `onActivity` al usar/comprar (`changeStock`, `finishStock`,
  `createItem` con unidades, `restoreItem`), al empezar o terminar una lista, al invitar, aceptar, salir o sacar a
  alguien. `ui/push.js` lo junta 2,5 s y lo manda a `POST /push/eventos` del Worker con el ID token de Firebase.
  Solo si la alacena tiene más de una persona (o es una invitación). Quien sale avisa antes de salir (después ya no
  puede leer la alacena).
- **El Worker** (`mcp/src/push.js`): verifica el token (`accounts:lookup`), lee la alacena con el token de esa
  persona (las reglas deciden; sin cambios en `firestore.rules`) y que sea de `members`. Las invitaciones salen
  enseguida al mail invitado (solo si está en `invites`; no se repite antes de 10 min). Lo demás espera en D1 y el cron
  de cada minuto (`scheduled` en `src/worker.js`) manda una notificación por persona y alacena cuando pasó un minuto
  sin nada nuevo (o cinco desde el primero), a cada celular de las demás personas según sus preferencias. Manda por
  la API HTTP v1 de FCM con una cuenta de servicio (`FCM_SERVICE_ACCOUNT`, secreto). Los tokens que FCM dice que ya
  no existen se borran. D1 guarda: `devices` (token, uid, mail, preferencias), `queue` y `invites_sent`; las tablas
  se crean solas. Sin `DB`, `/push/*` responde 503 y el servidor MCP anda igual.
- **Recibir** (solo la app de Android): Ajustes > Notificaciones (`#notify-dialog`): el interruptor general pide el
  permiso de Android 13+ recién ahí y registra el celular (`POST /push/dispositivo` con el token de FCM y las
  preferencias); si lo niega, muestra cómo darlo en los Ajustes del celular y se activa solo al volver. Qué tipos y en
  qué alacenas se guarda por cuenta en el dispositivo (`lp-gamp:notificaciones:<uid>`) y en el servidor. Cerrar
  sesión borra el celular del servidor. En la web y en modo de prueba se ven las opciones pero no se reciben.
- Plugin `@capacitor-firebase/messaging`, usado con `registerPlugin('FirebaseMessaging')` (así no entra el SDK web de
  mensajes en `ui/vendor/lib.js`). Canales `invitaciones` y `actividad`; ícono `ic_stat_gamp` y color en el manifiesto.
  Tocar una notificación abre la alacena (o la invitación, arriba en Alacena).
- Viaja por Google (FCM): el nombre de pila de quien lo hizo, el nombre de la alacena y los de los productos.
- Lo que se hace con el asistente de IA (herramientas MCP) o con una versión vieja de la app todavía no avisa.

Armarlo (una vez; lo hace la usuaria), desde `mcp/`:
1. Base D1: `npx wrangler d1 create lp-gamp-push`, y pegar el `database_id` en el bloque `[[d1_databases]]` de
   `wrangler.toml` (sacarle los `#`).
2. Cuenta de servicio que solo manda notificaciones: Google Cloud Console (proyecto `lp-gamp`) > IAM y administración >
   Cuentas de servicio > Crear, rol **Administrador de la API de Firebase Cloud Messaging**; en la cuenta, Claves >
   Agregar clave > JSON. Cargarla: `Get-Content clave.json -Raw | npx wrangler secret put FCM_SERVICE_ACCOUNT` (PowerShell) y borrar el archivo.
3. Que esté prendida la API "Firebase Cloud Messaging API" (V1) en el proyecto (Firebase > Configuración > Cloud Messaging).
4. `npm run publicar`.

## Cómo se trabaja: PRs a `develop` (decisión de la usuaria, 2026-12-16)
Cada push a `main` publica una versión, así que **nadie trabaja ni pushea directo a `main` ni a `develop`**. La
usuaria decide cuándo sale una versión.
1. Cada cambio en su rama, que sale de `develop` (`git switch -c claude/<tema> origin/develop`).
2. Se pushea la rama y se abre un PR **a `develop`** (`gh pr create --base develop`), en español: el título y la
   descripción son la novedad que se va a leer en la app (entendibles, sin datos personales). Un PR por tema.
   En cada PR corre `.github/workflows/ci.yml` (los tests).
3. La usuaria revisa y mergea a `develop` con **"Squash and merge"**: el commit que queda es el título y la
   descripción del PR, y eso sale en las novedades. Un agente no mergea sin que ella lo diga.
4. Para sacar versión: un PR **de `develop` a `main`**, mergeado con **"Create a merge commit"** (nunca squash: si
   no, `develop` y `main` se separan). El resumen de los tests de ese PR muestra las novedades de la versión que va a
   salir (`node scripts/changelog.mjs --proxima`). Al mergear sale la versión.
5. Al publicarla, el workflow escribe `CHANGELOG.md` (todas las versiones con sus cambios) y lo commitea en
   `develop`: no se edita a mano.

## Versiones y actualizaciones
Igual que LP Exchange: cada push a `main` (solo llega por el PR de `develop`) corre `.github/workflows/version.yml` (tests, APK firmado, release
`v0.1.<corrida>` con `LP-Gamp.apk` y `version.json`, y la web en GitHub Pages). `scripts/build-info.mjs` escribe
`ui/build-info.json` y `ui/changelog.json` (no se commitean; sin ellos la app es de desarrollo y no busca nada).
En la web no se buscan actualizaciones: siempre es la última.
- **Novedades = mensajes de commit** (con squash, el título y la descripción de cada PR), públicos y leídos en la app
  y en `CHANGELOG.md`: en español, entendibles, sin datos personales.
- **Firma:** `~/.lp-gamp-firma` (`lp-release.jks`, `clave.txt`), fuera del repo; en GitHub, secretos
  `ANDROID_KEYSTORE_BASE64` y `ANDROID_KEYSTORE_PASSWORD`. Si se pierde, hay que desinstalar en cada dispositivo.
