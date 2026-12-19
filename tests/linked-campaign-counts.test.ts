import test from "node:test";
import assert from "node:assert/strict";
import { db } from "../lib/db";
import { linkedCampaignCountryCounts } from "../lib/meta-ads/linked-campaign-counts";
test("country delivery counts use campaign identities and period spend without current status or page filters", async () => {
  const original = db.metaAdObject.groupBy;
  const queries: any[] = [];
  (db.metaAdObject as any).groupBy = async (q: any) => {
    queries.push(q);
    if (q.where.status === "ACTIVE")
      return [
        { aliasCountry: "PE", _count: { _all: 2 } },
        { aliasCountry: "MX", _count: { _all: 1 } },
      ];
    return [
      { aliasCountry: "BO", _count: { _all: 3 } },
      { aliasCountry: "PE", _count: { _all: 1 } },
    ];
  };
  try {
    const counts = await linkedCampaignCountryCounts(["one", "two"], {
      accounts: [
        { id: "one", timezone: "America/Lima" },
        { id: "two", timezone: "America/Mexico_City" },
        { id: "not-authorized", timezone: "UTC" },
      ],
      period: "custom",
      since: "2026-12-18",
      until: "2026-12-18",
    });
    assert.deepEqual(counts, [
      { country: "BO", active: 0, delivered: 3 },
      { country: "MX", active: 1, delivered: 0 },
      { country: "PE", active: 2, delivered: 1 },
    ]);
    const q = queries[1];
    assert.deepEqual(q.by, ["aliasCountry"]);
    assert.equal(q.where.level, "campaign");
    assert.equal(q.where.status, undefined);
    assert.equal(q.where.effectiveStatus, undefined);
    assert.equal(q.where.id, undefined);
    assert.deepEqual(q.where.accountId, { in: ["one", "two"] });
    assert.equal(q.where.alias.is.inventorySheet.is.archivedAt, null);
    const predicates = q.where.AND[0].OR;
    assert.equal(predicates.length, 2);
    for (const p of predicates) {
      assert.deepEqual(p.daily.some.day, {
        gte: "2026-12-18",
        lte: "2026-12-18",
      });
      assert.deepEqual(p.daily.some.spend, { gt: 0 });
      assert.equal(p.daily.some.scope, "7d_click,1d_view|impression");
      assert.equal(p.daily.some.accountId, p.accountId);
    }
    queries.length = 0;
    assert.deepEqual(await linkedCampaignCountryCounts([]), []);
    assert.equal(queries.length, 0);
    assert.deepEqual(await linkedCampaignCountryCounts(["one"]), [
      { country: "PE", active: 2 },
      { country: "MX", active: 1 },
    ]);
    assert.equal(queries.length, 1);
  } finally {
    (db.metaAdObject as any).groupBy = original;
  }
});
