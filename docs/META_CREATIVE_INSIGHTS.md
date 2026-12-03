## 03/12/2026 · Vista retirada por falta de disponibilidad confirmada

Por indicación del usuario se retiran de Meta Ads la columna, los indicadores y todas las consultas automáticas de creatividad en Campañas, Conjuntos y Anuncios. Se recuperan las proporciones anteriores de la tabla y la columna «Evaluación · estado» de CAC, con su evaluación independiente de 14 días. No se sustituye CAC por creatividad ni se deduce fatiga de la falta de datos.

El servicio y componente de creatividad quedan disponibles en código, sin conexión a la vista principal. El diseño descrito más abajo es histórico y ya no representa la interfaz activa. Un enlace Pro o lista de espera no confirma acceso a campos de la API; no se solicitan permisos ni suscripciones adicionales para esta corrección.

Regresión en navegador de producción con sesión/API/DB sintéticas: CAC visible en 1440px, navegación por los tres niveles y tarjetas, cero consultas de creatividad y cero escrituras. Miniaturas, ampliación y evaluación predeterminada de 14 días verificadas por separado. No acredita despliegue productivo.

# Creatividad en Meta Ads

Columna compacta de185px en la vista de tabla, con diversidad e Insights en una línea. Se añade espacio horizontal y se conservan las proporciones anteriores de colgroup para no estrechar las cifras ni aumentar las filas. Cabecera fija y cuerpo usan las mismas columnas. Las tarjetas aprovechan la línea del tipo de objeto. El detalle usa diálogo nativo top-layer, cierre visible/Escape/foco y formato adaptable a móvil; el análisis extenso se dibuja solo al abrirlo.

Alta=verde, Media=ámbar, Baja=rosado, exclusivamente según creative_diversity_label de Meta. Ausencia/desconocido=gris, error=Revisar. No se inventan umbrales para creative_diversity_score, no se sustituye por CAC y vacío no equivale a diversidad baja. Insights N cuenta los bloques de diagnóstico devueltos, no N recomendaciones. Los conjuntos muestran sus datos; los anuncios muestran los de su conjunto claramente identificado. En campañas, la columna resume cuántos conjuntos fueron consultados y cuántos de ellos tienen etiqueta LOW. El detalle muestra nombre, etiqueta, fecha y diagnósticos de cada conjunto; no inventa una nota global de campaña. El resumen usa vínculos importados y lo indica; actualizar la importación recupera cambios de estructura.

## Fuente y permisos

POST /api/meta-ads/creative-insights es exclusivamente una lectura remota, máximo25 objetos de una sola cuenta por solicitud. Valida usuario/cuenta/objetos importados antes de consultar. Para campañas expande sus conjuntos importados dentro de esa cuenta con consultas indexadas y un máximo250 por solicitud, los consulta en lotes25 y cuenta todos los vinculados para señalar una lectura parcial; los restantes se pueden consultar filtrando la campaña en Conjuntos. No escanea diarios financieros ni descubre todo el catálogo remoto en cada carga. Usa la conexión verificada API existente, bearer y appsecret_proof cuando corresponde, límite de bytes, versión configurada y cuota compartida/pausas. No se habilitan cuentas ni se publican/modifican anuncios. FinancialActor no accede por esta vía.

Consulta act_ACCOUNT/insights a nivel adset, filtro estricto de conjuntos y últimos14días inclusivos en la zona horaria de la cuenta. El catálogo de campos del conector oficial de Meta confirmó creative_diversity_label y creative_diversity_data a nivel adset, y creative_fatigued_ads a nivel ad_account. Ninguno admite time_increment ni breakdowns: no se envían. Fatiga se consulta por separado a nivel account, una vez por cuenta/página, y el diálogo la identifica expresamente como diagnóstico de toda la cuenta. No se atribuye a un anuncio concreto. creative_fatigue_summary se solicita opcionalmente a nivel cuenta conforme al SDK; si Meta lo rechaza explícitamente se retira sin perder el campo de fatiga confirmado. creative_diversity_score se lee solo en el respaldo del nodo AdSet cuando está disponible; su presencia en el SDK no equivale a disponibilidad del conector. Si la diversidad falta en Insights, consulta los campos de diversidad del propio AdSet mediante un lote Graph de GETs, incluso sin entrega en el período; ese dato puede ser actual y no histórico. No convierte la puntuación a porcentaje ni presupone la estructura interna de los bloques de diagnóstico. Solo conserva campos creativos permitidos con texto inerte/estructura acotada, redacción de credenciales, sin iframes o HTML remoto.

