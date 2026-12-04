import {
  renamedTableCountries,
  sheetCountryIdentities,
} from "./sheet-country-identity";
import {
  inventoryNamedCountry,
  inventorySheetCountries,
  inventorySheetForeignCountries,
} from "./inventory-sheet-column-policy";
import {
  inventoryCacSummary,
  cacWindow,
  readCacRules,
  type CacRules,
} from "./inventory-cac";
import { reportingActivity } from "./reporting-activity";
import { recordedStarts, recordedTableFloor } from "./recorded-starts";
import { z } from "zod";
import { inventoryUsage, inventoryActivationPeriods as periods } from "./inventory-usage";
import { Prisma } from "@prisma/client";
import { db } from "../db";
import { demand } from "../errors";
import { recordActivity } from "../activity";
import {
  effectivenessLock,
  inventoryEffectivenessSource,
  type EffectivenessRow,
} from "./effectiveness";
import {
  ownerOnly,
  financialAccess,
  financialContext,
  scopePermission,
  checkFinancialContext,
} from "./financial-access";
import { categoryKey } from "./category-paste";
import { isCountryCode } from "./countries";
import { resolveCountry } from "./effectiveness-paste";
import { limaDay } from "./advisor-attribution";
import {
  defaultInventoryLimits,
  inventoryFactorAssessment,
} from "./inventory-factor-policy";
import { trialAssessment, trialDays } from "./inventory-trial-policy";
import { convertMoney, type FxRates } from "./exchange-rates";
import {accountWhere, type Actor} from "./service";
type Tx = Prisma.TransactionClient;
const id = z.string().min(1).max(100),
  name = z.string().trim().min(1).max(150);
