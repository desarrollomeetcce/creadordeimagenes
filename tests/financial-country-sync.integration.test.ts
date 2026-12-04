import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { db } from "../lib/db";
import {
  changeEffectivenessIdentity,
  setEffectivenessColumns,
  effectiveness,
} from "../lib/meta-ads/effectiveness";
import {
  activationSettings,
  inventoryActivationDirectory,
} from "../lib/meta-ads/inventory-sheet-activation";
import { retainPausedSalesRows } from "../lib/meta-ads/paused-sales-retention";
test("Financial country correction synchronizes local states/tasks/Meta labels without delivery mutations", async (t) => {
  assert(
    process.env.DATABASE_URL?.includes("library_organization_test") &&
      process.env.DATABASE_URL.includes("/workspace/work/pgdata"),
  );
  const tag = randomUUID(),
    day = "2026-12-03";
  const owner = await db.user.create({
    data: {
      email: `country-${tag}@example.test`,
      name: "QA",
      role: "OWNER",
      status: "APPROVED",
      passwordHash: "synthetic",
    },
  });
  const inventory = await db.metaEffectivenessSheet.create({
    data: { kind: "INVENTORY", name: tag },
  });
  const table = await db.metaAliasTable.create({
    data: { name: tag, defaultCountry: "HN", defaultCurrency: "PEN" },
  });
  const connection = await db.metaConnection.create({
    data: { ownerId: owner.id, name: tag, transport: "API" },
  });
  const accountId = String(Date.now()) + "51";
  await db.metaAdAccount.create({
    data: {
      id: accountId,
      name: tag,
      connectionId: connection.id,
      currency: "PEN",
      timezone: "America/Lima",
    },
  });
  const person = await db.metaEffectivenessSheet.create({
    data: { kind: "ADVISORS", name: "People " + tag },
  });
  const advisor = await db.metaAdvisor.create({
    data: { name: "QA", sheetId: person.id },
  });
  const aliases: string[] = [];
  const create = async (active: boolean, days = true) => {
    const alias = await db.metaAlias.create({
      data: {
        name: randomUUID(),
        tableId: table.id,
        inventorySheetId: inventory.id,
      },
    });
    aliases.push(alias.id);
    const row = await db.metaEffectivenessRow.create({
      data: {
        aliasId: alias.id,
        country: "HN",
        currency: "",
        displayCurrency: "PEN",
        advisorId: advisor.id,
        days: days
          ? { create: { day, sales: 3, salesOverridden: true } }
          : undefined,
      },
    });
    const state = await db.metaEffectivenessState.create({
      data: {
        aliasId: alias.id,
        country: "HN",
        active,
        revision: 2,
        events: {
          create: {
            actorId: owner.id,
            active,
            createdAt: new Date("2026-11-01T12:00:00Z"),
            snapshot: { priorActive: !active },
          },
        },
      },
    });
    const id = String(Date.now()) + String(aliases.length);
    await db.metaAdObject.create({
      data: {
        id,
        accountId,
        level: "campaign",
        name: tag,
        aliasId: alias.id,
        aliasCountry: "HN",
        advisorId: advisor.id,
        status: active ? "ACTIVE" : "PAUSED",
        effectiveStatus: active ? "ACTIVE" : "PAUSED",
      },
    });
    await db.metaAdDaily.create({
      data: {
        objectId: id,
        accountId,
        day,
        spend: 15,
        scope: "7d_click,1d_view|impression",
        actions: { "onsite_conversion.messaging_conversation_started_7d": 10 },
      },
    });
    const config = await db.metaEffectivenessSheet.findUniqueOrThrow({
      where: { id: inventory.id },
    });
    const settings = activationSettings(config.config);
    settings.renamedTableCountries[table.id] = "HN";
    settings.rows[alias.id + "|HN"] = {
      pinned: true,
      campaignTask: "FLOW",
      metaOrigin: { accountIds: [accountId], campaignIds: [id] },
    };
    await db.metaEffectivenessSheet.update({
      where: { id: inventory.id },
      data: { config: { inventoryActivation: settings as any } },
    });
    return { alias, row, state, id };
  };
  const fetcher = globalThis.fetch;
  globalThis.fetch = async () => {
    throw Error("No real Meta/IA calls");
  };
  try {
    await t.test(
      "HN→PY keeps state/event identity, manual sales/advisor/currency and exact campaign data",
      async () => {
        const x = await create(true),
          before = await db.metaAdObject.findUniqueOrThrow({
            where: { id: x.id },
          });
        await changeEffectivenessIdentity(owner, {
          aliasId: x.alias.id,
          fromCountry: "HN",
          country: "PY",
          fromCurrency: "PEN",
          currency: "PEN",
          revision: x.row.revision,
        });
        const after = await db.metaAdObject.findUniqueOrThrow({
          where: { id: x.id },
        });
        assert.deepEqual(after, { ...before, aliasCountry: "PY" });
        const state = await db.metaEffectivenessState.findUniqueOrThrow({
          where: { id: x.state.id },
          include: { events: true },
        });
        assert.equal(state.country, "PY");
        assert.equal(state.active, true);
        assert(
          state.events.some(
            (e) => e.createdAt.toISOString() === "2026-11-01T12:00:00.000Z",
          ),
        );
        const row = await db.metaEffectivenessRow.findUniqueOrThrow({
          where: { id: x.row.id },
          include: { days: true },
        });
        assert.equal(row.country, "PY");
        assert.equal(row.advisorId, advisor.id);
        assert.equal(row.days[0].sales, 3);
        assert.equal(row.displayCurrency, "PEN");
        const sheet = await effectiveness(owner, table.id, day, day);
        const py = sheet.rows.find(
          (r) => r.aliasId === x.alias.id && r.country === "PY",
        )!;
        assert(py.active);
        assert(py.metaActive);
        assert.equal(py.days[day].base, 10);
        assert.equal(py.days[day].spend, 15);
        const controls = activationSettings(
          (
            await db.metaEffectivenessSheet.findUniqueOrThrow({
              where: { id: inventory.id },
            })
          ).config,
        ).rows;
        assert.equal(controls[x.alias.id + "|PY"].campaignTask, "FLOW");
        assert.equal(controls[x.alias.id + "|HN"], undefined);
        const directory = await inventoryActivationDirectory(owner, {
          listId: inventory.id,
        });
        assert(
          directory.columns.some(
            (c) => c.tableId === table.id && c.country === "PY",
          ),
        );
        assert(
          !(directory.countryIssues ?? []).some(
            (i) => i.aliasId === x.alias.id && i.country === "PY",
          ),
        );
        await assert.rejects(
          changeEffectivenessIdentity(owner, {
            aliasId: x.alias.id,
            fromCountry: "HN",
            country: "AR",
            fromCurrency: "PEN",
            currency: "PEN",
            revision: x.row.revision,
          }),
        );
      },
    );
    await t.test(
      "Inactive source remains inactive and visible in its corrected country",
      async () => {
        const x = await create(false);
        await changeEffectivenessIdentity(owner, {
          aliasId: x.alias.id,
          fromCountry: "HN",
          country: "PY",
          fromCurrency: "PEN",
          currency: "PEN",
          revision: 0,
        });
        const row = (await effectiveness(owner, table.id, day, day)).rows.find(
          (r) => r.aliasId === x.alias.id,
        )!;
        assert.equal(row.active, false);
        assert.equal(row.country, "PY");
        assert.equal(
          (await db.metaAdObject.findUniqueOrThrow({ where: { id: x.id } }))
            .status,
          "PAUSED",
        );
      },
    );
    await t.test(
      "Previously paused destination keeps its history; correction retains current source activity and stops later false reconciliation",
      async () => {
        const x = await create(true);
        const dest = await db.metaEffectivenessState.create({
          data: {
            aliasId: x.alias.id,
            country: "PY",
            active: false,
            events: {
              create: {
                actorId: owner.id,
                active: false,
                snapshot: { priorActive: true },
              },
            },
          },
        });
        await changeEffectivenessIdentity(owner, {
          aliasId: x.alias.id,
          fromCountry: "HN",
          country: "PY",
          fromCurrency: "PEN",
          currency: "PEN",
          revision: 0,
        });
        assert.equal(
          (
            await db.metaEffectivenessState.findUniqueOrThrow({
              where: { id: dest.id },
            })
          ).active,
          true,
        );
        assert.equal(
          await db.metaEffectivenessEvent.count({
            where: { stateId: dest.id },
          }),
          2,
        );
        const observedAt = new Date();
        await db.metaAdObject.update({
          where: { id: x.id },
          data: { seenAt: observedAt },
        });
        await db.$transaction((tx) =>
          retainPausedSalesRows(tx, [x.id], observedAt),
        );
        assert.equal(
          (
            await db.metaEffectivenessState.findUniqueOrThrow({
              where: { id: dest.id },
            })
          ).active,
          true,
        );
      },
    );
    await t.test(
      "Empty source reuses a historical destination without disabling its live campaign or replacing sales",
      async () => {
        const x = await create(true, false);
        const target = await db.metaEffectivenessRow.create({
          data: {
            aliasId: x.alias.id,
            country: "PY",
            currency: "",
            displayCurrency: "PEN",
            advisorId: advisor.id,
            days: { create: { day, sales: 7, salesOverridden: true } },
          },
        });
        const dest = await db.metaEffectivenessState.create({
          data: { aliasId: x.alias.id, country: "PY", active: false },
        });
        const result = await changeEffectivenessIdentity(owner, {
          aliasId: x.alias.id,
          fromCountry: "HN",
          country: "PY",
          fromCurrency: "PEN",
          currency: "PEN",
          revision: 0,
        });
        assert.equal(result.reused, true);
        assert.equal(
          (
            await db.metaEffectivenessRow.findUniqueOrThrow({
              where: { id: target.id },
            })
          ).hidden,
          false,
        );
        assert.equal(
          (
            await db.metaEffectivenessDay.findUniqueOrThrow({
              where: { rowId_day: { rowId: target.id, day } },
            })
          ).sales,
          7,
        );
        assert.equal(
          (
            await db.metaEffectivenessState.findUniqueOrThrow({
              where: { id: dest.id },
            })
          ).active,
          true,
        );
        assert.equal(
          (await db.metaAdObject.findUniqueOrThrow({ where: { id: x.id } }))
            .aliasCountry,
          "PY",
        );
      },
    );
    await t.test(
      "Country conflicts roll back row, campaign association and activation together",
      async () => {
        const x = await create(true);
        const target = await db.metaEffectivenessRow.create({
          data: {
            aliasId: x.alias.id,
            country: "PY",
            currency: "",
            displayCurrency: "PEN",
            days: { create: { day, sales: 9, salesOverridden: true } },
          },
        });
        await assert.rejects(
          changeEffectivenessIdentity(owner, {
            aliasId: x.alias.id,
            fromCountry: "HN",
            country: "PY",
            fromCurrency: "PEN",
            currency: "PEN",
            revision: 0,
          }),
          (e: any) => e.status === 409,
        );
        assert.equal(
          (await db.metaAdObject.findUniqueOrThrow({ where: { id: x.id } }))
            .aliasCountry,
          "HN",
        );
        assert.equal(
          (
            await db.metaEffectivenessRow.findUniqueOrThrow({
              where: { id: x.row.id },
            })
          ).country,
          "HN",
        );
        await db.metaEffectivenessRow.delete({ where: { id: target.id } });
      },
    );
    await t.test(
      "A status observation older than the country correction cannot deactivate the corrected row",
      async () => {
        const x = await create(true),
          observedAt = new Date(Date.now() - 5000);
        await changeEffectivenessIdentity(owner, {
          aliasId: x.alias.id,
          fromCountry: "HN",
          country: "PY",
          fromCurrency: "PEN",
          currency: "PEN",
          revision: 0,
        });
        await db.metaAdObject.update({
          where: { id: x.id },
          data: {
            status: "PAUSED",
            effectiveStatus: "PAUSED",
            seenAt: observedAt,
          },
        });
        await db.$transaction((tx) =>
          retainPausedSalesRows(tx, [x.id], observedAt),
        );
        assert.equal(
          (
            await db.metaEffectivenessState.findUniqueOrThrow({
              where: {
                aliasId_country: { aliasId: x.alias.id, country: "PY" },
              },
            })
          ).active,
          true,
        );
        await db.metaAdObject.update({
          where: { id: x.id },
          data: { status: "ACTIVE", effectiveStatus: "ACTIVE" },
        });
      },
    );
    await t.test(
      "Whole-sheet country change moves both on/off states and labels without merging other countries",
      async () => {
        const a = await create(true),
          b = await create(false);
        await setEffectivenessColumns(owner, {
          tableId: table.id,
          country: "AR",
        });
        for (const x of [a, b]) {
          assert.equal(
            (await db.metaAdObject.findUniqueOrThrow({ where: { id: x.id } }))
              .aliasCountry,
            "AR",
          );
          assert.equal(
            (
              await db.metaEffectivenessState.findUniqueOrThrow({
                where: { id: x.state.id },
              })
            ).country,
            "AR",
          );
        }
        assert.equal(
          (
            await db.metaEffectivenessState.findUniqueOrThrow({
              where: { id: b.state.id },
            })
          ).active,
          false,
        );
      },
    );
  } finally {
    globalThis.fetch = fetcher;
    await db.metaAdAccount.delete({ where: { id: accountId } });
    await db.metaConnection.delete({ where: { id: connection.id } });
    await db.metaEffectivenessRow.deleteMany({
      where: { aliasId: { in: aliases } },
    });
    await db.metaAlias.deleteMany({ where: { id: { in: aliases } } });
    await db.metaAliasTable.delete({ where: { id: table.id } });
    await db.metaEffectivenessSheet.delete({ where: { id: inventory.id } });
    await db.metaAdvisorAssignment.deleteMany({
      where: { advisorId: advisor.id },
    });
    await db.metaAdvisor.delete({ where: { id: advisor.id } });
    await db.metaEffectivenessSheet.delete({ where: { id: person.id } });
    await db.auditEvent.deleteMany({ where: { actorId: owner.id } });
    await db.user.delete({ where: { id: owner.id } });
    await db.$disconnect();
  }
});
