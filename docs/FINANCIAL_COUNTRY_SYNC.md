# Corrección explícita de país en Ventas

Al editar el país de una fila, la identidad canónica conserva ventas, moneda, asesor e historial. La corrección ahora lleva el estado local activo/inactivo y los controles de Inventario (tareas, responsables, origen Meta) al país elegido. Actualiza también `MetaAdObject.aliasCountry`, la asociación interna que muestra Meta Ads. Se ejecuta dentro de la transacción autorizada existente y el bloqueo 884411, con las mismas revisiones y comprobaciones de documento.

No modifica `status`, `effectiveStatus`, segmentación, presupuesto, IDs ni hechos publicitarios. No llama a Graph ni activa o pausa campañas reales. La antigua identidad queda oculta/inactiva localmente sin borrar sus hechos históricos. Las observaciones de estado anteriores a la corrección no pueden desactivar el destino recién corregido.

Si ya hay estado local del país de destino, se conserva su historial y el estado actual sigue al origen. Una fila de origen vacía puede reutilizar la fila histórica de destino mediante la regla anterior, conservando las ventas de esa fila. Dos filas con datos incompatibles siguen dando 409 y toda la transacción se revierte. Cambiar solo moneda no reasigna países. El cambio de país de toda la hoja usa el mismo mecanismo, conserva estados individuales y rechaza combinaciones ambiguas de un mismo diplomado.

El marcador `correctedFromCountry` permite mostrar en Inventario el país expresamente corregido, incluso si la hoja conserva su nombre o país lógico anterior. No renombra la hoja ni convierte otros cruces históricos en correcciones válidas. La configuración no relacionada y los historiales de eventos se conservan. Las lecturas se agrupan; no se agrega una consulta remota por fila ni una reparación automática de datos existentes.

Prueba de integración: `tests/financial-country-sync.integration.test.ts`. Prueba con sesión/API/base de datos reales sintéticas y navegador local: `tests/browser/country-advisor-sync.ts`. No acreditan el estado actual de campañas o filas productivas.
