# Herramientas de archivos · Pulpo Studio

Entrada: **Pulpo Studio → Herramientas**. La web y la PWA instalada comparten el mismo editor y el mismo acceso creativo existente. La sección se carga al abrirla; cada motor se importa al elegir una operación. No se alteran grabaciones, proyectos, copias IndexedDB, permisos de otros módulos ni archivos originales.

## Audio y video

- Entrada: MP3, OGG/OGA/Opus (incluidos audios de WhatsApp), M4A, AAC, WAV, FLAC y video MP4/MOV/WebM/MKV/AVI/M4V/OGV. La extensión se valida, pero el motor comprueba que haya una pista válida. Un archivo con solo video no produce un audio vacío.
- Salida de audio: MP3/libmp3lame, M4A/AAC, WAV/PCM, OGG/Vorbis y FLAC. Calidad64/128/192kbps cuando procede;44,1kHz/estéreo. Se extrae el audio de video sin inventar imágenes. Los formatos sin pérdida no recuperan información de un original comprimido y pueden pesar más.
- Salida de video: MP4 y MOV con H.264/AAC, WebM con VP8/Vorbis. Son transcodificaciones reales, no cambios de extensión. MOV utiliza el contenedor QuickTime. Se conserva la proporción, sin ampliar originales pequeños, hasta1280px por lado y30fps. Se retira metadata del original.
- Hasta100MB de entrada,10min de duración válida y128MB de resultado. Duración ausente o demasiado larga y pistas ausentes se rechazan; no se recorta silenciosamente un archivo. El procesamiento puede tardar y necesita memoria; mantener la ventana abierta y probar archivos más cortos ante un error.

FFmpeg.wasm0.12.15 y core0.12.10 monohilo se sirven desde el propio sitio, sin CDN, SharedArrayBuffer ni nuevas cabeceras de aislamiento. El núcleo pesa unos31MB y solo se prepara al convertir; el navegador puede conservar sus binarios públicos en caché. URLs absolutas para Worker/core evitan que el empaquetado interprete una URL relativa como file://. Preparación limitada a90s y trabajo de codificación limitado a10min de ejecución. Cancelar/cerrar termina el Worker; cada conversión usa un filesystem privado y lo destruye al finalizar. No hay rutas, comandos shell o URLs de usuario: nombres internos generados y protocolos file/pipe/data. No se guardan archivos en servidor ni se hacen llamadas de IA/Meta.

El encoder libopus de este núcleo falló con acceso de memoria fuera de límites en QA real. No se ofrece como salida; OGG usa explícitamente Vorbis y WebM también, ambos comprobados. La decodificación de Opus de WhatsApp y conversión a MP3 están verificadas.

## Documentos editables

DOCX, PDF con texto y TXT de hasta20MB,100páginas y100000caracteres. Recuperar texto abre un editor; se puede escribir desde cero y crear PDF, Word DOCX real o TXT. Word utiliza OOXML/JSZip; los PDF se crean con pdf-lib y DejaVu Sans embebida para español. No se trata HTML del documento como código.

La conversión es de texto con diseño reconstruido: **no conserva el diseño, imágenes, tablas ni firmas originales**. Se explica antes de convertir. No equivale a convertir un documento complejo con fidelidad de Office ni a sustituir directamente glifos en la página PDF original. Para .doc antiguo, guardar primero como DOCX. Un PDF escaneado sin texto devuelve un aviso de OCR requerido; no se promete OCR ni un Word con texto inventado. El editor permite corregir el texto antes de crear otra versión.

DOCX valida presencia de word/document.xml, hasta1000entradas ZIP y30MB expandidos antes de extraer. PDF.js se ejecuta en Worker local con eval/XFA desactivados; se usa canvas/texto, no JavaScript, enlaces o HTML del PDF. Fuente pública y Worker se cargan del mismo origen. Los datos de usuario no tienen caché global; solo los bytes de la fuente pública pueden reutilizarse.

