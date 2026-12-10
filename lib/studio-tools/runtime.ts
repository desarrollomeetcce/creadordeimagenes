/** Exact public runtime assets. No user paths, documents or remote proxies. */
export const runtimeAssets: Record<string, { path: string; mime: string }> = {
  "ffmpeg/worker.js": {
    path: "node_modules/@ffmpeg/ffmpeg/dist/esm/worker.js",
    mime: "text/javascript",
  },
  "ffmpeg/const.js": {
    path: "node_modules/@ffmpeg/ffmpeg/dist/esm/const.js",
    mime: "text/javascript",
  },
  "ffmpeg/errors.js": {
    path: "node_modules/@ffmpeg/ffmpeg/dist/esm/errors.js",
    mime: "text/javascript",
  },
  "ffmpeg/ffmpeg-core.js": {
    path: "node_modules/@ffmpeg/core/dist/esm/ffmpeg-core.js",
    mime: "text/javascript",
  },
  "ffmpeg/ffmpeg-core.wasm": {
    path: "node_modules/@ffmpeg/core/dist/esm/ffmpeg-core.wasm",
    mime: "application/wasm",
  },
  "pdf.worker.mjs": {
    path: "node_modules/pdfjs-dist/legacy/build/pdf.worker.mjs",
    mime: "text/javascript",
  },
  "DejaVuSans.ttf": { path: "assets/fonts/DejaVuSans.ttf", mime: "font/ttf" },
};
