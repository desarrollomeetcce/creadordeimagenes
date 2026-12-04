import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { db } from "../lib/db";
import { effectivenessTotals } from "../lib/meta-ads/effectiveness-totals";
import { totalSourceBlocks } from "../lib/meta-ads/total-source-blocks";
import { encryptKey } from "../lib/crypto";
test("Totales: bloques vacíos sin perder B/BM, ceros o N.A. ni cambiar los datos", async (t) => {
  assert(
    process.env.DATABASE_URL?.includes("library_organization_test") &&
      process.env.DATABASE_URL.includes("/workspace/work/pgdata"),
  );
  const tag = randomUUID(),
    u = await db.user.create({
      data: {
        name: "QA Totales",
        email: "totals-view-" + tag + "@example.test",
        role: "OWNER",
        status: "APPROVED",
        passwordHash: "synthetic",
      },
    }),
    lists = await Promise.all(
      ["INVENTORY", "TOTALS"].map((kind) =>
        db.metaEffectivenessSheet.create({
          data: { kind, name: "QA totales " + kind + " " + tag },
        }),
      ),
    ),
    tables = await Promise.all(
      ["AR", "GT"].map((country) =>
        db.metaAliasTable.create({
          data: {
            name: "QA " + country + " " + tag,
            defaultCountry: country,
            defaultCurrency: "PEN",
          },
        }),
      ),
    ),
    ids = tables.map((t) => t.id),
    aliases = await Promise.all(
      tables.map((t) =>
        db.metaAlias.create({
          data: {
            tableId: t.id,
            inventorySheetId: lists[0].id,
            name: "QA curso " + tag,
          },
        }),
      ),
    ),
    rows = await Promise.all(
      aliases.map((a) =>
        db.metaEffectivenessRow.create({
          data: {
            aliasId: a.id,
            country: "",
            currency: "",
            displayCurrency: "PEN",
          },
        }),
      ),
    ),
    connection = await db.metaConnection.create({
      data: {
        ownerId: u.id,
        name: "QA totales " + tag,
        transport: "API",
        encryptedToken: encryptKey("synthetic-totals-token", "meta:pending"),
      },
    }),
    accountId = String(Date.now()) + "91",
    objectId = accountId + "1";
  const original = globalThis.fetch;
  globalThis.fetch = async () => {
    throw Error("No real provider calls");
  };
  try {
    await db.metaAdAccount.create({
      data: {
        id: accountId,
        connectionId: connection.id,
        name: "QA",
        currency: "PEN",
        timezone: "America/Lima",
      },
    });
    await db.metaAdObject.create({
      data: {
        id: objectId,
        accountId,
        level: "campaign",
        name: "QA",
        aliasId: aliases[0].id,
        aliasCountry: "AR",
        status: "ACTIVE",
      },
    });
    await db.metaAdDaily.create({
      data: {
        objectId,
        accountId,
        day: "2026-10-20",
        scope: "7d_click,1d_view|impression",
        spend: 15,
        actions: { "onsite_conversion.messaging_conversation_started_7d": 10 },
      },
    });
    for (let i = 0; i < 2; i++) {
      await db.metaEffectivenessRow.create({
        data: {
          aliasId: aliases[i].id,
          country: tables[i].defaultCountry,
          currency: "",
          displayCurrency: "PEN",
          days: {
            create: { day: "2026-10-20", sales: 0, salesOverridden: true },
          },
        },
      });
      await db.metaManualBaseDay.create({
        data: {
          tableId: tables[i].id,
          country: tables[i].defaultCountry,
          day: "2026-10-20",
          state: "VALUE",
          allocations: [{ advisorId: null, quantity: 100 + i * 100 }],
        },
      });
    }
    await t.test(
      "Whole country sales include unassigned presentation currency while explicit foreign currencies and pending money remain separate",
      async () => {
        const extra = await db.metaAlias.create({
          data: {
            tableId: tables[0].id,
            inventorySheetId: lists[0].id,
            name: "Sin moneda " + tag,
          },
        });
        const row = await db.metaEffectivenessRow.create({
          data: {
            aliasId: extra.id,
            country: "AR",
            currency: "",
            displayCurrency: "",
            days: {
              create: {
                day: "2026-10-20",
                sales: 2,
                salesOverridden: true,
                annotations: { spend: { value: 11 } },
              },
            },
          },
        });
        const first = await db.metaEffectivenessRow.findFirstOrThrow({
          where: { aliasId: aliases[0].id, country: "AR", currency: "" },
        });
        const old = await db.metaEffectivenessDay.findUniqueOrThrow({
          where: { rowId_day: { rowId: first.id, day: "2026-10-20" } },
        });
        try {
          await db.metaEffectivenessDay.update({
            where: { rowId_day: { rowId: first.id, day: "2026-10-20" } },
            data: { sales: 1 },
          });
          const data = await effectivenessTotals(
            u,
            tables[0].id,
            "2026-10-20",
            "2026-10-20",
            lists[1].id,
            ["AR"],
          );
          const pen = data.groups.find(
            (g) => g.country === "AR" && g.currency === "PEN",
          )!;
          assert.equal(pen.days["2026-10-20"].sums.sales.value, 3);
          assert.equal(pen.unassignedCurrencyRows, 1);
          assert.equal(pen.days["2026-10-20"].sums.spend.value, null);
          assert(pen.days["2026-10-20"].sums.spend.pending);
          assert(
            !data.groups.some((g) => g.country === "AR" && g.currency === ""),
          );
          assert.equal(
            (
              await db.metaEffectivenessRow.findUniqueOrThrow({
                where: { id: row.id },
              })
            ).displayCurrency,
            "",
          );
          await db.metaAliasTable.update({
            where: { id: tables[0].id },
            data: { defaultCurrency: "" },
          });
          const noDefault = await effectivenessTotals(
            u,
            tables[0].id,
            "2026-10-20",
            "2026-10-20",
            lists[1].id,
            ["AR"],
          );
          assert.equal(
            noDefault.groups.find(
              (g) => g.country === "AR" && g.currency === "PEN",
            )!.days["2026-10-20"].sums.sales.value,
            3,
          );
          await db.metaAliasTable.update({
            where: { id: tables[0].id },
            data: { defaultCurrency: "PEN" },
          });
          await db.metaEffectivenessRow.update({
            where: { id: row.id },
            data: { displayCurrency: "USD" },
          });
          const distinct = await effectivenessTotals(
            u,
            tables[0].id,
            "2026-10-20",
            "2026-10-20",
            lists[1].id,
            ["AR"],
          );
          assert.equal(
            distinct.groups.find(
              (g) => g.country === "AR" && g.currency === "PEN",
            )!.days["2026-10-20"].sums.sales.value,
            1,
          );
          assert.equal(
            distinct.groups.find(
              (g) => g.country === "AR" && g.currency === "USD",
            )!.days["2026-10-20"].sums.sales.value,
            2,
          );
        } finally {
          await db.metaAliasTable.update({
            where: { id: tables[0].id },
            data: { defaultCurrency: "PEN" },
          });
          await db.metaEffectivenessDay.update({
            where: { rowId_day: { rowId: first.id, day: "2026-10-20" } },
            data: { sales: old.sales },
          });
          await db.metaEffectivenessRow.delete({ where: { id: row.id } });
          await db.metaAlias.delete({ where: { id: extra.id } });
        }
      },
    );
    await t.test(
      "Totales uses current whole-sheet sales instead of a stale historical count, retaining history as fallback",
      async () => {
        const row = await db.metaEffectivenessRow.findFirstOrThrow({
          where: { aliasId: aliases[0].id, country: "AR", currency: "" },
        });
        await db.metaEffectivenessDay.create({
          data: {
            rowId: row.id,
            day: "2026-11-01",
            sales: 3,
            salesOverridden: true,
          },
        });
        await db.metaEffectivenessTotalDay.createMany({
          data: ["2026-11-01", "2026-11-02"].map((day) => ({
            sheetId: lists[1].id,
            tableId: tables[0].id,
            country: "AR",
            currency: "PEN",
            day,
            values: { historicalSales: 1, historicalSalesImport: "synthetic" },
          })),
        });
        const data = await effectivenessTotals(
          u,
          tables[0].id,
          "2026-11-01",
          "2026-11-02",
          lists[1].id,
          ["AR"],
        );
        const group = data.groups.find(
          (g) => g.country === "AR" && g.currency === "PEN",
        )!;
        assert.equal(group.days["2026-11-01"].sums.sales.value, 3);
        assert.equal(group.days["2026-11-01"].historicalSales, false);
        assert.equal(group.days["2026-11-02"].sums.sales.value, 1);
        assert.equal(group.days["2026-11-02"].historicalSales, true);
        const imported = await db.metaEffectivenessTotalDay.findFirstOrThrow({
          where: {
            sheetId: lists[1].id,
            tableId: tables[0].id,
            day: "2026-11-01",
          },
        });
        assert.equal((imported.values as any).historicalSales, 1);
        await db.metaEffectivenessDay.update({
          where: { rowId_day: { rowId: row.id, day: "2026-11-01" } },
          data: { sales: 0 },
        });
        const zero = await effectivenessTotals(
          u,
          tables[0].id,
          "2026-11-01",
          "2026-11-01",
          lists[1].id,
          ["AR"],
        );
        assert.equal(
          zero.groups.find((g) => g.country === "AR")!.days["2026-11-01"].sums
            .sales.value,
          0,
        );
        await db.metaEffectivenessDay.update({
          where: { rowId_day: { rowId: row.id, day: "2026-11-01" } },
          data: { annotations: { sales: { value: "NA" } } },
        });
        const na = await effectivenessTotals(
          u,
          tables[0].id,
          "2026-11-01",
          "2026-11-01",
          lists[1].id,
          ["AR"],
        );
        assert.equal(
          na.groups.find((g) => g.country === "AR")!.days["2026-11-01"].sums
            .sales.value,
          null,
        );
        assert.equal(
          na.groups.find((g) => g.country === "AR")!.days["2026-11-01"]
            .historicalSales,
          false,
        );
        await db.metaEffectivenessDay.deleteMany({
          where: { rowId: row.id, day: "2026-11-01" },
        });
        await db.metaEffectivenessTotalDay.deleteMany({
          where: {
            sheetId: lists[1].id,
            tableId: tables[0].id,
            day: { in: ["2026-11-01", "2026-11-02"] },
          },
        });
      },
    );
    await t.test(
      "Argentina y Guatemala muestran un bloque con datos; no se elimina la fila original",
      async () => {
        for (const table of tables) {
          const data = await effectivenessTotals(
            u,
            table.id,
            "2026-10-01",
            "2026-11-02",
            lists[1].id,
          );
          assert.equal(data.groups.length, 2);
          const blocks = totalSourceBlocks([data]);
          assert.equal(blocks.length, 1);
          assert.equal(blocks[0].country, table.defaultCountry);
        }
        assert.equal(
          await db.metaEffectivenessRow.count({
            where: { id: { in: rows.map((r) => r.id) } },
          }),
          2,
        );
      },
    );
    await t.test(
      "B Meta y BM son distintos; vacíos de BM no se inventan ni se desplazan",
      async () => {
        const data = await effectivenessTotals(
            u,
            tables[0].id,
            "2026-10-01",
            "2026-11-02",
            lists[1].id,
          ),
          g = data.groups.find((g) => g.country === "AR")!;
        assert.equal(g.days["2026-10-20"].sums.base.value, 10);
        assert.equal(g.days["2026-10-20"].manual.baseManual, 100);
        assert.equal(g.days["2026-10-19"].manual.baseManual, undefined);
        assert.equal(g.days["2026-10-31"].manual.baseManual, undefined);
        assert.equal(g.days["2026-10-20"].sums.spend.value, 15);
        assert.equal(g.days["2026-10-20"].sums.sales.value, 0);
      },
    );
    await t.test(
      "Estadísticas diarias evalúan país/fecha con GM manual separado del gasto Meta",
      async () => {
        const entry = await db.metaEffectivenessTotalDay.create({
          data: {
            sheetId: lists[1].id,
            tableId: tables[0].id,
            country: "AR",
            currency: "PEN",
            day: "2026-10-20",
            values: { totalSpend: 70 },
          },
        });
        try {
          const data = await effectivenessTotals(
            u,
            tables[0].id,
            "2026-10-20",
            "2026-10-20",
            lists[1].id,
          );
          const d = data.groups.find((g) => g.country === "AR")!.days[
            "2026-10-20"
          ];
          assert.equal(d.dailyStatistics.manual.status, "CRITICAL");
          assert.equal(d.dailyStatistics.manual.cac, null);
          assert.equal(d.dailyStatistics.automatic.status, "TESTING");
          assert.equal(d.dailyStatistics.automatic.cac, null);
        } finally {
          await db.metaEffectivenessTotalDay.deleteMany({
            where: {
              sheetId: entry.sheetId,
              tableId: entry.tableId,
              country: entry.country,
              currency: entry.currency,
              day: entry.day,
            },
          });
        }
      },
    );
    await t.test(
      "CAC original de Meta permanece separado de ajustes manuales de gasto",
      async () => {
        const row = await db.metaEffectivenessRow.findFirstOrThrow({
          where: { aliasId: aliases[0].id, country: "AR" },
        });
        const cell = await db.metaEffectivenessDay.findUniqueOrThrow({
          where: { rowId_day: { rowId: row.id, day: "2026-10-20" } },
        });
        try {
          await db.metaEffectivenessDay.update({
            where: { rowId_day: { rowId: cell.rowId, day: cell.day } },
            data: { annotations: { spend: { value: 999, currency: "PEN" } } },
          });
          const data = await effectivenessTotals(
            u,
            tables[0].id,
            "2026-10-20",
            "2026-10-20",
            lists[1].id,
          );
          const day = data.groups.find((g) => g.country === "AR")!.days[
            "2026-10-20"
          ];
          assert.equal(day.sums.spend.value, 999);
          assert.equal(day.metaSums.spend.value, 15);
          assert.equal(day.metaSums.base.value, 10);
        } finally {
          await db.metaEffectivenessDay.update({
            where: { rowId_day: { rowId: cell.rowId, day: cell.day } },
            data: { annotations: cell.annotations as any },
          });
        }
      },
    );
    await t.test(
      "Una fecha sin datos conserva solo el país conocido; Sin país explícito sigue consultable",
      async () => {
        const data = await effectivenessTotals(
          u,
          tables[0].id,
          "2026-11-01",
          "2026-11-02",
          lists[1].id,
        );
        assert.equal(totalSourceBlocks([data]).length, 1);
        assert.equal(totalSourceBlocks([data])[0].country, "AR");
        assert.equal(totalSourceBlocks([data], "__none")[0].country, "");
      },
    );
    await t.test(
      "Datos reales en bloque sin país, incluido cero y N.A., se conservan",
      async () => {
        await db.metaEffectivenessDay.create({
          data: {
            rowId: rows[0].id,
            day: "2026-10-21",
            sales: 0,
            salesOverridden: true,
          },
        });
        let data = await effectivenessTotals(
          u,
          tables[0].id,
          "2026-10-01",
          "2026-11-02",
          lists[1].id,
        );
        assert.equal(totalSourceBlocks([data]).length, 2);
        await db.metaEffectivenessDay.delete({
          where: { rowId_day: { rowId: rows[0].id, day: "2026-10-21" } },
        });
        await db.metaEffectivenessDay.create({
          data: {
            rowId: rows[0].id,
            day: "2026-10-22",
            annotations: { sales: { value: "NA" } },
          },
        });
        data = await effectivenessTotals(
          u,
          tables[0].id,
          "2026-10-01",
          "2026-11-02",
          lists[1].id,
        );
        assert.equal(totalSourceBlocks([data]).length, 2);
      },
    );
    await t.test(
      "Inactivar hoy conserva ventas y base del período histórico",
      async () => {
        await db.metaEffectivenessState.create({
          data: { aliasId: aliases[0].id, country: "AR", active: false },
        });
        try {
          const data = await effectivenessTotals(
            u,
            tables[0].id,
            "2026-10-01",
            "2026-11-02",
            lists[1].id,
          );
          const g = data.groups.find((g) => g.country === "AR")!;
          assert.equal(g.days["2026-10-20"].sums.sales.value, 0);
          assert.equal(g.days["2026-10-20"].sums.base.value, 10);
          assert.equal(g.days["2026-10-20"].manual.baseManual, 100);
          assert.equal(
            totalSourceBlocks([data]).filter((b) => b.country === "AR").length,
            1,
          );
          assert.equal(
            (
              await db.metaEffectivenessState.findUniqueOrThrow({
                where: {
                  aliasId_country: { aliasId: aliases[0].id, country: "AR" },
                },
              })
            ).active,
            false,
          );
        } finally {
          await db.metaEffectivenessState.deleteMany({
            where: { aliasId: aliases[0].id },
          });
        }
      },
    );
  } finally {
    globalThis.fetch = original;
    await db.metaAdAccount.deleteMany({ where: { id: accountId } });
    await db.metaConnection.delete({ where: { id: connection.id } });
    await db.metaManualBaseDay.deleteMany({ where: { tableId: { in: ids } } });
    await db.metaEffectivenessTotalDay.deleteMany({
      where: { sheetId: lists[1].id },
    });
    await db.metaEffectivenessRow.deleteMany({
      where: { alias: { tableId: { in: ids } } },
    });
    await db.metaAlias.deleteMany({ where: { tableId: { in: ids } } });
    await db.metaAliasTable.deleteMany({ where: { id: { in: ids } } });
    await db.metaEffectivenessSheet.deleteMany({
      where: { id: { in: lists.map((l) => l.id) } },
    });
    await db.user.delete({ where: { id: u.id } });
    await db.$disconnect();
  }
});
