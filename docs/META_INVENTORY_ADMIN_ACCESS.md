# Sincronización de inventario para superadministradores

## Corrección · 2 de diciembre de 2026

El selector y el guardado de inventario utilizaban exclusivamente la edición global de Meta Ads. Los permisos compartidos de Inventario no eran reconocidos en ese flujo; además, un fallo al cargar las opciones dejaba listas vacías sin un aviso dentro del formulario.

La vinculación interna tiene ahora una capacidad separada, `canAssignInventory`:

- OWNER y cualquier persona con EDIT vigente de Meta Ads conservan su acceso existente, incluido SUPERADMIN.
- Un SUPERADMIN aprobado con edición efectiva de Inventario puede vincular los diplomados de sus listas autorizadas, seleccionar país, asesor y moneda y completar la sincronización interna. Se respetan la herencia de listas existente y los permisos actuales; no se escribe ningún grant ni se cambia el rol.
- VIEW de Inventario, un rol ordinario sin EDIT de Meta, permisos revocados o una cuenta suspendida no permiten escribir.

Esto no concede acceso a conexiones, tokens, publicación, activación/pausa ni sincronización con Graph. Los objetos de campañas siguen limitados por el acceso actual a las cuentas publicitarias. La sincronización desde Inventario puede guardar el contexto sin seleccionar campañas, conforme al flujo existente.

## Ámbito y revalidación

`lib/meta-ads/inventory-link-access.ts` comprueba el usuario y los permisos reales en servidor. Para la autorización limitada, las tablas proceden de vínculos existentes, configuración de hojas del inventario o un permiso explícito de edición de la tabla. Los catálogos/listas/aliases se filtran por ese ámbito; se conserva el directorio mínimo de asesores activos que ya utiliza Inventario. No se expone información financiera adicional de los asesores.

Contexto y selección validan tanto la lista de origen como la tabla de destino. El guardado revalida bajo el bloqueo884411 antes de materializar; comprueba también los vínculos previos para evitar retirar un objeto de una lista ajena. Una selección cruzada revierte la transacción completa. Se mantienen revisiones, deduplicación, moneda existente, historial de responsables y tratamiento de conflictos. Las comprobaciones del asesor inicial usan la misma autorización limitada y vuelven a validar el alias.

La excepción al rechazo de escrituras de un lector de Meta se limita a los dos PATCH de vinculación interna (`objects/alias` y `objects/:id/alias`) y ambos exigen esa capacidad. Todos los demás permisos publicitarios conservan su validación original. Compartir Inventario no se convierte en compartir Meta Ads.

## Formulario y validación

La carga de opciones utiliza la capacidad efectiva, también en selección masiva. Al abrir se actualizan listas, tablas, catálogo y asesores; no hay consultas a IA ni Graph. Carga y error aparecen dentro del formulario, con Reintentar opciones de inventario. El guardado queda bloqueado ante carga incompleta o fallida; la API sigue siendo la autoridad ante permisos obsoletos.

Validación:394 pruebas generales;44 comprobaciones en los cinco recorridos de integración de asignación, contexto, acceso de superadministrador y accesos compartidos. PostgreSQL local con datos sintéticos, sin llamadas a proveedores. TypeScript y build de producción correctos. `tests/browser/meta-inventory-admin.ts` verifica sesión real SUPERADMIN y APIs reales: permisos de lista EDIT con Meta VIEW, fallo503 simulado/reintento, selección de lista/tabla/diplomado/país/asesor/moneda y PATCH200 que conserva el estado ACTIVE. Sin errores de página y una sola escritura, la vinculación solicitada. No acredita despliegue ni modificación de permisos de cuentas productivas. Sin migraciones ni variables nuevas.

## Selector de asesor: seguimiento 04/12

El popover principal ignora eventos toggle originados en los selectores anidados de asesor/moneda. Abrir esos selectores no vuelve a consultar ni reinicia el borrador del formulario. Un contexto guardado cuyo país/tabla no coincide muestra error recuperable, en vez de dejar el campo cargando indefinidamente. OWNER y un editor con permisos compartidos de Meta Ads, Inventario, tabla y Asesores mantienen las capacidades existentes; no se añaden roles ni se omiten comprobaciones de servidor.

`tests/browser/country-advisor-sync.ts` comprueba ambos perfiles con sesiones reales sintéticas y confirma la selección y guardado sin reinicio ni consulta adicional del catálogo. La corrección explícita de país se documenta en FINANCIAL_COUNTRY_SYNC.md.

La consulta de categorías desde Ventas identifica el documento de Inventario seleccionado (`TAB:<listId>`), en lugar de enviar el ámbito de la tabla de Ventas a una ruta de otra lista. El servidor vuelve a validar el acceso vigente a esa lista; no se amplían grants ni se acepta un documento por confianza del cliente. La prueba de navegador exige también cero respuestas HTTP de error.
