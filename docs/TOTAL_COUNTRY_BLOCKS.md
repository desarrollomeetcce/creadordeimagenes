## 04/12/2026 · Seguimiento de ventas omitidas y acceso en otra pestaña

Se reprodujo un faltante aun después de sincronizar:1venta en una fila PEN y2ventas en otra fila del mismo país/día cuya moneda de presentación está vacía. La fuente muestra ambas filas, pero Totales creaba un bloque sin moneda y el filtro PEN dejaba fuera las2ventas.

Las cantidades sin moneda se incluyen ahora en el bloque predeterminado de la hoja. Si la hoja no tiene moneda predeterminada, se usa la única moneda explícita existente en ese mismo país; varias monedas sin predeterminado conservan la ambigüedad. No se juntan monedas explícitas ni se modifica la moneda almacenada. El dinero sin moneda/tasa sigue pendiente. Un metadato por grupo y tooltip de V permiten identificar filas sin moneda; al combinar períodos paginados se conserva el máximo de filas, no se suman copias.

La prueba de navegador usa ayer en Lima con1+2ventas, fuente histórica1 y sincronización al total3, F5 y actualización. Es un caso de código comprobado con datos sintéticos; no confirma la configuración ni todos los registros de Paraguay del usuario.

El menú contextual de las pestañas incorpora «Abrir en una nueva pestaña». El enlace guarda el ID real y tipo de hoja en la URL; la ventana nueva valida catálogo y permisos y abre esa hoja, con prioridad sobre la ubicación que tenía guardada. La original conserva su ubicación. Enlaces nativos seguros, teclado y menú ajustado al espacio; sin mutaciones financieras o Meta.

## 04/12/2026 · Fuente por país, sincronización y eliminación de bloques

Cada bloque identifica país, moneda y nombre de hoja de origen. Si hay dos bloques Honduras de hojas distintas, ya se pueden distinguir; no se deduce el país por el nombre ni se reasignan datos de Meta.

«Sincronizar» abre un selector de hojas autorizadas. Lee la hoja completa del período con el lector paginado existente y usa únicamente su país exacto para el bloque; conserva sus diferentes monedas. Rechaza una hoja que no contenga ese país. La elección se guarda como preferencia del usuario y pestaña de Totales, mediante país→ID real de hoja. Las demás fuentes y países siguen iguales. Se puede restablecer «Mostrar todas las fuentes de este país». Una fuente retirada o no cargada no oculta por sí sola los demás países.

La lectura sincronizada prioriza V actual de la hoja para ese país: si un snapshot histórico dice1 y los diplomados suman3, muestra3 y recalcula efectividad/CAC/estado con las mismas fórmulas diarias. Se conserva el snapshot; si no hay V de hoja se usa como respaldo.0 y N.A. explícitos no se reemplazan. Sin elección explícita, la política histórica previa permanece, porque algunas importaciones contienen ventas totales válidas que no están desglosadas por diplomado o vendedor. La opción de lectura `sourceCountries` valida ISO exactos y conserva permisos/contexto; no escribe nada. La política se transmite al detalle y al cambiar período/actualizar/F5.

«Eliminar» junto al bloque pide confirmación con país/moneda/hoja y quita todo su grupo de columnas de la vista personal. Cancelar no cambia nada. «Restaurar bloques» recupera los quitados. No borra hoja de origen, cifras, importaciones, inventario ni vínculos Meta. Las preferencias son por usuario/lista y no configuran otras personas.

Una sincronización de una hoja ya visible solo renueva esa hoja, espera guardados locales e invalida lecturas antiguas; no consulta por celda/diplomado ni dispara Graph, IA o sincronización remota Meta. El refresco30s existente conserva las fuentes elegidas. Los bloques eliminados no entran en la suma de los filtros visibles. Sin migraciones ni dependencias nuevas.

QA:407 pruebas generales,27 de integración de Totales/importaciones/permisos, tipos/build y navegador de producción con sesión/API/PostgreSQL sintéticos reales. Caso Paraguay1histórico→3fuente, Honduras de origen correcto, México intacto, rechazo de fuente sin país, F5/actualización, cancelar/eliminar/restaurar. Sin escrituras HTTP ni Meta/IA reales. No acredita datos o despliegue productivos.

# Países en Totales de Ventas

El encabezado Argentina corresponde a una hoja fuente. Su informe podía incluir también grupos configurados de México y Paraguay sin ningún dato. La vista Todos mostraba esos grupos vacíos junto a AR, haciendo parecer que pertenecían a Argentina.

En Todos, una fuente con países que contienen datos en la moneda visible omite sus grupos confirmados vacíos (`hasData=false`) si tampoco tienen valores ni ediciones manuales. No se deduce el país por el nombre de la hoja ni se mueve, borra o combina ninguna cifra. Bolivia y los demás grupos con registros se conservan. Un cero es un dato; N.A. explícito y metadatos desconocidos tampoco se eliminan. La selección explícita de país conserva su plantilla editable, y una moneda sin registros mantiene sus propias plantillas.

Solo cambia la selección de columnas en el navegador; la API, permisos, cálculos y registros quedan intactos. La reducción de bloques actualiza también colgroup, encabezados, celdas y enlaces de detalle mediante el modelo existente.

Verificado el19/11/2026 con381 pruebas y compilación. Chromium muestra AR y BO en Todos con encabezados de8columnas cada uno; permite seleccionar MX y al volver a Todos retira MX/PY vacíos. Cero escrituras o errores del navegador. Los informes de la prueba son sintéticos: no prueban la configuración de la cuenta productiva ni el despliegue del VPS.
