import { db } from "../../../../lib/db";
import { tokenHash } from "../../../../lib/auth";
import { load } from "../../../../lib/storage";
import { videoResponse } from "../../../../lib/creative-studio/media-response";
import type { SocialMedia } from "../../../../lib/social-publishing/policy";
export const runtime = "nodejs";
export async function GET(
  req: Request,
  context: { params: Promise<{ id: string }> },
) {
  const { id } = await context.params,
    key = new URL(req.url).searchParams.get("token");
  if (!/^[0-9a-f-]{36}$/.test(id) || !key || !/^[A-Za-z0-9_-]{43}$/.test(key))
    return new Response("Not found", { status: 404 });
  const rows = await db.$queryRaw<
    SocialMedia[]
  >`SELECT m.* FROM "SocialPublicationMedia" m JOIN "SocialPublicationBatch" b ON b.id=m."batchId" WHERE m.id=${id} AND m."tokenHash"=${tokenHash(key)} AND m."expiresAt">NOW() AND b.status='READY'`;
  if (!rows[0]) return new Response("Not found", { status: 404 });
  const m = rows[0],
    bytes = await load(m.path);
  if (m.mediaType === "VIDEO")
    return videoResponse(bytes, m.mime, req.headers.get("range"), m.id);
  return new Response(new Uint8Array(bytes), {
    headers: {
      "Content-Type": m.mime,
      "Content-Length": String(bytes.length),
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "no-referrer",
    },
  });
}
