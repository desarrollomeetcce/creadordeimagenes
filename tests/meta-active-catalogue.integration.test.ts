import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { db } from "../lib/db";
import { encryptKey } from "../lib/crypto";
import { refreshVisibleMeta } from "../lib/meta-ads/realtime-refresh";
import { dashboard } from "../lib/meta-ads/dashboard";
import { localDay, shiftDay } from "../lib/meta-ads/analytics";

test(
  "Active catalogue discovers missing campaigns independently of saved objects, spend and history",
  { skip: !process.env.DATABASE_URL?.endsWith("/meta_catalogue_qa") },
  async (t) => {
    const tag = randomUUID(),
      account = String(Date.now()),
      today = localDay("America/Lima"),
      old = new Date(Date.now() - 86400000 * 2),
      fetchBefore = globalThis.fetch;
    const owner = await db.user.create({
      data: {
        name: "Catalogue QA",
        email: tag + "@example.test",
        passwordHash: "synthetic",
        role: "OWNER",
        status: "APPROVED",
      },
    });
    const viewer = await db.user.create({
      data: {
        name: "Viewer QA",
        email: "v" + tag + "@example.test",
        passwordHash: "synthetic",
        role: "OBSERVER",
        status: "APPROVED",
      },
    });
    const connection = await db.metaConnection.create({
      data: {
        ownerId: owner.id,
        name: "Catalogue QA",
        transport: "API",
        apiVersion: "v26.0",
        verifiedAt: old,
      },
    });
    await db.metaConnection.update({
      where: { id: connection.id },
      data: {
        encryptedToken: encryptKey(
          "synthetic-catalogue-token",
          "meta:" + connection.id,
        ),
      },
    });
    const history = {
      plan: "focus",
      phase: 10,
      objectAfter: "preserved-history-cursor",
      started: old.toISOString(),
      recentDays: 7,
      until: today,
      lastRun: { plan: "activity", since: shiftDay(today, -7), until: today },
    };
    await db.metaAdAccount.create({
      data: {
        id: account,
        connectionId: connection.id,
        name: "Catalogue QA",
        currency: "PEN",
        timezone: "America/Lima",
        enabled: true,
        selectionSince: new Date(Date.now() - 86400000),
        syncState: history,
      },
    });
    await db.metaAdObject.createMany({
      data: Array.from({ length: 4 }, (_, i) => ({
        id: account + String(i + 1).padStart(2, "0"),
        accountId: account,
        level: "campaign",
        name: "Old " + i,
        status: "ACTIVE",
        effectiveStatus: "ACTIVE",
        selectedAt: old,
        seenAt: old,
      })),
    });
    await db.metaAdObject.create({
      data: {
        id: account + "98",
        accountId: account,
        level: "campaign",
        name: "Old paused",
        status: "PAUSED",
        effectiveStatus: "PAUSED",
        selectedAt: old,
        seenAt: old,
      },
    });
    await db.metaWorkspaceGrant.create({
      data: { userId: viewer.id, grantedById: owner.id, permission: "VIEW" },
    });
    let reads = 0,
      mode = "ok";
    const actor = { id: owner.id, role: "OWNER" };
    globalThis.fetch = async (input, init) => {
      const u = new URL(String(input));
      reads++;
      if (u.pathname === "/v26.0/" && init?.method === "POST") {
        const batch = JSON.parse(
          new URLSearchParams(String(init.body)).get("batch")!,
        );
        assert(["ok", "paused", "newRevision"].includes(mode));
        assert(batch.every((x: any) => x.method === "GET"));
        return Response.json(
          batch.map((x: any) => ({
            code: 200,
            body: JSON.stringify({
              id: new URL(
                x.relative_url,
                "https://graph.facebook.com/",
              ).pathname.slice(1),
              account_id: account,
              status: new URL(
                x.relative_url,
                "https://graph.facebook.com/",
              ).pathname.endsWith("98")
                ? "ARCHIVED"
                : "PAUSED",
              effective_status: new URL(
                x.relative_url,
                "https://graph.facebook.com/",
              ).pathname.endsWith("98")
                ? "ARCHIVED"
                : "PAUSED",
            }),
          })),
        );
      }
      assert.equal(init?.method ?? "GET", "GET");
      if (u.pathname.endsWith("/insights")) {
        assert.equal(mode, "paused");
        return Response.json({ data: [] });
      }
      if (mode === "newRevision") assert(!u.searchParams.has("after"));
      assert.equal(u.pathname, `/v26.0/act_${account}/campaigns`);
      const wanted = JSON.parse(u.searchParams.get("filtering")!)[0].value[0];
      assert(["ACTIVE", "PAUSED"].includes(wanted));
      if (wanted === "PAUSED")
        return Response.json({
          data: [
            {
              id: account + "99",
              account_id: account,
              name: "Paused outside saved catalogue",
              status: "PAUSED",
              effective_status: "PAUSED",
            },
          ],
          ...(mode === "paused"
            ? {
                paging: {
                  next: "https://graph.facebook.com/next",
                  cursors: { after: "paused-next" },
                },
              }
            : {}),
        });
      if (mode === "revision")
        await db.metaConnection.update({
          where: { id: connection.id },
          data: { revision: { increment: 1 } },
        });
      return Response.json({
        data: Array.from({ length: 28 }, (_, i) => ({
          id: account + String(i + 1).padStart(2, "0"),
          account_id: mode === "foreign" ? "999" : account,
          name: "Current " + i,
          status: "ACTIVE",
          effective_status: i === 0 ? "WITH_ISSUES" : "ACTIVE",
        })).filter((_r, i) => mode !== "paused" || i !== 0),
      });
    };
    const clear = () =>
      db.metaAdAccount.update({
        where: { id: account },
        data: { realtimeState: {} },
      });
    try {
      await t.test(
        "Four saved rows become 28 active rows even from an empty view, with no fabricated report or historical reset",
        async () => {
          const r = await refreshVisibleMeta(actor, account, {
            objects: [],
            catalogueLevel: "campaign",
            manual: true,
          });
          assert.equal(r.updated, true);
          assert.equal(r.catalogue?.complete, true);
          assert.equal(r.catalogue?.count, 28);
          assert.equal(reads, 3);
          assert.equal(
            await db.metaAdObject.count({ where: { accountId: account } }),
            30,
          );
          assert.equal(
            await db.metaAdDaily.count({ where: { accountId: account } }),
            0,
          );
          const saved = await db.metaAdAccount.findUniqueOrThrow({
            where: { id: account },
          });
          assert.deepEqual(saved.syncState, history);
          assert.equal(saved.syncedAt, null);
          const listing = await dashboard(
            actor,
            new URLSearchParams({
              accounts: account,
              level: "campaign",
              state: "active",
              limit: "100",
              analysisPeriod: "today",
            }),
          );
          assert.equal(
            (
              await db.metaAdObject.findUniqueOrThrow({
                where: { id: account + "98" },
              })
            ).status,
            "ARCHIVED",
            "Hidden deactivated objects are also rechecked by ID",
          );
          assert.equal(listing.total, 28);
          assert.equal(listing.items.length, 28);
          assert(!JSON.stringify(r).includes("token"));
          assert(!JSON.stringify(r).includes("after"));
        },
      );
      await t.test(
        "An object omitted from the active catalogue is rechecked even within the old 120-second freshness window",
        async () => {
          await clear();
          mode = "paused";
          const oid = account + "01";
          const result = await refreshVisibleMeta(actor, account, {
            objects: [],
            catalogueLevel: "campaign",
            manual: true,
          });
          assert.equal(result.updated, true);
          const paused = await db.metaAdObject.findUniqueOrThrow({
            where: { id: oid },
          });
          assert.equal(paused.status, "PAUSED");
          assert.equal(
            await db.metaAdDaily.count({ where: { accountId: account } }),
            0,
            "Offscreen state checks never invent financial coverage",
          );
          mode = "ok";
        },
      );
      await t.test(
        "Concurrent/focus refreshes respect the account cooldown and read-only users cannot query Meta",
        async () => {
          const before = reads;
          const results = await Promise.all([
            refreshVisibleMeta(actor, account, {
              objects: [],
              catalogueLevel: "campaign",
              manual: true,
            }),
            refreshVisibleMeta(actor, account, {
              objects: [],
              catalogueLevel: "campaign",
              manual: true,
            }),
          ]);
          assert(results.every((r) => r.updated === false));
          assert.equal(reads, before);
          await assert.rejects(
            () =>
              refreshVisibleMeta({ id: viewer.id, role: "OBSERVER" }, account, {
                objects: [],
                catalogueLevel: "campaign",
                manual: true,
              }),
            /permiso/,
          );
          assert.equal(reads, before);
        },
      );
      await t.test(
        "Disabled automatic accounts remain manual and foreign account rows do not enter the catalogue",
        async () => {
          await clear();
          await db.metaAdAccount.update({
            where: { id: account },
            data: { enabled: false },
          });
          const before = reads;
          const disabled = await refreshVisibleMeta(actor, account, {
            objects: [],
            catalogueLevel: "campaign",
          });
          assert.equal(disabled.automaticDisabled, true);
          assert.equal(reads, before);
          mode = "foreign";
          const refused = await refreshVisibleMeta(actor, account, {
            objects: [],
            catalogueLevel: "campaign",
            manual: true,
          });
          assert.equal(refused.updated, false);
          assert.equal(
            await db.metaAdObject.count({ where: { accountId: account } }),
            30,
          );
        },
      );
      await t.test(
        "A new credential revision discards the previous private catalogue cursor",
        async () => {
          const current = await db.metaConnection.findUniqueOrThrow({
            where: { id: connection.id },
          });
          await db.metaAdAccount.update({
            where: { id: account },
            data: {
              realtimeState: {
                revision: current.revision,
                catalogue: {
                  level: "campaign",
                  after: "old-cursor",
                  visited: [],
                  complete: false,
                  pages: 1,
                  count: 1,
                  checkedAt: old.toISOString(),
                },
              },
            },
          });
          await db.metaConnection.update({
            where: { id: connection.id },
            data: { revision: { increment: 1 } },
          });
          mode = "newRevision";
          const result = await refreshVisibleMeta(actor, account, {
            objects: [],
            catalogueLevel: "campaign",
            manual: true,
          });
          assert.equal(result.updated, true);
          assert.equal(result.catalogue?.count, 28);
        },
      );
      await t.test(
        "A connection revision change during the provider read fences all catalogue writes",
        async () => {
          await clear();
          mode = "revision";
          const before = await db.metaAdObject.findFirstOrThrow({
            where: { accountId: account },
            orderBy: { id: "asc" },
          });
          const refused = await refreshVisibleMeta(actor, account, {
            objects: [],
            catalogueLevel: "campaign",
            manual: true,
          });
          assert.equal(refused.updated, false);
          assert.match(refused.error ?? "", /conexión cambió/i);
          const after = await db.metaAdObject.findUniqueOrThrow({
            where: { id: before.id },
          });
          assert.equal(after.seenAt.valueOf(), before.seenAt.valueOf());
        },
      );
    } finally {
      globalThis.fetch = fetchBefore;
      await db.metaAdAccount.delete({ where: { id: account } });
      await db.metaConnection.delete({ where: { id: connection.id } });
      await db.metaWorkspaceGrant.deleteMany({ where: { userId: viewer.id } });
      await db.user.deleteMany({
        where: { id: { in: [owner.id, viewer.id] } },
      });
      await db.$disconnect();
    }
  },
);
