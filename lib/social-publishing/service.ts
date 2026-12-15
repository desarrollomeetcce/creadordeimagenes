import { facebookPublicationPermalink } from "./facebook-post";
import { randomUUID, randomBytes, createHash } from "node:crypto";
import sharp from "sharp";
import { db } from "../db";
import { demand, AppError } from "../errors";
import { resourceAccess, rateLimit, tokenHash } from "../auth";
import { studioAccess, type Actor } from "../creative-studio/service";
import { metaEditorOnly } from "../meta-ads/workspace-access";
import { store, storeVideo, load, remove } from "../storage";
import { encryptKey } from "../crypto";
import { recordActivity } from "../activity";
import {
  scheduleSchema,
  validateSchedule,
  publicationScheduleTimes,
  publicationCaptions,
  publicationDestinations,
  type SocialAuthorization,
  type SocialMedia,
  type SocialPost,
} from "./policy";
import { metaQuotaScope } from "../meta-ads/quota";
import { socialAccess } from "./authorization";
import { socialGraph } from "./graph";
import { verifyPageWhatsappLink } from "./whatsapp";
export async function publicationContext(actor: Actor) {
  studioAccess(actor);
  await metaEditorOnly(actor);
  const connections = await db.metaConnection.findMany({
    where: {
      transport: "API",
      disconnectedAt: null,
      encryptedAppSecret: { not: null },
    },
    select: {
      id: true,
      name: true,
      revision: true,
      appId: true,
      loginConfigId: true,
    },
  });
  const authorizations = await db.$queryRaw<
    SocialAuthorization[]
  >`SELECT id,"connectionId","connectionRevision",revision,scopes,"expiresAt","metaUserId" FROM "SocialMetaAuthorization" WHERE "actorId"=${actor.id}`;
  const quotaScopes = new Map(
    authorizations.flatMap((a) => {
      const c = connections.find((c) => c.id === a.connectionId);
      return c && a.metaUserId
        ? [
            [
              a.id,
              metaQuotaScope({ appId: c.appId, metaUserId: a.metaUserId }, ""),
            ] as const,
          ]
        : [];
    }),
  );
  const quotas = quotaScopes.size
    ? await db.metaApiQuota.findMany({
        where: { scope: { in: [...new Set(quotaScopes.values())] } },
        select: { scope: true, blockedUntil: true },
      })
    : [];
  const pauses = new Map(quotas.map((q) => [q.scope, q.blockedUntil]));
  const quotaDeadline = (a: SocialAuthorization) => {
    const scope = quotaScopes.get(a.id);
    if (!scope) return undefined;
    const until = pauses.get(scope);
    return until && until.valueOf() > Date.now() ? until.toISOString() : null;
  };
  return {
    connections: connections.map(({ loginConfigId, ...c }) => ({
      ...c,
      usesLoginConfiguration: !!loginConfigId,
    })),
    authorizations: authorizations.map((a) => ({
      id: a.id,
      connectionId: a.connectionId,
      revision: a.revision,
      quotaBlockedUntil: quotaDeadline(a),
      valid:
        connections.some(
          (c) => c.id === a.connectionId && c.revision === a.connectionRevision,
        ) &&
        (!a.expiresAt || a.expiresAt > new Date()),
      instagram: a.scopes.includes("instagram_content_publish"),
      comments: a.scopes.includes("instagram_manage_comments"),
    })),
  };
}
export async function listPublications(actor: Actor, categoryId: string) {
  studioAccess(actor);
  await metaEditorOnly(actor);
  await resourceAccess(actor, "category", categoryId, "EDIT");
  const rows = await db.$queryRaw<
    any[]
  >`SELECT p.id,p.platform,p."pageId",p."actorId"=${actor.id} AS "canCheckWhatsapp",p."scheduledAt",p."nextAttemptAt",p.status,p.revision,p."remoteId",p.permalink,p.error,p.caption,p."createdAt",b.config->'pageNames'->>p."pageId" AS "pageName",p.steps->>'publicationConfirmedAt' AS "publicationConfirmedAt",p.steps->>'whatsappStatus' AS "whatsappStatus",p.steps->'whatsappRequest' AS "whatsappRequest",p.steps->'whatsappDiagnostic' AS "whatsappDiagnostic",p.steps->>'whatsappLinkedNumber' AS "whatsappLinkedNumber",p.steps->>'whatsappNumberSource' AS "whatsappNumberSource",(b.config->>'nativeWhatsapp') IS NOT NULL AND p.platform='FACEBOOK' AS "whatsappRequested" FROM "SocialPublication" p JOIN "SocialPublicationBatch" b ON b.id=p."batchId" WHERE b."categoryId"=${categoryId} AND (p."actorId"=${actor.id} OR ${actor.role}='OWNER') ORDER BY p."createdAt" DESC,p.id DESC LIMIT 300`;
  return rows.map((p) => ({
    ...p,
    permalink:
      p.platform === "FACEBOOK"
        ? facebookPublicationPermalink(
            p.pageId,
            p.remoteId ?? "",
            p.permalink,
            p.whatsappRequested,
          )
        : p.permalink,
  }));
}
export async function publicationRequest(actor: Actor, requestId: string) {
  studioAccess(actor);
  await metaEditorOnly(actor);
  const rows = await db.$queryRaw<
    { id: string; categoryId: string; status: string }[]
  >`SELECT id,"categoryId",status FROM "SocialPublicationBatch" WHERE "requestId"=${requestId} AND "actorId"=${actor.id}`;
  demand(
    rows[0],
    "Solicitud no encontrada; espera antes de preparar otra programación.",
    404,
  );
  await resourceAccess(actor, "category", rows[0].categoryId, "EDIT");
  return { id: rows[0].id, status: rows[0].status };
}
export async function preparePublications(actor: Actor, input: unknown) {
  studioAccess(actor);
  await metaEditorOnly(actor);
  const b = scheduleSchema.parse(input);
  let caption: string, times: string[], captions: string[];
  const requestedAt = Date.now();
  try {
    caption = validateSchedule(b, requestedAt);
    times = publicationScheduleTimes(b, requestedAt);
    captions = publicationCaptions(b);
  } catch (e) {
    throw new AppError((e as Error).message, 400);
  }
  if (b.platforms.includes("INSTAGRAM")) {
    let origin: URL;
    try {
      origin = new URL(process.env.APP_ORIGIN ?? "");
    } catch {
      throw new AppError(
        "Instagram necesita APP_ORIGIN con un dominio HTTPS público.",
        409,
      );
    }
    demand(
      origin.protocol === "https:" &&
        !origin.username &&
        !origin.password &&
        !origin.search &&
        !origin.hash &&
        origin.pathname === "/",
      "Instagram necesita APP_ORIGIN con un dominio HTTPS público.",
      409,
    );
  }
  await resourceAccess(actor, "category", b.categoryId, "EDIT");
  await rateLimit("social:prepare:" + actor.id, 20);
  const hash = createHash("sha256")
    .update(JSON.stringify({ ...b, caption }))
    .digest("hex");
  const batchId = randomUUID();
  const reserved = await db.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(445109)`;
    const existing = await tx.$queryRaw<
      any[]
    >`SELECT id,"actorId","requestHash",status FROM "SocialPublicationBatch" WHERE "requestId"=${b.requestId}`;
    if (existing[0]) {
      demand(
        existing[0].actorId === actor.id && existing[0].requestHash === hash,
        "La solicitud ya existe con otros datos.",
        409,
      );
      return existing[0];
    }
    await tx.$executeRaw`INSERT INTO "SocialPublicationBatch" (id,"actorId","categoryId","requestId","requestHash","authorizationId",config) VALUES (${batchId},${actor.id},${b.categoryId},${b.requestId},${hash},${b.authorizationId},${JSON.stringify(b)}::jsonb)`;
    return null;
  });
  if (reserved)
    return { id: reserved.id, status: reserved.status, reused: true };
  const paths: string[] = [];
  try {
    const destinations = publicationDestinations(b),
      g = await socialGraph(actor, b.authorizationId),
      pages = await g.pages(destinations.length === 1 ? b.pageId : undefined);
    const pageNames: Record<string, string> = {};
    for (const destination of destinations) {
      const page = pages.find((p) => String(p.id) === destination.pageId);
      demand(
        page,
        `Esta página no está autorizada para crear contenido: ${destination.pageId}.`,
        403,
      );
      if (b.whatsapp) await verifyPageWhatsappLink(g, page, b.whatsapp);
      pageNames[destination.pageId] = String(
        page.name ?? destination.pageId,
      ).slice(0, 200);
      if (b.platforms.includes("INSTAGRAM"))
        demand(
          String(page.instagram_business_account?.id) ===
            destination.instagramId &&
            g.auth.scopes.includes("instagram_content_publish"),
          `Instagram no está autorizado para la página ${destination.pageId}.`,
          403,
        );
    }
    if (b.disableInstagramComments)
      demand(
        g.auth.scopes.includes("instagram_manage_comments"),
        "Autoriza instagram_manage_comments antes de solicitar bloqueo de comentarios.",
        403,
      );
    const vs = await db.variation.findMany({
      where: {
        id: { in: b.variationIds },
        deletedAt: null,
        expired: false,
        OR: [{ permanent: true }, { expiresAt: { gt: new Date() } }],
      },
      include: {
        subproduct: { select: { categoryId: true } },
        job: { select: { status: true } },
      },
    });
    demand(
      vs.length === b.variationIds.length &&
        vs.every(
          (v) =>
            v.subproduct?.categoryId === b.categoryId &&
            v.job.status === "COMPLETED",
        ),
      "Un recurso no está disponible o pertenece a otro proyecto.",
      409,
    );
    if (b.nativeWhatsapp)
      demand(
        vs.every((v) => v.mediaType === "IMAGE"),
        "El botón de WhatsApp de esta versión admite imágenes o álbumes de Facebook. Quita los videos o elige publicación sin botón.",
        400,
      );
    if (b.mode === "CAROUSEL")
      demand(
        vs.every((v) => v.mediaType === "IMAGE"),
        "El carrusel de esta integración usa imágenes. Programa los videos individualmente.",
      );
    for (const v of vs)
      await resourceAccess(actor, "subproduct", v.subproductId!, "EDIT");
    const expiresAt = new Date(
        Math.max(...times.map(Date.parse)) + 2 * 86400000,
      ),
      media: SocialMedia[] = [];
    for (const sourceId of b.variationIds) {
      const v = vs.find((v) => v.id === sourceId)!;
      let bytes = await load(v.path),
        mime = v.mime;
      if (v.mediaType !== "VIDEO") {
        const meta = await sharp(bytes).metadata(),
          ratio = (meta.width ?? 1) / (meta.height ?? 1);
        const size =
          ratio < 0.8
            ? { width: 1080, height: 1350 }
            : ratio > 1.91
              ? { width: 1080, height: 566 }
              : { width: 1080, height: Math.round(1080 / ratio) };
        bytes = await sharp(bytes)
          .rotate()
          .resize({
            ...size,
            fit: "contain",
            background: "#ffffff",
            withoutEnlargement: false,
          })
          .flatten({ background: "#ffffff" })
          .jpeg({ quality: 90 })
          .toBuffer();
        mime = "image/jpeg";
      }
      const path =
        v.mediaType === "VIDEO" ? await storeVideo(bytes) : await store(bytes);
      paths.push(path);
      const id = randomUUID(),
        key = randomBytes(32).toString("base64url");
      media.push({
        id,
        batchId,
        sourceId,
        path,
        mime,
        mediaType: v.mediaType,
        size: bytes.length,
        expiresAt,
        tokenHash: tokenHash(key),
        encryptedToken: encryptKey(key, "social-media:" + id),
      });
    }
    await resourceAccess(actor, "category", b.categoryId, "EDIT");
    await socialAccess(actor, b.authorizationId);
    await db.$transaction(
      async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(445109)`;
        for (const m of media)
          await tx.$executeRaw`INSERT INTO "SocialPublicationMedia" (id,"batchId","sourceId",path,mime,"mediaType",size,"tokenHash","encryptedToken","expiresAt") VALUES (${m.id},${batchId},${m.sourceId},${m.path},${m.mime},${m.mediaType},${m.size},${m.tokenHash},${m.encryptedToken},${m.expiresAt})`;
        const groups =
          b.mode === "CAROUSEL"
            ? [media.map((m) => m.id)]
            : media.map((m) => [m.id]);
        for (let i = 0; i < groups.length; i++)
          for (const destination of destinations)
            for (const platform of b.platforms) {
              const id = randomUUID(),
                time = new Date(times[i]);
              await tx.$executeRaw`INSERT INTO "SocialPublication" (id,"batchId","actorId",platform,"pageId","instagramId",caption,"mediaIds","commentsDisabled","authorizationRevision","scheduledAt","nextAttemptAt") VALUES (${id},${batchId},${actor.id},${platform},${destination.pageId},${destination.instagramId ?? null},${captions[i]},${JSON.stringify(groups[i])}::jsonb,${platform === "INSTAGRAM" && b.disableInstagramComments},${g.auth.revision},${time},${time})`;
            }
        await tx.$executeRaw`UPDATE "SocialPublicationBatch" SET status='READY',config=${JSON.stringify({ ...b, pageNames })}::jsonb,"updatedAt"=NOW() WHERE id=${batchId} AND status='PREPARING'`;
        await recordActivity(tx, {
          data: {
            actorId: actor.id,
            action: "PUBLICACIONES_PROGRAMADAS",
            resourceId: batchId,
            detail: {
              categoryId: b.categoryId,
              count: groups.length * b.platforms.length * destinations.length,
              pageIds: destinations.map((d) => d.pageId),
              platforms: b.platforms,
            },
          },
        });
      },
      { timeout: 20000 },
    );
    return {
      id: batchId,
      status: "READY",
      count:
        (b.mode === "CAROUSEL" ? 1 : media.length) *
        b.platforms.length *
        destinations.length,
    };
  } catch (e) {
    const failed =
      await db.$executeRaw`UPDATE "SocialPublicationBatch" SET status='FAILED',error='No se pudo preparar la programación. Revisa permisos y recursos.',"updatedAt"=NOW() WHERE id=${batchId} AND status='PREPARING'`;
    // A lost commit acknowledgement must never remove files from a READY schedule.
    if (failed === 1) for (const p of paths) await remove(p).catch(() => {});
    if (failed === 0) {
      const saved = await db.$queryRaw<
        { status: string }[]
      >`SELECT status FROM "SocialPublicationBatch" WHERE id=${batchId}`;
      if (saved[0]?.status === "READY")
        return { id: batchId, status: "READY", reused: true };
    }
    throw e;
  }
}
export async function changePublication(
  actor: Actor,
  id: string,
  input: unknown,
) {
  const { z } = await import("zod");
  const b = z
    .object({
      revision: z.number().int().min(1),
      action: z.enum(["cancel", "retry"]),
    })
    .strict()
    .parse(input);
  await metaEditorOnly(actor);
  studioAccess(actor);
  const rows = await db.$queryRaw<
    (SocialPost & { categoryId: string; authorizationId: string })[]
  >`SELECT p.*,b."categoryId",b."authorizationId" FROM "SocialPublication" p JOIN "SocialPublicationBatch" b ON b.id=p."batchId" WHERE p.id=${id} AND (p."actorId"=${actor.id} OR ${actor.role}='OWNER')`;
  const p = rows[0];
  demand(p, "Publicación no disponible.", 404);
  await resourceAccess(actor, "category", p.categoryId, "EDIT");
  let revision = p.authorizationRevision;
  if (b.action === "retry") {
    demand(
      p.actorId === actor.id,
      "Solo quien autorizó la publicación puede reintentar.",
      403,
    );
    const a = await socialAccess(actor, p.authorizationId);
    revision = a.auth.revision;
  }
  const state = b.action === "cancel" ? "CANCELLED" : "SCHEDULED",
    expected = b.action === "cancel" ? "SCHEDULED" : "FAILED";
  const changed =
    await db.$executeRaw`UPDATE "SocialPublication" SET status=${state},revision=revision+1,"authorizationRevision"=${revision},"nextAttemptAt"=NOW(),steps='{}'::jsonb,error=NULL,"updatedAt"=NOW() WHERE id=${id} AND revision=${b.revision} AND status=${expected}`;
  demand(
    changed === 1,
    "La publicación cambió o su resultado es incierto. Actualiza antes de continuar.",
    409,
  );
  return { ok: true };
}
