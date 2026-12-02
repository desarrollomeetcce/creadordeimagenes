import {inventoryLinkAccess,requireInventoryLinkAccess,checkInventoryLinkTarget,checkInventoryLinkSelection} from "./inventory-link-access";
import {
  sheetCountryIdentities,
  renamedTableCountries,
} from "./sheet-country-identity";
import { resolveCountry } from "./effectiveness-paste";
import {
  ownerOnly as financialOnly,
  isFinancialActor,
  financialContext,
  checkFinancialContext,
  financialUserWhere,
  sharedTableWhere,
  sharedAliasWhere,
} from "./financial-access";
async function metaEditorOnly(
  actor: Actor,
  tx?: import("@prisma/client").Prisma.TransactionClient,
) {
  if (isFinancialActor(actor)) {
    financialOnly(actor);
    if (tx) await checkFinancialContext(actor, tx);
    return;
  }
  return workspaceEditorOnly(actor, tx);
}
const metaEditorUserWhere = (id: string, actor?: Actor) =>
  actor && isFinancialActor(actor)
    ? financialUserWhere(actor)
    : workspaceEditorUserWhere(id);
import {
  metaEditorOnly as workspaceEditorOnly,
  metaEditorUserWhere as workspaceEditorUserWhere,
  metaCanSync,
  workspaceAccess,
} from "./workspace-access";
import { activeWorkbookSheetId } from "./workbook-scope";
import { isCountryCode } from "./countries";
import { db } from "../db";
import { ownerOnly } from "../auth";
import { demand } from "../errors";
import { recordActivity } from "../activity";
import { accountWhere, type Actor } from "./service";
import { isCurrency } from "./currency-codes";
import {
  detachedInventoryAliases,
  physicallyHiddenInventoryAliases,
  setInventoryMembership,
} from "./inventory-membership";
import { categoryKey } from "./category-paste";
import type { Prisma } from "@prisma/client";
import { financialRowPresence } from "./financial-row-presence";
export type MetaInventorySelection = {
  tableId: string;
  catalogId?: string;
  name?: string;
  inventorySheetId?: string;
};

