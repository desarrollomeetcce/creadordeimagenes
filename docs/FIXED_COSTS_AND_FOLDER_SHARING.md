# Costos fijos y acceso a carpetas · 06/11/2026

## Costos fijos

Módulo independiente `?view=fixed-costs`. Todo OWNER aprobado tiene acceso. Ningún otro rol recibe acceso por ser administrador, por compartir Ventas/Meta o por pertenecer a un proyecto. Compartir concede Consulta o Edición a una cuenta aprobada concreta; Observador solo Consulta. Los permisos se revalidan en servidor y bajo bloqueo antes de escribir. Retirar un permiso no borra registros. Las llamadas de este módulo no usan IA ni Meta.

La primera apertura no escribe datos. «Preparar hojas sugeridas» crea explícitamente Personal, Propiedades, Tecnología, Personales, Impuestos y Variables; no crea gastos. Las hojas admiten creación y cambio de nombre desde Más. Las categorías se pueden crear en el filtro o escribir al guardar filas; se conservan para otros meses. Solo se pueden eliminar vacías. Las categorías se escriben libremente por gasto. País, lugar y persona permiten distinguir personal de Colombia/Perú, servicios de Tumbes/Cieneguilla, impuestos, streaming y tecnología sin mezclar dimensiones.

Hoja compacta de 50 registros por página, con calendario de período, hojas inferiores, país, categoría y pago; edición directa, filas/columnas numeradas, pegado TSV y guardado conjunto. Cada registro incluye fecha, concepto/producto, categoría, país, lugar/propiedad, persona, cantidad entera, precio unitario, total, moneda, tipo, estado y nota. Ingresos es una vista dentro de Costos fijos; no crea otro módulo ni importa ventas de otras áreas. Gastos propone Fijo/Pendiente; Ingresos propone Variable/Cobrado. El tipo y estado se editan en sus celdas. Fecha actual de Lima. No se inventan importes ni se consulta un tipo de cambio. Importes decimales exactos de dos posiciones, totales DB por moneda y cálculo de presentación en enteros; Total = cantidad × precio unitario; el servidor calcula y limita el total en centavos exactos. El resumen distingue ingresos/gastos/saldo y cobrado/pagado por moneda, en todo el período. Marcar pagado modifica la misma fila y no añade un segundo gasto. Los resúmenes abarcan todas las páginas del filtro, no solo las 50 visibles.

«Traer fijos del mes anterior» requiere acción y confirmación inline. Copia exclusivamente gastos Fijos (EXPENSE), nunca ingresos, de todas las hojas, conserva serie, reinicia Pagado=false y ajusta el día al último válido del mes destino. Único serie/mes evita duplicaciones al repetir o perder una respuesta. No hay generación mensual automática ni cambios retroactivos en meses anteriores. La edición de filas usa versión para detectar ventanas obsoletas; alta usa requestId reutilizado en reintento. GET no crea hojas ni registros. Compartir no envía correos.

## Biblioteca

Compartir disponible en tarjetas, carpeta abierta y menú contextual para Proyecto, Producto/país, Subproducto/diplomado y Carpeta personal. OWNER ve y administra todos los accesos, incluidas carpetas creadas por ADMIN. Un creador no OWNER administra únicamente su proyecto o los hijos cuya creación está registrada; compartir el contenido no convierte al receptor en administrador de permisos. Categorías/subproductos antiguos conservan el propietario del proyecto como administrador; no se deduce creador histórico.

Acceso a usuarios concretos o «Todos los usuarios · actuales y futuros», por defecto desactivado. La concesión superior se hereda por contenido y descendientes futuros sin copiar listas de usuarios. Las concesiones específicas no se borran al desactivar un grupo. OWNER conserva acceso por rol. Las restricciones de cuenta, módulo y Observador permanecen. Un permiso de hijo muestra sus padres para navegar, sin conceder acceso completo a sus hermanos o al contenido privado del padre.

Las carpetas personales heredan por su parentesco físico o ancla nativa con acceso completo. La organización visual privada no cambia permisos. Compartir una carpeta personal concede lectura de sus archivos; no de prompts, diseños, versiones, claves o costes privados de los proyectos originales. Las imágenes compartidas se validan contra los derechos actuales de la cuenta que las colocó, vigencia del archivo y revisión; perder el acceso de origen elimina esa delegación. Solo el endpoint de bytes/miniatura y selección explícita ZIP admiten delegación; diseño/edición/historial conservan la autorización de origen. El ZIP delegado no usa nombres de proyectos privados. Los documentos conservan autorización de carpeta/destino actual, incluso al buscar. OWNER conserva el acceso global de Biblioteca. No se comparten pruebas de conexión con otros roles.

## Datos y despliegue

Migraciones aditivas `202611060002_folder_sharing` y `202611060003_fixed_costs`. Compose ejecuta migraciones antes de aplicación/worker. No se modifica publicidad, cuentas Meta, importes de Ventas ni datos históricos financieros. Pruebas en BD sintética exclusiva; compilación no acredita despliegue ni migraciones en Hostinger.

