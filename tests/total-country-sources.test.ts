import test from "node:test";
import assert from "node:assert/strict";
import {
  bindTotalCountrySource,
  totalCountrySources,
} from "../lib/meta-ads/total-country-sources";
import { totalSourceBlocks } from "../lib/meta-ads/total-source-blocks";
const group = (country: string, value: number, currency = "PEN") => ({
  country,
  currency,
  hasData: true,
  days: { "2026-12-04": { sums: { sales: { value, known: 1 } } } },
});
const tables = [
  {
    tableId: "mexico",
    name: "México",
    groups: [group("MX", 3), group("HN", 1)],
  },
  {
    tableId: "honduras",
    name: "Honduras",
    groups: [group("HN", 4), group("HN", 2, "USD")],
  },
  { tableId: "paraguay", name: "Paraguay", groups: [group("PY", 3)] },
];
test("Binding one country selects its exact complete source, preserves currencies and every other country", () => {
  const before = structuredClone(tables);
  const values = bindTotalCountrySource([], "HN", "honduras");
  const blocks = totalSourceBlocks(tables, "", "", totalCountrySources(values));
  assert.deepEqual(
    blocks.map((b) => [b.table.tableId, b.country, b.currency]),
    [
      ["mexico", "MX", "PEN"],
      ["honduras", "HN", "PEN"],
      ["honduras", "HN", "USD"],
      ["paraguay", "PY", "PEN"],
    ],
  );
  assert.equal(
    blocks.find((b) => b.country === "PY")?.table.groups[0].days["2026-12-04"]
      .sums.sales.value,
    3,
  );
  assert.equal(
    totalSourceBlocks(tables, "HN", "PEN", totalCountrySources(values)).length,
    1,
  );
  assert.deepEqual(tables, before);
  const reset = bindTotalCountrySource(values, "HN", null);
  assert.equal(
    totalSourceBlocks(tables, "HN", "PEN", totalCountrySources(reset)).filter(
      (b) => b.table.groups.some((g) => g.country === "HN"),
    ).length,
    2,
  );
});
test("Bindings use exact country IDs, never sheet names, unrelated countries or duplicate source entries", () => {
  const values = bindTotalCountrySource(
    ["HN:mexico", "HN:honduras", "MX:mexico"],
    "HN",
    "honduras",
  );
  assert.equal(totalCountrySources(values).size, 2);
  assert.equal(
    totalCountrySources(["invalid", "honduras:foo", "mx:foo", "HN:"]).size,
    0,
  );
  const oddName = [{ ...tables[2], name: "México" }];
  assert.equal(totalSourceBlocks(oddName)[0].country, "PY");
  assert.equal(
    totalSourceBlocks(
      tables,
      "PY",
      "PEN",
      totalCountrySources(["HN:honduras", "PY:paraguay"]),
    )[0].table.tableId,
    "paraguay",
  );
});
