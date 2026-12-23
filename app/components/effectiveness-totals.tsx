"use client";
import { totalDailyStatistics } from "../../lib/meta-ads/total-daily-statistics";
import { totalsPeriodSubtotals } from "../../lib/meta-ads/totals-period-subtotals";
import { CacStateBadge } from "./cac-state-badge";
import { useSheetTextFit } from "./use-sheet-text-fit";
import { subscribeAdvisorSalesChanged } from "./advisor-sales-events";
import { useSheetWidths } from "./use-sheet-widths";
import { TotalsBlockRemoval } from "./totals-block-removal";
import { TotalsCountrySync } from "./totals-country-sync";
import { totalCountrySources, bindTotalCountrySource } from "../../lib/meta-ads/total-country-sources";
import { totalSourceBlocks, totalGroupHasData } from "../../lib/meta-ads/total-source-blocks";
import { useSheetHeights } from "./use-sheet-heights";
import { SheetColumnResizer } from "./sheet-column-resizer";
import { SheetSizedRow } from "./sheet-sized-row";

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useWorkbookPreference } from "./use-workbook-preference";
import { financialRequest as api } from "./financial-request";
import { MetaDateRange } from "./meta-date-range";
import { SheetMultiFilter } from "./sheet-multi-filter";
import { SheetSearchSelect } from "./sheet-search-select";
import { EffectivenessCell } from "./effectiveness-cell";
import { countryName, countryOptions } from "../../lib/meta-ads/countries";
import { currencyCodes } from "../../lib/meta-ads/currency-codes";
import {
  mergeTotalValues,
  type TotalValue,
} from "../../lib/meta-ads/effectiveness-total-values";
import type { SheetMetric } from "../../lib/meta-ads/period-summary";
import {
  formatTotalDetail,
  type ManualTotalMetric as ManualMetric,
  type TotalDay as Day,
  type TotalSheet,
} from "../../lib/meta-ads/totals-detail";
import { readTotalsRange } from "./workbook-range-request";
import {
  FinancialTableWindow,
  type FinancialTableWindowMode,
} from "./financial-table-window";
import {
  SheetHorizontalNavigation,
  horizontalSheetKey,
} from "./sheet-horizontal-navigation";
import { previousMonthStart } from "../../lib/meta-ads/report-day-pages";
import { useReportDayPages } from "./report-day-pages";
import { ManualBaseEditor } from "./manual-base-editor";
import {
  TotalsColumnPalette,
  useTotalsColumnTools,
  useTotalsParameters,
  TotalsParameters,
} from "./totals-column-tools";
import { SheetDataFillBadge } from "./sheet-data-fill-badge";
import {
  fillNextDay,
  sheetDataFillLabels,
} from "../../lib/meta-ads/sheet-data-fill";
import { totalViewColumns } from "../../lib/meta-ads/total-detail-views";
import { TotalsDetail } from "./totals-detail";
const names = new Intl.DisplayNames(["es"], { type: "currency" });
const dailyTotalColumns = [
  { key: "sales", label: "V Σ", name: "Ventas", width: 76 },
  { key: "base", label: "B Σ", name: "Base", width: 76 },
  { key: "spend", label: "G Σ", name: "Gasto", width: 108 },
] as const;
export function EffectivenessTotals({
  tables,
  listId = "default-totals",
  initialTableId,
  initialSelected,
  sheetTabs,
  toolbarActions,
}: {
  listId?: string;
  sheetTabs: ReactNode;
  toolbarActions?: ReactNode;
  tables: { id: string; name: string }[];
  initialTableId: string;
  initialSelected?: string[] | null;
}) {
  const numbersTable = useRef<HTMLTableElement>(null);
  const horizontalScroll = useRef<HTMLDivElement>(null),
    windowControls = useRef<{
      changeMode: (mode: FinancialTableWindowMode) => void;
    }>(null);
  const [windowMode, setWindowMode] =
    useState<FinancialTableWindowMode>("inline");
  const [dayCount, setDayCount] = useWorkbookPreference<string>(
    listId,
    "daysPerPage",
    "62",
  );
  const pageSize = ["31", "62", "93", "183", "366"].includes(dayCount)
    ? Number(dayCount)
    : 62;
  useSheetTextFit(
    numbersTable,
    "td[data-metric].sheet-derived, td[data-metric] input.sheet-cell, td[data-metric] .manual-base-cell",
  );
  const { widths, resize, warning } = useSheetWidths("totals:" + listId),
    rowsLayout = useSheetHeights("totals:" + listId);
  const handle = (key: string, label: string, resetWidth?: number) => (
    <SheetColumnResizer
      label={label}
      onResize={(v) => resize(key, v)}
      onReset={() => resize(key, resetWidth)}
    />
  );
  const today = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Lima",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
  const [periodSince, setSince] = useWorkbookPreference<string>(
      listId,
      "since",
      previousMonthStart(today),
    ),
    [periodUntil, setUntil] = useWorkbookPreference<string>(
      listId,
      "until",
      today,
    );
  const since = periodSince,
    until = periodUntil;
  const [mode, setMode] = useState<"manual" | "automatic">("automatic");
  useEffect(() => setMode("automatic"), [listId]);
  const [selected, setSelected] = useWorkbookPreference<string[] | null>(
    listId,
    "selected",
    initialSelected !== undefined
      ? initialSelected
      : listId === "default-totals" && initialTableId
        ? [initialTableId]
        : [],
  );
  const [country, setCountry] = useWorkbookPreference<string>(
      listId,
      "country",
      "",
    ),
    [currency, setCurrency] = useWorkbookPreference<string>(
      listId,
      "currency",
      "",
    ),
    [data, setData] = useState<TotalSheet[]>([]),
    [message, setMessage] = useState(""),
    [loading, setLoading] = useState(false),
    [reload, setReload] = useState(0);
  const [hiddenBlocks, setHiddenBlocks] = useWorkbookPreference<string[]>(listId, "hiddenCountryBlocks", []);
  const [removeBlock, setRemoveBlock] = useState<{key:string;country:string;currency:string;source:string} | null>(null);
  const [countryBindings, setCountryBindings] = useWorkbookPreference<string[]>(listId, "countrySources", []);
  const [countrySync, setCountrySync] = useState<{ country: string; tableId: string; context: string } | null>(null);
  const synchronizing = useRef(false);
  const [detailOpen, setDetailOpen] = useState(false);
  const [detailSelection, setDetailSelection] = useState<
    { blockKey: string; day: string } | undefined
  >();
  const [baseEditor, setBaseEditor] = useState<{
    metric: "BM" | "BA";
    tableId: string;
    country: string;
    currency: string;
    day: string;
  } | null>(null);
  const seq = useRef(0),
    queues = useRef(new Map<string, Promise<void>>()),
    versions = useRef(new Map<string, number>());
  const ids = [...new Set(
    selected === null
      ? tables.map((t) => t.id)
      : selected.filter((id) => tables.some((t) => t.id === id))
  )].join(",");
  const bindingsRef = useRef(countryBindings);
  bindingsRef.current = countryBindings;
  const sourceCountries = (tableId: string, bindings = bindingsRef.current) => [...totalCountrySources(bindings)].filter(([,id]) => id === tableId).map(([code]) => code || "__none").join(",");
  const context = JSON.stringify([listId, ids, since, until]);
  const requestedContext = useRef("");
  const activeContext = useRef(context);
  activeContext.current = context;
  useEffect(() => {
    let active = true,
      inFlight = false;
    const load = async () => {
      if (inFlight || synchronizing.current) return;
      inFlight = true;
      const version = ++seq.current;
      setLoading(true);
      try {
        const list = ids ? ids.split(",") : [],
          next: TotalSheet[] = [];
        for (let i = 0; i < list.length; i += 4)
          next.push(
            ...(await Promise.all(
              list
                .slice(i, i + 4)
                .map((tableId) =>
                  readTotalsRange(
                    { sheetId: listId, tableId, since, until, sourceCountries: sourceCountries(tableId) },
                    () => active && version === seq.current,
                  ),
                ),
            )),
          );
        if (active && version === seq.current) {
          setData(next);
          setMessage("");
        }
      } catch (e) {
        if (active && version === seq.current)
          setMessage(
            e instanceof Error
              ? e.message
              : "No se pudieron cargar los totales.",
          );
      } finally {
        inFlight = false;
        if (active && version === seq.current) setLoading(false);
      }
    };
    // Reload the same cells in place; only a different source/range starts an empty view.
    if (requestedContext.current !== context) {
      requestedContext.current = context;
      setData([]);
    }
    void load();
    const timer = setInterval(() => {
      if (!document.hidden) void load();
    }, 30000);
    const unsubscribe = subscribeAdvisorSalesChanged(() => void load());
    return () => {
      active = false;
      clearInterval(timer);
      unsubscribe();
    };
  }, [listId, ids, since, until, reload]);
  const days = useMemo(() => {
    const result: string[] = [];
    for (let d = Date.parse(since); d <= Date.parse(until); d += 86400000)
      result.push(new Date(d).toISOString().slice(0, 10));
    return result;
  }, [since, until]);
  const { visibleDays, navigation } = useReportDayPages(days, pageSize);
  const blocks = useMemo(
    () => {
      const sources = totalCountrySources(countryBindings);
      const available = new Set(data.map(t => t.tableId));
      for (const [code,id] of sources) if (!available.has(id)) sources.delete(code);
      return totalSourceBlocks(data, country, currency, sources).filter(b => !hiddenBlocks.includes(b.key));
    },
    [data, country, currency, countryBindings, hiddenBlocks],
  );
  const statisticCurrencyFormats = useMemo(
    () =>
      new Map(
        [...new Set(blocks.map((b) => b.currency).filter(Boolean))].map(
          (code) => [
            code,
            new Intl.NumberFormat("es-PE", {
              style: "currency",
              currency: code,
              maximumFractionDigits: 2,
            }),
          ],
        ),
      ),
    [blocks],
  );
  const repeatedSources = useMemo(() => {
    const groups = new Map<string, { country: string; currency: string; sources: Map<string, string> }>();
    for (const block of blocks) {
      const key = JSON.stringify([block.country,block.currency]);
      if (!groups.has(key)) groups.set(key,{ country:block.country,currency:block.currency,sources:new Map() });
      groups.get(key)!.sources.set(block.table.tableId, block.table.name);
    }
    return [...groups.values()].filter(group => group.sources.size > 1);
  }, [blocks]);
  const effectiveMode = mode;
  const showDailyTotals = mode === "automatic" && blocks.length > 0;
  const totalCurrency = currency || "PEN";
  const dailyTotals = useMemo(() => {
    if (!showDailyTotals) return null;
    const groups = blocks.flatMap((block) =>
      block.table.groups.filter(
        (group) =>
          group.country === block.country && group.currency === block.currency,
      ),
    );
    return new Map(
      visibleDays.map((day) => [
        day,
        dailyTotalColumns.map(({ key }) =>
          mergeTotalValues(
            groups.map((group) => {
              const cell = group.days[day];
              return {
                total:
                  key === "sales" ? cell?.sums.sales : cell?.metaSums?.[key],
                rate:
                  key !== "spend" || group.currency === totalCurrency
                    ? 1
                    : (cell?.penRate ?? null),
              };
            }),
          ),
        ),
      ]),
    );
  }, [blocks, showDailyTotals, totalCurrency, visibleDays]);
  const parameters = useTotalsParameters(listId, mode);
  const columnTools = useTotalsColumnTools(
    listId,
    effectiveMode,
    totalViewColumns(effectiveMode, parameters.enabled[mode]),
  );
  const columns = columnTools.columns;
  const periodSubtotals = useMemo(
    () => totalsPeriodSubtotals(blocks, days, columns, mode, totalCurrency),
    [blocks, days, columns, mode, totalCurrency],
  );
  const statisticsColumns = [
    {
      key: "effectiveness",
      label: mode === "automatic" ? "Efectividad Meta" : "Efectividad manual",
      formula: mode === "automatic" ? "V / B × 100" : "V / BM × 100",
      width: 122,
    },
    {
      key: "cac",
      label: mode === "automatic" ? "CAC Meta" : "CAC manual",
      formula: mode === "automatic" ? "G Meta / V" : "GM / V",
      width: 112,
    },
    {
      key: "status",
      label: "Estado del día",
      formula: "Total del país · CAC en S/",
      width: 140,
    },
  ] as const;

  const layoutColumns = [
    { key: "date", width: 100 },
    ...(showDailyTotals
      ? dailyTotalColumns.map(({ key, width }) => ({
          key: "daily-total:" + key,
          width,
        }))
      : []),
    ...blocks.flatMap((block) => [
      { key: block.key + ":country", width: widths.country ?? 66 },
      { key: block.key + ":currency", width: widths.currency ?? 66 },
      ...columns.map((m) => ({
        key: block.key + ":" + m.key,
        width: widths[block.table.tableId + ":" + m.key] ?? 76,
      })),
      ...statisticsColumns.map((m) => ({
        key: block.key + ":statistics:" + m.key,
        width: m.width,
      })),
    ]),
  ];
  const save = (
    t: TotalSheet,
    g: { country: string; currency: string },
    day: string,
    cell: Day | undefined,
    metric: ManualMetric,
    text: string,
  ) => {
    const value =
      text.trim() === ""
        ? null
        : /^n\.?a\.?$/i.test(text.trim())
          ? "NA"
          : Number(text);
    if (
      typeof value === "number" &&
      (!Number.isFinite(value) ||
        value < 0 ||
        value > 1e9 ||
        (metric === "baseManual" && (!Number.isInteger(value) || value > 1e8)))
    )
      return Promise.reject(
        Error("Escribe un número no negativo válido o N.A."),
      );
    const key = JSON.stringify([t.tableId, g.country, g.currency, day]);
    const job = (queues.current.get(key) ?? Promise.resolve())
      .catch(() => {})
      .then(async () => {
        const result = await api("meta-ads/effectiveness/totals", "PATCH", {
          sheetId: listId,
          tableId: t.tableId,
          ...g,
          day,
          metric,
          value,
          revision: Math.max(
            cell?.revision ?? 0,
            versions.current.get(key) ?? 0,
          ),
        });
        versions.current.set(key, result.revision);
        if (activeContext.current !== context) return;
        seq.current++;
        setLoading(false);
        setMessage("");
        // Patch the saved field only: preserve pending drafts and avoid remounting the sheet.
        setData((old) =>
          old.map((sheet) =>
            sheet.tableId !== t.tableId
              ? sheet
              : {
                  ...sheet,
                  groups: (sheet.groups.some(
                    (x) => x.country === g.country && x.currency === g.currency,
                  )
                    ? sheet.groups
                    : [...sheet.groups, { ...g, days: {} }]
                  ).map((group) =>
                    group.country !== g.country || group.currency !== g.currency
                      ? group
                      : {
                          ...group,
                          days: {
                            ...group.days,
                            [day]: {
                              ...group.days[day],
                              revision: result.revision,
                              manual: {
                                ...group.days[day]?.manual,
                                [metric]: value ?? undefined,
                              },
                            },
                          },
                        },
                  ),
                },
          ),
        );
      });
    queues.current.set(key, job);
    return job.finally(() => {
      if (queues.current.get(key) === job) queues.current.delete(key);
    });
  };
  const datePicker = (
    <MetaDateRange
      activityTableIds={data.map((t) => t.tableId)}
      maxDays={3660}
      from={since}
      to={until}
      onChange={(a, b) => {
        if (
          !a ||
          !b ||
          a > b ||
          (Date.parse(b) - Date.parse(a)) / 86400000 >= 3660
        ) {
          setMessage("Elige un período válido de hasta diez años.");
          return;
        }
        setSince(a);
        setUntil(b);
      }}
    />
  );
  const rowPicker = (
    <label>
      Filas
      <select
        aria-label="Fechas por página"
        value={String(pageSize)}
        onChange={(e) => setDayCount(e.target.value)}
      >
        {[31, 62, 93, 183, 366].map((n) => (
          <option key={n} value={n}>
            {n} fechas
          </option>
        ))}
      </select>
    </label>
  );
  const expandedToolbar = (
    <div className="financial-table-window-toolbar row">
      <strong>Por totales de día</strong>
      <button
        type="button"
        aria-pressed={mode === "automatic"}
        onClick={() => {
          setMode("automatic");
        }}
      >
        Total automático
      </button>
      <button
        type="button"
        aria-pressed={mode === "manual"}
        onClick={() => {
          setMode("manual");
        }}
      >
        Total manual
      </button>
      {datePicker}
      {rowPicker}
      <button
        type="button"
        onClick={() => {
          if (since > today) setSince(previousMonthStart(today));
          setUntil(today);
        }}
      >
        Hasta hoy
      </button>
    </div>
  );
  return (
    <section
      className="effectiveness sheet-view financial-sheet-view financial-totals-view"
      aria-label="Totales de efectividad"
      aria-busy={loading}
      onKeyDown={(e) => horizontalSheetKey(e, horizontalScroll.current)}
    >
      <div className="sheet-toolbar sheet-totals-toolbar">
        <div className="row sheet-view-buttons" aria-label="Vista de totales">
          <button
            aria-pressed={mode === "automatic"}
            className={
              "sheet-mode-automatic" + (mode === "automatic" ? " primary" : "")
            }
            onClick={() => {
              setMode("automatic");
            }}
          >
            Total automático
          </button>
          <button
            aria-pressed={mode === "manual"}
            className={
              "sheet-mode-manual" + (mode === "manual" ? " primary" : "")
            }
            onClick={() => {
              setMode("manual");
            }}
          >
            Total manual
          </button>
          {toolbarActions}
          <TotalsParameters parameters={parameters} />
        </div>
        <div
          className="row sheet-totals-filters"
          aria-label="Fecha y filtros de totales"
        >
          {datePicker}
          {rowPicker}
          <button
            type="button"
            disabled={!data.length}
            onClick={() => windowControls.current?.changeMode("maximized")}
            aria-label="Maximizar toda la tabla"
          >
            ⛶ Maximizar tabla
          </button>
          <button
            type="button"
            onClick={() => {
              if (since > today) setSince(previousMonthStart(today));
              setUntil(today);
            }}
          >
            Hasta hoy
          </button>
          <SheetMultiFilter
            label="Hojas de origen"
            value={selected}
            onChange={setSelected}
            options={tables.map((t) => ({ value: t.id, label: t.name }))}
          />
          {!data.length &&
            selected !== null &&
            tables.some((t) => !selected.includes(t.id)) && (
              <SheetSearchSelect
                label="Agregar hoja a Totales"
                className="sheet-add-source"
                value=""
                placeholder="+ Agregar hoja"
                options={tables
                  .filter((t) => !selected.includes(t.id))
                  .map((t) => ({ value: t.id, label: t.name }))}
                onSelect={(id) =>
                  setSelected((old) =>
                    old === null ? null : [...new Set([...old, id])],
                  )
                }
              />
            )}
          <label>
            País
            <SheetSearchSelect
              label="País de totales"
              placeholder="Todos"
              value={country}
              options={[
                { value: "", label: "Todos" },
                { value: "__none", label: "Sin país" },
                ...countryOptions.map((c) => ({
                  value: c.code,
                  label: c.code + " · " + c.name,
                })),
              ]}
              onSelect={setCountry}
            />
          </label>
          <label>
            Moneda
            <SheetSearchSelect
              label="Moneda de totales"
              placeholder="Todas"
              value={currency}
              options={[
                { value: "", label: "Todas" },
                ...currencyCodes.map((c) => ({
                  value: c,
                  label: c + " · " + names.of(c),
                })),
              ]}
              onSelect={setCurrency}
            />
          </label>
          <button
            type="button"
            onClick={() => {
              setDetailSelection(undefined);
              setDetailOpen(true);
            }}
          >
            Ver detalle
          </button>
          <TotalsColumnPalette tools={columnTools} />
          {!!hiddenBlocks.length && <button type="button" onClick={() => setHiddenBlocks([])} title="Recuperar en esta vista todos los bloques quitados">Restaurar bloques ({hiddenBlocks.length})</button>}
          <button disabled={loading} onClick={() => setReload((v) => v + 1)}>
            Actualizar totales
          </button>
        </div>
      </div>
      {removeBlock && <TotalsBlockRemoval country={removeBlock.country} currency={removeBlock.currency} source={removeBlock.source}
        onClose={() => setRemoveBlock(null)} onRemove={() => { setHiddenBlocks(old => [...new Set([...old, removeBlock.key])]); setRemoveBlock(null); }} />}
      {countrySync?.context === context && <TotalsCountrySync
        key={context + countrySync.country + countrySync.tableId}
        country={countrySync.country} tableId={countrySync.tableId} tables={tables}
        onClose={() => setCountrySync(null)}
        onReset={() => { setCountryBindings(old => bindTotalCountrySource(old, countrySync.country, null)); setReload(v => v + 1); setCountrySync(null); }}
        onSync={async tableId => {
          if (synchronizing.current || activeContext.current !== context) throw Error("La hoja o el período cambió. Abre nuevamente Sincronizar.");
          synchronizing.current = true;
          // Invalidate a previous full refresh; wait for local cell saves before reading.
          ++seq.current;
          setLoading(false);
          try {
            await Promise.all([...queues.current.values()]);
            const version = ++seq.current;
            const nextBindings = bindTotalCountrySource(countryBindings, countrySync.country, tableId);
            const fresh = await readTotalsRange({sheetId:listId, tableId, since, until, sourceCountries: sourceCountries(tableId, nextBindings)}, () => activeContext.current === context && version === seq.current);
            if (activeContext.current !== context || version !== seq.current) throw Error("La consulta cambió. Vuelve a sincronizar.");
            if (!fresh.groups.some(g => g.country === countrySync.country && totalGroupHasData(g))) throw Error("Esta hoja no contiene registros de " + countryName(countrySync.country) + ". Elige la hoja correcta.");
            setData(old => old.some(t => t.tableId === tableId) ? old.map(t => t.tableId === tableId ? fresh : t) : [...old, fresh]);
            setCountryBindings(old => bindTotalCountrySource(old, countrySync.country, tableId));
            setSelected(old => old === null || old.includes(tableId) ? old : [...old,tableId]);
            setMessage("");
          } finally { synchronizing.current = false; }
        }} />}
      {baseEditor && (
        <ManualBaseEditor
          metric={baseEditor.metric}
          context={{
            kind: "total",
            scope: {
              tableId: baseEditor.tableId,
              country: baseEditor.country,
              currency: baseEditor.currency,
              day: baseEditor.day,
              sheetId: listId,
            },
          }}
          tables={tables}
          onClose={() => setBaseEditor(null)}
          onChanged={async () => {
            setReload((v) => v + 1);
          }}
        />
      )}
      {detailOpen && (
        <TotalsDetail
          totalsSheetId={listId}
          blocks={blocks}
          days={days}
          initialMode={effectiveMode}
          initialView={effectiveMode}
          enabledColumns={parameters.enabled}
          initialSelection={detailSelection}
          loading={loading}
          message={message}
          onClose={() => setDetailOpen(false)}
        />
      )}
      <p className="sheet-help">
        {mode === "manual"
          ? "V: suma de inventario. BM: reparto manual en Totales. GM: gasto manual por bloque."
          : "B: conversaciones iniciadas que Meta Ads reportó para las campañas vinculadas, por país y fecha. G: gasto reportado por Meta."}{" "}
        Países y monedas separados; N.A. no suma, — sin dato, * suma parcial.
        Cada bloque usa su hoja de origen.
        {showDailyTotals &&
          " Totales suma los bloques de los filtros actuales. Con todas las monedas, el gasto se convierte a PEN."}
      </p>
      {columnTools.message && (
        <span className="sr-only" role="status">
          {columnTools.message}
        </span>
      )}
      {message && (
        <p className="sheet-message" role="alert">
          {message}
        </p>
      )}
      {loading && !data.length && (
        <p role="status" className="sheet-loading-status">
          Cargando totales…
        </p>
      )}
      {navigation}
      {data.some((t) => t.missingFxDays.length > 0) && (
        <p className="sheet-help">
          Hay tasas pendientes. Actualiza las tasas desde la hoja de cada tabla;
          no se muestran subtotales monetarios incompletos.
        </p>
      )}
      {!data.length && !loading && (
        <p className="sheet-help">Selecciona al menos una tabla.</p>
      )}
      {(warning || rowsLayout.warning) && (
        <p className="sheet-message" role="status">
          {warning || rowsLayout.warning}
        </p>
      )}
      {sheetTabs}
      {!!repeatedSources.length && <details className="sheet-help totals-source-review">
        <summary>Revisar países en varias hojas ({repeatedSources.length})</summary>
        {repeatedSources.map(group => <p key={JSON.stringify([group.country,group.currency])}>
          {countryName(group.country)} · {group.currency || "Sin moneda"}: hojas de origen {Array.from(group.sources.entries()).map(([id,name]) => <span key={id} title={`Hoja de origen: ${id}`}>{name} ({id}){" "}</span>)}.
        </p>)}
        <p>Estos bloques pertenecen a hojas distintas. La hoja de origen también aparece bajo el nombre de cada país.</p>
      </details>}
      {!!data.length && (
        <FinancialTableWindow
          title="Por totales de día"
          scrollRef={horizontalScroll}
          controlsRef={windowControls}
          mode={windowMode}
          onModeChange={setWindowMode}
          toolbar={expandedToolbar}
        >
          <div
            ref={horizontalScroll}
            className="table-scroll effectiveness-scroll sheet-scroll totals-scroll"
            tabIndex={0}
            aria-label="Datos de Totales, desplazamiento vertical"
          >
            <table
              ref={numbersTable}
              className="effectiveness-grid sheet-totals-grid sheet-resizable-table"
              style={{
                width: layoutColumns.reduce(
                  (n, c) => n + (widths[c.key] ?? c.width),
                  0,
                ),
              }}
            >
              <colgroup>
                {layoutColumns.map((c) => (
                  <col
                    key={c.key}
                    style={{ width: widths[c.key] ?? c.width }}
                  />
                ))}
              </colgroup>
              <thead>
                <tr>
                  <th rowSpan={2}>Fecha{handle("date", "Fecha")}</th>
                  {showDailyTotals && (
                    <th
                      colSpan={dailyTotalColumns.length}
                      scope="colgroup"
                      className="totals-daily-summary"
                    >
                      Totales
                    </th>
                  )}
                  {blocks.map((block, index) => (
                    <th
                      key={block.key}
                      scope="colgroup"
                      colSpan={columns.length + 2 + statisticsColumns.length}
                    >
                      <div className="totals-source-heading">
                        <span title={`Hoja de origen: ${block.table.name}`}>
                          {countryName(block.country)}
                        </span>
                        <button
                          type="button"
                          className="totals-source-detail"
                          aria-label={`Ver detalle de ${countryName(block.country)}, ${block.currency || "sin moneda"}, hoja ${block.table.name}`}
                          onClick={() => {
                            setDetailSelection({ blockKey: block.key, day: "" });
                            setDetailOpen(true);
                          }}
                        >
                          Ver detalle
                        </button>
                        <small className="totals-source-name" title={`Hoja de origen: ${block.table.name}`}>{block.table.name} · {block.currency || "sin moneda"}</small>
                        <button type="button" className="totals-source-detail" disabled={loading || synchronizing.current}
                          aria-label={`Sincronizar ${countryName(block.country)} desde ${block.table.name}, ${block.currency || "sin moneda"}`}
                          onClick={() => setCountrySync({country:block.country,tableId:block.table.tableId,context})}>↻ Sincronizar</button>
                        <button type="button" className="totals-source-detail" aria-label={`Eliminar bloque de ${countryName(block.country)}, ${block.currency || "sin moneda"}, hoja ${block.table.name}`}
                          onClick={() => setRemoveBlock({key:block.key,country:block.country,currency:block.currency,source:block.table.name})}>Eliminar</button>
                        {index === blocks.length - 1 &&
                          selected !== null &&
                          tables.some(
                            (source) => !selected.includes(source.id),
                          ) && (
                            <SheetSearchSelect
                              label="Agregar hoja junto a las hojas de Totales"
                              className="totals-source-add"
                              value=""
                              placeholder="+"
                              options={tables
                                .filter(
                                  (source) => !selected.includes(source.id),
                                )
                                .map((source) => ({
                                  value: source.id,
                                  label: source.name,
                                }))}
                              onSelect={(id) =>
                                setSelected((old) =>
                                  old === null
                                    ? null
                                    : [...new Set([...old, id])],
                                )
                              }
                            />
                          )}
                      </div>
                    </th>
                  ))}
                </tr>
                <tr>
                  {showDailyTotals &&
                    dailyTotalColumns.map(({ key, label, name, width }) => (
                      <th
                        key={key}
                        scope="col"
                        title={name}
                        className="totals-daily-summary"
                      >
                        {label}
                        {key === "spend" ? " · " + totalCurrency : ""}
                        {handle("daily-total:" + key, name + " total", width)}
                      </th>
                    ))}
                  {blocks.flatMap((block) => [
                    <th key={block.key + ":country"}>
                      País
                      {handle(
                        block.key + ":country",
                        block.table.name +
                          " " +
                          block.country +
                          " " +
                          block.currency +
                          " País",
                        66,
                      )}
                    </th>,
                    <th key={block.key + ":currency"}>
                      Moneda
                      {handle(
                        block.key + ":currency",
                        block.table.name +
                          " " +
                          block.country +
                          " " +
                          block.currency +
                          " Moneda",
                        66,
                      )}
                    </th>,
                    ...columns.map((m) => (
                      <th
                        key={block.key + ":" + m.key}
                        data-entry={
                          m.sum || m.key === "advisorBase"
                            ? "derived"
                            : "manual"
                        }
                        data-total-column={m.key}
                        data-fill-kind={columnTools.kind(m.key)}
                        data-fill-timing={
                          fillNextDay(m.key) ? "next-day" : "same-day"
                        }
                        data-total-tone={
                          columnTools.kind(m.key) === "automatic"
                            ? "green"
                            : columnTools.kind(m.key) === "next-day"
                              ? "brown"
                              : "blue"
                        }
                        data-column-drop={
                          columnTools.drop?.key === m.key
                            ? columnTools.drop.after
                              ? "after"
                              : "before"
                            : undefined
                        }
                        style={columnTools.style(m.key, true)}
                        title={`${m.name} (${m.label}) · ${sheetDataFillLabels[columnTools.kind(m.key)]}`}
                      >
                        {m.label}
                        {m.sum || m.key === "advisorBase" ? " Σ" : ""}
                        {columnTools.handle(
                          m,
                          `${block.table.name} ${block.country} ${block.currency}`,
                        )}
                        {handle(
                          block.key + ":" + m.key,
                          block.table.name +
                            " " +
                            block.country +
                            " " +
                            block.currency +
                            " " +
                            m.label,
                          76,
                        )}
                        <SheetDataFillBadge kind={columnTools.kind(m.key)} />
                      </th>
                    )),
                    ...statisticsColumns.map((m) => (
                      <th
                        key={block.key + ":statistics:" + m.key}
                        data-total-statistic={m.key}
                        className={`totals-statistics totals-statistics-${m.key}`}
                        title={`Estadísticas del día por país. ${m.formula}. No es una evaluación individual de diplomados.`}
                      >
                        {m.label}
                        {handle(
                          block.key + ":statistics:" + m.key,
                          `${block.table.name} ${block.country} ${m.label}`,
                          m.width,
                        )}
                        <small>{m.formula}</small>
                      </th>
                    )),
                  ])}
                </tr>
                <tr className="totals-period-subtotal" data-total-subtotal="period" aria-label="Subtotal del período filtrado">
                  <th scope="row" title={`Período completo: ${since} — ${until}`}>Subtotal</th>
                  {showDailyTotals && periodSubtotals.totals.map((value, index) => (
                    <td key={dailyTotalColumns[index].key} data-subtotal-metric={dailyTotalColumns[index].key}
                      className="totals-daily-summary" title={`Subtotal de ${dailyTotalColumns[index].name.toLowerCase()} · ${since} — ${until}${value.partial ? " · Datos parciales" : ""}`}>
                      {formatTotalDetail(value)}
                    </td>
                  ))}
                  {blocks.flatMap(block => [
                    <td key={block.key+":subtotal:country"} title={countryName(block.country)}>{block.country || "—"}</td>,
                    <td key={block.key+":subtotal:currency"}>{block.currency || "—"}</td>,
                    ...columns.map(column => {
                      const value = periodSubtotals.byBlock.get(block.key)!.get(column.key)!;
                      return <td key={block.key+":subtotal:"+column.key} data-subtotal-country={block.country}
                        data-subtotal-source={block.table.tableId} data-subtotal-currency={block.currency} data-subtotal-metric={column.key}
                        className="sheet-derived" title={`Subtotal de ${column.name.toLowerCase()} · ${since} — ${until}${value.partial ? " · Datos parciales" : ""}`}>
                        {formatTotalDetail(value)}
                      </td>;
                    }),
                    <td key={block.key+":subtotal:statistics"} colSpan={statisticsColumns.length} />,
                  ])}
                </tr>
              </thead>
              <tbody>
                {visibleDays.map((day) => (
                  <SheetSizedRow
                    key={day}
                    data-total-day={day}
                    label={day}
                    height={
                      rowsLayout.heights["date:" + day] ??
                      Math.max(
                        0,
                        ...blocks.map(
                          (b) =>
                            rowsLayout.heights[
                              day + ":" + b.country + ":" + b.currency
                            ] ?? 0,
                        ),
                      )
                    }
                    onResize={(value) =>
                      rowsLayout.resize("date:" + day, value)
                    }
                    onReset={() => rowsLayout.resize("date:" + day, 30)}
                  >
                    <th>
                      {day.slice(8)}.{day.slice(5, 7)}.{day.slice(0, 4)}
                    </th>
                    {dailyTotals?.get(day)?.map((value, index) => (
                      <td
                        key={dailyTotalColumns[index].key}
                        className="totals-daily-summary"
                      >
                        {formatTotalDetail(value)}
                      </td>
                    ))}
                    {blocks.flatMap((block) => {
                      const t = block.table,
                        g = {
                          country: block.country,
                          currency: block.currency,
                        },
                        sourceGroup = t.groups.find(
                          (x) =>
                            x.country === g.country &&
                            x.currency === g.currency,
                        ),
                        cell = sourceGroup?.days[day];
                      const amount =
                        mode === "automatic"
                          ? (cell?.metaSums?.spend?.value ?? null)
                          : typeof cell?.manual.totalSpend === "number"
                            ? cell.manual.totalSpend
                            : null;
                      const rate =
                        cell?.penRate ?? (g.currency === "PEN" ? 1 : null);
                      const amountPen =
                        amount === null || !g.currency
                          ? null
                          : amount === 0
                            ? 0
                            : rate === null
                              ? null
                              : amount * rate;
                      const stat = totalDailyStatistics(
                        cell,
                        mode,
                        amountPen,
                        t.dailyCacRules,
                      );
                      return [
                        <td
                          key={block.key + ":country"}
                          data-source-table={t.tableId}
                          data-country={g.country}
                          data-currency={g.currency}
                          data-metric="country"
                        >
                          <button
                            type="button"
                            className="totals-country-detail"
                            aria-label={`Ver detalle de ${t.name}, ${g.country || "sin país"}, ${g.currency || "sin moneda"}, ${day}`}
                            onClick={() => {
                              setDetailSelection({ blockKey: block.key, day });
                              setDetailOpen(true);
                            }}
                          >
                            {g.country || "—"}{" "}
                            <small aria-hidden="true">↗</small>
                          </button>
                        </td>,
                        <td
                          key={block.key + ":currency"}
                          data-source-table={t.tableId}
                          data-country={g.country}
                          data-currency={g.currency}
                          data-metric="currency"
                        >
                          {g.currency || "—"}
                        </td>,
                        ...columns.map((m) => {
                          const sum = m.sum
                            ? mode === "automatic" &&
                              (m.key === "base" || m.key === "spend")
                              ? cell?.metaSums?.[m.key]
                              : cell?.sums?.[m.key as SheetMetric]
                            : undefined;
                          return (
                            <td
                              key={block.key + m.key}
                              data-source-table={t.tableId}
                              data-country={g.country}
                              data-currency={g.currency}
                              data-metric={m.key}
                              data-fill-kind={columnTools.kind(m.key)}
                              data-fill-timing={
                                fillNextDay(m.key) ? "next-day" : "same-day"
                              }
                              className={
                                m.sum || m.key === "advisorBase"
                                  ? "sheet-derived"
                                  : ""
                              }
                              data-total-tone={
                                columnTools.kind(m.key) === "automatic"
                                  ? "green"
                                  : columnTools.kind(m.key) === "next-day"
                                    ? "brown"
                                    : "blue"
                              }
                              style={columnTools.style(m.key)}
                              data-entry={
                                m.sum || m.key === "advisorBase"
                                  ? "derived"
                                  : "manual"
                              }
                            >
                              {m.sum ? (
                                <span
                                  title={m.key === "sales" && sourceGroup?.unassignedCurrencyRows
                                    ? `${sourceGroup.unassignedCurrencyRows} filas sin moneda configurada: sus ventas se incluyen en el bloque de presentación de la hoja; los importes sin moneda o tasa siguen pendientes.`
                                    : cell?.historicalSales && m.key === "sales"
                                      ? "Total histórico importado por país y día; independiente del desglose por diplomado."
                                      : sum
                                        ? `${sum.known}/${sum.expected} inventario con dato; ${sum.na} N.A.${sum.pending ? " Falta conversión." : ""}`
                                        : "Sin datos"
                                  }
                                >
                                  {sum?.value === null ||
                                  sum?.value === undefined
                                    ? sum?.pending
                                      ? "Sin tasa"
                                      : "—"
                                    : sum.value.toLocaleString("es-PE", {
                                        maximumFractionDigits: 2,
                                      }) + (sum.partial ? " *" : "")}
                                </span>
                              ) : m.key === "advisorBase" ? (
                                <span title="BC automática: suma de los registros de Asesores para esta hoja, país y fecha">
                                  {cell?.manual.advisorBase === "NA"
                                    ? "N.A."
                                    : (cell?.manual.advisorBase?.toLocaleString(
                                        "es-PE",
                                      ) ?? "—")}
                                </span>
                              ) : m.key === "baseManual" ? (
                                <button
                                  type="button"
                                  className="manual-base-cell"
                                  aria-label={`${m.label} total ${t.name} ${g.country} ${g.currency} ${day}`}
                                  title={`Repartir ${m.name.toLowerCase()} por asesor`}
                                  onClick={() =>
                                    setBaseEditor({
                                      metric: "BM",
                                      tableId: t.tableId,
                                      country: g.country,
                                      currency: g.currency,
                                      day,
                                    })
                                  }
                                >
                                  {cell?.manual[m.key] === "NA"
                                    ? "N.A."
                                    : (cell?.manual[m.key]?.toLocaleString(
                                        "es-PE",
                                      ) ?? "—")}
                                </button>
                              ) : (
                                <EffectivenessCell
                                  allowNA
                                  label={`${m.label} total ${t.name} ${g.country} ${g.currency} ${day}`}
                                  value={
                                    cell?.manual?.[m.key as ManualMetric] ===
                                    undefined
                                      ? ""
                                      : cell.manual[m.key as ManualMetric] ===
                                          "NA"
                                        ? "N.A."
                                        : String(
                                            cell.manual[m.key as ManualMetric],
                                          )
                                  }
                                  onError={setMessage}
                                  onSave={(text) =>
                                    save(
                                      t,
                                      g,
                                      day,
                                      cell,
                                      m.key as ManualMetric,
                                      text,
                                    )
                                  }
                                />
                              )}
                            </td>
                          );
                        }),
                        ...statisticsColumns.map((m) => {
                          const value =
                            m.key === "status" ? null : (stat?.[m.key] ?? null);
                          return (
                            <td
                              key={block.key + ":statistics:" + m.key}
                              data-source-table={t.tableId}
                              data-country={g.country}
                              data-currency={g.currency}
                              data-metric={m.key}
                              data-readonly="true"
                              className={`totals-statistics totals-statistics-${m.key}`}
                              title={`${day} · ${g.country} · ${m.formula}. ${stat?.partial ? "Totales parciales; la evaluación puede cambiar al completar registros." : "Totales de esta fecha, país y moneda."}${stat?.fxPending ? " Falta tasa diaria para evaluar en soles." : ""}`}
                            >
                              {m.key === "status" ? (
                                <span className="inventory-cac-state">
                                  <CacStateBadge
                                    status={stat?.status}
                                    partial={stat?.partial}
                                    fxPending={stat?.fxPending}
                                  />
                                </span>
                              ) : value === null ? (
                                "—"
                              ) : (
                                (m.key === "effectiveness"
                                  ? value.toLocaleString("es-PE", {
                                      maximumFractionDigits: 2,
                                    }) + " %"
                                  : g.currency
                                    ? statisticCurrencyFormats
                                        .get(g.currency)!
                                        .format(value)
                                    : value.toLocaleString("es-PE", {
                                        maximumFractionDigits: 2,
                                      })) + (stat?.partial ? " *" : "")
                              )}
                            </td>
                          );
                        }),
                      ];
                    })}
                  </SheetSizedRow>
                ))}
              </tbody>
            </table>
          </div>
          <SheetHorizontalNavigation target={horizontalScroll} />
        </FinancialTableWindow>
      )}
    </section>
  );
}