export type InventoryCampaignTask = "NONE" | "CREATE" | "STOP" | "FLOW" | "SYNC";
type Control = {
  correctedFromCountry?: string;
  pinned: boolean;
  campaignTask?: InventoryCampaignTask;
  metaOrigin?: { accountIds: string[]; campaignIds: string[] };
  pendingAssignmentAt?: string;
  advisorReviews?: { advisorId: string; name: string; createdAt: string }[];
};
type Settings = {
  cacRules: CacRules;
  detachedAliases: string[];
  sheets: string[];
  countries: Record<string, string[]>;
  renamedTableCountries: Record<string, string>;
  rows: Record<string, Control>;
  limits: number[];
};
export const activationSettings = (config: Prisma.JsonValue): Settings => {
  const v = (config as Record<string, unknown>)?.inventoryActivation as
    Partial<Settings> | undefined;
  return {
    cacRules: readCacRules(v?.cacRules),
    renamedTableCountries: renamedTableCountries(config),
    detachedAliases: Array.isArray(v?.detachedAliases)
      ? v.detachedAliases.filter((x) => typeof x === "string")
      : [],
    countries:
      v?.countries &&
      typeof v.countries === "object" &&
      !Array.isArray(v.countries)
        ? Object.fromEntries(
            Object.entries(v.countries)
              .filter(([, value]) => Array.isArray(value))
              .map(([key, value]) => [
                key,
                [...new Set(value.filter(isCountryCode))],
              ]),
          )
        : {},
    limits:
      Array.isArray(v?.limits) &&
      v.limits.length > 0 &&
      v.limits.every(
        (n) => typeof n === "number" && Number.isFinite(n) && n > 0,
      )
        ? v.limits.slice(0, 101)
        : defaultInventoryLimits(),
    sheets: Array.isArray(v?.sheets)
      ? v.sheets.filter((x) => typeof x === "string")
      : [],
    rows:
      v?.rows && typeof v.rows === "object" && !Array.isArray(v.rows)
        ? v.rows
        : {},
  };
};
const rowKey = (aliasId: string, country: string) => aliasId + "|" + country;
async function context(tx: Tx, actor: Actor, listId: string, write = false) {
  ownerOnly(actor);
  if (write) await effectivenessLock(tx, actor);
  else await checkFinancialContext(actor, tx);
  const access = await financialAccess(actor, tx),
    cap = financialContext(actor);
  demand(
    access.isOwner ||
      scopePermission(access, "ALL") ||
      cap?.scope === "TAB:" + listId,
    "Inventario fuera del documento compartido.",
    403,
  );
  const permission = scopePermission(access, cap?.scope ?? "ALL");
  demand(
    permission && (!write || permission === "EDIT"),
    "Sin permiso de edición.",
    403,
  );
  // Read-only inventory views need activation settings, not unrelated workbook JSON.
  // Writers retain the complete config so their merge cannot drop other settings.
  const list = write ? await tx.metaEffectivenessSheet.findFirst({
    where: { id: listId, kind: "INVENTORY", archivedAt: null },
  }) : (await tx.$queryRaw<{id:string;revision:number;config:Prisma.JsonValue}[]>`
    SELECT id,revision,jsonb_build_object('inventoryActivation',config->'inventoryActivation') AS config
    FROM "MetaEffectivenessSheet" WHERE id=${listId} AND kind='INVENTORY' AND "archivedAt" IS NULL
  `)[0];
  demand(list, "Inventario no disponible.", 404);
  return { list, access, canEdit: permission === "EDIT" };
}
async function items(tx: Tx, listId: string) {
  const [catalog, aliases] = await Promise.all([
    tx.metaInventoryItem.findMany({
      where: { sheetId: listId },
      select: { name: true },
    }),
    tx.metaAlias.findMany({
      where: { inventorySheetId: listId },
      select: { name: true },
    }),
  ]);
  return new Map(
    [...aliases, ...catalog].map((i) => [categoryKey(i.name), i.name]),
  );
}
export async function inventoryActivationDirectory(
  actor: Actor,
  input: unknown,
) {
  const q = z.object({ listId: id }).strict().parse(input);
  return db.$transaction(async (tx) => {
    const { list, canEdit, access } = await context(tx, actor, q.listId),
      settings = activationSettings(list.config);
    const rawLinked = await tx.metaAlias.findMany({
        where: { inventorySheetId: q.listId },
        select: {
          id: true,
          name: true,
          tableId: true,
          effectivenessRows: {
            where: { legacy: false },
            select: { id: true, country: true, hidden: true, advisorId: true, displayCurrency: true, currency: true },
          },
          effectivenessStates: { select: { id: true, country: true, active: true } },
        },
      }),
      visible = new Set([...settings.sheets, ...rawLinked.map((a) => a.tableId)]);
    const rawTables = await tx.metaAliasTable.findMany({
      where:
        access.isOwner || scopePermission(access, "ALL")
          ? {}
          : { id: { in: [...visible] } },
      orderBy: { name: "asc" },
      select: {
        id: true,
        name: true,
        defaultCountry: true,
        defaultCurrency: true,
      },
    });
    const identities = await sheetCountryIdentities(
      tx,
      rawTables.map((t) => t.id),
    );
    const tables = rawTables.map((t) => ({
      ...t,
      ...(identities.has(t.id)
        ? { identityCountry: identities.get(t.id)! }
        : {}),
    }));
    const foreign = rawLinked.filter(alias => { const table=tables.find(t=>t.id===alias.tableId); return table && inventorySheetForeignCountries(table,[...alias.effectivenessRows,...alias.effectivenessStates].map(r=>r.country)).length; });
    const rowIds=foreign.flatMap(a=>a.effectivenessRows.map(r=>r.id)),stateIds=foreign.flatMap(a=>a.effectivenessStates.map(s=>s.id));
    const [dayCounts,eventCounts] = await Promise.all([rowIds.length ? tx.metaEffectivenessDay.groupBy({by:["rowId"],where:{rowId:{in:rowIds}},_count:{_all:true}}) : Promise.resolve([]),stateIds.length ? tx.metaEffectivenessEvent.groupBy({by:["stateId"],where:{stateId:{in:stateIds}},_count:{_all:true}}) : Promise.resolve([])]);
    const daysByRow=new Map(dayCounts.map(c=>[c.rowId,c._count._all])),eventsByState=new Map(eventCounts.map(c=>[c.stateId,c._count._all]));
    const linked=rawLinked.map(a=>({...a,effectivenessRows:a.effectivenessRows.map(r=>({...r,_count:{days:daysByRow.get(r.id)??0}})),effectivenessStates:a.effectivenessStates.map(s=>({...s,_count:{events:eventsByState.get(s.id)??0}}))}));
    const countryIssues = linked.flatMap((a) => {
      const table = tables.find((t) => t.id === a.tableId);
      if (!table) return [];
      return inventorySheetForeignCountries(
        table,
        [...a.effectivenessRows, ...a.effectivenessStates].map(
          (r) => r.country,
        ),
      ).filter((country) => !isCountryCode(
        settings.rows[rowKey(a.id, country)]?.correctedFromCountry ?? "",
      )).map((country) => ({
        aliasId: a.id,
        tableId: a.tableId,
        tableName: table.name,
        country,
        expectedCountry: inventoryNamedCountry(table)!,
        origins: [
          ...a.effectivenessRows.filter(r => r.country === country).map(r => ({ kind: "Fila de Efectividad", id: r.id, country: r.country, hidden: r.hidden, days: r._count.days, events: 0 })),
          ...a.effectivenessStates.filter(s => s.country === country).map(s => ({ kind: "Estado de activación", id: s.id, country: s.country, hidden: false, days: 0, events: s._count.events })),
        ],
      }));
    });
    const issueNames = countryIssues.length
      ? new Map(
          (
            await tx.metaAlias.findMany({
              where: {
                id: { in: [...new Set(countryIssues.map((i) => i.aliasId))] },
              },
              select: { id: true, name: true },
            })
          ).map((a) => [a.id, a.name]),
        )
      : new Map<string, string>();
    return {
      ...(countryIssues.length
        ? {
            countryIssues: countryIssues.map((i) => ({
              ...i,
              name: issueNames.get(i.aliasId) ?? "Inventario",
            })),
          }
        : {}),
      synchronization: Object.fromEntries(linked.flatMap(alias => alias.effectivenessRows
        .filter(row => row.currency === "")
        .map(row => [JSON.stringify([categoryKey(alias.name),alias.tableId,row.country]), {
          aliasId: alias.id,
          ready: !!row.advisorId && !!row.displayCurrency && !settings.rows[rowKey(alias.id,row.country)]?.advisorReviews?.length,
        }] as const))),
      revision: list.revision,
      limits: settings.limits,
      cacRules: settings.cacRules,
      canEdit,
      canCorrectCountry: access.isOwner,
      canCreate:
        canEdit &&
        (access.isOwner || scopePermission(access, "ALL") === "EDIT"),
      tables,
      selected: tables.filter((t) => visible.has(t.id)).map((t) => t.id),
      columns: tables
        .filter((t) => visible.has(t.id))
        .flatMap((t) => {
          const regularCountries = inventorySheetCountries(
            t,
            settings.countries[t.id] ?? [],
            linked
              .filter((a) => a.tableId === t.id)
              .flatMap((a) =>
                [...a.effectivenessRows, ...a.effectivenessStates].map(
                  (r) => r.country,
                ),
              ),
          );
          const explicitlyCorrected = linked.filter((a) => a.tableId === t.id)
            .flatMap((a) => a.effectivenessRows.filter((r) => !r.hidden &&
              isCountryCode(settings.rows[rowKey(a.id, r.country)]?.correctedFromCountry ?? ""),
            ).map((r) => r.country));
          const countryList = [...new Set([...regularCountries, ...explicitlyCorrected])]
            .filter(isCountryCode);
          return countryList.length
            ? countryList.map((country) => ({
                id: t.id + ":" + country,
                tableId: t.id,
                country,
                name: t.name,
              }))
            : [{ id: t.id, tableId: t.id, country: "", name: t.name }];
        }),
    };
  });
}
export async function saveInventoryFactorLimits(actor: Actor, input: unknown) {
  const b = z
    .object({
      listId: id,
      revision: z.number().int().positive(),
      cacRules: z
        .object({
          review: z.number().positive().finite(),
          severe: z.number().positive().finite(),
          critical: z.number().positive().finite(),
          zero: z.number().positive().finite(),
        })
        .refine(
          (r) => r.review < r.severe && r.severe < r.critical,
          "Ordena los límites de menor a mayor.",
        )
        .optional(),
      limits: z
        .array(z.number().finite().min(0.01).max(10000000))
        .min(1)
        .max(101)
        .optional(),
    })
    .refine((v) => !!v.limits || !!v.cacRules, "Faltan límites.")
    .strict()
    .parse(input);
  return db.$transaction(async (tx) => {
    const { list } = await context(tx, actor, b.listId, true);
    demand(
      list.revision === b.revision,
      "La configuración cambió. Cierra y vuelve a abrir Factor antes de guardar.",
      409,
    );
    const settings = activationSettings(list.config);
    if (b.limits) settings.limits = b.limits;
    if (b.cacRules) settings.cacRules = b.cacRules;
    const updated = await tx.metaEffectivenessSheet.update({
      where: { id: list.id },
      data: {
        config: {
          ...(list.config as Record<string, Prisma.JsonValue>),
          inventoryActivation: settings as unknown as Prisma.InputJsonValue,
        },
        revision: { increment: 1 },
      },
    });
    await recordActivity(tx, {
      data: {
        actorId: actor.id,
        action: b.cacRules ? "INVENTARIO_LIMITES_CAC" : "INVENTARIO_LIMITES_FX",
        resourceId: list.id,
        detail: { salesRows: b.limits?.length, cacRules: b.cacRules },
      },
    });
    return { revision: updated.revision, limits: b.limits };
  });
}
export async function inventoryActivationAddSheet(
  actor: Actor,
  input: unknown,
) {
  const b = z
    .object({
      listId: id,
      tableId: id.optional(),
      name: name.optional(),
      country: z.string().refine(isCountryCode).optional(),
    })
    .strict()
    .parse(input);
  return db.$transaction(async (tx) => {
    const { list, access } = await context(tx, actor, b.listId, true);
    const config = (list.config ?? {}) as Record<string, Prisma.JsonValue>,
      settings = activationSettings(list.config);
    let table;
    if (b.tableId) {
      table = await tx.metaAliasTable.findUnique({ where: { id: b.tableId } });
      demand(table, "Hoja no disponible.", 404);
      demand(
        access.isOwner ||
          scopePermission(access, "ALL") === "EDIT" ||
          scopePermission(access, "TABLE:" + table.id) === "EDIT",
        "La hoja de destino no está compartida con edición.",
        403,
      );
    } else {
      demand(
        access.isOwner || scopePermission(access, "ALL") === "EDIT",
        "Crear hojas requiere acceso de edición a toda Efectividad.",
        403,
      );
      demand(b.name && b.country, "Indica nombre y país.");
      demand((await tx.metaAliasTable.count()) < 100, "Máximo100 hojas.");
      demand(
        !(await tx.metaAliasTable.findFirst({
          where: { name: { equals: b.name, mode: "insensitive" } },
        })),
        "Ya existe esa hoja. Elígela en la lista.",
        409,
      );
      table = await tx.metaAliasTable.create({
        data: {
          name: b.name,
          defaultCountry: b.country,
          defaultCurrency:
            b.country === "PE"
              ? "PEN"
              : b.country === "BO"
                ? "BOB"
                : b.country === "CO"
                  ? "COP"
                  : b.country === "EC"
                    ? "USD"
                    : "",
        },
      });
    }
    const identities = await sheetCountryIdentities(tx, [table.id]);
    const namedCountry = inventoryNamedCountry({
      ...table,
      ...(identities.has(table.id)
        ? { identityCountry: identities.get(table.id)! }
        : {}),
    });
    if (identities.has(table.id))
      settings.renamedTableCountries[table.id] = identities.get(table.id)!;
    demand(
      !namedCountry || !b.country || namedCountry === b.country,
      "Esta hoja tiene el nombre de un país. Usa ese país o elige su hoja correspondiente.",
      409,
    );
    if (b.country)
      settings.countries[table.id] = [
        ...new Set([...(settings.countries[table.id] ?? []), b.country]),
      ];
    settings.sheets = [...new Set([...settings.sheets, table.id])];
    await tx.metaEffectivenessSheet.update({
      where: { id: list.id },
      data: {
        config: {
          ...config,
          inventoryActivation: settings as unknown as Prisma.InputJsonValue,
        },
        revision: { increment: 1 },
      },
    });
    await recordActivity(tx, {
      data: {
        actorId: actor.id,
        action: "INVENTARIO_HOJA_EVALUACION",
        resourceId: list.id,
        detail: { tableId: table.id, created: !b.tableId },
      },
    });
    return table;
  });
}
/** Shared by Inventory and the financial sheet controls. Only explicitly managed rows change visibility. */
export async function syncInventoryActivationVisibility(
  tx: Tx,
  targets: { aliasId: string; country: string; active: boolean; campaignTask?: InventoryCampaignTask }[],
  removed = false,
) {
  const aliases = await tx.metaAlias.findMany({
    where: { id: { in: targets.map((t) => t.aliasId) } },
    select: {
      id: true,
      name: true,
      inventorySheetId: true,
      categoryAssignments: { select: { categoryId: true } },
      inventorySheet: { select: { id: true, config: true } },
    },
  });
  const lists = new Map(
    aliases.map((a) => [a.inventorySheet.id, a.inventorySheet]),
  );
  for (const list of lists.values()) {
    const settings = activationSettings(list.config);
    const own = aliases.filter((a) => a.inventorySheetId === list.id);
    for (const t of targets.filter((t) =>
      own.some((a) => a.id === t.aliasId),
    )) {
      const key = rowKey(t.aliasId, t.country),
        control = settings.rows[key];
      settings.rows[key] = {
        ...control,
        pinned: removed ? false : !t.active ? true : (control?.pinned ?? false),
        campaignTask: t.campaignTask ?? "NONE",
      };
      await tx.metaEffectivenessRow.updateMany({
        where: { aliasId: t.aliasId, country: t.country },
        data: {
          hidden: removed || settings.detachedAliases.includes(t.aliasId),
          revision: { increment: 1 },
        },
      });
    }
    if (removed)
      for (const a of own) {
        const item = await tx.metaInventoryItem.upsert({
          where: { sheetId_name: { sheetId: list.id, name: a.name } },
          create: { sheetId: list.id, name: a.name },
          update: {},
        });
        if (a.categoryAssignments.length)
          await tx.metaInventoryItemCategory.createMany({
            data: a.categoryAssignments.map((c) => ({
              itemId: item.id,
              categoryId: c.categoryId,
            })),
            skipDuplicates: true,
          });
        const visible = await tx.metaEffectivenessRow.count({
          where: { aliasId: a.id, legacy: false, hidden: false },
        });
        if (!visible && !settings.detachedAliases.includes(a.id))
          settings.detachedAliases.push(a.id);
      }
    await tx.metaEffectivenessSheet.update({
      where: { id: list.id },
      data: {
        config: {
          ...(list.config as Prisma.JsonObject),
          inventoryActivation: settings as unknown as Prisma.InputJsonValue,
        },
        revision: { increment: 1 },
      },
    });
  }
}
/** Metadata-only replacement preview: no daily facts, lifetime report or Graph calls. */
export async function inventoryReplacementContext(actor:Actor,input:unknown){
 const q=z.object({listId:id,tableId:id,country:z.string().refine(isCountryCode)}).strict().parse(input);
 return db.$transaction(async tx=>{
  const {list,canEdit}=await context(tx,actor,q.listId),settings=activationSettings(list.config);
  const aliases=await tx.metaAlias.findMany({where:{tableId:q.tableId,inventorySheetId:q.listId},select:{id:true,name:true,effectivenessStates:{where:{country:q.country},select:{active:true,revision:true}},effectivenessRows:{where:{country:q.country,legacy:false},select:{hidden:true}},objects:{where:{level:"campaign",aliasCountry:q.country,account:await accountWhere(actor)},select:{id:true},take:1}}});
  demand(settings.sheets.includes(q.tableId)||aliases.length,"Una hoja no pertenece a este Inventario.",403);
  return {canEdit,rows:aliases.map(alias=>{const state=alias.effectivenessStates[0],task=settings.rows[rowKey(alias.id,q.country)]?.campaignTask??"NONE";return {name:alias.name,hasRecord:!!state||!!alias.effectivenessRows.length||!!alias.objects.length,available:!(state?.active??alias.effectivenessRows.length>0)&&task==="NONE",targets:[{aliasId:alias.id,country:q.country,revision:state?.revision??0}]};})};
 },{timeout:30000});
}
export type InventoryReplacementContext=Awaited<ReturnType<typeof inventoryReplacementContext>>;
const target = z
  .object({
    aliasId: id,
    country: z.string().refine(isCountryCode),
    revision: z.number().int().nonnegative(),
  })
  .strict();