## Auditoría visual

Miniaturas independientes en WebP, máximo 64 KiB, plazo predeterminado de siete días desde la creación de cada versión. La política OWNER puede cambiar el plazo. La caducidad impide mostrarlas; limpieza elimina los bytes. Eliminar la miniatura conserva el original y el registro de actividad. Abrir Auditoría no crea copias nuevas. La actualización del 09/11 aplica el plazo de siete días también a las miniaturas anteriores y limita la vista a esa ventana.

## Cuadrícula y compatibilidad

La fila vacía y las líneas inferiores son controles de entrada, no gastos/ingresos almacenados. No se inserta nada hasta Guardar cambios. Tab/Enter/flechas verticales navegan; Ctrl/Cmd+Enter guarda. Pegar TSV admite hasta100 filas y omite totales pegados porque se calculan. Un conflicto de versión revierte todo el lote; repetir una solicitud con contenido ya confirmado no modifica filas ni duplica nuevas. Cambiar período/hoja/filtro exige guardar o descartar pendientes. No se implementa un motor de fórmulas completo.

MetaDateRange conserva sus restricciones en Meta. Únicamente Costos permite fechas futuras para presupuestos pendientes, hasta366 días por consulta. El calendario no consulta Efectividad ni Meta al abrirse en este módulo. Migraciónaditiva202611060004 agrega tipo EXPENSE/INCOME, cantidad/precio y categorías; todos los registros anteriores conservan EXPENSE y su importe. Sin cambio de permisos.

## Libro de costos · 7 de noviembre de 2026

La tabla ocupa todo el ancho disponible junto al menú. El cuerpo de la tabla es el único desplazamiento vertical de la página; cabeceras y hojas permanecen visibles. Ítem estrecho con número y selección, Concepto, Proyecto, Unidad, País, Monto, Comisión / bono y Conversión, seguidos de moneda, moneda destino, pago, fecha, tipo y nota. Los anchos se ajustan con arrastre o teclado. Maximizar/restaurar conserva los cambios. Seleccionar filas permite preparar su estado pagado/cobrado; Guardar cambios confirma la misma operación atómica, sin crear pagos duplicados.

Asesores, Servicios, Tecnología e Impuestos se preparan como hojas vacías mediante migración aditiva; los datos y hojas anteriores se conservan. Totales es la consulta conjunta de las hojas, nunca una copia de sus registros. País, proyecto y unidad filtran también los agregados de todo el período y todas las páginas. Ingresos sigue dentro del mismo módulo y conserva cantidad × precio unitario.

Los catálogos Proyecto y Unidad se administran inline: un nombre por línea, hasta 200 por operación, con claves normalizadas sin tildes/mayúsculas/espacios repetidos. Las celdas permiten escribir para filtrar y seleccionar el nombre canónico; nombres desconocidos no se aceptan por API. Abrir o escribir en un selector filtra lo recibido, sin llamadas por tecla. El catálogo y las filas respetan los permisos actuales OWNER/VIEW/EDIT; Observador no escribe.

Comisión/bono es un importe adicional en la moneda de la fila, incluido una sola vez en el gasto y en el resumen. Conversión = (monto + bono) × tasa manual positiva, redondeada en enteros al centavo; la tasa admite seis decimales. Sin tasa para monedas distintas se muestra «—»; no se consulta ni inventa un tipo de cambio. Cambiar moneda origen o destino limpia la tasa anterior. Misma moneda equivale a factor uno. Las conversiones se presentan por fila; los totales generales mantienen monedas separadas. La migración no toca hechos de Ventas, segmentaciones ni campañas Meta.

## Edición explícita de celdas

Los espacios vacíos son posiciones visuales estables: pulsarlos no añade filas ni valores pendientes. Solo escribir, elegir un valor o pegar datos prepara una fila para guardar; +Fila sigue siendo una acción explícita de alta. Tab/Enter/flechas seleccionan la siguiente celda sin montar un editor ni abrir catálogos. El editor se abre con clic en la celda y se cierra al salir. Los controles vacíos no muestran valores predeterminados como si fueran registros; los históricos y el guardado atómico conservan su contrato. Prueba de navegador sintética: `tests/browser/cost-grid-editing.mjs`.

## Hosting y columnas configurables · 19 de diciembre de 2026

Los nombres visibles definitivos son **Tipo de negocio** (antes Proyecto) y **Tipo de costo** (antes Unidad), incluidos filtros y catálogos. Las claves PROJECT/UNIT y las asignaciones históricas permanecen compatibles. El selector ofrece Añadir al catálogo, además de los botones de catálogo de la barra; guardar nombres conserva el borrador de hosting abierto.

Columnas permite renombrar, reordenar, fijar y ocultar campos de la hoja y del registro de hosting. Preferencias locales del navegador solo con claves/nombres de columnas, nunca datos financieros ni contraseñas; Restablecer columnas recupera las predeterminadas. Ocultar no elimina registros ni modifica cálculos. Conversión sigue siendo monto+bono multiplicado por una tasa manual explícita entre monedas; se puede ocultar.

