import type { TotalValue } from "./effectiveness-total-values";
import type { SheetMetric } from "./period-summary";
export const formatTotalDetail = (v: TotalValue) =>
  v.pending
    ? "Sin tasa"
    : v.value === null
      ? v.na
        ? "N.A."
        : "—"
      : v.value.toLocaleString("es-PE", { maximumFractionDigits: 2 }) +
        (v.partial ? " *" : "");
export type ManualTotalMetric =
  "baseManual" | "advisorBase" | "totalSpend" | "fixedCost";
export type TotalDay = {
  penRate?: number | null;
  dailyStatistics?: Record<"manual" | "automatic", import("./total-daily-statistics").TotalDailyStatistics>;
  metaSums?: Partial<Record<"base" | "spend", TotalValue>>;
  historicalSales?: boolean;
  sharedManualBase?: boolean;
  sums: Record<SheetMetric, TotalValue>;
  manual: Partial<Record<ManualTotalMetric, number | "NA">>;
  revision: number;
};
export type TotalSheet = {
  sourceCountries?: string[];
  dailyCacRules?: import("./inventory-cac-policy").CacRules;
  tableId: string;
  name: string;
  missingFxDays: string[];
  groups: {
    country: string;
    currency: string;
    hasData?: boolean;
    unassignedCurrencyRows?: number;
    days: Record<string, TotalDay>;
  }[];
};
export const manualTotalColumns = [
  { key: "sales", label: "V", name: "Ventas", sum: true },
  { key: "budget", label: "P", name: "Presupuesto", sum: true },
  {
    key: "advisorBase",
    label: "BC",
    name: "Base por contactar",
    sum: false,
  },
  { key: "baseManual", label: "BM", name: "Base manual", sum: false },
  { key: "totalSpend", label: "GM", name: "Gasto manual", sum: false },
  { key: "fixedCost", label: "CF", name: "Costos fijos", sum: false },
] as const;
export const automaticTotalColumns = [
  { key: "sales", label: "V", name: "Ventas", sum: true },
  { key: "base", label: "B", name: "Base", sum: true },
  {
    key: "advisorBase",
    label: "BC",
    name: "Base por contactar",
    sum: false,
  },
  { key: "spend", label: "G", name: "Gasto", sum: true },
  { key: "fixedCost", label: "CF", name: "Costos fijos", sum: true },
] as const;
export type TotalColumn =
  (typeof manualTotalColumns)[number] | (typeof automaticTotalColumns)[number];
export function totalDetailValue(
  day: TotalDay | undefined,
  column: TotalColumn,
): TotalValue {
  if (column.sum)
    return (
      day?.sums[column.key as SheetMetric] ?? {
        value: null,
        known: 0,
        expected: 1,
        na: 0,
        pending: false,
        partial: true,
      }
    );
  const value = day?.manual[column.key as ManualTotalMetric];
  return {
    value: typeof value === "number" ? value : null,
    known: typeof value === "number" ? 1 : 0,
    expected: 1,
    na: value === "NA" ? 1 : 0,
    pending: false,
    partial: value === undefined,
  };
}
export function totalDetailSummary(values: TotalValue[]): TotalValue {
  const known = values.filter((v) => v.value !== null),
    pending = values.some((v) => v.pending);
  return {
    value:
      known.length && !pending
        ? known.reduce((sum, v) => sum + v.value!, 0)
        : null,
    known: known.length,
    expected: values.length,
    na: values.filter((v) => v.na > 0 && v.value === null).length,
    pending,
    partial: values.some((v) => v.partial || (!v.na && v.value === null)),
  };
}
