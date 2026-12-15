export type PublicationPageWait = {
  retryAt: string;
  reason: "quota" | "pacing";
};
type Authorization = { id: string; revision: number; valid: boolean };
type Store = Pick<Storage, "getItem" | "setItem">;
const key = (actor: string, a: Authorization) =>
  `studio-publication-wait:v1:${actor}:${a.id}:${a.revision}`;
/** Only explicit provider waits are retried; transport errors and writes are never replayed. */
export function publicationPageWait(
  value: unknown,
  now = Date.now(),
): PublicationPageWait | null {
  if (!value || typeof value !== "object") return null;
  const v = value as Record<string, unknown>;
  if (
    v.code !== "META_PUBLICATION_WAIT" ||
    !["quota", "pacing"].includes(String(v.reason)) ||
    typeof v.retryAt !== "string"
  )
    return null;
  const until = Date.parse(v.retryAt);
  if (!Number.isFinite(until) || until <= now || until > now + 86401000)
    return null;
  return {
    retryAt: new Date(until).toISOString(),
    reason: v.reason as "quota" | "pacing",
  };
}
export function readPublicationWait(
  storage: Store,
  actor: string,
  a: Authorization | undefined,
  now = Date.now(),
) {
  if (!actor || !a?.valid) return null;
  try {
    const raw = storage.getItem(key(actor, a));
    return raw && raw.length < 1000
      ? publicationPageWait(JSON.parse(raw), now)
      : null;
  } catch {
    return null;
  }
}
export function rememberPublicationWait(
  storage: Store,
  actor: string,
  a: Authorization | undefined,
  wait: PublicationPageWait | null,
) {
  if (!actor || !a?.valid) return;
  try {
    storage.setItem(
      key(actor, a),
      wait
        ? JSON.stringify({
            code: "META_PUBLICATION_WAIT",
            retryAt: wait.retryAt,
            reason: wait.reason,
          })
        : "",
    );
  } catch {
    /* Restricted storage cannot prevent a bounded in-memory pause. */
  }
}

/** A fresh context can clear a historical quota wait, while pacing remains independent. */
export function publicationWaitFromContext(
  saved: PublicationPageWait | null,
  blockedUntil: string | null | undefined,
  now = Date.now(),
) {
  if (blockedUntil === undefined) return saved;
  if (blockedUntil === null) return saved?.reason === "pacing" ? saved : null;
  const shared = publicationPageWait(
    { code: "META_PUBLICATION_WAIT", reason: "quota", retryAt: blockedUntil },
    now,
  );
  if (!shared) return saved;
  return saved && Date.parse(saved.retryAt) > Date.parse(shared.retryAt)
    ? saved
    : shared;
}