## PDF conservando las páginas

PDF → extraer/reordenar páginas con rangos como `1-3,5,4`, unir hasta10archivos/40MB en orden ajustable, girar páginas, añadir texto/nota al hacer clic en la vista y exportar la página actual a PNG. Hasta100páginas de salida y20MB por archivo. Se mantienen las páginas gráficas en lugar de reconstruirlas como texto. La nota se añade sobre el original; no se presenta como sustitución de texto existente. Posición transformada desde el viewport del PDF a sus coordenadas, incluida rotación.

Solo se renderiza una página bajo demanda, hasta1600px en su lado largo. Cambiar página/cerrar cancela y libera el parser/Worker. El resultado es otro archivo; la vista sigue identificada como original. Los formularios interactivos y firmas digitales pueden cambiar o perder validez al modificar un PDF; no se promete mantenerlos verificables.

El panel tiene `data-window-static=true`: queda fuera del ajuste/arrastre global de ventanas para evitar que un documento largo cambie su ancho al alternar herramientas. Los demás diálogos conservan su comportamiento previo.

## Imágenes

JPG/PNG/WebP → otro formato, con límite de lado640/1280/1920/4096px y sin ampliar la fuente. PNG/WebP conservan transparencia; JPG usa blanco. Hasta20MB y40MP por imagen. Imágenes a PDF admite30archivos/40MB, en orden de selección, una imagen por página. Para PDF se limita cada imagen a2000px. No se presenta como mejora generativa con IA.

## Guardado, licencia y despliegue

Resultado temporal en memoria; guardar antes de cerrar o cambiar de herramienta. Guardar archivo usa selector de nombre/carpeta si el navegador lo admite y descarga normal como alternativa; cancelar conserva el resultado. Existe descarga directa. Operación única por herramienta, navegación bloqueada durante trabajo y salida con aviso; no hay trabajos automáticos ni reintentos pagados. Instalada sigue siendo la PWA existente, sin crear EXE/DMG/APK.

Nuevas dependencias exactas y lockfile: @ffmpeg/ffmpeg0.12.15, @ffmpeg/core0.12.10, pdf-lib1.17.1, @pdf-lib/fontkit1.1.1 y pdfjs-dist5.4.296 (ya presente transitivamente, ahora explícito). Reutiliza JSZip y Mammoth. Licencias y fuentes en `/editor-app/licenses`; GPL2del núcleo, MIT del envoltorio, Apache2de PDF.js, licencias de PDF-lib/Mammoth/fuente disponibles en public/editor-app/licenses. El tagv12.15 del repositorio FFmpeg.wasm contiene core0.12.10 y los scripts de compilación correspondientes.

Runtime GET `/api/studio-runtime/tools-1/...` solo sirve una lista exacta de JS/WASM/fuente públicos; rechaza claves de prototipo y rutas arbitrarias. No es un proxy o ruta de subida. File tracing de FFmpeg/PDF Worker se limita a esa ruta, evitando copiar el motor a todas las funciones. Mantener versiones de Worker y biblioteca sincronizadas; al actualizar los motores cambiar el prefijo de versión de assets. La CSP no se relaja.

Para publicar: instalar desde package-lock, reconstruir web/worker y reiniciar por el procedimiento del servidor. No requiere migraciones ni claves nuevas. Un push de GitHub no acredita despliegue ni instalación en Windows/Mac/iOS.

Verificación: `npm run test:studio-tools`, `npm run test:editor`, `npm test`, tipos/build y `tests/browser/studio-tools.mjs`. El navegador usa identidad/API sintéticas, pero Worker/WASM, codecs, PDF.js/pdf-lib/Mammoth, canvas y descargas reales; FFprobe, JSZip, Sharp y pdf-lib validan resultados. Sin API de proveedores ni datos productivos. Detalle de ejecución en TESTING.md.
