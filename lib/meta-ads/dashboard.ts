import { withProgressState } from "./progress-read";
import { deliveryActivityWhere } from "./delivery-scope";
import { linkedCampaignCountryCounts } from "./linked-campaign-counts";
import { pendingInventoryCampaigns } from "./pending-campaigns";
import { campaignInventoryTasks } from "./campaign-inventory-status";
import { metaSearchConditions } from "./keyword-search";
import {
  realtimeCoverage,
  metaPeriodCovered,
  statusIsStale,
} from "./realtime-policy";
import { isCountryCode } from "./countries";
import { parseDeliveryFilters } from "./state-filter";
import { metaCampaignSalesData } from "./effectiveness";
import { registeredSalesSummary } from "./registered-sales";
import { campaignSalesPeriod } from "./campaign-performance";
import { validSalesDate } from "./registered-sales";
import { metaSummary } from "./summary";
import { compareMetaItems, compareMetaActivity, compareCampaignEvaluations } from "./order";
import { campaignEvaluationWindow } from "./campaign-evaluation-window";
import { cacStatusNames } from "./inventory-cac-policy";
import { focusedReportDay } from "./focused-labels";
import { createHash } from "node:crypto";
import { insightSummaries } from "./insight-cache";
import { Prisma } from "@prisma/client";
import { db } from "../db";
import { demand } from "../errors";
import { accountWhere, type Actor } from "./service";
import {
  localDay,
  shiftDay,
  metricFor,
  metricNames,
  dayCount,
} from "./analytics";
export async function dashboard(actor: Actor, params: URLSearchParams) {
  const salesSince = params.get("salesSince") ?? "";
  demand(
    !salesSince ||
      (validSalesDate(salesSince) && salesSince <= localDay("America/Lima")),
    "Fecha de inicio de ventas inválida.",
  );
  const level = params.get("level") ?? "ad";
  demand(["campaign", "adset", "ad"].includes(level), "Nivel inválido.");
  const requested = (params.get("accounts") ?? "").split(",").filter(Boolean);
  demand(requested.length <= 100, "Demasiadas cuentas.");
  const baseAccounts = await db.metaAdAccount.findMany({
    where: {
      AND: [
        await accountWhere(actor),
        ...(requested.length ? [{ id: { in: requested } }] : []),
      ],
    },
    select: {
      id: true,
      name: true,
      currency: true,
      timezone: true,
      metric: true,
      targetCost: true,
      minResults: true,
      syncedAt: true,
      realtimeState: true,
      syncError: true,
      connectionId: true,
      historyFrom: true,
      selectionSince: true,
      businessId: true,
      businessName: true,
    },
  });
  const accounts = await withProgressState(baseAccounts);
  if (requested.length)
    demand(
      requested.every((id) => accounts.some((a) => a.id === id)),
      "Hay cuentas no autorizadas en la selección.",
      404,
    );
  const allowed = accounts.filter(
    (a) => !requested.length || requested.includes(a.id),
  );
  const business = params.get("business");
  const scoped = allowed.filter((a) => !business || a.businessId === business);
  if (!scoped.length)
    return {
      items: [],
      pendingCampaigns: [],
      linkedCampaignCountries: [],
      summary: undefined,
      total: 0,
      page: 1,
      limited: false,
    };
  const q = (params.get("q") ?? "").slice(0, 200),
    state = params.get("state") ?? "all",
    campaign = params.get("campaign"),
    adset = params.get("adset");
  const filters = parseDeliveryFilters(state);
  demand(
    filters !== null || ["campaign-active", "issues"].includes(state),
    "Combinación de estados inválida.",
  );
  const hasFilter = (id: "active" | "paused" | "delivery" | "effective") =>
    filters?.includes(id) ?? false;
  const selectionIds = (name: string) => {
    const raw = params.get(name) ?? "";
    const ids = [...new Set(raw.split(",").filter(Boolean))];
    demand(
      raw.length <= 4100 &&
        ids.length <= 100 &&
        ids.every((id) => /^\d{1,40}$/.test(id)),
      "Selección de elementos inválida.",
    );
    return ids;
  };
  const summarySelection =
    params.get("summary") === "1" ? selectionIds("summarySelection") : [];
  const objectSelection = selectionIds("objectSelection");
  if (objectSelection.length) {
    const permitted = await db.metaAdObject.count({
      where: {
        id: { in: objectSelection },
        level,
        accountId: { in: scoped.map((a) => a.id) },
      },
    });
    demand(
      permitted === objectSelection.length,
      "Selección no autorizada o no disponible.",
      404,
    );
  }
  const evaluationChoice = params.get("evaluationPeriod") ?? "14";
  demand(
    ["14", "selected"].includes(evaluationChoice),
    "Periodo de evaluación inválido.",
  );
  const analysisPeriod = params.get("analysisPeriod") ?? "today";
  demand(
    ["today", "7", "14", "15", "30", "lifetime", "custom"].includes(
      analysisPeriod,
    ),
    "Periodo de análisis inválido.",
  );
  const customSince = params.get("since"),
    customUntil = params.get("until");
  demand(
    (!customSince && !customUntil) ||
      (!!customSince &&
        !!customUntil &&
        /^\d{4}-\d{2}-\d{2}$/.test(customSince) &&
        /^\d{4}-\d{2}-\d{2}$/.test(customUntil) &&
        customSince <= customUntil &&
        Number.isFinite(Date.parse(customSince)) &&
        Number.isFinite(Date.parse(customUntil))),
    "Rango de fechas inválido.",
  );
  demand(
    analysisPeriod !== "custom" || (!!customSince && !!customUntil),
    "Selecciona fechas de análisis.",
  );
  if (summarySelection.length) {
    const permitted = await db.metaAdObject.count({
      where: {
        id: { in: summarySelection },
        level,
        accountId: { in: scoped.map((a) => a.id) },
      },
    });
    demand(
      permitted === summarySelection.length,
      "Selección no autorizada.",
      404,
    );
  }
  const campaignIds = selectionIds("campaigns"),
    adsetIds = selectionIds("adsets");
  const country = params.get("country") ?? "";
  demand(
    !country || country === "__none" || isCountryCode(country),
    "País no válido.",
  );
  const where: Prisma.MetaAdObjectWhereInput = {
    ...(objectSelection.length ? { id: { in: objectSelection } } : {}),
    accountId: { in: scoped.map((a) => a.id) },
    level,
    ...(country ? { aliasCountry: country === "__none" ? null : country } : {}),
    ...(params.get("alias") === "__none"
      ? { aliasId: null }
      : params.get("alias")
        ? { aliasId: params.get("alias")!.slice(0, 80) }
        : {}),
    // A recent import must not display thousands of unrelated legacy catalogue rows.
    AND: [
      ...metaSearchConditions(q),
      {
        OR: scoped.map((a) => {
          const run = (
            a.syncState as {
              lastRun?: { plan?: string; since?: string; until?: string };
            }
          ).lastRun;
          const state = a.syncState as { plan?: string; started?: unknown };
          // Cancelled/never-started runs have no started date. Preserve the saved selection/history.
          const cutoff =
            a.selectionSince ??
            (state.plan === "focus" &&
            typeof state.started === "string" &&
            Number.isFinite(Date.parse(state.started))
              ? new Date(state.started)
              : null);
          return {
            accountId: a.id,
            ...(cutoff ? { selectedAt: { gte: cutoff } } : {}),
            ...(run?.plan === "activity" && run.since && run.until
              ? {
                  OR: [
                    { status: "ACTIVE" },
                    { effectiveStatus: "ACTIVE" },
                    {
                      daily: {
                        some: {
                          day: { gte: run.since, lte: run.until },
                          scope: "7d_click,1d_view|impression",
                        },
                      },
                    },
                  ],
                }
              : {}),
          };
        }),
      },
    ],
    ...(campaignIds.length
      ? { campaignId: { in: campaignIds } }
      : campaign
        ? { campaignId: campaign }
        : {}),
    ...(adsetIds.length
      ? { adsetId: { in: adsetIds } }
      : adset
        ? { adsetId: adset }
        : {}),
    ...(hasFilter("active") ? { status: "ACTIVE" } : {}),
    ...(hasFilter("effective") ? { effectiveStatus: "ACTIVE" } : {}),
    ...(hasFilter("paused")
      ? {
          OR: [
            { status: "PAUSED" },
            { effectiveStatus: "PAUSED" },
            { effectiveStatus: "CAMPAIGN_PAUSED" },
            { effectiveStatus: "ADSET_PAUSED" },
          ],
        }
      : {}),
    ...(state === "issues"
      ? {
          effectiveStatus: {
            in: [
              "DISAPPROVED",
              "PENDING_REVIEW",
              "WITH_ISSUES",
              "PENDING_BILLING_INFO",
            ],
          },
        }
      : {}),
  };
  // Narrow the selected period's spend before loading objects, lifetime totals and eight comparisons.
  const deliveryWhere: Prisma.MetaAdObjectWhereInput = hasFilter("delivery")
    ? {
        AND: [
          where,
          deliveryActivityWhere(
            scoped,
            analysisPeriod,
            customSince,
            customUntil,
          ),
        ],
      }
    : where;
  const objects = await db.metaAdObject.findMany({
    where: deliveryWhere,
    orderBy: { id: "asc" },
    include: {
      alias: {
        select: { id: true, name: true, tableId: true, inventorySheetId: true },
      },
    },
    take: 10001,
  });
  if (objectSelection.length)
    demand(
      (hasFilter("delivery")
        ? await db.metaAdObject.count({ where })
        : objects.length) === objectSelection.length,
      "La selección cambió. Actualiza los elementos seleccionados.",
      409,
    );
  const pendingCampaigns = await pendingInventoryCampaigns(
    actor,
    scoped.map((a) => a.id),
    { level, state, q, country },
  );
  const linkedCampaignCountries = await linkedCampaignCountryCounts(
    scoped.map((a) => a.id),
    {accounts:scoped,period:analysisPeriod,since:customSince,until:customUntil},
  );
  const limited = objects.length > 10000;
  const visible = objects.slice(0, 10000);
  if (!visible.length) {
    // An empty delivery page must still be able to refresh today/ yesterday.
    // Oldest verified candidates rotate as refresh-visible persists seenAt.
    // Keep the same authorized account/search/status/hierarchy scope, only remove delivery.
    const refreshTargets = hasFilter("delivery")
      ? await db.metaAdObject.findMany({
          where,
          select: { id: true, accountId: true },
          orderBy: [{ seenAt: "asc" }, { id: "asc" }],
          take: 25,
        })
      : [];
    return {
      refreshTargets,
      items: [],
      pendingCampaigns,
      linkedCampaignCountries,
      total: 0,
      page: 1,
      limited,
      ...(params.get("summary") === "1"
        ? {
            summary: await metaSummary(
              [],
              scoped,
              analysisPeriod,
              customSince,
              customUntil,
              summarySelection.length > 0,
            ),
          }
        : {}),
    };
  }
  const parents = await db.metaAdObject.findMany({
    where: {
      accountId: { in: scoped.map((a) => a.id) },
      id: {
        in: [
          ...new Set(
            visible.flatMap((o) =>
              [o.campaignId, o.adsetId].filter((x): x is string => !!x),
            ),
          ),
        ],
      },
    },
    select: {
      id: true,
      name: true,
      objective: true,
      optimizationGoal: true,
      status: true,
    },
  });
  const parentMap = new Map(parents.map((o) => [o.id, o]));
  const totals = await db.metaAdTotal.findMany({
    where: {
      objectId: { in: visible.map((o) => o.id) },
      accountId: { in: scoped.map((a) => a.id) },
      scope: "7d_click,1d_view|impression",
    },
  });
  const totalMap = new Map(totals.map((t) => [t.objectId, t]));
  const measure = params.get("metric") ?? "";
  demand(
    ["", "MESSAGES", "LEADS", "PURCHASES", "LINK_CLICKS", "UNKNOWN"].includes(
      measure,
    ),
    "Tipo de resultado inválido.",
  );
  const accountContext = new Map(
    scoped.map((a) => {
      const today = localDay(a.timezone);
      const stale =
        !!a.syncedAt &&
        (localDay(a.timezone, a.syncedAt) !== today ||
          (focusedReportDay(a.syncState) ?? today) < today);
      const version = createHash("sha256")
        .update(
          JSON.stringify([
            a.id,
            a.connectionId,
            a.syncedAt,
            a.syncState,
            a.timezone,
          ]),
        )
        .digest("hex");
      return [
        a.id,
        {
          account: a,
          today,
          stale,
          version,
          ranges: {
            today: { since: today, until: today },
            "7": { since: shiftDay(today, -6), until: today },
            "14": { since: shiftDay(today, -13), until: today },
            "15": { since: shiftDay(today, -14), until: today },
            "30": { since: shiftDay(today, -29), until: today },
            previous7: {
              since: shiftDay(today, -14),
              until: shiftDay(today, -8),
            },
            complete7: {
              since: shiftDay(today, -7),
              until: shiftDay(today, -1),
            },
          },
        },
      ];
    }),
  );
  const sums = await insightSummaries(
    visible.map((o) => ({ id: o.id, accountId: o.accountId })),
    [...accountContext].map(([id, a]) => ({
      id,
      today: a.today,
      version: a.version,
    })),
    customSince,
    customUntil,
  );
  const map = new Map<string, typeof sums>();
  for (const row of sums) {
    const list = map.get(row.objectId) ?? [];
    list.push(row);
    map.set(row.objectId, list);
  }
  const actionTypes: Record<string, string[]> = {
    MESSAGES: ["onsite_conversion.messaging_conversation_started_7d"],
    LEADS: [
      "lead",
      "onsite_conversion.lead_grouped",
      "offsite_conversion.fb_pixel_lead",
    ],
    PURCHASES: [
      "purchase",
      "omni_purchase",
      "offsite_conversion.fb_pixel_purchase",
    ],
    LINK_CLICKS: ["link_click"],
  };
  const inventoryTasks = await campaignInventoryTasks(actor, visible);
  let items = visible.map((o) => {
    const context = accountContext.get(o.accountId)!;
    const a = context.account,
      c = parentMap.get(o.campaignId ?? ""),
      s = parentMap.get(o.adsetId ?? ""),
      metric = metricFor(
        measure || a.metric,
        o.objective ?? c?.objective,
        o.optimizationGoal ?? s?.optimizationGoal,
      ),
      today = context.today,
      stats = map.get(o.id) ?? [],
      first = stats[0]?.first ?? null,
      last = stats[0]?.last ?? null;
    const stale = context.stale;
    const total = totalMap.get(o.id);
    const focused =
      !!a.selectionSince || (a.syncState as { plan?: string }).plan === "focus";
    const reportUntil = focusedReportDay(a.syncState) ?? today;
    const periods = Object.fromEntries(
      [
        "today",
        "7",
        "14",
        "15",
        "30",
        "lifetime",
        "previous7",
        "complete7",
        ...(customSince ? ["custom"] : []),
      ].map((key) => {
        const v =
            key === "lifetime" && total
              ? { ...total, spend: Number(total.spend) }
              : stats.find((r) => r.key === key),
          actions = (v?.actions ?? {}) as Record<string, number>,
          action = actionTypes[metric]?.find((k) => Object.hasOwn(actions, k)),
          results = action ? actions[action] : 0,
          spend = v?.spend ?? 0;
        const shortFrom =
          key === "custom" ? customSince! : key === "today" ? today : "";
        const shortUntil = key === "custom" ? customUntil! : today;
        const liveCovered =
          !!shortFrom &&
          realtimeCoverage(a.realtimeState, o.id, shortFrom, shortUntil);
        const state =
          (!liveCovered && !a.syncedAt) ||
          metric === "UNKNOWN" ||
          (focused &&
            key !== "lifetime" &&
            !!o.selectedAt &&
            (!a.syncedAt || o.selectedAt > a.syncedAt) &&
            stats.length === 0) ||
          (key === "today" && stale && !liveCovered) ||
          (focused && key === "lifetime" && !total) ||
          (focused &&
            key === "custom" &&
            !metaPeriodCovered(
              a.realtimeState,
              o.id,
              customSince!,
              customUntil!,
              a.syncedAt
                ? { since: shiftDay(reportUntil, -29), until: reportUntil }
                : null,
            ))
            ? "UNAVAILABLE"
            : results > 0
              ? "RESULTS"
              : spend > 0
                ? "NO_RESULTS"
                : "INACTIVE";
        const range =
          key === "lifetime"
            ? {
                since: total?.since ?? a.historyFrom ?? first ?? today,
                until: total?.until ?? today,
              }
            : key === "custom"
              ? { since: customSince!, until: customUntil! }
              : context.ranges[key as keyof typeof context.ranges];
        return [
          key,
          {
            spend,
            metaAvailable: !!v && state !== "UNAVAILABLE",
            reportedMeta: !!v && metric !== "UNKNOWN",
            metaPartial: !!v && state === "UNAVAILABLE",
            impressions: v?.impressions ?? 0,
            results,
            cost: state === "RESULTS" ? spend / results : null,
            state,
            since: range.since,
            until: range.until,
          },
        ];
      }),
    );
    const recent = periods["7"],
      comparison = periods.complete7,
      previous = periods.previous7,
      target = a.targetCost === null ? null : Number(a.targetCost),
      change =
        comparison.cost !== null && previous.cost !== null && previous.cost > 0
          ? (comparison.cost / previous.cost - 1) * 100
          : null;
    let rating = "INSUFFICIENT";
    if (
      a.syncedAt &&
      metric !== "UNKNOWN" &&
      recent.results >= a.minResults &&
      recent.cost !== null
    )
      rating =
        target === null
          ? "ENOUGH_DATA"
          : recent.cost <= target
            ? "GOOD"
            : recent.cost > target * 1.5
              ? "CRITICAL"
              : "WATCH";
    else if (
      a.syncedAt &&
      metric !== "UNKNOWN" &&
      target !== null &&
      recent.results === 0 &&
      recent.spend >= target * a.minResults
    )
      rating = "CRITICAL";
    if (rating === "GOOD" && change !== null && change >= 30)
      rating = "DETERIORATING";
    if (stale) rating = "STALE";
    return {
      ...o,
      campaignTask:
        inventoryTasks.get(o.aliasId + "|" + o.aliasCountry) ??
        (o.level === "campaign" && (!o.aliasId || !o.aliasCountry)
          ? "SYNC"
          : "NONE"),
      stale,
      statusStale: statusIsStale(
        o.seenAt,
        (a.realtimeState as { authorizationRequired?: boolean })
          .authorizationRequired ||
          (!(a.realtimeState as { statusAt?: string }).statusAt && a.syncError),
      ),
      campaignName:
        c?.name ?? (o.level === "campaign" ? o.name : "Campaña no disponible"),
      adsetName:
        s?.name ?? (o.level === "adset" ? o.name : "Conjunto no disponible"),
      accountName: a.name,
      currency: a.currency,
      timezone: a.timezone,
      businessName: a.businessName,
      metric,
      metricName: metricNames[metric],
      periods,
      firstDelivery: first,
      lastDelivery: last,
      ageFromCreation: !!o.createdTime,
      ageDays: o.createdTime
        ? dayCount(localDay(a.timezone, o.createdTime), today)
        : first
          ? dayCount(first, today)
          : null,
      activeDays: stats[0]?.active ?? 0,
      historyUpdatedAt: total?.updatedAt ?? null,
      historyPending: focused && (!total || total.until < reportUntil),
      historyPartial:
        !total ||
        (!!o.createdTime && total.since > localDay(a.timezone, o.createdTime)),
      syncedAt: a.syncedAt,
      changePercent: change,
      rating,
      minResults: a.minResults,
      pausedCandidate:
        ["PAUSED", "CAMPAIGN_PAUSED", "ADSET_PAUSED"].includes(
          o.effectiveStatus ?? "",
        ) &&
        target !== null &&
        periods.lifetime.cost !== null &&
        periods.lifetime.cost <= target &&
        periods.lifetime.results >= a.minResults,
    };
  });
  if (state === "campaign-active")
    items = items.filter(
      (o) => parentMap.get(o.campaignId ?? o.id)?.status === "ACTIVE",
    );
  // Delivery is already resolved from period spend in SQL, including stored lifetime totals.

  if (params.get("currency"))
    items = items.filter((o) => o.currency === params.get("currency"));
  if (params.get("rating") === "alerts")
    items = items.filter((o) =>
      ["CRITICAL", "WATCH", "DETERIORATING", "STALE"].includes(o.rating),
    );
  else if (params.get("rating"))
    items = items.filter((o) => o.rating === params.get("rating"));
  const age = params.get("age");
  if (age)
    items = items.filter(
      (o) =>
        o.ageDays !== null &&
        (age === "7"
          ? o.ageDays <= 7
          : age === "15"
            ? o.ageDays > 7 && o.ageDays <= 15
            : age === "30"
              ? o.ageDays > 15 && o.ageDays <= 30
              : o.ageDays > 30),
    );
  const evaluationStatus = params.get("evaluationStatus") ?? "";
  demand(
    !evaluationStatus || Object.hasOwn(cacStatusNames, evaluationStatus),
    "Estado de evaluación inválido.",
  );
  const sort = params.get("sort") ?? "7",
    direction = params.get("direction") === "desc" ? -1 : 1;
  const excludedForRanking =
    params.get("ranking") === "1"
      ? items.filter(
          (o) =>
            o.stale ||
            (o.periods[sort] ?? o.periods["7"]).results < o.minResults ||
            (o.periods[sort] ?? o.periods["7"]).cost === null,
        ).length
      : 0;
  if (params.get("ranking") === "1")
    items = items.filter(
      (o) =>
        !o.stale &&
        (o.periods[sort] ?? o.periods["7"]).results >= o.minResults &&
        (o.periods[sort] ?? o.periods["7"]).cost !== null,
    );
  if (
    level === "campaign" &&
    (sort === "cac" || sort === "evaluation" || !!evaluationStatus) &&
    items.length
  ) {
    // Explicit evaluation sorting needs all candidates before pagination. Read one
    // bounded source batch (7–14 days), never full history or one query per campaign.
    const windows = new Map(
      items.map((o) => [
        o.id,
        campaignEvaluationWindow(
          o.periods,
          analysisPeriod,
          accountContext.get(o.accountId)!.today,
          evaluationChoice === "selected",
        ).period,
      ]),
    );
    const ranges = [...windows.values()].filter((p) => p !== null);
    const data = ranges.length
      ? await metaCampaignSalesData(
          actor,
          items.map((o) => o.id),
          ranges.map((p) => p.since).sort()[0],
          ranges
            .map((p) => p.until)
            .sort()
            .at(-1)!,
          true,
        )
      : null;
    const sharing = new Map<string, number>();
    for (const c of data?.sharing ?? []) {
      const k = JSON.stringify([c.aliasId, c.aliasCountry]);
      sharing.set(k, (sharing.get(k) ?? 0) + 1);
    }
    const rules = new Map(
      (data?.campaigns ?? []).map((c) => [
        c.id,
        data?.rules.get(c.alias?.inventorySheetId ?? ""),
      ]),
    );
    const evaluations = new Map(
      items.map((o) => {
        const p = windows.get(o.id),
          key = JSON.stringify([o.aliasId, o.aliasCountry]);
        const v =
          p && data
            ? campaignSalesPeriod(
                data.entries.get(key) ?? [],
                p.since,
                p.until,
                p.spend,
                p.results,
                p.metaAvailable,
                sharing.get(key) ?? 0,
                !!o.aliasId && !!o.aliasCountry,
                { currency: o.currency, rules: rules.get(o.id) },
              )
            : null;
        return [
          o.id,
          {
            currency: o.currency,
            cac: v?.cac ?? null,
            status: v?.status ?? "PENDING",
          },
        ];
      }),
    );
    if (evaluationStatus)
      items = items.filter(
        (o) => evaluations.get(o.id)?.status === evaluationStatus,
      );
    if (sort === "cac" || sort === "evaluation")
      items.sort(
        (a, b) =>
          compareMetaActivity(a, b) ||
          compareCampaignEvaluations(
            evaluations.get(a.id)!,
            evaluations.get(b.id)!,
            sort,
            direction,
          ) || a.id.localeCompare(b.id),
      );
    else items.sort((a, b) => compareMetaItems(a, b, sort, direction));
  } else items.sort((a, b) => compareMetaItems(a, b, sort, direction));
  let summary;
  if (params.get("summary") === "1") {
    const computedFilters =
      state === "campaign-active" ||
      hasFilter("delivery") ||
      !!params.get("rating") ||
      !!evaluationStatus ||
      !!age ||
      params.get("ranking") === "1";
    // Full catalogue scope can exceed the table's safety cap. Only derived filters need its calculated rows.
    let refs =
      limited && !computedFilters
        ? await db.metaAdObject.findMany({
            where,
            select: {
              id: true,
              accountId: true,
              level: true,
              campaignId: true,
            },
          })
        : items;
    if (params.get("currency"))
      refs = refs.filter(
        (o) =>
          scoped.find((a) => a.id === o.accountId)?.currency ===
          params.get("currency"),
      );
    if (summarySelection.length)
      refs = refs.filter((o) => summarySelection.includes(o.id));
    summary = await metaSummary(
      refs,
      scoped,
      analysisPeriod,
      customSince,
      customUntil,
      summarySelection.length > 0,
      limited && computedFilters,
    );
  }
  const page = Math.max(1, Math.min(10000, Number(params.get("page")) || 1)),
    limit = Math.max(
      1,
      Math.min(100, Math.trunc(Number(params.get("limit")) || 25)),
    );
  const pageItems = items.slice((page - 1) * limit, page * limit);
  let summaryCampaignIds: string[] = [];
  if (summary) {
    let refs =
      limited && !evaluationStatus
        ? await db.metaAdObject.findMany({
            where: deliveryWhere,
            select: { id: true, level: true, campaignId: true },
          })
        : items;
    if (summarySelection.length)
      refs = refs.filter((o) => summarySelection.includes(o.id));
    summaryCampaignIds = [
      ...new Set(
        refs
          .map((o) => (o.level === "campaign" ? o.id : o.campaignId))
          .filter((id): id is string => !!id),
      ),
    ];
  }
  const salesIds = [
    ...new Set([
      ...summaryCampaignIds,
      ...(level === "campaign" ? pageItems.map((o) => o.id) : []),
    ]),
  ];
  // Selection comparisons need only the chosen range plus the recent evaluation window.
  // Lifetime is fetched only when explicitly requested; the normal dashboard keeps all comparatives.
  const selectionSalesKeys =
    objectSelection.length && !summary ? new Set([analysisPeriod, "14"]) : null;
  const selectionSalesSince =
    selectionSalesKeys && analysisPeriod !== "lifetime"
      ? pageItems
          .flatMap((o) => [
            o.periods[analysisPeriod]?.since,
            o.periods["14"]?.since,
          ])
          .filter((d): d is string => !!d)
          .sort()[0]
      : undefined;
  const salesData = salesIds.length
    ? await metaCampaignSalesData(
        actor,
        salesIds,
        selectionSalesSince,
        localDay("America/Lima"),
        level === "campaign" && pageItems.length > 0,
      )
    : null;
  if (summary) {
    const ids = new Set(summaryCampaignIds);
    const keys = new Set(
      salesData?.campaigns
        .filter((c) => ids.has(c.id))
        .map((c) => JSON.stringify([c.aliasId, c.aliasCountry])) ?? [],
    );
    summary.sales = registeredSalesSummary(
      [...keys].flatMap((k) => salesData?.entries.get(k) ?? []),
      localDay("America/Lima"),
      salesSince,
    );
  }
  const reportedItems = pageItems.map((o) => {
    if (o.level !== "campaign" || !salesData) return o;
    const key = JSON.stringify([o.aliasId, o.aliasCountry]),
      entries = salesData.entries.get(key) ?? [],
      shared = salesData.sharing.filter(
        (c) => c.aliasId === o.aliasId && c.aliasCountry === o.aliasCountry,
      ).length;
    return {
      ...o,
      periods: Object.fromEntries(
        Object.entries(o.periods).map(([k, p]) => [
          k,
          selectionSalesKeys && !selectionSalesKeys.has(k)
            ? p
            : {
                ...p,
                sales: campaignSalesPeriod(
                  entries,
                  p.since,
                  p.until,
                  p.spend,
                  p.results,
                  p.metaAvailable,
                  shared,
                  !!o.aliasId && !!o.aliasCountry,
                  {
                    currency: o.currency,
                    rules: salesData.rules.get(
                      salesData.campaigns.find((c) => c.id === o.id)?.alias
                        ?.inventorySheetId ?? "",
                    ),
                  },
                ),
              },
        ]),
      ),
    };
  });
  return {
    items: reportedItems,
    pendingCampaigns,
    linkedCampaignCountries,
    total: items.length,
    page,
    limited,
    excludedForRanking,
    ...(summary ? { summary } : {}),
    attribution: "7 días clic / 1 día vista · fecha de impresión",
    note: "Datos de hoy parciales. Histórico disponible; no se garantiza toda la vida del anuncio. Rankings separados por moneda y resultado.",
  };
}
