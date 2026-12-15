import { db } from "../db";
import { demand } from "../errors";
import { resourceAccess } from "../auth";
import { studioAccess, type Actor } from "../creative-studio/service";
import { metaEditorOnly } from "../meta-ads/workspace-access";
import { socialGraph, SocialGraphFailure } from "./graph";
import {
  inspectConfiguredWhatsapp,
  normalizeWhatsapp,
  whatsappDiagnostic,
} from "./whatsapp";
import { facebookFeedPermalink } from "./facebook-post";
/** Explicit remote reads only. No Graph POST and no re-publication of a historical receipt. */
export async function checkPublicationWhatsapp(actor: Actor, id: string) {
  studioAccess(actor);
  await metaEditorOnly(actor);
  const rows = await db.$queryRaw<
    any[]
  >`SELECT p.*,b."categoryId",b."authorizationId",b.config FROM "SocialPublication" p JOIN "SocialPublicationBatch" b ON b.id=p."batchId" WHERE p.id=${id} AND p."actorId"=${actor.id}`;
  const p = rows[0];
  demand(p, "Publicación no encontrada en tu cuenta.", 404);
  await resourceAccess(actor, "category", p.categoryId, "EDIT");
  demand(
    p.platform === "FACEBOOK" &&
      p.remoteId &&
      ["PUBLISHED", "PUBLISHED_WARNING"].includes(p.status) &&
      p.config?.nativeWhatsapp,
    "Esta publicación no tiene una solicitud de WhatsApp finalizada para comprobar.",
    409,
  );
  const g = await socialGraph(actor, p.authorizationId),
    page = (await g.pages(p.pageId)).find((p2) => String(p2.id) === p.pageId);
  demand(page, "Esta página ya no está autorizada para esta cuenta.", 403);
  const pageContact = await inspectConfiguredWhatsapp(g, page);
  const expected =
    normalizeWhatsapp(p.steps.whatsappLinkedNumber) ?? p.config.nativeWhatsapp;
  demand(
    expected === true ||
      (typeof expected === "string" &&
        normalizeWhatsapp(expected) === expected),
    "El destino guardado no es válido.",
    409,
  );
  let diagnostic: ReturnType<typeof whatsappDiagnostic> & {
    graphCode?: number | null;
    scopes?: string[];
    pageContact?: typeof pageContact;
  };
  try {
    const value = await g.call(
      "GET",
      p.remoteId,
      { fields: "call_to_action" },
      page.access_token,
    );
    diagnostic = whatsappDiagnostic(
      value.call_to_action,
      expected,
      p.config.nativeWhatsapp === true,
    );
  } catch (e) {
    if (
      !(e instanceof SocialGraphFailure) ||
      ![10, 100, 200].includes(e.graphCode ?? -1)
    )
      throw e;
    diagnostic = {
      ...whatsappDiagnostic(null, expected),
      result: "READ_REFUSED",
      graphCode: e.graphCode,
    };
  }
  diagnostic.pageContact = pageContact;
  diagnostic.scopes = g.auth.scopes
    .filter((s) => typeof s === "string" && /^[a-z_]{1,80}$/.test(s))
    .slice(0, 40);
  const confirmed = diagnostic.result === "CONFIRMED";
  const steps = {
    ...p.steps,
    whatsappDiagnostic: diagnostic,
    whatsappStatus: confirmed ? "CONFIRMED" : "UNCONFIRMED",
  };
  const knownPublished =
    p.status === "PUBLISHED" ||
    (typeof p.steps.publicationConfirmedAt === "string" &&
      Number.isFinite(Date.parse(p.steps.publicationConfirmedAt)));
  const status =
    confirmed && knownPublished ? "PUBLISHED" : "PUBLISHED_WARNING";
  const error = confirmed
    ? null
    : diagnostic.result === "READ_REFUSED"
      ? `Meta rechazó leer el botón · código ${diagnostic.graphCode}. Revisa los permisos de esta autorización.`
      : "Meta no confirmó el botón nativo. Revisa el tipo y destino devueltos; no se ha reenviado la publicación.";
  const n =
    await db.$executeRaw`UPDATE "SocialPublication" SET steps=${JSON.stringify(steps)}::jsonb,status=${status},error=${error},permalink=${facebookFeedPermalink(p.pageId, p.remoteId)},revision=revision+1,"updatedAt"=NOW() WHERE id=${p.id} AND "actorId"=${actor.id} AND revision=${p.revision} AND status IN ('PUBLISHED','PUBLISHED_WARNING')`;
  demand(
    n === 1,
    "La publicación cambió. Actualiza el historial antes de comprobarla otra vez.",
    409,
  );
  return {
    id: p.id,
    whatsappStatus: steps.whatsappStatus,
    diagnostic,
    permalink: facebookFeedPermalink(p.pageId, p.remoteId),
  };
}
