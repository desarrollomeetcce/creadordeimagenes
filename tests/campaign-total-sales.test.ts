import test from "node:test";
import assert from "node:assert/strict";
import { campaignSalesPeriod } from "../lib/meta-ads/campaign-performance";
const since = "2026-12-03",
  until = "2026-12-04";
const entries = [since, until].map((day) => ({
  inventory: "sheet",
  name: "Curso",
  country: "PE",
  day,
  sales: 1,
  partial: false,
}));
test("Campaign total sales assess every risk level despite repeated campaign links, without double-counting sales", () => {
  for (const [spend, cac, status] of [
    [40, 20, "WITHIN"],
    [80, 40, "ALERT"],
    [110, 55, "SEVERE"],
    [140, 70, "CRITICAL"],
  ] as const) {
    const v = campaignSalesPeriod(
      [...entries, ...entries],
      since,
      until,
      spend,
      100,
      true,
      3,
      true,
    );
    assert.equal(v.sales, 2);
    assert.equal(v.cac, cac);
    assert.equal(v.status, status);
    assert.equal(v.effectiveness, 2);
    assert.equal(v.statusReason, "");
    assert(!v.provisional);
    const one = campaignSalesPeriod(
      entries,
      since,
      until,
      spend,
      100,
      true,
      1,
      true,
    );
    assert.deepEqual({ ...v, sharedCampaigns: 1 }, one);
  }
});
test("Repeated links preserve provisional, absent, zero, currency and Meta coverage safeguards", () => {
  const period = (
    rows = entries,
    available = true,
    currency = "PEN",
    linked = true,
  ) =>
    campaignSalesPeriod(rows, since, until, 140, 100, available, 3, linked, {
      currency,
    });
  const partial = period(entries.slice(0, 1));
  assert.equal(partial.cac, 140);
  assert.equal(partial.status, "CRITICAL");
  assert(partial.provisional);
  const missing = period([]);
  assert.equal(missing.sales, null);
  assert.equal(missing.cac, null);
  assert.equal(missing.status, "CRITICAL");
  assert(missing.provisional);
  const zero = period(entries.map((e) => ({ ...e, sales: 0 })));
  assert.equal(zero.sales, 0);
  assert.equal(zero.cac, null);
  assert.equal(zero.status, "CRITICAL");
  assert(!zero.provisional);
  assert.equal(period(entries, false).status, "PENDING");
  assert.equal(period(entries, false).cac, null);
  assert.equal(period(entries, true, "USD").status, "PENDING");
  assert.equal(period(entries, true, "PEN", false).sales, null);
  assert.equal(period(entries, true, "PEN", false).status, "PENDING");
  const custom = campaignSalesPeriod(
    entries,
    since,
    until,
    24,
    100,
    true,
    3,
    true,
    { rules: { review: 5, severe: 10, critical: 15, zero: 25 } },
  );
  assert.equal(custom.status, "SEVERE");
});
