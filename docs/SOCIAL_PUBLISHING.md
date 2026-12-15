## Resultado V5 y alternativa explícita en el compositor oficial

El usuario confirmó un recibo productivo PAGE_FEED_CTA_V5 / NO_ACTION para la app 2064726177486318, v26.0, con los permisos de lectura y publicación concedidos. Esto descarta una versión anterior en ese envío. La publicación existe sin CTA; no se ha identificado un permiso adicional ni una operación pública soportada que resuelva ese resultado. Un post manual leído con token de página sí devuelve WHATSAPP_MESSAGE/link vacío; demuestra lectura, no creación. La causa de que Meta omita la acción en la creación sigue sin determinarse. No se hacen más variantes de payload ni publicaciones de prueba públicas.

La guía orgánica de Metricool https://help.metricool.com/es/programar-y-publicar-en-facebook-ycu1b y la referencia https://developers.facebook.com/docs/graph-api/reference/page/feed/ no documentan este botón orgánico para fotos. La guía https://help.metricool.com/differences-between-boosted-posts-and-ads-lkvfd distingue la promoción/anuncio. Ausencia en esas referencias no prueba imposibilidad; tampoco autoriza a confundir un anuncio con el post solicitado.

Publicaciones ofrece «Preparar para terminar en Facebook»: archivos seleccionados con las rutas autenticadas existentes de descarga, texto común/individual o de galería y enlace al perfil de cada página seleccionada. No hace Graph POST, no abre ventanas automáticamente, no transfiere archivos/texto a Facebook ni programa. Indica cambiar al perfil, crear publicación, adjuntar y elegir «Recibir mensajes de WhatsApp» solo si el compositor lo ofrece; el usuario revisa y publica allí. Para recursos ya publicados, indica revisar opciones de edición del post existente y evitar duplicados. No marca como publicado ni confirma CTA a partir de esta preparación.

La alternativa de enlace de texto se mantiene separada, optativa y sin número manual: una sola página, consulta del campo whatsapp_number de esa misma página/autorización vigente y confirmación explícita del usuario. Un botón genérico/URL de Page actions no habilita este enlace. Si Meta no expone el número, no se habilita ni se infiere del perfil, campañas u otra página. El servidor comprueba de nuevo la coincidencia al preparar y antes del POST final del worker; un cambio o ausencia detiene el envío. No se combina con nativeWhatsapp. Copiar el texto preparado incluye wa.me únicamente tras confirmar esa alternativa. La interfaz lo llama enlace, nunca botón nativo. No cambia teléfonos, permisos ni asignaciones. Los recibos ya publicados se conservan sin edición o reenvío automático.

## Solicitud de destino predeterminado de página (V5)

V4 siguió devolviendo NO_ACTION en la publicación real del usuario. Se cambia la solicitud de CREACIÓN para nativeWhatsapp:true: cta_type WHATSAPP_MESSAGE, cta_link vacío y call_to_action {type:WHATSAPP_MESSAGE,value:{link:""}}. Sustituye app_destination y la sustitución automática por un número leído de metadatos. La forma vacía se observó en GET del post manual con botón visible; esto es evidencia de representación, no garantía de aceptación del POST.

Cada Page/feed se realiza con su propia credencial vigente y Page ID. El worker no consulta whatsapp_number ni botones de página antes de publicar; la lectura opcional y la comprobación explícita siguen disponibles como diagnósticos. No necesita recuperar el número para solicitar el destino vinculado. Los números explícitos de configuraciones históricas conservan su payload y comprobación estricta. Fotos individuales y galerías pasan por el mismo constructor de CTA. PAGE_FEED_CTA_V5 identifica el nuevo envío; una relectura de recibo histórico nunca lo convierte en un envío V5 ni republica/edita. NO_ACTION continúa como advertencia real y no provoca otro POST automático. El botón real sigue pendiente de confirmación del proveedor; pruebas sintéticas no garantizan su aparición.

## Respuesta real con enlace vacío

La consulta del usuario a un post que muestra el botón nativo devolvió `call_to_action: {type: "WHATSAPP_MESSAGE", value: {link: ""}}` con el token de la página. Esto prueba la lectura de un botón existente, no que el payload de creación actual lo produzca. La comprobación acepta esa representación solo si la intención original era usar el WhatsApp predeterminado de la página (`nativeWhatsapp:true`), también cuando el worker obtuvo un número como metadato auxiliar. No afirma qué teléfono está detrás del botón. Para un número explícito histórico, el enlace vacío no confirma coincidencia. Un tipo diferente, acción ausente o destino contradictorio siguen sin confirmar. Worker y comprobación de recibo propio aplican la misma regla, sin republicar ni editar. No se cambian parámetros de creación por inferir que una respuesta GET sea una petición POST válida.

