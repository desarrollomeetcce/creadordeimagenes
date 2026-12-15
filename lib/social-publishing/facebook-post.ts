/** Photo viewers are not the parent feed story where Facebook renders contact actions. */
export function facebookFeedPermalink(pageId: string, postId: string) {
  if (!/^\d{1,40}$/.test(pageId) || !/^\d{1,40}(?:_\d{1,40})?$/.test(postId))
    return null;
  const id = postId.includes("_") ? postId.split("_")[1] : postId;
  return `https://www.facebook.com/${pageId}/posts/${id}`;
}
export function facebookPhotoLink(value: unknown) {
  if (typeof value !== "string") return false;
  try {
    const u = new URL(value);
    return (
      u.protocol === "https:" &&
      ["www.facebook.com", "facebook.com", "m.facebook.com"].includes(
        u.hostname,
      ) &&
      /(?:^|\/)photos?(?:\.php)?(?:\/|$)/i.test(u.pathname)
    );
  } catch {
    return false;
  }
}
export function facebookPublicationPermalink(
  pageId: string,
  postId: string,
  current: unknown,
  native: boolean,
) {
  const fallback = facebookFeedPermalink(pageId, postId);
  return native && !!fallback && (facebookPhotoLink(current) || !current)
    ? fallback
    : typeof current === "string"
      ? current
      : fallback;
}
