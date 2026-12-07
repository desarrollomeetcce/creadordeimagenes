import { reconcilePortfolioSales, salesForUnambiguousAssignment } from "./registered-sales";
import { categoryKey } from "./category-paste";
import { advisorEmploymentActive } from "./advisor-analysis-view";
import { orderedAdvisors } from "./advisor-order-policy";
import { advisorOrderRevision } from "./advisor-order";
import { recordedStarts } from "./recorded-starts";
import { isPerformanceManager, performanceManager } from "./performance-access";
import { performanceEffectivenessSource } from "./effectiveness";
import { financialContext } from "./financial-access";
import { manualBaseAllocationsSchema } from "./manual-base-policy";
import {
  advisorFinancialMetrics,
  type AdvisorFinancialRow,
} from "./advisor-financial-metrics";
import { advisorBaseEstimate } from "./advisor-base-estimate";
import { inventoryCacSummary, readCacRules, type CacStatus } from "./inventory-cac";
import type { FxRates } from "./exchange-rates";
import type { EffectivenessRow } from "./effectiveness";
import { inventoryBaseContext } from "./inventory-base-context";
import {
  advisorAssignmentPeriods,
  assignmentPeriodSales,
  salesDayPeriodId,
} from "./advisor-periods";
import { activeWorkbookSheetId } from "./workbook-scope";
import { advisorSalesPlan, salesAllocationsSchema } from "./advisor-sales-plan";
import { createHash } from "node:crypto";
import {
  attributeDailySales,
  advisorAssignedAt,
  assignmentTimeline,
  limaDay,
} from "./advisor-attribution";
import {
  advisorAbsenceSchema,
  absenceClockSummary,
  absenceSummary,
  type AbsenceInput,
} from "./advisor-absence";
import { db } from "../db";
import { ownerOnly } from "./financial-access";
import { demand } from "../errors";
import { recordActivity } from "../activity";
import { accountWhere, type Actor } from "./service";
import {
  advisorEffectivenessSource,
  effectiveness,
  effectivenessLock,
} from "./effectiveness";

