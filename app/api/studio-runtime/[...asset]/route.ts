import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import { Readable } from "node:stream";
import path from "node:path";
import { runtimeAssets } from "../../../../lib/studio-tools/runtime";
export const runtime = "nodejs";
export async function GET(
  _request: Request,
  context: { params: Promise<{ asset: string[] }> },
) {
  const { asset } = await context.params;
  const key = asset.slice(1).join("/");
  const entry =
    asset[0] === "tools-1" && Object.hasOwn(runtimeAssets, key)
      ? runtimeAssets[key]
      : undefined;
  if (!entry) return new Response("Not found", { status: 404 });
  try {
    const filename = path.join(process.cwd(), entry.path),
      info = await stat(filename);
    return new Response(
      Readable.toWeb(createReadStream(filename)) as ReadableStream,
      {
        headers: {
          "Content-Type": entry.mime,
          "Content-Length": String(info.size),
          "Cache-Control": "public, max-age=86400",
          "X-Content-Type-Options": "nosniff",
        },
      },
    );
  } catch {
    return new Response(
      "Herramienta no disponible. Reinstala las dependencias y reconstruye el servidor.",
      { status: 503 },
    );
  }
}
