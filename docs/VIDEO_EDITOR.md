# Pulpo Studio

Entrada en el menú de Generator: **Pulpo Studio**. **Instalar app** abre `/editor-app/install`, una guía pública con instalación desde el navegador para Windows, Mac, Android e iPhone/iPad. El botón **Abrir el editor** lleva a `/editor-app`, con la sesión y los permisos creativos existentes. La web y la aplicación instalada comparten la interfaz; no se han creado instaladores EXE/DMG/APK ni publicaciones en App Store/Play Store.

## Interfaz e instalación

Identidad propia de Pulpo Studio: pulpito SVG original, PNG192/512 para instalación y PNG180 para Apple. Se conserva el ID/scope/start_url de la PWA y el namespace/versionado de IndexedDB, sin borrar ni migrar proyectos por cambiar de nombre. Los iconos del manifest usan revisión en su URL para solicitar la nueva identidad.

En computadora, biblioteca, escenario con proporción real, propiedades y línea de tiempo. En celular, botones de herramientas en la parte inferior y paneles bajo demanda, cierre visible/fuera/Escape, foco contenido en el panel y retorno al control que lo abrió. Texto editable16px evita el zoom automático de iOS; campos de tiempo inválidos reabren Ajustes antes de exportar. El selector de archivo permanece montado incluso al elegir Estilo/IA, por lo que Crear mi video sigue funcionando. Filtros de archivos locales y videos de biblioteca con preload=none evitan decodificaciones innecesarias. No se añaden consultas por navegación o edición.

La guía distingue instalación automática de Chrome/Edge y pasos manuales de Android/iOS. En algunos celulares, la app instalada utiliza almacenamiento separado del navegador: instalar primero e importar después, y volver a iniciar sesión si hace falta. Los proyectos no se sincronizan entre equipos. La selección de pantalla/ventana depende de getDisplayMedia y HTTPS; si no existe, se desactiva el control y se indica usar el grabador del teléfono e importar el resultado. No se promete captura directa de pantalla en Android/iOS.

## Funciones disponibles

- Biblioteca local de videos MP4/MOV/WebM e imágenes PNG/JPEG/WebP. Vista previa, formatos Reels 9:16, horizontal 16:9 y cuadrado; títulos, luz/color, volumen, recortes, división y orden de clips.
- Captura explícita con el selector de pantalla/ventana/pestaña del navegador; vista previa y área rectangular por arrastre o porcentajes. Fotografía PNG o grabación con el audio que comparta el sistema. No se captura en segundo plano sin consentimiento. Cancelar/cerrar termina las pistas. No incluye micrófono ni grabación simultánea de varios monitores.
- Exportación local HD con audio y subtítulos incrustados, MP4 si el navegador permite codificarlo, WebM en los demás. Codificación en tiempo real: exportar un minuto tarda aproximadamente un minuto, según el equipo. WebM recibe metadatos de duración para permitir reimportación y búsqueda.
- Guardar/Abrir una copia de proyecto por usuario en IndexedDB, con archivos y edición. No hay autoguardado en servidor. Aviso al salir con cambios u operaciones en curso; copia borrable sin eliminar el montaje abierto. El almacenamiento depende del perfil del navegador y de su cuota; no protege contra otro usuario que controle ese mismo perfil.
- Subtítulos mediante Whisper tiny multilingüe cuantizado con Transformers.js/ONNX, únicamente tras aceptar la descarga del modelo y pulsar Generar. Procesamiento en un Web Worker local; audio/video no se envía a una API. Modelo y runtime se cargan bajo demanda, no al entrar al módulo. Revisión/edición de texto y descarga SRT con tiempos adaptados al montaje.
- Clips sugeridos por límites de frases de la transcripción IA. Son cortes revisables de unos 30 segundos; no son un análisis semántico de momentos virales ni prometen rendimiento publicitario. Cada incorporación al montaje es explícita. También se puede exportar cada sugerencia como video independiente, sin cambiar el montaje, o exportar solo el clip seleccionado desde Ajustar clip.
- La creación generativa de imágenes utiliza Proyectos mediante un acceso separado. Los estilos del editor son filtros locales, no una regeneración IA de fotografías.

