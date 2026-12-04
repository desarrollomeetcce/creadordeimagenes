import { syncFinancialCountries } from "./financial-country-sync";
import { readCacRules, type CacRules } from "./inventory-cac-policy";
import { isPerformanceManager, performanceManager } from "./performance-access";
import { checkFinancialContext } from "./financial-access";
import {
  assertUnlinkedColumns,
  linkCoversDay,
  linkMetrics,
} from "./column-link-policy";
import { activeWorkbookSheetId } from "./workbook-scope";
import { linkFinancialInventory } from "./financial-inventory";
import type { InventoryNameDecision } from "./inventory-duplicates";
import { advisorSalesPlan } from "./advisor-sales-plan";
import { limaDay } from "./advisor-attribution";
import { createHash } from "node:crypto";
import { sheetMetrics, type SheetMetric } from "./period-summary";
import { db } from "../db";
import { financialRowPresence } from "./financial-row-presence";
import { Prisma } from "@prisma/client";
import { ownerOnly } from "./financial-access";
import { demand } from "../errors";
import { recordActivity } from "../activity";
import { accountWhere, type Actor } from "./service";
import { convertMoney, type FxRates } from "./exchange-rates";
type Tx = Prisma.TransactionClient;
const key = (a: string, p: string) => JSON.stringify([a, p]);
const salesDayWhere: Prisma.MetaEffectivenessDayWhereInput = {
  OR: [
    { sales: { not: null } },
    { salesOverridden: true },
    { annotations: { path: ["sales"], not: Prisma.AnyNull } },
  ],
};
export async function effectivenessLock(tx: Tx, actor: Actor) {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(884411)`;
  await checkFinancialContext(actor, tx);
}
type Amount = { currency: string; amount: number };
export type EffectivenessCell = {
  sourceBase?: number | null;
  metaSpend?: number | null;
  budget: number | null;
  spend: number | null;
  base: number | null;
  sales: number | null;
  fixedCost: number | null;
  campaigns: number;
  updatedAt: string | null;
  revision: number;
  sourceSpend: Amount[];
  sourceFixedCost: Amount[];
  fxMissing: boolean;
  fxPending: SheetMetric[];
  linked: Partial<
    Record<SheetMetric, { tableId: string; name: string; matched: boolean }>
  >;
  na: SheetMetric[];
  automaticNa: SheetMetric[];
  manual: SheetMetric[];
  synced: Partial<Record<SheetMetric, string>>;
  partialMetrics: SheetMetric[];
  fx: {
    from: string;
    to: string;
    rate: number;
    date: string;
    source: string;
    url: string;
  }[];
};

export type EffectivenessRow = {
  pinned?: boolean;
  metaHistoryMode?: string;
  metaHistorySince?: string | null;
  supports?: { id: string; advisorId: string; name: string; until: string }[];
  aliasId: string;
  advisorId: string | null;
  country: string;
  currency: string;
  rowRevision: number;
  days: Record<string, EffectivenessCell>;
  campaigns: number;
  timezones: string[];
  active: boolean;
  metaActive?: boolean;
  stateRevision: number;
  lastStateChange: string | null;
  advisorReviews?: { advisorId: string; name: string; createdAt: string }[];
  pendingAssignmentAt?: string;
  campaignTask?: "NONE" | "CREATE" | "STOP" | "FLOW" | "SYNC";
  token: string;
  advisorChanges: Record<
    string,
    { status: "PENDING" | "APPROVED" | "AUTOMATIC" }
  >;
};
export type EffectivenessSheet = {
  table: {
    id: string;
    name: string;
    aliasColumnName: string;
    defaultCountry: string;
    defaultCurrency: string;
    aliases: {
      id: string;
      name: string;
      categoryAssignments: {
        category: { id: string; name: string; kind: string };
      }[];
    }[];
  };
  rows: EffectivenessRow[];
  since: string;
  until: string;
  missingFxDays: string[];
  columnLink: {
    sourceTableId: string;
    sourceName: string;
    columns: SheetMetric[];
    since: string | null;
    until: string | null;
  } | null;
};
export type EffectivenessTarget={name:string;country:string}|{names:string[];country:string};
export async function effectiveness(
  actor: Actor,
  tableId: string,
  since: string,
  until: string,
  client: Prisma.TransactionClient = db,
  path: string[] = [],
  ignoreLink = false,
  target?:EffectivenessTarget,
): Promise<EffectivenessSheet> {
  ownerOnly(actor);
  return readEffectiveness(
    actor,
    tableId,
    since,
    until,
    client,
    path,
    ignoreLink,
    undefined,false,undefined,target,
  );
}
/** Internal canonical source. Only a linked advisor may request this path; raw rows never leave the portal service. */
export async function advisorEffectivenessSource(
  actor: Actor,
  advisorId: string,
  tableId: string,
  since: string,
  until: string,
  client: Prisma.TransactionClient,
) {
  const link = await client.metaAdvisorPortal.findFirst({
    where: { advisorId, userId: actor.id },
  });
  demand(
    link || (await isPerformanceManager(actor, client)),
    "No tienes acceso a este asesor.",
    403,
  );
  return readEffectiveness(
    actor,
    tableId,
    since,
    until,
    client,
    [],
    false,
    advisorId,
  );
}
/** Internal manager source: checked current role; raw financial rows never leave the performance service. */
export async function performanceEffectivenessSource(
  actor: Actor,
  tableId: string,
  since: string,
  until: string,
  client: Prisma.TransactionClient,
) {
  await performanceManager(actor, client);
  return readEffectiveness(
    actor,
    tableId,
    since,
    until,
    client,
    [],
    false,
    "performance-manager",
  );
}
/** Authorized Inventory aggregate/history service only; never returned as raw rows. */
export async function inventoryEffectivenessSource(
  actor: Actor,
  tableId: string,
  since: string,
  until: string,
  client: Prisma.TransactionClient,
  target?: EffectivenessTarget,
) {
  ownerOnly(actor);
  return readEffectiveness(
    actor,
    tableId,
    since,
    until,
    client,
    [],
    false,
    undefined,
    true,
    undefined,
    target,
  );
}
/** Internal Meta report aggregate. Scope is revalidated against accessible campaigns;
 * raw financial rows and unrelated inventory never leave this function. */
export async function metaCampaignSalesData(
  actor: Actor,
  campaignIds: string[],
  since: string | undefined,
  until: string,
  withCacRules = false,
) {
  const campaigns = await db.metaAdObject.findMany({
    where: {
      id: { in: campaignIds },
      level: "campaign",
      account: await accountWhere(actor),
      aliasId: { not: null },
      aliasCountry: { not: null },
    },
    select: {
      id: true,
      aliasId: true,
      aliasCountry: true,
      alias: {
        select: { id: true, tableId: true, inventorySheetId: true, name: true },
      },
    },
  });
  const targets = [
    ...new Map(
      campaigns
        .filter((c) => c.alias && c.aliasCountry)
        .map((c) => [key(c.aliasId!, c.aliasCountry!), c]),
    ).values(),
  ];
  const tables = [...new Set(targets.map((c) => c.alias!.tableId))];
  const entries = new Map<
    string,
    import("./registered-sales").RegisteredSalesEntry[]
  >();
  if (targets.length) {
    // Inspect only the source chain and matching names; no Graph, reports, FX, advisors or unrelated inventory.
    const sourceTables = new Set(tables);
    let frontier = tables;
    for (let depth = 0; frontier.length && depth < 9; depth++) {
      const links = await db.metaEffectivenessLink.findMany({
        where: { tableId: { in: frontier } },
      });
      frontier = links
        .filter(
          (l) =>
            linkMetrics(l).includes("sales") &&
            !sourceTables.has(l.sourceTableId),
        )
        .map((l) => l.sourceTableId);
      frontier.forEach((id) => sourceTables.add(id));
    }
    const first =
      since ??
      (
        await db.metaEffectivenessDay.aggregate({
          where: {
            row: {
              alias: {
                tableId: { in: [...sourceTables] },
                name: { in: targets.map((c) => c.alias!.name) },
              },
              country: { in: targets.map((c) => c.aliasCountry!) },
            },
            day: { lte: until },
            ...salesDayWhere,
          },
          _min: { day: true },
        })
      )._min.day;
    if (first && first <= until)
      for (const tableId of tables) {
        const wanted = targets.filter((c) => c.alias!.tableId === tableId);
        const sheet = await readEffectiveness(
          actor,
          tableId,
          first,
          until,
          db,
          [],
          false,
          undefined,
          true,
          wanted.map((c) => ({
            name: c.alias!.name,
            country: c.aliasCountry!,
          })),
        );
        const rows = new Map(
          sheet.rows.map((r) => [key(r.aliasId, r.country), r]),
        );
        for (const c of wanted)
          entries.set(
            key(c.aliasId!, c.aliasCountry!),
            Object.entries(
              rows.get(key(c.aliasId!, c.aliasCountry!))?.days ?? {},
            ).map(([day, cell]) => ({
              inventory: c.alias!.inventorySheetId,
              name: c.alias!.name,
              country: c.aliasCountry!,
              day,
              sales: cell.na.includes("sales") ? null : cell.sales,
              partial: cell.partialMetrics.includes("sales"),
            })),
          );
      }
  }
  const sharing = targets.length
    ? await db.metaAdObject.findMany({
        where: {
          level: "campaign",
          account: await accountWhere(actor),
          OR: targets.map((c) => ({
            aliasId: c.aliasId,
            aliasCountry: c.aliasCountry,
          })),
        },
        select: { id: true, aliasId: true, aliasCountry: true },
      })
    : [];
  const rules = new Map<string, CacRules>();
  const inventoryIds = [
    ...new Set(targets.map((c) => c.alias!.inventorySheetId)),
  ];
  if (withCacRules && inventoryIds.length) {
    const settings = await db.$queryRaw<
      { id: string; rules: unknown }[]
    >`SELECT "id", "config" #> '{inventoryActivation,cacRules}' AS "rules" FROM "MetaEffectivenessSheet" WHERE "id" IN (${Prisma.join(inventoryIds)})`;
    for (const setting of settings)
      rules.set(setting.id, readCacRules(setting.rules));
  }
  return { campaigns, entries, sharing, rules };
}
export async function metaRegisteredSales(
  actor: Actor,
  campaignIds: string[],
  manualSince = "",
) {
  const { registeredSalesSummary } = await import("./registered-sales");
  const today = limaDay(),
    data = await metaCampaignSalesData(actor, campaignIds, undefined, today);
  return registeredSalesSummary(
    [...data.entries.values()].flat(),
    today,
    manualSince,
  );
}
async function readEffectiveness(
  actor: Actor,
  tableId: string,
  since: string,
  until: string,
  client: Prisma.TransactionClient = db,
  path: string[] = [],
  ignoreLink = false,
  advisorScope?: string,
  includeHidden = false,
  salesOnly?: { name: string; country: string }[],
  target?: EffectivenessTarget,
): Promise<EffectivenessSheet> {
  demand(
    !path.includes(tableId) && path.length < 9,
    "La vinculación de hojas contiene un ciclo o demasiados niveles.",
    409,
  );
  const table = await client.metaAliasTable.findUnique({
    where: { id: tableId },
    select: {
      id: true,
      name: true,
      aliasColumnName: true,
      defaultCountry: true,
      defaultCurrency: true,
      aliases: {
        ...(target ? {where:{name:("names" in target?{in:target.names}:target.name)}} : salesOnly
          ? { where: { name: { in: salesOnly.map((t) => t.name) } } }
          : {}),
        select: {
          id: true,
          name: true,
          categoryAssignments: {
            select: {
              category: { select: { id: true, name: true, kind: true } },
            },
          },
        },
      },
    },
  });
  demand(table, "Tabla no disponible.", 404);
  const [
    campaigns,
    stored,
    snapshots,
    states,
    columnLink,
    assignmentLists,
    supports,
  ] = await Promise.all([
    salesOnly
      ? Promise.resolve([])
      : client.metaAdObject.findMany({
          where: {
            level: "campaign",
            alias: { tableId, ...(target ? {name:("names" in target?{in:target.names}:target.name)} : {}) },
            aliasCountry: target?.country ?? { not: null },
            account: advisorScope ? {} : await accountWhere(actor),
          },
          select: {
            aliasId: true,
            aliasCountry: true,
            effectiveStatus: true,
            account: { select: { currency: true, timezone: true } },
            daily: {
              where: {
                day: { gte: since, lte: until },
                scope: "7d_click,1d_view|impression",
              },
              select: {
                day: true,
                spend: true,
                actions: true,
                updatedAt: true,
              },
            },
          },
        }),
    client.metaEffectivenessRow.findMany({
      where: {
        legacy: false,
        alias: { tableId, ...(target ? {name:("names" in target?{in:target.names}:target.name)} : {}) },
        ...(target ? {country:target.country} : {}),
        ...(salesOnly
          ? {
              OR: salesOnly.map((t) => ({
                alias: { name: t.name },
                country: t.country,
              })),
            }
          : {}),
      },
      include: {
        days: {
          where: {
            day: { gte: since, lte: until },
            ...(salesOnly ? salesDayWhere : {}),
          },
        },
        legacySources: {
          where: { hidden: false },
          include: {
            days: {
              where: {
                day: { gte: since, lte: until },
                ...(salesOnly ? salesDayWhere : {}),
              },
            },
          },
        },
      },
    }),
    salesOnly
      ? Promise.resolve([])
      : client.metaFxDay.findMany({
          where: { day: { gte: since, lte: until } },
          select: {
            day: true,
            rates: true,
            source: true,
            sourceUrl: true,
            fetchedAt: true,
          },
        }),
    salesOnly
      ? Promise.resolve([])
      : client.metaEffectivenessState.findMany({
          where: { alias: { tableId, ...(target ? {name:("names" in target?{in:target.names}:target.name)} : {}) }, ...(target ? {country:target.country} : {}) },
          select: {
            aliasId: true,
            country: true,
            active: true,
            revision: true,
            events: {
              orderBy: [{ createdAt: "desc" }, { id: "desc" }],
              take: 1,
              select: { createdAt: true, active: true },
            },
          },
        }),
    ignoreLink
      ? Promise.resolve(null)
      : client.metaEffectivenessLink.findUnique({ where: { tableId } }),
    includeHidden
      ? Promise.resolve([])
      : client.metaEffectivenessSheet.findMany({
          where: { kind: "INVENTORY", inventory: { some: { tableId } } },
          select: { config: true },
        }),
    salesOnly
      ? Promise.resolve([])
      : client.metaAdvisorSupport.findMany({
          where: {
            alias: { tableId, ...(target ? {name:("names" in target?{in:target.names}:target.name)} : {}) },
            ...(target ? {country:target.country} : {}),
            cancelledAt: null,
            since: { lte: limaDay() },
            until: { gte: limaDay() },
          },
          select: {
            id: true,
            aliasId: true,
            country: true,
            advisorId: true,
            until: true,
            advisor: { select: { name: true } },
          },
        }),
  ]);
  const retainedRows = new Set<string>();
  const pendingAssignments = new Map<string, string>();
  const advisorReviews = new Map<
    string,
    NonNullable<EffectivenessRow["advisorReviews"]>
  >();
  const campaignTasks = new Map<string, "NONE" | "CREATE" | "STOP" | "FLOW" | "SYNC">();
  for (const list of assignmentLists) {
    const controls =
      (
        list.config as {
          inventoryActivation?: {
            rows?: Record<
              string,
              {
                advisorReviews?: {
                  advisorId: string;
                  name: string;
                  createdAt: string;
                }[];
                pendingAssignmentAt?: string;
                pinned?: boolean;
                campaignTask?: "NONE" | "CREATE" | "STOP" | "FLOW" | "SYNC";
              }
            >;
          };
        }
      )?.inventoryActivation?.rows ?? {};
    for (const [key, control] of Object.entries(controls)) {
      if (control.pinned === true) retainedRows.add(key);
      if (
        Array.isArray(control.advisorReviews) &&
        control.advisorReviews.length
      )
        advisorReviews.set(key, control.advisorReviews);
      if (typeof control.pendingAssignmentAt === "string")
        pendingAssignments.set(key, control.pendingAssignmentAt);
      if (
        control.campaignTask &&
        ["NONE", "CREATE", "STOP", "FLOW", "SYNC"].includes(control.campaignTask)
      )
        campaignTasks.set(key, control.campaignTask);
    }
  }
  const hidden = new Set(
      stored
        .filter((s) => s.hidden && !includeHidden)
        .map((s) => key(s.aliasId, s.country)),
    ),
    fx = new Map(snapshots.map((s) => [s.day, s]));
  const statesByPair = new Map(states.map(s=>[key(s.aliasId,s.country),s]));
  const hiddenPairs = new Set(stored.filter(s=>s.hidden).map(s=>key(s.aliasId,s.country)));
  const supportsByPair = new Map<string, (typeof supports)[number][]>();
  for(const support of supports){const k=key(support.aliasId,support.country);const bucket=supportsByPair.get(k);if(bucket)bucket.push(support);else supportsByPair.set(k,[support]);}
  const aliasNames = new Map(table.aliases.map(a=>[a.id,a.name]));
  const rows = new Map<string, EffectivenessRow>();
  const get = (a: string, p: string) => {
    const k = key(a, p);
    let r = rows.get(k);
    if (!r) {
      r = {
        aliasId: a,
        pinned: retainedRows.has(a + "|" + p),
        supports: (supportsByPair.get(k) ?? [])
          .map((s) => ({
            id: s.id,
            advisorId: s.advisorId,
            name: s.advisor.name,
            until: s.until,
          })),
        advisorId: null,
        ...(advisorReviews.has(a + "|" + p)
          ? { advisorReviews: advisorReviews.get(a + "|" + p) }
          : {}),
        country: p,
        currency: table!.defaultCurrency,
        rowRevision: 0,
        days: {},
        campaigns: 0,
        timezones: [],
        active:
          statesByPair.get(k)?.active ??
          !hiddenPairs.has(k),
        stateRevision:
          statesByPair.get(k)?.revision ?? 0,
        lastStateChange:
          statesByPair.get(k)?.events[0]?.createdAt.toISOString() ?? null,
        token: "",
        advisorChanges: {},
        ...(campaignTasks.has(a + "|" + p)
          ? { campaignTask: campaignTasks.get(a + "|" + p) }
          : {}),
        ...(pendingAssignments.has(a + "|" + p)
          ? { pendingAssignmentAt: pendingAssignments.get(a + "|" + p) }
          : {}),
      };
      rows.set(k, r);
    }
    return r;
  };
  const cell = (r: ReturnType<typeof get>, day: string) =>
    (r.days[day] ??= {
      budget: null,
      spend: null,
      base: null,
      sales: null,
      fixedCost: null,
      campaigns: 0,
      updatedAt: null,
      revision: 0,
      sourceSpend: [],
      sourceFixedCost: [],
      fxMissing: false,
      fxPending: [],
      linked: {},
      fx: [],
      na: [],
      automaticNa: [],
      manual: [],
      synced: {},
      partialMetrics: [],
    });
  for (const s of stored) {
    if (s.hidden && !includeHidden) continue;
    const r = get(s.aliasId, s.country);
    r.advisorId = s.advisorId;
    r.metaHistoryMode = s.metaHistoryMode;
    r.metaHistorySince = s.metaHistorySince;
    r.currency = s.displayCurrency;
    r.rowRevision = s.revision;
    for (const legacy of s.legacySources)
      for (const d of legacy.days) {
        const c = cell(r, d.day);
        if (d.sales !== null) c.sales = (c.sales ?? 0) + d.sales;
        if (d.fixedCost !== null)
          c.sourceFixedCost.push({
            currency: d.fixedCostCurrency ?? legacy.currency,
            amount: Number(d.fixedCost),
          });
      }
    for (const d of s.days) {
      const c = cell(r, d.day);
      c.revision = d.revision;
      if (d.salesOverridden) c.sales = d.sales;
      if (d.fixedCostOverridden)
        c.sourceFixedCost =
          d.fixedCost === null
            ? []
            : [
                {
                  currency: d.fixedCostCurrency ?? s.displayCurrency,
                  amount: Number(d.fixedCost),
                },
              ];
    }
  }
  for (const c of campaigns) {
    if (hidden.has(key(c.aliasId!, c.aliasCountry!))) continue;
    const r = get(c.aliasId!, c.aliasCountry!);
    r.campaigns++;
    if (c.effectiveStatus === "ACTIVE") r.metaActive = true;
    if (!r.timezones.includes(c.account.timezone))
      r.timezones.push(c.account.timezone);
    for (const d of c.daily) {
      const x = cell(r, d.day);
      x.sourceSpend.push({
        currency: c.account.currency,
        amount: Number(d.spend),
      });
      const actions = d.actions as Record<string, unknown>,
        v = actions["onsite_conversion.messaging_conversation_started_7d"];
      x.base =
        (x.base ?? 0) + (typeof v === "number" && Number.isFinite(v) ? v : 0);
      x.sourceBase =
        (x.sourceBase ?? 0) +
        (typeof v === "number" && Number.isFinite(v) ? v : 0);
      x.campaigns++;
      if (!x.updatedAt || d.updatedAt.toISOString() > x.updatedAt)
        x.updatedAt = d.updatedAt.toISOString();
    }
  }
  for (const row of financialRowPresence(
    table!.aliases,
    stored,
    campaigns,
    target?.country ?? table!.defaultCountry,
    includeHidden,
  ))
    get(row.aliasId, row.country);
  const missing = new Set<string>();
  const annotations = new Map(
    stored.map((s) => [
      key(s.aliasId, s.country),
      new Map(
        s.days.map((d) => [
          d.day,
          d.annotations as Record<
            string,
            {
              value: number | "NA" | null;
              pending?: boolean;
              empty?: boolean;
              currency?: string;
              sourceTableName?: string;
              partial?: boolean;
            }
          >,
        ]),
      ),
    ]),
  );
  for (const r of rows.values())
    for (const [day, c] of Object.entries(r.days)) {
      const snapshot = fx.get(day),
        rates = snapshot?.rates as FxRates | undefined;
      const project = (amounts: Amount[], metric: SheetMetric) => {
        if (!amounts.length) return null;
        if (!r.currency) {
          c.fxMissing = true;
          if (!c.fxPending.includes(metric)) c.fxPending.push(metric);
          missing.add(day);
          return null;
        }
        let total = 0;
        for (const a of amounts) {
          const v = convertMoney(a.amount, a.currency, r.currency, rates);
          if (v === null) {
            c.fxMissing = true;
            if (!c.fxPending.includes(metric)) c.fxPending.push(metric);
            missing.add(day);
            return null;
          }
          total += v;
          if (
            a.currency !== r.currency &&
            a.amount !== 0 &&
            snapshot &&
            !c.fx.some((f) => f.from === a.currency)
          )
            c.fx.push({
              from: a.currency,
              to: r.currency,
              rate: rates![r.currency] / rates![a.currency],
              date: day,
              source: snapshot.source,
              url: snapshot.sourceUrl,
            });
        }
        return total;
      };
      const originalAmounts = c.sourceSpend.map((a) =>
        r.currency
          ? convertMoney(a.amount, a.currency, r.currency, rates)
          : null,
      );
      c.metaSpend =
        originalAmounts.length &&
        originalAmounts.every((n): n is number => n !== null)
          ? originalAmounts.reduce((sum, n) => sum + n!, 0)
          : null;
      const overrides =
        annotations.get(key(r.aliasId, r.country))?.get(day) ?? {};
      c.spend = overrides.spend ? null : project(c.sourceSpend, "spend");
      c.fixedCost = overrides.fixedCost
        ? null
        : project(c.sourceFixedCost, "fixedCost");
      for (const m of salesOnly
        ? sheetMetrics.filter((m) => m.key === "sales")
        : sheetMetrics) {
        const override = overrides[m.key];
        if (!override) continue;
        c.manual.push(m.key);
        if (override.partial) c.partialMetrics.push(m.key);
        if (override.sourceTableName)
          c.synced[m.key] = override.sourceTableName;
        if (override.value === "NA") {
          c[m.key] = null;
          c.na.push(m.key);
        } else if (override.value === null || override.empty) {
          c[m.key] = null;
          if (override.pending) {
            c.fxMissing = true;
            c.fxPending.push(m.key);
          }
        } else
          c[m.key] =
            m.money && override.value !== 0
              ? project(
                  [
                    {
                      amount: override.value,
                      currency: override.currency || "",
                    },
                  ],
                  m.key,
                )
              : override.value;
      }
    }
  let linkedSourceName = "";
  if (columnLink && (!salesOnly || linkMetrics(columnLink).includes("sales"))) {
    const source = await readEffectiveness(
      actor,
      columnLink.sourceTableId,
      since,
      until,
      client,
      [...path, tableId],
      false,
      advisorScope,
      includeHidden,
      salesOnly,
      target,
    );
    linkedSourceName = source.table.name;
    const names = new Map(source.table.aliases.map((a) => [a.id, a.name]));
    const sources = new Map(
      source.rows.map((r) => [key(names.get(r.aliasId)!, r.country), r]),
    );
    const metrics = salesOnly ? ["sales" as const] : linkMetrics(columnLink);
    for (const r of rows.values()) {
      const name = aliasNames.get(r.aliasId)!;
      const origin = r.country ? sources.get(key(name, r.country)) : undefined;
      for (
        let at = Date.parse(since);
        at <= Date.parse(until);
        at += 86400000
      ) {
        const day = new Date(at).toISOString().slice(0, 10);
        if (!linkCoversDay(columnLink, day)) continue;
        const c = cell(r, day),
          original = origin?.days[day];
        for (const metric of metrics) {
          const m = sheetMetrics.find((m) => m.key === metric)!;
          c.na = c.na.filter((x) => x !== metric);
          c.automaticNa = c.automaticNa.filter((x) => x !== metric);
          c.partialMetrics = c.partialMetrics.filter((x) => x !== metric);
          c.fxPending = c.fxPending.filter((x) => x !== metric);
          delete c.synced[metric];
          if (!c.manual.includes(metric)) c.manual.push(metric);
          c.linked[metric] = {
            tableId: source.table.id,
            name: source.table.name,
            matched: !!origin,
          };
          const automatic = original?.automaticNa.includes(metric);
          const value = automatic ? null : (original?.[metric] ?? null);
          c[metric] =
            m.money && value !== null && value !== 0
              ? convertMoney(
                  value,
                  origin!.currency,
                  r.currency,
                  fx.get(day)?.rates as FxRates | undefined,
                )
              : value;
          if (original?.na.includes(metric) && !automatic) c.na.push(metric);
          if (
            m.money &&
            (original?.fxPending.includes(metric) ||
              (value !== null && c[metric] === null))
          )
            c.fxPending.push(metric);
          if (
            original?.partialMetrics.includes(metric) ||
            ((metric === "base" || metric === "spend") &&
              origin &&
              original &&
              !original.manual.includes(metric) &&
              original.campaigns < origin.campaigns)
          )
            c.partialMetrics.push(metric);
          if (metric === "spend")
            c.sourceSpend =
              value !== null
                ? [{ currency: origin!.currency, amount: value }]
                : (original?.sourceSpend ?? []);
          if (metric === "fixedCost")
            c.sourceFixedCost =
              value !== null
                ? [{ currency: origin!.currency, amount: value }]
                : (original?.sourceFixedCost ?? []);
          if (
            original?.updatedAt &&
            (!c.updatedAt || original.updatedAt > c.updatedAt)
          )
            c.updatedAt = original.updatedAt;
        }
        c.fxMissing = c.fxPending.length > 0;
      }
    }
  }
  // State-derived N.A. never writes annotations or clears real values on reactivation.
  for (const r of rows.values())
    if (!r.active && !includeHidden) {
      for (
        let date = Date.parse(since);
        date <= Date.parse(until);
        date += 86400000
      ) {
        const day = new Date(date).toISOString().slice(0, 10),
          c = cell(r, day),
          overrides =
            annotations.get(key(r.aliasId, r.country))?.get(day) ?? {};
        for (const m of salesOnly
          ? sheetMetrics.filter((m) => m.key === "sales")
          : sheetMetrics) {
          if (c[m.key] !== null || c.na.includes(m.key)) continue;
          if (
            (m.key === "spend" && c.sourceSpend.length) ||
            (m.key === "fixedCost" && c.sourceFixedCost.length) ||
            (overrides[m.key] && overrides[m.key].value !== "NA")
          )
            continue;
          c.na.push(m.key);
          c.automaticNa.push(m.key);
        }
      }
    }
  for (const r of rows.values())
    r.token = createHash("sha256")
      .update(
        JSON.stringify([
          r.aliasId,
          r.country,
          r.currency,
          r.rowRevision,
          r.stateRevision,
          r.active,
          columnLink
            ? [
                columnLink.createdAt,
                columnLink.revision,
                columnLink.columns,
                columnLink.since,
                columnLink.until,
                Object.entries(r.days).map(([d, c]) => [
                  d,
                  linkMetrics(columnLink).map((m) => [
                    m,
                    c[m],
                    c.na.includes(m),
                    c.fxPending.includes(m),
                    c.partialMetrics.includes(m),
                  ]),
                ]),
              ]
            : null,
          since,
          until,
          Object.entries(r.days)
            .map(([day, c]) => [day, c.revision])
            .sort(),
        ]),
      )
      .digest("hex")
      .slice(0, 32);
  const [advisorHistory, approvals] = await Promise.all([
    salesOnly
      ? Promise.resolve([])
      : client.metaAdvisorAssignment.findMany({
          where: { alias: { tableId, ...(target ? {name:("names" in target?{in:target.names}:target.name)} : {}) }, ...(target ? {country:target.country} : {}) },
        }),
    salesOnly
      ? Promise.resolve([])
      : client.metaAdvisorSalesApproval.findMany({
          where: {
            row: { alias: { tableId, ...(target ? {name:("names" in target?{in:target.names}:target.name)} : {}) }, ...(target ? {country:target.country} : {}) },
            day: { gte: since, lte: until },
          },
          include: { row: { select: { aliasId: true, country: true } } },
        }),
  ]);
  const historyByPair = new Map<string, (typeof advisorHistory)[number][]>();
  for(const event of advisorHistory){const k=key(event.aliasId,event.country);const bucket=historyByPair.get(k);if(bucket)bucket.push(event);else historyByPair.set(k,[event]);}
  const approvalsByPairDay = new Map<string,(typeof approvals)[number]>();
  for(const approval of approvals){const k=JSON.stringify([approval.row.aliasId,approval.row.country,approval.day]);if(!approvalsByPairDay.has(k))approvalsByPairDay.set(k,approval);}
  for (const r of rows.values()) {
    const changes = historyByPair.get(key(r.aliasId,r.country)) ?? [];
    if (!changes.length) continue;
    for (let at = Date.parse(since); at <= Date.parse(until); at += 86400000) {
      const day = new Date(at).toISOString().slice(0, 10),
        c = r.days[day];
      const approval = approvalsByPairDay.get(JSON.stringify([r.aliasId,r.country,day]));
      const plan = advisorSalesPlan(
        r.advisorId,
        changes,
        day,
        c?.sales ?? null,
        !!c?.na.includes("sales"),
        approval,
      );
      if (plan.hasChange) r.advisorChanges[day] = { status: plan.status };
    }
  }
  return {
    table,
    columnLink: columnLink
      ? {
          sourceTableId: columnLink.sourceTableId,
          sourceName: linkedSourceName,
          columns: linkMetrics(columnLink),
          since: columnLink.since,
          until: columnLink.until,
        }
      : null,
    rows: [...rows.values()],
    since,
    until,
    missingFxDays: [
      ...new Set(
        [...rows.values()].flatMap((r) =>
          Object.entries(r.days)
            .filter(([, c]) => c.fxPending.length)
            .map(([day]) => day),
        ),
      ),
    ].sort(),
  };
}
export async function saveEffectiveness(
  actor: Actor,
  b: {
    aliasId: string;
    country: string;
    currency: string;
    day?: string;
    sales?: number | null;
    fixedCost?: number | null;
    revision?: number;
    rowRevision?: number;
  },
) {
  ownerOnly(actor);
  return db.$transaction(async (tx) => {
    await effectivenessLock(tx, actor);
    const alias = await tx.metaAlias.findUnique({ where: { id: b.aliasId } });
    demand(alias, "Inventario no disponible.", 404);
    if (b.day)
      await assertUnlinkedColumns(
        tx,
        alias.tableId,
        [
          ...(b.sales !== undefined ? ["sales" as const] : []),
          ...(b.fixedCost !== undefined ? ["fixedCost" as const] : []),
        ],
        [b.day],
      );
    const old = await tx.metaEffectivenessRow.findUnique({
      where: {
        aliasId_country_currency: {
          aliasId: b.aliasId,
          country: b.country,
          currency: "",
        },
      },
    });
    demand(
      !old?.hidden,
      "La fila cambió de país. Recarga antes de guardar.",
      409,
    );
    demand(
      b.rowRevision === undefined || b.rowRevision === (old?.revision ?? 0),
      "La fila cambió. Recarga antes de guardar.",
      409,
    );
    demand(
      b.fixedCost === undefined || b.fixedCost === null || !!b.currency,
      "Elige una moneda antes de registrar costos fijos.",
    );
    if (old && b.fixedCost !== undefined)
      demand(
        old.displayCurrency === b.currency,
        "La moneda cambió. Recarga antes de guardar.",
        409,
      );
    const row =
      old ??
      (await tx.metaEffectivenessRow.create({
        data: {
          aliasId: b.aliasId,
          country: b.country,
          currency: "",
          displayCurrency: b.currency,
        },
      }));
    if (b.day) {
      const prior = await tx.metaEffectivenessDay.findUnique({
        where: { rowId_day: { rowId: row.id, day: b.day } },
      });
      demand(
        (prior?.revision ?? 0) === (b.revision ?? 0),
        "Esta celda cambió. Recarga antes de guardar.",
        409,
      );
      const annotations = {
        ...((prior?.annotations as Record<string, Prisma.JsonValue>) ?? {}),
      };
      if (b.sales !== undefined) delete annotations.sales;
      if (b.fixedCost !== undefined) delete annotations.fixedCost;
      const data = {
        annotations: annotations as Prisma.InputJsonValue,
        ...(b.sales !== undefined
          ? { sales: b.sales, salesOverridden: true }
          : {}),
        ...(b.fixedCost !== undefined
          ? {
              fixedCost: b.fixedCost,
              fixedCostOverridden: true,
              fixedCostCurrency: b.currency || null,
            }
          : {}),
      };
      await tx.metaEffectivenessDay.upsert({
        where: { rowId_day: { rowId: row.id, day: b.day } },
        create: { rowId: row.id, day: b.day, ...data, revision: 1 },
        update: { ...data, revision: { increment: 1 } },
      });
    }
    await recordActivity(tx, {
      data: {
        actorId: actor.id,
        action: "META_EFECTIVIDAD_GUARDADA",
        resourceId: row.id,
        detail: { day: b.day ?? null },
      },
    });
    return { ok: true };
  });
}
async function emptyHiddenDestination(
  tx: Tx,
  aliasId: string,
  country: string,
) {
  const target = await tx.metaEffectivenessRow.findUnique({
    where: { aliasId_country_currency: { aliasId, country, currency: "" } },
    include: {
      _count: { select: { days: true } },
      legacySources: { select: { _count: { select: { days: true } } } },
    },
  });
  if (target) {
    demand(
      target.hidden &&
        !target._count.days &&
        target.legacySources.every((s) => !s._count.days),
      "Ya existe una fila de este inventario y país. No se sobrescribieron sus datos.",
      409,
    );
    await tx.metaEffectivenessRow.delete({ where: { id: target.id } });
  }
}
export async function changeEffectivenessIdentity(
  actor: Actor,
  b: {
    aliasId: string;
    fromCountry: string;
    fromCurrency: string;
    country: string;
    currency: string;
    revision: number;
  },
) {
  ownerOnly(actor);
  return db.$transaction(async (tx) => {
    await effectivenessLock(tx, actor);
    const a = await tx.metaAlias.findUnique({
      where: { id: b.aliasId },
      include: { table: true },
    });
    demand(a, "Inventario no disponible.", 404);
    const old = await tx.metaEffectivenessRow.findUnique({
      where: {
        aliasId_country_currency: {
          aliasId: b.aliasId,
          country: b.fromCountry,
          currency: "",
        },
      },
    });
    demand(
      !old?.hidden && (old?.revision ?? 0) === b.revision,
      "La fila cambió. Recarga antes de editar.",
      409,
    );
    if (b.country && b.country !== b.fromCountry) {
      const [sourceDays, sourceHistory, destination, destinationHistory] =
        await Promise.all([
          tx.metaEffectivenessDay.findMany({
            where: { row: { aliasId: b.aliasId, country: b.fromCountry } },
            select: { sales: true, fixedCost: true, annotations: true },
          }),
          tx.metaAdvisorAssignment.count({
            where: { aliasId: b.aliasId, country: b.fromCountry },
          }),
          tx.metaEffectivenessRow.findUnique({
            where: {
              aliasId_country_currency: {
                aliasId: b.aliasId,
                country: b.country,
                currency: "",
              },
            },
          }),
          tx.metaAdvisorAssignment.findMany({
            where: { aliasId: b.aliasId, country: b.country },
            orderBy: [
              { effectiveAt: "desc" },
              { createdAt: "desc" },
              { id: "desc" },
            ],
          }),
        ]);
      if (
        !sourceDays.some(
          (d) =>
            d.sales !== null ||
            d.fixedCost !== null ||
            Object.keys((d.annotations ?? {}) as object).length > 0,
        ) &&
        (destination || destinationHistory.length)
      ) {
        const target = destination
          ? await tx.metaEffectivenessRow.update({
              where: { id: destination.id },
              data: {
                hidden: false,
                revision: { increment: 1 },
                ...(!destination.displayCurrency
                  ? { displayCurrency: b.currency }
                  : {}),
              },
            })
          : await tx.metaEffectivenessRow.create({
              data: {
                aliasId: b.aliasId,
                country: b.country,
                currency: "",
                displayCurrency: b.currency,
                advisorId: destinationHistory[0]?.advisorId ?? null,
                revision: 1,
              },
            });
        if (old?.advisorId && old.advisorId !== target.advisorId) {
          const list = await tx.metaEffectivenessSheet.findUniqueOrThrow({
              where: { id: a.inventorySheetId },
            }),
            settings = (
              await import("./inventory-sheet-activation")
            ).activationSettings(list.config),
            key = b.aliasId + "|" + b.country,
            control = settings.rows[key] ?? { pinned: false };
          const person = await tx.metaAdvisor.findUniqueOrThrow({
            where: { id: old.advisorId },
            select: { name: true },
          });
          if (
            !control.advisorReviews?.some((r) => r.advisorId === old.advisorId)
          ) {
            settings.rows[key] = {
              ...control,
              advisorReviews: [
                ...(control.advisorReviews ?? []),
                {
                  advisorId: old.advisorId,
                  name: person.name,
                  createdAt: new Date().toISOString(),
                },
              ],
            };
            await tx.metaEffectivenessSheet.update({
              where: { id: list.id },
              data: {
                config: {
                  ...(list.config as Prisma.JsonObject),
                  inventoryActivation:
                    settings as unknown as Prisma.InputJsonValue,
                },
                revision: { increment: 1 },
              },
            });
          }
        }
        if (old)
          await tx.metaEffectivenessRow.update({
            where: { id: old.id },
            data: { hidden: true, revision: { increment: 1 } },
          });
        else
          await tx.metaEffectivenessRow.create({
            data: {
              aliasId: b.aliasId,
              country: b.fromCountry,
              currency: "",
              hidden: true,
              revision: 1,
            },
          });
        await syncFinancialCountries(tx, actor.id, [
          { aliasId: b.aliasId, from: b.fromCountry, to: b.country },
        ]);
        await recordActivity(tx, {
          data: {
            actorId: actor.id,
            action: "META_EFECTIVIDAD_DESTINO_REUTILIZADO",
            resourceId: target.id,
            detail: {
              fromCountry: b.fromCountry,
              country: b.country,
              preservedHistory: true,
              preservedSourceHistory: sourceHistory,
            },
          },
        });
        return { ok: true, reused: true };
      }
    }
    if (b.country !== b.fromCountry) {
      demand(
        !(await tx.metaAdvisorAssignment.count({
          where: { aliasId: b.aliasId, country: b.country },
        })),
        "El país de destino ya tiene historial de asesores. No se pueden mezclar ambos historiales.",
        409,
      );
      await emptyHiddenDestination(tx, b.aliasId, b.country);
      await tx.metaAdvisorAssignment.updateMany({
        where: { aliasId: b.aliasId, country: b.fromCountry },
        data: { country: b.country },
      });
    }
    const row = old
      ? await tx.metaEffectivenessRow.update({
          where: { id: old.id },
          data: {
            country: b.country,
            displayCurrency: b.currency,
            revision: { increment: 1 },
          },
        })
      : await tx.metaEffectivenessRow.create({
          data: {
            aliasId: b.aliasId,
            country: b.country,
            currency: "",
            displayCurrency: b.currency,
            revision: 1,
          },
        });
    if (b.country !== b.fromCountry)
      await tx.metaEffectivenessRow.create({
        data: {
          aliasId: b.aliasId,
          country: b.fromCountry,
          currency: "",
          hidden: true,
          revision: b.revision + 1,
        },
      });
    await syncFinancialCountries(tx, actor.id, [
      { aliasId: b.aliasId, from: b.fromCountry, to: b.country },
    ]);
    await recordActivity(tx, {
      data: {
        actorId: actor.id,
        action: "META_EFECTIVIDAD_FILA_EDITADA",
        resourceId: row.id,
        detail: {
          fromCountry: b.fromCountry,
          country: b.country,
          currency: b.currency,
        },
      },
    });
    return { ok: true };
  });
}
export async function importEffectiveness(
  actor: Actor,
  tableId: string,
  entries: { name: string; country: string; currency: string }[],
  advisorId?: string,
  advisorTiming?: { day: string; mode: "DAY" | "CLOCK"; time?: string },
  inventorySheetId?: string,
  decisions?: InventoryNameDecision[],
  initialActive?: boolean,
  catalogRevision?: number,
  existingOnly = false,
) {
  ownerOnly(actor);
  return db.$transaction(
    async (tx) => {
      await effectivenessLock(tx, actor);
      demand(
        await tx.metaAliasTable.findUnique({ where: { id: tableId } }),
        "Tabla no disponible.",
        404,
      );
      if (existingOnly) {
        demand(
          inventorySheetId && catalogRevision !== undefined,
          "Selecciona un catálogo vigente antes de agregar.",
        );
        const list = await tx.metaEffectivenessSheet.findFirst({
          where: { id: inventorySheetId, kind: "INVENTORY", archivedAt: null },
          select: { categoryRevision: true },
        });
        demand(
          list && list.categoryRevision === catalogRevision,
          "El catálogo cambió. Actualiza y vuelve a seleccionar los diplomados.",
          409,
        );
        const [items, aliases] = await Promise.all([
          tx.metaInventoryItem.findMany({
            where: { sheetId: inventorySheetId },
            select: { name: true },
          }),
          tx.metaAlias.findMany({
            where: { inventorySheetId },
            select: { name: true },
          }),
        ]);
        const known = new Set([...items, ...aliases].map((item) => item.name));
        demand(
          entries.every((entry) => known.has(entry.name)),
          "Un diplomado ya no pertenece al catálogo seleccionado.",
          409,
        );
      }
      if (initialActive !== undefined)
        demand(
          entries.every((e) => !!e.country),
          "Elige el país antes de establecer el estado inicial.",
        );
      let advisorStart = new Date(limaDay() + "T00:00:00-05:00");
      if (advisorTiming) {
        demand(!!advisorId, "Elige el asesor para definir el inicio.");
        demand(
          advisorTiming.mode !== "CLOCK" || !!advisorTiming.time,
          "Indica la hora de inicio.",
        );
        advisorStart = new Date(
          advisorTiming.day +
            "T" +
            (advisorTiming.mode === "CLOCK" ? advisorTiming.time : "00:00") +
            ":00-05:00",
        );
        demand(
          Number.isFinite(advisorStart.getTime()) &&
            advisorStart.getTime() <= Date.now(),
          "El inicio del asesor no puede estar en el futuro.",
        );
      }
      if (advisorId) {
        demand(
          await tx.metaAdvisor.findUnique({ where: { id: advisorId } }),
          "Asesor no disponible.",
          404,
        );
        demand(
          entries.every((e) => !!e.country),
          "Elige el país de cada elemento del inventario antes de asignar asesor.",
        );
      }
      let inventoryCreated = 0;
      if (inventorySheetId) {
        const linked = await linkFinancialInventory(
          tx,
          tableId,
          inventorySheetId,
          entries,
          decisions,
        );
        entries = linked.entries;
        inventoryCreated = linked.created;
      }
      const nameKey = (name: string) =>
        inventorySheetId ? name : name.toLocaleLowerCase("es");
      const aliases = await tx.metaAlias.findMany({
          select: { id: true, name: true, tableId: true },
        }),
        byName = new Map(
          aliases
            .filter((a) => a.tableId === tableId)
            .map((a) => [nameKey(a.name), a]),
        );
      const fresh = new Map<string, string>();
      for (const e of entries) {
        const k = nameKey(e.name),
          a = byName.get(k);
        demand(
          !a || a.tableId === tableId,
          `El elemento del inventario «${e.name}» ya pertenece a otra tabla.`,
          409,
        );
        if (!a && !fresh.has(k)) fresh.set(k, e.name);
      }
      demand(
        aliases.length + fresh.size <= 1500,
        "El catálogo admite hasta 1500 elementos de inventario.",
      );
      if (fresh.size) {
        const inventorySheetId = await activeWorkbookSheetId(tx, "INVENTORY");
        await tx.metaAlias.createMany({
          data: [...fresh.values()].map((name) => ({
            name,
            tableId,
            inventorySheetId,
          })),
        });
      }
      const catalogue = await tx.metaAlias.findMany({
          where: { tableId },
          select: { id: true, name: true },
        }),
        ids = new Map(catalogue.map((a) => [nameKey(a.name), a.id]));
      const unique = new Map<
        string,
        {
          aliasId: string;
          country: string;
          currency: string;
          displayCurrency: string;
        }
      >();
      for (const e of entries) {
        const aliasId = ids.get(nameKey(e.name))!,
          k = key(aliasId, e.country);
        demand(
          !unique.has(k) || unique.get(k)!.displayCurrency === e.currency,
          "El mismo inventario y país no puede tener dos monedas de visualización en un lote.",
        );
        unique.set(k, {
          aliasId,
          country: e.country,
          currency: "",
          displayCurrency: e.currency,
        });
      }
      const imported = [...unique.values()];
      const existingStateRows =
        initialActive === undefined
          ? []
          : await tx.metaEffectivenessRow.findMany({
              where: {
                legacy: false,
                hidden: false,
                OR: imported.map((r) => ({
                  aliasId: r.aliasId,
                  country: r.country,
                })),
              },
              select: { aliasId: true, country: true },
            });
      let existingAdvisorRows: { aliasId: string; country: string }[] = [];
      if (advisorId) {
        const existing = await tx.metaEffectivenessRow.findMany({
          where: {
            legacy: false,
            currency: "",
            OR: imported.map((r) => ({
              aliasId: r.aliasId,
              country: r.country,
            })),
          },
        });
        existingAdvisorRows = existing;
        demand(
          existing.every((r) => r.advisorId === advisorId),
          "Una fila ya existe con otro asesor o sin asignar. Cámbialo desde su columna Asesor.",
          409,
        );
      }
      await tx.metaEffectivenessRow.createMany({
        data: imported.map((r) => ({
          ...r,
          ...(advisorId ? { advisorId } : {}),
        })),
        skipDuplicates: true,
      });
      if (advisorId)
        for (const r of imported)
          if (
            !existingAdvisorRows.some(
              (e) => e.aliasId === r.aliasId && e.country === r.country,
            )
          )
            await tx.metaAdvisorAssignment.create({
              data: {
                aliasId: r.aliasId,
                country: r.country,
                advisorId,
                previousAdvisorId: null,
                mode: advisorTiming?.mode ?? "DAY",
                effectiveAt: advisorStart,
                cutoffSales: advisorTiming?.mode === "CLOCK" ? 0 : null,
              },
            });
      const units = new Set(imported.map((r) => r.displayCurrency));
      for (const unit of units)
        await tx.metaEffectivenessRow.updateMany({
          where: {
            legacy: false,
            hidden: true,
            OR: imported
              .filter((r) => r.displayCurrency === unit)
              .map((r) => ({ aliasId: r.aliasId, country: r.country })),
          },
          data: {
            hidden: false,
            displayCurrency: unit,
            revision: { increment: 1 },
          },
        });
      if (initialActive !== undefined) {
        const newTargets = imported.filter(
          (r) =>
            !existingStateRows.some(
              (old) => old.aliasId === r.aliasId && old.country === r.country,
            ),
        );
        if (newTargets.length) {
          const priorStates = await tx.metaEffectivenessState.findMany({
            where: {
              OR: newTargets.map((r) => ({
                aliasId: r.aliasId,
                country: r.country,
              })),
            },
            select: { id: true },
          });
          await tx.metaEffectivenessState.createMany({
            data: newTargets.map((r) => ({
              aliasId: r.aliasId,
              country: r.country,
              active: initialActive,
              revision: 1,
            })),
            skipDuplicates: true,
          });
          if (initialActive) {
            const activated = await tx.metaEffectivenessState.findMany({
              where: {
                OR: newTargets.map((r) => ({
                  aliasId: r.aliasId,
                  country: r.country,
                })),
                id: { notIn: priorStates.map((r) => r.id) },
              },
            });
            if (activated.length)
              await tx.metaEffectivenessEvent.createMany({
                data: activated.map((state) => ({
                  stateId: state.id,
                  active: true,
                  actorId: actor.id,
                  snapshot: {
                    initial: true,
                    reason: "ROW_CREATED_ACTIVE",
                    since: limaDay(),
                    until: limaDay(),
                    currency:
                      imported.find(
                        (r) =>
                          r.aliasId === state.aliasId &&
                          r.country === state.country,
                      )?.displayCurrency ?? "",
                    metrics: [],
                    parameterCount: 0,
                    values: {},
                  },
                })),
              });
          }
        }
      }
      const inactive = await tx.metaEffectivenessState.findMany({
        where: {
          active: false,
          OR: imported.map((r) => ({ aliasId: r.aliasId, country: r.country })),
        },
        select: { aliasId: true, country: true },
      });
      if (inactive.length)
        await (
          await import("./inventory-sheet-activation")
        ).syncInventoryActivationVisibility(
          tx,
          inactive.map((t) => ({ ...t, active: false })),
        );
      await recordActivity(tx, {
        data: {
          actorId: actor.id,
          action: "META_EFECTIVIDAD_IMPORTADA",
          resourceId: tableId,
          detail: {
            rows: unique.size,
            created: fresh.size + inventoryCreated,
            inventorySheetId: inventorySheetId ?? null,
            initialActive: initialActive ?? null,
            advisorId: advisorId ?? null,
          },
        },
      });
      return {
        ok: true,
        rows: unique.size,
        created: fresh.size + inventoryCreated,
      };
    },
    { timeout: 120000 },
  );
}
export async function setEffectivenessColumns(
  actor: Actor,
  b: {
    tableId: string;
    aliasColumnName?: string;
    country?: string;
    currency?: string;
  },
) {
  ownerOnly(actor);
  return db.$transaction(
    async (tx) => {
      await effectivenessLock(tx, actor);
      const table = await tx.metaAliasTable.findUnique({
        where: { id: b.tableId },
        include: { aliases: { select: { id: true } } },
      });
      demand(table, "Tabla no disponible.", 404);
      const stored = await tx.metaEffectivenessRow.findMany({
        where: { legacy: false, alias: { tableId: b.tableId } },
      });
      const hidden = new Set(
        stored.filter((r) => r.hidden).map((r) => key(r.aliasId, r.country)),
      );
      const rows = new Map(
        stored
          .filter((r) => !r.hidden)
          .map((r) => [
            key(r.aliasId, r.country),
            {
              aliasId: r.aliasId,
              country: r.country,
              displayCurrency: r.displayCurrency,
              id: r.id,
            },
          ]),
      );
      const sources = await tx.metaAdObject.findMany({
        where: {
          level: "campaign",
          alias: { tableId: b.tableId },
          aliasCountry: { not: null },
        },
        select: { aliasId: true, aliasCountry: true },
        distinct: ["aliasId", "aliasCountry"],
      });
      for (const s of sources) {
        const k = key(s.aliasId!, s.aliasCountry!);
        if (!hidden.has(k) && !rows.has(k))
          rows.set(k, {
            aliasId: s.aliasId!,
            country: s.aliasCountry!,
            displayCurrency: table!.defaultCurrency,
            id: "",
          });
      }
      for (const a of table!.aliases)
        if (![...rows.values()].some((r) => r.aliasId === a.id))
          rows.set(key(a.id, table!.defaultCountry), {
            aliasId: a.id,
            country: table!.defaultCountry,
            displayCurrency: table!.defaultCurrency,
            id: "",
          });
      if (b.country !== undefined) {
        const seen = new Set<string>();
        for (const r of rows.values()) {
          demand(
            !seen.has(r.aliasId),
            "Hay varias filas del mismo inventario con distintos países. Edita esos países por fila para evitar combinar sus datos.",
            409,
          );
          seen.add(r.aliasId);
        }
        for (const r of rows.values())
          if (r.country !== b.country)
            await emptyHiddenDestination(tx, r.aliasId, b.country);
        const persisted = [...rows.values()].filter((r) => r.id);
        if (persisted.length)
          await tx.metaEffectivenessRow.updateMany({
            where: { id: { in: persisted.map((r) => r.id) } },
            data: {
              country: b.country,
              revision: { increment: 1 },
              ...(b.currency !== undefined
                ? { displayCurrency: b.currency }
                : {}),
            },
          });
        const virtual = [...rows.values()].filter((r) => !r.id);
        if (virtual.length)
          await tx.metaEffectivenessRow.createMany({
            data: virtual.map((r) => ({
              aliasId: r.aliasId,
              country: b.country!,
              currency: "",
              displayCurrency: b.currency ?? r.displayCurrency,
              revision: 1,
            })),
          });
        const markers = [...rows.values()]
          .filter((r) => r.country !== b.country)
          .map((r) => ({
            aliasId: r.aliasId,
            country: r.country,
            currency: "",
            hidden: true,
            revision: 1,
          }));
        if (markers.length)
          await tx.metaEffectivenessRow.createMany({
            data: markers,
            skipDuplicates: true,
          });
      } else if (b.currency !== undefined) {
        await tx.metaEffectivenessRow.createMany({
          data: [...rows.values()]
            .filter((r) => !r.id)
            .map((r) => ({
              aliasId: r.aliasId,
              country: r.country,
              currency: "",
              displayCurrency: b.currency!,
            })),
          skipDuplicates: true,
        });
        await tx.metaEffectivenessRow.updateMany({
          where: {
            legacy: false,
            hidden: false,
            alias: { tableId: b.tableId },
          },
          data: { displayCurrency: b.currency, revision: { increment: 1 } },
        });
      }
      if (b.country !== undefined)
        await syncFinancialCountries(
          tx,
          actor.id,
          [...rows.values()].map((r) => ({
            aliasId: r.aliasId, from: r.country, to: b.country!,
          })),
        );
      const row = await tx.metaAliasTable.update({
        where: { id: b.tableId },
        data: {
          ...(b.aliasColumnName !== undefined
            ? { aliasColumnName: b.aliasColumnName }
            : {}),
          ...(b.country !== undefined ? { defaultCountry: b.country } : {}),
          ...(b.currency !== undefined ? { defaultCurrency: b.currency } : {}),
        },
      });
      await recordActivity(tx, {
        data: {
          actorId: actor.id,
          action: "META_EFECTIVIDAD_COLUMNAS",
          resourceId: b.tableId,
          detail: {
            country: b.country ?? null,
            currency: b.currency ?? null,
            aliasColumnName: b.aliasColumnName ?? null,
          },
        },
      });
      return { ok: true, table: row };
    },
    { timeout: 60000 },
  );
}
