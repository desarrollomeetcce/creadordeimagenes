import { performanceRatio } from "./performance-metrics";
import type { AdvisorDayData, AdvisorPerson } from "../../app/components/advisor-types";

export function advisorDailySalesTarget(person: AdvisorPerson, showMeta: boolean) {
  return person.salesTargets?.find(({ basis }) => basis === (showMeta ? "B" : "BC"))?.salesTarget ?? null;
}

export function advisorSheetTotals(
  people: readonly AdvisorPerson[],
  days: readonly string[],
  showMeta: boolean,
) {
  const totals = {
    present: 0,
    absent: 0,
    absenceHours: null as number | null,
    pendingAbsence: 0,
    sales: null as number | null,
    base: null as number | null,
    dailySalesTarget: null as number | null,
    salesPartial: false,
    basePartial: false,
    targetCount: 0,
  };
  const spend = new Map<string, number>();
  let missingSales = false;
  let missingBase = false;
  const add = (total: number | null, value: number | null | undefined) =>
    value == null ? total : (total ?? 0) + value;
  for (const person of people) {
    const target = advisorDailySalesTarget(person, showMeta);
    if (target != null) {
      totals.dailySalesTarget = add(totals.dailySalesTarget, target);
      totals.targetCount++;
    }
    for (const day of days) {
      const cell: AdvisorDayData | undefined = person.days[day];
      if (!cell) continue;
      if (cell.status === "PRESENT") totals.present++;
      if (cell.status === "ABSENT") totals.absent++;
      totals.absenceHours = add(totals.absenceHours, cell.absence.hours);
      totals.pendingAbsence += cell.absence.pending;
      const financial = cell.financial;
      const base = showMeta ? financial?.base : cell.advisorBase;
      const sales = cell.na ? null : cell.sales;
      totals.base = add(totals.base, base);
      totals.sales = add(totals.sales, sales);
      totals.salesPartial ||= !cell.na && cell.partial;
      totals.basePartial ||= !!(showMeta && (financial?.metaPartial || financial?.assignmentPartial));
      missingSales ||= sales === null && (base != null || !!(showMeta && financial?.hasMetaSource));
      missingBase ||= sales !== null && base == null;
      if (showMeta) {
        for (const part of financial?.currencies ?? []) {
          if (part.spend !== null)
            spend.set(part.currency, (spend.get(part.currency) ?? 0) + part.spend);
        }
      }
    }
  }
  return {
    ...totals,
    salesPartial: totals.salesPartial || missingSales,
    effectiveness: performanceRatio(totals.sales, totals.base, 1),
    effectivenessPartial: totals.basePartial || totals.salesPartial || missingSales || missingBase,
    spend: [...spend].map(([currency, amount]) => ({ currency, amount })),
  };
}