## Límites y acceso

Hasta 100 MB por archivo, 200 MB/30 archivos por proyecto, 40 clips y cinco minutos de montaje/grabación/video fuente. La transcripción admite dos minutos por tramo, tres idiomas (español, inglés, portugués) y requiere aproximadamente 80 MB de descarga inicial; el navegador puede conservar el modelo. La primera preparación puede tardar y el uso depende de CPU/memoria. No hay llamadas facturables ni cambios de proveedor/modelo en otras áreas.

OWNER, SUPERADMIN, ADMIN y USER con el acceso creativo existente; sin acceso para ADVISOR/SUPERVISOR/OBSERVER. El atajo local del menú respeta la visibilidad de Proyectos; no añade identificadores al protocolo de menús compartidos con Mensajería. `/editor-app` revalida sesión y rol en servidor. No toca permisos, publicaciones, campañas, métricas ni tablas de la base de datos.

Cada entorno conserva su propia sesión según el navegador y el sistema. Necesita conexión para abrir/iniciar sesión; no se cachea HTML autenticado, APIs ni medios privados en el service worker. Al estar abierta, edición y exportación son locales. El worker de IA solo descarga pesos públicos desde Hugging Face; binarios ONNX se sirven del propio sitio por una lista cerrada de cuatro archivos. Se conserva la política CSP y la navegación embebida de Pulpo vigentes, añadiendo medios blob y los destinos del modelo.

## Despliegue y verificación

Instalar dependencias desde el lockfile (en instalaciones sin Docker, usar `ONNXRUNTIME_NODE_INSTALL_CUDA=skip npm ci` para evitar descargar CUDA que este módulo no usa) y reconstruir web/worker mediante el procedimiento habitual de VPS. No requiere migración ni variables nuevas. No basta con actualizar el navegador si el servidor sigue ejecutando una compilación anterior. Los instaladores de navegador requieren HTTPS (localhost permitido en QA) y compatibilidad del navegador. Los permisos de captura de macOS se conceden al navegador en Privacidad → Grabación de pantalla; la aplicación no puede saltarse esa autorización.

Pruebas: `npm run test:editor`, `npm test`, `npm run typecheck`, `npm run build`. QA de navegador reproducible en `tests/browser/video-editor.mjs` con Playwright, Chromium, FFmpeg y servidor local de producción. `EDITOR_BASE_URL`, `CHROMIUM_PATH`, `PLAYWRIGHT_MODULE_PATH` permiten adaptar las herramientas. Genera sus propios medios sintéticos; simula identidad/API y el selector de pantalla, conserva lectura/edición/IndexedDB/canvas/codificación reales. No usa credenciales ni contenido productivo. Los detalles de ejecución y límites comprobados figuran en TESTING.md.

No se ha certificado todavía la transcripción real con pesos descargados en este entorno: Hugging Face devuelve CONNECT 403 desde la red de ejecución. No se afirma instalación nativa probada en Windows/macOS ni despliegue del VPS. Esas verificaciones deben realizarse en un equipo con acceso al modelo y al sitio publicado.

## Clonación de voz existente

La consulta adicional del usuario se refiere a clonar su voz, no a reducir ruido. El sistema ya incluye **Ajustes IA → Conexiones → ElevenLabs → Clonar una voz autorizada**, con audio, nombre y consentimiento; servicio/plan y posible verificación del proveedor. Se revisaron la UI y la ruta existentes, sin crear voces ni realizar llamadas facturables. Esta actualización visual no añade narración clonada ni pistas de audio al montaje de Pulpo Studio, ni cambia permisos o claves de ese flujo.

## Captura guiada y subtítulos · actualización 28/11/2026

