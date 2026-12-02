import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { NextRequest } from "next/server";
import { db } from "../lib/db";
import { metaRoutes } from "../lib/meta-ads/routes";
import { inventoryLinkAccess } from "../lib/meta-ads/inventory-link-access";

test("Superadministrador sincroniza el inventario compartido sin adquirir permisos publicitarios", async (t) => {
  assert(
    process.env.DATABASE_URL?.includes("library_organization_test") &&
      process.env.DATABASE_URL.includes("/workspace/work/pgdata"),
  );
  const tag = "admin-link-" + randomUUID(),
    original = globalThis.fetch;
  let providerCalls = 0;
  globalThis.fetch = async () => {
    providerCalls++;
    throw Error("No providers in access QA");
  };
  const users = await Promise.all(
    (
      [
        "OWNER",
        "SUPERADMIN",
        "SUPERADMIN",
        "SUPERADMIN",
        "ADMIN",
        "SUPERADMIN",
      ] as const
    ).map((role, i) =>
      db.user.create({
        data: {
          role,
          status: "APPROVED",
          name: tag,
          email: `${tag}-${i}@example.test`,
          passwordHash: "synthetic",
        },
      }),
    ),
  );
  const [owner, full, scoped, viewer, lower, revoked] = users,
    userIds = users.map((u) => u.id);
  const lists = await Promise.all(
    ["Compartido", "Privado"].map((name) =>
      db.metaEffectivenessSheet.create({
        data: { kind: "INVENTORY", name: name + tag },
      }),
    ),
  );
  const people = await db.metaEffectivenessSheet.create({
    data: { kind: "ADVISORS", name: tag },
  });
  const advisor = await db.metaAdvisor.create({
    data: { sheetId: people.id, name: "Asesor " + tag },
  });
  const tables = await Promise.all(
    ["Compartida", "Privada"].map((name) =>
      db.metaAliasTable.create({
        data: {
          name: name + tag,
          defaultCountry: "PE",
          defaultCurrency: "PEN",
        },
      }),
    ),
  );
  const aliases = await Promise.all(
    lists.map((list, i) =>
      db.metaAlias.create({
        data: {
          name: "Diplomado " + i + tag,
          inventorySheetId: list.id,
          tableId: tables[i].id,
        },
      }),
    ),
  );
  const items = await Promise.all(
    lists.map((list, i) =>
      db.metaInventoryItem.create({
        data: { sheetId: list.id, name: "Nuevo " + i + tag },
      }),
    ),
  );
  const connection = await db.metaConnection.create({
    data: {
      ownerId: owner.id,
      name: tag,
      transport: "API",
      encryptedToken: "synthetic-not-used",
      verifiedAt: new Date(),
    },
  });
  const aid = Date.now() + "81",
    objectIds = [Date.now() + "82", Date.now() + "83", Date.now() + "84"];
  await db.metaAdAccount.create({
    data: {
      id: aid,
      name: tag,
      connectionId: connection.id,
      enabled: true,
      currency: "PEN",
      timezone: "America/Lima",
    },
  });
  await db.metaAdObject.createMany({
    data: objectIds.map((id) => ({
      id,
      name: tag,
      accountId: aid,
      level: "campaign",
      status: "ACTIVE",
      effectiveStatus: "ACTIVE",
    })),
  });
  await db.metaWorkspaceGrant.createMany({
    data: [full, scoped, viewer, lower, revoked].map((u) => ({
      userId: u.id,
      grantedById: owner.id,
      permission: u.id === full.id ? "EDIT" : "VIEW",
    })),
  });
  await db.effectivenessGrant.createMany({
    data: [scoped, viewer, lower, revoked].flatMap((u) => [
      {
        userId: u.id,
        scope: "ALL",
        permission: "VIEW" as const,
        grantedById: owner.id,
      },
      {
        userId: u.id,
        scope: "TAB:" + lists[0].id,
        permission: u.id === viewer.id ? ("VIEW" as const) : ("EDIT" as const),
        grantedById: owner.id,
      },
    ]),
  });
  const call = async (
    actor: { id: string; role: string },
    path: string,
    method = "GET",
    body: unknown = {},
  ) =>
    metaRoutes(
      new NextRequest("http://localhost/api/meta-ads/" + path, { method }),
      ["meta-ads", ...path.split("?")[0].split("/")],
      actor,
      async () => body,
    );
  const stamp = (c: any) =>
    Object.fromEntries(
      [
        "aliasId",
        "tableId",
        "country",
        "revision",
        "inventoryId",
        "advisorRevision",
        "metaAdvisorId",
      ]
        .filter((k) => c[k] !== undefined)
        .map((k) => [k, c[k]]),
    );
  const forbidden = (work: Promise<unknown>) =>
    assert.rejects(work, (e: any) => e.status === 403 || e.status === 404);
  const context = async (actor: typeof scoped, alias = aliases[0]) =>
    (
      await call(
        actor,
        `objects/alias-context?tableId=${alias.tableId}&aliasId=${alias.id}&country=PE`,
      )
    ).json();
  try {
    await t.test(
      "EDIT de Meta funciona para SUPERADMIN sin depender de rol OWNER",
      async () => {
        const access = await (await call(full, "workspace-access")).json();
        assert.equal(access.canEdit, true);
        assert.equal(access.canAssignInventory, true);
        const options = await (await call(full, "alias-table-options")).json();
        assert(options.some((x: any) => x.id === tables[0].id));
        assert(options.some((x: any) => x.id === tables[1].id));
        const peopleOptions = await (
          await call(full, "meta-advisor-options")
        ).json();
        assert(peopleOptions.some((x: any) => x.id === advisor.id));
        const c = await context(full, aliases[1]);
        await call(full, `objects/${objectIds[2]}/alias`, "PATCH", {
          aliasId: aliases[1].id,
          country: "PE",
          advisorId: advisor.id,
          currency: "PEN",
          assignmentContext: stamp(c),
        });
        assert.equal(
          (
            await db.metaEffectivenessRow.findUniqueOrThrow({
              where: {
                aliasId_country_currency: {
                  aliasId: aliases[1].id,
                  country: "PE",
                  currency: "",
                },
              },
            })
          ).advisorId,
          advisor.id,
        );
      },
    );
    await t.test(
      "Acceso de lista carga opciones completas con ámbito; VIEW publicitario no se convierte en EDIT",
      async () => {
        const access = await (await call(scoped, "workspace-access")).json();
        assert.equal(access.canEdit, false);
        assert.equal(access.permission, "VIEW");
        assert.equal(access.canAssignInventory, true);
        for (const [path, key, id, hidden] of [
          ["workspace-inventories", "id", lists[0].id, lists[1].id],
          ["alias-table-options", "id", tables[0].id, tables[1].id],
          ["aliases", "id", aliases[0].id, aliases[1].id],
          [
            "alias-catalog",
            "catalogId",
            "item:" + items[0].id,
            "item:" + items[1].id,
          ],
        ]) {
          const options = await (await call(scoped, path)).json();
          assert(
            options.some((x: any) => x[key] === id),
            path,
          );
          assert(
            !options.some((x: any) => x[key] === hidden),
            path + " must remain scoped",
          );
        }
        const candidateResult = await (
          await call(
            scoped,
            `objects/inventory-candidates?tableId=${tables[0].id}&aliasId=${aliases[0].id}&country=PE`,
          )
        ).json();
        assert(candidateResult.advisors.some((a: any) => a.id === advisor.id));
        const c = await context(scoped);
        await call(scoped, `objects/${objectIds[0]}/alias`, "PATCH", {
          aliasId: aliases[0].id,
          country: "PE",
          advisorId: advisor.id,
          currency: "PEN",
          assignmentContext: stamp(c),
        });
        const row = await db.metaEffectivenessRow.findUniqueOrThrow({
          where: {
            aliasId_country_currency: {
              aliasId: aliases[0].id,
              country: "PE",
              currency: "",
            },
          },
        });
        assert.equal(row.advisorId, advisor.id);
        assert.equal(row.displayCurrency, "PEN");
        assert.equal(
          (
            await db.metaAdObject.findUniqueOrThrow({
              where: { id: objectIds[0] },
            })
          ).aliasId,
          aliases[0].id,
        );
        assert.equal(
          (await db.user.findUniqueOrThrow({ where: { id: scoped.id } })).role,
          "SUPERADMIN",
        );
        await forbidden(
          call(scoped, `objects/${objectIds[0]}/status`, "POST", {
            status: "PAUSED",
            expectedStatus: "ACTIVE",
            confirmed: true,
          }),
        );
        await forbidden(call(scoped, "connections", "POST", {}));
      },
    );
    await t.test(
      "Catálogo materializa solo en lista/tabla autorizada y conserva asesor/moneda",
      async () => {
        const c = await (
          await call(
            scoped,
            `objects/alias-context?tableId=${tables[0].id}&catalogId=item:${items[0].id}&country=PE`,
          )
        ).json();
        await call(scoped, "objects/alias", "PATCH", {
          objectIds: [objectIds[1]],
          aliasId: null,
          country: "PE",
          advisorId: advisor.id,
          currency: "PEN",
          assignmentContext: stamp(c),
          selection: {
            tableId: tables[0].id,
            catalogId: "item:" + items[0].id,
            inventorySheetId: lists[0].id,
          },
        });
        const obj = await db.metaAdObject.findUniqueOrThrow({
          where: { id: objectIds[1] },
        });
        assert(obj.aliasId);
        const alias = await db.metaAlias.findUniqueOrThrow({
          where: { id: obj.aliasId },
        });
        assert.equal(alias.inventorySheetId, lists[0].id);
        const count = await db.metaAlias.count({
          where: { tableId: tables[0].id },
        });
        await forbidden(
          call(scoped, "objects/alias", "PATCH", {
            objectIds: [objectIds[1]],
            aliasId: null,
            country: "PE",
            selection: {
              tableId: tables[0].id,
              catalogId: "item:" + items[1].id,
              inventorySheetId: lists[1].id,
            },
          }),
        );
        assert.equal(
          await db.metaAlias.count({ where: { tableId: tables[0].id } }),
          count,
        );
      },
    );
    await t.test(
      "Lectura, rol distinto, listas ajenas y permiso revocado no escriben",
      async () => {
        assert.equal(await inventoryLinkAccess(viewer), null);
        assert.equal(await inventoryLinkAccess(lower), null);
        await forbidden(call(viewer, "meta-advisor-options"));
        await forbidden(context(scoped, aliases[1]));
        await forbidden(
          call(scoped, `objects/${objectIds[0]}/alias`, "PATCH", {
            aliasId: aliases[1].id,
            country: "PE",
          }),
        );
        const c = await context(revoked);
        await db.effectivenessGrant.delete({
          where: {
            scope_userId: { userId: revoked.id, scope: "TAB:" + lists[0].id },
          },
        });
        await forbidden(
          call(revoked, `objects/${objectIds[0]}/alias`, "PATCH", {
            aliasId: aliases[0].id,
            country: "PE",
            advisorId: advisor.id,
            assignmentContext: stamp(c),
          }),
        );
        assert.equal(
          (
            await db.metaEffectivenessRow.findUniqueOrThrow({
              where: {
                aliasId_country_currency: {
                  aliasId: aliases[0].id,
                  country: "PE",
                  currency: "",
                },
              },
            })
          ).advisorId,
          advisor.id,
        );
        await db.user.update({
          where: { id: scoped.id },
          data: { status: "SUSPENDED" },
        });
        await forbidden(call(scoped, "workspace-inventories"));
        assert.equal(providerCalls, 0);
      },
    );
  } finally {
    globalThis.fetch = original;
    await db.metaAdObject.deleteMany({ where: { accountId: aid } });
    await db.metaAdAccount.delete({ where: { id: aid } });
    await db.metaConnection.delete({ where: { id: connection.id } });
    await db.auditEvent.deleteMany({ where: { actorId: { in: userIds } } });
    await db.metaWorkspaceGrant.deleteMany({
      where: { userId: { in: userIds } },
    });
    await db.effectivenessGrant.deleteMany({
      where: { userId: { in: userIds } },
    });
    await db.metaEffectivenessRow.deleteMany({
      where: { alias: { tableId: { in: tables.map((t) => t.id) } } },
    });
    await db.metaAlias.deleteMany({
      where: { tableId: { in: tables.map((t) => t.id) } },
    });
    await db.metaInventoryItem.deleteMany({
      where: { sheetId: { in: lists.map((l) => l.id) } },
    });
    await db.metaAliasTable.deleteMany({
      where: { id: { in: tables.map((t) => t.id) } },
    });
    await db.metaAdvisor.deleteMany({ where: { sheetId: people.id } });
    await db.metaEffectivenessSheet.deleteMany({
      where: { id: { in: [...lists.map((l) => l.id), people.id] } },
    });
    await db.user.deleteMany({ where: { id: { in: userIds } } });
    await db.$disconnect();
  }
});