Servidores y hosting es un registro de contratos separado de los pagos de la hoja. Cada servidor tiene proveedor, nombre, fecha de creación/caducidad, precio, moneda y periodicidad mensual/semestral/anual; admite hasta100 negocios alojados con URL de proyecto y acceso. La previsión mensual vigente divide el precio por1/6/12, redondea a centavos por contrato y suma por moneda sin FX. Solo incluye contratos vigentes según las fechas y hoy Lima; varios negocios no multiplican el costo de su servidor. No crea gastos ni pagos, ni los mezcla con los importes realizados, evitando doble contabilización.

Migración aditiva `202612190001_cost_hosting`, modelo FixedCostHosting vinculado a hoja. Lectura por los permisos existentes de Costos/hoja, edición global por EDIT/OWNER, revisión optimista y UUID durable por alta para impedir duplicados. Todas las escrituras y la consulta explícita de credenciales usan el bloqueo961106 y revalidación vigente de la ruta. Una hoja con contratos no se elimina. No hay consultas externas, sincronización, publicidad ni IA.

Credenciales solo OWNER: guardadas cifradas con la clave maestra existente y contexto por servidor; no se devuelven en listados, guardados, auditoría ni localStorage. Mostrar para editar es una consulta explícita de la versión actual. Omitir accesos al guardar conserva los anteriores; retirar es explícito. Quitar un negocio retira sus accesos asociados. Cerrar el formulario elimina los secretos del estado de la interfaz. Debe mantenerse la clave maestra de la instalación para recuperar accesos guardados.

Validación local: pruebas de esquemas/importes, permisos de credenciales, ausencia de secretos en listados/auditoría, revisión obsoleta, conservación/retirada de accesos; prueba del navegador real para formulario, dos negocios, equivalente anual/mensual, catálogo durante edición, columnas y clics vacíos. Respuestas de BD/API sintéticas; no acreditan una migración ni el despliegue en producción. Aplicar db:deploy antes de arrancar la nueva versión.

## Acceso directo a parámetros de columnas

Cada encabezado de Costos y hosting abre un menú accesible para cambiar el nombre, mover, fijar o Eliminar columna. El menú se monta fuera de la cuadrícula para evitar que el desplazamiento o el recorte de celdas oculten los controles. Escape, clic fuera y Cerrar lo cierran. Eliminar retira la columna de la vista y conserva sus datos; al menos una columna permanece visible. Parámetros de costos fijos / Parámetros de hosting permite gestionar todas las columnas y recuperarlas, con un panel centrado que cabe dentro de la ventana. Mantener claves/tipos de campo canónicos y las preferencias locales existentes; no cambiar datos ni permisos financieros. La prueba de navegador verifica edición desde encabezado, recarga, movimiento y eliminación/restauración por parámetros.

## Monedas y catálogos comunes · aclaración posterior

País no determina la moneda. Gastos presenta Monto → Moneda → Comisión/bono → Tasa de conversión → Convertir a → Monto convertido. Origen y destino son selectores de moneda independientes del país. La tasa indica cuántas unidades de destino equivalen a una de origen. El resultado es (monto+bono)×tasa manual, con factor1 para la misma moneda y sin dato si falta tasa entre monedas distintas. Cambiar origen/destino limpia la tasa; cambiar país conserva moneda y tasa. El resultado es solo lectura, no se envía como importe al guardar ni se pega/importa sobre campos financieros. Preferencias de orden/nombres existentes se conservan.

Los catálogos PROJECT (Tipo de negocio) y UNIT (Tipo de costo) siguen siendo globales, comunes a todas las hojas. El panel muestra una tabla numerada y X por opción. DELETE/options retira la opción mediante archivedAt, bajo los mismos permisos y lock961106; no borra hojas, contratos, gastos ni nombres históricos. Nuevas asignaciones exigen una opción activa. Una fila/contrato existente puede conservar su nombre retirado sin impedir editar otros datos; no se admite usar ese nombre para una asignación nueva. Añadir de nuevo el mismo nombre normalizado restaura la opción y su ID. Los reintentos ya confirmados mantienen su validación de identidad/contenido.

Las hojas nuevas y los nombres nuevos de hojas renombradas se añaden al catálogo UNIT, sin asignarlos a las filas ni reactivar opciones retiradas. Preparar hojas incorpora sus nombres existentes sin reactivar retirados. La migración aditiva202612190002_cost_catalog_retirement agrega archivedAt e incorpora los nombres de las hojas actuales, normalizados sin tildes/case/espacios repetidos; conserva definiciones existentes. No hay escrituras desde GET.

Pruebas: país Colombia con moneda PEN, país Perú con COP, COP→PEN y COP→USD con tasa explícita, limpieza de tasa al cambiar destino y conservación del monto original al guardar; X de ambos catálogos; hojas compartiendo catálogo y alta/retirada/restauración sin borrar hojas; permiso VIEW sin mutación; referencias retiradas conservadas en históricos. BD/API sintéticas; migración y despliegue reales todavía no acreditados.