Solo se retira/reintenta un campo cuando Meta lo identifica expresamente como incompatible (código100). Permisos, cuotas, desconexión y otros fallos no provocan reintentos ciegos. Errores y campos ausentes quedan visibles con detalle, hora/período y actualización explícita. Se comprueban de nuevo cuenta y revisión de conexión tras recibir la respuesta; una revocación impide devolver resultados. No se guardan nuevos snapshots en DB, permisos ni respuestas financieras en memoria compartida. El diagnóstico de cuenta viaja una sola vez por respuesta; el cliente comparte esa observación entre sus filas sin duplicar consultas ni confundir ámbitos.

ads_read es el permiso normal de lectura de Ads Insights. El OAuth actual ya lo solicita; no se añade un scope inventado de diversidad ni permisos de Messenger/webhooks. La concesión real del token, acceso del usuario a la cuenta, nivel de acceso de la app y disponibilidad de campos deben comprobarse en Meta. Cuentas de otros negocios pueden requerir acceso avanzado/revisión. No se afirma que disponer del scope garantice acceso a toda función experimental.

## Rendimiento

Cola independiente del dashboard: al cargar la página visible, agrupa por cuenta y deduplica por conjunto, comparte observación entre sus anuncios y procesa lotes acotados secuencialmente. Cambios de orden/seenAt/estado sin cambiar IDs/vínculos no vuelven a consultar creatividad. Cambiar ámbito cancela la espera y descarta respuestas antiguas. No hay polling creativo, IA ni consultas por hover. Actualizar desde Meta es una acción manual independiente; no invalida los agregados financieros existentes.

La galería completa de inspiración/Creative Insights de Ads Creative Studio no se ha confirmado como API pública íntegra. El diálogo presenta los diagnósticos realmente devueltos por estos campos y un enlace a Ads Creative Studio para sus ejemplos; no disfraza sugerencias locales como oficiales.

Fuentes oficiales consultadas03/12/2026:

- [AdSet y campos de diversidad](https://github.com/meta/facebook-python-business-sdk/blob/main/facebook_business/adobjects/adset.py).
- [Ads Insights y campos creativos](https://github.com/meta/facebook-python-business-sdk/blob/main/facebook_business/adobjects/adsinsights.py).
- [Ads Creative Studio](https://www.facebook.com/business/tools/ads-creative-studio).
- [Marketing API: requisitos de acceso](https://www.postman.com/meta/facebook-marketing-api/collection/0zr4mes/facebook-marketing-api-mapi).

Comprobación directa03/12 con META ADS Y CAMPAÑAS: el catálogo confirmó etiquetas HIGH/MEDIUM/LOW, los niveles y la incompatibilidad con time_increment; no resolvió score ni fatigue_summary, por lo que no se presupone su disponibilidad en esa vía. Una consulta real acotada a dos conjuntos y otra a una cuenta devolvieron identidad, pero omitieron los indicadores solicitados. Esto no confirma que el token/vía de la aplicación vaya a devolverlos; no se fabrica una puntuación para rellenar la columna.

Pruebas con cuentas/sesiones/base sintéticas y transporte Meta doblado: verifican la implementación, no valores ni disponibilidad de una cuenta productiva. Sin acceso a credenciales del VPS, no se confirma despliegue ni datos reales de Meta.
