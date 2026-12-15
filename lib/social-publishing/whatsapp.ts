import {
  readPageActionWhatsapp,
  type PageActionWhatsapp,
} from "./page-action-whatsapp";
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
    value = await g.call("GET", String(page.id), {
      fields: "id,whatsapp_number",
    });
  } catch (e) {
    if (
      e instanceof SocialGraphFailure &&
      [10, 100, 200].includes(e.graphCode ?? -1)
    )
      throw Object.assign(
        new AppError(
          e.graphCode === 100
            ? "Meta no expuso el número de WhatsApp de esta página para esta versión o autorización · código 100. Comprueba el vínculo en Facebook; la aplicación todavía no puede verificarlo."
            : `Meta rechazó comprobar el WhatsApp de esta página · código ${e.graphCode}. Revisa el acceso a la página y la autorización de esta aplicación; no se ha publicado nada.`,
          409,
        ),
        { graphCode: e.graphCode },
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
    number,
    "Meta no devolvió el número de WhatsApp de esta página. Esto no confirma que esté desvinculado y no impide solicitar el botón al publicar.",
    409,
  );
  return number;
}
/** Text links require the same Page's linked-number field, not a generic action URL. */
export async function verifyPageWhatsappLink(
  g: Awaited<ReturnType<typeof socialGraph>>,
  page: { id: unknown; access_token?: string },
  expected: string,
) {
  const actual = await linkedPageWhatsapp(g, page);
  demand(
    actual === expected,
    "El WhatsApp vinculado a esta página no coincide con el enlace confirmado. Vuelve a consultar su número.",
    409,
  );
}
export async function inspectConfiguredWhatsapp(
  g: Awaited<ReturnType<typeof socialGraph>>,
  page: { id: unknown; access_token?: string },
): Promise<
  Omit<PageActionWhatsapp, "source" | "state"> & {
    source: "PAGE_FIELD" | "PAGE_ACTION" | null;
    state: PageActionWhatsapp["state"] | "UNAVAILABLE";
  }
> {
  const codes: number[] = [];
  try {
    return {
      number: await linkedPageWhatsapp(g, page),
      source: "PAGE_FIELD",
      state: "RESOLVED",
      codes,
    };
  } catch (e) {
    if (e instanceof AppError && e.status === 409) {
      const code = (e as { graphCode?: number }).graphCode;
      if (code != null) codes.push(code);
    } else if (
      e instanceof SocialGraphFailure &&
      e.graphCode === null &&
      (e.httpStatus === null || e.httpStatus >= 500)
    )
      return { number: null, source: null, state: "UNAVAILABLE", codes };
    else throw e;
  }
  const action = await readPageActionWhatsapp(g, page);
  return { ...action, codes: [...codes, ...action.codes] };
}
/** Optional metadata never bypasses authentication, quota or Page identity. */
export async function resolveLinkedWhatsapp(
  g: Awaited<ReturnType<typeof socialGraph>>,
  page: { id: unknown; access_token?: string },
) {
  return (await inspectConfiguredWhatsapp(g, page)).number;
}
export async function publishingWhatsapp(
  actor: Actor,
  authorizationId: string,
  pageId: string,
  inspect = false,
) {
  const g = await socialGraph(actor, authorizationId),
    page = (await g.pages(pageId)).find((p) => String(p.id) === pageId);
  demand(page, "Esta página no está autorizada para crear contenido.", 403);
  const info = inspect ? await inspectConfiguredWhatsapp(g, page) : null;
  const number = info ? info.number : await linkedPageWhatsapp(g, page);
  return {
    pageId,
    authorizationId,
    authorizationRevision: g.auth.revision,
    number,
    ...(info ? { contact: info } : {}),
  };
}
/** Feed creation supports call_to_action; do not send ad-creation parameters or create an ad. */
export function whatsappFeedAction(number: string | true) {
  if (number === true) return { type: "WHATSAPP_MESSAGE", value: { link: "" } };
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
    cta_link: number === true ? "" : `https://wa.me/${number}`,
    call_to_action: action,
  };
}
export function whatsappActionConfirmed(
  action: unknown,
  number: string | true,
  pageDefault = number === true,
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
  // Observed on a real Page post: native WhatsApp can return an empty link.
  // This confirms the Page-default button, never an explicitly selected phone.
  if (
    pageDefault &&
    a.value?.link === "" &&
    a.value.whatsapp_number === undefined &&
    (a.value.app_destination === undefined ||
      a.value.app_destination === "WHATSAPP")
  )
    return true;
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

export function whatsappDiagnostic(
  action: unknown,
  expected: string | true,
  pageDefault = expected === true,
) {
  const value =
    action && typeof action === "object"
      ? (action as {
          type?: unknown;
          value?: {
            app_destination?: unknown;
            whatsapp_number?: unknown;
            link?: unknown;
          };
        })
      : null;
  const observedType =
    typeof value?.type === "string" && /^[A-Z_]{1,80}$/.test(value.type)
      ? value.type
      : null;
  const destination =
    typeof value?.value?.app_destination === "string" &&
    /^[A-Z_]{1,80}$/.test(value.value.app_destination)
      ? value.value.app_destination
      : null;
  let number = normalizeWhatsapp(value?.value?.whatsapp_number);
  if (!number && typeof value?.value?.link === "string") {
    try {
      const u = new URL(value.value.link);
      if (u.protocol === "https:" && !u.username && !u.password && !u.port) {
        const v =
          u.hostname === "wa.me"
            ? u.pathname.slice(1)
            : [
                  "api.whatsapp.com",
                  "web.whatsapp.com",
                  "www.whatsapp.com",
                  "whatsapp.com",
                ].includes(u.hostname) && u.pathname === "/send"
              ? u.searchParams.get("phone")
              : null;
        number = normalizeWhatsapp(v);
      }
    } catch {}
  }
  return {
    checkedAt: new Date().toISOString(),
    result: whatsappActionConfirmed(action, expected, pageDefault)
      ? "CONFIRMED"
      : !value
        ? "NO_ACTION"
        : observedType !== "WHATSAPP_MESSAGE"
          ? "DIFFERENT_ACTION"
          : "DESTINATION_NOT_CONFIRMED",
    observedType,
    destination,
    number,
  };
}