export type AssignmentContext = {
  aliasId: string | null;
  tableId: string;
  country: string;
  revision: number;
  inventoryId?: string;
  advisorRevision?: number;
  metaAdvisorId?: string;
};
export type SavedAssignmentContext = AssignmentContext & {
  advisorId: string | null;
  advisorName: string | null;
  currency: string;
  source?: "row" | "inventory" | "meta" | null;
  hasRow?: boolean;
  rowCurrency?: string;
  advisorConflicts?: { advisorId: string; name: string; source: string }[];
  inventoryAdvisors?: { id: string; name: string }[];
};
export async function metaAssignmentContext(
  actor: Actor,
  input: {
    tableId: string;
    country: string;
    aliasId?: string;
    catalogId?: string;
    name?: string;
  },
) {
  await requireInventoryLinkAccess(actor);
  demand(isCountryCode(input.country), "País inválido.");
  return db.$transaction(async (tx) => {
    const linkScope=await requireInventoryLinkAccess(actor,tx);
    demand(linkScope.full||linkScope.tableIds.includes(input.tableId),'Hoja no compartida para vincular inventario.',403);
    if(input.catalogId)await checkInventoryLinkSelection(linkScope,tx,input);
    const table = await tx.metaAliasTable.findUnique({
      where: { id: input.tableId },
    });
    demand(table, "Hoja no disponible.", 404);
    let alias = input.aliasId
      ? await tx.metaAlias.findFirst({
          where: {
            id: input.aliasId,
            tableId: input.tableId,
            inventorySheet: { archivedAt: null },
          },
        })
      : null;
    if (input.aliasId)
      demand(alias, "Diplomado no disponible en esta hoja.", 404);
    if (!input.aliasId) {
      let name = input.name;
      if (input.catalogId?.startsWith("item:")) {
        const item = await tx.metaInventoryItem.findFirst({
          where: { id: input.catalogId.slice(5), sheet: { archivedAt: null } },
        });
        demand(item, "Diplomado del catálogo no disponible.", 404);
        name = item.name;
      } else if (input.catalogId?.startsWith("alias:")) {
        const item = await tx.metaAlias.findFirst({
          where: {
            id: input.catalogId.slice(6),
            inventorySheet: { archivedAt: null },
          },
        });
        demand(item, "Diplomado del catálogo no disponible.", 404);
        name = item.name;
      }
      demand(name, "Elige un diplomado.");
      const matches = await tx.metaAlias.findMany({
        where: { tableId: input.tableId, inventorySheet: { archivedAt: null } },
      });
      const found = matches.filter(
        (a) => categoryKey(a.name) === categoryKey(name),
      );
      demand(
        found.length < 2,
        "Hay varios nombres equivalentes. Elige la ficha existente.",
        409,
      );
      alias = found[0] ?? null;
    }
    if(alias)checkInventoryLinkTarget(linkScope,alias);
    const row = alias
      ? await tx.metaEffectivenessRow.findUnique({
          where: {
            aliasId_country_currency: {
              aliasId: alias.id,
              country: input.country,
              currency: "",
            },
          },
          select: {
            advisorId: true,
            displayCurrency: true,
            revision: true,
            advisor: { select: { name: true } },
          },
        })
      : null;
    const item = input.catalogId?.startsWith("item:")
      ? await tx.metaInventoryItem.findUnique({
          where: { id: input.catalogId.slice(5) },
          include: {
            advisors: { include: { advisor: { include: { sheet: true } } } },
          },
        })
      : alias
        ? await tx.metaInventoryItem.findUnique({
            where: {
              sheetId_name: {
                sheetId: alias.inventorySheetId,
                name: alias.name,
              },
            },
            include: {
              advisors: { include: { advisor: { include: { sheet: true } } } },
            },
          })
        : null;
    const assigned =
      item?.advisors.filter((a) => !a.advisor.sheet.archivedAt) ?? [];
    const hasHistory = alias
      ? await tx.metaAdvisorAssignment.count({
          where: { aliasId: alias.id, country: input.country },
        })
      : 0;
    const metaAdvisors = alias
      ? await tx.metaAdObject.findMany({
          where: {
            aliasId: alias.id,
            aliasCountry: input.country,
            level: "campaign",
            advisorId: { not: null },
            account: await accountWhere(actor),
          },
          distinct: ["advisorId"],
          orderBy: { advisorId: "asc" },
          take: 21,
          select: {
            advisorId: true,
            advisor: { select: { id: true, name: true } },
          },
        })
      : [];
    const metaSuggested =
      !row?.advisorId && !hasHistory && metaAdvisors.length === 1
        ? metaAdvisors[0].advisor
        : null;
    const suggested =
      !row?.advisorId && !hasHistory && !metaSuggested && assigned.length === 1
        ? assigned[0].advisor
        : null;
    const advisorId =
      row?.advisorId ?? metaSuggested?.id ?? suggested?.id ?? null;
    const advisorConflicts = [
      ...(row?.advisorId
        ? [
            {
              advisorId: row.advisorId,
              name: row.advisor!.name,
              source: "Hoja del país",
            },
          ]
        : []),
      ...metaAdvisors
        .filter((a) => a.advisor)
        .map((a) => ({
          advisorId: a.advisorId!,
          name: a.advisor!.name,
          source: "Meta Ads",
        })),
    ];
    return {
      aliasId: alias?.id ?? null,
      tableId: input.tableId,
      country: input.country,
      revision: row?.revision ?? 0,
      advisorId,
      advisorName:
        row?.advisor?.name ?? metaSuggested?.name ?? suggested?.name ?? null,
      hasRow: !!row,
      rowCurrency: row?.displayCurrency ?? "",
      advisorConflicts: advisorConflicts.some((a) => a.advisorId !== advisorId)
        ? advisorConflicts
        : [],
      ...(metaSuggested ? { metaAdvisorId: metaSuggested.id } : {}),
      source: row?.advisorId
        ? ("row" as const)
        : metaSuggested
          ? ("meta" as const)
          : suggested
            ? ("inventory" as const)
            : null,
      ...(suggested && item
        ? { inventoryId: item.id, advisorRevision: item.advisorRevision }
        : {}),
      inventoryAdvisors: assigned.map((a) => ({
        id: a.advisorId,
        name: a.advisor.name,
      })),
      currency: row?.displayCurrency || table.defaultCurrency || "",
    };
  });
}

