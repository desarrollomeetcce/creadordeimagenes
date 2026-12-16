import test from "node:test";
import assert from "node:assert/strict";
import { readActiveCatalogue } from "../lib/meta-ads/active-catalogue";
import { MetaReader } from "../lib/meta-ads/provider";
const row = (id: string, extra = {}) => ({
  id,
  account_id: "1",
  name: "Campaign " + id,
  status: "ACTIVE",
  effective_status: "ACTIVE",
  ...extra,
});
test("Active catalogue uses configured status and preserves non-delivering active objects", async () => {
  const calls: any[] = [];
  const value = await readActiveCatalogue(
    {
      get: async (op, q) => {
        calls.push([op, q]);
        return {
          data: [
            row("11", { effective_status: "WITH_ISSUES" }),
            row("12", { status: "PAUSED" }),
          ],
        };
      },
    },
    "1",
    "campaign",
  );
  assert.equal(value.objects.length, 1);
  assert.equal(value.objects[0].effectiveStatus, "WITH_ISSUES");
  assert(value.state.complete);
  assert.equal(calls[0][0], "campaigns");
  assert.equal(calls[0][1].configuredStatus, "ACTIVE");
});
test("Active catalogue pages in bounded batches and resumes without restarting history", async () => {
  const reads: (string | undefined)[] = [];
  const reader = {
    get: async (_op: any, q: any) => {
      reads.push(q.after);
      const n = q.after ? Number(q.after) : 0;
      return {
        data: [row(String(10 + n))],
        ...(n < 3 ? { after: String(n + 1) } : {}),
      };
    },
  };
  const first = await readActiveCatalogue(reader, "1", "campaign");
  assert.equal(first.state.complete, false);
  assert.equal(first.state.count, 3);
  const last = await readActiveCatalogue(reader, "1", "campaign", first.state);
  assert.equal(last.state.complete, true);
  assert.equal(last.state.count, 4);
  assert.deepEqual(reads, [undefined, "1", "2", "3"]);
});
test("Active catalogue rejects foreign accounts, duplicates, cursor cycles and propagates provider waits", async () => {
  for (const data of [
    [row("11", { account_id: "2" })],
    [row("11"), row("11")],
    [row("11", { effective_status: undefined })],
  ])
    await assert.rejects(() =>
      readActiveCatalogue({ get: async () => ({ data }) }, "1", "campaign"),
    );
  await assert.rejects(
    () =>
      readActiveCatalogue(
        { get: async () => ({ data: [], after: "repeat" }) },
        "1",
        "campaign",
      ),
    /cursor/,
  );
  const wait = new Error("provider quota");
  await assert.rejects(
    () =>
      readActiveCatalogue(
        {
          get: async () => {
            throw wait;
          },
        },
        "1",
        "campaign",
      ),
    (e) => e === wait,
  );
});
test("Configured-active provider reads are account-scoped GETs without a spend/effective-status filter", async () => {
  const original = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    const u = new URL(String(input));
    assert.equal(init?.method ?? "GET", "GET");
    assert.equal(u.pathname, "/v26.0/act_1/campaigns");
    assert.deepEqual(JSON.parse(u.searchParams.get("filtering")!), [
      { field: "status", operator: "IN", value: ["ACTIVE"] },
    ]);
    assert(!u.searchParams.has("effective_status"));
    assert(u.searchParams.get("fields")?.startsWith("account_id,"));
    return Response.json({ data: [] });
  };
  try {
    await new MetaReader("synthetic-hidden", "API", "v26.0").get("campaigns", {
      accountId: "1",
      configuredStatus: "ACTIVE",
    });
  } finally {
    globalThis.fetch = original;
  }
});

test("Paused catalogue has an independent cursor and includes newly discovered paused objects", async () => {
  const calls: any[] = [];
  const reader = {
    get: async (_op: any, q: any) => {
      calls.push(q);
      return {
        data: [row("91", { status: "PAUSED", effective_status: "PAUSED" })],
        ...(q.after ? {} : { after: "paused-page-2" }),
      };
    },
  };
  const first = await readActiveCatalogue(
    reader,
    "1",
    "campaign",
    undefined,
    "PAUSED",
    1,
  );
  assert.equal(first.state.complete, false);
  assert.equal(first.objects[0].status, "PAUSED");
  const next = await readActiveCatalogue(
    reader,
    "1",
    "campaign",
    first.state,
    "PAUSED",
    1,
  );
  assert.equal(next.state.complete, true);
  assert.equal(calls[1].after, "paused-page-2");
  assert.equal(calls[0].configuredStatus, "PAUSED");
  const active = await readActiveCatalogue(
    {
      get: async (_op, q) => {
        assert.equal(q?.after, undefined);
        return { data: [] };
      },
    },
    "1",
    "campaign",
    first.state,
  );
  assert.equal(active.state.count, 0);
});

import { catalogueFreshness } from "../lib/meta-ads/catalogue-freshness";
test("Selection freshness requires complete recent receipts for both states and every account", () => {
  const now = Date.now(),
    recent = {
      level: "campaign",
      complete: true,
      checkedAt: new Date(now).toISOString(),
    };
  const receipts = {
    one: { active: recent, paused: recent },
    two: { active: recent, paused: { ...recent, complete: false } },
  };
  assert.deepEqual(
    catalogueFreshness(receipts, ["one", "two", "two"], "campaign", now),
    { total: 2, active: 2, paused: 1 },
  );
  assert.deepEqual(
    catalogueFreshness(
      receipts,
      ["one", "two", "missing"],
      "campaign",
      now + 121000,
    ),
    { total: 3, active: 0, paused: 0 },
  );
  assert.deepEqual(catalogueFreshness(receipts, ["one"], "ad", now), {
    total: 1,
    active: 0,
    paused: 0,
  });
  assert.deepEqual(catalogueFreshness(receipts, ["one"], "campaign", now - 1), {
    total: 1,
    active: 0,
    paused: 0,
  });
});
