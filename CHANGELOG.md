# Novedades de LP Gamp

Lo escribe el workflow al publicar cada versión (`scripts/changelog.mjs --md`): no se edita a mano.
Cada cambio sale del mensaje del commit (o del PR, al mergearlo con squash).

## 0.1.27 (2026-12-23)

- Al salir del escáner abierto desde el widget, la app se cierra (#29)

  Si escaneaste desde el widget, volver atrás o tocar "Listo" te deja en la pantalla de inicio del celular, sin pasar por la alacena. El escáner abierto desde la app sigue volviendo a la alacena.

  Probado en un emulador de Android, con la app cerrada y abierta.

  🤖 Generated with [Claude Code](https://claude.com/claude-code)

## 0.1.26 (2026-12-23)

- Un widget chico para escanear lo que usás o comprás desde la pantalla de inicio (#27)

  - Dos botones, Usé y Compré, que ocupan el lugar de dos íconos. - Cada uno abre la app directo en el escáner. - Sigue el modo claro u oscuro del celular y se puede ensanchar. - Para ponerlo: mantené apretada la pantalla de inicio, entrá a Widgets y buscá LP Gamp.

  Probado en un emulador de Android, con la app cerrada y abierta.

  🤖 Generated with [Claude Code](https://claude.com/claude-code)

## 0.1.25 (2026-12-22)

- Nueva lista: toda la alacena en secciones plegables (#25)

  Al armar una lista del super:

  - Arriba está el buscador, para buscar en la alacena o anotar algo que no está. - Debajo, lo que falta: Sin stock y Queda poco, abiertas y ya marcadas. - El resto de la alacena aparece en secciones plegadas según cuántas quedan (Queda 1, Quedan 2, Quedan 3 o más), así sumás cualquier cosa con un toque sin buscarla. - Cada sección dice cuántas cosas marcaste, por ejemplo "1 de 2". - La cantidad aparece solo en lo que vas a llevar.

  Probado en el navegador con datos de prueba; no en el celular.

  🤖 Generated with [Claude Code](https://claude.com/claude-code)

- Cada producto muestra cada cuánto lo comprás y cuánto te dura (#24)

  Desde esta versión, cada compra y cada uso queda guardado con la fecha, quién lo hizo y de dónde vino (a mano, con el escáner, de la lista del super o desde un asistente de IA). En la ficha de cada producto aparece "Cuánto dura":

  - Cada cuántos días lo comprás, en promedio. - Cada cuánto usás una. - Para cuántos días te alcanza lo que hay. - "Ver el historial", con lo último que pasó.

  El historial completo está en su propia pantalla, agrupado por día, con la hora, y se puede filtrar por compras o usos.

  Las listas del super que ya terminaste también cuentan como compras. Lo de antes de esta versión no estaba guardado, así que los números se van armando con el uso.

  Probado en el navegador con datos de prueba; no en el celular. Para lo que se carga desde un asistente de IA hay que volver a publicar el conector.

  🤖 Generated with [Claude Code](https://claude.com/claude-code)

  ---------

## 0.1.24 (2026-12-22)

- Los productos nuevos avisan cuando queda 1 (#22)

  Antes, por defecto, un producto aparecía en "Queda poco" y en la lista del super recién cuando se terminaba. Ahora los productos nuevos avisan cuando queda 1. Los que ya estaban cargados siguen como estaban, y en cada producto se puede cambiar en "Avisar cuando queden".

  Lo que se da de alta desde un asistente de IA toma el mismo valor cuando se vuelva a publicar el conector.

  🤖 Generated with [Claude Code](https://claude.com/claude-code)

## 0.1.23 (2026-12-16)

- El escáner muestra en grande qué sumó o descontó (#20)

  Mientras se escanea no se ven los avisos de abajo, así que no quedaba claro si un producto se había cargado. Ahora cada lectura muestra, sobre la cámara, un cartel grande con el producto, la marca y cuántas hay ahora:

  - +1 en verde al comprar. - −1 en violeta al usar (y si se terminó, que va a la lista del super). - En rojo cuando no se cargó nada, por ejemplo si ya estaba en 0 o el producto no está en esa alacena. - Mientras busca qué es un código nuevo, también lo dice ahí.

  El cartel se va solo a los pocos segundos y el celular vibra distinto si no se cargó nada.

  Probado el diseño en el navegador (claro y oscuro); la lectura con la cámara, no: solo anda en el celular.

  🤖 Generated with [Claude Code](https://claude.com/claude-code)

## 0.1.22 (2026-12-16)

- Lista del super: el precio no pasa al carrito, y Nueva lista ofrece la alacena (#18)

  - Anotar el precio en la lista ya no pasa el producto al carrito: eso se hace solo con la casilla. - Tocar el nombre de un producto de la lista ya no pide la cantidad: se cambia con − y +, y con una sola el − lo saca de la lista (con "Deshacer"). - Al armar una lista nueva, si no falta nada en la alacena, abajo aparecen todos sus productos para sumarlos con un toque, sin tener que buscarlos.

  Probado en el navegador; no en el celular.

  🤖 Generated with [Claude Code](https://claude.com/claude-code)

  ---------

## 0.1.21 (2026-12-16)

- La app busca versiones nuevas cada vez que volvés a ella (#16)

  Antes buscaba al abrirla de cero y cada 6 horas; como Android deja la app abierta detrás, al volver casi nunca buscaba. Ahora busca cada vez que volvés a la app, con un mínimo de 2 minutos entre búsquedas. Si la ventana de versión nueva ya está abierta, no la abre de nuevo. Sin probar en el celular.

  🤖 Generated with [Claude Code](https://claude.com/claude-code)

## 0.1.20 (2026-12-16)

- Lista del super: la cantidad con − y +, y el total de cada renglón (#14)

  En la lista en curso, cada producto tiene en una fila el precio por unidad y la cantidad con el mismo − y + de Alacena (la opción C del diseño). Abajo, en letra chica, el precio de la vez anterior ("Antes $ …" o "Primera vez") y, debajo de la cantidad, el total del renglón cuando ya tiene precio.

  - La cantidad no baja de 1; para sacar un producto sigue estando tocar el nombre y poner 0. - Probado en el navegador a 390×844, en claro y en oscuro.

  🤖 Generated with [Claude Code](https://claude.com/claude-code)

## 0.1.19 (2026-12-16)

- La versión web se vuelve a publicar con cada versión nueva (#12)

  Al publicar la web, si GitHub todavía no ve los archivos recién subidos (falló así en la 0.1.15, la 0.1.17 y la 0.1.18), espera 45 segundos y prueba de nuevo. Solo cambia el workflow de versiones.

  🤖 Generated with [Claude Code](https://claude.com/claude-code)

- Compartir es solo un ícono (#11)

  Arriba en Alacena, si la alacena todavía no la comparte nadie, el botón para compartir es un ícono redondo, sin la palabra "Compartir". Cuando ya la comparten, siguen las caras de cada persona. Probado en el navegador a 390×844.

  🤖 Generated with [Claude Code](https://claude.com/claude-code)

## 0.1.18 (2026-12-16)

- Producto nuevo: botón para escanear el código (#9)

  En la ficha de un producto nuevo hay un botón "Escanear el código". Abre la pantalla de escaneo de Google, lee el código y, si Open Food Facts lo conoce, completa el nombre, la categoría y la marca. Si ese código ya es de otro producto de la alacena, avisa y no lo guarda.

  - Solo aparece en la app del celular, en productos nuevos que todavía no tienen código. - La primera vez, Android puede tener que bajar el escáner de Google: avisa "Preparando el escáner" y al rato anda. - Sin probar en el celular todavía.

  🤖 Generated with [Claude Code](https://claude.com/claude-code)

## 0.1.17 (2026-12-16)

- Sumar a la lista del super cosas que todavía hay en la alacena (#5)

  Ahora se puede poner en la lista del super cualquier producto de la alacena, aunque todavía haya.

  - En la ficha de un producto, "Agregar a la lista del super". Si ya está en la lista se ve cuántos van, se cambia la cantidad con − y + y se puede sacar. - En la alacena, mantener apretado un producto lo suma a la lista (con "Deshacer"). Si ya estaba, va uno más. - Si no hay una lista en curso, se empieza una con ese producto. - Lo que está en la lista lleva un carrito verde al lado del nombre. - Al armar una lista nueva, "Sumar algo más" busca en toda la alacena, tenga stock o no, y también deja anotar algo que no está.

  🤖 Generated with [Claude Code](https://claude.com/claude-code)

- Asistentes de IA: las acciones de LP Gamp tienen nombres en inglés (#7)

  En Gemini, Claude y otros asistentes, las acciones del conector de LP Gamp ahora se llaman en inglés, igual que sus datos. Las explicaciones y las respuestas siguen en castellano, y se le sigue hablando al asistente como siempre.

  | Antes | Ahora | |---|---| | listar_alacenas | list_pantries | | ver_stock | get_stock | | buscar_producto | search_product | | sumar_compra | add_purchase | | descontar_uso | record_usage | | ver_lista_del_super | get_shopping_list | | agregar_a_la_lista | add_to_shopping_list |

  Datos: alacena → pantry, producto → product, marca → brand, cantidad → quantity, codigo_de_barras → barcode, texto/buscar → query, filtro → filter (all / low_stock / out_of_stock).

  Para que se vea, hay que volver a publicar el conector (`npm run publicar` en `mcp/`).

  🤖 Generated with [Claude Code](https://claude.com/claude-code)

- Notificaciones push: invitaciones y lo que hacen las demás en una alacena compartida (#6)

  - Te llega una notificación cuando alguien te invita a una alacena (al tocarla, se abre la invitación). - Te avisa lo que hacen las demás personas en una alacena compartida: compras, lo que usan, lo que se terminó o quedó poco, listas del super y gente que entra o sale. Nunca lo que hacés vos. Si alguien carga muchas cosas seguidas, llega un solo aviso ("Juli cargó 15 productos"). - Ajustes > Notificaciones: activarlas en el celular (recién ahí se pide el permiso de Android), elegir qué avisar y en qué alacenas. Si Android no tiene permiso, dice cómo darlo. - Llegan a la app de Android; desde la web igual se les avisa a las demás lo que hacés.

  Para que anden hay que armar una vez el servidor (base D1 y cuenta de servicio de notificaciones): los pasos están en CLAUDE.md, "Notificaciones push".

  🤖 Generated with [Claude Code](https://claude.com/claude-code)

## 0.1.16 (2026-12-16)

- Buscar en la alacena con la lupa flotante, y "Nueva lista" es un +

  - En Alacena ya no está el buscador fijo: una lupa redonda abajo a la derecha abre la búsqueda arriba, lista para escribir. La cruz o "Atrás" la cierran y vuelve a verse todo. - En Listas, el botón para armar una lista nueva es un + redondo, del mismo tamaño que la lupa.

## 0.1.15 (2026-12-16)

- Las novedades de todas las versiones quedan también en CHANGELOG.md

  Los cambios ahora pasan primero por revisión antes de salir en una versión nueva, y cada versión deja escritas sus novedades en el archivo CHANGELOG.md del repositorio.

- Las personas de cada alacena se ven con su foto de Google

  Arriba en Alacena, al compartir y en Ajustes aparece la foto de perfil de Google de cada persona. Si alguien no tiene foto, o no carga, se siguen viendo las iniciales. La foto se actualiza sola al entrar si cambió.

## 0.1.14 (2026-12-16)

- Barra de progreso al bajar una versión nueva

  Al tocar "Actualizar ahora", una barra muestra cuánto se bajó (porcentaje y MB) y avisa cuando la versión está lista y comprobada. La ventana de la versión nueva también cambió: muestra la versión que tenés y la nueva, y las novedades en una lista prolija. La barra se ve también en Ajustes.

## 0.1.13 (2026-12-16)

- Marcas: cada producto muestra cuántas hay de cada marca

  Leche sigue siendo una sola fila con el total, y ahora se puede ampliar para ver cuántas hay de cada marca, con su − y su + y "Otra marca". Lo que ya estaba cargado queda como "sin marca".

  - Al escanear, la marca sale del código y se suma o se resta de esa marca. - Al usar a mano algo que tiene varias marcas, la app pregunta de cuál. - En la ficha del producto se acomoda cuántas hay de cada marca. - La lista del super sigue por tipo de producto. - El conector para asistentes de IA muestra las marcas y acepta una al sumar o descontar.

## 0.1.12 (2026-12-15)

- Nuevo diseño: una sola barra abajo y las listas en una pantalla

  - Colores y letras nuevos, con modo claro y oscuro: fondo lila, letra con serifa para nombres y precios, y la lista del super con forma de ticket. - Abajo hay una sola barra con Alacena, Usé, Compré y Listas. - Listas junta la lista en curso y las anteriores. Si no hay ninguna en curso, el botón "Nueva lista" arma una. - La lista en curso se abre en su propia pantalla, con el total y los botones para terminar. - En Usé, cada favorito muestra en grande cuántos quedan. - Arreglado: al lado de las caras de quienes comparten la alacena aparecía un texto cortado.

## 0.1.11 (2026-12-15)

- Ajustes: nueva pantalla para conectar LP Gamp con asistentes de IA

  En Ajustes, "Conectar con asistentes de IA" abre una pantalla con la dirección del conector y los pasos para conectarlo en Gemini, en Claude o en otro asistente.

- El conector de LP Gamp para asistentes de IA también funciona con Gemini

  - El login acepta asistentes que piden una clave de cliente al registrarse, como Gemini. - Al renovar la sesión se mantiene el mismo permiso, así el asistente no se desconecta. - Las herramientas explican mejor qué hacen, con ejemplos, y usan formatos que Gemini entiende.

## 0.1.10 (2026-12-15)

- Notas para el desarrollo: Firebase y pendientes

- Compartir una alacena, más fácil de encontrar

  Arriba en la alacena hay un botón "Compartir" siempre a la vista (cuando ya la compartís, muestra las caras de quienes están, con un +). Abre una pantalla para invitar con el mail de Google, ver las invitaciones que todavía no aceptaron (volver a mandar el mensaje o cancelarlas) y las personas de la alacena. Avisa si el mail no es válido, si esa persona ya está o si ya tiene la invitación.

- Cambiarle el nombre a una alacena o borrarla, más fácil de encontrar

  En "Tus alacenas" cada alacena tiene un lápiz que abre "Editar alacena": ahí se cambia el nombre y, si la creaste vos, se borra; si te la compartieron, podés salir. Antes de borrar avisa cuántos productos y listas del super se pierden, quién deja de verla y que no se puede deshacer.

- Arreglo: Ajustes ya no ocupa toda la pantalla

  La pantalla de Ajustes ahora mide lo que su contenido y aparece desde abajo. Si no entra, llega casi hasta arriba y se desplaza por dentro. En la compu se ve centrada.

## 0.1.9 (2026-12-15)

- Conectá tu asistente de IA a LP Gamp

  Ahora LP Gamp se puede usar desde un asistente de IA que acepte conectores MCP (como Claude o ChatGPT): le pedís "compré 2 leches" o "¿qué me falta en Casa?" y lo carga en tu alacena. Cada persona lo conecta con su cuenta de Google y ve solo las alacenas que comparte. En Ajustes hay una guía corta y un botón para copiar la dirección del conector.

## 0.1.8 (2026-12-15)

- Arreglo: los productos de una alacena nueva no aparecían hasta reabrir la app

  Al crear una alacena o pasar los datos de prueba, sus productos y listas podían no verse hasta cerrar y volver a abrir la app. Ahora aparecen solos a los pocos segundos.

## 0.1.7 (2026-12-15)

- Arreglo: en el celular los cambios no se guardaban en la nube

  En la app de Android, lo que cargabas quedaba en el celular sin llegar a tu cuenta, y al pasar los datos de prueba la app se quedaba cargando. Ahora se guarda en la nube como en la web, y pasar los datos ya no traba la pantalla: avisa cuando terminó.

- Modo de prueba aunque tengas cuenta

  En la pantalla de entrada, "Probar sin cuenta (modo de prueba)", y en Ajustes, "Usar modo de prueba" y "Salir del modo de prueba". En el modo de prueba los datos quedan solo en este dispositivo, aparte de los de tu cuenta, que no se tocan; al salir volvés a tu cuenta sin entrar de nuevo. Lo que cargues ahí nunca se ofrece pasar a la cuenta.

## 0.1.5 (2026-12-15)

- Entrar con Google y guardar todo en la nube

  Las alacenas, los productos y las listas ahora se guardan en tu cuenta de Google y se ven igual en el celular y en la web. Al entrar por primera vez en un dispositivo que se usó en modo de prueba, la app ofrece pasar esos datos a tu cuenta.

## 0.1.4 (2026-12-15)

- Diseño nuevo y lista del super

  - Diseño nuevo, claro y cálido, con modo oscuro. En Ajustes elegís Claro, Oscuro o Como el celular. - Abajo hay tres pestañas: Alacena, Lista y Listas. - Usé y Compré son dos botones redondos. Abren una hoja rápida: un toque descuenta o suma uno. - Para escanear o cargar muchas cosas juntas está "Cargar varios productos". - Lista del super: se arma sola con lo que falta y lleva la fecha. En el super vas marcando lo que ponés en el carrito y anotás el precio de cada cosa, y ves cuánto llevás gastado. - Al terminar podés sumar lo comprado a la alacena o solo terminar. Las dos opciones guardan la lista. - En "Listas" están las listas anteriores por mes, con lo que gastaste y si un precio subió o bajó. Las podés compartir o repetir.

## 0.1.3 (2026-12-14)

- Agregar productos a mano, sin código de barras

  - En "Compré" hay un botón para agregar un producto escribiendo solo el nombre. - Arreglado: con la cámara prendida, la ficha del producto nuevo no se podía usar. - Si no elegís categoría, se pone sola según lo que es (por ejemplo, Lavandina va a Limpieza).

## 0.1.2 (2026-12-11)

- La marca ya no importa: dos leches de distintas marcas cuentan como Leche

  - Al escanear otra marca de algo que ya tenés, suma ahí mismo sin preguntar. - Los productos nuevos se llaman por lo que son: "Leche", "Yerba", "Arroz". - Para unir dos productos que quedaron separados, ponele a uno el nombre del otro.

## 0.1.1 (2026-12-11)

- Primera versión de LP Gamp

  - Stock de las alacenas por unidades, con varias alacenas. - "Usé" y "Compré" con escáner de códigos de barras, favoritos y "Deshacer". - Lista "Para comprar" con lo que falta o queda poco. - Cada alacena se puede compartir: se invita por mail y la otra persona acepta. - Versión web con login de Google y avisos de actualización en la app.
