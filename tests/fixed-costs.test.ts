import test from "node:test";
import assert from "node:assert/strict";
import {
  costEntrySchema,
  costDate,
  costMonth,
  carryCostDate,
  previousCostMonth,
} from "../lib/fixed-costs";
test("cost calendar keeps actual dates and clamps recurring month ends", () => {
  assert.equal(previousCostMonth("2027-01"), "2026-12");
  assert.equal(carryCostDate("2026-01-31", "2026-02"), "2026-02-28");
  assert.equal(carryCostDate("2028-01-31", "2028-02"), "2028-02-29");
  assert.equal(costDate.safeParse("2026-02-30").success, false);
  assert.equal(costMonth.safeParse("2026-13").success, false);
});
test("cost entry rejects rounding loss, negative money and invalid fields", () => {
  const entry = {
    sheetId: "s",
    date: "2026-11-06",
    kind: "VARIABLE",
    concept: "Internet",
    amount: "99.90",
    currency: "PEN",
    paid: true,
  };
  assert.equal(costEntrySchema.parse(entry).amount, "99.90");
  for (const amount of ["-1", "1.001", "1e3", "NaN", "9999999999999"])
    assert.equal(
      costEntrySchema.safeParse({ ...entry, amount }).success,
      false,
    );
  assert.equal(
    costEntrySchema.safeParse({ ...entry, unexpected: true }).success,
    false,
  );
  assert.equal(
    costEntrySchema.safeParse({ ...entry, currency: "soles" }).success,
    false,
  );
});

test("income quantity times price is calculated exactly by the server, not trusted from amount", () => {
  const e = {
    sheetId: "s",
    date: "2026-11-06",
    kind: "VARIABLE",
    entryType: "INCOME",
    concept: "Diplomado",
    quantity: 3,
    unitPrice: "0.10",
    amount: "999",
    currency: "PEN",
    paid: true,
  };
  assert.equal(costEntrySchema.parse(e).amount, "0.30");
  assert.equal(
    costEntrySchema.safeParse({
      ...e,
      quantity: 2,
      unitPrice: "999999999999.99",
    }).success,
    false,
  );
  assert.equal(
    costEntrySchema.safeParse({ ...e, quantity: 1.5 }).success,
    false,
  );
});

test("ledger search ignores accents, case and repeated spaces; conversion is explicit and exact", async () => {
  const { costKey, convertedCost } = await import("../lib/cost-ledger");
  assert.equal(costKey("  TECNOLOGÍA   Perú "), costKey("tecnologia peru"));
  assert.equal(convertedCost("10.10", "0.20", "3.75", "USD", "PEN"), "38.63");
  assert.equal(convertedCost("10.10", "0.20", null, "USD", "PEN"), null);
  assert.equal(convertedCost("10.10", "0.20", null, "PEN", "PEN"), "10.30");
  assert.equal(convertedCost("10.10", "0.20", "0", "USD", "PEN"), null);
});

test("retired shared catalog choices are unavailable for new rows but unchanged history remains editable", async () => {
  const { costCatalogName } = await import("../lib/cost-ledger");
  const options = [
    { key: "educacion", name: "Educación", archivedAt: null },
    { key: "mercado", name: "Mercado", archivedAt: new Date() },
  ];
  assert.equal(costCatalogName(" educación ", options), "Educación");
  assert.equal(costCatalogName("Mercado", options), null);
  assert.equal(costCatalogName("Mercado", options, "Mercado"), "Mercado");
  assert.equal(costCatalogName("Mercado", options, "Educación"), null);
  assert.equal(costCatalogName("Otro", options, "Mercado"), null);
  assert.equal(costCatalogName("MERCADO", options, "Mercado"), "Mercado");
});

test("cost routes share catalogs across sheets, include newly created sheets and retire choices without deleting sheets", async () => {
  const { fixedCostRoutes } = await import("../lib/fixed-costs"),
    { NextRequest } = await import("next/server"),
    { db } = await import("../lib/db");
  const original = db.$transaction;
  let role = "OWNER";
  const sheets: any[] = [],
    options: any[] = [];
  const tx: any = {
    $executeRaw: async () => 0,
    $queryRaw: async () => [
      { id: "fixture-owner", role, status: "APPROVED", archivedAt: null },
    ],
    user: { findUnique: async () => ({ name: "Fixture" }) },
    auditEvent: { create: async ({ data }: any) => data },
    fixedCostGrant: { findUnique: async () => ({ permission: "VIEW" }) },
    fixedCostSheet: {
      create: async ({ data }: any) => {
        const row = {
          ...data,
          id: `sheet-${sheets.length}`,
          createdAt: new Date(),
        };
        sheets.push(row);
        return row;
      },
      findMany: async () => sheets,
    },
    fixedCostEntry: {
      findMany: async () => [],
      count: async () => 0,
      groupBy: async () => [],
    },
    fixedCostCategory: { findMany: async () => [] },
    fixedCostDraft: { findMany: async () => [], count: async () => 0 },
    fixedCostOption: {
      upsert: async ({ where, create, update }: any) => {
        const key = where.kind_key;
        let row = options.find((o) => o.kind === key.kind && o.key === key.key);
        if (row) Object.assign(row, update);
        else {
          row = { id: `option-${options.length}`, archivedAt: null, ...create };
          options.push(row);
        }
        return row;
      },
      updateMany: async ({ where, data }: any) => {
        const rows = options.filter(
          (o) =>
            o.kind === where.kind &&
            o.key === where.key &&
            o.archivedAt === null,
        );
        rows.forEach((o) => Object.assign(o, data));
        return { count: rows.length };
      },
      findMany: async ({ where }: any = {}) =>
        options.filter(
          (o) =>
            (where?.kind === undefined || o.kind === where.kind) &&
            (where?.archivedAt === undefined ||
              o.archivedAt === where.archivedAt),
        ),
    },
  };
  (db as any).$transaction = async (cb: any) => cb(tx);
  const call = async (path: string, method = "GET", body?: unknown) => {
    const r = await fixedCostRoutes(
      new NextRequest("http://localhost/api/fixed-costs" + path, { method }),
      ("fixed-costs" + path.split("?")[0]).split("/"),
      { id: "fixture-owner", role },
      async () => body,
    );
    return r.json();
  };
  try {
    await call("/sheets", "POST", { name: "Servidores" });
    await call("/sheets", "POST", { name: "Educación" });
    await call("/options", "POST", {
      kind: "PROJECT",
      names: ["Negocio A", "Negocio B"],
    });
    const query = "?from=2026-12-01&to=2026-12-31";
    for (const sheet of sheets) {
      const data = await call(query + "&sheet=" + sheet.id);
      assert.deepEqual(data.units.sort(), ["Educación", "Servidores"]);
      assert.deepEqual(data.projects, ["Negocio A", "Negocio B"]);
    }
    const id = options.find((o) => o.key === "servidores").id;
    await call("/options", "DELETE", { kind: "UNIT", name: "Servidores" });
    for (const sheet of sheets) {
      const data = await call(query + "&sheet=" + sheet.id);
      assert.deepEqual(data.units, ["Educación"]);
      assert.equal(data.sheets.length, 2);
    }
    await call("/options", "POST", { kind: "UNIT", names: ["Servidores"] });
    assert.equal(options.find((o) => o.key === "servidores").id, id);
    role = "USER";
    await assert.rejects(
      call("/options", "DELETE", { kind: "UNIT", name: "Educación" }),
      /acceso/,
    );
    assert.equal(options.find((o) => o.key === "educacion").archivedAt, null);
  } finally {
    (db as any).$transaction = original;
  }
});