Capturar abre primero el selector nativo de pantalla, ventana o pestaña. Después se puede conservar todo lo compartido o elegir Seleccionar una sección y arrastrar sobre la vista previa. En modo sección, fotografiar/grabar permanece bloqueado hasta marcar un área válida; también admite porcentajes. El recorte usa coordenadas proporcionales incluso si cambia el tamaño de la ventana compartida; el archivo mantiene sus dimensiones iniciales. Cerrar detiene las pistas. La selección es dentro de la vista previa, no una superposición sobre otras aplicaciones del sistema.

Subtítulos ofrece Manual / archivo y Automáticos con IA. El primero permite añadir/borrar texto, ajustar inicio/final y cargar SRT o WebVTT sin descargar IA. La importación acepta hasta256KiB,1000 entradas y500 caracteres por entrada, valida duración y trata el contenido como texto; ignora estilos/regiones/ajustes de WebVTT y no ejecuta HTML/CSS. Los tiempos editados pertenecen al video fuente; el montaje adapta recortes y desplazamientos. Las entradas vacías no se exportan y las simultáneas se combinan al dibujar.

Tres estilos locales: Clásico, Destacado y Limpio, visibles en preview e incrustados en exportación. SRT/VTT descargados contienen texto y tiempos del montaje; no transportan esos estilos de imagen. Estilo y visibilidad se guardan como campos opcionales compatibles con proyectos anteriores, manteniendo IndexedDB versión1. La generación IA conserva descarga consentida y limitaciones de verificación anteriores.

La última exportación permite descargar de nuevo y, si el dispositivo admite compartir ese archivo, Compartir video. Requiere pulsación explícita y el selector del sistema; cancelar conserva la descarga y no implica envío a ningún destinatario. Solo se conserva el último File en memoria hasta ocultarlo/reemplazarlo/salir. Sin dependencias, migraciones, nuevas consultas ni llamadas a proveedores por estas herramientas.

Documentación oficial consultada el28/11/2026:

