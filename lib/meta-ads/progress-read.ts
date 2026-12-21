import { Prisma } from "@prisma/client";
import { decryptKey } from "../crypto";
import { metaQuotaScope } from "./quota";
import { db } from "../db";
// Read only public progress fields. Never transfer work queues/cursors to the API process.
const root = [
  "stop",
  "phase",
  "refreshOnly",
  "quotaUntil",
  "waitReason",
  "recentReady",
  "historyProcessed",
  "historyTotal",
  "inventory",
  "recentDays",
  "plan",
  "since",
  "until",
  "pages",
  "processed",
  "updatedAt",
  "started",
  "lastReportUntil",
  "authorizationRejectedAt",
];
const run = [
  "refreshOnly",
  "historyProcessed",
  "historyTotal",
  "pages",
  "processed",
  "finishedAt",
  "since",
  "until",
  "plan",
  "inventory",
  "recentDays",
  "recentReady",
];
const attempt = ["at", "revision"];
const columns = (keys: string[]) =>
  Prisma.join(keys.map((k) => Prisma.sql`${Prisma.raw('"' + k + '"')} jsonb`));
const fields = (alias: string, keys: string[]) =>
  keys.flatMap((k) => [
    Prisma.sql`${k}::text`,
    Prisma.raw(alias + '."' + k + '"'),
  ]);
/** IDs must already be authorized by the caller. No credentials or cursor queues are returned. */
export async function withProgressState<T extends { id: string }>(
  rows: T[],
  tx: Pick<Prisma.TransactionClient, "$queryRaw"> = db,
): Promise<
  (T & { syncState: unknown; connectionQuotaBlockedUntil?: string | null; connectionVerifiedAt?:string|null })[]
> {
  if (!rows.length) return [];
  const states = await tx.$queryRaw<
    {
      id: string;
      syncState: unknown;
      connectionId: string;
      transport: string;
      appId: string | null;
      metaUserId: string | null;
      encryptedToken: string | null;
      disconnectedAt: Date | null;
      verifiedAt?:Date|null;
    }[]
  >`
 SELECT a.id,a."connectionId",c.transport,c."appId",c."metaUserId",c."encryptedToken",c."disconnectedAt",c."verifiedAt",jsonb_strip_nulls(jsonb_build_object(${Prisma.join(fields("p", root))},'lastRun',jsonb_build_object(${Prisma.join(fields("r", run))}),'lastAttempt',jsonb_build_object(${Prisma.join(fields("t", attempt))}))) AS "syncState"
 FROM "MetaAdAccount" a
 JOIN "MetaConnection" c ON c.id=a."connectionId"
 CROSS JOIN LATERAL jsonb_to_record(CASE WHEN jsonb_typeof(a."syncState")='object' THEN a."syncState" ELSE '{}'::jsonb END) AS p(${columns([...root, "lastRun", "lastAttempt"])})
 CROSS JOIN LATERAL jsonb_to_record(CASE WHEN jsonb_typeof(p."lastRun")='object' THEN p."lastRun" ELSE '{}'::jsonb END) AS r(${columns(run)})
 CROSS JOIN LATERAL jsonb_to_record(CASE WHEN jsonb_typeof(p."lastAttempt")='object' THEN p."lastAttempt" ELSE '{}'::jsonb END) AS t(${columns(attempt)})
 WHERE a.id IN (${Prisma.join(rows.map((r) => r.id))})`;
  const scopes = new Map<string, string>(),
    unknown = new Set<string>();
  for (const s of states) {
    if (
      scopes.has(s.connectionId) ||
      unknown.has(s.connectionId) ||
      s.transport !== "API" ||
      !s.encryptedToken ||
      s.disconnectedAt
    )
      continue;
    try {
      scopes.set(
        s.connectionId,
        metaQuotaScope(
          s,
          s.metaUserId
            ? ""
            : decryptKey(s.encryptedToken, `meta:${s.connectionId}`),
        ),
      );
    } catch {
      unknown.add(s.connectionId);
    }
  }
  const keys = [...new Set(scopes.values())];
  const quotas = keys.length
    ? await tx.$queryRaw<{ scope: string; blockedUntil: Date | null }[]>`
    SELECT scope,"blockedUntil" FROM "MetaApiQuota" WHERE scope IN (${Prisma.join(keys)})`
    : [];
  const now = Date.now();
  const quotaByScope = new Map(quotas.map((q) => [q.scope, q.blockedUntil]));
  const byId = new Map(
    states.map((s) => {
      const until = quotaByScope.get(scopes.get(s.connectionId) ?? "");
      return [
        s.id,
        {
          syncState: s.syncState,
          connectionVerifiedAt:s.verifiedAt?.toISOString()??null,
          connectionQuotaBlockedUntil: unknown.has(s.connectionId)
            ? undefined
            : until && until.valueOf() > now
              ? until.toISOString()
              : null,
        },
      ] as const;
    }),
  );
  return rows
    .filter((r) => byId.has(r.id))
    .map((r) => ({ ...r, ...byId.get(r.id)! }));
}
