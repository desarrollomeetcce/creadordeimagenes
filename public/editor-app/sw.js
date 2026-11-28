/* No cache of private HTML, sessions, APIs or user media. Only the editor scope is controlled. */
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', event => event.waitUntil(self.clients.claim()));
self.addEventListener('fetch', event => {
  if (event.request.mode !== 'navigate') return;
  event.respondWith(fetch(event.request).catch(() => new Response('<!doctype html><html lang="es"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Pulpo Studio · Sin conexión</title><body style="background:#15141d;color:#e4f7ef;font:16px system-ui;padding:10vw"><h1>Volvemos en un momento</h1><p>Conecta tu equipo a internet y vuelve a abrir Pulpo Studio. Los proyectos que guardaste siguen en este navegador.</p><a style="color:#c5a7ff" href="/editor-app">Volver a intentar</a></body></html>', { status: 503, headers: { 'Content-Type': 'text/html;charset=utf-8', 'Cache-Control': 'no-store', 'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'" } })));
});
