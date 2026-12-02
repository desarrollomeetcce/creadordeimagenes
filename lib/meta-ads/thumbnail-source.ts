import { demand } from "../errors";
export function thumbnailURL(raw: string) {
  const u = new URL(raw);
  demand(
    u.protocol === "https:" &&
      !u.username &&
      !u.password &&
      (!u.port || u.port === "443") &&
      (u.hostname.endsWith(".fbcdn.net") ||
        u.hostname.endsWith(".facebook.com")) &&
      !u.searchParams.has("access_token"),
    "Miniatura de Meta no disponible.",
    404,
  );
  return u;
}
/** Prefer the image supplied by Meta; retain thumbnail fallback for video/dynamic creatives. */
export function creativeThumbnailURL(creative: unknown): string | null {
  if (!creative || typeof creative !== "object") return null;
  const source = creative as { image_url?: unknown; thumbnail_url?: unknown };
  for (const raw of [source.image_url, source.thumbnail_url])
    if (typeof raw === "string")
      try {
        return thumbnailURL(raw).href;
      } catch {}
  return null;
}