async function activationChange(actor: Actor, input: unknown, sharedTx?: Tx) {
  const b = z
    .object({
      listId: id,
      tableId: id,
      country: z.string().refine(isCountryCode).optional(),
      items: z
        .array(z.object({ name, targets: z.array(target).max(250) }).strict())
        .min(1)
        .max(1500),
      active: z.boolean().optional(),
      pinned: z.boolean().optional(),
      campaignTask: z.enum(["NONE", "CREATE", "STOP", "FLOW", "SYNC"]).optional(),
    })
    .strict()
    .refine(
      (v) =>
        v.active !== undefined ||
        v.pinned !== undefined ||
        v.campaignTask !== undefined,
      "Elige activación o fijación.",
    )
    .parse(input);
  const run = async (tx: Tx) => {
    const { list, access } = await context(tx, actor, b.listId, true),
      settings = activationSettings(list.config),
      catalog = await items(tx, b.listId);
    const table = await tx.metaAliasTable.findUnique({
      where: { id: b.tableId },
    });
    demand(table, "Hoja no disponible.", 404);
    const linked = await tx.metaAlias.findFirst({
      where: { tableId: table.id, inventorySheetId: list.id },
      select: { id: true },
    });
    demand(
      linked ||
        settings.sheets.includes(table.id) ||
        access.isOwner ||
        scopePermission(access, "ALL") === "EDIT" ||
        scopePermission(access, "TABLE:" + table.id) === "EDIT",
      "La hoja de destino no está autorizada.",
      403,
    );
    demand(
      new Set(b.items.map((i) => categoryKey(i.name))).size === b.items.length,
      "Inventario repetido.",
    );
    // Validate the entire selection and every state revision before any mutation.
    const plans = [];
    const tableAliases = await tx.metaAlias.findMany({
      where: { tableId: table.id },
      include: {
        effectivenessStates: true,
        effectivenessRows: { where: { legacy: false } },
      },
    });
    if (b.country)
      demand(
        (settings.countries[table.id] ?? []).includes(b.country) ||
          table.defaultCountry === b.country ||
          resolveCountry(table.name) === b.country ||
          tableAliases.some((a) =>
            [...a.effectivenessRows, ...a.effectivenessStates].some(
              (r) => r.country === b.country,
            ),
          ),
        "Agrega primero este país a la hoja de evaluación.",
        403,
      );
    for (const item of b.items) {
      const real = catalog.get(categoryKey(item.name));
      demand(real, "Un inventario cambió. Actualiza.", 409);
      const matches = tableAliases.filter(
        (a) => categoryKey(a.name) === categoryKey(real),
      );
      demand(
        matches.length <= 1,
        "Hay variantes del diplomado en esta hoja. Revisa las asignaciones antes de continuar.",
        409,
      );
      const alias = matches[0] ?? null;
      demand(
        !alias || alias.inventorySheetId === list.id,
        "El diplomado pertenece a otro Inventario en esta hoja.",
        409,
      );
      const countries = b.country
        ? [b.country]
        : alias
          ? [
              ...new Set([
                ...alias.effectivenessRows.map((r) => r.country),
                ...alias.effectivenessStates.map((s) => s.country),
              ]),
            ]
          : [];
      if (!countries.length) {
        // A sheet explicitly named for a country already supplies that choice.
        // Preserve an explicit default and existing row countries; never use Meta targeting.
        const sheetCountry = isCountryCode(table.defaultCountry)
          ? table.defaultCountry
          : resolveCountry(table.name);
        if (sheetCountry) countries.push(sheetCountry);
      }
      demand(
        countries.length > 0 && countries.every(isCountryCode),
        "No se pudo identificar el país de esta hoja. Usa el nombre del país o su código en la hoja.",
      );
      const current = countries.map((country) => ({
        aliasId: alias?.id ?? "",
        country,
        revision:
          alias?.effectivenessStates.find((s) => s.country === country)
            ?.revision ?? 0,
      }));
      demand(
        (current.length === item.targets.length &&
          current.every((t) =>
            item.targets.some(
              (x) =>
                x.aliasId === t.aliasId &&
                x.country === t.country &&
                x.revision === t.revision,
            ),
          )) ||
          (!item.targets.length &&
            (!alias ||
              countries.every(
                (country) =>
                  !alias.effectivenessStates.some(
                    (s) => s.country === country,
                  ) &&
                  !alias.effectivenessRows.some((r) => r.country === country),
              ))),
        "La activación cambió. Actualiza antes de guardar.",
        409,
      );
      plans.push({ real, alias, countries });
    }
    let changed = 0;
    for (const plan of plans) {
      if (!plan.alias && b.active === false) continue;
      let alias = plan.alias;
      if (!alias) {
        const created = await tx.metaAlias.create({
          data: {
            tableId: table.id,
            inventorySheetId: list.id,
            name: plan.real,
          },
        });
        alias = {
          ...created,
          effectivenessStates: [],
          effectivenessRows: [],
        };
        const source = await tx.metaInventoryItem.findFirst({
          where: { sheetId: list.id, name: plan.real },
          include: { categories: true },
        });
        if (source?.categories.length)
          await tx.metaInventoryCategoryAssignment.createMany({
            data: source.categories.map((c) => ({
              aliasId: created.id,
              categoryId: c.categoryId,
            })),
            skipDuplicates: true,
          });
      }
      const wasDetached = settings.detachedAliases.includes(alias.id);
      if (b.active === true || b.campaignTask === "CREATE" || b.pinned === true)
        settings.detachedAliases = settings.detachedAliases.filter(
          (id) => id !== alias.id,
        );
      for (const country of plan.countries) {
        const old = alias.effectivenessStates.find(
            (s) => s.country === country,
          ),
          key = rowKey(alias.id, country),
          control = settings.rows[key];
        const active =
            b.active ?? old?.active ?? (b.campaignTask === "CREATE" ? false : !!plan.alias),
          pinned = b.pinned ?? control?.pinned ?? false,
          campaignTask =
            b.campaignTask ??
            (b.active !== undefined
              ? "NONE"
              : (control?.campaignTask ?? "NONE"));
        if (
          old &&
          !wasDetached &&
          old.active === active &&
          control?.pinned === pinned &&
          (control?.campaignTask ?? "NONE") === campaignTask
        )
          continue;
        const state = await tx.metaEffectivenessState.upsert({
          where: { aliasId_country: { aliasId: alias.id, country } },
          create: { aliasId: alias.id, country, active, revision: 1 },
          update: { active, revision: { increment: 1 } },
        });
        const needsAssignment =
          active &&
          (b.active === true || b.campaignTask === "CREATE") &&
          (!alias.effectivenessRows.some(
            (row) => row.country === country && row.advisorId,
          ) ||
            !alias.effectivenessRows.some(
              (row) => row.country === country && row.displayCurrency,
            ));
        settings.rows[key] = {
          ...control,
          pinned,
          campaignTask,
          ...(needsAssignment
            ? {
                pendingAssignmentAt:
                  control?.pendingAssignmentAt ?? new Date().toISOString(),
              }
            : {}),
        };
        await tx.metaEffectivenessRow.upsert({
          where: {
            aliasId_country_currency: {
              aliasId: alias.id,
              country,
              currency: "",
            },
          },
          create: {
            aliasId: alias.id,
            country,
            currency: "",
            displayCurrency: table.defaultCurrency,
            hidden:
              settings.detachedAliases.includes(alias.id) ||
              (!active && !pinned),
          },
          update: {
            hidden:
              settings.detachedAliases.includes(alias.id) ||
              (!active && !pinned),
          },
        });
        await tx.metaEffectivenessRow.updateMany({
          where: { aliasId: alias.id, country, legacy: false },
          data: {
            hidden:
              settings.detachedAliases.includes(alias.id) ||
              (!active && !pinned),
          },
        });
        await tx.metaEffectivenessEvent.create({
          data: {
            stateId: state.id,
            actorId: actor.id,
            active,
            snapshot: {
              source: "INVENTORY_SHEET",
              action:
                b.active !== undefined
                  ? "ACTIVATION"
                  : b.pinned !== undefined
                    ? "PIN"
                    : "CAMPAIGN_TASK",
              campaignTask,
              pinned,
              priorActive: old?.active ?? (plan.alias ? true : false),
            },
          },
        });
        changed++;
      }
    }
    for (const aliasId of new Set(
      plans.flatMap((plan) => (plan.alias ? [plan.alias.id] : [])),
    )) {
      const visible = await tx.metaEffectivenessRow.count({
        where: { aliasId, legacy: false, hidden: false },
      });
      if (!visible && !settings.detachedAliases.includes(aliasId)) {
        settings.detachedAliases.push(aliasId);
        const alias = await tx.metaAlias.findUniqueOrThrow({
          where: { id: aliasId },
          include: { categoryAssignments: true },
        });
        const item = await tx.metaInventoryItem.upsert({
          where: { sheetId_name: { sheetId: list.id, name: alias.name } },
          create: { sheetId: list.id, name: alias.name },
          update: {},
        });
        if (alias.categoryAssignments.length)
          await tx.metaInventoryItemCategory.createMany({
            data: alias.categoryAssignments.map((c) => ({
              itemId: item.id,
              categoryId: c.categoryId,
            })),
            skipDuplicates: true,
          });
      }
    }
    settings.sheets = [...new Set([...settings.sheets, table.id])];
    await tx.metaEffectivenessSheet.update({
      where: { id: list.id },
      data: {
        config: {
          ...(list.config as Record<string, Prisma.JsonValue>),
          inventoryActivation: settings as unknown as Prisma.InputJsonValue,
        },
        revision: { increment: 1 },
      },
    });
    await recordActivity(tx, {
      data: {
        actorId: actor.id,
        action: "INVENTARIO_ACTIVACION_HOJA",
        resourceId: list.id,
        detail: {
          tableId: table.id,
          items: b.items.length,
          changed,
          active: b.active ?? null,
          pinned: b.pinned ?? null,
        },
      },
    });
    return { changed };
  };
  return sharedTx ? run(sharedTx) : db.$transaction(run, { timeout: 120000 });
}
export async function inventoryActivationChange(actor: Actor, input: unknown) {
  return activationChange(actor, input);
}
/** Server-derived Meta receipt; reuse the same financial CAS, events and visibility rules. */
export async function inventoryMetaStatusChange(
  tx: Tx,
  actor: Actor,
  scope: { listId: string; tableId: string; aliasId: string; country: string; name: string },
  change: { active: boolean; campaignTask: InventoryCampaignTask },
) {
  const state = await tx.metaEffectivenessState.findUnique({
    where: { aliasId_country: { aliasId: scope.aliasId, country: scope.country } },
    select: { revision: true },
  });
  await activationChange(actor, {
    listId: scope.listId, tableId: scope.tableId, country: scope.country,
    items: [{ name: scope.name, targets: [{ aliasId: scope.aliasId, country: scope.country, revision: state?.revision ?? 0 }] }],
    ...change,
    ...(!change.active ? { pinned: true } : {}),
  }, tx);
  return (await tx.metaEffectivenessState.findUniqueOrThrow({
    where: { aliasId_country: { aliasId: scope.aliasId, country: scope.country } },
    select: { revision: true },
  })).revision;
}
/** Pair replacement is atomic: retiring item stays on until its campaign is actually stopped. */
async function activationReplace(actor: Actor, input: unknown, sharedTx?: Tx) {
  const choice = z.object({ name, targets: z.array(target).max(250) }).strict();
  const b = z
    .object({
      listId: id,
      tableId: id,
      country: z.string().refine(isCountryCode),
      from: choice,
      to: choice,
      mode: z.enum(["MANUAL", "SAME", "OTHER"]),
    })
    .strict()
    .parse(input);
  demand(
    categoryKey(b.from.name) !== categoryKey(b.to.name),
    "Elige otro diplomado para reemplazar.",
  );
  const run = async (tx: Tx) => {
    const { list } = await context(tx, actor, b.listId, true),
      settings = activationSettings(list.config),
      catalog = await items(tx, b.listId);
    const from = catalog.get(categoryKey(b.from.name)),
      to = catalog.get(categoryKey(b.to.name));
    demand(from && to, "El catálogo cambió. Actualiza y elige de nuevo.", 409);
    const candidates = await tx.metaAlias.findMany({
      where: { tableId: b.tableId },
      include: {
        effectivenessStates: true,
        effectivenessRows: { where: { legacy: false } },
      },
    });
    const candidate = candidates.find(
      (a) => categoryKey(a.name) === categoryKey(to),
    );
    const state = candidate?.effectivenessStates.find(
      (s) => s.country === b.country,
    );
    const pending = candidate
      ? settings.rows[rowKey(candidate.id, b.country)]?.campaignTask
      : "NONE";
    demand(
      !(
        state?.active ??
        candidate?.effectivenessRows.some((r) => r.country === b.country)
      ) &&
        (!pending || pending === "NONE"),
      "El reemplazo ya está activo o tiene una campaña pendiente en este país. Elige otro.",
      409,
    );
    if (b.mode !== "MANUAL") {
      const [canonical, aliases] = await Promise.all([
        tx.metaInventoryItem.findMany({
          where: { sheetId: b.listId, name: { in: [from, to] } },
          include: { categories: { include: { category: true } } },
        }),
        tx.metaAlias.findMany({
          where: { inventorySheetId: b.listId, name: { in: [from, to] } },
          include: { categoryAssignments: { include: { category: true } } },
        }),
      ]);
      const primary = (n: string) =>
        new Set([
          ...canonical
            .filter((i) => i.name === n)
            .flatMap((i) =>
              i.categories
                .filter((c) => c.category.kind === "PRIMARY")
                .map((c) => c.categoryId),
            ),
          ...aliases
            .filter((i) => i.name === n)
            .flatMap((i) =>
              i.categoryAssignments
                .filter((c) => c.category.kind === "PRIMARY")
                .map((c) => c.categoryId),
            ),
        ]);
      const old = primary(from),
        next = primary(to),
        shared = [...next].some((c) => old.has(c));
      demand(
        b.mode === "SAME" ? shared : next.size > 0 && !shared,
        "Las categorías cambiaron. Vuelve a proponer un reemplazo.",
        409,
      );
    }
    await activationChange(
      actor,
      {
        listId: b.listId,
        tableId: b.tableId,
        country: b.country,
        items: [b.from],
        campaignTask: "STOP",
      },
      tx,
    );
    await activationChange(
      actor,
      {
        listId: b.listId,
        tableId: b.tableId,
        country: b.country,
        items: [b.to],
        active: true,
        campaignTask: "CREATE",
      },
      tx,
    );
    await recordActivity(tx, {
      data: {
        actorId: actor.id,
        action: "INVENTARIO_REEMPLAZO_PAIS",
        resourceId: b.listId,
        detail: {
          tableId: b.tableId,
          country: b.country,
          from,
          to,
          mode: b.mode,
        },
      },
    });
    return { from, to, country: b.country };
  };
  return sharedTx ? run(sharedTx) : db.$transaction(run, { timeout: 120000 });
}
export async function inventoryActivationReplace(actor: Actor, input: unknown) {
  return activationReplace(actor, input);
}
const choice = z.object({ name, targets: z.array(target).max(250) }).strict();
export const inventoryReplacementBatchSchema = z
    .object({
      listId: id,
      tableId: id,
      country: z.string().refine(isCountryCode),
      replacements: z
        .array(
          z
            .object({
              from: choice,
              to: choice,
              mode: z.enum(["MANUAL", "SAME", "OTHER"]),
            })
            .strict(),
        )
        .min(1)
        .max(100),
    })
    .strict()
