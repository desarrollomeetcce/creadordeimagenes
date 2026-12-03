import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { pathToFileURL } from "node:url";
import { resolve } from "node:path";
import { db } from "../lib/db";
import { Prisma } from "@prisma/client";
import {
  insightSummaries,
  type InsightSummary,
} from "../lib/meta-ads/insight-cache";
import { dashboard } from "../lib/meta-ads/dashboard";
import { localDay, shiftDay } from "../lib/meta-ads/analytics";

test("Anuncios: agregados exactos y renovación por objeto sin invalidar toda la cuenta", async () => {
  assert(
    process.env.DATABASE_URL?.includes("library_organization_test") &&
      process.env.DATABASE_URL.includes("/workspace/work/pgdata"),
  );
  const tag = "insight-perf-" + randomUUID(),
    nativeFetch = globalThis.fetch;
  let providerCalls = 0;
  globalThis.fetch = async () => {
    providerCalls++;
    throw Error("No providers allowed in performance QA");
  };
  const users = await Promise.all(
    ["OWNER", "USER"].map((role, i) =>
      db.user.create({
        data: {
          name: tag,
          email: `${tag}-${i}@example.test`,
          role: role as "OWNER" | "USER",
          status: "APPROVED",
          passwordHash: "synthetic",
        },
      }),
    ),
  );
  const [owner, viewer] = users;
  const connection = await db.metaConnection.create({
    data: {
      name: tag,
      ownerId: owner.id,
      transport: "API",
      verifiedAt: new Date(),
    },
  });
  const accounts = await Promise.all(
    ["America/Lima", "Pacific/Auckland"].map((timezone, i) =>
      db.metaAdAccount.create({
        data: {
          id: Date.now() + String(81 + i),
          name: tag,
          connectionId: connection.id,
          currency: i ? "USD" : "PEN",
          timezone,
          metric: "MESSAGES",
          syncedAt: new Date(),
          historyFrom: "2020-01-01",
        },
      }),
    ),
  );
  await db.metaAccountGrant.createMany({
    data: accounts.map((a) => ({ accountId: a.id, userId: viewer.id })),
  });
  const size = Math.min(
      1000,
      Math.max(10, Number(process.env.META_PERF_OBJECTS) || 60),
    ),
    days = 180;
  const objects = Array.from({ length: size }, (_, n) => ({
    id: tag + "-" + n,
    accountId: accounts[n % 2].id,
    n,
    today: localDay(accounts[n % 2].timezone),
  }));
  const empty = {
    id: tag + "-empty",
    accountId: accounts[0].id,
    n: size,
    today: localDay(accounts[0].timezone),
  };
  objects.push(empty);
  await db.metaAdObject.createMany({
    data: objects.map((o) => ({
      id: o.id,
      accountId: o.accountId,
      level: "ad",
      name: o.id,
      status: "ACTIVE",
      effectiveStatus: "ACTIVE",
      createdTime: new Date("2020-01-01T12:00:00Z"),
    })),
  });
  const contexts = accounts.map((a) => ({
    id: a.id,
    today: localDay(a.timezone),
    version: "historical-epoch-1",
  }));
  const canonical = (rows: InsightSummary[]) =>
    rows.toSorted(
      (a, b) =>
        a.objectId.localeCompare(b.objectId) || a.key.localeCompare(b.key),
    );
  const clear = () =>
    db.metaInsightCache.deleteMany({
      where: { objectId: { in: objects.map((o) => o.id) } },
    });
  const stamps = async () =>
    new Map(
      (
        await db.metaInsightCache.findMany({
          where: { objectId: { in: objects.map((o) => o.id) } },
          select: { objectId: true, updatedAt: true },
        })
      ).map((r) => [r.objectId, r.updatedAt.toISOString()]),
    );
  const changed = (a: Map<string, string>, b: Map<string, string>) =>
    [...b.keys()].filter((id) => a.get(id) !== b.get(id));
  const rawQuery = db.$queryRaw.bind(db);
  let planLogged = false;
  if (process.env.META_PERF_EXPLAIN === "1")
    db.$queryRaw = (async (q: any, ...args: any[]) => {
      if (!planLogged && q?.sql?.includes("WITH wanted AS")) {
        planLogged = true;
        console.log(
          JSON.stringify({
            recentPlan: await rawQuery(
              Prisma.sql`EXPLAIN (ANALYZE,BUFFERS) ${q}`,
            ),
          }),
        );
      }
      return rawQuery(q, ...args);
    }) as typeof db.$queryRaw;
  try {
    await db.$executeRaw(Prisma.sql`INSERT INTO "MetaAdDaily"(id,"accountId","objectId",day,scope,spend,impressions,clicks,actions,"updatedAt")
   SELECT o.id||':'||g.d,o."accountId",o.id,to_char(o.today::date-g.d,'YYYY-MM-DD'),'7d_click,1d_view|impression',CASE WHEN o.n=0 THEN 0 ELSE (o.n%5)+1 END,CASE WHEN o.n=0 THEN 0 ELSE 100+g.d END,1,
   CASE WHEN g.d%7=0 THEN '{}'::jsonb ELSE jsonb_build_object('onsite_conversion.messaging_conversation_started_7d',g.d%2,'lead',o.n%3,'zero',0) END,NOW()-interval '1 second'
   FROM jsonb_to_recordset(${JSON.stringify(objects.filter((o) => o.id !== empty.id))}::jsonb) o(id text,"accountId" text,n int,today text) CROSS JOIN generate_series(0,${days - 1}) g(d)`);
    await db.metaAdDaily.create({
      data: {
        objectId: objects[1].id,
        accountId: objects[1].accountId,
        day: objects[1].today,
        scope: "account-default",
        spend: 99999,
        actions: { lead: 999 },
      },
    });
    const metadata = objects[2];
    await db.metaAdDaily.create({
      data: {
        objectId: metadata.id,
        accountId: metadata.accountId,
        day: shiftDay(metadata.today, 1),
        scope: "7d_click,1d_view|impression",
        spend: 20,
        impressions: 1,
        updatedAt: new Date(Date.now() - 1000),
      },
    });
    let baseline: Awaited<ReturnType<typeof insightSummaries>> | undefined,
      baselineMs: number | undefined;
    if (process.env.META_PERF_BASELINE_MODULE) {
      const legacy = await import(
        pathToFileURL(resolve(process.env.META_PERF_BASELINE_MODULE)).href
      );
      await clear();
      const start = performance.now();
      baseline = await legacy.insightSummaries(objects, contexts);
      baselineMs = performance.now() - start;
    }
    await clear();
    let start = performance.now();
    const actual = await insightSummaries(objects, contexts);
    const coldMs = performance.now() - start;
    if (baseline) assert.deepEqual(canonical(actual), canonical(baseline));
    const sample = actual.find(
      (r) => r.objectId === objects[1].id && r.key === "30",
    )!;
    assert.equal(sample.spend, 60);
    assert.equal(sample.impressions, 3435);
    assert.equal(sample.clicks, 30);
    assert.equal(
      actual.some((r) => r.objectId === empty.id),
      false,
    );
    assert.equal(
      actual.find((r) => r.objectId === objects[0].id && r.key === "14")!
        .active,
      0,
    );
    assert.equal(
      actual.find((r) => r.objectId === metadata.id && r.key === "lifetime")!
        .last,
      shiftDay(metadata.today, 1),
    );
    const before = await stamps();
    start = performance.now();
    assert.deepEqual(
      canonical(await insightSummaries(objects, contexts)),
      canonical(actual),
    );
    const warmMs = performance.now() - start;
    assert.deepEqual(changed(before, await stamps()), []);
    const change = objects[1];
    await db.metaAdDaily.update({
      where: {
        objectId_day_scope: {
          objectId: change.id,
          day: change.today,
          scope: "7d_click,1d_view|impression",
        },
      },
      data: { spend: 999 },
    });
    const refreshed = await insightSummaries(objects, contexts);
    assert.deepEqual(changed(before, await stamps()), [change.id]);
    assert.equal(
      refreshed.find((r) => r.objectId === change.id && r.key === "today")!
        .spend,
      999,
    );
    const beforeEpoch = await stamps();
    await insightSummaries(
      objects,
      contexts.map((a, i) => (i ? a : { ...a, version: "historical-epoch-2" })),
    );
    const epochChanged = changed(beforeEpoch, await stamps());
    assert.equal(
      epochChanged.length,
      objects.filter((o) => o.accountId === accounts[0].id).length,
    );
    const rolled = contexts.map((a) => ({ ...a, today: shiftDay(a.today, 1) }));
    await insightSummaries(objects, rolled);
    for (const row of await db.metaInsightCache.findMany({
      where: { objectId: { in: objects.map((o) => o.id) } },
      select: { objectId: true, day: true },
    })) {
      assert.equal(
        row.day,
        shiftDay(objects.find((o) => o.id === row.objectId)!.today, 1),
      );
    }
    const custom = await insightSummaries(
      objects,
      contexts,
      shiftDay(contexts[1].today, -50),
      shiftDay(contexts[1].today, -49),
    );
    assert.equal(
      custom.find((r) => r.objectId === change.id && r.key === "custom")!.spend,
      4,
    );
    const query = new URLSearchParams({
      accounts: accounts.map((a) => a.id).join(","),
      level: "ad",
      sort: "today",
      summary: "1",
      limit: "25",
      analysisPeriod: "today",
    });
    await clear();
    start = performance.now();
    const report = await dashboard(viewer, query);
    const dashboardColdMs = performance.now() - start;
    assert.equal(report.total, objects.length);
    assert.equal(report.items.length, 25);
    const beforeDashboard = await stamps();
    start = performance.now();
    await dashboard(viewer, query);
    const dashboardWarmMs = performance.now() - start;
    assert.deepEqual(changed(beforeDashboard, await stamps()), []);
    await db.metaAdDaily.update({
      where: {
        objectId_day_scope: {
          objectId: change.id,
          day: change.today,
          scope: "7d_click,1d_view|impression",
        },
      },
      data: { spend: 777 },
    });
    start = performance.now();
    const freshReport = await dashboard(viewer, query);
    const dashboardRecentMs = performance.now() - start;
    assert.deepEqual(changed(beforeDashboard, await stamps()), [change.id]);
    let baselineDashboardColdMs: number | undefined,
      baselineDashboardWarmMs: number | undefined,
      baselineDashboardRecentMs: number | undefined;
    if (process.env.META_PERF_BASELINE_DASHBOARD) {
      const legacy = await import(
        pathToFileURL(resolve(process.env.META_PERF_BASELINE_DASHBOARD)).href
      );
      await clear();
      start = performance.now();
      const previous = await legacy.dashboard(viewer, query);
      baselineDashboardColdMs = performance.now() - start;
      assert.deepEqual(previous.items, freshReport.items);
      assert.deepEqual(previous.summary, freshReport.summary);
      start = performance.now();
      await legacy.dashboard(viewer, query);
      baselineDashboardWarmMs = performance.now() - start;
      await db.metaAdDaily.update({
        where: {
          objectId_day_scope: {
            objectId: change.id,
            day: change.today,
            scope: "7d_click,1d_view|impression",
          },
        },
        data: { spend: 778 },
      });
      start = performance.now();
      await legacy.dashboard(viewer, query);
      baselineDashboardRecentMs = performance.now() - start;
    }
    await db.metaAccountGrant.deleteMany({ where: { userId: viewer.id } });
    await assert.rejects(dashboard(viewer, query), /autorizada/);
    assert.equal(providerCalls, 0);
    console.log(
      JSON.stringify({
        objects: size,
        days,
        rows: size * days,
        baselineMs,
        coldMs,
        warmMs,
        dashboardColdMs,
        dashboardWarmMs,
        dashboardRecentMs,
        baselineDashboardColdMs,
        baselineDashboardWarmMs,
        baselineDashboardRecentMs,
        equivalent: !!baseline,
        onlyChangedAdRefreshed: true,
        providerCalls,
      }),
    );
  } finally {
    globalThis.fetch = nativeFetch;
    db.$queryRaw = rawQuery;
    await db.metaAdAccount.deleteMany({
      where: { id: { in: accounts.map((a) => a.id) } },
    });
    await db.metaConnection.delete({ where: { id: connection.id } });
    await db.user.deleteMany({ where: { id: { in: users.map((u) => u.id) } } });
    await db.$disconnect();
  }
});
