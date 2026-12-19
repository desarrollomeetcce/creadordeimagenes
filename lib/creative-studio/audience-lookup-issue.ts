export type AudienceLookupIssue = {
  kind: "AUTH" | "RATE_LIMIT";
  action: "FACEBOOK_CHECK" | "RECONNECT" | "WAIT";
  message: string;
  retryAt: string | null;
};
export function readAudienceLookupIssue(
  value: unknown,
): AudienceLookupIssue | null {
  if (!value || typeof value !== "object") return null;
  const v = value as Record<string, unknown>;
  if (
    !["AUTH", "RATE_LIMIT"].includes(String(v.kind)) ||
    !["FACEBOOK_CHECK", "RECONNECT", "WAIT"].includes(String(v.action)) ||
    typeof v.message !== "string" ||
    v.message.length > 1000 ||
    !(
      v.retryAt === null ||
      (typeof v.retryAt === "string" && Number.isFinite(Date.parse(v.retryAt)))
    )
  )
    return null;
  if (
    (v.kind === "AUTH" && v.action === "WAIT") ||
    (v.kind === "RATE_LIMIT" && v.action !== "WAIT")
  )
    return null;
  return v as AudienceLookupIssue;
}
