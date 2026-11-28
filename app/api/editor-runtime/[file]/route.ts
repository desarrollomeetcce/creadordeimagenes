import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import { Readable } from "node:stream";
import path from "node:path";
export const runtime = "nodejs";
const allowed = new Set([
  "ort-wasm-simd-threaded.mjs",
  "ort-wasm-simd-threaded.wasm",
  "ort-wasm-simd-threaded.jsep.mjs",
  "ort-wasm-simd-threaded.jsep.wasm",
]);
export async function GET(
  _request: Request,
  context: { params: Promise<{ file: string }> },
) {
  const { file } = await context.params;
  if (!allowed.has(file)) return new Response("Not found", { status: 404 });
  try {
    const filename = path.join(
      process.cwd(),
      "node_modules/onnxruntime-web/dist",
      file,
    );
    const metadata = await stat(filename);
    return new Response(
      Readable.toWeb(createReadStream(filename)) as ReadableStream,
      {
        headers: {
          "Content-Type": file.endsWith(".wasm")
            ? "application/wasm"
            : "text/javascript; charset=utf-8",
          "Content-Length": String(metadata.size),
          "Cache-Control": "public, max-age=3600",
          "X-Content-Type-Options": "nosniff",
        },
      },
    );
  } catch {
    return new Response("Runtime de IA no disponible.", { status: 503 });
  }
}
