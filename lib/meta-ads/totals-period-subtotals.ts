import { mergeTotalValues, type TotalValue } from "./effectiveness-total-values";
import { totalDetailSummary, totalDetailValue, automaticTotalColumns, type TotalColumn, type TotalDay, type TotalSheet } from "./totals-detail";

type Block = { key: string; country: string; currency: string; table: TotalSheet };
const metrics = ["sales", "base", "spend"] as const;
/** Match the daily grid: automatic B/G never include manual overrides. */
function cellValue(day: TotalDay | undefined, column: TotalColumn, mode: "manual" | "automatic") {
  return mode === "automatic" && (column.key === "base" || column.key === "spend")
    ? day?.metaSums?.[column.key] ?? totalDetailValue(undefined, column)
    : totalDetailValue(day, column);
}

/** Read-only summaries of the full filtered period, independent of date pagination.
 * Country blocks retain their currency; the overall spend uses each day's rate. */
export function totalsPeriodSubtotals(
  blocks: readonly Block[],
  days: readonly string[],
  columns: readonly TotalColumn[],
  mode: "manual" | "automatic",
  currency: string,
) {
  const groups = blocks.map(block => ({
    block,
    group: block.table.groups.find(g => g.country === block.country && g.currency === block.currency),
  }));
  const byBlock = new Map(groups.map(({block,group}) => [
    block.key,
    new Map(columns.map(column => [column.key, totalDetailSummary(days.map(day => cellValue(group?.days[day], column, mode)))])),
  ]));
  const totals = mode === "automatic" ? metrics.map(key => mergeTotalValues(
    groups.flatMap(({block,group}) => days.map(day => {
      const cell = group?.days[day];
      return {
        total: cellValue(cell, automaticTotalColumns.find(column => column.key === key)!, "automatic"),
        rate: key !== "spend" || block.currency === currency ? 1 : cell?.penRate ?? null,
      };
    })),
  )) : [] as TotalValue[];
  return { byBlock, totals };
}
