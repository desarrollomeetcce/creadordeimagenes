import { Prisma } from "@prisma/client";
import { db } from "../db";
import { shiftDay } from "./analytics";
export type InsightSummary = {
  objectId: string;
  key: string;
  spend: number;
  impressions: number;
  clicks: number;
  actions: unknown;
  first: string | null;
  last: string | null;
  active: number;
};
type ObjectScope = { id: string; accountId: string };
type AccountScope = { id: string; today: string; version: string };
// Only aggregate facts are cached. Authorization and freshness are checked by the dashboard on every request.
export async function insightSummaries(
  objects: ObjectScope[],
  accounts: AccountScope[],
  since: string | null = null,
  until: string | null = null,
): Promise<InsightSummary[]> {
  if (!objects.length) return [];
  // Recent polling changes only the objects whose observed facts changed. Full
  // historical syncs still invalidate the account epoch supplied by the caller.
  const contexts = new Map(accounts.map((a) => [a.id, a]));
  const wanted = objects.map((o) => {
    const today = contexts.get(o.accountId)!.today;
    return {
      objectId: o.id,
      accountId: o.accountId,
      today,
      yesterday: shiftDay(today, -1),
    };
  });
  // The object/day/scope unique index bounds this to two daily rows per object,
  // even when an account has years of history. No account-wide daily scan.
  const recent = await db.$queryRaw<
    { objectId: string; updatedAt: Date | null }[]
  >(Prisma.sql`
    WITH wanted AS (SELECT * FROM jsonb_to_recordset(${JSON.stringify(wanted)}::jsonb) AS w("objectId" text,"accountId" text,today text,yesterday text))
    SELECT w."objectId",GREATEST(
      (SELECT CASE WHEN d."accountId"=w."accountId" THEN d."updatedAt" END FROM "MetaAdDaily" d
       WHERE d."objectId"=w."objectId" AND d.day=w.today AND d.scope='7d_click,1d_view|impression' LIMIT 1),
      (SELECT CASE WHEN d."accountId"=w."accountId" THEN d."updatedAt" END FROM "MetaAdDaily" d
       WHERE d."objectId"=w."objectId" AND d.day=w.yesterday AND d.scope='7d_click,1d_view|impression' LIMIT 1)
    ) AS "updatedAt" FROM wanted w`);
  const revisions = new Map(
    recent.flatMap((r) =>
      r.updatedAt ? [[r.objectId, r.updatedAt.toISOString()]] : [],
    ),
  );
  const objectAccounts = new Map(objects.map((o) => [o.id, o.accountId]));
  const versionFor = (o: ObjectScope) =>
    `object-recent-v3:${o.accountId}:${contexts.get(o.accountId)!.version}:${revisions.get(o.id) ?? "none"}`;
  const versions = new Map(objects.map((o) => [o.id, versionFor(o)]));
  const stored = await db.metaInsightCache.findMany({
    where: { objectId: { in: objects.map((o) => o.id) } },
    select: { objectId: true, day: true, version: true, rows: true },
  });
  const valid = new Map(
    stored
      .filter((row) => {
        const accountId = objectAccounts.get(row.objectId);
        const a = accountId ? contexts.get(accountId) : null;
        return (
          a && row.version === versions.get(row.objectId) && row.day === a.today
        );
      })
      .map((row) => [row.objectId, row.rows as unknown as InsightSummary[]]),
  );
  const missing = objects.filter((o) => !valid.has(o.id));
  if (missing.length) {
    const fresh = await aggregate(missing, accounts);
    const grouped = new Map<string, InsightSummary[]>(
      missing.map((o) => [o.id, []]),
    );
    for (const row of fresh) grouped.get(row.objectId)?.push(row);
    for (let offset = 0; offset < missing.length; offset += 250) {
      const batch = missing.slice(offset, offset + 250).map((o) => ({
        objectId: o.id,
        day: contexts.get(o.accountId)!.today,
        version: versions.get(o.id)!,
        rows: grouped.get(o.id) ?? [],
      }));
      await db.$executeRaw(
        Prisma.sql`INSERT INTO "MetaInsightCache"("objectId",day,version,"rows","updatedAt") SELECT x."objectId",x.day,x.version,x."rows",NOW() FROM jsonb_to_recordset(${JSON.stringify(batch)}::jsonb) AS x("objectId" text,day text,version text,"rows" jsonb) ON CONFLICT("objectId") DO UPDATE SET day=EXCLUDED.day,version=EXCLUDED.version,"rows"=EXCLUDED."rows","updatedAt"=EXCLUDED."updatedAt"`,
      );
    }
    for (const [id, rows] of grouped) valid.set(id, rows);
  }
  const base = objects.flatMap((o) => valid.get(o.id) ?? []);
  if (!since || !until) return base;
  return [...base, ...(await aggregateCustom(objects, since, until))];
}
async function aggregate(
  objects: ObjectScope[],
  accounts: AccountScope[],
): Promise<InsightSummary[]> {
  // Aggregate each daily/action row once, then expand the eight small aggregates.
  // Expanding the daily history first multiplies JSON work by the period count.
  const windows = [
    { key: "today", start: 0, end: 0 },
    { key: "7", start: -6, end: 0 },
    { key: "14", start: -13, end: 0 },
    { key: "15", start: -14, end: 0 },
    { key: "30", start: -29, end: 0 },
    { key: "lifetime", start: null, end: 0 },
    { key: "previous7", start: -14, end: -8 },
    { key: "complete7", start: -7, end: -1 },
  ];
  const col = (name: string) => Prisma.raw('"' + name + '"');
  const contexts = accounts.map(
    (a) =>
      Prisma.sql`(${Prisma.join([a.id, ...windows.flatMap((w) => [w.start === null ? null : shiftDay(a.today, w.start), shiftDay(a.today, w.end)])])})`,
  );
  const headers = [
    Prisma.sql`"accountId"`,
    ...windows.flatMap((_, i) => [col("from" + i), col("to" + i)]),
  ];
  const flags = windows.map(
    (w, i) =>
      Prisma.sql`(${w.start === null ? Prisma.sql`d.day <= a.${col("to" + i)}` : Prisma.sql`d.day BETWEEN a.${col("from" + i)} AND a.${col("to" + i)}`}) AS ${col("p" + i)}`,
  );
  const sums = windows.flatMap((_, i) => [
    Prisma.sql`count(*) FILTER(WHERE ${col("p" + i)}) AS ${col("n" + i)}`,
    ...["spend", "impressions", "clicks"].map(
      (field, j) =>
        Prisma.sql`sum(${col(field)}) FILTER(WHERE ${col("p" + i)})::float8 AS ${col("v" + i + "_" + j)}`,
    ),
  ]);
  const amounts = windows.map(
    (_, i) =>
      Prisma.sql`sum(j.value::numeric) FILTER(WHERE ${col("p" + i)})::float8 AS ${col("amount" + i)}`,
  );
  const expanded = windows.map(
    (w, i) =>
      Prisma.sql`(${w.key},${col("n" + i)},${col("v" + i + "_0")},${col("v" + i + "_1")},${col("v" + i + "_2")})`,
  );
  const actionValues = windows.map(
    (w, i) => Prisma.sql`(${w.key},${col("amount" + i)})`,
  );
  return db.$queryRaw<InsightSummary[]>(Prisma.sql`
WITH scoped AS (
 SELECT d."objectId",d.day,d.spend,d.impressions,d.clicks,d.actions,${Prisma.join(flags)}
 FROM "MetaAdDaily" d JOIN (VALUES ${Prisma.join(contexts)}) a(${Prisma.join(headers)}) ON a."accountId"=d."accountId"
 WHERE d."objectId" IN (${Prisma.join(objects.map((o) => o.id))}) AND d.scope='7d_click,1d_view|impression'
),
base AS (
 SELECT "objectId",min(day) FILTER(WHERE spend>0 OR impressions>0) first,max(day) FILTER(WHERE spend>0 OR impressions>0) last,count(*) FILTER(WHERE spend>0 OR impressions>0)::int active,${Prisma.join(sums)}
 FROM scoped GROUP BY "objectId"
),
expanded_base AS (
 SELECT b."objectId",p.key,p.spend,p.impressions,p.clicks,b.first,b.last,b.active
 FROM base b CROSS JOIN LATERAL (VALUES ${Prisma.join(expanded)}) p(key,n,spend,impressions,clicks) WHERE p.n>0
),
actions AS (
 SELECT e."objectId",j.key action,${Prisma.join(amounts)}
 FROM scoped e CROSS JOIN LATERAL jsonb_each_text(e.actions) j GROUP BY e."objectId",j.key
),
expanded_actions AS (
 SELECT a."objectId",a.action,p.key,p.amount FROM actions a CROSS JOIN LATERAL (VALUES ${Prisma.join(actionValues)}) p(key,amount) WHERE p.amount IS NOT NULL
),
packed AS (SELECT "objectId",key,jsonb_object_agg(action,amount) actions FROM expanded_actions GROUP BY "objectId",key)
SELECT b.*,COALESCE(p.actions,'{}'::jsonb) actions FROM expanded_base b LEFT JOIN packed p ON p."objectId"=b."objectId" AND p.key=b.key`);
}
async function aggregateCustom(
  objects: ObjectScope[],
  since: string,
  until: string,
): Promise<InsightSummary[]> {
  return db.$queryRaw<InsightSummary[]>(Prisma.sql`
WITH scoped AS (SELECT * FROM "MetaAdDaily" WHERE "objectId" IN (${Prisma.join(objects.map((o) => o.id))}) AND scope='7d_click,1d_view|impression' AND day BETWEEN ${since} AND ${until}),
base AS (SELECT "objectId",sum(spend)::float8 spend,sum(impressions)::float8 impressions,sum(clicks)::float8 clicks FROM scoped GROUP BY "objectId"),
actions AS (SELECT e."objectId",j.key action,sum(j.value::numeric)::float8 amount FROM scoped e CROSS JOIN LATERAL jsonb_each_text(e.actions) j GROUP BY e."objectId",j.key),
packed AS (SELECT "objectId",jsonb_object_agg(action,amount) actions FROM actions GROUP BY "objectId")
SELECT b.*,'custom'::text key,COALESCE(p.actions,'{}'::jsonb) actions,NULL::text first,NULL::text last,0::int active FROM base b LEFT JOIN packed p ON p."objectId"=b."objectId"`);
}
