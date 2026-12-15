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
    platforms: z
      .array(z.enum(["FACEBOOK", "INSTAGRAM"]))
      .min(1)
      .max(2),
    mode: z.enum(["INDIVIDUAL", "CAROUSEL"]),
    variationIds: z.array(id).min(1).max(30),
    caption: z.string().trim().max(2200),
    // Explicit UTC instants from the per-file calendar. Server never guesses a browser timezone.
    times: z.array(z.iso.datetime()).min(1).max(30),
    timezone: z.string().min(1).max(80),
    whatsapp: z
      .string()
      .regex(/^\d{7,15}$/)
      .optional(),
    disableInstagramComments: z.boolean().default(false),
    consent: z.literal(true),
  })
  .strict();
export type ScheduleInput = z.infer<typeof scheduleSchema>;
export function validateSchedule(b: ScheduleInput, now = Date.now()) {
  if (
    new Set(b.platforms).size !== b.platforms.length ||
    new Set(b.variationIds).size !== b.variationIds.length
  )
    throw new Error("Hay destinos o recursos repetidos.");
  if (b.times.length !== (b.mode === "CAROUSEL" ? 1 : b.variationIds.length))
    throw new Error("Asigna una fecha y hora a cada publicación.");
  if (
    b.mode === "CAROUSEL" &&
    (b.variationIds.length < 2 || b.variationIds.length > 10)
  )
    throw new Error(
      "Un carrusel admite de 2 a 10 imágenes en esta integración.",
    );
  if (b.platforms.includes("INSTAGRAM") && !b.instagramId)
    throw new Error("La página no tiene Instagram profesional autorizado.");
  try {
    new Intl.DateTimeFormat("es", { timeZone: b.timezone });
  } catch {
    throw new Error("Zona horaria inválida.");
  }
  for (const time of b.times) {
    const n = Date.parse(time);
    if (n < now + 60000 || n > now + 30 * 86400000)
      throw new Error("Programa entre un minuto y 30 días a partir de ahora.");
  }
  if (b.disableInstagramComments && !b.platforms.includes("INSTAGRAM"))
    throw new Error("El control de comentarios es exclusivo de Instagram.");
  const caption =
    b.caption + (b.whatsapp ? `\n\nWhatsApp: https://wa.me/${b.whatsapp}` : "");
  if (caption.length > 2200)
    throw new Error(
      "El texto con el enlace de WhatsApp supera 2200 caracteres.",
    );
  return caption;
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
