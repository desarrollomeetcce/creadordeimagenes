import test from "node:test";
import assert from "node:assert/strict";
import {
  workbookTabModule,
  workbookTabUrl,
  parseWorkbookTabLink,
} from "../lib/meta-ads/workbook-tab-link";
test("Workbook links identify exact real sheets for each module, without shared browser-location writes", () => {
  for (const kind of ["TABLE", "TOTALS", "INVENTORY", "ADVISORS"] as const) {
    const tab = { id: "sheet_123-test", kind };
    const url = new URL(workbookTabUrl(tab), "https://example.test");
    assert.equal(url.origin, "https://example.test");
    assert.deepEqual(parseWorkbookTabLink(url.searchParams), tab);
    assert.equal(
      url.searchParams.get("view"),
      kind === "INVENTORY"
        ? "inventory"
        : kind === "ADVISORS"
          ? "advisors"
          : "products",
    );
    assert.equal(
      workbookTabModule(kind),
      kind === "INVENTORY"
        ? "inventory"
        : kind === "ADVISORS"
          ? "advisors"
          : "sales",
    );
  }
  for (const params of [
    "workbookSheet=https://bad.example&workbookKind=TABLE",
    "workbookSheet=abc&workbookKind=UNKNOWN",
    "workbookKind=TOTALS",
    "workbookSheet=../../foreign&workbookKind=TABLE",
  ])
    assert.equal(parseWorkbookTabLink(new URLSearchParams(params)), null);
});