- [getDisplayMedia](https://developer.mozilla.org/en-US/docs/Web/API/MediaDevices/getDisplayMedia): el navegador controla el selector y exige una acción del usuario; no se puede guardar autorización permanente ni ocultar fuentes mediante opciones.
- [Element/Region Capture](https://developer.mozilla.org/en-US/docs/Web/API/Screen_Capture_API/Element_Region_Capture): recorte de elementos DOM, sin equivaler a selección universal de cualquier aplicación; se mantiene canvas para la sección de pantalla/ventana/pestaña.
- [WebVTT](https://developer.mozilla.org/en-US/docs/Web/API/WebVTT_API): formato de texto con tiempos; se implementa un subconjunto de texto limitado.
- [Navigator.share](https://developer.mozilla.org/en-US/docs/Web/API/Navigator/share): disponibilidad variable, gesto explícito y comprobación canShare de archivos antes de ofrecer el botón.

## Grabador compacto y revisión de grabaciones · 28/11/2026

Actualización de preparación: se puede elegir **Seleccionar un área** antes del
selector de pantalla. Después de compartir y marcar el recuadro, **Preparar
grabación** abre los controles flotantes en navegadores compatibles sin crear
MediaRecorder ni guardar fotogramas/audio. El estado es **Listo para grabar** y
el reloj permanece en cero. Se puede ir a otra página o aplicación y pulsar
**Grabar** desde esa ventana; solo entonces empieza el archivo. Pausar/Reanudar
y Detener y guardar permanecen en los mismos controles. Cambiar área vuelve a
la selección; Cancelar captura libera la fuente sin generar un archivo.

Si la ventana flotante no está disponible o es rechazada, los controles preparados
quedan dentro de Pulpo con una explicación visible; esa barra no es un overlay
del sistema. Cerrar PiP antes de grabar conserva el estado listo y permite abrir
otra vez la ventana sin empezar una grabación. Cerrar PiP durante la grabación
mantiene la pausa y retorno de controles existentes. El permiso de pantalla y la
selección de área no inician una grabación por sí mismos.

QA: `tests/browser/studio-capture-ready.mjs` usa captura de canvas sintética,
MediaRecorder y Document PiP reales en Chromium. Comprueba cero inicios durante
la preparación, inicio con otra pestaña al frente, recorte320×360 y primeros/
últimos fotogramas correctos con FFmpeg/FFprobe, exclusión del tiempo pausado,
cierre PiP antes del inicio, retorno a selección, cancelación y fin de la fuente.
No acredita compatibilidad universal de ventanas flotantes con todos los SO.

Al preparar, se cierra el cuadro grande de selección y aparecen controles compactos listos para iniciar. Al pulsar Grabar muestran indicador rojo, tiempo, Pausar/Reanudar y Detener y guardar. En Chrome/Edge de escritorio con Document Picture-in-Picture se solicita, desde el clic explícito de preparación, una ventana siempre visible sobre otras aplicaciones. Se mueve por la barra del sistema. Si no existe o es rechazada, la barra queda dentro de Pulpo Studio y se mueve por el tirador con ratón/tacto o Alt+flechas, limitada al viewport. Esa alternativa no puede mantenerse sobre otras aplicaciones. No es un overlay nativo universal de Windows/Mac.

Cerrar la ventana PiP pausa una grabación activa y devuelve la barra al editor; no descarta el video. La pausa excluye tiempo del archivo y permite detener estando pausado. La finalización normal guarda, detiene fuente/audio/clones/timers/dibujo y cierra PiP; abandonar el editor cancela y libera todo. Hay aviso de salida mientras la captura está abierta y el editor queda inerte durante ella para evitar operaciones concurrentes. El límite de cinco minutos es tiempo grabado, sin pausas, con el límite de100MB existente. No se conserva el permiso de captura ni se inicia al cargar la página. Las restricciones de captura/background de cada SO/navegador siguen vigentes. Si se comparte toda la pantalla los controles visibles pueden quedar incluidos: moverlos fuera del área o compartir una ventana distinta.

Al detener se abre una revisión con reproductor grande, opciones a la izquierda, miniaturas en cuadrícula a la derecha y fila inferior de grabaciones. En móvil se apila y conserva la fila inferior; se reabre desde Medios → Ver mis grabaciones. Se conserva el original y se puede añadir al montaje. X cierra la revisión sin borrar; Quitar elimina de la biblioteca del proyecto tras confirmación, bloqueado si hay clips que lo usan. Los archivos descargados no se borran.

La grabación completada y el montaje actual se guardan automáticamente en la única copia local de este proyecto/usuario, reutilizando IndexedDB versión1. No crea una biblioteca en servidor ni un archivo histórico ilimitado; hasta30recursos/200MB por proyecto. Se mantiene Guardar proyecto local para cambios posteriores y Abrir para recuperar la copia tras recargar; cuota/error se muestra y permite descargar el original antes de salir. La copia sustituye la anterior del mismo proyecto como el guardado manual existente. El campo opcional recording mantiene compatibilidad con copias anteriores.

Guardar original conserva el archivo tal cual. Exportar esta grabación ofrece480p/720p/1080p, ajusta al lado corto y máximo1920px en el largo, conserva proporción, usa dimensiones pares y nunca aumenta la resolución de origen. La resolución real se muestra antes de exportar. La versión exportada no modifica el original ni el montaje; MP4/WebM depende del encoder disponible y el proceso es en tiempo real. Guardar video exportado se ofrece al acabar; no se afirma que seleccionar1080p mejore una captura de360p.

Guardar original/video usa showSaveFilePicker, si está disponible, desde el clic del usuario para elegir nombre y carpeta. En otros navegadores usa descarga normal y la ubicación que estos configuren. Descargar original directamente siempre permite evitar el selector. Cancelar conserva el video; un fallo de escritura intenta abortar el destino y mantiene el original. No requiere permisos globales al disco ni sube archivos.

Referencias oficiales consultadas: [Document Picture-in-Picture](https://developer.chrome.com/docs/web-platform/document-picture-in-picture/) (requestWindow, estilos, pagehide y controles propios), [MediaRecorder.pause](https://developer.mozilla.org/en-US/docs/Web/API/MediaRecorder/pause) y [showSaveFilePicker](https://developer.mozilla.org/en-US/docs/Web/API/Window/showSaveFilePicker). Su disponibilidad depende del navegador y no equivale a instalar un programa nativo.


## Compresor de video · 10/12/2026

**Pulpo Studio → Comprimir** abre una herramienta independiente del montaje, tanto en web como en la misma app instalada desde el navegador. La revisión de una grabación también ofrece **Comprimir grabación** y precarga ese original. Se puede elegir otro archivo o video de la biblioteca sin añadirlo al proyecto ni modificar clips, subtítulos, copias guardadas o archivos originales.

Tres presets locales: Calidad alta (hasta1080p), Equilibrado (hasta720p) y Más ligero (hasta480p). Conserva proporción, dimensiones pares y el límite de1920px; no amplía un original pequeño. Reutiliza el encoder del editor con bitrate de video/audio explícitos y ajustados al peso/duración de origen. El montaje y la exportación habitual mantienen sus valores anteriores cuando no se pasan opciones de compresión. Conserva audio, sin añadir filtros, texto o subtítulos del proyecto al video independiente.

La estimación es aproximada y se etiqueta como tal. Al terminar se muestra el tamaño real, el porcentaje de reducción cuando es positivo y vista previa Original/Comprimido. Si el resultado pesa igual o más, lo indica y propone Más ligero o conservar el original. No garantiza porcentajes o un tamaño máximo exacto. El formato resultante es MP4 o WebM según las capacidades reales del navegador, con extensión correcta y duración WebM finalizada.

Progreso y Cancelar compresión; cerrar cancela el trabajo y libera recursos. El resultado permanece en memoria hasta cambiar fuente/preset o cerrar la herramienta, por lo que debe guardarse antes. Guardar permite elegir carpeta/nombre donde exista showSaveFilePicker; en los demás casos usa descarga normal. Cancelar el selector conserva el resultado y existe descarga directa de respaldo. La experiencia móvil se adapta a una columna con controles accesibles y cierre/Escape/foco de retorno.

Límites heredados:100MB por archivo, duración entre0,2segundos y5minutos, MP4/MOV/WebM que el navegador pueda decodificar. Codificación local en tiempo real; mantener la ventana visible, sin prometer exportación acelerada ni captura móvil. El modal y el motor se cargan solo al solicitarlos; no hay nueva dependencia, API, permiso, consulta periódica, IA, subida al servidor ni duplicación persistente de archivos. No se crean instaladores EXE/DMG/APK; esta función se comparte con la PWA existente.

QA reproducible de compresión: `node tests/browser/video-compressor.mjs`, con las mismas variables locales de Playwright/Chromium/servidor que el editor. Genera videos sintéticos mediante FFmpeg; la identidad/API se simula, pero decodificación, canvas, encoder, audio, descarga y FFprobe son reales. No equivale a probar instalación nativa Windows/Mac ni el despliegue productivo.


## Herramientas de archivos · 10/12/2026

La cabecera incorpora **Herramientas** para convertir audio/video, recuperar y editar texto DOCX/PDF/TXT, manipular páginas PDF e imágenes. Web y app instalada comparten esta sección, bajo demanda y sin subir archivos. OGG/Opus de WhatsApp→MP3, salidas MP3/M4A/WAV/OGG-Vorbis/FLAC y MP4/MOV/WebM reales; texto→Word/PDF, notas/orden/giro/unión de páginas e imágenes→PDF. La edición de texto reconstruye el diseño y no incluye OCR para escaneados. Los archivos originales y el montaje se conservan. Formatos, límites, motores, licencias, pruebas y despliegue en [STUDIO_FILE_TOOLS.md](STUDIO_FILE_TOOLS.md).