export async function metaAssignmentAdvisors(actor: Actor) {
  await requireInventoryLinkAccess(actor);
  return db.$transaction(async (tx) => {
    const linkScope=await requireInventoryLinkAccess(actor,tx);
    return tx.metaAdvisor.findMany({
      where: { sheet: { archivedAt: null } },
      select: { id: true, name: true, sheet: { select: { name: true } } },
      orderBy: { name: "asc" },
    });
  });
}
export async function metaAliasCatalog(actor: Actor) {
  await requireInventoryLinkAccess(actor);
  return db.$transaction(async (tx) => {
    const linkScope=await requireInventoryLinkAccess(actor,tx);
    const [items, aliases] = await Promise.all([
      tx.metaInventoryItem.findMany({
        where: { ...(linkScope.full?{}:{sheetId:{in:linkScope.inventoryIds}}), sheet: { archivedAt: null, kind: "INVENTORY" } },
        select: {
          id: true,
          name: true,
          sheetId: true,
          sheet: { select: { name: true } },
        },
        orderBy: { name: "asc" },
      }),
      tx.metaAlias.findMany({
        where: { ...(linkScope.full?{}:{inventorySheetId:{in:linkScope.inventoryIds}}), inventorySheet: { archivedAt: null, kind: "INVENTORY" } },
        select: {
          id: true,
          name: true,
          inventorySheetId: true,
          inventorySheet: { select: { name: true } },
        },
        orderBy: { name: "asc" },
      }),
    ]);
    const catalog = new Map<
      string,
      {
        catalogId: string;
        name: string;
        inventorySheetId: string;
        inventorySheetName: string;
      }
    >();
    for (const i of items)
      catalog.set(JSON.stringify([i.sheetId, categoryKey(i.name)]), {
        catalogId: "item:" + i.id,
        name: i.name,
        inventorySheetId: i.sheetId,
        inventorySheetName: i.sheet.name,
      });
    for (const a of aliases) {
      const key = JSON.stringify([a.inventorySheetId, categoryKey(a.name)]);
      if (!catalog.has(key))
        catalog.set(key, {
          catalogId: "alias:" + a.id,
          name: a.name,
          inventorySheetId: a.inventorySheetId,
          inventorySheetName: a.inventorySheet.name,
        });
    }
    return [...catalog.values()].sort((a, b) =>
      a.name.localeCompare(b.name, "es"),
    );
  });
}

async function materializeMetaInventory(
  tx: Prisma.TransactionClient,
  selection: MetaInventorySelection,
) {
  const table = await tx.metaAliasTable.findUnique({
    where: { id: selection.tableId },
  });
  demand(table, "Tabla no disponible.", 404);
  let name = selection.name?.trim() ?? "",
    listId = selection.inventorySheetId,
    categories: string[] = [];
  if (selection.catalogId) {
    if (selection.catalogId.startsWith("item:")) {
      const item = await tx.metaInventoryItem.findUnique({
        where: { id: selection.catalogId.slice(5) },
        include: { categories: true },
      });
      demand(
        item,
        "El diplomado ya no está disponible. Actualiza el catálogo.",
        409,
      );
      name = item.name;
      listId = item.sheetId;
      categories = item.categories.map((c) => c.categoryId);
    } else {
      demand(selection.catalogId.startsWith("alias:"), "Diplomado inválido.");
      const alias = await tx.metaAlias.findUnique({
        where: { id: selection.catalogId.slice(6) },
        include: { categoryAssignments: true },
      });
      demand(
        alias,
        "El diplomado ya no está disponible. Actualiza el catálogo.",
        409,
      );
      name = alias.name;
      listId = alias.inventorySheetId;
      categories = alias.categoryAssignments.map((c) => c.categoryId);
    }
    demand(
      !selection.inventorySheetId || selection.inventorySheetId === listId,
      "El diplomado no pertenece a esa lista.",
      409,
    );
  }
  demand(name.length > 0 && name.length <= 150, "Escribe un nombre válido.");
  listId = await activeWorkbookSheetId(tx, "INVENTORY", listId);
  const existing = (
    await tx.metaAlias.findMany({
      where: { tableId: table.id },
      select: { id: true, name: true, inventorySheetId: true },
    })
  ).filter((a) => categoryKey(a.name) === categoryKey(name));
  demand(
    existing.length <= 1,
    "Hay nombres ambiguos en esta tabla. Revisa el inventario.",
    409,
  );
  if (existing[0]) {
    demand(
      existing[0].inventorySheetId === listId,
      "Ese nombre ya pertenece a otra lista en la tabla.",
      409,
    );
    return existing[0];
  }
  demand(
    (await tx.metaAlias.count()) < 1500,
    "El catálogo admite hasta 1500 elementos de inventario.",
  );
  if (!selection.catalogId) {
    const known = (
      await tx.metaInventoryItem.findMany({
        where: { sheetId: listId },
        select: {
          id: true,
          name: true,
          categories: { select: { categoryId: true } },
        },
      })
    ).find((i) => categoryKey(i.name) === categoryKey(name));
    if (known) {
      name = known.name;
      categories = known.categories.map((c) => c.categoryId);
    } else
      await tx.metaInventoryItem.create({ data: { sheetId: listId, name } });
  }
  const alias = await tx.metaAlias.create({
    data: { tableId: table.id, inventorySheetId: listId, name },
  });
  if (categories.length)
    await tx.metaInventoryCategoryAssignment.createMany({
      data: categories.map((categoryId) => ({ aliasId: alias.id, categoryId })),
      skipDuplicates: true,
    });
  await tx.metaEffectivenessSheet.update({
    where: { id: listId },
    data: { categoryRevision: { increment: 1 } },
  });
  return alias;
}
async function withInventoryMembership<
  T extends { id: string; inventorySheetId: string },
