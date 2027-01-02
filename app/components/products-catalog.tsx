"use client";
import { workbookTabUrl, parseWorkbookTabLink, workbookTabModule } from "../../lib/meta-ads/workbook-tab-link";
import dynamic from "next/dynamic";
const PendingSales = dynamic(() => import("./pending-sales").then((m) => m.PendingSales));
const FinancialHistoryImport = dynamic(() =>
  import("./financial-history-import").then((m) => m.FinancialHistoryImport),
);
import type { FinancialTableWindowMode } from "./financial-table-window";
import { MetaWorkspaceSharing } from "./meta-workspace-sharing";
import { useFinancialReadOnly } from "./financial-read-only";
import { engineRequest as generalApi } from "./generation-engine";
import {
  useEffect,
  useRef,
  useState,
  useId,
  useContext,
  useCallback,
} from "react";
import { CurrentUserId, CurrentRole } from "./role-guide";
import { financialRequest as api } from "./financial-request";
import { SheetTabColorDialog, useSheetTabColors } from "./sheet-tab-colors";
import { useSheetOrder } from "./use-sheet-order";
const InventoryCatalog = dynamic(
  () => import("./inventory-catalog").then((m) => m.InventoryCatalog),
  { loading: () => <p role="status">Cargando vista…</p> },
);
const MetaEffectiveness = dynamic(
  () => import("./meta-effectiveness").then((m) => m.MetaEffectiveness),
  { loading: () => <p role="status">Cargando vista…</p> },
);
import { DeleteAliasTable } from "./delete-alias-table";
const AdvisorsSheet = dynamic(
  () => import("./advisors-sheet").then((m) => m.AdvisorsSheet),
  { loading: () => <p role="status">Cargando vista…</p> },
);
const EffectivenessTotals = dynamic(
  () => import("./effectiveness-totals").then((m) => m.EffectivenessTotals),
  { loading: () => <p role="status">Cargando vista…</p> },
);
import {
  parsePeriodTableLink,
  type PeriodTableLink,
} from "../../lib/meta-ads/period-table-link";
import type { AdvisorPeriodView } from "../../lib/meta-ads/advisor-period-history";
import type { MetaAliasOption } from "./meta-alias-directory";
type CatalogTable = {
  id: string;
  name: string;
  aliases: MetaAliasOption[];
  visibleAliasCount?: number;
  aliasColumnName: string;
  defaultCountry: string;
  defaultCurrency: string;
};
type WorkbookAccess = {
  isOwner: boolean;
  global: "VIEW" | "EDIT" | null;
  grants: { scope: string; permission: "VIEW" | "EDIT" }[];
};
export function ProductsCatalog({
  module = "sales",
  onSalesPeriod,
  initialAdvisorPeriod,
  initialTop = false,
  embeddedShare = false,
}: {
  module?: "sales" | "inventory" | "advisors";
  onSalesPeriod?: (period: AdvisorPeriodView) => void;
  initialTop?: boolean;
  embeddedShare?: boolean;
  initialAdvisorPeriod?: AdvisorPeriodView | null;
}) {
  const moduleKind =
    module === "inventory"
      ? "INVENTORY"
      : module === "advisors"
        ? "ADVISORS"
        : "TOTALS";
  const actualRole = useContext(CurrentRole);
  const warmFinancialView = useCallback(() => {
    void import("./meta-effectiveness").catch(() => {});
  }, []);
  const [access, setAccess] = useState<WorkbookAccess | null>(null);
  const [pendingSalesOpen, setPendingSalesOpen] = useState(false);
  const [sharingScope, setSharingScope] = useState<string | null>(null);
  const root = useRef<HTMLElement>(null);
  const accessVersion = useRef("");
  const permission = (scope: string) =>
    access?.isOwner ||
    access?.global === "EDIT" ||
    access?.grants.some((g) => g.scope === scope && g.permission === "EDIT")
      ? "EDIT"
      : access?.global || access?.grants.some((g) => g.scope === scope)
        ? "VIEW"
        : null;
  const userId = useContext(CurrentUserId),
    locationKey = `effectiveness-location:v2:${userId}:${module}`;
  const [restoredLocationKey, setRestoredLocationKey] = useState<string | null>(
      null,
    ),
    [locationWarning, setLocationWarning] = useState("");
  const tabColors = useSheetTabColors(userId);
  const [colorTab, setColorTab] = useState<{ id: string; name: string } | null>(
    null,
  );
  const locationReady = restoredLocationKey === locationKey;
  const [tables, setTables] = useState<CatalogTable[]>([]),
    [selected, setSelected] = useState("diplomados"),
    [message, setMessage] = useState(""),
    [loading, setLoading] = useState(true),
    [busy, setBusy] = useState(false);
  const creatingTable = useRef(false);
  const updatePresenceCount = useCallback((tableId: string, count: number) => {
    setTables((current) =>
      current.some((t) => t.id === tableId && t.visibleAliasCount !== count)
        ? current.map((t) =>
            t.id === tableId ? { ...t, visibleAliasCount: count } : t,
          )
        : current,
    );
  }, []);
  async function createTableDirectly() {
    if (creatingTable.current || busy || !canCreate) return;
    creatingTable.current = true;
    setBusy(true);
    setMessage("");
    let committed = false;
    try {
      const t = await api("meta-ads/alias-tables", "POST", {});
      committed = true;
      appendSheet(t.id);
      await load();
      setSelected(t.id);
      setSpecialId(null);
      setEditing(null);
    } catch (error) {
      setMessage(
        (committed ? "La hoja se creó. Actualiza la lista. " : "") +
          (error instanceof Error
            ? error.message
            : "No se pudo crear la hoja."),
      );
    } finally {
      creatingTable.current = false;
      setBusy(false);
    }
  }
  type Special = {
    id: string;
    kind: "TOTALS" | "ADVISORS" | "INVENTORY";
    name: string;
    revision: number;
    config?: { selected?: string[] | null; tableId?: string };
  };
  const [periodLink, setPeriodLink] = useState<PeriodTableLink | null>(null);
  const periodSequence = useRef(0);
  const [advisorPeriodRequest, setAdvisorPeriodRequest] = useState<{
    key: number;
    period: AdvisorPeriodView;
  } | null>(null);
  const openAdvisorPeriod = (period: AdvisorPeriodView) => {
    if (!period.from || !period.since) return;
    if (module !== "sales" && onSalesPeriod) {
      onSalesPeriod(period);
      return;
    }
    setSpecialId(null);
    setSelected(period.tableId);
    setAdvisorPeriodRequest({ key: ++periodSequence.current, period });
  };
  const [specialsLoaded, setSpecialsLoaded] = useState(false);
  const specialDeletePending = useRef(false);
  const [specials, setSpecials] = useState<Special[]>([]),
    [specialId, setSpecialId] = useState<string | null>(null);
  const moduleSpecials = specials.filter((s) => s.kind === moduleKind);
  const special = moduleSpecials.find((s) => s.id === specialId);
  const totals = special?.kind === "TOTALS",
    advisorSheet = special?.kind === "ADVISORS",
    inventorySheet = special?.kind === "INVENTORY";
  const documentScope = special ? "TAB:" + special.id : "TABLE:" + selected;
  const canEdit =
    permission(documentScope) === "EDIT" || actualRole === "OWNER";
  const isOwner = access?.isOwner ?? actualRole === "OWNER";
  const canCreate = isOwner || access?.global === "EDIT";
  useFinancialReadOnly(root, !canEdit);
  useEffect(() => {
    if (!access || !specialsLoaded || loading) return;
    if (special && permission("TAB:" + special.id)) return;
    if (
      module === "sales" &&
      !specialId &&
      tables.some((t) => t.id === selected) &&
      permission("TABLE:" + selected)
    )
      return;
    const allowed = moduleSpecials.find((s) => permission("TAB:" + s.id));
    if (allowed) setSpecialId(allowed.id);
    else {
      const first =
        module === "sales"
          ? tables.find((t) => permission("TABLE:" + t.id))
          : undefined;
      if (first) {
        setSpecialId(null);
        setSelected(first.id);
      }
    }
  }, [
    access,
    specialsLoaded,
    loading,
    specialId,
    specials,
    tables,
    selected,
    module,
  ]);
  const [editing, setEditing] = useState<{
      id: string;
      name: string;
      special: boolean;
      revision?: number;
    } | null>(null),
    [editBusy, setEditBusy] = useState(false);
  const editPending = useRef(false),
    editCancelled = useRef(false);
  const saveTab = async () => {
    if (!editing || editPending.current || editCancelled.current) return;
    const draft = { ...editing, name: editing.name.trim() };
    const currentName = editing.special
      ? specials.find((t) => t.id === editing.id)?.name
      : tables.find((t) => t.id === editing.id)?.name;
    if (draft.name === currentName) {
      setEditing(null);
      return;
    }
    if (!draft.name || draft.name.length > 100) {
      setMessage("El nombre admite de 1 a 100 caracteres.");
      return;
    }
    editPending.current = true;
    setEditBusy(true);
    try {
      if (draft.special) {
        const updated = await api(
          "meta-ads/workbook-sheets/" + draft.id,
          "PATCH",
          { name: draft.name, revision: draft.revision },
        );
        setSpecials((old) => old.map((t) => (t.id === draft.id ? updated : t)));
      } else {
        await api("meta-ads/alias-tables/" + draft.id, "PATCH", {
          name: draft.name,
        });
        await load();
      }
      setEditing((old) => (old?.id === draft.id ? null : old));
      setMessage("");
    } catch (e) {
      setMessage((e as Error).message);
    } finally {
      editPending.current = false;
      setEditBusy(false);
    }
  };
  const editTab = (
    id: string,
    name: string,
    isSpecial = false,
    revision?: number,
  ) => {
    if (!canEdit) return;
    editCancelled.current = false;
    setEditing({ id, name, special: isSpecial, revision });
  };
  const tabEditor = (id: string) =>
    editing?.id === id ? (
      <input
        autoFocus
        aria-label="Nombre de pestaña"
        maxLength={100}
        value={editing.name}
        disabled={editBusy}
        onFocus={(e) => e.target.select()}
        onChange={(e) =>
          setEditing((old) => (old ? { ...old, name: e.target.value } : old))
        }
        onClick={(e) => e.stopPropagation()}
        onBlur={() => void saveTab()}
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            editCancelled.current = true;
            setEditing(null);
          } else if (e.key === "Enter") {
            e.preventDefault();
            void saveTab();
          } else if (e.key === "Tab") void saveTab();
        }}
      />
    ) : null;
  const addSpecial = async (kind: Special["kind"]) => {
    setBusy(true);
    setMessage("");
    try {
      const created = await api("meta-ads/workbook-sheets", "POST", { kind });
      setSpecials((old) => [...old, created]);
      setSpecialId(created.id);
    } catch (e) {
      setMessage((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const load = useCallback(async (signal?: AbortSignal) => {
    const snapshot: { tables: CatalogTable[]; sheets: Special[]; access: WorkbookAccess } =
      await api("meta-ads/workbook-sheets?mode=workspace", "GET", undefined, { signal });
    if (signal?.aborted) return;
    const { tables, sheets, access } = snapshot;
    setTables(tables);
    setSpecials(sheets);
    setAccess(access);
    accessVersion.current = JSON.stringify([access.isOwner, access.global, [...access.grants].sort((a, b) => a.scope.localeCompare(b.scope))]);
    setSelected((old) => tables.some((table) => table.id === old) ? old : (tables[0]?.id ?? ""));
    setSpecialsLoaded(true);
  }, []);
  useEffect(() => {
    const controller = new AbortController();
    let pending = true;
    void load(controller.signal).catch((error) => {
      if (!controller.signal.aborted) setMessage(error.message);
    }).finally(() => {
      pending = false;
      if (!controller.signal.aborted) setLoading(false);
    });
    const update = async () => {
      if (document.visibilityState !== "visible" || pending) return;
      pending = true;
      try {
        const access = await generalApi("meta-ads/effectiveness-access", "GET", undefined, { signal: controller.signal });
        if (controller.signal.aborted) return;
        const signature = JSON.stringify([access.isOwner, access.global, [...access.grants].sort((a, b) => a.scope.localeCompare(b.scope))]);
        if (accessVersion.current !== signature) {
          setAccess(access);
          await load(controller.signal);
        }
      } catch (error) {
        if (!controller.signal.aborted && [401,403].includes((error as { status?: number }).status ?? 0)) {
          setAccess(null);
          setTables([]);
          setSpecials([]);
          accessVersion.current = "";
        }
      } finally { pending = false; }
    };
    const timer = window.setInterval(update, 30000);
    const sharing = () => setSharingScope("ALL");
    window.addEventListener("focus", update);
    window.addEventListener("share-effectiveness", sharing);
    return () => {
      controller.abort();
      window.clearInterval(timer);
      window.removeEventListener("focus", update);
      window.removeEventListener("share-effectiveness", sharing);
    };
  }, [load]);
  const menuId = useId(),
    menu = useRef<HTMLDivElement>(null);
  const [contextTable, setContextTable] = useState<{
      id: string;
      name: string;
      kind?: Special["kind"];
      revision?: number;
    } | null>(null),
    [menuPosition, setMenuPosition] = useState({ left: 8, top: 8 }),
    [deleting, setDeleting] = useState<string | null>(null);
  const contextTrigger = useRef<HTMLButtonElement | null>(null);
  const openMenu = (
    t: { id: string; name: string; kind?: Special["kind"]; revision?: number },
    x: number,
    y: number,
    trigger?: HTMLButtonElement,
  ) => {
    if (!canEdit) return;
    contextTrigger.current = trigger ?? null;
    setContextTable(t);
    setMenuPosition({
      left: Math.max(8, Math.min(x, innerWidth - 210)),
      top: Math.max(8, Math.min(y, innerHeight - 170)),
    });
    requestAnimationFrame(() => {
      menu.current?.showPopover();
      const bounds = menu.current?.getBoundingClientRect();
      if (bounds) setMenuPosition({left:Math.max(8,Math.min(x,innerWidth-bounds.width-8)),top:Math.max(8,Math.min(y,innerHeight-bounds.height-8))});
      menu.current
        ?.querySelector<HTMLElement>('[role="menuitem"]')
        ?.focus({ preventScroll: true });
    });
  };
  const deleteSpecial = async (
    id: string,
    name: string,
    kind: Special["kind"],
  ) => {
    if (specialDeletePending.current) return;
    specialDeletePending.current = true;
    setBusy(true);
    setMessage("");
    try {
      const review = await api(
        "meta-ads/workbook-sheets/" + id + "/delete-preview",
      );
      if (
        review.sheet.id !== id ||
        review.sheet.name !== name ||
        review.sheet.kind !== kind
      )
        throw Error(
          "La pestaña cambió. Actualiza la página antes de eliminarla.",
        );
      await api("meta-ads/workbook-sheets/" + id, "DELETE", {
        token: review.token,
        confirmedName: review.sheet.name,
      });
      const next = specials.filter((s) => s.id !== id);
      setSpecials((old) => old.filter((s) => s.id !== id));
      setSpecialId((old) =>
        old === id ? (next.find((s) => s.kind === kind)?.id ?? null) : old,
      );
      setContextTable(null);
      try {
        setSpecials(await api("meta-ads/workbook-sheets?mode=directory"));
        setMessage("Pestaña eliminada. Sus registros se conservaron.");
      } catch {
        setMessage("Pestaña eliminada. Recarga para actualizar el libro.");
      }
    } catch (e) {
      setMessage(
        e instanceof Error ? e.message : "No se pudo eliminar la pestaña.",
      );
    } finally {
      specialDeletePending.current = false;
      setBusy(false);
    }
  };
  const deleted = async () => {
    try {
      await load();

      setMessage("Tabla eliminada.");
    } catch {
      setMessage(
        "La tabla se eliminó, pero no se pudo recargar la lista. Actualiza la página.",
      );
    } finally {
      setDeleting(null);
      setContextTable(null);
    }
  };
  useEffect(() => {
    if (
      module !== "inventory" ||
      !specialsLoaded ||
      locationReady ||
      (parsePeriodTableLink(new URLSearchParams(window.location.search)) || parseWorkbookTabLink(new URLSearchParams(window.location.search)))
    )
      return;
    try {
      const raw = JSON.parse(
        sessionStorage.getItem(locationKey) ||
          localStorage.getItem(locationKey) ||
          localStorage.getItem(`effectiveness-location:v1:${userId}`) ||
          "null",
      );
      const saved = specials.find(
        (s) => s.id === raw?.specialId && s.kind === "INVENTORY",
      );
      if (saved) {
        setSpecialId(saved.id);
        setRestoredLocationKey(locationKey);
      }
    } catch {}
  }, [specialsLoaded, specials, locationReady, locationKey, module, userId]);
  const [view, setView] = useState<"manual" | "automatic">("manual");
  const [tableWindowMode, setTableWindowMode] =
    useState<FinancialTableWindowMode>("inline");
  useEffect(() => {
    if (loading || !specialsLoaded || locationReady) return;
    const tabLink = parseWorkbookTabLink(new URLSearchParams(window.location.search));
    if (tabLink && workbookTabModule(tabLink.kind) === module) {
      const target = tabLink.kind === "TABLE" ? tables.find(t => t.id === tabLink.id) : moduleSpecials.find(t => t.id === tabLink.id && t.kind === tabLink.kind);
      if (target && permission(tabLink.kind === "TABLE" ? "TABLE:" + target.id : "TAB:" + target.id)) {
        if (tabLink.kind === "TABLE") { setSelected(target.id); setSpecialId(null); }
        else setSpecialId(target.id);
        setRestoredLocationKey(locationKey);
        return;
      }
      setMessage("La hoja solicitada no está disponible o ya no tienes acceso.");
    }
    try {
      let saved: string | null = null;
      try {
        saved = sessionStorage.getItem(locationKey);
      } catch {}
      if (saved === null)
        try {
          saved =
            localStorage.getItem(locationKey) ??
            localStorage.getItem(`effectiveness-location:v1:${userId}`);
        } catch {}
      const raw = JSON.parse(saved || "null");
      if (raw && typeof raw === "object" && !Array.isArray(raw)) {
        const tableId =
          typeof raw.tableId === "string" &&
          tables.some((t) => t.id === raw.tableId)
            ? raw.tableId
            : (tables[0]?.id ?? "");
        const storedSpecial =
          typeof raw.specialId === "string"
            ? moduleSpecials.find((t) => t.id === raw.specialId)
            : undefined;
        const replacement =
          !storedSpecial && typeof raw.specialId === "string"
            ? moduleSpecials.find((t) => t.kind === raw.kind)
            : undefined;
        setSelected(tableId);
        setSpecialId(
          storedSpecial?.id ??
            replacement?.id ??
            (module !== "sales" ? moduleSpecials[0]?.id : null) ??
            null,
        );
        if (raw.view === "manual" || raw.view === "automatic")
          setView(raw.view);
      }
    } catch {
      setLocationWarning(
        "No se pudo recuperar la última pestaña de este navegador.",
      );
    }
    if (module !== "sales")
      setSpecialId((old) =>
        moduleSpecials.some((t) => t.id === old)
          ? old
          : (moduleSpecials[0]?.id ?? null),
      );
    const requested =
      module === "sales"
        ? parsePeriodTableLink(new URLSearchParams(window.location.search))
        : null;
    if (requested) {
      const linkedTable = tables.find((t) => t.id === requested.tableId);
      if (
        linkedTable &&
        (!requested.aliasId ||
          linkedTable.aliases.some((a) => a.id === requested.aliasId))
      ) {
        setSelected(requested.tableId);
        setSpecialId(null);
        setPeriodLink(requested);
      } else
        setMessage(
          "La hoja o el inventario del período ya no están disponibles.",
        );
    }
    setRestoredLocationKey(locationKey);
  }, [
    loading,
    specialsLoaded,
    locationReady,
    locationKey,
    tables,
    specials,
    module,
    userId,
  ]);
  useEffect(() => {
    if (!locationReady || loading || !specialsLoaded) return;
    const saved = JSON.stringify({
      tableId: selected,
      specialId: special?.id ?? null,
      kind: special?.kind ?? "TABLE",
      view,
    });
    let stored = false;
    try {
      sessionStorage.setItem(locationKey, saved);
      stored = true;
    } catch {}
    try {
      localStorage.setItem(locationKey, saved);
      stored = true;
    } catch {}
    setLocationWarning(
      stored
        ? ""
        : "El navegador no permite guardar la pestaña abierta; al recargar podría abrir otra hoja.",
    );
  }, [
    locationReady,
    loading,
    specialsLoaded,
    locationKey,
    selected,
    special?.id,
    special?.kind,
    view,
  ]);
  const [advisors, setAdvisors] = useState<
    { id: string; name: string; label?: string }[]
  >([]);
  const loadAdvisors = async () => setAdvisors(await api("meta-ads/advisors"));
  useEffect(() => {
    if (
      module === "sales" &&
      initialAdvisorPeriod &&
      locationReady &&
      tables.some((t) => t.id === initialAdvisorPeriod.tableId)
    )
      openAdvisorPeriod(initialAdvisorPeriod);
  }, [initialAdvisorPeriod, locationReady, module]);
  const needsAdvisors =
    module === "sales" &&
    locationReady &&
    !loading &&
    specialsLoaded &&
    !inventorySheet &&
    !totals &&
    !advisorSheet;
  useEffect(() => {
    if (!needsAdvisors) return;
    let active = true;
    void api("meta-ads/advisors")
      .then((v) => {
        if (active) setAdvisors(v);
      })
      .catch((e) => {
        if (active) setMessage(e.message);
      });
    return () => {
      active = false;
    };
  }, [needsAdvisors]);
  const {
    ids: sheetOrder,
    move: moveSheet,
    warning: orderWarning,
    append: appendSheet,
  } = useSheetOrder(tables);
  const orderedTables = sheetOrder.map((id) =>
    tables.find((t) => t.id === id)!,
  );
  const dragged = useRef<string | null>(null);
  const [dragging, setDragging] = useState<string | null>(null),
    [drop, setDrop] = useState<{ id: string; after: boolean } | null>(null),
    [orderMessage, setOrderMessage] = useState("");
  const reorder = (from: string, to: string, after = false) => {
    if (moveSheet(from, to, after))
      setOrderMessage(
        `Hoja ${tables.find((t) => t.id === from)?.name} reordenada.`,
      );
  };
  const table = tables.find((t) => t.id === selected);
  const sheetTabs = (
    <nav
      className="sheet-tabs"
      aria-label={`Pestañas de ${module === "sales" ? "Ventas" : module === "inventory" ? "Inventario" : "Asesores"}`}
    >
      <div
        className="sheet-tab-list sheet-special-tabs"
        role="tablist"
        aria-label="Pestañas del libro"
      >
        {embeddedShare && access?.isOwner && (
          <button type="button" onClick={() => window.dispatchEvent(new Event("share-effectiveness"))}>Compartir Ventas</button>
        )}
        {module === "sales" && (access?.isOwner || access?.global === "EDIT" ||
          access?.grants.some((grant) => grant.scope.startsWith("TABLE:") && grant.permission === "EDIT")) && (
          <button type="button" aria-haspopup="dialog" onClick={() => setPendingSalesOpen(true)}>Pendientes</button>
        )}
        {([moduleKind] as const).map((kind) => (
          <span className="sheet-tab-group" key={kind}>
            {specials
              .filter((s) => s.kind === kind)
              .map((t) => (
                <span key={t.id} className="sheet-tab-wrap">
                  <button
                    style={tabColors.style(t.id)}
                    data-custom-tab-color={
                      !!tabColors.colors[t.id] || undefined
                    }
                    role="tab"
                    className={
                      "sheet-tab-" +
                      (kind === "TOTALS"
                        ? "totals"
                        : kind === "ADVISORS"
                          ? "advisors"
                          : "inventory") +
                      (editing?.id === t.id ? " sr-only" : "")
                    }
                    aria-selected={specialId === t.id}
                    title="Clic derecho para abrir en otra pestaña, cambiar color, editar nombre o eliminar la pestaña"
                    onContextMenu={(e) => {
                      e.preventDefault();
                      openMenu(t, e.clientX, e.clientY, e.currentTarget);
                    }}
                    onKeyDown={(e) => {
                      if (
                        e.key === "ContextMenu" ||
                        (e.shiftKey && e.key === "F10")
                      ) {
                        e.preventDefault();
                        const r = e.currentTarget.getBoundingClientRect();
                        openMenu(t, r.left, r.bottom, e.currentTarget);
                      }
                    }}
                    onClick={() => {
                      setRestoredLocationKey(locationKey);
                      setSpecialId(t.id);
                      setMessage("");
                      setEditing(null);
                    }}
                  >
                    {t.name}
                  </button>
                  {tabEditor(t.id)}
                </span>
              ))}
            <button
              className="sheet-add-tab"
              hidden={!canCreate}
              disabled={busy || !specialsLoaded}
              aria-label={`Agregar pestaña de ${kind === "TOTALS" ? "Totales" : kind === "ADVISORS" ? "Asesores" : "Inventario"}`}
              title={`Agregar ${kind === "TOTALS" ? "Totales" : kind === "ADVISORS" ? "Asesores" : "Inventario"}`}
              onClick={() => void addSpecial(kind)}
            >
              +
            </button>
          </span>
        ))}
      </div>
      {module === "sales" && (
        <div
          className={
            "sheet-tab-list sheet-financial-tabs" +
            (!orderedTables.some((t) => permission("TABLE:" + t.id)) &&
            !canCreate
              ? " sheet-financial-tabs-empty"
              : "")
          }
          role="tablist"
          aria-label="Hojas de datos"
        >
          {orderedTables
            .filter((t) => permission("TABLE:" + t.id))
            .map((t) => (
              <span key={t.id} className="sheet-tab-wrap">
                <button
                  role="tab"
                  style={tabColors.style(t.id)}
                  data-custom-tab-color={!!tabColors.colors[t.id] || undefined}
                  aria-selected={
                    !totals &&
                    !advisorSheet &&
                    !inventorySheet &&
                    selected === t.id
                  }
                  className={
                    "sheet-tab-alias" + (editing?.id === t.id ? " sr-only" : "")
                  }
                  draggable
                  data-sheet-id={t.id}
                  onPointerEnter={warmFinancialView}
                  onFocus={warmFinancialView}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    openMenu(t, e.clientX, e.clientY, e.currentTarget);
                  }}
                  data-dragging={dragging === t.id || undefined}
                  data-drop-edge={
                    drop?.id === t.id
                      ? drop.after
                        ? "after"
                        : "before"
                      : undefined
                  }
                  title={t.visibleAliasCount === undefined ? t.name : `${t.visibleAliasCount} diplomados presentes en esta hoja, incluidos los desactivados fijados; no cuenta retirados ni duplica países. Clic derecho para editar; arrastra para ordenar.`}
                  onDragStart={(e) => {
                    dragged.current = t.id;
                    setDragging(t.id);
                    e.dataTransfer.effectAllowed = "move";
                    e.dataTransfer.setData("text/plain", t.id);
                  }}
                  onDragOver={(e) => {
                    if (!dragged.current) return;
                    e.preventDefault();
                    e.dataTransfer.dropEffect = "move";
                    const rect = e.currentTarget.getBoundingClientRect(),
                      after = e.clientX > rect.left + rect.width / 2;
                    setDrop((old) =>
                      old?.id === t.id && old.after === after
                        ? old
                        : { id: t.id, after },
                    );
                  }}
                  onDrop={(e) => {
                    e.preventDefault();
                    const rect = e.currentTarget.getBoundingClientRect();
                    if (dragged.current)
                      reorder(
                        dragged.current,
                        t.id,
                        e.clientX > rect.left + rect.width / 2,
                      );
                    dragged.current = null;
                    setDragging(null);
                    setDrop(null);
                  }}
                  onDragEnd={() => {
                    dragged.current = null;
                    setDragging(null);
                    setDrop(null);
                  }}
                  onKeyDown={(e) => {
                    if (
                      e.key === "ContextMenu" ||
                      (e.shiftKey && e.key === "F10")
                    ) {
                      e.preventDefault();
                      const r = e.currentTarget.getBoundingClientRect();
                      openMenu(t, r.left, r.bottom, e.currentTarget);
                      return;
                    }
                    if (
                      !e.altKey ||
                      !["ArrowLeft", "ArrowRight"].includes(e.key)
                    )
                      return;
                    e.preventDefault();
                    const index = sheetOrder.indexOf(t.id),
                      target =
                        sheetOrder[index + (e.key === "ArrowRight" ? 1 : -1)];
                    if (target) {
                      const button = e.currentTarget;
                      reorder(t.id, target, e.key === "ArrowRight");
                      requestAnimationFrame(() =>
                        button.focus({ preventScroll: true }),
                      );
                    }
                  }}
                  onClick={() => {
                    setSelected(t.id);
                    setSpecialId(null);
                    setEditing(null);
                    setMessage("");
                  }}
                >
                  {t.name}{t.visibleAliasCount === undefined ? "" : ` (${t.visibleAliasCount})`}
                </button>
                {tabEditor(t.id)}
              </span>
            ))}
          <button
            className="sheet-add-tab"
            hidden={!canCreate}
            disabled={busy}
            onClick={() => void createTableDirectly()}
          >
            + Tabla
          </button>
        </div>
      )}
    </nav>
  );
  const documentShare = isOwner ? (
    <div className="sheet-document-actions">
      <FinancialHistoryImport />
      <button
        type="button"
        className="sheet-document-share"
        title={"Compartir " + (special?.name ?? table?.name ?? "esta hoja")}
        onClick={() => setSharingScope(documentScope)}
      >
        Compartir hoja
      </button>
    </div>
  ) : null;
  const pendingDialog = pendingSalesOpen ? <PendingSales onClose={() => setPendingSalesOpen(false)} /> : null;
  if (!access)
    return (
      <section
        className={`products-catalog effectiveness-workbook financial-module financial-module-${module}`}
      >
        <p role="status">Verificando acceso…</p>
      </section>
    );
  if (access && !isOwner && !permission(documentScope))
    return (
      <section
        ref={root}
        className={`products-catalog effectiveness-workbook financial-module financial-module-${module}`}
      >
        {access.grants.length ? sheetTabs : null}
        {pendingDialog}
        <p role="status" className="notice">
          {access.grants.length
            ? "Selecciona un documento compartido para continuar."
            : "No tienes documentos compartidos de Efectividad."}
        </p>
        <button type="button" onClick={() => window.location.reload()}>
          Actualizar acceso
        </button>
      </section>
    );
  return (
    <section
      ref={root}
      data-effectiveness-document={documentScope}
      data-financial-read-only={!canEdit || undefined}
      className={`products-catalog effectiveness-workbook financial-module financial-module-${module}`}
    >
      {sharingScope && isOwner && (
        <MetaWorkspaceSharing
          scope={sharingScope}
          onClose={() => setSharingScope(null)}
        />
      )}
      {!isOwner && (
        <p className="sheet-share-status">
          {canEdit ? "Puede editar" : "Solo lectura"}
        </p>
      )}
      {sheetTabs}
      {pendingDialog}
      {module === "sales" &&
        locationReady &&
        !totals &&
        !advisorSheet &&
        !inventorySheet && (
          <div className="sheet-book-bar">
            {!totals && !advisorSheet && !inventorySheet && (
              <div
                className="row sheet-view-buttons"
                aria-label="Vista de la hoja"
              >
                <button
                  className={
                    "sheet-mode-manual" + (view === "manual" ? " primary" : "")
                  }
                  aria-pressed={view === "manual"}
                  onClick={() => setView("manual")}
                >
                  Vista manual
                </button>
                <button
                  className={
                    "sheet-mode-automatic" +
                    (view === "automatic" ? " primary" : "")
                  }
                  aria-pressed={view === "automatic"}
                  onClick={() => setView("automatic")}
                >
                  Vista automática
                </button>
              </div>
            )}
            {documentShare}
          </div>
        )}

      {message && (
        <p className="sheet-message" role="status">
          {message}
        </p>
      )}
      {loading && !inventorySheet && (
        <p role="status" className="sheet-loading-status">
          Cargando tablas…
        </p>
      )}
      {!loading && !locationReady && (
        <p role="status">Abriendo la última hoja…</p>
      )}
      {locationWarning && (
        <p className="sheet-message" role="status">
          {locationWarning}
        </p>
      )}
      {orderWarning && (
        <p className="sheet-message" role="status">
          {orderWarning}
        </p>
      )}
      <span className="sr-only" role="status">
        {orderMessage}
      </span>
      {locationReady &&
        !loading &&
        !special &&
        (module !== "sales" ||
          !tables.some((t) => permission("TABLE:" + t.id))) && (
          <div className="sheet-empty-workbook">
            <p>No hay pestañas en esta sección. Usa + para crear una.</p>
          </div>
        )}
      {locationReady && inventorySheet && (
        <InventoryCatalog
          key={special!.id}
          listId={special!.id}
          listName={special!.name}
          inventoryLists={moduleSpecials.filter((list) => list.kind === "INVENTORY" && list.id !== special!.id && permission("TAB:" + list.id))}
          canEdit={canEdit}
          initialTop={initialTop}
          tables={orderedTables}
          initialTableId={table?.id ?? ""}
          sheetTabs={null}
          toolbarActions={documentShare}
          onChanged={load}
          onOpenInventory={(id) => setSpecialId(id)}
        />
      )}
      {locationReady && advisorSheet && !inventorySheet && (
        <AdvisorsSheet
          canEdit={canEdit}
          key={special!.id}
          listId={special!.id}
          tables={orderedTables}
          initialTableId={table?.id ?? "all"}
          sheetTabs={null}
          toolbarActions={documentShare}
          onChanged={loadAdvisors}
          onOpenPeriod={openAdvisorPeriod}
        />
      )}
      {locationReady && totals && !advisorSheet && !inventorySheet && (
        <EffectivenessTotals
          key={special!.id}
          listId={special!.id}
          tables={orderedTables}
          initialTableId={table?.id ?? ""}
          initialSelected={
            !isOwner ? (special?.config?.selected ?? null) : undefined
          }
          sheetTabs={null}
          toolbarActions={documentShare}
        />
      )}
      {module === "sales" &&
        locationReady &&
        table &&
        permission("TABLE:" + table.id) &&
        !totals &&
        !advisorSheet &&
        !inventorySheet && (
          <MetaEffectiveness
            readOnly={!canEdit}
            key={table.id}
            inventoryLists={specials.filter((s) => s.kind === "INVENTORY")}
            view={view}
            onViewChange={setView}
            tableWindowMode={tableWindowMode}
            onTableWindowModeChange={setTableWindowMode}
            onChooseTable={(id) => {
              setSelected(id);
              setSpecialId(null);
              setEditing(null);
              setMessage("");
            }}
            advisors={advisors}
            sheetTabs={null}
            tables={orderedTables}
            tableId={table.id}
            aliases={table.aliases}
            settings={table}
            onNamesChanged={load}
            onPresenceChanged={updatePresenceCount}
            onOpenAdvisorPeriod={openAdvisorPeriod}
            advisorPeriodRequest={advisorPeriodRequest}
            onAdvisorPeriodHandled={() => setAdvisorPeriodRequest(null)}
            initialPeriodLink={periodLink}
          />
        )}
      <div
        id={menuId}
        ref={menu}
        popover="auto"
        className="sheet-table-context-menu"
        role="menu"
        aria-label="Opciones de tabla"
        style={menuPosition}
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            e.preventDefault();
            e.stopPropagation();
            menu.current?.hidePopover();
            contextTrigger.current?.focus({ preventScroll: true });
            return;
          }
          if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(e.key)) return;
          e.preventDefault();
          const buttons = [
              ...e.currentTarget.querySelectorAll<HTMLElement>(
                '[role="menuitem"]:not([disabled])',
              ),
            ],
            index = buttons.indexOf(
              document.activeElement as HTMLElement,
            );
          const next =
            e.key === "Home"
              ? 0
              : e.key === "End"
                ? buttons.length - 1
                : (index + (e.key === "ArrowDown" ? 1 : -1) + buttons.length) %
                  buttons.length;
          buttons[next]?.focus();
        }}
      >
        {contextTable && <a role="menuitem" href={workbookTabUrl({id:contextTable.id,kind:contextTable.kind ?? "TABLE"})} target="_blank" rel="noopener noreferrer" onClick={() => menu.current?.hidePopover()}>Abrir en una nueva pestaña</a>}
        <button
          type="button"
          role="menuitem"
          onClick={() => {
            menu.current?.hidePopover();
            if (!contextTable) return;
            if (contextTable.kind) setSpecialId(contextTable.id);
            else {
              setSelected(contextTable.id);
              setSpecialId(null);
            }
            setMessage("");
            editTab(
              contextTable.id,
              contextTable.name,
              !!contextTable.kind,
              contextTable.revision,
            );
          }}
        >
          Editar nombre
        </button>
        <button
          type="button"
          role="menuitem"
          onClick={() => {
            menu.current?.hidePopover();
            if (contextTable)
              setColorTab({ id: contextTable.id, name: contextTable.name });
          }}
        >
          Cambiar color
        </button>
        {contextTable && (
          <button
            type="button"
            role="menuitem"
            className="danger"
            disabled={busy}
            onClick={() => {
              menu.current?.hidePopover();
              if (contextTable?.kind)
                void deleteSpecial(
                  contextTable.id,
                  contextTable.name,
                  contextTable.kind,
                );
              else if (contextTable) setDeleting(contextTable.id);
            }}
          >
            {contextTable.kind ? "Eliminar pestaña" : "Eliminar tabla"}
          </button>
        )}
      </div>
      {tabColors.warning && (
        <p role="status" className="notice">
          {tabColors.warning}
        </p>
      )}
      {colorTab && (
        <SheetTabColorDialog
          key={colorTab.id}
          name={colorTab.name}
          color={tabColors.colors[colorTab.id]}
          onApply={(color) => tabColors.setColor(colorTab.id, color)}
          onClose={() => {
            setColorTab(null);
            requestAnimationFrame(() =>
              contextTrigger.current?.focus({ preventScroll: true }),
            );
          }}
        />
      )}
      {deleting && (
        <DeleteAliasTable
          tableId={deleting}
          onClose={() => setDeleting(null)}
          onDeleted={deleted}
        />
      )}
    </section>
  );
}
