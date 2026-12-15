import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import type { Actor } from "../creative-studio/service";
import {
  publicationRequest,
  publicationContext,
  listPublications,
  preparePublications,
  changePublication,
} from "./service";
import { publishingWhatsapp } from "./whatsapp";
import { metaId } from "./policy";
import { publishingTargets } from "./graph";
import { publicationQuotaResponse } from "./quota-response";
import { AppError } from "../errors";
export async function socialPublishingRoutes(
  req: NextRequest,
  parts: string[],
  actor: Actor,
  body: () => Promise<unknown>,
) {
  const send = (v: unknown, status = 200) =>
    NextResponse.json(v, { status, headers: { "Cache-Control": "no-store" } });
  try {
    if (parts.length === 2 && parts[1] === "context" && req.method === "GET")
      return send(await publicationContext(actor));
    if (parts.length === 3 && parts[1] === "targets" && req.method === "GET")
      return send(
        await publishingTargets(
          actor,
          z.string().min(1).max(100).parse(parts[2]),
        ),
      );
    if (parts.length === 3 && parts[1] === "whatsapp" && req.method === "GET")
      return send(
        await publishingWhatsapp(
          actor,
          z.string().min(1).max(100).parse(parts[2]),
          metaId.parse(req.nextUrl.searchParams.get("pageId")),
        ),
      );
    if (parts.length === 3 && parts[1] === "requests" && req.method === "GET")
      return send(await publicationRequest(actor, z.uuid().parse(parts[2])));
    if (parts.length === 1 && req.method === "GET")
      return send(
        await listPublications(
          actor,
          z
            .string()
            .min(1)
            .max(100)
            .parse(req.nextUrl.searchParams.get("categoryId")),
        ),
      );
    if (parts.length === 1 && req.method === "POST")
      return send(await preparePublications(actor, await body()), 201);
    if (parts.length === 2 && req.method === "PATCH")
      return send(await changePublication(actor, parts[1], await body()));
    throw new AppError("Ruta de publicaciones no encontrada.", 404);
  } catch (error) {
    const wait = publicationQuotaResponse(error);
    if (!wait) throw error;
    const { retryAfter, ...value } = wait;
    return NextResponse.json(value, {
      status: 429,
      headers: {
        "Cache-Control": "no-store",
        "Retry-After": String(retryAfter),
      },
    });
  }
}
