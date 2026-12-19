"use client";
import {
  Fragment,
  useEffect,
  useRef,
  useState,
  useMemo,
  type ClipboardEvent,
  type KeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";
import {
  CostColumnSettings,
  emptyCostLayout,
  readCostLayout,
  type CostLayout,
} from "./cost-column-settings";
import { CostColumnHeader } from "./cost-column-header";
import { CostCatalog } from "./cost-catalog";
import {
  CostSheetMenu,
  CostSheetDialog,
  type SheetAction,
} from "./cost-sheet-menu";
import { CostDetails, type CostDetailRow } from "./cost-details";
import { CostHosting } from "./cost-hosting";
import { countryCodes, countryName } from "../../lib/meta-ads/countries";
import { CostChoice } from "./cost-choice";
import { SheetSearchSelect } from "./sheet-search-select";
import { CostCurrencySelect } from "./cost-currency-select";
import { convertedCost } from "../../lib/cost-ledger";
import { MetaDateRange } from "./meta-date-range";
import { limaToday } from "./date-range";
import "./fixed-costs.css";
type SharePermission = "VIEW" | "EDIT";
type ShareAccount = { name: string; email: string; role: string };
type ShareMember = {
  userId: string;
  permission: SharePermission;
  user: { name: string; email: string };
};
type Entry = {
  project: string;
  unit: string;
  bonus: string;
  conversionRate: string | null;
  targetCurrency: string;
  entryType: "EXPENSE" | "INCOME";
  sheetId: string;
  date: string;
  kind: "FIXED" | "VARIABLE";
  concept: string;
  category: string;
  country: string;
  location: string;
  person: string;
  quantity: number;
  unitPrice: string;
  amount: string;
  currency: string;
  paid: boolean;
  notes: string;
};
type Row = Entry & {
  id: string;
  version: number;
  isDraft?: boolean;
  draftIssue?: string;
};
type Dirty = {
  id?: string;
  version?: number;
  requestId?: string;
  entry: Entry;
  base?: Entry;
};
type Data = {
  projects: string[];
  units: string[];
  owner: boolean;
  canEdit: boolean;
  sheets: { id: string; name: string }[];
  rows: Row[];
  drafts?: Row[];
  autoSave?: boolean;
  details?: CostDetailRow[];
  detailParents?: string[];
  detailCounts?: { parentId: string; count: number }[];
  total: number;
  countries: string[];
  categories: string[];
  groups: {
    currency: string;
    entryType: string;
    paid: boolean;
    kind: string;
    _sum: { amount: string | null; bonus?: string | null };
  }[];
};
type Column = {
  key: keyof Entry | "convertedAmount";
  name: string;
  width: number;
};
const expenseColumns: Column[] = [
  { key: "concept", name: "Concepto", width: 230 },
  { key: "project", name: "Tipo de negocio", width: 170 },
  { key: "unit", name: "Tipo de costo", width: 160 },
  { key: "country", name: "País", width: 110 },
  { key: "unitPrice", name: "Monto", width: 180 },
  { key: "bonus", name: "Comisión / bono", width: 180 },
  { key: "convertedAmount", name: "Subtotal", width: 205 },
  { key: "paid", name: "Pago", width: 110 },
  { key: "date", name: "Fecha", width: 115 },
  { key: "kind", name: "Tipo", width: 100 },
  { key: "notes", name: "Descripción", width: 200 },
];
const incomeColumns: Column[] = [
  { key: "concept", name: "Producto / concepto", width: 230 },
  { key: "project", name: "Tipo de negocio", width: 170 },
  { key: "unit", name: "Tipo de costo", width: 160 },
  { key: "country", name: "País", width: 110 },
  { key: "quantity", name: "Unidades vendidas", width: 125 },
  { key: "unitPrice", name: "Precio unitario", width: 180 },
  { key: "amount", name: "Total", width: 110 },
  { key: "paid", name: "Cobro", width: 110 },
  { key: "date", name: "Fecha", width: 115 },
  { key: "notes", name: "Descripción", width: 200 },
];
const minor = (v: string) =>
  /^\d+(\.\d{0,2})?$/.test(v)
    ? BigInt(v.split(".")[0]) * 100n +
      BigInt((v.split(".")[1] ?? "").padEnd(2, "0"))
    : null;
const money = (n: bigint) => {
  const sign = n < 0n ? "-" : "",
    v = n < 0n ? -n : n;
  return (
    sign +
    new Intl.NumberFormat("es-PE").format(v / 100n) +
    "." +
    String(v % 100n).padStart(2, "0")
  );
};
const rawMoney = (n: bigint) =>
  String(n / 100n) + "." + String(n % 100n).padStart(2, "0");
function computed(e: Entry): Entry {
  const price = minor(e.unitPrice.replace(",", "."));
  return {
    ...e,
    amount:
      price !== null && Number.isInteger(e.quantity) && e.quantity >= 0
        ? rawMoney(price * BigInt(e.quantity))
        : "0.00",
  };
}
function fields(r: Entry): Entry {
  return {
    project: r.project ?? "",
    unit: r.unit ?? "",
    bonus: r.bonus ?? "0.00",
    conversionRate: r.conversionRate ?? null,
    targetCurrency: r.targetCurrency ?? "PEN",
    entryType: r.entryType ?? "EXPENSE",
    sheetId: r.sheetId,
    date: r.date,
    kind: r.kind,
    concept: r.concept,
    category: r.category,
    country: r.country,
    location: r.location,
    person: r.person,
    quantity: r.quantity ?? 1,
    unitPrice: r.unitPrice ?? r.amount,
    amount: r.amount,
    currency: r.currency,
    paid: r.paid,
    notes: r.notes,
  };
}
async function request(
  path: string,
  method = "GET",
  data?: unknown,
  signal?: AbortSignal,
) {
  const r = await fetch("/api/fixed-costs" + path, {
    method,
    headers: data ? { "Content-Type": "application/json" } : {},
    body: data ? JSON.stringify(data) : undefined,
    signal: signal ?? AbortSignal.timeout(20000),
    cache: "no-store",
  });
  const b = await r.json();
  if (!r.ok) throw Error(b.error || "No se pudo guardar.");
  return b;
}
export function FixedCosts() {
  const [data, setData] = useState<Data | null>(null),
    [type, setType] = useState<Entry["entryType"]>("EXPENSE"),
    [from, setFrom] = useState(() => limaToday().slice(0, 7) + "-01"),
    [to, setTo] = useState(() => {
      const d = limaToday();
      return new Date(Date.UTC(+d.slice(0, 4), +d.slice(5, 7), 0))
        .toISOString()
        .slice(0, 10);
    }),
    [sheet, setSheet] = useState(""),
    [project, setProject] = useState(""),
    [unit, setUnit] = useState(""),
    [catalog, setCatalog] = useState<"PROJECT" | "UNIT" | null>(null),
    [hosting, setHosting] = useState(false),
    [hostingDirty, setHostingDirty] = useState(false),
    [selected, setSelected] = useState<Set<string>>(new Set()),
    [widths, setWidths] = useState<Record<string, number>>({}),
    [columnLayout, setColumnLayout] = useState<CostLayout>(emptyCostLayout),
    [maximized, setMaximized] = useState(false),
    [country, setCountry] = useState(""),
    [countryText, setCountryText] = useState(""),
    [category, setCategory] = useState(""),
    [categoryText, setCategoryText] = useState(""),
    [paid, setPaid] = useState(""),
    [page, setPage] = useState(1),
    [revision, setRevision] = useState(0),
    [loading, setLoading] = useState(true),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [notice, setNotice] = useState("");
  const [cellRange, setCellRange] = useState<{
    r: number;
    c: number;
    r2: number;
    c2: number;
  } | null>(null);
  const pendingDetails = useRef(new Set<string>());
  const [detailDirty, setDetailDirty] = useState(false);
  const [expandedCosts, setExpandedCosts] = useState<Set<string>>(new Set());
  const [autoSaving, setAutoSaving] = useState(false),
    [saveError, setSaveError] = useState(""),
    [lastSaved, setLastSaved] = useState("");
  const autoWriter = useRef<() => void>(() => {}),
    failedSave = useRef<Record<string, Dirty> | null>(null),
    quietRefresh = useRef(false),
    readFlight = useRef<AbortController | null>(null);
  const [sheetAction, setSheetAction] = useState<{
    action: Exclude<SheetAction, "edit">;
    sheet: { id: string; name: string };
  } | null>(null);
  const [dirty, setDirty] = useState<Record<string, Dirty>>({}),
    [extras, setExtras] = useState<string[]>([]),
    [ghost, setGhost] = useState(0),
    [activeCell, setActiveCell] = useState<{ key: string; col: number } | null>(
      null,
    ),
    [remove, setRemove] = useState(""),
    [sheetName, setSheetName] = useState(""),
    [rename, setRename] = useState(false),
    [share, setShare] = useState(false),
    [shareSheet, setShareSheet] = useState(""),
    [members, setMembers] = useState<ShareMember[]>([]),
    [shareAccounts, setShareAccounts] = useState<ShareAccount[]>([]),
    [email, setEmail] = useState(""),
    [permission, setPermission] = useState<SharePermission>("VIEW");
  const shareQuery = shareSheet
    ? "?" + new URLSearchParams({ sheet: shareSheet })
    : "";
  useEffect(() => {
    if (!share) return;
    let active = true;
    void request("/sharing" + shareQuery)
      .then((result) => {
        if (!active) return;
        setMembers(result.members);
        setShareAccounts(result.accounts ?? []);
      })
      .catch((cause) => {
        if (active) setError(cause.message);
      });
    return () => {
      active = false;
    };
  }, [share, shareQuery]);
  function toggleSharing(sheetId: string) {
    if (share && shareSheet === sheetId) {
      setShare(false);
      return;
    }
    setEmail("");
    setPermission("VIEW");
    setMembers([]);
    setShareAccounts([]);
    setShareSheet(sheetId);
    setShare(true);
  }
  const selectedAccount = shareAccounts.find(
    (account) => account.email === email,
  );
  const lock = useRef(false),
    grid = useRef<HTMLDivElement>(null),
    epoch = useRef(0),
    dirtyCount = Object.keys(dirty).length,
    baseColumns = type === "INCOME" ? incomeColumns : expenseColumns;
  const columnKeys = [
    ...new Set([...expenseColumns, ...incomeColumns].map((c) => c.key)),
  ];
  useEffect(() => {
    try {
      setColumnLayout(
        readCostLayout(localStorage.getItem("cost-grid-columns"), columnKeys),
      );
    } catch {}
  }, []);
  function saveColumns(value: CostLayout) {
    setColumnLayout(value);
    try {
      localStorage.setItem("cost-grid-columns", JSON.stringify(value));
    } catch {}
  }
  const selectedColumns = [
    ...columnLayout.order,
    ...baseColumns.map((c) => c.key),
  ]
    .filter((k, i, a) => a.indexOf(k) === i && !columnLayout.hidden.includes(k))
    .map((k) => baseColumns.find((c) => c.key === k))
    .filter((c): c is Column => !!c)
    .map((c) => ({ ...c, name: columnLayout.names[c.key]?.trim() || c.name }));
  const columns = selectedColumns.length ? selectedColumns : [baseColumns[0]];
  function pinnedColumn(key: string, header = false) {
    return columnLayout.pins.includes(key)
      ? {
          position: "sticky" as const,
          left:
            (widths.item ?? 60) +
            columns
              .slice(
                0,
                columns.findIndex((c) => c.key === key),
              )
              .filter((c) => columnLayout.pins.includes(c.key))
              .reduce((n, c) => n + (widths[c.key] ?? c.width), 0),
          zIndex: header ? 8 : 2,
          background: "var(--surface)",
        }
      : undefined;
  }
  const query = new URLSearchParams({
    from,
    to,
    page: String(page),
    entryType: type,
    ...(expandedCosts.size ? { details: [...expandedCosts].join(",") } : {}),
    ...(sheet ? { sheet } : {}),
    ...(project ? { project } : {}),
    ...(unit ? { unit } : {}),
    ...(country ? { country } : {}),
    ...(category ? { category } : {}),
    ...(paid ? { paid } : {}),
  }).toString();
  useEffect(() => {
    const controller = new AbortController(),
      version = ++epoch.current;
    readFlight.current = controller;
    const quiet = quietRefresh.current;
    quietRefresh.current = false;
    if (!quiet) {
      setLoading(true);
      setError("");
    }
    void request(
      "?" + query,
      "GET",
      undefined,
      AbortSignal.any([controller.signal, AbortSignal.timeout(20000)]),
    )
      .then((b) => {
        if (version === epoch.current) setData(b);
      })
      .catch((e) => {
        if (!controller.signal.aborted) {
          if (!quiet) setData(null);
          setError(e.message);
        }
      })
      .finally(() => {
        if (readFlight.current === controller) readFlight.current = null;
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [query, revision]);
  const changeView = (fn: () => void) => {
    if (dirtyCount || hostingDirty || detailDirty) {
      setError(
        "Espera al autoguardado o revisa los cambios pendientes antes de cambiar de vista.",
      );
      return;
    }
    setData(null);
    setSelected(new Set());
    setPage(1);
    setNotice("");
    setRemove("");
    setActiveCell(null);
    fn();
  };
  async function mutate(
    fn: () => Promise<void>,
    message = "Guardado.",
    refreshGrid = true,
  ) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await fn();
      setNotice(message);
      if (refreshGrid) setRevision((v) => v + 1);
    } catch (e) {
      setError(e instanceof Error ? e.message : "No se pudo guardar.");
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  function empty(): Entry {
    return {
      project,
      unit:
        unit ||
        (data?.sheets.find((s) => s.id === sheet)?.name &&
          data?.units.find(
            (u) => u === data.sheets.find((s) => s.id === sheet)?.name,
          )) ||
        "",
      bonus: "0.00",
      conversionRate: null,
      targetCurrency: "PEN",
      entryType: type,
      sheetId: sheet || data?.sheets[0]?.id || "",
      date: limaToday() >= from && limaToday() <= to ? limaToday() : from,
      kind: type === "INCOME" ? "VARIABLE" : "FIXED",
      concept: "",
      category,
      country,
      location: "",
      person: "",
      quantity: 1,
      unitPrice: "",
      amount: "0.00",
      currency: "PEN",
      paid: type === "INCOME",
      notes: "",
    };
  }
  function add(focus = true) {
    if (!data?.sheets.length || !data.canEdit || busy) return;
    const key = crypto.randomUUID();
    setExtras((v) => [...v, key]);
    setDirty((v) => ({
      ...v,
      [key]: { requestId: key, entry: empty(), base: empty() },
    }));
    if (focus) setActiveCell({ key, col: 0 });
    if (focus)
      requestAnimationFrame(() =>
        grid.current
          ?.querySelector<HTMLInputElement>(
            '[data-row="' + key + '"][data-col="0"]',
          )
          ?.focus(),
      );
  }
  const editingBase = useRef<{ key: string; entry: Entry } | null>(null);
  const countries = useMemo(
    () =>
      [
        ...new Set([
          ...countryCodes.map(countryName),
          ...(data?.countries ?? []),
        ]),
      ].sort((a, b) => a.localeCompare(b, "es")),
    [data?.countries],
  );
  const blankKeys = useMemo(
    () => Array.from({ length: 150 }, () => crypto.randomUUID()),
    [ghost, sheet, from, to, type],
  );
  const storedRows = [
    ...(data?.rows ?? []),
    ...(data?.drafts ?? []).filter(
      (row) => !data?.rows.some((r) => r.id === row.id),
    ),
  ];
  const rows: { key: string; row: Row | undefined; entry: Entry }[] = [
    ...storedRows.map((row) => ({
      key: row.id,
      row,
      entry: dirty[row.id]?.entry ?? fields(row),
    })),
    ...Object.entries(dirty)
      .filter(([key, row]) => row.id && !storedRows.some((r) => r.id === key))
      .map(([key, row]) => ({
        key,
        row: {
          ...row.entry,
          id: row.id!,
          version: row.version ?? 1,
          isDraft: true,
          draftIssue: "Revisa esta edición: la fila compartida fue retirada.",
        },
        entry: row.entry,
      })),
    ...extras
      .filter((key) => !storedRows.some((r) => r.id === key))
      .map((key) => ({
        key,
        row: undefined,
        entry: dirty[key]?.entry ?? empty(),
      })),
    ...(data?.canEdit && data.sheets.length
      ? blankKeys
          .filter(
            (key) =>
              !storedRows.some((r) => r.id === key) && !extras.includes(key),
          )
          .slice(0, Math.max(1, 50 - storedRows.length - extras.length))
          .map((key) => ({
            key,
            row: undefined,
            entry: dirty[key]?.entry ?? empty(),
          }))
      : []),
  ];
  function edit(
    key: string,
    col: Column["key"],
    value: string | number | boolean | null,
  ) {
    if (col === "convertedAmount") return;
    const current = rows.find((r) => r.key === key);
    if (!current) return;
    setDirty((previous) => {
      const baseline =
        previous[key] ??
        (current.row
          ? {
              id: key,
              version: current.row.version,
              entry: fields(current.row),
              base:
                editingBase.current?.key === key
                  ? editingBase.current.entry
                  : fields(current.row),
            }
          : {
              requestId: key.startsWith("ghost:") ? crypto.randomUUID() : key,
              entry: current.entry,
              base:
                editingBase.current?.key === key
                  ? editingBase.current.entry
                  : current.entry,
            });
      const entry = computed({
        ...baseline.entry,
        ...(type === "EXPENSE" && col === "unitPrice" ? { quantity: 1 } : {}),
        ...(["currency", "targetCurrency"].includes(col)
          ? { conversionRate: null }
          : {}),
        [col]: col === "conversionRate" && value === "" ? null : value,
      });
      return { ...previous, [key]: { ...baseline, entry } };
    });
    setNotice("");
  }
  async function save() {
    if (data?.autoSave) {
      autoWriter.current();
      return;
    }
    await mutate(async () => {
      if (
        Object.values(dirty).some(
          (r) =>
            !r.entry.concept.trim() ||
            minor(r.entry.unitPrice.replace(",", ".")) === null,
        )
      )
        throw Error("Completa el concepto y un precio válido en cada fila.");
      await request("/grid", "POST", {
        rows: Object.values(dirty).map(({ base, ...row }) => ({
          ...row,
          entry: {
            ...computed(row.entry),
            unitPrice: row.entry.unitPrice.replace(",", "."),
          },
        })),
      });
      setDirty({});
      setExtras([]);
      setGhost((v) => v + 1);
      setActiveCell(null);
    }, "Cambios guardados.");
  }
  function keyboard(e: KeyboardEvent<HTMLElement>, r: number, c: number) {
    if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
      e.preventDefault();
      if (dirtyCount && !busy) void save();
      return;
    }
    if (
      ![
        "ArrowUp",
        "ArrowDown",
        "ArrowLeft",
        "ArrowRight",
        "Enter",
        "Escape",
      ].includes(e.key)
    )
      return;
    if (e.key === "Escape") {
      setActiveCell(null);
      requestAnimationFrame(() =>
        grid.current
          ?.querySelector<HTMLElement>(
            `[data-row="${rows[r]?.key}"][data-col="${c}"]`,
          )
          ?.focus(),
      );
      return;
    }
    e.preventDefault();
    const nr = Math.max(
        0,
        Math.min(
          rows.length - 1,
          r +
            (e.key === "ArrowUp" || (e.key === "Enter" && e.shiftKey)
              ? -1
              : e.key === "ArrowDown" || e.key === "Enter"
                ? 1
                : 0),
        ),
      ),
      nc = Math.max(
        0,
        Math.min(
          columns.length - 1,
          c + (e.key === "ArrowLeft" ? -1 : e.key === "ArrowRight" ? 1 : 0),
        ),
      );
    setCellRange((previous) =>
      e.shiftKey
        ? { r: previous?.r ?? r, c: previous?.c ?? c, r2: nr, c2: nc }
        : { r: nr, c: nc, r2: nr, c2: nc },
    );
    grid.current
      ?.querySelector<HTMLElement>(
        `[data-row="${rows[nr]?.key}"][data-col="${nc}"]`,
      )
      ?.focus();
  }
  function paste(e: ClipboardEvent<HTMLElement>, r: number, c: number) {
    const text = e.clipboardData.getData("text/plain");
    if (!text.includes("\t") && !text.includes("\n")) return;
    e.preventDefault();
    const lines = text.replace(/\r/g, "").replace(/\n$/, "").split("\n");
    if (lines.length > 100) {
      setError("Pega como máximo100 filas por guardado.");
      return;
    }
    const updates: Record<string, Dirty> = {},
      newKeys: string[] = [];
    for (let i = 0; i < lines.length; i++) {
      const current = rows[r + i],
        key = current?.key ?? crypto.randomUUID(),
        baseline =
          dirty[key] ??
          (current?.row
            ? {
                id: key,
                version: current.row.version,
                entry: fields(current.row),
                base: fields(current.row),
              }
            : {
                requestId: key.startsWith("ghost:") ? crypto.randomUUID() : key,
                entry: empty(),
                base: empty(),
              });
      let entry = { ...baseline.entry };
      const cells = lines[i].split("\t");
      for (let j = 0; j < cells.length && c + j < columns.length; j++) {
        const field = columns[c + j].key,
          value = cells[j].trim();
        if (field === "amount" || field === "convertedAmount") continue;
        if (field === "quantity") entry.quantity = Number(value);
        else if (field === "paid")
          entry.paid = /^(sí|si|true|1|pagado|cobrado)$/i.test(value);
        else if (field === "kind")
          entry.kind = /^(variable|VARIABLE)$/.test(value)
            ? "VARIABLE"
            : "FIXED";
        else
          (entry as any)[field] =
            field === "currency" ? value.toUpperCase() : value;
      }
      updates[key] = { ...baseline, entry: computed(entry) };
      if (!current) newKeys.push(key);
    }
    setDirty((v) => ({ ...v, ...updates }));
    setExtras((v) => [...v, ...newKeys.filter((k) => !v.includes(k))]);
    setNotice("");
  }
  const totals = new Map<
    string,
    { income: bigint; expense: bigint; collected: bigint; spent: bigint }
  >();
  for (const g of data?.groups ?? []) {
    const t = totals.get(g.currency) ?? {
        income: 0n,
        expense: 0n,
        collected: 0n,
        spent: 0n,
      },
      n =
        (minor(g._sum.amount ?? "0") ?? 0n) +
        (minor(g._sum.bonus ?? "0") ?? 0n);
    if (g.entryType === "INCOME") {
      t.income += n;
      if (g.paid) t.collected += n;
    } else {
      t.expense += n;
      if (g.paid) t.spent += n;
    }
    totals.set(g.currency, t);
  }
  function resizeColumn(
    e: ReactPointerEvent<HTMLSpanElement>,
    key: string,
    base: number,
  ) {
    e.preventDefault();
    const el = e.currentTarget,
      start = e.clientX,
      width = widths[key] ?? base;
    el.setPointerCapture(e.pointerId);
    const move = (event: PointerEvent) =>
      setWidths((v) => ({
        ...v,
        [key]: Math.max(
          key === "item" ? 48 : 65,
          Math.min(800, width + event.clientX - start),
        ),
      }));
    const end = () => {
      el.removeEventListener("pointermove", move);
      el.removeEventListener("pointerup", end);
      el.removeEventListener("pointercancel", end);
    };
    el.addEventListener("pointermove", move);
    el.addEventListener("pointerup", end);
    el.addEventListener("pointercancel", end);
  }
  autoWriter.current = () => {
    if (!data?.autoSave || !data.canEdit || lock.current || autoSaving) return;
    const snapshot: Record<string, Dirty> = {};
    let bytes = 0;
    for (const [key, row] of Object.entries(failedSave.current ?? dirty)) {
      const size = new TextEncoder().encode(
        JSON.stringify({ key, ...row }),
      ).length;
      if (Object.keys(snapshot).length >= 20 || bytes + size > 80000) break;
      snapshot[key] = row;
      bytes += size;
    }
    if (!Object.keys(snapshot).length) return;
    lock.current = true;
    epoch.current++;
    setAutoSaving(true);
    setSaveError("");
    void request(
      "/live",
      "POST",
      {
        rows: Object.entries(snapshot).map(([key, row]) => ({
          key,
          id: row.id,
          requestId: row.requestId,
          entry: row.entry,
          base: row.base ?? row.entry,
        })),
      },
      AbortSignal.timeout(20000),
    )
      .then((response) => {
        epoch.current++;
        failedSave.current = null;
        setLastSaved(new Date().toLocaleTimeString("es-PE"));
        setData((previous) => {
          if (!previous) return previous;
          const next = {
            ...previous,
            rows: [...previous.rows],
            drafts: [...(previous.drafts ?? [])],
          };
          for (const { row } of response.rows) {
            const index = next.rows.findIndex((r) => r.id === row.id);
            if (index >= 0) next.rows[index] = row;
            else if (row.isDraft) {
              const index = next.drafts.findIndex((r) => r.id === row.id);
              if (index >= 0) next.drafts[index] = row;
              else next.drafts.push(row);
            } else {
              next.rows.push(row);
              next.total++;
            }
            if (!row.isDraft)
              next.drafts = next.drafts.filter((r) => r.id !== row.id);
          }
          return next;
        });
        setDirty((previous) => {
          const next = { ...previous };
          for (const result of response.rows) {
            const saved = snapshot[result.key],
              latest = next[result.key];
            if (!latest) continue;
            if (latest === saved) {
              delete next[result.key];
              continue;
            }
            const baseline = fields(result.row),
              entry = { ...baseline };
            for (const key of Object.keys(latest.entry) as (keyof Entry)[])
              if (latest.entry[key] !== saved.entry[key])
                (entry as Record<string, unknown>)[key] = latest.entry[key];
            next[result.key] = {
              id: result.row.id,
              version: result.row.version,
              base: baseline,
              entry: computed(entry),
            };
          }
          return next;
        });
        setExtras((previous) =>
          previous.filter(
            (key) => !response.rows.some((r: { key: string }) => r.key === key),
          ),
        );
      })
      .catch((cause) => {
        failedSave.current = snapshot;
        setSaveError(
          cause instanceof Error
            ? cause.message
            : "No se confirmó el guardado. Reintenta para comprobarlo.",
        );
      })
      .finally(() => {
        lock.current = false;
        setAutoSaving(false);
      });
  };
  useEffect(() => {
    if (
      !data?.autoSave ||
      !Object.keys(dirty).length ||
      autoSaving ||
      saveError
    )
      return;
    const timer = setTimeout(() => autoWriter.current(), 900);
    return () => clearTimeout(timer);
  }, [dirty, data?.autoSave, autoSaving, saveError]);
  useEffect(() => {
    if (!data?.autoSave) return;
    const refresh = () => {
      if (
        !document.hidden &&
        !lock.current &&
        !readFlight.current &&
        grid.current?.closest(".fc-workbook")?.getClientRects().length
      ) {
        quietRefresh.current = true;
        setRevision((v) => v + 1);
      }
    };
    const timer = setInterval(refresh, 2500);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [data?.autoSave]);
  useEffect(() => {
    if (!dirtyCount && !autoSaving && !saveError && !detailDirty) return;
    const protect = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", protect);
    return () => window.removeEventListener("beforeunload", protect);
  }, [dirtyCount, autoSaving, saveError, detailDirty]);
  const canEdit = data?.canEdit && !loading && !busy;
  return (
    <section
      className={"fixed-costs fc-workbook" + (maximized ? " fc-maximized" : "")}
      aria-label="Hoja de costos e ingresos"
    >
      <header className="fc-bar">
        <h1 className="sr-only">Costos fijos</h1>
        <div className="fc-modes" role="group" aria-label="Gastos e ingresos">
          <button
            aria-pressed={type === "EXPENSE"}
            onClick={() => changeView(() => setType("EXPENSE"))}
          >
            Gastos
          </button>
          <button
            aria-pressed={type === "INCOME"}
            onClick={() => changeView(() => setType("INCOME"))}
          >
            Ingresos
          </button>
        </div>
        <MetaDateRange
          from={from}
          to={to}
          maxDays={366}
          allowFuture
          triggerAriaLabel="Período de costos e ingresos"
          applyLabel="Aplicar período"
          onChange={(a, b) =>
            changeView(() => {
              setFrom(a);
              setTo(b);
            })
          }
        />
        <label className="fc-inline-label">
          País
          <input
            aria-label="Filtrar país"
            list="fc-countries"
            placeholder="Todos"
            value={countryText}
            title="Escribe el país y pulsa Enter"
            disabled={busy || !!dirtyCount}
            onChange={(e) => setCountryText(e.target.value)}
            onBlur={() => {
              if (countryText.trim() !== country)
                changeView(() => setCountry(countryText.trim()));
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                changeView(() => setCountry(countryText.trim()));
              }
            }}
          />
        </label>
        <label className="fc-inline-label">
          Tipo de negocio
          <CostChoice
            label="Filtrar tipo de negocio"
            value={project}
            options={data?.projects ?? []}
            disabled={busy || !!dirtyCount}
            onChange={(v) => changeView(() => setProject(v))}
          />
          {project && (
            <button
              aria-label="Quitar filtro tipo de negocio"
              onClick={() => changeView(() => setProject(""))}
            >
              ×
            </button>
          )}
        </label>
        <label className="fc-inline-label">
          Tipo de costo
          <CostChoice
            label="Filtrar tipo de costo"
            value={unit}
            options={data?.units ?? []}
            disabled={busy || !!dirtyCount}
            onChange={(v) => changeView(() => setUnit(v))}
          />
          {unit && (
            <button
              aria-label="Quitar filtro tipo de costo"
              onClick={() => changeView(() => setUnit(""))}
            >
              ×
            </button>
          )}
        </label>
        <label className="fc-inline-label">
          {type === "INCOME" ? "Cobro" : "Pago"}
          <select
            aria-label="Filtrar estado de pago"
            value={paid}
            disabled={busy || !!dirtyCount}
            onChange={(e) => changeView(() => setPaid(e.target.value))}
          >
            <option value="">Todos</option>
            <option value="no">Pendiente</option>
            <option value="yes">
              {type === "INCOME" ? "Cobrado" : "Pagado"}
            </option>
          </select>
        </label>
        {data?.owner && (
          <div className="fc-modes" role="group" aria-label="Compartir costos">
            <button
              type="button"
              aria-expanded={share && !shareSheet}
              disabled={busy}
              onClick={() => toggleSharing("")}
            >
              Compartir libro
            </button>
            {sheet && (
              <button
                type="button"
                aria-expanded={share && shareSheet === sheet}
                disabled={busy}
                onClick={() => toggleSharing(sheet)}
              >
                Compartir hoja
              </button>
            )}
          </div>
        )}
      </header>
      <datalist id="fc-countries">
        {data?.countries.map((c) => (
          <option key={c} value={c} />
        ))}
      </datalist>
      <datalist id="fc-categories">
        {data?.categories.map((c) => (
          <option key={c} value={c} />
        ))}
      </datalist>
      {share && data?.owner && (
        <section className="fc-share">
          <strong>
            {shareSheet
              ? data.sheets.find((s) => s.id === shareSheet)?.name
              : "Compartir libro de Costos fijos"}
          </strong>
          <p className="hint">
            {shareSheet
              ? "Solo lectura de esta hoja."
              : "El permiso cubre todas las hojas de gastos e ingresos, incluidas las que se creen después."}
          </p>
          <form
            className="row"
            onSubmit={(e) => {
              e.preventDefault();
              void mutate(
                async () => {
                  await request("/sharing" + shareQuery, "POST", {
                    email: email.trim(),
                    ...(shareSheet
                      ? {}
                      : {
                          permission:
                            selectedAccount?.role === "OBSERVER"
                              ? "VIEW"
                              : permission,
                        }),
                  });
                  setMembers((await request("/sharing" + shareQuery)).members);
                  setEmail("");
                },
                "Acceso actualizado.",
                false,
              );
            }}
          >
            {shareSheet ? (
              <input
                type="email"
                aria-label="Correo para compartir"
                placeholder="Correo de una cuenta aprobada"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
              />
            ) : (
              <SheetSearchSelect
                label="Buscar persona por nombre o correo"
                placeholder="Buscar persona"
                value={email}
                options={shareAccounts.map((account) => ({
                  value: account.email,
                  label: account.name + " · " + account.email,
                }))}
                onSelect={(accountEmail) => {
                  setEmail(accountEmail);
                  setPermission(
                    members.find((member) => member.user.email === accountEmail)
                      ?.permission ?? "VIEW",
                  );
                }}
                disabled={busy}
              />
            )}
            {!shareSheet && (
              <select
                aria-label="Permiso para el libro"
                value={
                  selectedAccount?.role === "OBSERVER" ? "VIEW" : permission
                }
                disabled={busy || selectedAccount?.role === "OBSERVER"}
                onChange={(e) =>
                  setPermission(e.target.value === "EDIT" ? "EDIT" : "VIEW")
                }
              >
                <option value="VIEW">Lector</option>
                <option value="EDIT">Editor</option>
              </select>
            )}
            <button disabled={busy || !email.trim()}>Dar acceso</button>
            <button type="button" onClick={() => setShare(false)}>
              Cerrar
            </button>
          </form>
          {members.map((m) => (
            <div className="row" key={m.userId}>
              <span>
                {m.user.name} · {m.user.email} ·{" "}
                {m.permission === "EDIT" ? "Editor" : "Lector"}
              </span>
              <button
                disabled={busy}
                onClick={() =>
                  void mutate(
                    async () => {
                      await request(
                        "/sharing/" + m.userId + shareQuery,
                        "DELETE",
                      );
                      setMembers((v) => v.filter((x) => x.userId !== m.userId));
                    },
                    "Acceso retirado.",
                    false,
                  )
                }
              >
                Retirar
              </button>
            </div>
          ))}
        </section>
      )}
      <div className="fc-command-bar">
        {data?.autoSave && (
          <span role="status">
            {autoSaving
              ? "Autoguardando…"
              : dirtyCount
                ? "Cambios pendientes"
                : "Datos compartidos"}
            {lastSaved ? ` · guardado ${lastSaved}` : ""}
          </span>
        )}
        {saveError && (
          <span role="alert">
            {saveError}
            <button
              type="button"
              disabled={autoSaving}
              onClick={() => autoWriter.current()}
            >
              Comprobar y reintentar guardado
            </button>
          </span>
        )}
        <span>
          {data?.total ?? 0} registros
          {dirtyCount ? ` · ${dirtyCount} por guardar` : ""}
        </span>
        {canEdit && (
          <>
            <button onClick={() => add()}>＋ Fila</button>
            {dirtyCount > 0 && (
              <>
                {!data?.autoSave && (
                  <button className="primary" onClick={() => void save()}>
                    Guardar cambios ({dirtyCount})
                  </button>
                )}
                <button
                  onClick={() => {
                    setDirty({});
                    failedSave.current = null;
                    setSaveError("");
                    setExtras([]);
                    setActiveCell(null);
                    setGhost((v) => v + 1);
                    setError("");
                  }}
                >
                  Descartar
                </button>
              </>
            )}
          </>
        )}
        <button
          aria-label="Actualizar tabla"
          disabled={loading || busy || !!dirtyCount}
          onClick={() => setRevision((v) => v + 1)}
        >
          ↻
        </button>
        <button
          aria-expanded={catalog === "PROJECT"}
          disabled={!canEdit}
          onClick={() => {
            setCatalog(catalog === "PROJECT" ? null : "PROJECT");
          }}
        >
          Catálogo de tipos de negocio
        </button>
        <button
          aria-expanded={catalog === "UNIT"}
          disabled={!canEdit}
          onClick={() => {
            setCatalog(catalog === "UNIT" ? null : "UNIT");
          }}
        >
          Catálogo de tipos de costo
        </button>
        <button
          type="button"
          disabled={!!dirtyCount || loading || hosting}
          aria-pressed={hosting}
          onClick={() => setHosting(true)}
        >
          Servidores y hosting
        </button>
        {!hosting && (
          <CostColumnSettings
            columns={baseColumns}
            value={columnLayout}
            onChange={saveColumns}
          />
        )}
        <button
          aria-pressed={maximized}
          onClick={() => setMaximized((v) => !v)}
        >
          {maximized ? "− Restaurar tabla" : "⛶ Maximizar tabla"}
        </button>
        {selected.size > 0 && (
          <>
            <span>{selected.size} seleccionadas</span>
            {canEdit && (
              <button
                onClick={() => {
                  for (const row of rows.filter((r) => selected.has(r.key)))
                    edit(row.key, "paid", true);
                }}
              >
                Marcar {type === "INCOME" ? "cobradas" : "pagadas"}
              </button>
            )}
          </>
        )}
        <span className="fc-save-status" role="status">
          {loading
            ? "Cargando…"
            : busy
              ? "Guardando…"
              : notice ||
                (!data?.canEdit
                  ? "Solo consulta"
                  : dirtyCount
                    ? "Sin guardar"
                    : "Guardado")}
        </span>
        <details className="fc-options">
          <summary>Más</summary>
          <div>
            <form
              className="row"
              onSubmit={(e) => {
                e.preventDefault();
                void mutate(async () => {
                  const s = await request("/sheets", "POST", {
                    name: sheetName,
                  });
                  setSheet(s.id);
                  setSheetName("");
                }, "Hoja creada.");
              }}
            >
              <input
                aria-label="Nombre de nueva hoja"
                placeholder="Nueva hoja"
                value={sheetName}
                onChange={(e) => setSheetName(e.target.value)}
                maxLength={160}
                required
              />
              <button disabled={!canEdit || !!dirtyCount}>Crear hoja</button>
            </form>
            {sheet && (
              <button
                disabled={!canEdit || !!dirtyCount}
                onClick={() => {
                  setRename(!rename);
                  setSheetName(
                    data?.sheets.find((s) => s.id === sheet)?.name ?? "",
                  );
                }}
              >
                Editar hoja
              </button>
            )}
            {data?.owner && (
              <button
                disabled={busy || !!dirtyCount}
                onClick={() =>
                  void mutate(async () => {
                    await request("/sheets/initialize", "POST", {});
                  }, "Hojas listas.")
                }
              >
                Añadir hojas Asesores, Servicios, Tecnología e Impuestos
              </button>
            )}
            {type === "EXPENSE" && (
              <details>
                <summary>Traer fijos del mes anterior</summary>
                <p>
                  Se crearán pendientes en {from.slice(0, 7)}, sin duplicarlos.
                  No incluye ingresos.
                </p>
                <button
                  disabled={!canEdit || !!dirtyCount}
                  onClick={() =>
                    void mutate(async () => {
                      await request("/carry", "POST", {
                        month: from.slice(0, 7),
                      });
                    }, "Fijos trasladados; los nuevos quedan pendientes.")
                  }
                >
                  Confirmar traslado
                </button>
              </details>
            )}
          </div>
        </details>
      </div>
      {catalog && (
        <CostCatalog
          key={catalog}
          kind={catalog}
          names={(catalog === "PROJECT" ? data?.projects : data?.units) ?? []}
          canEdit={!!data?.canEdit}
          onClose={() => setCatalog(null)}
          onSave={async (names) => {
            await request("/options", "POST", { kind: catalog, names });
            setRevision((v) => v + 1);
          }}
          onRemove={async (name) => {
            await request("/options", "DELETE", { kind: catalog, name });
            setRevision((v) => v + 1);
          }}
        />
      )}
      {hosting && data && (
        <CostHosting
          onDraftChange={setHostingDirty}
          sheetId={sheet}
          sheets={data.sheets}
          projects={data.projects}
          canEdit={!!canEdit}
          owner={data.owner}
          onClose={() => setHosting(false)}
          onCatalog={() => {
            setCatalog("PROJECT");
          }}
        />
      )}
      {error && (
        <p role="alert" className="fc-error">
          {error}
        </p>
      )}
      {rename && sheet && (
        <form
          className="fc-rename row"
          onSubmit={(e) => {
            e.preventDefault();
            void mutate(async () => {
              await request("/sheets/" + sheet, "PATCH", { name: sheetName });
              setRename(false);
            }, "Hoja actualizada.");
          }}
        >
          <input
            aria-label="Renombrar hoja"
            value={sheetName}
            onChange={(e) => setSheetName(e.target.value)}
            required
          />
          <button disabled={busy}>Guardar nombre</button>
          <button type="button" onClick={() => setRename(false)}>
            Cancelar
          </button>
          <details>
            <summary>Eliminar hoja vacía</summary>
            <button
              type="button"
              onClick={() =>
                void mutate(async () => {
                  await request("/sheets/" + sheet, "DELETE");
                  setSheet("");
                  setRename(false);
                }, "Hoja vacía eliminada.")
              }
            >
              Confirmar eliminación
            </button>
          </details>
        </form>
      )}
      {data && !data.sheets.length ? (
        <div className="fc-start">
          <span>Sin registros. Prepara las hojas o crea una desde «Más».</span>
          {data.owner && (
            <button
              className="primary"
              disabled={busy}
              onClick={() =>
                void mutate(async () => {
                  await request("/sheets/initialize", "POST", {});
                }, "Hojas listas, sin datos de ejemplo.")
              }
            >
              Preparar hojas
            </button>
          )}
        </div>
      ) : (
        <div
          ref={grid}
          className="fc-grid"
          hidden={hosting}
          tabIndex={0}
          aria-label={
            type === "INCOME"
              ? "Tabla de ingresos editable"
              : "Tabla de gastos editable"
          }
          aria-busy={loading || busy}
          onCopy={(e) => {
            if (activeCell || !cellRange) return;
            const lines = [];
            for (
              let r = Math.min(cellRange.r, cellRange.r2);
              r <= Math.max(cellRange.r, cellRange.r2);
              r++
            ) {
              const values = [];
              for (
                let c = Math.min(cellRange.c, cellRange.c2);
                c <= Math.max(cellRange.c, cellRange.c2);
                c++
              )
                values.push(
                  grid.current?.querySelector<HTMLElement>(
                    `[data-row="${rows[r]?.key}"][data-col="${c}"]`,
                  )?.innerText ?? "",
                );
              lines.push(values.join("\t"));
            }
            e.preventDefault();
            e.clipboardData.setData("text/plain", lines.join("\n"));
          }}
        >
          <table
            style={{
              width:
                (widths.item ?? 60) +
                columns.reduce(
                  (sum, c) => sum + (widths[c.key] ?? c.width),
                  0,
                ) +
                125,
            }}
          >
            <colgroup>
              <col style={{ width: widths.item ?? 60 }} />
              {columns.map((c) => (
                <col key={c.key} style={{ width: widths[c.key] ?? c.width }} />
              ))}
              <col style={{ width: 125 }} />
            </colgroup>
            <thead>
              <tr className="fc-letters">
                <th />
                <>
                  {columns.map((c, i) => (
                    <th key={c.key} scope="col">
                      {String.fromCharCode(65 + i)}
                    </th>
                  ))}
                </>
                {data?.canEdit && <th />}
              </tr>
              <tr>
                <th scope="col" className="fc-item-head">
                  <input
                    type="checkbox"
                    aria-label="Seleccionar filas de esta página"
                    checked={
                      rows.filter((r) => r.row).length > 0 &&
                      rows
                        .filter((r) => r.row)
                        .every((r) => selected.has(r.key))
                    }
                    onChange={(e) =>
                      setSelected(
                        e.target.checked
                          ? new Set(rows.filter((r) => r.row).map((r) => r.key))
                          : new Set(),
                      )
                    }
                  />
                  <span>#</span>
                  <span
                    role="separator"
                    aria-label="Ancho de ítem"
                    aria-orientation="vertical"
                    tabIndex={0}
                    className="fc-resize"
                    onPointerDown={(e) => resizeColumn(e, "item", 60)}
                    onKeyDown={(e) => {
                      if (["ArrowLeft", "ArrowRight"].includes(e.key)) {
                        e.preventDefault();
                        setWidths((v) => ({
                          ...v,
                          item: Math.max(
                            48,
                            (v.item ?? 60) + (e.key === "ArrowRight" ? 8 : -8),
                          ),
                        }));
                      }
                    }}
                  />
                </th>
                {columns.map((c) => (
                  <th
                    data-cost-column={c.key}
                    scope="col"
                    key={c.key}
                    style={pinnedColumn(c.key, true)}
                  >
                    <CostColumnHeader
                      columnKey={c.key}
                      label={c.name}
                      columns={baseColumns}
                      value={columnLayout}
                      onChange={saveColumns}
                    />
                    <span
                      role="separator"
                      aria-label={"Ancho de " + c.name}
                      aria-orientation="vertical"
                      tabIndex={0}
                      className="fc-resize"
                      onKeyDown={(e) => {
                        if (["ArrowLeft", "ArrowRight"].includes(e.key)) {
                          e.preventDefault();
                          setWidths((v) => ({
                            ...v,
                            [c.key]: Math.max(
                              65,
                              (v[c.key] ?? c.width) +
                                (e.key === "ArrowRight" ? 10 : -10),
                            ),
                          }));
                        }
                      }}
                      onPointerDown={(e) => {
                        e.preventDefault();
                        const el = e.currentTarget;
                        el.setPointerCapture(e.pointerId);
                        const start = e.clientX,
                          width = widths[c.key] ?? c.width;
                        const move = (event: PointerEvent) =>
                          setWidths((v) => ({
                            ...v,
                            [c.key]: Math.max(
                              65,
                              Math.min(800, width + event.clientX - start),
                            ),
                          }));
                        const end = () => {
                          el.removeEventListener("pointermove", move);
                          el.removeEventListener("pointerup", end);
                          el.removeEventListener("pointercancel", end);
                        };
                        el.addEventListener("pointermove", move);
                        el.addEventListener("pointerup", end);
                        el.addEventListener("pointercancel", end);
                      }}
                    />
                  </th>
                ))}
                <th scope="col" aria-label="Proyectos y acciones" />
              </tr>
            </thead>
            <tbody>
              {rows.map(({ key, row, entry }, r) => {
                return (
                  <Fragment key={key}>
                    <tr
                      className={
                        (dirty[key] ? "fc-dirty " : "") +
                        (selected.has(key) ? "fc-selected" : "")
                      }
                    >
                      <th scope="row" className="fc-row-number">
                        <label>
                          <input
                            type="checkbox"
                            aria-label={`Seleccionar fila ${r + 1}`}
                            disabled={!row && !dirty[key]}
                            checked={selected.has(key)}
                            onChange={(e) =>
                              setSelected((v) => {
                                const n = new Set(v);
                                if (e.target.checked) n.add(key);
                                else n.delete(key);
                                return n;
                              })
                            }
                          />
                          <span title={row?.draftIssue}>
                            {(page - 1) * 50 + r + 1}
                            {row?.isDraft ? " · Borrador" : ""}
                          </span>
                        </label>
                      </th>
                      {columns.map((c, i) => (
                        <td
                          key={c.key}
                          style={pinnedColumn(c.key)}
                          className={
                            (c.key === "amount" || c.key === "convertedAmount"
                              ? "fc-computed "
                              : "") +
                            (cellRange &&
                            r >= Math.min(cellRange.r, cellRange.r2) &&
                            r <= Math.max(cellRange.r, cellRange.r2) &&
                            i >= Math.min(cellRange.c, cellRange.c2) &&
                            i <= Math.max(cellRange.c, cellRange.c2)
                              ? "fc-range-selected"
                              : "")
                          }
                          onPointerDown={(event) => {
                            if (
                              event.button !== 0 ||
                              !canEdit ||
                              c.key === "amount" ||
                              (activeCell?.key === key && activeCell.col === i)
                            )
                              return;
                            event.preventDefault();
                            (
                              document.activeElement as HTMLElement | null
                            )?.blur();
                            editingBase.current = { key, entry: { ...entry } };
                            setActiveCell({ key, col: i });
                            requestAnimationFrame(() =>
                              grid.current
                                ?.querySelector<HTMLElement>(
                                  `[data-row="${key}"][data-col="${i}"]`,
                                )
                                ?.focus(),
                            );
                          }}
                          onClick={() => {
                            if (!canEdit || c.key === "amount") return;
                            if (activeCell?.key === key && activeCell.col === i)
                              return;
                            editingBase.current = { key, entry: { ...entry } };
                            setActiveCell({ key, col: i });
                            requestAnimationFrame(() =>
                              grid.current
                                ?.querySelector<HTMLElement>(
                                  `[data-row="${key}"][data-col="${i}"]`,
                                )
                                ?.focus(),
                            );
                          }}
                          onBlur={(event) => {
                            if (
                              !event.currentTarget.contains(
                                event.relatedTarget as Node | null,
                              )
                            )
                              setActiveCell((current) =>
                                current?.key === key && current.col === i
                                  ? null
                                  : current,
                              );
                          }}
                        >
                          {c.key === "convertedAmount" ? (
                            activeCell?.key === key && activeCell.col === i ? (
                              <div className="fc-subtotal-editor">
                                <div className="fc-money">
                                  <CostCurrencySelect
                                    row={key}
                                    col={i}
                                    label={`Moneda del subtotal fila ${r + 1}`}
                                    value={entry.targetCurrency}
                                    disabled={!canEdit}
                                    onChange={(value) =>
                                      edit(key, "targetCurrency", value)
                                    }
                                  />
                                  <output
                                    aria-label={`Resultado del subtotal fila ${r + 1}`}
                                  >
                                    {!row && !dirty[key]
                                      ? "—"
                                      : (convertedCost(
                                          computed(entry).amount,
                                          entry.bonus,
                                          entry.conversionRate,
                                          entry.currency,
                                          entry.targetCurrency,
                                        ) ?? "—")}
                                  </output>
                                </div>
                                {entry.currency !== entry.targetCurrency && (
                                  <label className="fc-subtotal-rate">
                                    1 {entry.currency} ={" "}
                                    <input
                                      aria-label={`Tasa de conversión fila ${r + 1}`}
                                      inputMode="decimal"
                                      value={entry.conversionRate ?? ""}
                                      placeholder="Tasa"
                                      readOnly={!canEdit}
                                      onChange={(e) =>
                                        edit(
                                          key,
                                          "conversionRate",
                                          e.target.value.replace(",", "."),
                                        )
                                      }
                                    />{" "}
                                    {entry.targetCurrency}
                                  </label>
                                )}
                              </div>
                            ) : (
                              <span
                                className="fc-cell-idle"
                                tabIndex={0}
                                data-row={key}
                                data-col={i}
                                aria-label={`Subtotal fila ${r + 1}`}
                                onKeyDown={(e) => keyboard(e, r, i)}
                                title="Monto más comisión/bono; pulsa para elegir la moneda del subtotal"
                              >
                                {!row && !dirty[key]
                                  ? ""
                                  : `${entry.targetCurrency} ${convertedCost(computed(entry).amount, entry.bonus, entry.conversionRate, entry.currency, entry.targetCurrency) ?? "—"}`}
                              </span>
                            )
                          ) : activeCell?.key !== key ||
                            activeCell.col !== i ? (
                            <span
                              className={
                                "fc-cell-idle" +
                                ([
                                  "concept",
                                  "notes",
                                  "project",
                                  "unit",
                                ].includes(c.key)
                                  ? " fc-cell-wrap"
                                  : "")
                              }
                              tabIndex={0}
                              data-row={key}
                              data-col={i}
                              aria-label={`${c.name} fila ${r + 1}`}
                              onKeyDown={(e) => keyboard(e, r, i)}
                              onPaste={
                                canEdit && c.key !== "amount"
                                  ? (e) => paste(e, r, i)
                                  : undefined
                              }
                            >
                              {!row && !dirty[key]
                                ? ""
                                : c.key === "paid"
                                  ? entry.paid
                                    ? type === "INCOME"
                                      ? "Cobrado"
                                      : "Pagado"
                                    : "Pendiente"
                                  : c.key === "unitPrice" || c.key === "bonus"
                                    ? `${entry.currency} ${c.key === "unitPrice" && type === "EXPENSE" && entry.quantity !== 1 ? computed(entry).amount : entry[c.key]}`
                                    : c.key === "kind"
                                      ? entry.kind === "FIXED"
                                        ? "Fijo"
                                        : "Variable"
                                      : c.key === "conversionRate"
                                        ? entry.currency ===
                                          entry.targetCurrency
                                          ? "1"
                                          : (entry.conversionRate ?? "—")
                                        : c.key === "amount"
                                          ? `${entry.currency} ${money(minor(computed(entry).amount) ?? 0n)}`
                                          : String(entry[c.key] ?? "")}
                            </span>
                          ) : c.key === "unitPrice" || c.key === "bonus" ? (
                            <div className="fc-money">
                              <CostCurrencySelect
                                label={`Moneda de ${c.name.toLowerCase()} fila ${r + 1}`}
                                value={entry.currency}
                                disabled={!canEdit}
                                onChange={(value) =>
                                  edit(key, "currency", value)
                                }
                              />
                              <input
                                data-row={key}
                                data-col={i}
                                aria-label={`${c.name} fila ${r + 1}`}
                                value={
                                  c.key === "unitPrice" &&
                                  type === "EXPENSE" &&
                                  entry.quantity !== 1
                                    ? computed(entry).amount
                                    : entry[c.key]
                                }
                                inputMode="decimal"
                                placeholder="0.00"
                                title="Escribe el importe aquí"
                                readOnly={!canEdit}
                                onChange={(e) =>
                                  edit(
                                    key,
                                    c.key,
                                    e.target.value.replace(",", "."),
                                  )
                                }
                                onPaste={
                                  canEdit ? (e) => paste(e, r, i) : undefined
                                }
                                onKeyDown={(e) => keyboard(e, r, i)}
                              />
                            </div>
                          ) : c.key === "concept" || c.key === "notes" ? (
                            <textarea
                              className="fc-text-editor"
                              data-row={key}
                              data-col={i}
                              aria-label={`${c.name} fila ${r + 1}`}
                              rows={1}
                              maxLength={c.key === "notes" ? 2000 : 160}
                              value={entry[c.key]}
                              readOnly={!canEdit}
                              ref={(el) => {
                                if (el) {
                                  el.style.height = "auto";
                                  el.style.height = `${el.scrollHeight}px`;
                                }
                              }}
                              onChange={(e) => {
                                e.target.style.height = "auto";
                                e.target.style.height = `${e.target.scrollHeight}px`;
                                edit(key, c.key, e.target.value);
                              }}
                              onKeyDown={(e) => {
                                if (
                                  (e.ctrlKey || e.metaKey) &&
                                  e.key === "Enter"
                                )
                                  keyboard(e, r, i);
                              }}
                            />
                          ) : c.key === "country" ? (
                            <CostChoice
                              value={entry.country}
                              label={`País fila ${r + 1}`}
                              row={key}
                              col={i}
                              options={countries}
                              allowCustom
                              limit={300}
                              disabled={!canEdit}
                              onChange={(value) => edit(key, "country", value)}
                              onKeyDown={(e) => keyboard(e, r, i)}
                            />
                          ) : c.key === "project" || c.key === "unit" ? (
                            <CostChoice
                              row={key}
                              col={i}
                              label={`${c.name} fila ${r + 1}`}
                              value={entry[c.key]}
                              options={
                                (c.key === "project"
                                  ? data?.projects
                                  : data?.units) ?? []
                              }
                              disabled={!canEdit}
                              onManage={() => {
                                setCatalog(
                                  c.key === "project" ? "PROJECT" : "UNIT",
                                );
                              }}
                              onChange={(v) => edit(key, c.key, v)}
                              onKeyDown={(e) => keyboard(e, r, i)}
                            />
                          ) : c.key === "paid" ? (
                            <select
                              data-row={key}
                              data-col={i}
                              aria-label={`${c.name} fila ${r + 1}`}
                              value={entry.paid ? "yes" : "no"}
                              disabled={!canEdit}
                              onKeyDown={(e) => keyboard(e, r, i)}
                              onChange={(e) =>
                                edit(key, c.key, e.target.value === "yes")
                              }
                              className={entry.paid ? "fc-paid" : "fc-pending"}
                            >
                              <option value="no">Pendiente</option>
                              <option value="yes">
                                {type === "INCOME" ? "Cobrado" : "Pagado"}
                              </option>
                            </select>
                          ) : c.key === "kind" ? (
                            <select
                              data-row={key}
                              data-col={i}
                              aria-label={`Tipo fila ${r + 1}`}
                              value={entry.kind}
                              disabled={!canEdit}
                              onChange={(e) => edit(key, c.key, e.target.value)}
                              onKeyDown={(e) => keyboard(e, r, i)}
                            >
                              <option value="FIXED">Fijo</option>
                              <option value="VARIABLE">Variable</option>
                            </select>
                          ) : (
                            <input
                              data-row={key}
                              data-col={i}
                              aria-label={`${c.name} fila ${r + 1}`}
                              type={
                                c.key === "date"
                                  ? "date"
                                  : c.key === "quantity"
                                    ? "number"
                                    : "text"
                              }
                              inputMode={
                                ["unitPrice", "amount", "bonus"].includes(c.key)
                                  ? "decimal"
                                  : undefined
                              }
                              list={
                                c.key === "category"
                                  ? "fc-categories"
                                  : undefined
                              }
                              value={
                                c.key === "amount"
                                  ? money(minor(computed(entry).amount) ?? 0n)
                                  : String(entry[c.key] ?? "")
                              }
                              readOnly={!canEdit || c.key === "amount"}
                              tabIndex={c.key === "amount" ? -1 : undefined}
                              maxLength={160}
                              min={c.key === "quantity" ? 0 : undefined}
                              step={c.key === "quantity" ? 1 : undefined}
                              onChange={(e) =>
                                edit(
                                  key,
                                  c.key,
                                  c.key === "quantity"
                                    ? Number(e.target.value)
                                    : ["currency", "targetCurrency"].includes(
                                          c.key,
                                        )
                                      ? e.target.value.toUpperCase()
                                      : e.target.value,
                                )
                              }
                              onPaste={
                                canEdit && c.key !== "amount"
                                  ? (e) => paste(e, r, i)
                                  : undefined
                              }
                              onKeyDown={(e) => keyboard(e, r, i)}
                            />
                          )}
                        </td>
                      ))}
                      <td className="fc-remove">
                        {row && (
                          <button
                            type="button"
                            title="Proyectos vinculados: dominio, descripción, URL y acceso"
                            aria-label={`Proyectos de fila ${r + 1}`}
                            aria-expanded={expandedCosts.has(row.id)}
                            disabled={pendingDetails.current.has(row.id)}
                            onClick={() => {
                              if (expandedCosts.has(row.id))
                                setExpandedCosts((old) => {
                                  const next = new Set(old);
                                  next.delete(row.id);
                                  return next;
                                });
                              else if (expandedCosts.size < 30) {
                                quietRefresh.current = true;
                                setExpandedCosts(
                                  (old) => new Set([...old, row.id]),
                                );
                              }
                            }}
                          >
                            {expandedCosts.has(row.id) ? "▾" : "▸"} Proyectos (
                            {data?.detailCounts?.find(
                              (c) => c.parentId === row.id,
                            )?.count ?? 0}
                            )
                          </button>
                        )}
                        {data?.canEdit &&
                          (remove === key ? (
                            <span>
                              <button
                                title="Confirmar eliminación"
                                disabled={busy}
                                onClick={() => {
                                  if (!row) {
                                    setExtras((v) =>
                                      v.filter((x) => x !== key),
                                    );
                                    setDirty((v) => {
                                      const n = { ...v };
                                      delete n[key];
                                      return n;
                                    });
                                    setRemove("");
                                  } else
                                    void mutate(async () => {
                                      await request(
                                        (row.isDraft
                                          ? "/drafts/"
                                          : "/entries/") + row.id,
                                        "DELETE",
                                        { version: row.version },
                                      );
                                      setDirty((v) => {
                                        const n = { ...v };
                                        delete n[key];
                                        return n;
                                      });
                                      setRemove("");
                                    }, "Fila eliminada.");
                                }}
                              >
                                ✓
                              </button>
                              <button
                                title="Cancelar eliminación"
                                onClick={() => setRemove("")}
                              >
                                ×
                              </button>
                            </span>
                          ) : (
                            <button
                              disabled={busy || loading}
                              aria-label={`Eliminar fila ${r + 1}`}
                              onClick={() => setRemove(key)}
                            >
                              ×
                            </button>
                          ))}
                      </td>
                    </tr>
                    {row && expandedCosts.has(row.id) && (
                      <tr>
                        <td colSpan={columns.length + 2}>
                          <CostDetails
                            parentId={row.id}
                            title={entry.concept || "este costo"}
                            rows={
                              data?.details?.filter(
                                (d) => d.parentId === row.id,
                              ) ?? []
                            }
                            canEdit={!!canEdit}
                            loading={!data?.detailParents?.includes(row.id)}
                            owner={!!data?.owner}
                            request={request}
                            onPendingChange={(pending) => {
                              if (pending) pendingDetails.current.add(row.id);
                              else pendingDetails.current.delete(row.id);
                              setDetailDirty(pendingDetails.current.size > 0);
                            }}
                            onRefresh={() => {
                              epoch.current++;
                              quietRefresh.current = true;
                              setRevision((v) => v + 1);
                            }}
                          />
                        </td>
                      </tr>
                    )}
                  </Fragment>
                );
              })}
              {!rows.length && (
                <tr className="fc-empty-row">
                  <th>1</th>
                  <td colSpan={columns.length + 1}>
                    {loading ? (
                      "Cargando…"
                    ) : data?.canEdit ? (
                      <button onClick={() => add()}>
                        ＋ Escribe tu primer{" "}
                        {type === "INCOME" ? "ingreso" : "gasto"}
                      </button>
                    ) : (
                      "Sin registros en este período."
                    )}
                  </td>
                </tr>
              )}
              {rows.length > 0 && canEdit && (
                <tr className="fc-append-row">
                  <th>＋</th>
                  <td colSpan={columns.length + 1}>
                    <button onClick={() => add()}>Añadir fila</button>
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}
      {sheetAction && (
        <CostSheetDialog
          key={sheetAction.action + sheetAction.sheet.id}
          action={sheetAction.action}
          sheet={sheetAction.sheet}
          from={from}
          to={to}
          request={request}
          onClose={() => setSheetAction(null)}
          onDone={(removed) => {
            if (removed && sheet === sheetAction.sheet.id) setSheet("");
            setSheetAction(null);
            setRevision((v) => v + 1);
          }}
        />
      )}
      <footer className="fc-workbook-footer">
        <nav className="fc-sheet-tabs" aria-label="Hojas de costos">
          <button
            aria-pressed={!sheet}
            disabled={busy || !!dirtyCount}
            onClick={() => changeView(() => setSheet(""))}
          >
            Totales
          </button>
          {data?.sheets.map((s) => (
            <span className="fc-sheet-tab" key={s.id}>
              <button
                aria-pressed={sheet === s.id}
                disabled={busy || !!dirtyCount}
                onClick={() => changeView(() => setSheet(s.id))}
              >
                {s.name}
              </button>
              {data.canEdit && (
                <CostSheetMenu
                  name={s.name}
                  disabled={
                    busy ||
                    autoSaving ||
                    !!dirtyCount ||
                    hostingDirty ||
                    detailDirty
                  }
                  onAction={(action) => {
                    if (action === "edit") {
                      changeView(() => setSheet(s.id));
                      requestAnimationFrame(() =>
                        grid.current
                          ?.querySelector<HTMLElement>('[data-col="0"]')
                          ?.focus(),
                      );
                    } else setSheetAction({ action, sheet: s });
                  }}
                />
              )}
            </span>
          ))}
          {canEdit && (
            <button
              title="Crear hoja desde Más"
              onClick={() =>
                grid.current?.parentElement
                  ?.querySelector<HTMLDetailsElement>(".fc-options")
                  ?.setAttribute("open", "")
              }
            >
              ＋
            </button>
          )}
        </nav>
        <span className="fc-pagination">
          <button
            aria-label="Página anterior"
            disabled={loading || busy || !!dirtyCount || page === 1}
            onClick={() => setPage((v) => v - 1)}
          >
            ‹
          </button>
          {page}/{Math.max(1, Math.ceil((data?.total ?? 0) / 50))}
          <button
            aria-label="Página siguiente"
            disabled={
              loading || busy || !!dirtyCount || page * 50 >= (data?.total ?? 0)
            }
            onClick={() => setPage((v) => v + 1)}
          >
            ›
          </button>
        </span>
      </footer>
      <div className="fc-summary-line" aria-label="Totales del período">
        {[...totals].map(([currency, t]) => (
          <span key={currency}>
            <b>{currency}</b> Ingresos <strong>{money(t.income)}</strong> ·
            Gastos <strong>{money(t.expense)}</strong> · Saldo{" "}
            <strong
              className={t.income - t.expense < 0n ? "fc-pending" : "fc-paid"}
            >
              {money(t.income - t.expense)}
            </strong>
            <small title="Dinero efectivamente cobrado y pagado">
              {" "}
              · Cobrado {money(t.collected)} · Pagado {money(t.spent)}
            </small>
          </span>
        ))}
      </div>
    </section>
  );
}
