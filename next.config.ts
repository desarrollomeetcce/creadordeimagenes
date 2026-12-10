import type { NextConfig } from "next";
import { withWorkflow } from "workflow/next";
const config: NextConfig = {
  outputFileTracingIncludes: {
    "/*": [
      "./assets/fonts/*",
      "./node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded*",
    ],
    "/api/studio-runtime/*": [
      "./node_modules/@ffmpeg/ffmpeg/dist/esm/*.js",
      "./node_modules/@ffmpeg/core/dist/esm/*",
      "./node_modules/pdfjs-dist/legacy/build/pdf.worker.mjs",
      "./assets/fonts/DejaVuSans.ttf",
    ],
  },
  serverExternalPackages: [
    "argon2",
    "pdf-parse",
    "pdfjs-dist",
    "mammoth",
    "sharp",
  ],
  poweredByHeader: false,
  async headers() {
    return [
      {
        source: "/editor-app/sw.js",
        headers: [
          { key: "Service-Worker-Allowed", value: "/editor-app" },
          { key: "Cache-Control", value: "no-cache" },
        ],
      },
      {
        source: "/:path((?!(?:pulpo-workspace|api/pulpo/open-crm)(?:/|$)).*)",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "same-origin" },
          { key: "X-Frame-Options", value: "DENY" },
          {
            key: "Content-Security-Policy",
            value:
              "default-src 'self'; script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data: https://*.fbcdn.net https://*.fbsbx.com https://graph.facebook.com; media-src 'self' blob:; worker-src 'self' blob:; connect-src 'self' https://pulpo.agenciamagneto.org/api/workspace-menu https://huggingface.co https://*.huggingface.co https://*.hf.co; frame-ancestors 'none'; base-uri 'self'; form-action 'self'",
          },
        ],
      },
      {
        source: "/pulpo-workspace",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "same-origin" },
          { key: "Cache-Control", value: "private, no-store" },
          {
            key: "Content-Security-Policy",
            value:
              "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data: https://*.fbcdn.net https://*.fbsbx.com https://graph.facebook.com; connect-src 'self'; frame-ancestors https://pulpo.agenciamagneto.org; base-uri 'self'; form-action 'self'",
          },
        ],
      },
    ];
  },
};
export default withWorkflow(config);