>(rows: T[]) {
  const lists = await db.metaEffectivenessSheet.findMany({
    where: { id: { in: [...new Set(rows.map((a) => a.inventorySheetId))] } },
    select: { id: true, config: true },
  });
  const detached = new Set([
    ...lists.flatMap((list) => detachedInventoryAliases(list.config)),
    ...(await physicallyHiddenInventoryAliases(
      db,
      rows.map((r) => r.id),
    )),
  ]);
  return rows.map((row) => ({
    ...row,
    ...(detached.has(row.id) ? { detached: true } : {}),
  }));
}
export async function aliases(actor: Actor) {
  const linkScope=isFinancialActor(actor)?null:await inventoryLinkAccess(actor);
  return withInventoryMembership(
    await db.metaAlias.findMany({
      where: isFinancialActor(actor)
        ? sharedAliasWhere(actor)
        : linkScope?.full
          ? {}
          : linkScope
            ? {inventorySheetId:{in:linkScope.inventoryIds},tableId:{in:linkScope.tableIds}}
          : { objects: { some: { account: await accountWhere(actor) } } },
      select: {
        id: true,
        name: true,
        inventorySheetId: true,
        inventorySheet: { select: { id: true, name: true } },
        tableId: true,
        table: { select: { id: true, name: true } },
      },
      orderBy: { name: "asc" },
      take: 1500,
    }),
  );
}
export async function saveAlias(
  actor: Actor,
  name: string,
  id?: string,
  tableId = "diplomados",
  inventorySheetId?: string,
) {
  await metaEditorOnly(actor);
  return db.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(884411)`;
    demand(
      await tx.user.findFirst({
        where: metaEditorUserWhere(actor.id, actor),
      }),
      "Sin permiso para editar inventario.",
      403,
    );
    if (!id)
      inventorySheetId = await activeWorkbookSheetId(
        tx,
        "INVENTORY",
        inventorySheetId,
      );
    if (!id)
      demand(
        await tx.metaAliasTable.findUnique({ where: { id: tableId } }),
        "Tabla no disponible.",
        404,
      );
    if (!id)
      demand(
        (await tx.metaAlias.count()) < 1500,
        "El catálogo admite hasta 1500 elementos de inventario.",
      );
    if (id) {
      const existing = await tx.metaAlias.findUnique({ where: { id } });
      demand(existing, "Inventario no disponible.", 404);
      tableId = existing.tableId;
    }
    demand(
      !(await tx.metaAlias.findFirst({
        where: {
          tableId,
          name: { equals: name, mode: "insensitive" },
          ...(id ? { id: { not: id } } : {}),
        },
      })),
      "Ya existe un elemento del inventario con ese nombre.",
      409,
    );
    const row = id
      ? await tx.metaAlias.update({ where: { id }, data: { name } })
      : await tx.metaAlias.create({
          data: { name, tableId, inventorySheetId },
        });
    await recordActivity(tx, {
      data: {
        actorId: actor.id,
        action: "META_ALIAS_GUARDADO",
        resourceId: row.id,
      },
    });
    return row;
  });
}
export async function assignAlias(
  actor: Actor,
  objectId: string,
  aliasId: string | null,
  country?: string | null,
  advisorId?: string | null,
  selection?: MetaInventorySelection,
  currency?: string,
  assignmentContext?: AssignmentContext,
) {
  return assignAliases(
    actor,
    [objectId],
    aliasId,
    country,
    advisorId,
    selection,
    currency,
    assignmentContext,
  );
}
export async function assignAliases(
  actor: Actor,
  objectIds: string[],
  aliasId: string | null,
  country?: string | null,
  advisorId?: string | null,
  selection?: MetaInventorySelection,
  currency?: string,
  assignmentContext?: AssignmentContext,
  inventorySync = false,
) {
  if(isFinancialActor(actor))await metaEditorOnly(actor);else await requireInventoryLinkAccess(actor);
  demand(currency === undefined || isCurrency(currency), "Moneda inválida.");
  if (selection) {
    demand(
      !isFinancialActor(actor),
      "Esta operación requiere acceso de edición a Meta Ads.",
      403,
    );
    demand(
      !aliasId && country && isCountryCode(country),
      "Elige tabla, diplomado y país.",
    );
  }
  demand(
    country === undefined || country === null || isCountryCode(country),
    "País no válido.",
  );
  demand(
    aliasId !== null || !country || !!selection,
    "El país debe acompañar a un elemento del inventario.",
  );
  const ids = [...new Set(objectIds)];
  const contextOnly = inventorySync && ids.length === 0;
  demand(
    !contextOnly ||
      (!!country && (!!aliasId || !!selection) && !!assignmentContext),
    "Indica diplomado, país y contexto guardado.",
    400,
  );
  demand(
    (ids.length > 0 || contextOnly) &&
      ids.length <= 100 &&
      ids.every((id) => /^\d{1,40}$/.test(id)),
    "Selección de inventario inválida.",
  );
  return db.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(884411)`;
    const linkScope=isFinancialActor(actor)?null:await requireInventoryLinkAccess(actor,tx);
    if(!linkScope)demand(await tx.user.findFirst({where:metaEditorUserWhere(actor.id,actor)}),"Sin permiso para asignar inventario.",403);
    if(selection&&linkScope)await checkInventoryLinkSelection(linkScope,tx,selection);
    const objects = await tx.metaAdObject.findMany({
      where: { id: { in: ids }, account: await accountWhere(actor) },
      select: {
        id: true,
        aliasId: true,
        aliasCountry: true,
        alias:{select:{tableId:true,inventorySheetId:true}},
        level: true,
        status: true,
        effectiveStatus: true,
        account: { select: { currency: true } },
      },
    });
    demand(
      objects.length === ids.length,
      "Hay elementos no disponibles en la selección.",
      404,
    );
    if(linkScope&&!linkScope.full)for(const o of objects)if(o.alias)checkInventoryLinkTarget(linkScope,o.alias);
    if (selection) aliasId = (await materializeMetaInventory(tx, selection)).id;
    if (inventorySync)
      demand(
        aliasId &&
          country &&
          objects.every(
            (o) =>
              o.level === "campaign" &&
              (!o.aliasId ||
                (o.aliasId === aliasId &&
                  (!o.aliasCountry || o.aliasCountry === country))),
          ),
        "Una campaña cambió de vínculo. Actualiza y revisa la selección antes de guardar.",
        409,
      );
    if(aliasId&&linkScope&&!linkScope.full){const target=await tx.metaAlias.findUnique({where:{id:aliasId},select:{tableId:true,inventorySheetId:true}});demand(target,"Inventario no disponible.",404);checkInventoryLinkTarget(linkScope,target);}
    if (aliasId)
      demand(
        await tx.metaAlias.findFirst({
          where: { id: aliasId, inventorySheet: { archivedAt: null } },
        }),
        "Inventario no disponible.",
        404,
      );
    if (advisorId) {
      demand(aliasId && country, "El asesor requiere inventario y país.");
      demand(
        await tx.metaAdvisor.findUnique({ where: { id: advisorId } }),
        "Asesor no disponible.",
        404,
      );
    }
    let addedToTable = false;
    let advisorReview = false;
    let linkedAdvisorId = advisorId;
    if (aliasId && country) {
      const [state, row] = await Promise.all([
        tx.metaEffectivenessState.findUnique({
          where: { aliasId_country: { aliasId, country } },
        }),
        tx.metaEffectivenessRow.findFirst({
          where: { aliasId, country, legacy: false },
        }),
      ]);
      let alias = await tx.metaAlias.findUniqueOrThrow({
        where: { id: aliasId },
        include: { table: true, inventorySheet: true },
      });
      if (assignmentContext) {
        demand(
          (!assignmentContext.aliasId ||
            assignmentContext.aliasId === aliasId) &&
            assignmentContext.tableId === alias.tableId &&
            assignmentContext.country === country &&
            assignmentContext.revision === (row?.revision ?? 0),
          "El asesor o la moneda de la hoja cambiaron. Abre de nuevo la vinculación para ver los datos actuales.",
          409,
        );
        if (assignmentContext.metaAdvisorId) {
          const currentMeta = await tx.metaAdObject.findMany({
            where: {
              aliasId,
              aliasCountry: country,
              level: "campaign",
              advisorId: { not: null },
              account: await accountWhere(actor),
            },
            distinct: ["advisorId"],
            take: 2,
            select: { advisorId: true },
          });
          demand(
            currentMeta.length === 1 &&
              currentMeta[0].advisorId === assignmentContext.metaAdvisorId,
            "El asesor guardado en Meta Ads cambió. Abre de nuevo la sincronización.",
            409,
          );
        }
        if (assignmentContext.inventoryId) {
          const item = await tx.metaInventoryItem.findUnique({
            where: { id: assignmentContext.inventoryId },
          });
          demand(
            item &&
              item.sheetId === alias.inventorySheetId &&
              categoryKey(item.name) === categoryKey(alias.name) &&
              item.advisorRevision === assignmentContext.advisorRevision,
            "Los asesores del inventario cambiaron. Abre de nuevo la vinculación.",
            409,
          );
        }
      }
      if (
        !contextOnly &&
        (await setInventoryMembership(
          tx,
          alias.inventorySheetId,
          [alias.id],
          false,
          false,
        ))
      )
        alias = await tx.metaAlias.findUniqueOrThrow({
          where: { id: alias.id },
          include: { table: true, inventorySheet: true },
        });
      const currencies = [
        ...new Set(objects.map((o) => o.account.currency).filter(Boolean)),
      ];
      const importedCurrency =
        currency ||
        alias.table.defaultCurrency ||
        (currencies.length === 1 ? currencies[0] : "");
      if (currency && row?.displayCurrency)
        demand(
          currency === row.displayCurrency,
          "La fila ya tiene otra moneda. Consérvala o cambia la moneda desde la hoja.",
          409,
        );
      const settings = (
        await import("./inventory-sheet-activation")
      ).activationSettings(alias.inventorySheet.config);
      const key = aliasId + "|" + country,
        control = settings.rows[key];
      const metaActive = objects.some(
        (o) => (o.effectiveStatus || o.status) === "ACTIVE",
      );
      // A real active campaign wins over the CREATE placeholder. Manual active rows stay active.
      const active =
        metaActive ||
        (state?.active === true && control?.campaignTask !== "CREATE");
      if (!contextOnly && (!state || state.active !== active)) {
        const updated = await tx.metaEffectivenessState.upsert({
          where: { aliasId_country: { aliasId, country } },
          create: { aliasId, country, active, revision: 1 },
          update: { active, revision: { increment: 1 } },
        });
        await tx.metaEffectivenessEvent.create({
          data: {
            stateId: updated.id,
            actorId: actor.id,
            active,
            snapshot: {
              priorActive: state?.active ?? false,
              source: "META_INVENTORY_ASSIGNMENT",
            },
          },
        });
      }
      if (!row)
        await tx.metaEffectivenessRow.create({
          data: {
            aliasId,
            country,
            currency: "",
            displayCurrency: importedCurrency,
            advisorId: null,
            hidden: false,
          },
        });
      else if (row.hidden && !contextOnly)
        await tx.metaEffectivenessRow.updateMany({
          where: { aliasId, country, legacy: false },
          data: { hidden: false, revision: { increment: 1 } },
        });
      if (row && !row.displayCurrency && importedCurrency)
        await tx.metaEffectivenessRow.update({
          where: { id: row.id },
          data: {
            displayCurrency: importedCurrency,
            revision: { increment: 1 },
          },
        });
      if (advisorId === undefined && row?.advisorId)
        linkedAdvisorId = row.advisorId;
      if (advisorId) {
        if (
          !row?.advisorId &&
          assignmentContext?.metaAdvisorId &&
          advisorId !== assignmentContext.metaAdvisorId
        )
          await (
            await import("./advisors")
          ).assignMetaInitialAdvisor(
            tx,
            actor,
            aliasId,
            country,
            assignmentContext.metaAdvisorId,
          );
        const result = await (
          await import("./advisors")
        ).assignMetaInitialAdvisor(tx, actor, aliasId, country, advisorId);
        advisorReview = result.review;
        if (advisorReview) linkedAdvisorId = result.currentAdvisorId;
      }
      let advisorReviews = control?.advisorReviews ?? [];
      if (
        advisorReview &&
        advisorId &&
        !advisorReviews.some((r) => r.advisorId === advisorId)
      ) {
        const person = await tx.metaAdvisor.findUniqueOrThrow({
          where: { id: advisorId },
          select: { name: true },
        });
        advisorReviews = [
          ...advisorReviews,
          { advisorId, name: person.name, createdAt: new Date().toISOString() },
        ];
        await tx.metaEffectivenessRow.updateMany({
          where: { aliasId, country, currency: "" },
          data: { revision: { increment: 1 } },
        });
      }
      const next = contextOnly
        ? { ...control, ...(advisorReviews.length ? { advisorReviews } : {}) }
        : {
            ...control,
            ...(advisorReviews.length ? { advisorReviews } : {}),
            pinned: active ? (control?.pinned ?? false) : true,
            campaignTask:
              control?.campaignTask === "STOP"
                ? ("STOP" as const)
                : ("NONE" as const),
            ...((!row?.advisorId && !advisorId) || !importedCurrency
              ? {
                  pendingAssignmentAt:
                    control?.pendingAssignmentAt ?? new Date().toISOString(),
                }
              : {}),
          };
      if (JSON.stringify(next) !== JSON.stringify(control)) {
        settings.rows[key] = next;
        await tx.metaEffectivenessSheet.update({
          where: { id: alias.inventorySheetId },
          data: {
            config: {
              ...(alias.inventorySheet.config as Prisma.JsonObject),
              inventoryActivation: settings as unknown as Prisma.InputJsonValue,
            },
            revision: { increment: 1 },
          },
        });
      }
      addedToTable = !row;
    }
    if (contextOnly)
      await recordActivity(tx, {
        data: {
          actorId: actor.id,
          action: "META_INVENTORY_CONTEXT_SAVED",
          resourceId: aliasId,
          detail: { country, advisorReview },
        },
      });
    await tx.metaAdObject.updateMany({
      where: { id: { in: ids } },
      data: {
        aliasId,
        ...(aliasId
          ? linkedAdvisorId === undefined
            ? {}
            : { advisorId: linkedAdvisorId }
          : { advisorId: null }),
        ...(!aliasId
          ? { aliasCountry: null }
          : country !== undefined
            ? { aliasCountry: country }
            : {}),
      },
    });
    for (const id of ids)
      await recordActivity(tx, {
        data: {
          actorId: actor.id,
          action: "META_ALIAS_ASIGNADO",
          resourceId: id,
          detail: {
            aliasId,
            addedToTable,
            ...(advisorReview
              ? { advisorReview: true, requestedAdvisorId: advisorId }
              : {}),
            ...(aliasId && linkedAdvisorId === undefined
              ? {}
              : { advisorId: aliasId ? (linkedAdvisorId ?? null) : null }),
            country: aliasId
              ? country === undefined
                ? "unchanged"
                : country
              : null,
          },
        },
      });
    return {
      ok: true,
      count: ids.length,
      aliasId,
      addedToTable,
      advisorReview,
    };
  });
}

