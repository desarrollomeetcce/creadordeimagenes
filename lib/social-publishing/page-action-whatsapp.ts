import { demand } from "../errors";
import { SocialGraphFailure, socialGraph } from "./graph";
import { normalizeWhatsapp } from "./whatsapp";
export function configuredWhatsappUrl(value: unknown): string | null {
  if (typeof value !== "string") return null;
  try {
    const u = new URL(value);
    if (u.username || u.password || u.port) return null;
    if (u.protocol === "whatsapp:" && u.hostname === "send")
      return normalizeWhatsapp(u.searchParams.get("phone"));
    if (u.protocol !== "https:") return null;
    if (u.hostname === "wa.me") return normalizeWhatsapp(u.pathname.slice(1));
    if (
      [
        "api.whatsapp.com",
        "web.whatsapp.com",
        "www.whatsapp.com",
        "whatsapp.com",
      ].includes(u.hostname) &&
      u.pathname.replace(/\/$/, "") === "/send"
    )
      return normalizeWhatsapp(u.searchParams.get("phone"));
  } catch {}
  return null;
}
/** Only ACTIVE Meta Page actions with an explicit WhatsApp destination qualify. */
export function pageActionWhatsappNumbers(rows: unknown, pageId: string) {
  demand(
    Array.isArray(rows),
    "Meta no devolvió una lista válida de botones de página.",
    502,
  );
  const numbers = new Set<string>();
  for (const row of rows) {
    if (
      !row ||
      typeof row !== "object" ||
      row.status !== "ACTIVE" ||
      (row.from?.id !== undefined && String(row.from.id) !== pageId)
    )
      continue;
    const candidates = [row.web_url, row.android_url, row.iphone_url]
      .map(configuredWhatsappUrl)
      .filter((n): n is string => !!n);
    for (const number of candidates) numbers.add(number);
  }
  return [...numbers];
}
export type PageActionWhatsapp = {
  number: string | null;
  source: "PAGE_ACTION" | null;
  state:
    | "RESOLVED"
    | "NO_MATCH"
    | "AMBIGUOUS"
    | "INCOMPLETE"
    | "READ_REFUSED"
    | "UNAVAILABLE";
  codes: number[];
};
export async function readPageActionWhatsapp(
  g: Awaited<ReturnType<typeof socialGraph>>,
  page: { id: unknown; access_token?: string },
): Promise<PageActionWhatsapp> {
  try {
    const value = await g.call(
      "GET",
      `${page.id}/call_to_actions`,
      {
        fields: "id,type,status,web_url,android_url,iphone_url,from{id}",
        limit: 25,
      },
      page.access_token,
    );
    if (!Array.isArray(value?.data))
      return { number: null, source: null, state: "UNAVAILABLE", codes: [] };
    const numbers = pageActionWhatsappNumbers(value.data, String(page.id));
    if (
      value.paging?.next ||
      value.paging?.cursors?.after ||
      value.data.length >= 25
    )
      return { number: null, source: null, state: "INCOMPLETE", codes: [] };
    return {
      number: numbers.length === 1 ? numbers[0] : null,
      source: numbers.length === 1 ? "PAGE_ACTION" : null,
      state:
        numbers.length === 1
          ? "RESOLVED"
          : numbers.length > 1
            ? "AMBIGUOUS"
            : "NO_MATCH",
      codes: [],
    };
  } catch (e) {
    if (
      e instanceof SocialGraphFailure &&
      [10, 100, 200].includes(e.graphCode ?? -1)
    )
      return {
        number: null,
        source: null,
        state: "READ_REFUSED",
        codes: [e.graphCode!],
      };
    if (
      e instanceof SocialGraphFailure &&
      e.graphCode === null &&
      (e.httpStatus === null || e.httpStatus >= 500)
    )
      return { number: null, source: null, state: "UNAVAILABLE", codes: [] };
    throw e;
  }
}