## Contacto ya configurado en los botones de la página

El usuario aportó otro resultado real V3/NO_ACTION con permisos concedidos. Sigue sin probarse la creación automática del botón nativo: no solicitar más permisos ni otra publicación de prueba por suposición. Esta lectura alternativa obtiene únicamente un contacto configurado; no confirma la acción de un post.

Si Page.whatsapp_number no se expone, se consulta GET /PageID/call_to_actions con la credencial de página de la misma autorización orgánica. Ese edge y campos web_url/android_url/iphone_url/status/from están expuestos por el SDK oficial Page.get_call_to_actions y PageCallToAction. La allowlist admite esta ruta exclusivamente como GET, nunca crear/editar botones. No se usa Ads ni se cambia el contacto de Facebook.

Solo acciones ACTIVE del Page actual con URL explícita WhatsApp canónica (wa.me, host whatsapp/send o esquema whatsapp://send) proporcionan un número. No se convierte un teléfono genérico/tel: en WhatsApp, no se usan acciones de otra página/inactivas, y no se elige entre varios números distintos. Respuestas incompletas/truncadas no resuelven el contacto. AUTH/cuota se propagan; negativas de metadatos/permisos o transporte opcional no se convierten en permiso de publicación ni en número inventado. Si hay un único contacto comprobado, el siguiente feed usa su enlace explícito; si no, conserva la petición predeterminada sin afirmar resultado.

La comprobación del envío existente también informa pageContact.state/source/number/codes. RESOLVED aquí significa contacto de página encontrado, NO botón de post creado: si Post.call_to_action sigue ausente, continúa NO_ACTION/UNCONFIRMED. La interfaz indica esa diferencia y no marca éxito por encontrar un teléfono. PAGE_FEED_CTA_V4 identifica la lectura alternativa, no una compatibilidad garantizada ni una reparación de publicaciones anteriores. No hay nuevos parámetros de publicación experimentales ni nuevo POST de reparación.

El envío orgánico con WhatsApp sigue sin demostrarse en Meta real. Pruebas de fixtures, permisos concedidos y URL de contacto no prueban que Page/feed incorpore la CTA a fotos/álbumes. No declarar objetivo resuelto sin comprobación real.

## Lectura del WhatsApp vinculado y comprobación del envío real

La captura del usuario confirmó PAGE_FEED_CTA_V2 en producción y un botón sin confirmar; preseleccionar la opción no resolvió ese resultado. El enlace aportado es una foto (`photo/?fbid=1564335565809048`), no prueba de la representación de la historia padre. No se debe afirmar que el botón existe o que falta un permiso concreto con esa captura. El entorno bloquea Facebook y su configuración publicada rechazó ampliar esos dominios, por lo que no se ha podido abrir el enlace desde Cloud.

La lectura de contacto ahora sigue el patrón de Campañas: `id,whatsapp_number` con el token de USUARIO de la misma autorización ORGÁNICA, sin reutilizar Ads ni exigir has_whatsapp_number (puede no representar un WhatsApp Business). Verifica la identidad Page ID y normaliza solo lo devuelto por Meta. Para envíos nuevos con nativeWhatsapp:true, el worker intenta resolver el número de esa página después de las fotos y antes del feed; si lo obtiene, añade cta_link y value.link explícitos. Metadatos ausentes/rechazados o transporte de esa lectura opcional conservan solicitud de destino predeterminado; AUTH y cuotas no se eluden. Nunca se comparte el número de otra página ni se escribe manualmente. Los destinos explícitos históricos conservan su intención.

PAGE_FEED_CTA_V3 registra origen PAGE_USER_TOKEN o metadatos no disponibles y el número vinculado usado. Después de publicar se guarda un resumen seguro de la respuesta real: resultado, tipo, destino, teléfono normalizado y scopes concedidos. No se guardan respuestas crudas, URLs con parámetros privados, tokens ni secretos; READ_REFUSED incluye solo el código público. NO_ACTION no demuestra por sí mismo permiso faltante; un tipo distinto tampoco se declara WhatsApp nativo por tener un enlace.

«Comprobar WhatsApp sin reenviar» relee el botón de un envío propio finalizado usando la autorización actual y derechos de página/recurso. Hace solo Graph GET, sin volver a publicar, editar fotos ni recrear IDs. La actualización local usa revisión CAS y permite retirar una advertencia si Meta confirma posteriormente el botón. OWNER puede ver historial autorizado ajeno pero no usar sus credenciales para esta comprobación. Las esperas reales conservan429 y no se reejecuta la comprobación automáticamente.

Los enlaces nativos apuntan a Page/posts/FEED_ID. Un permalink de visor de foto no sustituye la historia padre y el historial normaliza enlaces antiguos usando su remoteId guardado, sin adivinarlo a partir del Photo ID ni escribir en Facebook. Las publicaciones históricas no se reparan ni duplican automáticamente.

La aparición real del botón sigue requiriendo prueba del proveedor: estos cambios corrigen consulta/destino/diagnóstico/enlace, no prueban compatibilidad de la API con el formato orgánico. Actualizar web y worker al desplegar; QA solo sintética.

## WhatsApp predeterminado en imágenes y galerías

El formulario inicializaba contacto en NONE y podía enviar sin solicitar WhatsApp. Ahora las imágenes (incluido tipo aún desconocido, revalidado después por servidor) arrancan en NATIVE; al cambiar de aplicación se vuelve a seleccionar el WhatsApp configurado en cada Page, con Facebook activado. Videos conocidos conservan modo sin contacto para no prometer una CTA implementada solo para imágenes. Cambiar individual↔álbum conserva la selección. La opción aparece para todas las conexiones autorizadas, sin whitelist por app ni nuevos scopes supuestos. El resumen anterior a enviar muestra WhatsApp activado y el formato; el usuario puede desactivarlo explícitamente.

El feed añade cta_type:WHATSAPP_MESSAGE y, para destinos históricos explícitos, cta_link validado. Conserva la solicitud call_to_action existente. Son parámetros expuestos por Page.create_feed del SDK público; su presencia no prueba aceptación de Meta en cada cuenta o combinación de fotos. Se adjuntan tanto a la única imagen (subida no publicada seguida por un feed) como al álbum, sin hacer otro POST si la respuesta es incierta o sin botón. No se consulta ni se exige número para el destino predeterminado.

Antes de enviar se guarda un diagnóstico público mínimo: formato PAGE_FEED_CTA_V2, app ID y versión API. No incluye tokens, secretos, cabeceras ni respuesta cruda del proveedor. Se muestra en el historial para asociar cada solicitud con la aplicación real. La confirmación de publicación no confirma el botón: filas con WhatsApp solicitado pero sin CONFIRMED muestran «Publicada · WhatsApp sin confirmar» y color de advertencia, incluso si un worker antiguo las dejó en PUBLISHED. Las filas antiguas sin solicitud indican que WhatsApp no estaba activado. No se recrean ni editan publicaciones históricas automáticamente.

QA simula proveedor; no demuestra que el cambio del payload haga aparecer el botón en Meta real. El usuario no tiene a mano una URL/recibo que permita diagnosticar su publicación concreta. No afirmar resultado productivo confirmado sin esa evidencia.

## Varias páginas y carpetas

El selector permite marcar páginas sueltas o carpetas propias de esta aplicación. Seleccionar una carpeta añade sus páginas; pulsarla seleccionada las retira. Crear/editar una carpeta guarda la selección explícita y su nombre en SocialPageFolder, por actor y conexión. No importa carpetas de Pulpo Mensajería, concede permisos, cambia activos remotos ni publica por seleccionar una carpeta. Persisten entre sesiones/autorizaciones renovadas de la misma conexión. Revisiones CAS evitan sobrescribir cambios; miembros de otro actor no pueden leer/editar sus carpetas, aunque sean OWNER. Borrado de usuario/conexión elimina sus carpetas mediante FK CASCADE.

Hasta30 páginas por carpeta/selección,50 carpetas por conexión y300 publicaciones por tanda; límites visibles y explícitos, nunca truncados. Buscador de páginas filtra el catálogo ya cargado, sin Graph. Destinos elegidos ausentes del catálogo se conservan visibles y bloquean el envío hasta corregirlos. Cambiar destinos retira el consentimiento anterior. El resumen muestra páginas × recursos/publicaciones × redes antes del único envío. Tres imágenes individuales en tres páginas Facebook generan9 publicaciones; un álbum genera una por página/red.

La API acepta destinations opcional con pageId e instagramId por destino. Principal debe coincidir con primera entrada; rechaza duplicados, Instagram compartido/ausente y tandas mayores de300. Una sola autorización orgánica para todos los destinos: preparación reúne su catálogo actual una vez (una página conserva búsqueda puntual), comprueba TODOS los destinos antes de crear trabajos y guarda snapshots de recursos una sola vez. Crea un job por recurso/grupo × página × red en la misma transacción; requestId/hash no recrea envíos. Los nombres de páginas del historial vienen del servidor y quedan en config, no se confía en nombres del navegador. Worker revalida cada destino antes de enviar, manteniendo cuotas, leases y recibos independientes.

WhatsApp predeterminado (nativeWhatsapp:true) se aplica al Page ID de cada job; nunca se comparte un teléfono entre páginas. La consulta opcional recorre las elegidas y muestra cada número/aviso en su propia tarjeta. No se exige lectura del número para publicar. Instagram solo puede marcarse si todas las páginas tienen cuenta profesional distinta y autorizada; backend lo vuelve a comprobar. Programas/textos por recurso se replican en las páginas seleccionadas, conservando sus IDs y horas.

Despliegue requiere aplicar la migración 20261215090000_social_page_folders y actualizar web y worker. QA local usa DB desechable y Meta simulado; no afirmar despliegue productivo ni aceptación real de CTA por estas pruebas.

## Solicitud de botón nativo WhatsApp en publicaciones orgánicas

La captura del usuario confirma que Facebook permite añadir WhatsApp manualmente a una publicación orgánica; no se debe afirmar que siempre exige publicidad. La UI ofrece Sin contacto / Botón de WhatsApp / Enlace en el mensaje como opciones explícitas. El botón se solicita para imágenes individuales y álbumes de Facebook; videos se rechazan antes de escribir y Instagram mantiene su publicación sin este botón. No se crean anuncios, campañas, cargos ni se cambian contactos de la página.

«Consultar número (opcional)» consulta GET social-publications/whatsapp/{authorizationId}?pageId=... bajo la autorización orgánica propia y derechos actuales. Esta consulta solo informa: no se ejecuta al preparar ni al publicar. Si Meta no entrega el número o rechaza esa lectura, el formulario conserva la selección y permite enviar. No se debe interpretar la falta de metadatos como prueba de que la página no tenga WhatsApp. Cuotas reales siguen vigentes; no se eliminan permisos de publicación ni comprobaciones de página/recursos.

nativeWhatsapp:true solicita el WhatsApp predeterminado de la página sin introducir ni recuperar un número. Se conserva en config y hash idempotente, sin migración. El worker sube las imágenes como no publicadas (incluso la individual) y crea un solo feed con attached_media y call_to_action={type:WHATSAPP_MESSAGE,value:{app_destination:WHATSAPP}}. Los lotes históricos con nativeWhatsapp como número conservan su destino explícito y payload wa.me, sin imponer lectura del número como requisito. Se utiliza el parámetro call_to_action expuesto por el [SDK oficial Page.create_feed](https://github.com/facebook/facebook-python-business-sdk/blob/main/facebook_business/adobjects/page.py) y el [tipo WHATSAPP_MESSAGE del SDK](https://github.com/facebook/facebook-python-business-sdk/blob/main/facebook_business/adobjects/adcreativelinkdatacalltoaction.py). Esa metadata permite construir la solicitud; no prueba que Meta acepte esta combinación en todas las versiones/cuentas. Sin prueba de proveedor real, no afirmar compatibilidad confirmada para Colombia.

No se recurre a una mutación especulativa sobre el post ya creado: el SDK público Post.api_update no lista call_to_action. Tampoco se hace fallback automático a flyer sin botón ni a publicidad. Rechazo conocido del feed queda FAILED con diagnóstico; respuesta desconocida queda UNCERTAIN, sin recreación. El ID remoto se guarda antes de comprobar opciones. Tras confirmar publicación se guarda publicationConfirmedAt y se lee call_to_action; En el modo predeterminado, el tipo nativo confirma el botón sin afirmar que se verificó un teléfono; un destino explícito contradictorio impide confirmarlo. Para lotes históricos con número elegido se sigue exigiendo coincidencia exacta del destino antes de CONFIRMED. Botón ausente, destino distinto o lectura rechazada quedan PUBLISHED_WARNING/UNCONFIRMED, manteniendo recibo y enlace; jamás reenvío para arreglarlo. Historial distingue botón solicitado, confirmado y sin confirmar.

Permisos mínimos de publicación y autorización actual se conservan. No pedir21 scopes ni inventar un permiso extra para WhatsApp. La lectura del número y la escritura pueden ser rechazadas por Meta según permisos/versión/elegibilidad, con diagnóstico. QA aislada simula confirmación/rechazos/cuota/recibo perdido; no crea publicaciones reales. Debe verificarse aceptación del botón en cuenta real después de despliegue.

## Publicar ahora, selección y mensajes por recurso

El formulario envía con una sola acción después de marcar la confirmación de página, recursos, mensajes, horarios y retención. «Ahora» es la opción inicial: prepara copias y deja trabajos inmediatamente vencidos para la lane existente del worker (15s, sin promesa de segundo exacto ni evasión de cuota). «Dentro de unas horas» se resuelve en servidor al enviar; «Fecha y hora» utiliza UTC convertido desde la zona local visible. Se pueden mezclar horarios por recurso. El álbum conserva su propio horario.

Tarjetas seleccionables permiten excluir/reincluir sin borrar los archivos fuente. Textos individuales y horarios se conservan por ID al ordenar o deseleccionar. Alternar mensaje común/individual conserva ambos borradores; el primer cambio copia el común a cada recurso. El álbum usa texto común, conservando los borradores individuales para volver a ese formato.

La API admite deliveries NOW/AT/DELAY por ID y resourceCaptions por ID. Validación estricta rechaza IDs repetidos/ajenos/faltantes, mezcla times+deliveries, horarios fuera de límites y textos finales mayores de2200 (incluido enlace WhatsApp). Legacy times y caption conservan semántica. El hash incluye comandos originales, nunca horas NOW/DELAY resueltas: repetir la misma requestId no crea otros trabajos ni mueve los horarios ya guardados. Permisos, snapshots, retención hasta última fecha+48h, leases/recibos y cuotas siguen vigentes.

El historial refresca solo la base propia cada5s con trabajos próximos/procesando, hasta60s con fechas futuras y termina al quedar estados finales. Se pausa oculto/en TikTok y comparte lectura en vuelo; fallo de lectura no convierte un envío guardado en fallo ni reejecuta escrituras. Las últimas300 se ordenan por creación para mostrar nuevos envíos inmediatos. Un recibo remoto sin confirmación no se etiqueta Publicada; publicación confirmada muestra el enlace «Ver publicación». PUBLISHED_WARNING requiere publicationConfirmedAt para asegurar Publicada; estados históricos PUBLISHED conservan su confirmación previa.

WhatsApp vuelve como opción explícita de **enlace en el mensaje**, con número introducido por el usuario; no hereda números de anuncios. Instagram no ofrece un enlace clicable en la descripción. El enlace no configura el botón nativo. La opción separada de botón ahora solicita la CTA de Facebook y exige confirmación del proveedor; consultar la sección anterior. No se crean anuncios/cargos ni se simula confirmación del botón. Referencias: [SDK Page](https://github.com/facebook/facebook-python-business-sdk/blob/main/facebook_business/adobjects/page.py), [Anuncios a WhatsApp](https://developers.facebook.com/docs/marketing-api/ad-creative/messaging-ads/click-to-whatsapp).

## Autorizar en el sistema y consultar500 por tanda

El login que guarda credencial orgánica está en Proyectos→Programar publicaciones→Aplicación→Revisar autorización. Completar Facebook con el mismo perfil y selección de páginas y volver al sistema; después Actualizar páginas. Generar un token o marcar permisos en Graph Explorer no sustituye el token guardado. No se necesitan21 permisos de funciones ajenas para publicar.

El flujo estándar solicita los permisos de página/Instagram existentes más business_management opcional para directorio comercial. El mínimo de publicación Facebook sigue siendo pages_show_list, pages_read_engagement y pages_manage_posts; rechazar negocio no impide publicar páginas ya autorizadas. Si la conexión usa loginConfigId, los permisos y activos se configuran en Facebook Login para empresas de la aplicación: scope del flujo estándar no reemplaza esa configuración. El panel indica ese caso y enlaza al dashboard de la app. No se cambian automáticamente permisos remotos ni la credencial Ads.

La petición del catálogo usa limit500 y sigue los cursores; también admite tandas100 si Meta impone un tamaño menor. Máximo50 solicitudes y5000 páginas únicas comprobado de forma explícita; si supera no guarda un catálogo truncado. JSON de los directorios tiene límite2MB porque500 registros incluyen credenciales; las demás operaciones conservan500KB. Nombres/tareas se filtran/redactan antes de responder al navegador.

## Catálogo completo de páginas de publicación

La lectura orgánica reúne me/accounts y me/assigned_pages con la misma autorización guardada para Publicaciones. Anuncios tiene sus propias fuentes y credencial; una página visible allí no concede por sí misma permiso de contenido. Cada página publicable requiere una prueba completa de tarea de contenido/administración y credencial de página. Las pruebas incompletas de dos filas no se combinan para fabricar autorización.

100 es el tamaño pedido por tanda. Si Meta devuelve una tanda completa y un cursor válido pero omite next, se continúa ese cursor. Una tanda100 sin cursor se muestra como cobertura no confirmada; no se declara completa. Máximo global50 lecturas, incluidos sondeos/fuentes; error explícito al agotar. AUTH/cuota/transporte/formato incompatible no se ocultan. Rechazo10/100/200 únicamente de asignadas conserva principal con aviso de fuente no disponible y catálogo parcial.

La interfaz muestra páginas aptas para publicar, total único y descartadas; el diagnóstico incluye cantidad/cobertura por fuente. No promete el mismo número que Anuncios si Meta no confirma derechos de contenido. Caché v4 sustituye una vez la lista anterior, respetando pausas/selección y sin tokens. Preparación/worker siguen comprobando permiso actual; búsqueda no consulta Meta. Para destino puntual se detiene al encontrar prueba válida y usa el filtro pages de la API de asignadas.

## Cuota y cola compartida de consultas

Una pausa de Meta se devuelve como429 con code META_PUBLICATION_WAIT, reason quota/pacing, retryAt UTC y Retry-After. No incluye respuestas crudas ni tokens. Publicaciones muestra estado neutro y hora de Lima, conserva selección y recursos, y respeta la fecha aunque se cierre y reabra la ventana. El usuario no necesita volver a autorizar por ese aviso.

Al vencer la pausa solo se reintenta la lectura GET del catálogo. Ninguna programación, cancelación o reintento de publicación se repite automáticamente. Un documento oculto o la guía TikTok no consultan el catálogo; cambiar de autorización/cerrar cancela la espera local. Si Meta vuelve a imponer pausa se conserva su nueva fecha; no se borra el límite servidor ni se cambia de token. Credenciales y permisos siguen verificándose en servidor.

El contexto incluye la pausa vigente del mismo ámbito, leída de base de datos en lote sin tokens ni Graph. Al abrir, una pausa conocida evita pedir el catálogo; una pausa antigua del navegador se retira si el servidor confirma que terminó, manteniendo pacing independiente. Un catálogo válido no se vuelve a cargar solo por abrir durante una pausa nueva.

La caché de espera es acotada a24h y aislada por actor/auth/revisión, con memoria si sessionStorage está bloqueado. El catálogo se conserva si falla su actualización. Lecturas simultáneas por la misma autorización/revisiones comparten solo una promesa en vuelo, eliminada al terminar o fallar.

## Páginas que no aparecen

El selector orgánico exige credencial de página y una tarea de contenido/administración: CREATE_CONTENT, MANAGE, PROFILE_PLUS_CREATE_CONTENT, PROFILE_PLUS_FULL_CONTROL o PROFILE_PLUS_MANAGE. Acceso para anuncios no equivale a publicación orgánica. Se recorren todos los cursores de me/accounts de la misma autorización; errores/ciclos/límite50 son explícitos. Nunca se utiliza la credencial de otra aplicación como sustituto.

«¿Falta una página? Verificar acceso» permite pegar su ID público y consultar el catálogo ya cargado: disponible, sin tarea de contenido, sin credencial o no devuelta por Meta. Muestra la app y su ID. Si no fue devuelta, comprobar acceso a la página y selección en Revisar autorización; después Actualizar páginas. No asumir automáticamente que requiere otra app ni que la página no existe. El servidor revalida al preparar/ejecutar, independientemente del diagnóstico/caché. Caché v3 solo metadatos públicos por usuario/autorización/revisión, sin tokens, invalida la lista antigua una vez.

En una versión anterior se retiró el campo manual WhatsApp del formulario orgánico: ese campo añadía un enlace al texto y no configuraba el botón nativo de interacción. El publicador no promete ese botón ni hereda números de anuncios; los anuncios con WhatsApp vinculado siguen en Campañas. La API histórica de enlace y las programaciones existentes conservan su comportamiento.

# Publicaciones de Facebook e Instagram desde Proyectos

Implementación 14/12/2026. Acceso: Proyectos → tercera columna Campañas → **Programar publicaciones**. Usa los recursos seleccionados en el centro para el diplomado actual o la selección de diplomados. El calendario orgánico es independiente de los anuncios pagados; crear una campaña nunca crea publicaciones orgánicas por sí solo.

## Uso

1. Seleccionar los recursos disponibles y abrir el botón destacado Programar publicaciones de la tercera columna.
2. Elegir la conexión existente de Meta, pulsar Autorizar publicaciones y completar Facebook. Al regresar se reabre el panel; las páginas se cargan automáticamente al abrir con autorización válida si no están en la caché de esta pestaña. Actualizar páginas fuerza una nueva lectura explícita. No se pegan tokens de cada página. La autorización se conserva por usuario/aplicación hasta caducar o revocarse; no se repite al abrir el panel. Las páginas cargadas y la última elección se recuerdan en sessionStorage de esta pestaña, por usuario/ID de autorización/revisión, con campos públicos únicamente. Actualizar páginas es explícito y no sustituye la autorización. Si faltan páginas no concedidas o sin tarea de crear contenido, revisar el acceso en Facebook.
3. Buscar por nombre/Instagram/ID y elegir página y, opcionalmente, su Instagram profesional vinculado. El servidor comprueba tareas de creación de contenido y la relación página/Instagram.
4. Elegir una publicación por recurso o álbum/carrusel de 2–10 imágenes. Hasta 30 recursos por solicitud individual; videos individuales, Reels en Instagram. El orden de los recursos es editable. Los videos conservan el formato validado de origen; Meta decide compatibilidad/duración y procesamiento.
5. Elegir mensaje común o individual y Ahora, espera en horas o fecha/hora por publicación. Los horarios futuros admiten de1 minuto a30 días; los inmediatos pasan a la cola al completar la preparación.
6. Marcar la confirmación visible de destinos, contenido, horarios y copia temporal; pulsar Publicar ahora, Publicar y programar o Programar publicaciones una sola vez. El historial muestra el estado, el enlace cuando está confirmado, cancelar las pendientes y reintentar fallos conocidos con revisión de permisos.

Las imágenes se convierten a JPEG con márgenes blancos si la proporción lo exige para Instagram, sin recortar contenido ni cambiar el original. Los recursos temporales deben seguir disponibles al programar: hacerlo antes de que caduquen o de lanzar una campaña que libere sus recursos de «solo campaña», o guardarlos previamente en una carpeta permanente.

## WhatsApp y comentarios

El WhatsApp opcional añade un enlace `https://wa.me/…` al texto. **No reproduce el botón nativo del anuncio** ni modifica el contacto de la página. En Instagram los enlaces en el texto no son clicables; el contacto de WhatsApp se configura en el perfil y depende de la cuenta.

La opción de desactivar comentarios es exclusiva de Instagram y usa `POST /{ig-media-id}` con `comment_enabled=false` después de publicar, seguido por lectura de `is_comment_enabled`. Existe un intervalo entre publicar y bloquearlos; si Meta no confirma el cambio queda **Publicada · revisar**. No se ofrece un control de comentarios ficticio para Facebook ni se altera la visibilidad de los likes.

## Preparación en Meta Developers

Se reutilizan el ID de aplicación, secreto cifrado, dominio y callback existente de Marketing OAuth: `/api/meta/marketing/oauth/callback` en el `APP_ORIGIN` real. La autorización de publicación se cifra por actor/conexión en otra tabla; no sustituye el token publicitario.

Permisos pedidos:

- Facebook: `pages_show_list`, `pages_read_engagement`, `pages_manage_posts`.
- Instagram profesional vinculado: `instagram_basic`, `instagram_content_publish`.
- Control opcional de comentarios: `instagram_manage_comments`.

La aplicación debe tener habilitados los productos/casos de uso y accesos correspondientes. Si utiliza Facebook Login for Business con `loginConfigId`, añadir estos permisos a esa configuración: `config_id` determina el consentimiento y no se sustituye con un parámetro `scope`. Después volver a autorizar. Para usuarios ajenos a los roles de prueba de la aplicación, Meta puede exigir acceso avanzado, revisión de permisos y verificación de empresa según el caso; no basta con marcar una casilla local. La cuenta debe tener capacidad real de crear contenido en las páginas seleccionadas.

El panel muestra solo páginas con token y tareas `CREATE_CONTENT`/`MANAGE`, recorriendo la paginación completa de Meta al cargar el catálogo. Se solicitan hasta100 por tanda, se deduplican IDs y se detectan cursores repetidos; el límite de seguridad de50 consultas produce un error explícito en vez de presentar un catálogo truncado. Al preparar o ejecutar solo se recorre hasta encontrar la página elegida. Solo las páginas autorizadas se pueden programar. Revocar la conexión, cambiar su revisión, retirar permisos locales o expirar la autorización impide publicar hasta revisión. Reautorizar no vuelve a publicar los trabajos antiguos automáticamente.

## TikTok: preparación, todavía sin conexión

La pestaña TikTok es una guía, no una integración operativa de publicación. Pasos para el titular:

1. Crear/usar una aplicación en [TikTok for Developers](https://developers.tiktok.com/), con sitio, política de privacidad y términos.
2. Solicitar **Login Kit** y **Content Posting API / Direct Post**, permiso `video.publish`; `user.info.basic` si se mostrará la cuenta conectada. La carga a borradores (`video.upload`) es otro flujo y no equivale a publicación directa.
3. Solicitar revisión de permisos y auditoría de Direct Post para publicar públicamente. Sin auditoría hay restricciones. Una herramienta dedicada solo a subir contenido a cuentas propias o del equipo puede no ser elegible para Direct Post: TikTok decide la aprobación; no prometerla.
4. Una futura integración debe implementar OAuth y registrar su callback HTTPS exacto, consultar `creator_info` antes de publicar y respetar las opciones reales de privacidad/comentarios, consentimiento, contenido comercial y derechos de música. Las imágenes pueden publicarse como publicación fotográfica múltiple según la API disponible para la cuenta.

No existe aún callback de TikTok en este proyecto; no inventarlo en el portal ni pedir al usuario que envíe Client Secret por chat. Los secretos futuros deberán guardarse cifrados en configuración del servidor.

Referencias: [Get started](https://developers.tiktok.com/doc/content-posting-api-get-started), [Content sharing guidelines](https://developers.tiktok.com/doc/content-sharing-guidelines), [Instagram publishing](https://developers.facebook.com/docs/instagram-platform/instagram-api-with-facebook-login/content-publishing/). Los parámetros de Meta se contrastaron con el SDK oficial `facebook-python-business-sdk` (`IGUser.create_media/create_media_publish`, `IGMedia.api_update`, `Page.create_photo/create_feed/create_video`); los portales de documentación no fueron accesibles desde la política de red del entorno. La aprobación y compatibilidad reales deben comprobarse en la aplicación del titular.

## Operación y seguridad

- Aplicar migración aditiva `202612140001_social_publications` y desplegar web y worker juntos, conservando `AI_MASTER_KEY` y almacenamiento persistente. No ejecutar QA contra datos productivos.
- `APP_ORIGIN` debe ser HTTPS público sin ruta para Instagram. El proveedor obtiene únicamente la copia elegida por una URL no listable con clave aleatoria, hash en base y vencimiento; no usa cookies ni expone carpetas o rutas internas. Los originales mantienen sus permisos.
- Copias hasta última fecha programada +48h. El worker elimina las copias vencidas y conserva historia textual. No extender recursos temporales originales silenciosamente. Una interrupción entre guardar un archivo y persistir su fila puede dejar un archivo huérfano; la retención no sustituye las operaciones habituales de conciliación de almacenamiento.
- Cola propia en lane independiente cada15s; consultas Graph solo en la carga inicial autorizada sin caché, al actualizar páginas, preparar o ejecutar publicaciones. Historial/contexto/estado de solicitud usan únicamente DB, sin polling de Graph ni consulta por celda.
- RequestId+hash evita duplicados de programación; transacción y `FOR UPDATE SKIP LOCKED` aíslan ejecutores. Recibos y contenedores se guardan para continuar procesamiento sin resubir. Se revalidan actor, acceso Meta/Proyectos, autorización y revisión antes de la escritura final.
- Cuota compartida por aplicación/usuario con Meta Ads; respetar pausas del proveedor. Errores de transporte después de una escritura y leases interrumpidos quedan inciertos, sin reintento automático ni botón de recreación. Revisar Meta antes de preparar otra solicitud. Fallos conocidos permiten reintento explícito CAS; una respuesta perdida al programar se consulta por requestId sin repetir POST.
- El horario es el momento de inicio del envío, no garantía de publicación exacta: cola, cuotas y procesamiento del proveedor pueden retrasarlo. Se detiene para revisión si han pasado dos horas sin confirmación. Cambios de permisos/conexión requieren revisión, no activación silenciosa.

Las pruebas locales utilizan identidades, páginas y respuestas de Graph sintéticas. No se publicaron contenidos reales ni se verificó revisión de aplicaciones, aprobación de Meta/TikTok o despliegue del VPS.
