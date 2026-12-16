import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { db } from "../lib/db";
import { dashboard } from "../lib/meta-ads/dashboard";

test(
  "Country scopes stay exact through status, search, pagination and summary",
  {
    skip: !process.env.DATABASE_URL?.endsWith("/meta_catalogue_qa"),
  },
  async () => {
    const tag = randomUUID();
    const owner = await db.user.create({
      data: {
        name: "Country QA",
        email: tag + "@example.test",
        passwordHash: "synthetic",
        role: "OWNER",
        status: "APPROVED",
      },
    });
    const connection = await db.metaConnection.create({
      data: {
        ownerId: owner.id,
        name: "Country QA",
        transport: "API",
        apiVersion: "v26.0",
      },
    });
    const account = String(Date.now());
    const objectId = (level: string, id: string) =>
      account +
      { campaign: "1", adset: "2", ad: "3" }[level] +
      { co1: "01", co2: "02", co3: "03", pe: "04", none: "05" }[id];
    const old = new Date(Date.now() - 86400000);
    try {
      await db.metaAdAccount.create({
        data: {
          id: account,
          connectionId: connection.id,
          name: "Country QA",
          enabled: true,
          currency: "PEN",
          timezone: "America/Lima",
          selectionSince: old,
        },
      });
      const rows = [
        {
          id: "co1",
          aliasCountry: "CO",
          status: "ACTIVE",
          name: "Colombia curso uno",
        },
        {
          id: "co2",
          aliasCountry: "CO",
          status: "ACTIVE",
          name: "Colombia curso dos",
        },
        {
          id: "co3",
          aliasCountry: "CO",
          status: "PAUSED",
          name: "Colombia curso tres",
        },
        // Name and currency must not override explicit inventory association.
        {
          id: "pe",
          aliasCountry: "PE",
          status: "ACTIVE",
          name: "Colombia curso Peru",
        },
        {
          id: "none",
          aliasCountry: null,
          status: "ACTIVE",
          name: "Colombia curso sin pais",
        },
      ];
      for (const level of ["campaign", "adset", "ad"]) {
        await db.metaAdObject.createMany({
          data: rows.map((r) => ({
            ...r,
            id: objectId(level, r.id),
            accountId: account,
            level,
            effectiveStatus: r.status,
            selectedAt: old,
            seenAt: old,
          })),
        });
      }
      const actor = { id: owner.id, role: "OWNER" };
      for (const level of ["campaign", "adset", "ad"]) {
        const query = (extra: Record<string, string> = {}) =>
          dashboard(
            actor,
            new URLSearchParams({
              accounts: account,
              level,
              country: "CO",
              state: "all",
              summary: "1",
              ...extra,
            }),
          );
        const co = await query();
        assert.equal(co.total, 3);
        assert.equal(co.summary?.objects, 3);
        assert(co.items.every((r) => r.aliasCountry === "CO"));
        const first = await query({ limit: "1", page: "1" }),
          second = await query({ limit: "1", page: "2" });
        assert.equal(first.total, 3);
        assert.equal(second.total, 3);
        assert.notEqual(first.items[0].id, second.items[0].id);
        assert.equal(first.summary?.objects, 3);
        const active = await query({ state: "active" });
        assert.equal(active.total, 2);
        assert.equal(active.summary?.objects, 2);
        const search = await query({ q: "tres" });
        assert.equal(search.total, 1);
        assert.equal(search.items[0].status, "PAUSED");
        const noCountry = await query({ country: "__none" });
        assert.equal(noCountry.total, 1);
        assert.equal(noCountry.items[0].aliasCountry, null);
        assert.equal((await query({ country: "" })).total, 5);
        assert.equal((await query({ country: "PE" })).total, 1);
        const selection = await query({
          summarySelection: objectId(level, "pe"),
        });
        assert.equal(selection.summary?.objects, 0);
        await assert.rejects(query({ country: "Colombia" }), /País no válido/);
      }
      assert.equal(
        await db.metaAdObject.count({
          where: { accountId: account, aliasCountry: "CO" },
        }),
        9,
      );
    } finally {
      await db.metaAdAccount.deleteMany({ where: { id: account } });
      await db.metaConnection.delete({ where: { id: connection.id } });
      await db.user.delete({ where: { id: owner.id } });
      await db.$disconnect();
    }
  },
);
