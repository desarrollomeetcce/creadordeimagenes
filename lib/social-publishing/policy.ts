import { z } from "zod";
export const publishingScopes = [
  "pages_show_list",
  "pages_read_engagement",
  "pages_manage_posts",
  "instagram_basic",
  "instagram_content_publish",
  "instagram_manage_comments",
  // Optional business directory access; basic Page publishing still works without it.
  "business_management",
] as const;
export const requiredPageScopes = [
  "pages_show_list",
  "pages_read_engagement",
  "pages_manage_posts",
] as const;
export const id = z.string().min(1).max(100),
  metaId = z.string().regex(/^\d{1,40}$/);
export const scheduleSchema = z
  .object({
    requestId: z.uuid(),
    categoryId: id,
    authorizationId: id,
    pageId: metaId,
    instagramId: metaId.optional(),
    destinations: z
      .array(
        z.object({ pageId: metaId, instagramId: metaId.optional() }).strict(),
      )
      .min(1)
      .max(30)
      .optional(),
    platforms: z
      .array(z.enum(["FACEBOOK", "INSTAGRAM"]))
      .min(1)
      .max(2),
    mode: z.enum(["INDIVIDUAL", "CAROUSEL"]),
    variationIds: z.array(id).min(1).max(30),
    caption: z.string().trim().max(2200),
    captionMode: z.enum(["COMMON", "PER_RESOURCE"]).optional(),
    resourceCaptions: z
      .array(
        z
          .object({ variationId: id, caption: z.string().trim().max(2200) })
          .strict(),
      )
      .max(30)
      .optional(),
    deliveries: z
      .array(
        z.discriminatedUnion("mode", [
          z.object({ variationId: id, mode: z.literal("NOW") }).strict(),
          z
            .object({
              variationId: id,
              mode: z.literal("AT"),
              at: z.iso.datetime(),
            })
            .strict(),
          z
            .object({
              variationId: id,
              mode: z.literal("DELAY"),
              delayMinutes: z.number().int().min(1).max(43200),
            })
            .strict(),
        ]),
      )
      .min(1)
      .max(30)
      .optional(),
    // Explicit UTC instants from the per-file calendar. Server never guesses a browser timezone.
    times: z.array(z.iso.datetime()).max(30).default([]),
    timezone: z.string().min(1).max(80),
    whatsapp: z
      .string()
      .regex(/^\d{7,15}$/)
      .optional(),
    nativeWhatsapp: z
      .union([z.literal(true), z.string().regex(/^[1-9]\d{6,14}$/)])
      .optional(),
    disableInstagramComments: z.boolean().default(false),
    consent: z.literal(true),
  })
  .strict();
