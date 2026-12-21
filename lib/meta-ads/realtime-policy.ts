import type { ActiveCatalogueState } from "./active-catalogue";
export type RealtimeState = {
  catalogue?: ActiveCatalogueState | null;
  pausedCatalogue?: ActiveCatalogueState | null;
  priorityUntil?: string;
  quotaScopeHash?: string;
  claim?: string;
  leaseUntil?: string;
  nextAt?: string;
  checkedAt?: string;
  statusAt?: string;
  since?: string;
  until?: string;
  objects?: string[];
  coverage?: Record<string, string>;
  revision?: number;
  error?: string;
  authorizationRequired?: boolean;
  authorizationSource?: "META" | "EXPIRED" | null;
  authorizationRejectedAt?: string;
};
export function realtimeCoverage(
  raw: unknown,
  objectId: string,
  since: string,
  until: string,
) {
  const s = (raw && typeof raw === "object" ? raw : {}) as RealtimeState;
  return (
    !!s.checkedAt &&
    !!s.since &&
    !!s.until &&
    (s.coverage ? !!s.coverage[objectId] : !!s.objects?.includes(objectId)) &&
    since >= s.since &&
    until <= s.until
  );
}
/** A saved historical window and the recent receipt may jointly cover a calendar range.
 * Adjacent coverage is enough; never bridge a missing day or another object's receipt. */
export function metaPeriodCovered(
  raw: unknown,
  objectId: string,
  since: string,
  until: string,
  history: { since: string; until: string } | null,
) {
  if (realtimeCoverage(raw, objectId, since, until)) return true;
  if (
    !history ||
    since < history.since ||
    since > history.until ||
    until < since
  )
    return false;
  if (until <= history.until) return true;
  const tail = new Date(Date.parse(history.until) + 86400000)
    .toISOString()
    .slice(0, 10);
  return realtimeCoverage(raw, objectId, tail, until);
}
/** Keep completed rows from other pages of the same two-day window/revision.
 * These are receipts, not spend caches: every amount still comes from MetaAdDaily. */
export function mergeRealtimeCoverage(
  raw: unknown,
  requested: string[],
  completed: string[],
  since: string,
  until: string,
  revision: number,
  checkedAt: string,
) {
  const s = (raw ?? {}) as RealtimeState;
  const receipts: Record<string, string> = {};
  if (s.since === since && s.until === until && s.revision === revision) {
    for (const [id, at] of Object.entries(
      s.coverage ??
        Object.fromEntries(
          (s.objects ?? []).map((id) => [id, s.checkedAt ?? ""]),
        ),
    ))
      if (/^\d{1,40}$/.test(id) && Number.isFinite(Date.parse(at)))
        receipts[id] = at;
  }
  for (const id of requested) delete receipts[id];
  for (const id of completed) receipts[id] = checkedAt;
  return Object.fromEntries(
    Object.entries(receipts)
      .sort((a, b) => b[1].localeCompare(a[1]) || a[0].localeCompare(b[0]))
      .slice(0, 500),
  );
}
export function realtimeSelectionCheckedAt(
  raw: unknown,
  ids: string[],
  since: string,
  until: string,
) {
  const s = (raw ?? {}) as RealtimeState;
  if (!ids.length || !ids.every((id) => realtimeCoverage(s, id, since, until)))
    return null;
  return ids.map((id) => s.coverage?.[id] ?? s.checkedAt!).sort()[0];
}
export function statusIsStale(
  seenAt: Date | string,
  error: unknown,
  now = Date.now(),
) {
  const at = new Date(seenAt).valueOf();
  return !!error || !Number.isFinite(at) || now - at > 120000;
}

/** Scheduling only: a provider pause must not be shortened into another one-minute poll. */
export function visibleRefreshDelay(nextAt: number | null, now = Date.now()) {
  return Math.max(
    1000,
    Math.min(2147483647, Number.isFinite(nextAt) ? nextAt! - now : 60000),
  );
}
export function isHistoricalMetaRead(state: unknown) {
  const s = (state ?? {}) as {
    plan?: string;
    phase?: number;
    recentReady?: boolean;
    refreshOnly?: boolean;
    mode?: string;
  };
  return (
    s.mode === "history" ||
    (s.plan === "focus" &&
      s.recentReady === true &&
      s.phase !== undefined &&
      s.phase >= 10 &&
      !s.refreshOnly)
  );
}
export function historicalReadDeferral(
  state: unknown,
  realtime: unknown,
  now = Date.now(),
) {
  const s = (state ?? {}) as {
    plan?: string;
    phase?: number;
    recentReady?: boolean;
    refreshOnly?: boolean;
    mode?: string;
  };
  const r = (realtime ?? {}) as { priorityUntil?: string };
  const at = r.priorityUntil ? Date.parse(r.priorityUntil) : NaN;
  const history = isHistoricalMetaRead(s);
  return history && Number.isFinite(at) && at > now ? new Date(at) : null;
}

/** Retry-After wins; absent a provider deadline, back off gradually instead of imposing30min at the first transient limit. */
export function metaQuotaPauseMs(failures: number, retryMs: number) {
  const progressive = Math.min(
    15 * 60000,
    60000 * 2 ** Math.max(0, Math.min(4, failures - 1)),
  );
  return Math.min(
    86400000,
    Math.max(progressive, Number.isFinite(retryMs) ? Math.max(0, retryMs) : 0),
  );
}

/** A newer successful connection check permits a fresh endpoint read, never a claim
 * that the endpoint is authorized. Legacy holds use their later retry timestamp
 * conservatively; existing quota/pacing and leases still apply. */
export function authorizationWasRechecked(
  state: RealtimeState,
  verifiedAt: Date | string | null | undefined,
) {
  if (!state.authorizationRequired || !state.authorizationSource) return false;
  const checked =
    verifiedAt instanceof Date
      ? verifiedAt.valueOf()
      : Date.parse(verifiedAt ?? "");
  const rejected = Date.parse(
    state.authorizationRejectedAt ?? state.nextAt ?? "",
  );
  return (
    Number.isFinite(checked) && Number.isFinite(rejected) && checked > rejected
  );
}
