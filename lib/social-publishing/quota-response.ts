import { MetaQuotaWait } from "../meta-ads/quota";
import { MetaGraphError } from "../meta-ads/graph-error";
/** Expose only a bounded wait, never the raw provider envelope/credentials. */
export function publicationQuotaResponse(error: unknown, now = Date.now()) {
  if (
    !(error instanceof MetaQuotaWait) &&
    !(error instanceof MetaGraphError && error.status === 429)
  )
    return null;
  const deadline =
    error.retryAt instanceof Date ? error.retryAt.valueOf() : NaN;
  const until = Math.max(
    now + 1000,
    Math.min(
      now + 86400000,
      Number.isFinite(deadline) ? deadline : now + 60000,
    ),
  );
  return {
    error:
      "Meta ha pausado temporalmente las consultas de esta conexión. No necesitas volver a autorizar.",
    code: "META_PUBLICATION_WAIT" as const,
    reason: error instanceof MetaQuotaWait ? error.reason : ("quota" as const),
    retryAt: new Date(until).toISOString(),
    retryAfter: Math.max(1, Math.ceil((until - now) / 1000)),
  };
}