export async function advisors(actor: Actor) {
  const people = await db.metaAdvisor.findMany({
    where: {
      sheet: { archivedAt: null },
      AND: [
        financialContext(actor)
          ? financialContext(actor)!.kind === "ADVISORS"
            ? { sheetId: financialContext(actor)!.scope.slice(4) }
            : financialContext(actor)!.scope === "ALL"
              ? {}
              : {
                  OR: [
                    {
                      rows: {
                        some: {
                          alias: {
                            tableId: { in: financialContext(actor)!.tableIds },
                          },
                        },
                      },
                    },
                    {
                      objects: {
                        some: {
                          alias: {
                            tableId: { in: financialContext(actor)!.tableIds },
                          },
                        },
                      },
                    },
                  ],
                }
          : actor.role === "OWNER"
            ? {}
            : { objects: { some: { account: await accountWhere(actor) } } },
      ],
    },
    select: {
      id: true,
      name: true,
      revision: true,
      commercialRole: true,
      sheetId: true,
      sheet: { select: { id: true, name: true, archivedAt: true } },
    },
    orderBy: { name: "asc" },
    take: 1000,
  });
  return people.map((p) => ({
    ...p,
    label:
      p.sheetId === "default-advisors" ? p.name : p.name + " · " + p.sheet.name,
  }));
}
export async function saveAdvisor(
  actor: Actor,
  b: {
    id?: string;
    name: string;
    revision?: number;
    sheetId?: string;
    commercialRole?: "ADVISOR" | "SUPERVISOR";
    employmentActive?: boolean;
  },
) {
  ownerOnly(actor);
  return db.$transaction(async (tx) => {
    await effectivenessLock(tx, actor);
    let sheetId = b.id
      ? ""
      : await activeWorkbookSheetId(tx, "ADVISORS", b.sheetId);
    if (b.id) {
      const old = await tx.metaAdvisor.findUnique({ where: { id: b.id } });
      demand(old, "Asesor no disponible.", 404);
      sheetId = old.sheetId;
      demand(
        old.revision === b.revision,
        "El asesor cambió. Recarga antes de guardar.",
        409,
      );
    } else
      demand((await tx.metaAdvisor.count()) < 1000, "Máximo 1000 asesores.");
    demand(
      await tx.metaEffectivenessSheet.findFirst({
        where: { id: sheetId, kind: "ADVISORS", archivedAt: null },
      }),
      "Lista de asesores no disponible.",
      404,
    );
    demand(
      !(await tx.metaAdvisor.findFirst({
        where: {
          sheetId,
          name: { equals: b.name, mode: "insensitive" },
          ...(b.id ? { id: { not: b.id } } : {}),
        },
      })),
      "Ya existe ese asesor.",
      409,
    );
    const row = b.id
      ? await tx.metaAdvisor.update({
          where: { id: b.id },
          data: {
            name: b.name,
            ...(b.commercialRole ? { commercialRole: b.commercialRole } : {}),
            revision: { increment: 1 },
          },
        })
      : await tx.metaAdvisor.create({
          data: {
            name: b.name,
            sheetId,
            ...(b.commercialRole ? { commercialRole: b.commercialRole } : {}),
          },
        });
    if (b.employmentActive !== undefined) {
      demand(b.id, "Selecciona un asesor existente.");
      const sheet = await tx.metaEffectivenessSheet.findUniqueOrThrow({where:{id:sheetId},select:{config:true}});
      demand(sheet.config === null || (typeof sheet.config === "object" && !Array.isArray(sheet.config)), "Configuración de hoja no válida.", 409);
      const config = sheet.config && typeof sheet.config === "object" && !Array.isArray(sheet.config) ? sheet.config : {};
      const inactive = new Set(Array.isArray(config.advisorInactiveIds) ? config.advisorInactiveIds.filter((id): id is string => typeof id === "string") : []);
      if (b.employmentActive) inactive.delete(row.id); else inactive.add(row.id);
      await tx.metaEffectivenessSheet.update({where:{id:sheetId},data:{config:{...config,advisorInactiveIds:[...inactive]}}});
    }
    await recordActivity(tx, {
      data: {
        actorId: actor.id,
        action: "META_ASESOR_GUARDADO",
        resourceId: row.id,
        detail: { commercialRole: row.commercialRole, ...(b.employmentActive !== undefined ? { employmentActive: b.employmentActive } : {}) },
      },
    });
    return row;
  });
}
export async function assignmentReview(
  actor: Actor,
  aliasId: string,
  country: string,
  day: string,
) {
  ownerOnly(actor);
  return db.$transaction(
    async (tx) => {
      await effectivenessLock(tx, actor);
      return reviewAssignment(tx, actor, aliasId, country, day);
    },
    { timeout: 60000 },
  );
}
async function reviewAssignment(
  tx: import("@prisma/client").Prisma.TransactionClient,
  actor: Actor,
  aliasId: string,
  country: string,
  day: string,
) {
  const alias = await tx.metaAlias.findUnique({ where: { id: aliasId } });
  demand(alias, "Inventario no disponible.", 404);
  const sheet = await effectiveness(actor, alias.tableId, day, day, tx);
  const row = sheet.rows.find(
    (r) => r.aliasId === aliasId && r.country === country,
  );
  demand(row, "Fila no disponible.", 404);
  const supports = await tx.metaAdvisorSupport.findMany({
    where: { aliasId, country },
    include: { advisor: { select: { name: true, commercialRole: true } } },
    orderBy: { createdAt: "desc" },
    take: 1000,
  });
  const changes = await tx.metaAdvisorAssignment.findMany({
    where: { aliasId, country },
    orderBy: [{ effectiveAt: "asc" }, { createdAt: "asc" }, { id: "asc" }],
  });
  const cell = row.days[day];
  const sales = cell?.na.includes("sales") ? null : (cell?.sales ?? null);
  const salesApproval = await tx.metaAdvisorSalesApproval.findFirst({
    where: { row: { aliasId, country, currency: "" }, day },
  });
  const salesApprovalValid = advisorSalesPlan(
    row.advisorId,
    changes,
    day,
    sales,
    !!cell?.na.includes("sales"),
    salesApproval,
  ).reconciled;
  return {
    salesApprovalValid,
    supports: supports.map((s) => ({
      id: s.id,
      advisorId: s.advisorId,
      name: s.advisor.name,
      commercialRole: s.advisor.commercialRole,
      since: s.since,
      until: s.until,
      cancelledAt: s.cancelledAt?.toISOString() ?? null,
      revision: s.revision,
    })),
    metaHistoryMode: row.metaHistoryMode ?? "ALL",
    metaHistorySince: row.metaHistorySince ?? null,
    firstAssignmentDay: changes[0] ? limaDay(changes[0].effectiveAt) : null,
    sales,
    rowRevision: row.rowRevision,
    advisorId: row.advisorId,
    changes: changes.map((c) => ({
      ...c,
      effectiveAt: c.effectiveAt.toISOString(),
      createdAt: c.createdAt.toISOString(),
    })),
    token: createHash("sha256")
      .update(JSON.stringify([aliasId, country, day, row, changes]))
      .digest("hex"),
  };
}
type RowAdvisorInput = {
  aliasId: string;
  country: string;
  advisorId: string | null;
  revision: number;
  day?: string;
  mode?: "DAY" | "CLOCK";
  time?: string;
  cutoffSales?: number;
  token?: string;
  metaHistoryMode?: "ALL" | "ASSIGNMENT" | "CUSTOM";
  metaHistorySince?: string;
};
export async function assignRowAdvisor(actor: Actor, b: RowAdvisorInput) {
  ownerOnly(actor);
  return db.$transaction((tx) => assignRowAdvisorInTransaction(tx, actor, b), {
    timeout: 60000,
  });
}
async function assignRowAdvisorInTransaction(
  tx: import("@prisma/client").Prisma.TransactionClient,
  actor: Actor,
  b: RowAdvisorInput,
  metaInitial = false,
) {
  if (metaInitial)
    await (await import("./inventory-link-access")).requireInventoryLinkAliasEdit(actor, b.aliasId, tx);
  else await effectivenessLock(tx, actor);
  const alias = await tx.metaAlias.findUnique({
    where: { id: b.aliasId },
    include: { table: true },
  });
  demand(alias, "Inventario no disponible.", 404);
  const assignmentContext = financialContext(actor);
  demand(
    !assignmentContext ||
      assignmentContext.access.isOwner ||
      assignmentContext.tableIds.includes(alias.tableId),
    "La hoja del diplomado ya no está compartida en este documento.",
    403,
  );
  if (b.advisorId)
    demand(
      await tx.metaAdvisor.findFirst({
        where: { id: b.advisorId, sheet: { archivedAt: null } },
      }),
      "Asesor no disponible.",
      404,
    );
  const where = {
    aliasId_country_currency: {
      aliasId: b.aliasId,
      country: b.country,
      currency: "",
    },
  };
  const old = await tx.metaEffectivenessRow.findUnique({ where });
  demand(
    !old?.hidden && (old?.revision ?? 0) === b.revision,
    "La fila cambió. Recarga antes de asignar.",
    409,
  );
  let reviewResolved = false;
  if (!metaInitial) {
    const list = await tx.metaEffectivenessSheet.findUniqueOrThrow({
      where: { id: alias.inventorySheetId },
    });
    const { activationSettings } = await import("./inventory-sheet-activation");
    const settings = activationSettings(list.config),
      key = b.aliasId + "|" + b.country;
    const control = settings.rows[key];
    if (control?.advisorReviews?.length) {
      const reviews = control.advisorReviews;
      const { advisorReviews, ...remaining } = control;
      settings.rows[key] = remaining;
      await tx.metaEffectivenessSheet.update({
        where: { id: list.id },
        data: {
          config: {
            ...(list.config as import("@prisma/client").Prisma.JsonObject),
            inventoryActivation:
              settings as unknown as import("@prisma/client").Prisma.InputJsonValue,
          },
          revision: { increment: 1 },
        },
      });
      await recordActivity(tx, {
        data: {
          actorId: actor.id,
          action: "META_ASESOR_REVISION_RESUELTA",
          resourceId: old?.id ?? alias.id,
          detail: { advisorId: b.advisorId, country: b.country, reviews },
        },
      });
      reviewResolved = true;
    }
  }
  let historyPolicyChanged = false;
  if (!metaInitial && b.metaHistoryMode) {
    const initial = await tx.metaAdvisorAssignment.findFirst({
      where: { aliasId: b.aliasId, country: b.country },
      orderBy: [{ effectiveAt: "asc" }, { createdAt: "asc" }, { id: "asc" }],
    });
    const since =
      b.metaHistoryMode === "CUSTOM"
        ? b.metaHistorySince
        : b.metaHistoryMode === "ASSIGNMENT"
          ? initial
            ? limaDay(initial.effectiveAt)
            : old?.advisorId
              ? null
              : (b.day ?? limaDay())
          : null;
    demand(
      b.metaHistoryMode === "ALL" ||
        (since &&
          /^\d{4}-\d{2}-\d{2}$/.test(since) &&
          Number.isFinite(Date.parse(since)) &&
          new Date(since).toISOString().slice(0, 10) === since &&
          since <= limaDay()),
      "Elige una fecha válida para el histórico Meta. Si no hay inicio registrado, usa Fecha personalizada.",
    );
    historyPolicyChanged =
      !!old &&
      (old.metaHistoryMode !== b.metaHistoryMode ||
        old.metaHistorySince !== since);
    if (historyPolicyChanged) {
      await tx.metaEffectivenessRow.update({
        where: { id: old!.id },
        data: {
          metaHistoryMode: b.metaHistoryMode,
          metaHistorySince: since,
          revision: { increment: 1 },
        },
      });
      await recordActivity(tx, {
        data: {
          actorId: actor.id,
          action: "EFECTIVIDAD_INICIO_META",
          resourceId: old!.id,
          detail: { mode: b.metaHistoryMode, since },
        },
      });
    }
  }
  if ((old?.advisorId ?? null) === b.advisorId) {
    if (reviewResolved && !historyPolicyChanged && old)
      await tx.metaEffectivenessRow.update({
        where: { id: old!.id },
        data: { revision: { increment: 1 } },
      });
    return { ok: true, changed: historyPolicyChanged || reviewResolved };
  }
  const day = b.day ?? limaDay(),
    mode = b.mode ?? "DAY";
  demand(mode !== "CLOCK" || !!b.time, "Indica la hora del cambio.");
  const at = new Date(
    day + "T" + (mode === "DAY" ? "00:00" : b.time) + ":00-05:00",
  );
  demand(
    Number.isFinite(at.getTime()) && at.getTime() <= Date.now(),
    "La asignación no puede comenzar en el futuro.",
  );
  const history = await tx.metaAdvisorAssignment.findMany({
    where: { aliasId: b.aliasId, country: b.country },
  });
  const last = assignmentTimeline(history).at(-1);
  demand(
    !last ||
      at >= last.effectiveAt ||
      (mode === "DAY" && day === limaDay(last.effectiveAt)),
    "El inicio debe ser igual o posterior al último cambio. Solo un cambio de día completo puede reemplazar los cortes de esa misma fecha.",
    409,
  );
  demand(history.length < 1000, "Máximo1000 cambios por inventario y país.");
  let cutoff: number | null = null;
  if (mode === "CLOCK") {
    // Capture the latest registered daily sales under the same lock as the transfer.
    // Legacy client cutoff/token fields never decide ownership of sales.
    const review = await reviewAssignment(tx, actor, b.aliasId, b.country, day);
    cutoff = review.sales ?? 0;
    const previousCut =
      last && limaDay(last.effectiveAt) === day ? (last.cutoffSales ?? 0) : 0;
    demand(
      cutoff >= previousCut || review.salesApprovalValid,
      "Las ventas registradas son menores que un corte anterior. Corrige el total del día o elige Todo el día.",
      409,
    );
  }
  const row = await tx.metaEffectivenessRow.upsert({
    where,
    create: {
      aliasId: b.aliasId,
      country: b.country,
      currency: "",
      displayCurrency: alias.table.defaultCurrency,
      advisorId: b.advisorId,
      ...(b.metaHistoryMode
        ? {
            metaHistoryMode: b.metaHistoryMode,
            metaHistorySince:
              b.metaHistoryMode === "CUSTOM"
                ? b.metaHistorySince
                : b.metaHistoryMode === "ASSIGNMENT"
                  ? day
                  : null,
          }
        : {}),
      revision: 1,
    },
    update: { advisorId: b.advisorId, revision: { increment: 1 } },
  });
  if (!metaInitial && b.advisorId)
    await tx.metaAdvisorSupport.updateMany({
      where: {
        aliasId: b.aliasId,
        country: b.country,
        advisorId: b.advisorId,
        cancelledAt: null,
        since: { lte: day },
        until: { gte: day },
      },
      data: { cancelledAt: new Date(), revision: { increment: 1 } },
    });
  const change = await tx.metaAdvisorAssignment.create({
    data: {
      aliasId: b.aliasId,
      country: b.country,
      advisorId: b.advisorId,
      previousAdvisorId: old?.advisorId ?? null,
      effectiveAt: at,
      mode,
      cutoffSales: cutoff,
    },
  });
  await recordActivity(tx, {
    data: {
      actorId: actor.id,
      action: "META_EFECTIVIDAD_ASESOR",
      resourceId: row.id,
      detail: {
        advisorId: b.advisorId,
        previousAdvisorId: old?.advisorId ?? null,
        country: b.country,
        effectiveAt: at.toISOString(),
        mode,
        cutoffSales: cutoff,
        assignmentId: change.id,
      },
    },
  });
  return { ok: true, changed: true };
}
/** Caller already holds884411 and has validated the selected Meta objects and exact alias/country. */
export async function assignMetaInitialAdvisor(
  tx: import("@prisma/client").Prisma.TransactionClient,
  actor: Actor,
  aliasId: string,
  country: string,
  advisorId: string,
) {
  await (await import("./inventory-link-access")).requireInventoryLinkAliasEdit(actor,aliasId,tx);
  const row = await tx.metaEffectivenessRow.findUnique({
    where: { aliasId_country_currency: { aliasId, country, currency: "" } },
  });
  if (row?.advisorId === advisorId)
    return { review: false, currentAdvisorId: advisorId };
  if (
    row?.advisorId ||
    (await tx.metaAdvisorAssignment.count({ where: { aliasId, country } })) > 0
  )
    return { review: true, currentAdvisorId: row?.advisorId ?? null };
  await assignRowAdvisorInTransaction(
    tx,
    actor,
    {
      aliasId,
      country,
      advisorId,
      revision: row?.revision ?? 0,
      day: limaDay(),
      mode: "DAY",
    },
    true,
  );
  return { review: false, currentAdvisorId: advisorId };
}
export async function assignRowsAdvisor(
  actor: Actor,
  b: {
    tableId: string;
    advisorId: string | null;
    day: string;
    mode: "DAY" | "CLOCK";
    time?: string;
    assignmentKind?: "DEFINITIVE" | "TEMPORARY";
    until?: string;
    targets: { aliasId: string; country: string; revision: number }[];
  },
) {
  ownerOnly(actor);
  demand(
    b.assignmentKind !== "TEMPORARY" || !!b.advisorId,
    "Elige a la persona que apoyará.",
  );
  demand(
    b.targets.length > 0 &&
      b.targets.length <= 1500 &&
      new Set(b.targets.map((t) => JSON.stringify([t.aliasId, t.country])))
        .size === b.targets.length,
    "Selecciona filas diferentes.",
  );
  return db.$transaction(
    async (tx) => {
      await effectivenessLock(tx, actor);
      const ids = [...new Set(b.targets.map((t) => t.aliasId))];
      demand(
        (await tx.metaAlias.count({
          where: { id: { in: ids }, tableId: b.tableId },
        })) === ids.length,
        "Una fila no pertenece a esta hoja.",
        403,
      );
      let changed = 0;
      for (const target of b.targets) {
        const r =
          b.assignmentKind === "TEMPORARY"
            ? await (
                await import("./advisor-support")
              ).addAdvisorSupportInTransaction(tx, actor, {
                ...target,
                advisorId: b.advisorId!,
                since: b.day,
                until: b.until ?? b.day,
              })
            : await assignRowAdvisorInTransaction(tx, actor, {
                ...target,
                advisorId: b.advisorId,
                day: b.day,
                mode: b.mode,
                time: b.time,
              });
        if (r.changed) changed++;
      }
      return { ok: true, changed, rows: b.targets.length };
    },
    { timeout: 120000 },
  );
}
export async function saveAttendance(
  actor: Actor,
  b: {
    advisorId: string;
    day: string;
    status: "PRESENT" | "ABSENT" | "NA" | null;
    revision: number;
  },
) {
  ownerOnly(actor);
  return db.$transaction(async (tx) => {
    await effectivenessLock(tx, actor);
    demand(
      await tx.metaAdvisor.findUnique({ where: { id: b.advisorId } }),
      "Asesor no disponible.",
      404,
    );
    const where = { advisorId_day: { advisorId: b.advisorId, day: b.day } };
    const old = await tx.metaAdvisorAttendance.findUnique({ where });
    demand(
      (old?.revision ?? 0) === b.revision,
      "La asistencia cambió. Recarga antes de guardar.",
      409,
    );
    const row = await tx.metaAdvisorAttendance.upsert({
      where,
      create: { advisorId: b.advisorId, day: b.day, status: b.status },
      update: { status: b.status, revision: { increment: 1 } },
    });
    await recordActivity(tx, {
      data: {
        actorId: actor.id,
        action: "META_ASESOR_ASISTENCIA",
        resourceId: b.advisorId,
        detail: { day: b.day, status: b.status },
      },
    });
    return row;
  });
}
export async function saveAdvisorAbsence(actor: Actor, input: AbsenceInput) {
  ownerOnly(actor);
  const b = advisorAbsenceSchema.parse(input);
  return db.$transaction(async (tx) => {
    await effectivenessLock(tx, actor);
    demand(
      await tx.metaAdvisor.findUnique({ where: { id: b.advisorId } }),
      "Asesor no disponible.",
      404,
    );
    const where = { advisorId_day: { advisorId: b.advisorId, day: b.day } };
    const old = await tx.metaAdvisorAbsence.findUnique({ where });
    demand(
      (old?.revision ?? 0) === b.revision,
      "Las horas de ausencia cambiaron. Recarga antes de guardar.",
      409,
    );
    if (b.mode === "CLOCK") {
      const current = absenceClockSummary(b.intervals),
        day = Date.parse(b.day) / 60000;
      const neighbors = await tx.metaAdvisorAbsence.findMany({
        where: {
          advisorId: b.advisorId,
          mode: "CLOCK",
          day: {
            in: [
              new Date(Date.parse(b.day) - 86400000).toISOString().slice(0, 10),
              new Date(Date.parse(b.day) + 86400000).toISOString().slice(0, 10),
            ],
          },
        },
      });
      for (const neighbor of neighbors) {
        const other = absenceSummary(neighbor),
          offset = Date.parse(neighbor.day) / 60000;
        for (const a of current.ranges)
          for (const c of absenceClockSummary(other.intervals).ranges)
            demand(
              !(
                day + a.start < offset + c.end && offset + c.start < day + a.end
              ),
              "La ausencia se superpone con un horario del día anterior o siguiente.",
            );
      }
    }
    const data =
      b.mode === "MANUAL"
        ? { mode: b.mode, manualHours: b.hours, intervals: [] }
        : { mode: b.mode, manualHours: null, intervals: b.intervals };
    const row = await tx.metaAdvisorAbsence.upsert({
      where,
      create: { advisorId: b.advisorId, day: b.day, ...data },
      update: { ...data, revision: { increment: 1 } },
    });
    const summary = absenceSummary(row);
    await recordActivity(tx, {
      data: {
        actorId: actor.id,
        action: "META_ASESOR_HORAS_AUSENTES",
        resourceId: b.advisorId,
        detail: {
          day: b.day,
          mode: b.mode,
          hours: summary.hours,
          pending: summary.pending,
          intervals: summary.intervals.length,
          before: absenceSummary(old),
          after: summary,
        },
      },
    });
    return summary;
  });
}
/** V is shared by both views, attributed only to exact alias+advisor+country rows. */
export async function advisorSheet(
  actor: Actor,
  tableId: string,
  since: string,
  until: string,
  filters: {
    aliasId?: string;
    country?: string;
    advisorId?: string;
    advisorListId?: string;
    periodId?: string;
    includeSalesTargets?: boolean;
  } = {},
) {
  ownerOnly(actor);
  return readAdvisorSheet(actor, tableId, since, until, filters);
}
export async function managerAdvisorSheet(
  actor: Actor,
  since: string,
  until: string,
  advisorListId: string,
) {
  await performanceManager(actor);
  return readAdvisorSheet(
    actor,
    "all",
    since,
    until,
    { advisorListId },
    false,
    true,
  );
}
export async function personalAdvisorSheet(
  actor: Actor,
  advisorId: string,
  since: string,
  until: string,
  includeInventoryStatus = false,
  inventoryPeriods?: { base: { since: string; until: string }; evaluation: { since: string; until: string } },
  product?: { tableId: string; aliasId: string; country: string },
) {
  return readAdvisorSheet(
    actor, product?.tableId ?? "all", since, until,
    { advisorId, includeInventoryStatus, inventoryPeriods, aliasId: product?.aliasId, country: product?.country },
    true,
  );
}
export async function ownerProductSheet(
  actor: Actor,
  since: string,
  until: string,
  inventoryPeriods: Parameters<typeof personalAdvisorSheet>[5],
  product?: { tableId: string; aliasId: string; country: string },
) {
  demand(actor.role === "OWNER", "Solo el propietario puede consultar el total de Productos.", 403);
  return readAdvisorSheet(actor, product?.tableId ?? "all", since, until, {
    advisorListId: "all",
    ownerProducts: true,
    includeInventoryStatus: true,
    inventoryPeriods,
    aliasId: product?.aliasId,
    country: product?.country,
  }, false, true);
}
async function readAdvisorSheet(
  actor: Actor,
  tableId: string,
  since: string,
  until: string,
  filters: {
    aliasId?: string;
    country?: string;
    advisorId?: string;
    advisorListId?: string;
    periodId?: string;
    includeSalesTargets?: boolean;
    includeInventoryStatus?: boolean;
    ownerProducts?: boolean;
    inventoryPeriods?: Parameters<typeof personalAdvisorSheet>[5];
  } = {},
  personal = false,
  managed = false,
) {
  return db.$transaction(
    async (tx) => {
      if (managed) await performanceManager(actor, tx);
      else if (personal) {
        demand(
          filters.advisorId &&
            ((await isPerformanceManager(actor, tx)) ||
              (await tx.metaAdvisorPortal.findFirst({
                where: { advisorId: filters.advisorId, userId: actor.id },
              }))),
          "No tienes acceso a este asesor.",
          403,
        );
      } else ownerOnly(actor);
      const sheetId =
        filters.advisorListId ??
        (filters.advisorId
          ? (
              await tx.metaAdvisor.findUnique({
                where: { id: filters.advisorId },
                select: { sheetId: true },
              })
            )?.sheetId
          : "default-advisors");
      const advisorList = sheetId && sheetId !== "all" ? await tx.metaEffectivenessSheet.findFirst({
        where: { id: sheetId, kind: "ADVISORS", archivedAt: null }, select: { id: true, config: true },
      }) : null;
      demand((managed && sheetId === "all") || advisorList, "Lista de asesores no disponible.", 404);
      const personWhere =
        managed && sheetId === "all"
          ? { sheet: { archivedAt: null } }
          : {
              sheetId,
              ...(filters.advisorId ? { id: filters.advisorId } : {}),
            };
      const [people, attendance, absences, tables] = await Promise.all([
        filters.ownerProducts ? [] : tx.metaAdvisor.findMany({
          where: personWhere,
          select: {
            id: true,
            name: true,
            revision: true,
            commercialRole: true,
            targets: filters.includeSalesTargets ? {
              where: { basis: { in: ["B", "BC"] }, salesTarget: { not: null } },
              select: { basis: true, salesTarget: true },
            } : false,
            sheetId: true,
            sheet: { select: { id: true, name: true, archivedAt: true } },
          },
          orderBy: { name: "asc" },
        }),
        filters.ownerProducts ? [] : tx.metaAdvisorAttendance.findMany({
          where: {
            ...(filters.advisorId ? { advisorId: filters.advisorId } : {}),
            day: { gte: since, lte: until },
          },
        }),
        filters.ownerProducts ? [] : tx.metaAdvisorAbsence.findMany({
          where: {
            ...(filters.advisorId ? { advisorId: filters.advisorId } : {}),
            day: { gte: since, lte: until },
          },
        }),
        tx.metaAliasTable.findMany({
          where: tableId === "all" ? {} : { id: tableId },
          select: { id: true, name: true },
        }),
      ]);
      demand(
        tableId === "all" || tables.length === 1,
        "Tabla no disponible.",
        404,
      );
      if (filters.advisorId)
        demand(people.length === 1, "Asesor no disponible.", 404);
      if (filters.aliasId) {
        const a = await tx.metaAlias.findUnique({
          where: { id: filters.aliasId },
        });
        demand(
          a && tables.some((t) => t.id === a.tableId),
          "Inventario no disponible en las hojas elegidas.",
          404,
        );
      }
      const baseDays = filters.ownerProducts ? [] : await tx.metaManualBaseDay.findMany({
        where: {
          tableId: { in: tables.map((t) => t.id) },
          day: { gte: since, lte: until },
          ...(filters.country ? { country: filters.country } : {}),
          state: "VALUE",
        },
        orderBy: [{ tableId: "asc" }, { country: "asc" }, { day: "asc" }],
      });
      const manualBaseBreakdown = baseDays.flatMap((r) =>
        manualBaseAllocationsSchema.parse(r.allocations).flatMap((e) =>
          e.advisorId && people.some((p) => p.id === e.advisorId)
            ? [
                {
                  tableId: r.tableId,
                  tableName: tables.find((t) => t.id === r.tableId)!.name,
                  country: r.country,
                  day: r.day,
                  advisorId: e.advisorId,
                  quantity: e.quantity,
                },
              ]
            : [],
        ),
      );
      const manualBaseByPersonDay = new Map<string, number>();
      for (const r of manualBaseBreakdown) {
        const key = JSON.stringify([r.advisorId, r.day]);
        manualBaseByPersonDay.set(
          key,
          (manualBaseByPersonDay.get(key) ?? 0) + r.quantity,
        );
      }
      const advisorBaseDays = filters.ownerProducts ? [] : await tx.metaAdvisorBaseDay.findMany({
        where: {
          tableId: { in: tables.map((t) => t.id) },
          day: { gte: since, lte: until },
          ...(filters.country ? { country: filters.country } : {}),
          state: "VALUE",
        },
        orderBy: [{ tableId: "asc" }, { country: "asc" }, { day: "asc" }],
      });
      const advisorBaseBreakdown = advisorBaseDays.flatMap((r) =>
        manualBaseAllocationsSchema.parse(r.allocations).flatMap((e) =>
          e.advisorId && people.some((p) => p.id === e.advisorId)
            ? [
                {
                  tableId: r.tableId,
                  tableName: tables.find((t) => t.id === r.tableId)!.name,
                  country: r.country,
                  day: r.day,
                  advisorId: e.advisorId,
                  quantity: e.quantity,
                },
              ]
            : [],
        ),
      );
      const advisorBaseByPersonDay = new Map<string, number>();
      for (const r of advisorBaseBreakdown) {
        const key = JSON.stringify([r.advisorId, r.day]);
        advisorBaseByPersonDay.set(
          key,
          (advisorBaseByPersonDay.get(key) ?? 0) + r.quantity,
        );
      }
      const contextRows: Parameters<typeof inventoryBaseContext>[0] = [];
      const estimateRows: Parameters<typeof advisorBaseEstimate>[0] = [];
      const dates: string[] = [];
      for (let d = Date.parse(since); d <= Date.parse(until); d += 86400000)
        dates.push(new Date(d).toISOString().slice(0, 10));
      const key = (advisorId: string, day: string) =>
        JSON.stringify([advisorId, day]);
      const attendanceByDay = new Map(
          attendance.map((a) => [key(a.advisorId, a.day), a]),
        ),
        absenceByDay = new Map(
          absences.map((a) => [key(a.advisorId, a.day), a]),
        );
      const personIds = new Set(people.map((p) => p.id));
      const historicalTotals = new Map<string, number>();
      const historyScope = financialContext(actor);
      if (
        tableId === "all" &&
        !filters.ownerProducts &&
        !filters.aliasId &&
        !filters.periodId &&
        (!historyScope ||
          historyScope.kind === "ADVISORS" ||
          historyScope.scope === "ALL")
      ) {
        const historical = await tx.metaHistoricalAdvisorSale.findMany({
          where: {
            advisorId: { in: [...personIds] },
            day: { gte: since, lte: until },
            ...(filters.country ? { country: filters.country } : {}),
          },
          select: { advisorId: true, day: true, sales: true },
        });
        for (const row of historical) {
          const k = key(row.advisorId, row.day);
          historicalTotals.set(k, (historicalTotals.get(k) ?? 0) + row.sales);
        }
      }

      const totals = new Map<
        string,
        Map<
          string,
          {
            sales: number | null;
            known: number;
            expected: number;
            na: number;
            partial: boolean;
          }
        >
      >();
      const financialRows: AdvisorFinancialRow[] = [];
      const breakdown: {
        tableId: string;
        tableName: string;
        aliasId: string;
        alias: string;
        country: string;
        advisorId: string;
        days: Record<
          string,
          { sales: number | null; na: boolean; partial: boolean }
        >;
      }[] = [];
      const assignmentHistory: {
        id: string;
        alias: string;
        country: string;
        tableName: string;
        effectiveAt: string;
        advisorId: string | null;
        previousAdvisorId: string | null;
        mode: string;
        cutoffSales: number | null;
      }[] = [];
      const activityStarts = new Map<string, string>();
      const inventoryAssignments = personal && filters.includeInventoryStatus && filters.advisorId
        ? await tx.metaInventoryAdvisor.findMany({
            where: { advisorId: filters.advisorId, item: { sheet: { archivedAt: null, kind: "INVENTORY" } } },
            select: { item: { select: { name: true, sheetId: true } } },
          })
        : [];
      const inventoryKeys = new Set(inventoryAssignments.map(({ item }) =>
        JSON.stringify([item.sheetId, categoryKey(item.name)])));
      const inventoryAliases = inventoryKeys.size
        ? await tx.metaAlias.findMany({
            where: { inventorySheetId: { in: [...new Set(inventoryAssignments.map(({ item }) => item.sheetId))] } },
            select: { id: true, name: true, inventorySheetId: true },
          })
        : [];
      const assignedInventoryAliases = new Set(inventoryAliases.filter((alias) =>
        inventoryKeys.has(JSON.stringify([alias.inventorySheetId, categoryKey(alias.name)]))
      ).map((alias) => alias.id));
      const reconcileAdvisor = personal && filters.advisorId && !filters.periodId
        ? filters.advisorId : null;
      const sourceAliases = reconcileAdvisor ? await tx.metaAlias.findMany({
        where: { tableId: { in: tables.map((table) => table.id) }, inventorySheet: { archivedAt: null, kind: "INVENTORY" } },
        select: { id: true, name: true, inventorySheetId: true },
      }) : [];
      const sourceGroups = new Map(sourceAliases.map((alias) =>
        [alias.id, [alias.inventorySheetId, categoryKey(alias.name)]]));
      const advisorSalesCopies = new Map<string, {
        day: string;
        rows: { advisorId: string | null; sales: number | null; blocked: boolean }[];
        target?: { sales: number | null; na: boolean; partial: boolean };
      }>();
      const portfolioAsOf = new Date();
      const scopedInventoryRows = new Map<string, {
        row: EffectivenessRow;
        current: boolean;
        baseDays: Set<string>;
      }>();
      for (const table of tables) {
        const sheet = managed
            ? await performanceEffectivenessSource(
                actor,
                table.id,
                since,
                until,
                tx,
              )
            : personal
              ? await advisorEffectivenessSource(
                  actor,
                  filters.advisorId!,
                  table.id,
                  since,
                  until,
                  tx,
                )
              : await effectiveness(actor, table.id, since, until, tx),
          names = new Map(sheet.table.aliases.map((a) => [a.id, a.name]));
        if (filters.ownerProducts) {
          for (const row of sheet.rows) {
            if (!row.country || (filters.aliasId && row.aliasId !== filters.aliasId) ||
                (filters.country && row.country !== filters.country)) continue;
            const { aliasId, country } = row;
            const key = JSON.stringify([table.id, aliasId, country]);
            scopedInventoryRows.set(key, {
              row,
              current: row.active || row.metaActive === true,
              baseDays: new Set(dates),
            });
            breakdown.push({
              tableId: table.id, tableName: table.name, aliasId,
              alias: names.get(aliasId) ?? "Inventario", country,
              advisorId: "all",
              days: Object.fromEntries(Object.entries(row.days).map(([day, cell]) => [
                day, { sales: cell.sales, na: cell.na.includes("sales"), partial: cell.partialMetrics.includes("sales") },
              ])),
            });
          }
          continue;
        }
        const assignments = await tx.metaAdvisorAssignment.findMany({
          where: { alias: { tableId: table.id } },
          orderBy: [
            { effectiveAt: "asc" },
            { createdAt: "asc" },
            { id: "asc" },
          ],
        });
        const assignmentsByRow = new Map<string, typeof assignments>();
        for (const change of assignments) {
          const key = JSON.stringify([change.aliasId, change.country]);
          const history = assignmentsByRow.get(key);
          if (history) history.push(change);
          else assignmentsByRow.set(key, [change]);
        }
        const registrations =
          !personal && !managed
            ? await recordedStarts(
                tx,
                sheet.rows
                  .filter(
                    (r) =>
                      (!filters.aliasId || r.aliasId === filters.aliasId) &&
                      (!filters.country || r.country === filters.country),
                  )
                  .map((r) => r.aliasId),
                limaDay(new Date()),
              )
            : new Map<string, string>();
        const approvals = await tx.metaAdvisorSalesApproval.findMany({
          where: {
            row: { alias: { tableId: table.id } },
            day: { gte: since, lte: until },
          },
          include: { row: { select: { aliasId: true, country: true } } },
        });
        for (const row of sheet.rows) {
          if (
            !row.country ||
            (filters.aliasId && row.aliasId !== filters.aliasId) ||
            (filters.country && row.country !== filters.country)
          )
            continue;
          contextRows.push(row);
          const changes = assignmentsByRow.get(JSON.stringify([row.aliasId, row.country])) ?? [];
          if (!personal && !managed) {
            const saved = registrations.get(
              JSON.stringify([row.aliasId, row.country]),
            );
            const ps = advisorAssignmentPeriods(
              row.advisorId,
              changes,
            ).reverse();
            for (let index = 0; index < ps.length; index++) {
              const p = ps[index],
                start =
                  index === 0 && saved
                    ? !p.since || saved < p.since
                      ? saved
                      : p.since
                    : (p.since ?? saved);
              if (
                start &&
                start <= limaDay(new Date()) &&
                (!activityStarts.has(p.advisorId) ||
                  start < activityStarts.get(p.advisorId)!)
              )
                activityStarts.set(p.advisorId, start);
            }
          }
          const financialRow: AdvisorFinancialRow = {
            ...row,
            changes,
            attributedSales: {},
          };
          if (!personal && !managed) financialRows.push(financialRow);
          if (filters.advisorId) estimateRows.push({ ...row, changes });
          if (filters.advisorId)
            for (const e of assignmentTimeline(changes))
              if (
                (e.advisorId === filters.advisorId ||
                  e.previousAdvisorId === filters.advisorId) &&
                limaDay(e.effectiveAt) <= until
              )
                assignmentHistory.push({
                  id: e.id,
                  alias: names.get(row.aliasId) ?? "Inventario",
                  country: row.country,
                  tableName: table.name,
                  effectiveAt: e.effectiveAt.toISOString(),
                  advisorId: e.advisorId,
                  previousAdvisorId: e.previousAdvisorId,
                  mode: e.mode,
                  cutoffSales: e.cutoffSales,
                });
          const dailyPeriod = !!filters.periodId?.startsWith("sales:");
          const period =
            filters.periodId && !dailyPeriod
              ? advisorAssignmentPeriods(row.advisorId, changes).find(
                  (p) => p.id === filters.periodId,
                )
              : null;
          if (filters.periodId) {
            if (dailyPeriod) {
              const saved = approvals.find(
                (a) =>
                  a.row.aliasId === row.aliasId &&
                  a.row.country === row.country &&
                  salesDayPeriodId(a.rowId, a.day, filters.advisorId!) ===
                    filters.periodId,
              );
              demand(
                saved &&
                  since === saved.day &&
                  until === saved.day &&
                  salesAllocationsSchema.safeParse(saved.allocations).success &&
                  salesAllocationsSchema
                    .parse(saved.allocations)
                    .some((a) => a.advisorId === filters.advisorId),
                "Registro diario no disponible para este asesor y fecha.",
                404,
              );
            } else {
              demand(
                period &&
                  period.from &&
                  period.since &&
                  period.advisorId === filters.advisorId,
                "Asignación no disponible o modificada.",
                409,
              );
              demand(
                since >= period.since && until <= period.through,
                "Las fechas están fuera de la asignación.",
              );
            }
          }
          const sources = new Map<string, (typeof breakdown)[number]>();
          for (const day of dates) {
            const c = row.days[day];
            const approval = approvals.find(
              (a) =>
                a.row.aliasId === row.aliasId &&
                a.row.country === row.country &&
                a.day === day,
            );
            const plan = advisorSalesPlan(
              row.advisorId,
              changes,
              day,
              c?.sales ?? null,
              !!c?.na.includes("sales"),
              approval,
            );
            const portions = period
              ? [
                  {
                    advisorId: period.advisorId,
                    ...assignmentPeriodSales(
                      row.advisorId,
                      changes,
                      period,
                      day,
                      c?.sales ?? null,
                      !!c?.na.includes("sales"),
                      approval,
                    ),
                  },
                ]
              : plan.portions;
            const sourceGroup = sourceGroups.get(row.aliasId);
            const copyKey = sourceGroup && JSON.stringify([...sourceGroup, row.country, day]);
            const copy = copyKey
              ? advisorSalesCopies.get(copyKey) ?? { day, rows: [] }
              : undefined;
            if (copy && copyKey) {
              for (const portion of portions) {
                if (!portion.advisorId && portion.sales === null && !portion.partial) continue;
                copy.rows.push({
                  advisorId: portion.advisorId,
                  sales: portion.sales,
                  blocked: portion.na || portion.partial || plan.status === "PENDING" ||
                    !!c?.partialMetrics.includes("sales"),
                });
              }
              advisorSalesCopies.set(copyKey, copy);
            }
            for (const portion of portions) {
              if (!portion.advisorId || !personIds.has(portion.advisorId))
                continue;
              if (filters.advisorId && portion.advisorId !== filters.advisorId)
                continue;
              (financialRow.attributedSales![day] ??= {})[portion.advisorId] =
                portion.na ? null : portion.sales;
              if (!totals.has(portion.advisorId))
                totals.set(portion.advisorId, new Map());
              const byDay = totals.get(portion.advisorId)!;
              const sum = byDay.get(day) ?? {
                sales: null,
                known: 0,
                expected: 0,
                na: 0,
                partial: false,
              };
              sum.expected++;
              if (portion.na) sum.na++;
              else if (portion.sales !== null) {
                sum.sales = (sum.sales ?? 0) + portion.sales;
                sum.known++;
              }
              sum.partial ||=
                portion.partial ||
                !!c?.partialMetrics.includes("sales") ||
                plan.status === "PENDING";
              byDay.set(day, sum);
              if (filters.advisorId) {
                if (!sources.has(portion.advisorId))
                  sources.set(portion.advisorId, {
                    tableId: table.id,
                    tableName: table.name,
                    aliasId: row.aliasId,
                    alias: names.get(row.aliasId) ?? "Inventario",
                    country: row.country,
                    advisorId: portion.advisorId,
                    days: {},
                  });
                sources.get(portion.advisorId)!.days[day] = {
                  sales: portion.sales,
                  na: portion.na,
                  partial:
                    portion.partial || !!c?.partialMetrics.includes("sales"),
                };
                if (copy && reconcileAdvisor === portion.advisorId && !copy.target)
                  copy.target = sources.get(portion.advisorId)!.days[day];
              }
            }
          }
          const advisorSource = filters.advisorId ? sources.get(filters.advisorId) : undefined;
          if (personal && filters.includeInventoryStatus && filters.advisorId) {
            const assigned = advisorAssignedAt(row.advisorId, changes, portfolioAsOf);
            const current = (assigned === filters.advisorId || assignedInventoryAliases.has(row.aliasId)) &&
              (row.active || row.metaActive === true);
            if (advisorSource || current) {
              scopedInventoryRows.set(
                JSON.stringify([table.id, row.aliasId, row.country]),
                { row, current, baseDays: new Set(Object.keys(advisorSource?.days ?? {})) },
              );
            }
            if (current && !advisorSource) {
              sources.set(filters.advisorId, {
                tableId: table.id,
                tableName: table.name,
                aliasId: row.aliasId,
                alias: names.get(row.aliasId) ?? "Inventario",
                country: row.country,
                advisorId: filters.advisorId,
                days: {},
              });
            }
          }
          breakdown.push(...sources.values());
        }
      }
      if (reconcileAdvisor) {
        const totalsForAdvisor = totals.get(reconcileAdvisor);
        for (const { day, rows, target } of advisorSalesCopies.values()) {
          if (!target) continue;
          const sales = salesForUnambiguousAssignment(reconcileAdvisor, rows);
          const total = totalsForAdvisor?.get(day);
          if (sales === null || !total) continue;
          target.sales = sales;
          total.sales = (total.sales ?? 0) + sales;
          total.known++;
          // Copies of the same diploma only represent one sale source for this day.
          const copies = rows.filter((row) => row.advisorId === reconcileAdvisor).length;
          total.expected -= Math.max(0, copies - 1);
        }
      }
      if (filters.periodId)
        demand(
          filters.aliasId &&
            filters.country &&
            filters.advisorId &&
            tableId !== "all" &&
            breakdown.length > 0,
          "Selecciona una asignación válida con hoja, inventario, país y asesor.",
          404,
        );
      const inventoryStatus: Record<string, {
        status: CacStatus;
        base: number | null;
        basePartial: boolean;
        campaignActive: boolean;
        current: boolean;
        lastStateChange: string | null;
        catalogKey: [string, string] | null;
        recordedSales: number | null;
        portfolioSalesPartial: boolean;
      }> = {};
      if (scopedInventoryRows.size) {
        const [aliases, rates] = await Promise.all([
          tx.metaAlias.findMany({
            where: { id: { in: [...new Set([...scopedInventoryRows.values()].map(({ row }) => row.aliasId))] } },
            select: { id: true, name: true, inventorySheet: { select: { id: true, kind: true, archivedAt: true, config: true } } },
          }),
          tx.metaFxDay.findMany({
            where: { day: { gte: since, lte: until } },
            select: { day: true, rates: true },
          }),
        ]);
        const catalogItems = await tx.metaInventoryItem.findMany({
          where: { sheetId: { in: [...new Set(aliases.flatMap(({ inventorySheet }) => inventorySheet ? [inventorySheet.id] : []))] } },
          select: { id: true, name: true, sheetId: true },
        });
        const catalogIds = new Map(catalogItems.map(({ id, sheetId, name }) =>
          [JSON.stringify([sheetId, categoryKey(name)]), id]));
        const rules = new Map(aliases.flatMap(({ id, name, inventorySheet }) => {
          if (inventorySheet?.kind !== "INVENTORY" || inventorySheet.archivedAt) return [];
          const config = inventorySheet.config as { inventoryActivation?: { cacRules?: unknown } } | null;
          return [[id, {
            limits: readCacRules(config?.inventoryActivation?.cacRules),
            catalogKey: [inventorySheet.id, catalogIds.get(JSON.stringify([inventorySheet.id, categoryKey(name)])) ?? id] as [string, string],
          }] as const];
        }));
        const portfolioByProduct = new Map<string, { day: string; sales: number | null; partial: boolean }[]>();
        if (filters.ownerProducts) {
          for (const { row } of scopedInventoryRows.values()) {
            const policy = rules.get(row.aliasId);
            if (!policy) continue;
            const id = JSON.stringify([...policy.catalogKey, row.country]);
            const entries = portfolioByProduct.get(id) ?? [];
            for (const [day, cell] of Object.entries(row.days)) {
              if (cell.sales !== null && !cell.na.includes("sales")) {
                entries.push({ day, sales: cell.sales, partial: cell.partialMetrics.includes("sales") });
              }
            }
            portfolioByProduct.set(id, entries);
          }
        }
        const fx = new Map(rates.map((day) => [day.day, day.rates as FxRates]));
        for (const [key, { row, current, baseDays }] of scopedInventoryRows) {
          const policy = rules.get(row.aliasId);
          if (!policy) continue;
          const input = { row, rates: fx, rules: policy.limits, baseDays };
          const evaluationRange = filters.inventoryPeriods?.evaluation ?? { since, until };
          const baseRange = filters.inventoryPeriods?.base ?? evaluationRange;
          const evaluation = inventoryCacSummary({ ...input, ...evaluationRange });
          const base = baseRange.since === evaluationRange.since && baseRange.until === evaluationRange.until
            ? evaluation
            : inventoryCacSummary({ ...input, ...baseRange });
          const recordedSales = actor.role === "OWNER"
            ? Object.entries(row.days).reduce<number | null>((total, [day, cell]) =>
                day >= baseRange.since && day <= baseRange.until && cell.sales !== null && !cell.na.includes("sales")
                  ? (total ?? 0) + cell.sales
                  : total, null)
            : null;
          const portfolio = filters.ownerProducts
            ? reconcilePortfolioSales(portfolioByProduct.get(JSON.stringify([...policy.catalogKey, row.country])) ?? [], baseRange.since, baseRange.until)
            : null;
          inventoryStatus[key] = {
            recordedSales: portfolio ? portfolio.total : recordedSales,
            portfolioSalesPartial: portfolio?.partial ?? false,
            status: evaluation.meta.assessment.status,
            base: base.metaBase,
            basePartial: base.metaBasePartial,
            campaignActive: row.metaActive === true,
            current,
            lastStateChange: row.lastStateChange,
            catalogKey: policy.catalogKey,
          };
        }
      }
      const financialRates = !personal && !managed && financialRows.some(r=>r.currency && r.currency!=="PEN") ? await tx.metaFxDay.findMany({where:{day:{gte:since,lte:until}},select:{day:true,rates:true}}) : [];
      const financial = advisorFinancialMetrics(
        financialRows,
        dates,
        personIds,
        new Date(),
        new Map(financialRates.map(d=>[d.day,d.rates as import("./exchange-rates").FxRates])),
      );
      return {
        tableId,
        since,
        until,
        aliasId: filters.aliasId ?? "",
        country: filters.country ?? "",
        breakdown,
        inventoryStatus,
        manualBaseBreakdown,
        advisorBaseBreakdown,
        assignmentHistory,
        baseContext: inventoryBaseContext(contextRows, dates),
        assignedBaseEstimate: filters.advisorId
          ? advisorBaseEstimate(estimateRows, dates, filters.advisorId)
          : undefined,
        performanceMetaBase: personal && filters.advisorId
          ? advisorBaseEstimate(estimateRows, dates, filters.advisorId, new Date(), true).days
          : undefined,
        advisorOrderRevision: advisorList ? advisorOrderRevision(advisorList.config, people) : undefined,
        rows: orderedAdvisors(people, advisorList?.config).map(({ targets, ...p }) => ({
          ...p,
          ...(targets ? { salesTargets: targets } : {}),
          employmentActive: advisorEmploymentActive(advisorList?.config, p.id),
          ...(!personal && !managed
            ? { activeSince: activityStarts.get(p.id) ?? null }
            : {}),
          days: Object.fromEntries(
            dates.map((day) => {
              const att = attendanceByDay.get(key(p.id, day)),
                sum = totals.get(p.id)?.get(day),
                absence = absenceSummary(absenceByDay.get(key(p.id, day)));
              return [
                day,
                {
                  ...(!personal && !managed
                    ? { financial: financial.get(p.id)?.[day] }
                    : {}),
                  manualBase:
                    manualBaseByPersonDay.get(JSON.stringify([p.id, day])) ??
                    null,
                  advisorBase:
                    advisorBaseByPersonDay.get(JSON.stringify([p.id, day])) ??
                    null,
                  base: null,
                  basePartial: false,
                  baseTimeUnavailable: false,
                  status: att?.status ?? null,
                  revision: att?.revision ?? 0,
                  sales:
                    historicalTotals.get(key(p.id, day)) ?? sum?.sales ?? null,
                  historicalSales: historicalTotals.has(key(p.id, day)),
                  partial:
                    !historicalTotals.has(key(p.id, day)) &&
                    !!sum &&
                    (sum.partial ||
                      (sum.known > 0 && sum.known + sum.na < sum.expected)),
                  na:
                    !historicalTotals.has(key(p.id, day)) &&
                    !!sum &&
                    sum.na === sum.expected,
                  absence,
                },
              ];
            }),
          ),
        })),
      };
    },
    { isolationLevel: "RepeatableRead", timeout: 60000 },
  );
}