export async function aliasTableDirectory(actor: Actor) {
  await metaEditorOnly(actor);
  const tables = await db.metaAliasTable.findMany({
    where: sharedTableWhere(actor),
    select: {
      id: true,
      name: true,
      aliasColumnName: true,
      defaultCountry: true,
      defaultCurrency: true,
      aliases: {
        where: sharedAliasWhere(actor),
        select: { id: true, name: true, inventorySheetId: true },
        orderBy: { name: "asc" },
      },
    },
    orderBy: { name: "asc" },
    take: 100,
  });
  const aliases = new Map(
    (await withInventoryMembership(tables.flatMap((t) => t.aliases))).map(
      (a) => [a.id, a],
    ),
  );
  return tables.map((table) => ({ ...table, aliases: table.aliases.map((alias) => aliases.get(alias.id)!) }));
}
export async function aliasTables(actor: Actor) {
  const tables = await aliasTableDirectory(actor);
  const ids = tables.flatMap((table) => table.aliases.map((alias) => alias.id));
  const [stored, campaigns] = await Promise.all([
    db.metaEffectivenessRow.findMany({
      where: { aliasId: { in: ids }, legacy: false },
      select: { aliasId: true, country: true, hidden: true },
    }),
    db.metaAdObject.findMany({
      where: {
        level: "campaign",
        aliasId: { in: ids },
        aliasCountry: { not: null },
        account: await accountWhere(actor),
      },
      select: { aliasId: true, aliasCountry: true },
      distinct: ["aliasId", "aliasCountry"],
    }),
  ]);
  const counts = new Map<string, Set<string>>();
  const byAlias = new Map(
    tables.flatMap((t) => t.aliases.map((a) => [a.id, t.id] as const)),
  );
  // Retained aliases are still returned for history and selectors; only present identities count.
  const presence = financialRowPresence(
    tables.flatMap((t) => t.aliases),
    stored,
    campaigns,
    "",
  );
  for (const row of presence) {
    const tableId = byAlias.get(row.aliasId)!;
    if (!counts.has(tableId)) counts.set(tableId, new Set());
    counts.get(tableId)!.add(row.aliasId);
  }
  return tables.map((table) => ({
    ...table,
    visibleAliasCount: counts.get(table.id)?.size ?? 0,
  }));
}
export async function createAliasTable(actor: Actor, name?: string) {
  await metaEditorOnly(actor);
  return db.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(884411)`;
    demand(
      await tx.user.findFirst({
        where: metaEditorUserWhere(actor.id, actor),
      }),
      "Sin permiso para crear tablas.",
      403,
    );
    demand(
      (await tx.metaAliasTable.count()) < 100,
      "El catálogo admite hasta 100 tablas.",
    );
    if (!name) {
      const existing = new Set(
        (await tx.metaAliasTable.findMany({ select: { name: true } })).map(
          (t) => t.name.toLocaleLowerCase("es"),
        ),
      );
      let number = 1;
      while (existing.has(`hoja ${number}`)) number++;
      name = `Hoja ${number}`;
    }
    demand(
      !(await tx.metaAliasTable.findFirst({
        where: { name: { equals: name, mode: "insensitive" } },
      })),
      "Ya existe una tabla con ese nombre.",
      409,
    );
    const row = await tx.metaAliasTable.create({ data: { name } });
    await recordActivity(tx, {
      data: {
        actorId: actor.id,
        action: "PRODUCTOS_TABLA_CREADA",
        resourceId: row.id,
      },
    });
    return row;
  });
}

export async function renameAliasTable(actor: Actor, id: string, name: string) {
  await metaEditorOnly(actor);
  return db.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(884411)`;
    demand(
      await tx.user.findFirst({
        where: metaEditorUserWhere(actor.id, actor),
      }),
      "Sin permiso.",
      403,
    );
    const before = await tx.metaAliasTable.findUnique({ where: { id } });
    demand(before, "Tabla no disponible.", 404);
    demand(
      !(await tx.metaAliasTable.findFirst({
        where: { name: { equals: name, mode: "insensitive" }, id: { not: id } },
      })),
      "Ya existe una tabla con ese nombre.",
      409,
    );
    const identities = await sheetCountryIdentities(tx, [id]);
    const identity = identities.has(id)
      ? identities.get(id)!
      : (resolveCountry(before.name) ?? "");
    const lists = await tx.metaEffectivenessSheet.findMany({
      where: {
        kind: "INVENTORY",
        OR: [
          { inventory: { some: { tableId: id } } },
          {
            config: {
              path: ["inventoryActivation", "sheets"],
              array_contains: [id],
            },
          },
        ],
      },
      select: { id: true, config: true },
    });
    for (const list of lists) {
      const root = (
        list.config &&
        typeof list.config === "object" &&
        !Array.isArray(list.config)
          ? list.config
          : {}
      ) as Record<string, Prisma.JsonValue>;
      const activation = (
        root.inventoryActivation &&
        typeof root.inventoryActivation === "object" &&
        !Array.isArray(root.inventoryActivation)
          ? root.inventoryActivation
          : {}
      ) as Record<string, Prisma.JsonValue>;
      if (renamedTableCountries(list.config)[id] === identity) continue;
      await tx.metaEffectivenessSheet.update({
        where: { id: list.id },
        data: {
          config: {
            ...root,
            inventoryActivation: {
              ...activation,
              renamedTableCountries: {
                ...renamedTableCountries(list.config),
                [id]: identity,
              },
            },
          } as Prisma.InputJsonObject,
          revision: { increment: 1 },
        },
      });
    }
    const row = await tx.metaAliasTable.update({
      where: { id },
      data: { name },
    });
    await recordActivity(tx, {
      data: {
        actorId: actor.id,
        action: "META_TABLA_RENOMBRADA",
        resourceId: id,
      },
    });
    return row;
  });
}

