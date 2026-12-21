import { requiresMetaReconnect } from "./graph-error";
/** Keep the original failure until a new read succeeds. A later successful
 * connection verification permits another attempt; it is not endpoint approval. */
export function syncAuthorizationNeedsReconnect(account: {
  syncError: string | null;
  syncState: unknown;
  connection?: { verifiedAt?: Date | string | null };
  connectionVerifiedAt?: Date | string | null;
}) {
  if (!requiresMetaReconnect(account.syncError)) return false;
  const state = (
    account.syncState && typeof account.syncState === "object"
      ? account.syncState
      : {}
  ) as {
    authorizationRejectedAt?: string;
    lastAttempt?: { at?: string };
  };
  const value =
    account.connectionVerifiedAt !== undefined
      ? account.connectionVerifiedAt
      : account.connection?.verifiedAt;
  const verified =
    value instanceof Date ? value.valueOf() : Date.parse(value ?? "");
  // Older imports recorded their attempt start. Permit at most one attempt with
  // a later verified credential; new failures record the exact rejection time.
  const rejected = Date.parse(
    state.authorizationRejectedAt ?? state.lastAttempt?.at ?? "",
  );
  return !(
    Number.isFinite(verified) &&
    Number.isFinite(rejected) &&
    verified > rejected
  );
}
