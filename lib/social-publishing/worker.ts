import { facebookFeedPermalink, facebookPhotoLink } from "./facebook-post";
import { randomUUID } from "node:crypto";
import { db } from "../db";
import { resourceAccess } from "../auth";
import { demand } from "../errors";
import { load, remove } from "../storage";
import { decryptKey } from "../crypto";
import { MetaGraphError } from "../meta-ads/graph-error";
import { MetaQuotaWait } from "../meta-ads/quota";
import { socialActor, socialAccess } from "./authorization";
import { socialGraph, SocialGraphFailure } from "./graph";
import {
  normalizeWhatsapp,
  verifyPageWhatsappLink,
  whatsappDiagnostic,
  whatsappFeedFields,
  whatsappActionConfirmed,
} from "./whatsapp";
import type { SocialPost, SocialMedia } from "./policy";
export function publicMediaURL(m: SocialMedia) {
  const root = new URL(process.env.APP_ORIGIN ?? "");
  demand(
    root.protocol === "https:" &&
      !root.username &&
      !root.password &&
      !root.search &&
      !root.hash &&
      root.pathname === "/",
    "Instagram necesita APP_ORIGIN con un dominio HTTPS público.",
    409,
  );
  const url = new URL(`/api/social-media/${m.id}`, root);
  url.searchParams.set(
    "token",
    decryptKey(m.encryptedToken, "social-media:" + m.id),
  );
  return url.href;
}
async function duePost() {
  return db.$transaction(async (tx) => {
    await tx.$executeRaw`UPDATE "SocialPublication" SET status=CASE WHEN "remoteId" IS NULL THEN 'UNCERTAIN' ELSE 'PUBLISHED_WARNING' END,error='La ejecución se interrumpió. Revisa Meta antes de crear otra publicación.',"leaseToken"=NULL,revision=revision+1,"updatedAt"=NOW() WHERE status='PUBLISHING' AND "leaseAt"<NOW()-INTERVAL '20 minutes'`;
    const rows = await tx.$queryRaw<
      SocialPost[]
    >`SELECT p.* FROM "SocialPublication" p JOIN "SocialPublicationBatch" b ON b.id=p."batchId" WHERE p.status='SCHEDULED' AND p."nextAttemptAt"<=NOW() AND p."scheduledAt"<=NOW() AND b.status='READY' ORDER BY p."nextAttemptAt" ASC FOR UPDATE OF p SKIP LOCKED LIMIT 1`;
    if (!rows[0]) return null;
    const p = rows[0],
      token = randomUUID();
    await tx.$executeRaw`UPDATE "SocialPublication" SET status='PUBLISHING',"leaseToken"=${token},"leaseAt"=NOW(),revision=revision+1,"updatedAt"=NOW() WHERE id=${p.id} AND status='SCHEDULED'`;
    return {
      ...p,
      status: "PUBLISHING",
      leaseToken: token,
      revision: p.revision + 1,
    };
  });
}
export async function runSocialPublications() {
  const p = await duePost();
  if (!p) return false;
  async function checkpoint() {
    const n =
      await db.$executeRaw`UPDATE "SocialPublication" SET steps=${JSON.stringify(p!.steps)}::jsonb,"remoteId"=${p!.remoteId},permalink=${p!.permalink},"leaseAt"=NOW(),"updatedAt"=NOW() WHERE id=${p!.id} AND "leaseToken"=${p!.leaseToken} AND status='PUBLISHING'`;
    demand(n === 1, "La ejecución cambió. No se repetirá la solicitud.", 409);
  }
  async function finish(
    status: string,
    error: string | null = null,
    delay = 0,
  ) {
    await db.$executeRaw`UPDATE "SocialPublication" SET status=${status},error=${error},"remoteId"=${p!.remoteId},permalink=${p!.permalink},steps=${JSON.stringify(p!.steps)}::jsonb,"leaseToken"=NULL,"leaseAt"=NULL,"nextAttemptAt"=${new Date(Date.now() + delay)},revision=revision+1,"updatedAt"=NOW() WHERE id=${p!.id} AND "leaseToken"=${p!.leaseToken} AND status='PUBLISHING'`;
  }
  try {
    const batch = (
      await db.$queryRaw<
        {
          categoryId: string;
          authorizationId: string;
          config: { nativeWhatsapp?: unknown; whatsapp?: unknown };
        }[]
      >`SELECT "categoryId","authorizationId",config FROM "SocialPublicationBatch" WHERE id=${p.batchId}`
    )[0];
    const actor = await socialActor(p.actorId);
    await resourceAccess(actor, "category", batch.categoryId, "EDIT");
    const g = await socialGraph(actor, batch.authorizationId);
    demand(
      g.auth.revision === p.authorizationRevision,
      "La autorización cambió. Revisa la programación antes de reintentar.",
      409,
    );
    const page = (await g.pages(p.pageId)).find(
      (x) => String(x.id) === p.pageId,
    );
    demand(page, "La página ya no está autorizada para publicar.", 403);
    const requestedWhatsapp =
      p.platform === "FACEBOOK" ? batch.config?.nativeWhatsapp : undefined;
    demand(
      requestedWhatsapp === undefined ||
        requestedWhatsapp === true ||
        (typeof requestedWhatsapp === "string" &&
          normalizeWhatsapp(requestedWhatsapp) === requestedWhatsapp),
      "El número de WhatsApp guardado no es válido.",
      409,
    );
    const nativeNumber =
      requestedWhatsapp === true
        ? true
        : typeof requestedWhatsapp === "string"
          ? requestedWhatsapp
          : null;
    if (p.platform === "INSTAGRAM")
      demand(
        String(page.instagram_business_account?.id) === p.instagramId &&
          g.auth.scopes.includes("instagram_content_publish"),
        "Instagram ya no pertenece a la página autorizada.",
        403,
      );
    const all = await db.$queryRaw<
      SocialMedia[]
    >`SELECT * FROM "SocialPublicationMedia" WHERE "batchId"=${p.batchId}`;
    const media = p.mediaIds.map((id) => all.find((m) => m.id === id));
    demand(
      media.every((m) => m && m.expiresAt > new Date()),
      "La copia del recurso caducó. Prepara otra programación.",
      409,
    );
    async function beforePublish() {
      const current = await socialActor(p!.actorId);
      await resourceAccess(current, "category", batch.categoryId, "EDIT");
      const fresh = await socialAccess(current, batch.authorizationId);
      demand(
        fresh.auth.revision === p!.authorizationRevision,
        "La autorización cambió antes de publicar.",
        409,
      );
      if (batch.config?.whatsapp) {
        demand(
          typeof batch.config.whatsapp === "string" &&
            normalizeWhatsapp(batch.config.whatsapp) === batch.config.whatsapp,
          "El enlace guardado no tiene un número válido.",
          409,
        );
        await verifyPageWhatsappLink(g, page, batch.config.whatsapp);
      }
      p!.steps.publishStarted = true;
      await checkpoint();
    }
    const processingStartedAt = p.steps.processingStartedAt
      ? Date.parse(p.steps.processingStartedAt)
      : Date.now();
    demand(
      Number.isFinite(processingStartedAt),
      "El inicio del procesamiento no es válido. Revisa la publicación.",
      409,
    );
    p.steps.processingStartedAt = new Date(processingStartedAt).toISOString();
    await checkpoint();
    demand(
      Date.now() - processingStartedAt < 7200000 || !!p.remoteId,
      "El procesamiento superó dos horas. Revisa el recurso antes de reintentar.",
      409,
    );
    const ready = (raw: any) => {
      demand(
        ["FINISHED", "IN_PROGRESS", "ERROR", "EXPIRED", "PUBLISHED"].includes(
          raw.status_code,
        ),
        "Meta no confirmó el procesamiento del recurso.",
        502,
      );
      if (raw.status_code === "PUBLISHED")
        throw new SocialGraphFailure(
          "Meta indica que el recurso ya se publicó. Revisa Instagram antes de crear otra publicación.",
          true,
        );
      return raw.status_code;
    };
    if (p.platform === "FACEBOOK") {
      if (nativeNumber)
        demand(
          media.every((m) => m?.mediaType === "IMAGE"),
          "El botón de WhatsApp solo admite imágenes en esta versión.",
          409,
        );
      if (!p.remoteId) {
        if (media.length === 1 && !nativeNumber) {
          const m = media[0]!;
          await beforePublish();
          const r = await g.call(
            "POST",
            `${p.pageId}/${m.mediaType === "VIDEO" ? "videos" : "photos"}`,
            m.mediaType === "VIDEO"
              ? { description: p.caption, published: true }
              : { message: p.caption, published: true },
            page.access_token,
            { bytes: await load(m.path), mime: m.mime },
          );
          p.remoteId = String(r.post_id ?? r.id ?? "");
        } else {
          p.steps.photos ??= [];
          for (let i = p.steps.photos.length; i < media.length; i++) {
            const m = media[i]!;
            const r = await g.call(
              "POST",
              `${p.pageId}/photos`,
              { published: false },
              page.access_token,
              { bytes: await load(m.path), mime: m.mime },
            );
            demand(
              /^\d{1,40}$/.test(String(r.id)),
              "Meta no confirmó la imagen cargada.",
              502,
            );
            p.steps.photos.push(String(r.id));
            await checkpoint();
          }
          if (nativeNumber === true) {
            // Preserve the selected Page's own destination; metadata lookup is diagnostic only.
            p.steps.whatsappNumberSource = "PAGE_DEFAULT";
            delete p.steps.whatsappLinkedNumber;
            delete p.steps.whatsappPageContact;
          }
          if (nativeNumber) {
            p.steps.whatsappStatus = "REQUESTED";
            p.steps.whatsappRequest = {
              format: "PAGE_FEED_CTA_V5",
              applicationId: g.connection.appId,
              apiVersion: g.connection.apiVersion,
            };
          }
          await beforePublish();
          const r = await g.call(
            "POST",
            `${p.pageId}/feed`,
            {
              message: p.caption,
              ...(nativeNumber ? whatsappFeedFields(nativeNumber) : {}),
              attached_media: p.steps.photos.map((media_fbid: string) => ({
                media_fbid,
              })),
            },
            page.access_token,
          );
          p.remoteId = String(r.id ?? "");
        }
      }
      demand(
        /^\d{1,40}(?:_\d{1,40})?$/.test(p.remoteId!),
        "Meta no confirmó el identificador de la publicación.",
        502,
      );
      p.permalink = nativeNumber
        ? facebookFeedPermalink(p.pageId, p.remoteId!)
        : `https://www.facebook.com/${p.remoteId}`;
      await checkpoint();
      const video = media.length === 1 && media[0]!.mediaType === "VIDEO";
      const details = await g.call(
        "GET",
        p.remoteId!,
        {
          fields: video ? "status,permalink_url" : "is_published,permalink_url",
        },
        page.access_token,
      );
      if (
        typeof details.permalink_url === "string" &&
        /^https:\/\/(?:www\.)?facebook\.com\//.test(details.permalink_url) &&
        (!nativeNumber || !facebookPhotoLink(details.permalink_url))
      )
        p.permalink = details.permalink_url;
      const confirmed = video
        ? details.status?.video_status === "ready"
        : details.is_published === true;
      const processing = video
        ? ["processing", "uploading"].includes(details.status?.video_status)
        : details.is_published === false;
      if (
        !confirmed &&
        processing &&
        Date.now() - processingStartedAt < 7200000
      ) {
        await finish(
          "SCHEDULED",
          "Meta está procesando la publicación.",
          30000,
        );
        return true;
      }
      if (confirmed) p.steps.publicationConfirmedAt = new Date().toISOString();
      if (confirmed && nativeNumber) {
        // The publication receipt is durable before checking an optional button.
        p.steps.whatsappStatus = "UNCONFIRMED";
        await checkpoint();
        const expected =
          typeof p.steps.whatsappLinkedNumber === "string"
            ? p.steps.whatsappLinkedNumber
            : nativeNumber;
        try {
          const contact = await g.call(
            "GET",
            p.remoteId!,
            { fields: "call_to_action" },
            page.access_token,
          );
          p.steps.whatsappDiagnostic = whatsappDiagnostic(
            contact.call_to_action,
            expected,
            nativeNumber === true,
          );
          if (
            whatsappActionConfirmed(
              contact.call_to_action,
              expected,
              nativeNumber === true,
            )
          )
            p.steps.whatsappStatus = "CONFIRMED";
        } catch (e) {
          if (
            !(e instanceof SocialGraphFailure) ||
            ![10, 100, 200].includes(e.graphCode ?? -1)
          )
            throw e;
          p.steps.whatsappDiagnostic = {
            ...whatsappDiagnostic(null, expected),
            result: "READ_REFUSED",
            graphCode: e.graphCode,
          };
        }
        p.steps.whatsappDiagnostic.scopes = g.auth.scopes
          .filter((s) => typeof s === "string" && /^[a-z_]{1,80}$/.test(s))
          .slice(0, 40);
      }
      const missingButton =
        !!nativeNumber && p.steps.whatsappStatus !== "CONFIRMED";
      await finish(
        confirmed && !missingButton ? "PUBLISHED" : "PUBLISHED_WARNING",
        !confirmed
          ? "Meta recibió el recurso. Comprueba su publicación en la página."
          : missingButton
            ? "Publicada. Meta no confirmó el botón de WhatsApp solicitado. Revisa la publicación; no vuelvas a enviarla para evitar duplicados."
            : null,
      );
      return true;
    }
    if (!p.steps.containerId) {
      if (media.length > 1) {
        p.steps.children ??= [];
        for (let i = p.steps.children.length; i < media.length; i++) {
          const r = await g.call(
            "POST",
            `${p.instagramId}/media`,
            { image_url: publicMediaURL(media[i]!), is_carousel_item: true },
            page.access_token,
          );
          demand(
            /^\d{1,40}$/.test(String(r.id)),
            "Meta no confirmó el contenedor.",
            502,
          );
          p.steps.children.push(String(r.id));
          await checkpoint();
        }
        for (const id of p.steps.children) {
          const s = ready(
            await g.call(
              "GET",
              id,
              { fields: "status_code" },
              page.access_token,
            ),
          );
          if (s === "ERROR" || s === "EXPIRED")
            throw new Error(
              "Instagram no pudo procesar un recurso. Revisa formato y duración.",
            );
          if (s !== "FINISHED") {
            await finish(
              "SCHEDULED",
              "Instagram está procesando los recursos.",
              30000,
            );
            return true;
          }
        }
      }
      const m = media[0]!;
      const r = await g.call(
        "POST",
        `${p.instagramId}/media`,
        media.length > 1
          ? {
              media_type: "CAROUSEL",
              children: p.steps.children,
              caption: p.caption,
            }
          : m.mediaType === "VIDEO"
            ? {
                media_type: "REELS",
                video_url: publicMediaURL(m),
                caption: p.caption,
                share_to_feed: true,
              }
            : { image_url: publicMediaURL(m), caption: p.caption },
        page.access_token,
      );
      demand(
        /^\d{1,40}$/.test(String(r.id)),
        "Instagram no confirmó el contenedor.",
        502,
      );
      p.steps.containerId = String(r.id);
      await checkpoint();
    }
    const status = ready(
      await g.call(
        "GET",
        p.steps.containerId,
        { fields: "status_code" },
        page.access_token,
      ),
    );
    if (status === "ERROR" || status === "EXPIRED")
      throw new Error(
        "Instagram rechazó el formato o caducó el procesamiento. Revisa el recurso.",
      );
    if (status !== "FINISHED") {
      await finish("SCHEDULED", "Instagram está procesando el recurso.", 30000);
      return true;
    }
    await beforePublish();
    const result = await g.call(
      "POST",
      `${p.instagramId}/media_publish`,
      { creation_id: p.steps.containerId },
      page.access_token,
    );
    demand(
      /^\d{1,40}$/.test(String(result.id)),
      "Meta no confirmó la publicación.",
      502,
    );
    p.remoteId = String(result.id);
    p.steps.publicationConfirmedAt = new Date().toISOString();
    await checkpoint();
    if (p.commentsDisabled)
      await g.call(
        "POST",
        p.remoteId,
        { comment_enabled: false },
        page.access_token,
      );
    const details = await g.call(
      "GET",
      p.remoteId,
      {
        fields: p.commentsDisabled
          ? "permalink,is_comment_enabled"
          : "permalink",
      },
      page.access_token,
    );
    if (
      typeof details.permalink === "string" &&
      /^https:\/\/(?:www\.)?instagram\.com\//.test(details.permalink)
    )
      p.permalink = details.permalink;
    await finish(
      p.commentsDisabled && details.is_comment_enabled !== false
        ? "PUBLISHED_WARNING"
        : "PUBLISHED",
      p.commentsDisabled && details.is_comment_enabled !== false
        ? "Publicada. No se confirmó el bloqueo de comentarios; revísalo en Instagram."
        : null,
    );
  } catch (e) {
    if (p.remoteId)
      await finish(
        "PUBLISHED_WARNING",
        p.steps.publicationConfirmedAt
          ? p.steps.whatsappStatus === "UNCONFIRMED"
            ? "Meta confirmó la publicación, pero falta comprobar el botón de WhatsApp. Revisa el enlace antes de crear otra publicación."
            : "Meta confirmó la publicación; revisa su enlace y las opciones de comentarios."
          : "Meta devolvió un identificador, pero falta confirmar la publicación. Revisa su enlace antes de repetirla.",
      );
    else if (
      p.steps.whatsappStatus === "REQUESTED" &&
      e instanceof SocialGraphFailure &&
      !e.uncertain
    ) {
      await finish(
        "FAILED",
        `Meta rechazó la publicación con el botón de WhatsApp${e.graphCode !== null ? ` · código ${e.graphCode}` : ""}. Revisa la autorización, el número vinculado y la disponibilidad del botón para esta aplicación. No se enviará otra publicación sin botón automáticamente.`,
      );
    } else if (e instanceof MetaQuotaWait) {
      p.steps.publishStarted = false;
      await finish(
        "SCHEDULED",
        e.message,
        Math.max(30000, e.retryAt.valueOf() - Date.now()),
      );
    } else if (e instanceof MetaGraphError && e.status === 429) {
      p.steps.publishStarted = false;
      await finish(
        "SCHEDULED",
        "Meta limitó las solicitudes. Se conserva el avance.",
        Math.max(
          60000,
          (e.retryAt?.valueOf() ?? Date.now() + 900000) - Date.now(),
        ),
      );
    } else
      await finish(
        (e instanceof SocialGraphFailure && e.uncertain) ||
          (p.steps.publishStarted && !(e instanceof SocialGraphFailure))
          ? "UNCERTAIN"
          : "FAILED",
        e instanceof Error &&
          /^(Meta|Instagram|La |El |Necesitas|Esta |No )/.test(e.message)
          ? e.message.slice(0, 500)
          : "No se pudo completar la publicación. Revisa permisos y recursos.",
      );
  }
  return true;
}
export async function cleanupSocialMedia() {
  const rows = await db.$queryRaw<
    SocialMedia[]
  >`SELECT m.* FROM "SocialPublicationMedia" m WHERE m."expiresAt"<NOW() AND NOT EXISTS (SELECT 1 FROM "SocialPublication" p WHERE p."batchId"=m."batchId" AND p.status='PUBLISHING') LIMIT 10`;
  for (const m of rows) {
    await remove(m.path);
    await db.$executeRaw`DELETE FROM "SocialPublicationMedia" WHERE id=${m.id}`;
  }
  return rows.length;
}
