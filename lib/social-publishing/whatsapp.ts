import { demand, AppError } from "../errors";
import { socialGraph, SocialGraphFailure } from "./graph";
import type { Actor } from "../creative-studio/service";
/** Only public Page contact metadata is returned; never credentials or raw provider errors. */
export function normalizeWhatsapp(value: unknown): string | null {
  if (typeof value !== "string" || !/^\+?[\d\s().-]{7,30}$/.test(value))
    return null;
  const number = value.replace(/\D/g, "");
  return /^[1-9]\d{6,14}$/.test(number) ? number : null;
}
export async function linkedPageWhatsapp(
  g: Awaited<ReturnType<typeof socialGraph>>,
  page: { id: unknown; access_token?: string },
) {
  let value: any;
  try {
    value = await g.call(
      "GET",
      String(page.id),
      { fields: "id,whatsapp_number,has_whatsapp_number" },
      page.access_token,
    );
  } catch (e) {
    if (
      e instanceof SocialGraphFailure &&
      [10, 100, 200].includes(e.graphCode ?? -1)
    )
      throw new AppError(
        e.graphCode === 100
          ? "Meta no expuso el número de WhatsApp de esta página para esta versión o autorización · código 100. Comprueba el vínculo en Facebook; la aplicación todavía no puede verificarlo."
          : `Meta rechazó comprobar el WhatsApp de esta página · código ${e.graphCode}. Revisa el acceso a la página y la autorización de esta aplicación; no se ha publicado nada.`,
        409,
      );
    throw e;
  }
  demand(
    String(value?.id) === String(page.id),
    "Meta devolvió otra página al comprobar WhatsApp.",
    502,
  );
  const number = normalizeWhatsapp(value?.whatsapp_number);
  demand(
    value?.has_whatsapp_number !== false && number,
    "Meta no devolvió el número de WhatsApp de esta página. Esto no confirma que esté desvinculado y no impide solicitar el botón al publicar.",
    409,
  );
  return number;
}
export async function publishingWhatsapp(
  actor: Actor,
  authorizationId: string,
  pageId: string,
) {
  const g = await socialGraph(actor, authorizationId),
    page = (await g.pages(pageId)).find((p) => String(p.id) === pageId);
  demand(page, "Esta página no está autorizada para crear contenido.", 403);
  const number = await linkedPageWhatsapp(g, page);
  return {
    pageId,
    authorizationId,
    authorizationRevision: g.auth.revision,
    number,
  };
}
/** Feed creation supports call_to_action; do not send ad-creation parameters or create an ad. */
export function whatsappFeedAction(number: string | true) {
  if (number === true)
    return { type: "WHATSAPP_MESSAGE", value: { app_destination: "WHATSAPP" } };
  demand(
    normalizeWhatsapp(number) === number,
    "El número de WhatsApp no es válido.",
  );
  return {
    type: "WHATSAPP_MESSAGE",
    value: { link: `https://wa.me/${number}` },
  };
}
/** Scalar CTA fields belong to Page.create_feed; do not rely only on the nested ad-style value. */
export function whatsappFeedFields(number: string | true) {
  const action = whatsappFeedAction(number);
  return {
    cta_type: "WHATSAPP_MESSAGE",
    ...(number === true ? {} : { cta_link: `https://wa.me/${number}` }),
    call_to_action: action,
  };
}
export function whatsappActionConfirmed(
  action: unknown,
  number: string | true,
): boolean {
  if (!action || typeof action !== "object") return false;
  const a = action as {
    type?: unknown;
    value?: {
      link?: unknown;
      whatsapp_number?: unknown;
      app_destination?: unknown;
    };
  };
  if (a.type !== "WHATSAPP_MESSAGE") return false;
  if (number === true) {
    // No phone was selected: confirm the native action, not an invented phone match.
    if (
      a.value?.app_destination !== undefined &&
      a.value.app_destination !== "WHATSAPP"
    )
      return false;
    const target = a.value?.whatsapp_number;
    if (target !== undefined && !normalizeWhatsapp(target)) return false;
    if (a.value?.link !== undefined) {
      if (typeof a.value.link !== "string") return false;
      try {
        const url = new URL(a.value.link);
        if (
          url.protocol !== "https:" ||
          url.username ||
          url.password ||
          url.port
        )
          return false;
        const candidate =
          url.hostname === "wa.me"
            ? url.pathname.slice(1)
            : [
                  "api.whatsapp.com",
                  "web.whatsapp.com",
                  "www.whatsapp.com",
                  "whatsapp.com",
                ].includes(url.hostname) && url.pathname === "/send"
              ? url.searchParams.get("phone")
              : null;
        const phone = normalizeWhatsapp(candidate);
        return (
          !!phone &&
          (target === undefined || normalizeWhatsapp(target) === phone)
        );
      } catch {
        return false;
      }
    }
    return true;
  }
  const explicitNumber = a.value?.whatsapp_number;
  if (
    explicitNumber !== undefined &&
    normalizeWhatsapp(explicitNumber) !== number
  )
    return false;
  if (a.value?.link === undefined)
    return normalizeWhatsapp(explicitNumber) === number;
  if (typeof a.value?.link !== "string") return false;
  try {
    const url = new URL(a.value.link);
    if (url.protocol !== "https:" || url.username || url.password || url.port)
      return false;
    const candidate =
      url.hostname === "wa.me"
        ? url.pathname.slice(1)
        : [
              "api.whatsapp.com",
              "web.whatsapp.com",
              "www.whatsapp.com",
              "whatsapp.com",
            ].includes(url.hostname) && url.pathname === "/send"
          ? url.searchParams.get("phone")
          : null;
    return normalizeWhatsapp(candidate) === number;
  } catch {
    return false;
  }
}