export type ScheduleInput = z.infer<typeof scheduleSchema>;
export function publicationDestinations(b: ScheduleInput) {
  const destinations = b.destinations ?? [
    { pageId: b.pageId, instagramId: b.instagramId },
  ];
  if (new Set(destinations.map((d) => d.pageId)).size !== destinations.length)
    throw new Error("Hay páginas repetidas.");
  if (
    destinations[0].pageId !== b.pageId ||
    destinations[0].instagramId !== b.instagramId
  )
    throw new Error(
      "La página principal no coincide con los destinos elegidos.",
    );
  if (
    b.platforms.includes("INSTAGRAM") &&
    (destinations.some((d) => !d.instagramId) ||
      new Set(destinations.map((d) => d.instagramId)).size !==
        destinations.length)
  )
    throw new Error(
      "Cada página debe tener un Instagram profesional distinto y autorizado.",
    );
  const count =
    (b.mode === "CAROUSEL" ? 1 : b.variationIds.length) *
    destinations.length *
    b.platforms.length;
  if (count > 300)
    throw new Error(
      "Envía hasta 300 publicaciones por tanda; reduce páginas o recursos.",
    );
  return destinations;
}
export function validateSchedule(b: ScheduleInput, now = Date.now()) {
  const destinations = publicationDestinations(b);
  if (b.whatsapp && (destinations.length !== 1 || b.nativeWhatsapp))
    throw new Error(
      "El enlace de WhatsApp requiere una sola página y se ofrece separado del botón nativo.",
    );
  if (
    new Set(b.platforms).size !== b.platforms.length ||
    new Set(b.variationIds).size !== b.variationIds.length
  )
    throw new Error("Hay destinos o recursos repetidos.");
  if (
    b.mode === "CAROUSEL" &&
    (b.variationIds.length < 2 || b.variationIds.length > 10)
  )
    throw new Error(
      "Un carrusel admite de 2 a 10 imágenes en esta integración.",
    );
  if (b.platforms.includes("INSTAGRAM") && !b.instagramId)
    throw new Error("La página no tiene Instagram profesional autorizado.");
  if (b.nativeWhatsapp && !b.platforms.includes("FACEBOOK"))
    throw new Error(
      "El botón de WhatsApp de esta integración requiere Facebook como destino.",
    );
  try {
    new Intl.DateTimeFormat("es", { timeZone: b.timezone });
  } catch {
    throw new Error("Zona horaria inválida.");
  }
  publicationScheduleTimes(b, now);
  if (b.disableInstagramComments && !b.platforms.includes("INSTAGRAM"))
    throw new Error("El control de comentarios es exclusivo de Instagram.");
  return publicationCaptions(b)[0] ?? "";
}
/** Stable raw commands stay in the request hash; only jobs receive server-resolved times. */
export function publicationScheduleTimes(b: ScheduleInput, now = Date.now()) {
  const ids =
    b.mode === "CAROUSEL" ? b.variationIds.slice(0, 1) : b.variationIds;
  if (b.deliveries) {
    if (b.times.length)
      throw new Error("Elige un solo modo de horario por publicación.");
    const byId = new Map(b.deliveries.map((d) => [d.variationId, d]));
    if (
      byId.size !== b.deliveries.length ||
      byId.size !== ids.length ||
      ids.some((id) => !byId.has(id))
    )
      throw new Error(
        "Asigna un horario a cada publicación seleccionada, sin recursos ajenos o repetidos.",
      );
    return ids.map((id) => {
      const d = byId.get(id)!;
      const time =
        d.mode === "NOW"
          ? now
          : d.mode === "DELAY"
            ? now + d.delayMinutes * 60000
            : Date.parse(d.at);
      if (
        !Number.isFinite(time) ||
        time > now + 30 * 86400000 ||
        (d.mode !== "NOW" && time < now + 60000)
      )
        throw new Error(
          "Programa entre un minuto y 30 días, o elige Publicar ahora.",
        );
      return new Date(time).toISOString();
    });
  }
  if (b.times.length !== ids.length)
    throw new Error("Asigna una fecha y hora a cada publicación.");
  for (const time of b.times) {
    const n = Date.parse(time);
    if (!Number.isFinite(n) || n < now + 60000 || n > now + 30 * 86400000)
      throw new Error("Programa entre un minuto y 30 días a partir de ahora.");
  }
  return b.times;
}
/** Captions are keyed to original resource IDs, independent of selection order. */
export function publicationCaptions(b: ScheduleInput) {
  let texts: string[];
  if (b.captionMode === "PER_RESOURCE") {
    if (b.mode === "CAROUSEL")
      throw new Error(
        "El álbum o carrusel usa un solo mensaje para todos sus recursos.",
      );
    const entries = b.resourceCaptions ?? [],
      byId = new Map(
        entries.map((entry) => [entry.variationId, entry.caption]),
      );
    if (
      byId.size !== entries.length ||
      byId.size !== b.variationIds.length ||
      b.variationIds.some((id) => !byId.has(id))
    )
      throw new Error(
        "Escribe un texto por recurso seleccionado, sin recursos ajenos o repetidos.",
      );
    texts = b.variationIds.map((id) => byId.get(id)!);
  } else {
    if (b.resourceCaptions?.length)
      throw new Error(
        "Elige mensaje individual para enviar textos por recurso.",
      );
    texts = Array.from(
      { length: b.mode === "CAROUSEL" ? 1 : b.variationIds.length },
      () => b.caption,
    );
  }
  return texts.map((text) => {
    const result =
      text + (b.whatsapp ? `\n\nWhatsApp: https://wa.me/${b.whatsapp}` : "");
    if (result.length > 2200)
      throw new Error("El texto de una publicación supera 2200 caracteres.");
    return result;
  });
}
export type SocialAuthorization = {
  id: string;
  actorId: string;
  connectionId: string;
  connectionRevision: number;
  revision: number;
  encryptedToken: string;
  metaUserId: string;
  scopes: string[];
  expiresAt: Date | null;
};
export type SocialPost = {
  id: string;
  batchId: string;
  actorId: string;
  platform: "FACEBOOK" | "INSTAGRAM";
  pageId: string;
  instagramId: string | null;
  caption: string;
  mediaIds: string[];
  commentsDisabled: boolean;
  authorizationRevision: number;
  scheduledAt: Date;
  nextAttemptAt: Date;
  status: string;
  revision: number;
  leaseToken: string | null;
  leaseAt: Date | null;
  steps: Record<string, any>;
  remoteId: string | null;
  permalink: string | null;
  error: string | null;
};
export type SocialMedia = {
  id: string;
  batchId: string;
  sourceId: string;
  path: string;
  mime: string;
  mediaType: string;
  size: number;
  tokenHash: string;
  encryptedToken: string;
  expiresAt: Date;
};