;

export async function inventoryActivationReplaceBatch(actor: Actor, input: unknown, sharedTx?: Tx) {
  const b = inventoryReplacementBatchSchema.parse(input);
  const origins = new Set(b.replacements.map((r) => categoryKey(r.from.name)));
  const destinations = new Set(
    b.replacements.map((r) => categoryKey(r.to.name)),
  );
  demand(
    origins.size === b.replacements.length &&
      destinations.size === b.replacements.length &&
      ![...destinations].some((n) => origins.has(n)),
    "No repitas diplomados ni uses uno del bloque que vas a reemplazar.",
  );
  const run = async (tx: Tx) => {
      const results = [];
      for (const replacement of b.replacements)
        results.push(
          await activationReplace(
            actor,
            {
              listId: b.listId,
              tableId: b.tableId,
              country: b.country,
              ...replacement,
            },
            tx,
          ),
        );
      return { replaced: results.length, results };
    };
  return sharedTx ? run(sharedTx) : db.$transaction(run,{timeout:120000});
}
export type SheetInterval = {
  cac?: ReturnType<typeof inventoryCacSummary>;
  /** Inclusive daily sales window: activation start through the day before the next activation, or today. */
  salesUntil: string | null;
  metaSpend?: number | null;
  metaComplete?: boolean;
  metaAssessment?: ReturnType<typeof trialAssessment>;
  hours?: number | null;
  since: string | null;
  until: string | null;
  days: number | null;
  sales: number | null;
  budget: number | null;
  complete: boolean;
  assessment: ReturnType<typeof trialAssessment>;
  country: string;
  partialDays: boolean;
};
async function activationReport(
  actor: Actor,
  input: unknown,
  authorizedTable?: string,
  sharedTx?: Tx,
  cacOnly = false,
) {
  const q = z
    .object({
      since: z.iso.date().optional(),
      until: z.iso.date().optional(),
      fromActivation: z.literal("true").optional(),
      listId: id,
      tableIds: z.string().max(2500),
      byCountry: z.literal("true").optional(),
      country: z.string().refine(isCountryCode).optional(),
      summary:z.literal("true").optional(),
      historyName: name.optional(),
      historyTableId: id.optional(),
    })
    .strict()
    .parse(input);
  demand(!q.summary||!q.historyName,"El resumen no consulta historial individual.");
  cacOnly=cacOnly||q.summary==="true";
  const reportToday = limaDay(new Date());
  demand(!!q.since === !!q.until, "Indica ambas fechas del período.");
  demand(!q.fromActivation || !q.since, "Elige rango o desde activación.");
  if (q.since && q.until)
    demand(
      q.since >= "2004-01-01" && q.since <= q.until && q.until <= reportToday,
      "Período de análisis inválido.",
    );
  const tableIds = q.tableIds.split(",").filter(Boolean);
  demand(
    tableIds.length <= 20 && new Set(tableIds).size === tableIds.length,
    "Elige hasta20 hojas diferentes.",
  );
  const run = async (tx: Tx) => {
    if (authorizedTable)
      demand(
        tableIds.length === 1 && tableIds[0] === authorizedTable,
        "Hoja fuera del documento.",
        403,
      );
    const authorizedList = authorizedTable
      ? await tx.metaEffectivenessSheet.findFirst({
          where: { id: q.listId, kind: "INVENTORY", archivedAt: null },
        })
      : null;
    if (authorizedTable)
      demand(authorizedList, "Inventario no disponible.", 404);
    const { list, canEdit } = authorizedList
        ? { list: authorizedList, canEdit: false }
        : await context(tx, actor, q.listId),
      settings = activationSettings(list.config),
      catalog = await items(tx, list.id);
    if (q.historyName)
      demand(
        catalog.has(categoryKey(q.historyName)),
        "Inventario no disponible.",
        404,
      );
    const storedAliases = await tx.metaAlias.findMany({
      where: {
        inventorySheetId: list.id,
        tableId: { in: tableIds },
        ...(q.historyName
          ? { name: catalog.get(categoryKey(q.historyName)) }
          : {}),
      },
      include: {
        effectivenessRows: {
          where: { legacy: false },
          select: { country: true, hidden: true, currency: true, displayCurrency: true, advisorId: true },
        },
        effectivenessStates: {select:{id:true,country:true,active:true,revision:true}},
      },
    });
    const eventRows=storedAliases.length?await tx.$queryRaw<{id:string;stateId:string;active:boolean;createdAt:Date;priorActive:unknown}[]>`
      SELECT e.id,e."stateId",e.active,e."createdAt",e.snapshot->'priorActive' AS "priorActive"
      FROM "MetaEffectivenessEvent" e JOIN "MetaEffectivenessState" s ON s.id=e."stateId"
      WHERE s."aliasId" IN (${Prisma.join(storedAliases.map(alias=>alias.id))}) ORDER BY e."createdAt",e.id`:[];
    const byState=new Map<string,{id:string;active:boolean;createdAt:Date;snapshot:Record<string,unknown>}[]>();
    for(const event of eventRows){const item={id:event.id,active:event.active,createdAt:event.createdAt,snapshot:typeof event.priorActive==="boolean"?{priorActive:event.priorActive}:{}};const bucket=byState.get(event.stateId);if(bucket)bucket.push(item);else byState.set(event.stateId,[item]);}
    const aliases=storedAliases.map(alias=>({...alias,effectivenessStates:alias.effectivenessStates.map(state=>({...state,events:byState.get(state.id)??[]}))}));
    // Only an explicit lifetime evaluation needs provider start metadata; one bounded batch.
    const providerStarts = q.fromActivation && aliases.length ? await tx.metaAdObject.findMany({
      where: { aliasId: { in: aliases.map(a => a.id) }, level: "campaign" },
      select: { aliasId: true, aliasCountry: true, createdTime: true, scheduledStart: true },
    }) : [];
    const startsByCountry = new Map<string, string>();
    const startsByAlias = new Map<string, string>();
    for (const campaign of providerStarts) {
      const start = campaign.scheduledStart ?? campaign.createdTime;
      if (!start || start > new Date()) continue;
      const key = JSON.stringify([campaign.aliasId, campaign.aliasCountry]);
      const day = limaDay(start), previous = startsByCountry.get(key);
      if (!previous || day < previous) startsByCountry.set(key, day);
      if (campaign.aliasId && (!startsByAlias.has(campaign.aliasId) || day < startsByAlias.get(campaign.aliasId)!)) startsByAlias.set(campaign.aliasId, day);
    }
    const allowed = new Set([
      ...settings.sheets,
      ...(
        await tx.metaAlias.findMany({
          where: { inventorySheetId: list.id },
          select: { tableId: true },
        })
      ).map((a) => a.tableId),
    ]);
    demand(
      tableIds.every((id) => allowed.has(id)),
      "Una hoja no pertenece a este Inventario.",
      403,
    );
    const today = limaDay(new Date()),
      floor = cacOnly && !q.fromActivation ? (q.since ?? cacWindow(today).since) : q.fromActivation
        ? "2004-01-01"
        : [
            new Date(Date.parse(today) - 365 * 86400000)
              .toISOString()
              .slice(0, 10),
            ...(q.since ? [q.since] : []),
          ].sort()[0],
      rates = await tx.metaFxDay.findMany({
        where: { day: { gte: floor, lte: today } },
      }),
      fx = new Map(rates.map((r) => [r.day, r.rates as FxRates]));
    const registered = cacOnly ? new Map<string, string>() : await recordedStarts(
      tx,
      aliases.map((a) => a.id),
      today,
    );
    const output = [];
    for (const tableId of tableIds) {
      const tableAliases = aliases.filter((a) => a.tableId === tableId);
      const relevantPeriods = tableAliases.flatMap((alias) =>
        alias.effectivenessStates.flatMap((state) =>
          periods(state.events, state.active).slice(0, q.historyName ? 100 : 1),
        ),
      );
      const starts = relevantPeriods
        .flatMap((period) =>
          period.since ? [limaDay(new Date(period.since))] : [],
        )
        .filter((day) => day >= floor && day <= today)
        .sort();
      const linkedFloor = cacOnly && !q.fromActivation ? null : await recordedTableFloor(tx, tableId, today);
      const sourceSince = cacOnly && !q.fromActivation ? (q.since ?? cacWindow(today).since) :
        [
          ...(linkedFloor && linkedFloor >= floor ? [linkedFloor] : []),
          q.since ?? cacWindow(today).since,
          ...tableAliases.flatMap(alias => startsByAlias.get(alias.id) ?? []),
          ...starts,
          ...[...registered.entries()]
            .filter(([key]) =>
              tableAliases.some((a) => JSON.parse(key)[0] === a.id),
            )
            .map(([, d]) => d)
            .filter((d) => d >= floor && d <= today),
        ].sort()[0] ?? today;
      // Payments can arrive after stopping. Only the next activation closes the sales window.
      const sourceUntil = cacOnly ? (q.until ?? today) : today;
      const source = await inventoryEffectivenessSource(
        actor,
        tableId,
        sourceSince,
        sourceUntil,
        tx,
      );
      const rowsByAlias = new Map<string, typeof source.rows>();
      for (const row of source.rows) {
        if (q.country && row.country !== q.country) continue;
        const rows = rowsByAlias.get(row.aliasId) ?? [];
        rows.push(row);
        rowsByAlias.set(row.aliasId, rows);
      }
      for (const alias of tableAliases) {
        const states = alias.effectivenessStates;
        const countries = new Set([
          ...states.map((state) => state.country),
          ...alias.effectivenessRows.map((row) => row.country),
        ]);
        const allRows = (rowsByAlias.get(alias.id) ?? []).filter((row) =>
          countries.has(row.country),
        );
        for (const rows of q.byCountry
          ? allRows.map((row) => [row])
          : [allRows]) {
          const targets = rows.map((r) => ({
            aliasId: alias.id,
            country: r.country,
            revision:
              states.find((s) => s.country === r.country)?.revision ?? 0,
          }));
          const history: SheetInterval[] = [];
          const firstKnownStarts = new Map<string, string>();
          for (const row of cacOnly && !q.fromActivation ? [] : rows) {
            const state = states.find((s) => s.country === row.country),
              observed = reportingActivity(
                row.days,
                (state?.events ?? []).map((e) => ({
                  id: e.id,
                  active: e.active,
                  createdAt: e.createdAt.toISOString(),
                })),
                new Date().toISOString(),
              ),
              ranges: {
                since: string | null;
                until: string | null;
                inferred?: boolean;
                through?: string;
              }[] = observed.periods.length
                ? observed.periods.map((p) => ({
                    since: p.from,
                    until: p.until,
                    inferred: p.id.startsWith("registration:"),
                    through: p.through,
                  }))
                : periods(state?.events ?? [], row.active).map((p) => ({
                    ...p,
                    through: undefined,
                  }));
            if (observed.since) firstKnownStarts.set(row.country, observed.since);
            for (const period of ranges.slice(0, q.historyName ? 100 : 1)) {
              const since = period.since
                  ? limaDay(new Date(period.since))
                  : null,
                until =
                  period.through ??
                  (period.until ? limaDay(new Date(period.until)) : today);
              const dates =
                since && since >= floor ? trialDays(since, until, []) : [];
              const next = ranges[ranges.indexOf(period) - 1];
              const salesUntil = next?.since
                ? new Date(Date.parse(limaDay(new Date(next.since))) - 86400000)
                    .toISOString()
                    .slice(0, 10)
                : today;
              const salesDates =
                since && since >= floor && salesUntil >= since
                  ? trialDays(since, salesUntil, [])
                  : [];
              let salesComplete = !!salesDates.length;

              const overlapping = ranges.some(
                (other) =>
                  other !== period &&
                  dates.some(
                    (day) =>
                      (!other.since || limaDay(new Date(other.since)) <= day) &&
                      (!other.until || limaDay(new Date(other.until)) >= day),
                  ),
              );
              let sales: number | null = null,
                budget: number | null = null,
                complete = !!dates.length && !overlapping;
              let metaSpend: number | null = null,
                metaComplete = !!dates.length && !overlapping;
              for (const day of dates) {
                const d = row.days[day];
                if (q.historyName) {
                  const parts = d?.sourceSpend ?? [];
                  if (!parts.length || d?.partialMetrics.includes("spend"))
                    metaComplete = false;
                  for (const part of parts) {
                    const value = convertMoney(
                      part.amount,
                      part.currency,
                      "PEN",
                      fx.get(day),
                    );
                    if (value === null) metaComplete = false;
                    else metaSpend = (metaSpend ?? 0) + value;
                  }
                }
                const p =
                  d?.budget === null || d?.budget === undefined
                    ? null
                    : convertMoney(d.budget, row.currency, "PEN", fx.get(day));
                if (p !== null) budget = (budget ?? 0) + p;
                if (
                  p === null ||
                  d?.na.includes("budget") ||
                  d?.partialMetrics.includes("budget")
                )
                  complete = false;
              }
              for (const day of salesDates) {
                const d = row.days[day],
                  v = d?.sales ?? null;
                if (v !== null) sales = (sales ?? 0) + v;
                if (
                  v === null ||
                  d?.na.includes("sales") ||
                  d?.partialMetrics.includes("sales")
                )
                  salesComplete = false;
              }
              complete = complete && salesComplete;
              history.push({
                ...period,
                cac: q.historyName && since
                  ? inventoryCacSummary({
                      row,
                      since,
                      until: salesUntil,
                      rates: fx,
                      rules: settings.cacRules,
                    })
                  : undefined,
                salesUntil: since ? salesUntil : null,
                ...(q.historyName
                  ? {
                      metaSpend,
                      metaComplete,
                      metaAssessment: inventoryFactorAssessment(
                        sales,
                        metaSpend,
                        metaComplete && salesComplete,
                        settings.limits,
                      ),
                      hours:
                        period.since && !period.inferred
                          ? Math.max(
                              0,
                              (new Date(
                                period.until ?? new Date().toISOString(),
                              ).getTime() -
                                new Date(period.since).getTime()) /
                                3600000,
                            )
                          : null,
                    }
                  : {}),
                days: dates.length || null,
                sales,
                budget,
                complete,
                assessment: inventoryFactorAssessment(
                  sales,
                  budget,
                  complete,
                  settings.limits,
                ),
                country: row.country,
                partialDays:
                  !!period.since &&
                  !!period.until &&
                  limaDay(new Date(period.since)) === until,
              });
            }
          }
          const current = rows.map((r) =>
              history.find((h) => h.country === r.country),
            ),
            sales = current.some(
              (h) => h?.sales !== null && h?.sales !== undefined,
            )
              ? current.reduce((n, h) => n + (h?.sales ?? 0), 0)
              : null,
            budget = current.some(
              (h) => h?.budget !== null && h?.budget !== undefined,
            )
              ? current.reduce((n, h) => n + (h?.budget ?? 0), 0)
              : null,
            complete = current.length > 0 && current.every((h) => h?.complete);
          const campaignTasks = [
            ...new Set(
              targets.map((t) =>
                !states.some((s) => s.country === t.country) &&
                alias.effectivenessRows.some(
                  (r) => r.country === t.country && r.hidden,
                )
                  ? "NONE"
                  : (settings.rows[rowKey(t.aliasId, t.country)]
                      ?.campaignTask ?? "NONE"),
              ),
            ),
          ].filter((task) => task !== "NONE");
          output.push({
            ...inventoryUsage(
              rows.flatMap((row) =>
                periods(
                  states.find((s) => s.country === row.country)?.events ?? [],
                  row.active,
                ),
              ),
            ),
            ...(rows.some(
              (row) =>
                !states.some((s) => s.country === row.country) &&
                alias.effectivenessRows.some(
                  (r) => r.country === row.country && r.hidden,
                ),
            )
              ? { usage: "UNKNOWN" as const, activationHours: null }
              : {}),
            country: q.byCountry ? rows[0]?.country : undefined,
            campaignTasks,
            campaignTask:
              campaignTasks.length > 1 ? "MIXED" : (campaignTasks[0] ?? "NONE"),
            countryAssessments: rows.map((r) => ({
              country: r.country,
              assessment:
                history.find((h) => h.country === r.country)?.assessment ??
                inventoryFactorAssessment(null, null, false, settings.limits),
            })),
            name: alias.name,
            tableId,
            targets,
            synchronizationReady: rows.length > 0 && rows.every(r => {
              const saved = alias.effectivenessRows.find(candidate => candidate.country === r.country && candidate.currency === "");
              return !!saved?.advisorId && !!saved.displayCurrency && !settings.rows[rowKey(alias.id,r.country)]?.advisorReviews?.length;
            }),
            activation: !rows.length
              ? "UNKNOWN"
              : rows.every((r) => r.active)
                ? "ACTIVE"
                : rows.every((r) => !r.active)
                  ? "INACTIVE"
                  : "MIXED",
            pinned:
              targets.length > 0 &&
              targets.every(
                (t) => settings.rows[rowKey(t.aliasId, t.country)]?.pinned,
              ),
            assessment: inventoryFactorAssessment(
              sales,
              budget,
              complete,
              settings.limits,
            ),
            sales,
            budget,
            complete,
            since: current[0]?.since ?? null,
            ...(q.byCountry ? {activeUntil: current[0]?.until ?? null} : {}),
            activeDays: current[0]?.days ?? null,
            history: q.historyName ? history : undefined,
            cac:
              rows.length === 1
                ? inventoryCacSummary({
                    row: rows[0],
                    ...(q.fromActivation
                      ? {
                          since: startsByCountry.get(JSON.stringify([alias.id, rows[0].country])) ?? firstKnownStarts.get(rows[0].country) ?? (current[0]?.since ? limaDay(new Date(current[0].since)) : today),
                          until: today,
                        }
                      : q.since && q.until
                        ? { since: q.since, until: q.until }
                        : cacWindow(today)),
                    rates: fx,
                    rules: settings.cacRules,
                  })
                : undefined,
          });
        }
      }
    }
    return { canEdit, rows: output, today };
  };
  return sharedTx
    ? run(sharedTx)
    : db.$transaction(run, {
        timeout: 120000,
        isolationLevel: "RepeatableRead",
      });
}
export async function inventoryActivationReport(actor: Actor, input: unknown) {
  return activationReport(actor, input);
}
/** Aggregate-only read of aliases on the currently authorized financial table. */
export async function financialCatalogStatus(actor: Actor, input: unknown) {
  const q = z.object({ tableId: id, since: z.iso.date().optional(), until: z.iso.date().optional(), fromActivation: z.literal("true").optional() }).strict().parse(input);
  return db.$transaction(
    async (tx) => {
      ownerOnly(actor);
      await checkFinancialContext(actor, tx);
      const access = await financialAccess(actor, tx),
        cap = financialContext(actor);
      demand(
        access.isOwner ||
          scopePermission(access, "ALL") ||
          (cap?.tableIds.includes(q.tableId) &&
            scopePermission(access, cap.scope)),
        "Hoja fuera del documento compartido.",
        403,
      );
      const aliases = await tx.metaAlias.findMany({
        where: { tableId: q.tableId },
        select: { id: true, inventorySheetId: true },
      });
      const lists = [
        ...new Set(
          aliases
            .map((a) => a.inventorySheetId)
            .filter((v): v is string => !!v),
        ),
      ];
      const rows = [];
      for (const listId of lists) {
        const list = await tx.metaEffectivenessSheet.findFirst({
          where: { id: listId, kind: "INVENTORY", archivedAt: null },
          select: { id: true },
        });
        if (!list) continue;
        const report = await activationReport(
          actor,
          { listId, tableIds: q.tableId, byCountry: "true", since: q.since, until: q.until, fromActivation: q.fromActivation },
          q.tableId,
          tx,
          true,
        );
        for (const row of report.rows)
          for (const target of row.targets) {
            if (!aliases.some((a) => a.id === target.aliasId)) continue;
            rows.push({
              aliasId: target.aliasId,
              country: target.country,
              cac: row.cac,
              assessment:
                row.countryAssessments.find((c) => c.country === target.country)
                  ?.assessment ?? row.assessment,
            });
          }
      }
      return { tableId: q.tableId, rows };
    },
    { timeout: 120000, isolationLevel: "RepeatableRead" },
  );
}
export type FinancialCatalogStatus = Awaited<
  ReturnType<typeof financialCatalogStatus>
>;
export type InventorySheetActivationReport = Awaited<
  ReturnType<typeof inventoryActivationReport>
>;
export type InventorySheetActivationDirectory = Awaited<
  ReturnType<typeof inventoryActivationDirectory>
>;