export async function aliasTableOptions(actor: Actor) {
  const linkScope=isFinancialActor(actor)?null:await inventoryLinkAccess(actor);
  return db.metaAliasTable.findMany({
    where: isFinancialActor(actor)
      ? sharedTableWhere(actor)
      : linkScope?.full
        ? {}
        : linkScope ? {id:{in:linkScope.tableIds}} : {
            aliases: {
              some: {
                objects: { some: { account: await accountWhere(actor) } },
              },
            },
          },
    select: {
      id: true,
      name: true,
      defaultCountry: true,
      defaultCurrency: true,
    },
    orderBy: { name: "asc" },
    take: 100,
  });
}

/** Stored campaign directory only. Opening a link never requests Graph or modifies delivery. */
export async function inventoryMetaCandidates(
  actor: Actor,
  input: {
    tableId: string;
    country: string;
    aliasId?: string;
    catalogId?: string;
    q?: string;
  },
) {
  await requireInventoryLinkAccess(actor);
  const context = await metaAssignmentContext(actor, input);
  const q = input.q?.trim() ?? "";
  demand(!q || q.length >= 2, "Escribe al menos dos caracteres.");
  const target = context.aliasId;
  const campaigns =
    !target && !q
      ? []
      : await db.metaAdObject.findMany({
          where: {
            account: await accountWhere(actor),
            level: "campaign",
            ...(q
              ? {
                  name: { contains: q, mode: "insensitive" as const },
                  AND: [
                    {
                      OR: [
                        { aliasId: null },
                        ...(target ? [{ aliasId: target }] : []),
                      ],
                    },
                    {
                      OR: [
                        { aliasCountry: null },
                        { aliasCountry: input.country },
                      ],
                    },
                  ],
                }
              : { aliasId: target, aliasCountry: input.country }),
          },
          select: {
            id: true,
            name: true,
            status: true,
            aliasId: true,
            aliasCountry: true,
            account: { select: { name: true } },
          },
          orderBy: [{ name: "asc" }, { id: "asc" }],
          take: 51,
        });
  return {
    context,
    campaigns: campaigns.slice(0, 50).map((c) => ({
      id: c.id,
      name: c.name,
      accountName: c.account.name,
      status: c.status,
      linkedHere:
        !!target && c.aliasId === target && c.aliasCountry === input.country,
    })),
    hasMore: campaigns.length > 50,
    advisors: await metaAssignmentAdvisors(actor),
  };
}
