"use client";
import { connectionQuotaHealth, connectionCheckMessage } from "../../lib/meta-ads/connection-health";
import { MetaAdImage } from "./meta-ad-image";
import { PulpoDiplomaObservations } from "./pulpo-diploma-observations";
import dynamic from "next/dynamic";
import { MetaCountryCampaigns } from "./meta-country-campaigns";
import type { LinkedCampaignCountryCount } from "../../lib/meta-ads/linked-campaign-counts";
import { createPortal } from "react-dom";
import { studioRequest } from "./inventory-meta-picker";
import type { PendingInventoryCampaign } from "../../lib/meta-ads/pending-campaigns";
import { notifyAdvisorSalesChanged } from "./advisor-sales-events";
import { invalidateGroupDirectories } from "./inventory-group-directory-cache";
import { isObservedPartialPeriod, observedPeriodCost } from "../../lib/meta-ads/period-display";
import { applyMetaStatusAck, matchesMetaStatusFilter, type MetaStatusAck } from "../../lib/meta-ads/status-ack";
import { MetaKeywordSearch } from "./meta-keyword-search";
import { campaignMetaTiming } from "../../lib/meta-ads/campaign-meta-timing";
import { CampaignTiming } from "./campaign-timing";
import {
  formatMetaMoney,
  formatMetaDate,
  localMetaDay as localDay,
} from "../../lib/meta-ads/display-format";
import { joinPendingMetaRead } from "../../lib/meta-ads/pending-read";
import { campaignEvaluationWindow } from "../../lib/meta-ads/campaign-evaluation-window";
import { EvaluationDateControl } from "./evaluation-date-control";
import { MetaEvaluationOrder } from "./meta-evaluation-order";
import {
  FinancialTableWindow,
  type FinancialTableWindowMode,
} from "./financial-table-window";
import { MetaSelectionDetail } from "./meta-selection-detail";
import { MetaCampaignAssessment } from "./meta-campaign-assessment";
import { SheetSearchSelect } from "./sheet-search-select";
import { MetaWorkspaceSharing } from "./meta-workspace-sharing";
import { countryName, countryOptions } from "../../lib/meta-ads/countries";
import { fetchJsonResponse, readJsonResponse } from "../../lib/http-response";
import { metaObjectURL } from "../../lib/meta-ads/meta-link";
import { useMetaStableViewport } from "./meta-stable-viewport";
import {
  useCallback,
  useEffect,
  useState,
  useRef,
  type ReactNode,
} from "react";
import {
  MetaMarketingOAuth,
  MetaOAuthQuickConnect,
  type MarketingOAuthInfo,
} from "./meta-marketing-oauth";
import { MetaConnectionScope } from "./meta-connection-scope";
import { MetaConnectionAccess } from "./meta-connection-access";
import { MetaAnalysisPeriod } from "./meta-analysis-period";
import { type MetaAliasOption } from "./meta-alias-directory";
import { MetaVisibleRefresh } from "./meta-visible-refresh";
import { MetaStatusSwitch } from "./meta-status-switch";
import { MetaDataFreshness } from "./meta-data-freshness";
import { MetaSyncNotice } from "./meta-sync-notice";
import { MetaDailyDetail } from "./meta-daily-detail";
import { MetaAliasAction } from "./meta-alias-action";
import { MetaSalesCounter } from "./meta-sales-counter";
import { MetaSummaryCounters } from "./meta-summary-counters";
import type { MetaSummary } from "../../lib/meta-ads/summary";
import { parseDeliveryFilters, encodeDeliveryFilters } from "../../lib/meta-ads/state-filter";
import { MetaDeliveryFilter } from "./meta-delivery-filter";
import { MetaCostOrder, MetaCostButton } from "./meta-cost-order";
import type { MetaSelection } from "../../lib/meta-ads/preferences";
import { MetaAccountPicker } from "./meta-account-picker";
import {
  matchesAccount,
  activityOptions,
  accountActivityText,
  type AccountActivity,
} from "../../lib/meta-ads/account-filters";
import { parseMetaPreferences } from "../../lib/meta-ads/preferences";
import type { SyncProgress } from "../../lib/meta-ads/sync-progress";
import { PasswordInput } from "./password-input";
import { engineRequest as api } from "./generation-engine";
type Connection = {
  id: string;
  name: string;
  transport: string;
  apiVersion: string;
  appId: string | null;
  tokenMask: string | null;
  verifiedAt: string | null;
  disconnectedAt: string | null;
  lastError: string | null;
  loginConfigId: string | null;
  appSecretConfiguredAt: string | null;
  authMethod: string | null;
  tokenExpiresAt: string | null;
  quotaBlockedUntil?: string | null;
};
type Account = {
  connectionVerifiedAt?: string|null;
  lastDataAt?: string | null;
  dataUpdatedAt?: string | null;
  lastCompletedAt?: string | null;
  coverage?: { since: string; until: string } | null;
  activity?: AccountActivity;
  progress?: SyncProgress;
  id: string;
  name: string;
  connectionId: string;
  connection?: {
    transport: string;
    name: string;
    revision: number;
    verifiedAt: string | null;
    disconnectedAt: string | null;
  };
  currency: string;
  timezone: string;
  businessId: string | null;
  businessName: string | null;
  enabled: boolean;
  metric: string;
  targetCost: string | null;
  minResults: number;
  intervalMinutes: number;
  syncedAt: string | null;
  syncError: string | null;
  canSync: boolean;
  syncState: { phase: number | null };
  sources?: {
    connectionId: string;
    connection: {
      name: string;
      transport: string;
      disconnectedAt: string | null;
    };
  }[];
};
type Period = {
  metaAvailable?: boolean;
  reportedMeta?: boolean;
  metaPartial?: boolean;
  sales?: import("../../lib/meta-ads/campaign-performance").CampaignSalesPeriod;
  cost: number | null;
  spend: number;
  results: number;
  state: string;
  since: string;
  until: string;
};
const MetaReplacementWindow=dynamic(()=>import("./meta-replacement-window").then(m=>m.MetaReplacementWindow));
const MetaInventoryReplacement = dynamic(() => import("./inventory-sheet-replacement").then(m=>m.InventorySheetReplacement));
export type Item = {
  aliasId: string | null;
  aliasCountry?: string | null;
  advisorId?: string | null;
  alias: MetaAliasOption | null;
  id: string;
  name: string;
  level: string;
  accountId: string;
  campaignId: string;
  adsetId: string;
  campaignName: string;
  adsetName: string;
  accountName: string;
  currency: string;
  timezone: string;
  businessName: string | null;
  status: string;
  campaignTask?: "NONE" | "CREATE" | "STOP" | "FLOW" | "SYNC";
  effectiveStatus: string;
  objective: string | null;
  thumbnailUrl: string | null;
  seenAt: string;
  statusStale?: boolean;
  metric: string;
  metricName: string;
  periods: Record<string, Period>;
  firstDelivery: string | null;
  lastDelivery: string | null;
  ageDays: number | null;
  ageFromCreation?: boolean;
  activeDays: number;
  historyPartial: boolean;
  historyPending?: boolean;
  historyUpdatedAt?: string | null;
  createdTime: string | null;
  scheduledStart: string | null;
  syncedAt: string | null;
  changePercent: number | null;
  rating: string;
  pausedCandidate: boolean;
};

const metrics = [
  ["AUTO", "Automático · detectar tipo de resultado"],
  ["MESSAGES", "Conversaciones iniciadas"],
  ["LEADS", "Clientes potenciales"],
  ["PURCHASES", "Compras"],
  ["LINK_CLICKS", "Clics en enlaces"],
];
const periods = [
  ["today", "Hoy"],
  ["7", "7 días"],
  ["15", "15 días"],
  ["30", "30 días"],
  ["lifetime", "Desde el inicio"],
];
const costLabels: Record<string, string> = {
  MESSAGES: "Costo por conversación iniciada",
  LEADS: "Costo por cliente potencial",
  PURCHASES: "Costo por compra",
  LINK_CLICKS: "Costo por clic",
  UNKNOWN: "Costo por resultado no identificado",
};
const deliveryLabels: Record<string, string> = {
  ACTIVE: "Activo",
  PAUSED: "Desactivado (pausado)",
  CAMPAIGN_PAUSED: "Desactivado por campaña",
  ADSET_PAUSED: "Desactivado por conjunto",
  PENDING_REVIEW: "En revisión",
  DISAPPROVED: "Rechazado",
  WITH_ISSUES: "Con problemas",
  DELETED: "Eliminado",
  ARCHIVED: "Archivado",
  NOT_RETURNED: "No disponible",
};
const ratings: Record<string, string> = {
  STALE: "Datos atrasados · sincronizar",
  GOOD: "Buen rendimiento",
  WATCH: "En observación",
  CRITICAL: "Crítico",
  DETERIORATING: "Deterioro",
  INSUFFICIENT: "Datos insuficientes",
  ENOUGH_DATA: "Volumen suficiente · define una meta",
};
function MetaObjectLink({ item }: { item: Item }) {
  const href = metaObjectURL(item);
  return href ? (
    <a
      className="meta-external-link"
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      title={`Abrir ${item.name} en el administrador de anuncios`}
    >
      Ver en Meta ↗
    </a>
  ) : null;
}
const money = formatMetaMoney;

function cost(p: Period, currency: string) {
  const partial = isObservedPartialPeriod(p);
  if (p.state === "UNAVAILABLE" && !partial) return "Informe pendiente";
  const value = observedPeriodCost(p);
  if (partial) return value !== null ? money(value, currency) + " *" : "— *";
  return value !== null
    ? money(value, currency)
    : p.state === "NO_RESULTS"
      ? "Sin resultados"
      : p.state === "INACTIVE"
        ? "Sin actividad"
        : "No disponible";
}
function campaignSales(p?: Period, start?: string | null) {
  if (!p?.sales) return null;
  const v = p.sales;
  const hint = `${date(v.since)} – ${date(v.until)}. Ventas totales registradas del diplomado y país, de todos los asesores. CAC = gasto de esta campaña / ventas totales del mismo período.${v.sharedCampaigns > 1 ? ` El mismo total se usa como referencia en ${v.sharedCampaigns} campañas; no sumar entre filas ni interpretar como atribución individual.` : ""}${v.partial ? " Faltan días de ventas; suma parcial." : ""}${start ? ` Primera circulación guardada: ${date(start)}.` : ""}`;
  return (
    <small className="meta-sale-count" title={hint}>
      {!v.linked
        ? "Sin vincular"
        : v.sales === null
          ? "Ventas: sin registro"
          : `${v.sales.toLocaleString("es-PE")}${v.partial ? "*" : ""} ventas totales`}
    </small>
  );
}
function periodSpend(p: Period | undefined, currency: string) {
  if (!p) return null;
  return (
    <small
      className="meta-period-spend"
      title={`Gasto real de Meta para ${date(p.since)} – ${date(p.until)}. Moneda de la cuenta; no presupuesto ni gasto manual. * Suma parcial: falta confirmar parte del período, no se imputan ceros.`}
    >
      Gasto {p.state === "UNAVAILABLE" && !isObservedPartialPeriod(p) ? "—" : money(p.spend, currency) + (isObservedPartialPeriod(p) ? " *" : "")}
    </small>
  );
}
function campaignEvaluation(o: Item, selectedPeriod = "14", followSelected = false) {
  if (o.level !== "campaign")
    return <span title={ratings[o.rating]}>{ratings[o.rating]}</span>;
  const today = localDay(o.timezone),
    evaluation = campaignEvaluationWindow(o.periods, selectedPeriod, today, followSelected),
    p = evaluation.period,
    v = p?.sales;
  const olderSales =
    v?.statusReason === "Sin ventas registradas"
      ? (["15", "30", "lifetime"] as const)
          .map((key) => ({ key, p: o.periods[key] }))
          .find((x) => (x.p?.sales?.sales ?? 0) > 0 && x.p.since < v.since)
      : null;
  return (
    <span className="meta-campaign-evaluation">
      <span className="meta-campaign-evaluation-main">
        <strong>
          CAC {v?.cac != null ? money(v.cac, o.currency) : "—"}
          {v?.provisional && v.cac != null ? "*" : ""}
        </strong>
        <MetaCampaignAssessment value={v} compact today={today} />
      </span>
      <small
        title={
          p
            ? `Evaluación: ${date(p.since)} – ${date(p.until)}${v?.provisional ? ". Provisional: faltan días de ventas." : ""}`
            : ""
        }
      >
        {evaluation.label} · Efect.{" "}
        {v?.effectiveness != null ? `${v.effectiveness.toFixed(2)}%` : "—"}
        {v?.provisional && v.effectiveness != null ? "*" : ""}
      </small>
      {olderSales && (
        <small
          className="muted"
          title="El CAC actual usa ventas y gasto de su mismo período. Las ventas de otro período se muestran aparte, sin mezclarlas."
        >
          {olderSales.p.sales!.sales}
          {olderSales.p.sales!.partial ? "*" : ""} ventas{" "}
          {olderSales.key === "lifetime"
            ? "desde el inicio"
            : `en ${olderSales.key} días`}
          ; sin registro en el período del CAC.
        </small>
      )}
      <small className="meta-evaluation-dates">
        {p
          ? `${date(p.since)} – ${date(p.until)}`
          : "Sin período reciente disponible"}
      </small>
    </span>
  );
}

function date(value: string | null, timezone = "UTC") {
  return formatMetaDate(value);
}

function displayTime(value: string | null) {
  return value
    ? new Date(value).toLocaleString("es-PE", { timeZone: "America/Lima" })
    : "Todavía no sincronizada";
}
function SyncIndicator({
  account,
  busy = false,
  onControl,
  onResume,
  onRefresh,
  primary = false,
  onPrimaryChange,
  onAnalyze,
  compactHeader = false,
}: {
  account: Account;
  compactHeader?: boolean;
  busy?: boolean;
  onControl?: (action: "pause" | "cancel") => void;
  onResume?: () => void;
  onRefresh?: () => void;
  primary?: boolean;
  onPrimaryChange?: (value: boolean) => void;
  onAnalyze?: () => void;
}) {
  const p = account.progress;
  if (!p || p.status === "disabled") return null;
  const ongoing = [
    "running",
    "queued",
    "stalled",
    "error",
    "paused",
    "waiting",
  ].includes(p.status);
  const controls =
    onControl && ongoing ? (
      <div className="row meta-progress-controls">
        {p.status === "paused" && onResume && !onRefresh && (
          <button type="button" disabled={busy} onClick={onResume}>
            {compactHeader ? "Reanudar" : "Reanudar sincronización"}
          </button>
        )}
        {!["paused", "error"].includes(p.status) && (
          <button
            type="button"
            disabled={busy}
            onClick={() => onControl("pause")}
          >
            {compactHeader ? "Pausar" : "Pausar sincronización"}
          </button>
        )}
        <button
          type="button"
          disabled={busy}
          className="danger"
          onClick={() => onControl("cancel")}
        >
          {compactHeader ? "Cancelar" : "Cancelar sincronización"}
        </button>
        {onRefresh && (
          <button
            type="button"
            className="meta-account-update"
            aria-label={`Actualizar cuenta ${account.name}`}
            disabled={
              busy ||
              p.status === "waiting" ||
              !account.connection?.verifiedAt ||
              !!account.connection?.disconnectedAt
            }
            title={
              p.status === "waiting"
                ? "Se actualizará al terminar la espera indicada por Meta."
                : "Actualizar esta cuenta conservando el avance recibido."
            }
            onClick={onRefresh}
          >
            {p.authorizationRequired ? "Reconectar Meta" : "Actualizar cuenta"}
          </button>
        )}
      </div>
    ) : null;
  return (
    <div className="meta-sync-progress" role="status">
      {compactHeader && (
        <div className="meta-progress-heading">
          <strong title={account.name}>{account.name}</strong>
          {onPrimaryChange && (
            <label className="check meta-account-primary">
              <input
                type="checkbox"
                checked={primary}
                disabled={busy}
                aria-label={`Cuenta principal ${account.name}`}
                onChange={(e) => onPrimaryChange(e.target.checked)}
              />
              Cuenta principal
            </label>
          )}
          {controls}
        </div>
      )}
      <div className="row spread">
        <strong>{p.label}</strong>
        <span>
          {p.phase}/{p.totalPhases}
        </span>
      </div>
      <progress
        max={p.totalPhases}
        value={p.phase}
        aria-label={`Sincronización de ${account.name}: etapas completadas`}
      />
      {ongoing && (
        <small>
          La barra cuenta etapas; una etapa puede procesar muchos anuncios.
        </small>
      )}
      {p.lastActivityAt && (
        <small>
          Último intento o avance de la importación:{" "}
          {displayTime(p.lastActivityAt)} · hora de Lima.
        </small>
      )}
      {p.authorizationRequired && (
        <p className="notice">
          Meta necesita una autorización nueva. Reconecta desde Conexiones; los
          datos y el avance se conservan. No se reintenta con la autorización
          vencida.
        </p>
      )}
      {p.status === "stalled" && (
        <small>
          El servidor no ha confirmado avance reciente. Revisa el detalle del
          progreso antes de iniciar otra actualización.
        </small>
      )}
      {p.status === "error" && !p.authorizationRequired && (
        <small>
          La importación está detenida por un error; el avance guardado se
          conserva.
        </small>
      )}
      {p.recentReady && p.status !== "complete" && (
        <small>
          Análisis reciente disponible. Falta completar el histórico.
        </small>
      )}
      {p.recentReady && p.historyTotal > 0 && (
        <small>
          Histórico: {p.historyProcessed} de {p.historyTotal} elementos
          completados.
        </small>
      )}
      {p.recentReady && onAnalyze && (
        <div>
          <button type="button" className="primary" onClick={onAnalyze}>
            Ver análisis disponible
          </button>
        </div>
      )}
      {compactHeader && p.status === "waiting" && p.nextSyncAt && (
        <p className="notice">
          {p.waitReason === "pacing"
            ? "Pausa entre consultas."
            : "Límite de consultas de Meta."}{" "}
          Reintento: {displayTime(p.nextSyncAt)}.
        </p>
      )}
      {!compactHeader && p.status === "waiting" && p.nextSyncAt && (
        <p className="notice">
          {p.waitReason === "pacing"
            ? "Pausa entre consultas para respetar el ritmo permitido."
            : "Meta alcanzó el límite de consultas; la importación está en espera."}{" "}
          Reintento automático previsto: {displayTime(p.nextSyncAt)}. El avance
          está guardado; esta hora no significa que se hayan recibido datos
          nuevos.{" "}
          {p.waitReason !== "pacing" && "Meta puede prolongar la espera."}
        </p>
      )}
      {!compactHeader && controls}
      <details>
        <summary>Detalles del progreso</summary>
        {compactHeader && p.status === "waiting" && p.nextSyncAt && (
          <p className="notice">
            {p.waitReason === "pacing"
              ? "Pausa entre consultas para respetar el ritmo permitido."
              : "Meta alcanzó el límite de consultas; la importación está en espera."}{" "}
            Reintento automático previsto: {displayTime(p.nextSyncAt)}. El
            avance está guardado; esta hora no significa que se hayan recibido
            datos nuevos.{" "}
            {p.waitReason !== "pacing" && "Meta puede prolongar la espera."}
          </p>
        )}
        {p.scope && <small>{p.scope}</small>}
        <small>
          {p.pages} consultas procesadas · {p.processed} registros.
        </small>
        {p.attemptAt && (
          <small>Último intento: {displayTime(p.attemptAt)}</small>
        )}
      </details>
    </div>
  );
}
type MetaModuleAccess = {
  permission: "VIEW" | "EDIT" | null;
  canEdit: boolean;
  canAssignInventory?:boolean;
  canShare: boolean;
  shared: boolean;
  pinnedAccountIds: string[];
  primaryAccountIds: string[];
  pinsInitialized: boolean;
  primaryInitialized: boolean;
  accountPreferencesRevision: number;
};
export function MetaAds({ role, userId, canCreateCampaign=false }: { role: string; userId: string; canCreateCampaign?: boolean }) {
  const [countryCounts,setCountryCounts]=useState<LinkedCampaignCountryCount[]|null>(null);
  const [headerSlots,setHeaderSlots]=useState<{navigation:HTMLElement;share:HTMLElement}|null>(null);
  useEffect(()=>{const navigation=document.getElementById("meta-navigation-slot"),share=document.getElementById("meta-share-slot");if(navigation&&share)setHeaderSlots({navigation,share});},[]);
  const [moduleAccess, setModuleAccess] = useState<MetaModuleAccess | null>(
    null,
  );
  const [sharedAccountsBusy, setSharedAccountsBusy] = useState(false);
  const sharedAccountChanges = useRef(0),
    importedAccountPreferences = useRef(new Set<string>()),
    hadAccountGroupPreference = useRef(false),
    primaryGroupSeeded = useRef(false);
  const receiveModuleAccess = useCallback((next: MetaModuleAccess) => {
    setModuleAccess((old) =>
      old && old.accountPreferencesRevision > next.accountPreferencesRevision
        ? {
            ...next,
            pinnedAccountIds: old.pinnedAccountIds,
            primaryAccountIds: old.primaryAccountIds,
            pinsInitialized: old.pinsInitialized,
            primaryInitialized: old.primaryInitialized,
            accountPreferencesRevision: old.accountPreferencesRevision,
          }
        : next,
    );
  }, []);
  const [sharingWorkspace, setSharingWorkspace] = useState(false);
  const owner = moduleAccess?.canEdit ?? role === "OWNER";
  const canAssignInventory=owner||!!moduleAccess?.canAssignInventory;
  const viewOnly = moduleAccess?.shared && !moduleAccess.canEdit;
  const moduleReady = !!moduleAccess;
  const [accessError, setAccessError] = useState("");
  const [accessRetry, setAccessRetry] = useState(0);
  const [accessLoading, setAccessLoading] = useState(true);
  useEffect(() => {
    let live = true,
      inFlight = false;
    let controller: AbortController | undefined;
    const load = async () => {
      if (inFlight || document.visibilityState !== "visible") return;
      inFlight = true;
      controller = new AbortController();
      setAccessLoading(true);
      try {
        const a: MetaModuleAccess = await fetchJsonResponse(
          "/api/meta-ads/workspace-access",
          {
            cache: "no-store",
            signal: AbortSignal.any([
              controller.signal,
              AbortSignal.timeout(10000),
            ]),
          },
        );
        if (live) {
          receiveModuleAccess(a);
          setAccessError("");
        }
      } catch (e) {
        if (live)
          setAccessError(
            e instanceof Error &&
              ["TimeoutError", "AbortError"].includes(e.name)
              ? "El servidor tardó demasiado en comprobar tu acceso. Reintenta la carga. Este paso no depende del token de Meta."
              : e instanceof Error
                ? e.message
                : "No se pudo comprobar tu acceso a Meta Ads.",
          );
      } finally {
        inFlight = false;
        if (live) setAccessLoading(false);
      }
    };
    const update = () => {
      void load();
    };
    update();
    const timer = setInterval(update, 30000);
    window.addEventListener("focus", update);
    document.addEventListener("visibilitychange", update);
    return () => {
      live = false;
      controller?.abort();
      clearInterval(timer);
      window.removeEventListener("focus", update);
      document.removeEventListener("visibilitychange", update);
    };
  }, [userId, receiveModuleAccess, accessRetry]);
  const stableViewport = useMetaStableViewport();
  const tableHeaderScroll = useRef<HTMLDivElement>(null);
  const metaContentScroll = useRef<HTMLDivElement>(null);
  const tableBodyScroll = useRef<HTMLDivElement>(null);
  const metaWindowControls = useRef<{
    changeMode: (mode: FinancialTableWindowMode) => void;
  }>(null);
  const [metaWindowMode, setMetaWindowMode] =
    useState<FinancialTableWindowMode>("inline");
  const metaInlineX = useRef(0);
  const metaInlinePage = useRef<{ x: number; y: number } | null>(null);
  const [selectionDetail, setSelectionDetail] = useState<{
    ids: string[];
    accounts: string[];
    level: string;
  } | null>(null);
  useEffect(() => {
    if (metaWindowMode !== "inline") return;
    const frame = requestAnimationFrame(() => {
      if (tableBodyScroll.current)
        tableBodyScroll.current.scrollLeft = metaInlineX.current;
      if (metaInlinePage.current) {
        window.scrollTo({
          left: metaInlinePage.current.x,
          top: metaInlinePage.current.y,
          behavior: "instant",
        });
        metaInlinePage.current = null;
      }
    });
    return () => cancelAnimationFrame(frame);
  }, [metaWindowMode]);
  const masterSelection = useRef<HTMLInputElement>(null);
  const accessibleAccounts = useRef("");
  const performanceTab = useRef<HTMLButtonElement>(null);
  const [accounts, setAccounts] = useState<Account[]>([]),
    [preferencesReady, setPreferencesReady] = useState(false),
    [accountsLoaded, setAccountsLoaded] = useState(false),
    [accountPickerQuery, setAccountPickerQuery] = useState(""),
    [accountPickerActivity, setAccountPickerActivity] = useState("all"),
    [connections, setConnections] = useState<Connection[]>([]),
    [showDisconnected, setShowDisconnected] = useState(false),
    [accountListQuery, setAccountListQuery] = useState(""),
    [accountListActivity, setAccountListActivity] = useState("all"),
    [accountListBusiness, setAccountListBusiness] = useState(""),
    [accountListPage, setAccountListPage] = useState(1),
    [items, setItems] = useState<Item[]>([]),
    [refreshTargets,setRefreshTargets]=useState<{id:string;accountId:string}[]>([]),
    [pendingCampaigns,setPendingCampaigns]=useState<PendingInventoryCampaign[]>([]),
    [summary, setSummary] = useState<MetaSummary | null>(null),
    [total, setTotal] = useState(0),
    [limited, setLimited] = useState(false),
    [syncOpen, setSyncOpen] = useState(false),
    [tab, setTab] = useState(() =>
      typeof window !== "undefined" &&
      new URLSearchParams(window.location.search).get("metaTab") ===
        "connections"
        ? "connections"
        : "panel",
    ),
    [level, setLevel] = useState("ad"),
    [accountIds, setAccountIds] = useState<string[]>([]),
    [pinnedAccountIds, setPinnedAccountIds] = useState<string[]>([]),
    [primaryAccountIds, setPrimaryAccountIds] = useState<string[]>([]),
    [accountGroup, setAccountGroup] = useState<"primary" | "secondary">(
      "secondary",
    ),
    [selectedObjects, setSelectedObjects] = useState<MetaSelection[]>([]),
    [campaignScope, setCampaignScope] = useState<string[]>([]),
    [adsetScope, setAdsetScope] = useState<string[]>([]),
    [business, setBusiness] = useState(""),
    [campaign, setCampaign] = useState(""),
    [adset, setAdset] = useState(""),
    [aliases, setAliases] = useState<MetaAliasOption[]>([]),
    [assignmentAdvisors, setAssignmentAdvisors] = useState<
      { id: string; name: string; sheet: { name: string } }[]
    >([]),
    [aliasCatalog, setAliasCatalog] = useState<
      import("./meta-alias-directory").MetaCatalogOption[]
    >([]),
    [aliasTables, setAliasTables] = useState<
      { id: string; name: string; defaultCurrency?: string }[]
    >([]),
    [inventories, setInventories] = useState<{ id: string; name: string }[]>(
      [],
    ),
    [aliasFilter, setAliasFilter] = useState(""),
    [countryFilter, setCountryFilter] = useState(""),
    [q, setQ] = useState(""),
    [keywordDraft, setKeywordDraft] = useState(""),
    [search, setSearch] = useState(""),
    [state, setState] = useState("all"),
    [evaluationStatus, setEvaluationStatus] = useState(""),
    [metric, setMetric] = useState("MESSAGES"),
    [currency, setCurrency] = useState(""),
    [sort, setSort] = useState("7"),
    [analysisPeriod, setAnalysisPeriod] = useState("today"),
    [evaluationChoice,setEvaluationChoice]=useState<"14"|"selected">("14"),
    [direction, setDirection] = useState("asc"),
    [age, setAge] = useState(""),
    [salesSince, setSalesSince] = useState(""),
    [since, setSince] = useState(""),
    [until, setUntil] = useState(""),
    [calendar, setCalendar] = useState(""),
    [page, setPage] = useState(1),
    [pageSize, setPageSize] = useState(25),
    [pageSizeDraft, setPageSizeDraft] = useState("25"),
    [view, setView] = useState("cards"),
    [selected, setSelected] = useState<Item | null>(null),
    [detailPeriod, setDetailPeriod] = useState<string | null>(null),
    [message, setMessage] = useState(""),
    [progressError, setProgressError] = useState(""),
    [busy, setBusy] = useState(false),
    [loading, setLoading] = useState(false),
    [apiMode, setApiMode] = useState(""),
    [marketingInfo, setMarketingInfo] = useState<MarketingOAuthInfo | null>(
      null,
    ),
    [revision, setRevision] = useState(0),
    [reportRevision, setReportRevision] = useState(0),
    [sharing, setSharing] = useState<Account | null>(null);
  const [assignmentRequested, setAssignmentRequested] = useState(false);
  const [assignmentOptionsLoading,setAssignmentOptionsLoading]=useState(false),[assignmentOptionsError,setAssignmentOptionsError]=useState(""),[assignmentOptionsRetry,setAssignmentOptionsRetry]=useState(0);
  useEffect(() => {
    if (!moduleReady) return;
    let active = true;
    Promise.all([
      api("meta-ads/aliases"),
      api("meta-ads/alias-table-options"),
    ])
      .then(([rows, tables]) => {
        if (active) {
          setAliases(rows);
          setAliasTables(tables);
          setAliasFilter((current) =>
            current &&
            current !== "__none" &&
            !rows.some((a: MetaAliasOption) => a.id === current)
              ? ""
              : current,
          );
        }
      })
      .catch((e) => {
        if (active) setMessage(e.message);
      });
    return () => {
      active = false;
    };
  }, [revision, moduleReady]);
  useEffect(() => {
    if (!moduleReady || !canAssignInventory || !assignmentRequested) return;
    let active = true;
    setAssignmentOptionsLoading(true);setAssignmentOptionsError("");
    Promise.all([
      api("meta-ads/alias-catalog"),
      api("meta-ads/meta-advisor-options"),
      api("meta-ads/workspace-inventories"),
      api("meta-ads/aliases"),
      api("meta-ads/alias-table-options"),
    ]).then(([catalog, people, sheets,rows,tables]) => {
      if (!active) return;
      setInventories(sheets.filter((s: { kind: string }) => s.kind === "INVENTORY"));
      setAliasCatalog(catalog);
      setAssignmentAdvisors(people);setAliases(rows);setAliasTables(tables);
    }).catch((e) => {
      if (active) setAssignmentOptionsError(e.message||"No se pudieron cargar las opciones del inventario.");
    }).finally(()=>{if(active)setAssignmentOptionsLoading(false);});
    return () => {
      active = false;
    };
  }, [revision, canAssignInventory, moduleReady, assignmentRequested,assignmentOptionsRetry]);
  const aliasControl = (o: Item) => (
    <MetaAliasAction
      name={o.name}
      value={o.aliasId}
      country={o.aliasCountry}
      aliases={aliases}
      catalog={aliasCatalog}
      advisors={assignmentAdvisors}
      inventories={inventories}
      tables={aliasTables}
      onOpen={() => setAssignmentRequested(true)}
      disabled={busy}
      readOnly={!canAssignInventory}
      optionsLoading={assignmentOptionsLoading}
      optionsError={assignmentOptionsError}
      onRetryOptions={()=>setAssignmentOptionsRetry(v=>v+1)}
      onAssign={(aliasId, country, selection, details) =>
        void run(
          () =>
            api(`meta-ads/objects/${o.id}/alias`, "PATCH", {
              aliasId,
              country,
              ...(selection ? { selection } : {}),
              ...details,
            }),
          "Inventario actualizado.",
        )
      }
    />
  );
  const [replacementBatch,setReplacementBatch]=useState<{listId:string;tableId:string;country:string;name:string;names:string[];since?:string;until?:string;sheetName?:string}|null>(null);
  const selectedIds = new Set(selectedObjects.map((o) => o.id));
  const summarySelectionKey = selectedObjects
    .filter(
      (o) =>
        o.level === level &&
        (!accountIds.length || accountIds.includes(o.accountId)) &&
        (!business ||
          accounts.find((a) => a.id === o.accountId)?.businessId === business),
    )
    .map((o) => o.id)
    .join(",");
  const selectedCount = selectedObjects.filter(
    (o) =>
      o.level === level &&
      (!accountIds.length || accountIds.includes(o.accountId)),
  ).length;
  const pageSelectionItems = items.filter(
    (o) =>
      tab !== "alerts" ||
      ["CRITICAL", "WATCH", "DETERIORATING"].includes(o.rating),
  );
  useEffect(() => {
    if (masterSelection.current)
      masterSelection.current.indeterminate =
        selectedCount > 0 &&
        (!pageSelectionItems.length ||
          !pageSelectionItems.every((o) => selectedIds.has(o.id)));
  }, [selectedCount, items, selectedObjects, view, preferencesReady]);
  const selectPage = (checked: boolean) => {
    if (!checked) {
      commitSelection(
        selectedObjects.filter(
          (o) =>
            o.level !== level ||
            (accountIds.length > 0 && !accountIds.includes(o.accountId)),
        ),
        level,
      );
      return;
    }
    const next = [...selectedObjects];
    let capacity = 100 - next.filter((o) => o.level === level).length;
    for (const o of pageSelectionItems) {
      if (next.some((s) => s.id === o.id)) continue;
      if (capacity <= 0) {
        setMessage("Puedes seleccionar hasta 100 elementos por nivel.");
        break;
      }
      next.push({
        id: o.id,
        accountId: o.accountId,
        level: o.level as MetaSelection["level"],
      });
      capacity--;
    }
    commitSelection(next, level);
  };
  const chooseAccounts = (ids: string[], pin = true) =>
    resetPage(() => {
      setAccountIds(ids);
      setCampaign("");
      setAdset("");
      setCampaignScope([]);
      setAdsetScope([]);
      if (pin && ids.length)
        void changeAccountPreferences("PINNED", "ADD", ids);
    });
  const commitSelection = (next: MetaSelection[], targetLevel: string) => {
    setSelectedObjects(next);
    if (targetLevel === "campaign") {
      setCampaignScope(
        next
          .filter(
            (s) =>
              s.level === "campaign" &&
              (!accountIds.length || accountIds.includes(s.accountId)),
          )
          .map((s) => s.id),
      );
      setAdsetScope([]);
    }
    if (targetLevel === "adset")
      setAdsetScope(
        next
          .filter(
            (s) =>
              s.level === "adset" &&
              (!accountIds.length || accountIds.includes(s.accountId)),
          )
          .map((s) => s.id),
      );
  };
  const selectObject = (o: Item, checked: boolean) => {
    const next = selectedObjects.filter((s) => s.id !== o.id);
    if (checked) {
      if (next.filter((s) => s.level === o.level).length >= 100) {
        setMessage("Puedes seleccionar hasta 100 elementos por nivel.");
        return;
      }
      next.push({
        id: o.id,
        accountId: o.accountId,
        level: o.level as MetaSelection["level"],
      });
    }
    commitSelection(next, o.level);
  };
  const openDetail = (o: Item, evaluation = false) => {
    const chosen = calendar ? "custom" : analysisPeriod;
    setDetailPeriod(
      evaluation && o.level === "campaign"
        ? campaignEvaluationWindow(o.periods, chosen, localDay(o.timezone),evaluationChoice === "selected").key
        : chosen,
    );
    setSelected(o);
  };
  const openChildren = (o: Item) => {
    if (!selectedIds.has(o.id)) selectObject(o, true);
    if (o.level === "ad") {
      openDetail(o);
      return;
    }
    resetPage(() => {
      setAccountIds([o.accountId]);
      setCampaign("");
      setAdset("");
      setCampaignScope([o.level === "campaign" ? o.id : o.campaignId]);
      setAdsetScope(o.level === "adset" ? [o.id] : []);
      setLevel(o.level === "campaign" ? "adset" : "ad");
      setAliasFilter("");
      setCountryFilter("");
      setQ("");
      setKeywordDraft("");
      setSearch("");
    });
  };
  const clearFilters = () =>
    resetPage(() => {
      setAccountIds([]);
      setCampaign("");
      setAdset("");
      setCampaignScope([]);
      setAdsetScope([]);
      setBusiness("");
      setCurrency("");
      setAge("");
      setState("all");
      setEvaluationStatus("");
      setMetric("MESSAGES");
      setAliasFilter("");
      setCountryFilter("");
      setQ("");
      setKeywordDraft("");
      setSearch("");
      setAccountPickerQuery("");
      setAccountPickerActivity("all");
      setCalendar("");
      setSince("");
      setUntil("");
      setAnalysisPeriod("today");
      setSort("today");
      setDirection("asc");
    });
  const statusWritePending = useRef(false);
  const statusReloadTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const statusAcks = useRef(new Map<string, MetaStatusAck>());
  const [statusAck, setStatusAck] = useState<MetaStatusAck | null>(null);
  useEffect(() => () => { if (statusReloadTimer.current) clearTimeout(statusReloadTimer.current); }, []);
  const reconcileStatus = () => {
    if (statusReloadTimer.current) clearTimeout(statusReloadTimer.current);
    statusReloadTimer.current = setTimeout(() => {
      statusReloadTimer.current = null;
      setReportRevision(n => n + 1);
    }, 750);
  };
  const changeStatus = (o: Item) => {
    if (busy || statusWritePending.current) return;
    const next = o.status === "ACTIVE" ? "PAUSED" : "ACTIVE";
    if (!window.confirm(`${next === "ACTIVE" ? "Activar" : "Pausar"} «${o.name}» en Meta?${next === "ACTIVE" ? " Puede reanudar la entrega y el gasto publicitario según su presupuesto." : ""}`)) return;
    statusWritePending.current = true;
    setBusy(true); setMessage("");
    void (async () => {
      try {
        const ack: MetaStatusAck = await api(`meta-ads/objects/${o.id}/status`, "POST", {
          status: next, expectedStatus: o.status, confirmed: true,
        });
        if (statusAcks.current.size >= 200) statusAcks.current.clear();
        statusAcks.current.set(ack.objectId, ack);
        setStatusAck(ack);
        const remaining = items.map(item => applyMetaStatusAck(item, ack)).filter(item => matchesMetaStatusFilter(item, state));
        setItems(remaining);
        setTotal(old => Math.max(0, old - (items.length - remaining.length)));
        setSelected(old => old ? applyMetaStatusAck(old, ack) : old);
        setMessage(ack.inventoryCampaignTask === "STOP" ? "Campaña pausada en Meta. El diplomado sigue por desactivar porque tiene otras campañas vinculadas sin pausa confirmada." : "Estado actualizado en Meta. Los resultados anteriores se conservan.");
      } catch (error) {
        setMessage((error as Error).message);
      } finally {
        invalidateGroupDirectories();
        notifyAdvisorSalesChanged();
        // Reconcile filters/counts once after a burst; no account directory or historical import.
        reconcileStatus();
        statusWritePending.current = false;
        setBusy(false);
      }
    })();
  };
  const changeFlowTask = (o:Item) => {
    if(busy || statusWritePending.current)return;
    statusWritePending.current=true;setBusy(true);setMessage("");
    void (async()=>{try{
      const result=await api(`meta-ads/objects/${o.id}/flow-task`,"POST",{flow:o.campaignTask!=="FLOW",expectedTask:o.campaignTask??"NONE"});
      const apply=(item:Item)=>item.aliasId===result.aliasId && item.aliasCountry===result.country ? {...item,campaignTask:result.campaignTask} : item;
      setItems(old=>old.map(apply));setSelected(old=>old?apply(old):old);
      setMessage(result.campaignTask==="FLOW"?"Marcado Por hacer flujo. El estado de Meta no cambia.":"Pendiente de flujo retirado.");notifyAdvisorSalesChanged();invalidateGroupDirectories();
    }catch(e){setMessage((e as Error).message);}finally{statusWritePending.current=false;setBusy(false);}})();
  };
  useEffect(()=>setCountryCounts(null),[JSON.stringify([...accountIds].sort()),business,userId,calendar,analysisPeriod,since,until]);
  const preferencesKey = `meta-ads:preferences:v1:${userId}`;
  useEffect(() => {
    if (!moduleReady) return;
    let stored = null;
    try {
      stored = localStorage.getItem(preferencesKey);
    } catch {}
    const p = parseMetaPreferences(stored);
    setAccountIds(p.accountIds);
    setPinnedAccountIds(
      moduleAccess?.permission && moduleAccess.pinsInitialized
        ? moduleAccess.pinnedAccountIds
        : moduleAccess?.permission && !moduleAccess.canEdit
          ? []
          : p.pinnedAccountIds,
    );
    setPrimaryAccountIds(
      moduleAccess?.permission && moduleAccess.primaryInitialized
        ? moduleAccess.primaryAccountIds
        : moduleAccess?.permission && !moduleAccess.canEdit
          ? []
          : p.primaryAccountIds,
    );
    hadAccountGroupPreference.current = !!stored;
    setAccountGroup(p.accountGroup);
    setSelectedObjects(p.selectedObjects);
    setCampaignScope(p.campaignScope);
    setAdsetScope(p.adsetScope);
    setLevel(p.level);
    setBusiness(p.business);
    setCampaign(p.campaign);
    setAdset(p.adset);
    setAliasFilter(p.aliasFilter);
    setCountryFilter(p.countryFilter);
    setQ(p.q);
    setSearch(p.q);
    setState(p.state);
    setEvaluationStatus(p.evaluationStatus);
    setMetric(p.metric);
    setCurrency(p.currency);
    setSort(p.sort);
    setAnalysisPeriod(p.analysisPeriod);
    setDirection(p.direction);
    setAge(p.age);
    setSalesSince(p.salesSince);
    setSince(p.since);
    setUntil(p.until);
    setCalendar(p.calendar);
    setView(p.view);
    setPageSize(p.pageSize);
    setPageSizeDraft(String(p.pageSize));
    setAccountListQuery(p.accountListQuery);
    setAccountListActivity(p.accountListActivity);
    setAccountListBusiness(p.accountListBusiness);
    setAccountListPage(p.accountListPage);
    setAccountPickerQuery(p.accountPickerQuery);
    setAccountPickerActivity(p.accountPickerActivity);
    setTab(
      new URLSearchParams(window.location.search).get("metaTab") ===
        "connections" && owner
        ? "connections"
        : ["connections", "aliases"].includes(p.tab) && !owner
          ? "panel"
          : p.tab,
    );
    if (new URLSearchParams(window.location.search).get("metaTab") === "sync") {
      setTab("panel");
      setSyncOpen(!!moduleAccess?.canEdit);
    }
    setPreferencesReady(true);
  }, [preferencesKey, owner, moduleReady]);
  useEffect(() => {
    if (!preferencesReady || !accountsLoaded) return;
    try {
      localStorage.setItem(
        preferencesKey,
        JSON.stringify({
          layoutRevision: 2,
          accountIds,
          pinnedAccountIds,
          primaryAccountIds,
          accountGroup,
          selectedObjects,
          campaignScope,
          adsetScope,
          tab,
          level,
          pageSize,
          business,
          campaign,
          adset,
          q,
          aliasFilter,
          countryFilter,
          state,
          evaluationStatus,
          metric,
          currency,
          sort,
          analysisPeriod,
          direction,
          age,
          salesSince,
          since,
          until,
          calendar,
          view,
          accountListQuery,
          accountListActivity,
          accountListBusiness,
          accountListPage,
          accountPickerQuery,
          accountPickerActivity,
        }),
      );
    } catch {}
  }, [
    preferencesReady,
    accountsLoaded,
    preferencesKey,
    accountIds,
    pinnedAccountIds,
    primaryAccountIds,
    accountGroup,
    selectedObjects,
    campaignScope,
    adsetScope,
    tab,
    level,
    pageSize,
    business,
    campaign,
    adset,
    q,
    aliasFilter,
    countryFilter,
    state,
    evaluationStatus,
    metric,
    currency,
    sort,
    analysisPeriod,
    direction,
    age,
    salesSince,
    since,
    until,
    calendar,
    view,
    accountListQuery,
    accountListActivity,
    accountListBusiness,
    accountListPage,
    accountPickerQuery,
    accountPickerActivity,
  ]);
  async function changeAccountPreferences(
    kind: "PINNED" | "PRIMARY",
    action: "ADD" | "REMOVE" | "INITIALIZE",
    ids: string[],
  ) {
    if (!ids.length) return;
    if (!moduleAccess?.permission) {
      const update = (old: string[]) =>
        action === "REMOVE"
          ? old.filter((id) => !ids.includes(id))
          : [...new Set([...old, ...ids])];
      if (kind === "PINNED") setPinnedAccountIds(update);
      else setPrimaryAccountIds(update);
      return;
    }
    if (!moduleAccess.canEdit) return;
    sharedAccountChanges.current++;
    setSharedAccountsBusy(true);
    try {
      receiveModuleAccess(
        await api("meta-ads/workspace-accounts", "PATCH", {
          kind,
          action,
          accountIds: ids,
        }),
      );
    } catch (e) {
      setMessage(
        e instanceof Error
          ? e.message
          : "No se pudieron guardar las cuentas compartidas.",
      );
    } finally {
      sharedAccountChanges.current--;
      setSharedAccountsBusy(sharedAccountChanges.current > 0);
    }
  }
  useEffect(() => {
    if (!preferencesReady || !accountsLoaded || !moduleAccess?.permission)
      return;
    const allowed = new Set(accounts.map((a) => a.id));
    if (moduleAccess.pinsInitialized)
      setPinnedAccountIds(
        moduleAccess.pinnedAccountIds.filter((id) => allowed.has(id)),
      );
    if (moduleAccess.primaryInitialized) {
      setPrimaryAccountIds(
        moduleAccess.primaryAccountIds.filter((id) => allowed.has(id)),
      );
      if (!primaryGroupSeeded.current) {
        primaryGroupSeeded.current = true;
        if (
          !hadAccountGroupPreference.current &&
          moduleAccess.primaryAccountIds.length
        )
          setAccountGroup("primary");
      }
    }
  }, [moduleAccess, preferencesReady, accountsLoaded, accounts]);
  useEffect(() => {
    if (!preferencesReady || !accountsLoaded || !moduleAccess?.canEdit) return;
    const allowed = new Set(accounts.map((a) => a.id));
    for (const [kind, initialized, ids] of [
      ["PINNED", moduleAccess.pinsInitialized, pinnedAccountIds],
      ["PRIMARY", moduleAccess.primaryInitialized, primaryAccountIds],
    ] as const) {
      const source = ids.filter((id) => allowed.has(id));
      if (
        !initialized &&
        source.length &&
        !importedAccountPreferences.current.has(kind)
      ) {
        importedAccountPreferences.current.add(kind);
        void changeAccountPreferences(kind, "INITIALIZE", source);
      }
    }
  }, [
    moduleAccess,
    preferencesReady,
    accountsLoaded,
    accounts,
    pinnedAccountIds,
    primaryAccountIds,
  ]);
  const businesses = [
    ...new Map(
      accounts
        .filter((a) => a.businessId)
        .map((a) => [a.businessId!, a.businessName ?? a.businessId!]),
    ).entries(),
  ];
  const primarySet = new Set(primaryAccountIds);
  const isInAccountGroup = (a: Account) =>
    accountGroup === "primary" ? primarySet.has(a.id) : !primarySet.has(a.id);
  const groupAccounts = accounts.filter(isInAccountGroup);
  const primaryCount = accounts.filter((a) => primarySet.has(a.id)).length;
  const setPrimaryAccount = (id: string, value: boolean) => {
    if (value && primaryAccountIds.length >= 1000 && !primarySet.has(id)) {
      setMessage("Puedes marcar hasta 1000 cuentas principales.");
      return;
    }
    void changeAccountPreferences("PRIMARY", value ? "ADD" : "REMOVE", [id]);
  };
  const accountGroupControls = () => (
    <div
      className="meta-account-groups"
      role="group"
      aria-label="Vistas de cuentas"
    >
      {(["primary", "secondary"] as const).map((group) => (
        <button
          key={group}
          type="button"
          aria-pressed={accountGroup === group}
          onClick={() => {
            setAccountGroup(group);
            setAccountListPage(1);
          }}
        >
          {group === "primary" ? "Cuentas principales" : "Cuentas secundarias"}{" "}
          <span>
            (
            {group === "primary"
              ? primaryCount
              : accounts.length - primaryCount}
            )
          </span>
        </button>
      ))}
    </div>
  );
  const filteredAccounts = groupAccounts.filter((a) =>
    matchesAccount(
      a,
      accountListQuery,
      accountListActivity,
      accountListBusiness,
    ),
  );
  const accountPages = Math.max(1, Math.ceil(filteredAccounts.length / 25));
  const accountPage = Math.min(accountListPage, accountPages);
  const visibleAccounts = filteredAccounts.slice(
    (accountPage - 1) * 25,
    accountPage * 25,
  );
  const accountKey = accountIds.join(",");
  const campaignScopeKey = level === "campaign" ? "" : campaignScope.join(",");
  const adsetScopeKey = level === "ad" ? adsetScope.join(",") : "";
  const serial = useRef(0);
  const reportInFlight = useRef(false);
  const queuedReportRefresh = useRef<"full" | "metrics" | null>(null);
  const requestBackgroundReportRefresh = useCallback((kind: "full" | "metrics") => {
    if (reportInFlight.current) {
      if (kind === "full" || !queuedReportRefresh.current)
        queuedReportRefresh.current = kind;
      return;
    }
    if (kind === "full") setRevision((n) => n + 1);
    else setReportRevision((n) => n + 1);
  }, []);

  const summaryScope = useRef("");
  const summaryDisplayScope = useRef("");
  const reportDisplayScope = useRef("");
  const [reportError, setReportError] = useState("");
  const storedVersions = useRef(new Map<string, string | null>());
  const syncVersions = useRef(new Map<string, string | null>());
  const historicalVersions = useRef(new Map<string, number>());
  const analyticsTab = ["panel", "alerts"].includes(tab);
  useEffect(() => {
    const timer = setTimeout(() => {
      setSearch(q);
      setPage(1);
    }, 200);
    return () => clearTimeout(timer);
  }, [q]);
  const lastAccountReadAt = useRef(0);
  const accountReadVersion = useRef(0),
    backgroundAccountReads = useRef(new Map<string, Promise<void>>());
  const accountStatisticsNeeded =
    tab === "accounts" ||
    accountListActivity !== "all" ||
    accountPickerActivity !== "all";
  const refresh = useCallback(async () => {
    const requestVersion = ++accountReadVersion.current;
    const rows: Account[] = await fetchJsonResponse(
      "/api/meta-ads/accounts" + (accountStatisticsNeeded ? "" : "?light=1"),
      {
        cache: "no-store",
        signal: AbortSignal.timeout(15000),
      },
    );
    if (requestVersion !== accountReadVersion.current) return;
    lastAccountReadAt.current = Date.now();
    const key = rows
      .map((a) => a.id)
      .sort()
      .join(",");
    if (accessibleAccounts.current !== key) {
      accessibleAccounts.current = key;
      serial.current++;
      const ids = new Set(rows.map((a) => a.id));
      setItems((old) => old.filter((item) => ids.has(item.accountId)));
      summaryScope.current = "";
      setSummary(null);
      setTotal(0);
    }
    rows.forEach((a) => syncVersions.current.set(a.id, a.syncedAt));
    setAccounts(rows);
    const allowed = new Set(rows.map((a) => a.id));
    setPinnedAccountIds((ids) => ids.filter((id) => allowed.has(id)));
    setPrimaryAccountIds((ids) => ids.filter((id) => allowed.has(id)));
    setSelectedObjects((old) => old.filter((o) => allowed.has(o.accountId)));
    setAccountIds((ids) => ids.filter((id) => rows.some((a) => a.id === id)));
    setAccountsLoaded(true);
  }, [accountStatisticsNeeded]);
  const refreshBackground = useCallback(
    () =>
      joinPendingMetaRead(
        backgroundAccountReads.current,
        accountStatisticsNeeded ? "full" : "light",
        refresh,
      ),
    [refresh, accountStatisticsNeeded],
  );
  useEffect(() => {
    if (!preferencesReady || !owner || tab !== "connections") return;
    let live = true;
    Promise.all([
      api("meta-ads/connections"),
      api("meta-ads/marketing-oauth-config"),
    ])
      .then(([data, info]) => {
        if (live) {
          setConnections(data);
          setMarketingInfo(info);
        }
      })
      .catch((e) => {
        if (live) setMessage(e.message);
      });
    return () => {
      live = false;
    };
  }, [owner, tab, revision, preferencesReady]);
  useEffect(() => {
    if (!preferencesReady) return;
    let live = true;
    refreshBackground().catch((e) => {
      if (live) setMessage(e.message);
    });
    return () => {
      live = false;
    };
  }, [refreshBackground, preferencesReady]);
  const visibleAccountsKey = accounts
    .map((a) => a.id)
    .sort()
    .join(",");
  useEffect(() => {
    if (!analyticsTab || !preferencesReady || !accountsLoaded) {
      reportInFlight.current = false;
      queuedReportRefresh.current = null;
      setLoading(false);
      return;
    }
    const controller = new AbortController();
    const current = ++serial.current;
    reportInFlight.current = true;
    void (async () => {
      setLoading(true);
      setReportError("");
      setRefreshTargets([]);
      const reportInputs = [
        tab,
        level,
        accountKey,
        visibleAccountsKey,
        business,
        campaign,
        adset,
        campaignScopeKey,
        adsetScopeKey,
        search,
        aliasFilter,
        countryFilter,
        state,
        evaluationStatus,
        metric,
        currency,
        age,
        salesSince,
        analysisPeriod,
        evaluationChoice,
        calendar,
        since,
        until,
      ];
      const summaryInputs = [...reportInputs, summarySelectionKey];
      const summaryKey = JSON.stringify([
        ...summaryInputs,
        revision,
        reportRevision,
      ]);
      const summaryViewKey = JSON.stringify(summaryInputs);
      // Retain matching rows during refresh, but never label a previous scope
      // (for example Peru) with the newly selected filters (for example Colombia).
      const reportViewKey = JSON.stringify(reportInputs);
      if (reportDisplayScope.current !== reportViewKey) {
        reportDisplayScope.current = reportViewKey;
        setItems([]);
        setPendingCampaigns([]);
        setTotal(0);
        setLimited(false);
        setSelected(null);
        setSelectionDetail(null);
      }
      const withSummary = summaryScope.current !== summaryKey;
      if (withSummary) {
        summaryScope.current = "";
        if (summaryDisplayScope.current !== summaryViewKey) setSummary(null);
      }
      const p = new URLSearchParams({
        level,
        accounts: accountKey,
        business,
        campaign,
        adset,
        campaigns: level === "campaign" ? "" : campaignScopeKey,
        adsets: level === "ad" ? adsetScopeKey : "",
        q: search,
        alias: aliasFilter,
        country: countryFilter,
        state,
        evaluationStatus,
        metric,
        currency,
        sort,
        direction,
        age,
        rating: tab === "alerts" ? "alerts" : "",
        ranking: "0",
        page: String(page),
        limit: String(pageSize),
        summary: withSummary ? "1" : "0",
        salesSince,
        analysisPeriod: calendar ? "custom" : analysisPeriod,
        evaluationPeriod:evaluationChoice,
        summarySelection: summarySelectionKey,
        ...(calendar ? { since, until } : {}),
      });
      fetchJsonResponse("/api/meta-ads/dashboard?" + p, {
        cache: "no-store",
        signal: AbortSignal.any([controller.signal, AbortSignal.timeout(20000)]),
      })
        .then((data) => {
          if (serial.current === current) {
            const reconciled = data.items.map((item: Item) => [...statusAcks.current.values()].reduce((row, ack) => applyMetaStatusAck(row, ack), item)).filter((item: Item) => matchesMetaStatusFilter(item, state));
            setItems(reconciled);
            setRefreshTargets(data.refreshTargets??[]);
            setPendingCampaigns(data.pendingCampaigns??[]);
            setCountryCounts(data.linkedCampaignCountries??[]);
            setSelected(old => old ? reconciled.find((item: Item) => item.id === old.id) ?? old : old);
            if (withSummary) {
              setSummary(data.summary ?? null);
              summaryScope.current = summaryKey;
              summaryDisplayScope.current = summaryViewKey;
            }
            setTotal(Math.max(0, data.total - (data.items.length - reconciled.length)));
            setLimited(data.limited);
          }
        })
        .catch((e) => {
          if (serial.current === current && e.name !== "AbortError") {
            setReportError(e.message || "No se pudieron consultar los resultados.");
            setMessage(e.message);
          }
        })
        .finally(() => {
          if (serial.current === current) {
            setLoading(false);
            reportInFlight.current = false;
            const queued = queuedReportRefresh.current;
            queuedReportRefresh.current = null;
            if (queued) requestBackgroundReportRefresh(queued);
          }
        });
    })();
    return () => {
      controller.abort();
      serial.current++;
    };
  }, [
    tab,
    preferencesReady,
    accountsLoaded,
    visibleAccountsKey,
    analyticsTab,
    analysisPeriod,
    evaluationChoice,
    summarySelectionKey,
    level,
    accountKey,
    business,
    campaign,
    adset,
    campaignScopeKey,
    adsetScopeKey,
    search,
    aliasFilter,
    countryFilter,
    state,
    evaluationStatus,
    metric,
    currency,
    sort,
    direction,
    age,
    page,
    pageSize,
    calendar,
    salesSince,
    since,
    until,
    revision,
    reportRevision,
  ]);
  useEffect(() => {
    if (!viewOnly) return;
    setTab("panel");
    setSyncOpen(false);
    setConnections([]);
    setMarketingInfo(null);
  }, [viewOnly]);
  useEffect(() => {
    if (!preferencesReady) return;
    const update = () => {
      if (document.visibilityState === "visible" && Date.now() - lastAccountReadAt.current >= 30000)
        void refreshBackground().catch((e) => setMessage(e.message));
    };
    window.addEventListener("focus", update);
    document.addEventListener("visibilitychange", update);
    const timer = window.setInterval(update, 30000);
    return () => {
      window.removeEventListener("focus", update);
      document.removeEventListener("visibilitychange", update);
      window.clearInterval(timer);
    };
  }, [preferencesReady, refreshBackground]);
  const pendingKey = accounts
    .filter(
      (a) =>
        a.enabled &&
        (syncOpen || tab === "accounts"
          ? isInAccountGroup(a)
          : accountIds.length
            ? accountIds.includes(a.id)
            : !moduleAccess?.primaryInitialized || primarySet.has(a.id)),
    )
    .map((a) => a.id)
    .slice(0, 1000)
    .join(",");
  useEffect(() => {
    if (!preferencesReady || !pendingKey) return;
    let stopped = false,
      delay = 5000,
      timer: ReturnType<typeof setTimeout> | undefined;
    const controller = new AbortController();
    const poll = async () => {
      if (stopped) return;
      if (document.visibilityState !== "visible") {
        timer = setTimeout(poll, 5000);
        return;
      }
      try {
        const updates: Pick<
          Account,
          | "id"
          | "syncedAt"
          | "syncError"
          | "syncState"
          | "progress"
          | "dataUpdatedAt"
          | "connectionVerifiedAt"
        >[] = [];
        const ids = pendingKey.split(",");
        for (let i = 0; i < ids.length; i += 100) {
          const response = await fetch(
            "/api/meta-ads/sync-status?" +
              new URLSearchParams({
                accounts: ids.slice(i, i + 100).join(","),
                ...(analyticsTab ? { dataRevision: "1" } : {}),
              }),
            {
              cache: "no-store",
              signal: AbortSignal.any([
                controller.signal,
                AbortSignal.timeout(20000),
              ]),
            },
          );
          if (!response.ok) {
            if (response.status === 404) await refresh();
            else {
              let detail = "";
              try {
                await readJsonResponse(
                  response,
                  "No se pudo consultar el progreso.",
                );
              } catch (error) {
                detail =
                  error instanceof Error ? error.message.slice(0, 300) : "";
              }
              throw Error(
                `No se pudo consultar el progreso (HTTP ${response.status}). ${detail}`,
              );
            }
            return;
          }
          updates.push(
            ...(await readJsonResponse(
              response,
              "No se pudo consultar el progreso.",
            )),
          );
        }
        if (stopped) return;
        setProgressError("");
        delay = updates.some((u) =>
          ["queued", "running", "stalled"].includes(u.progress?.status ?? ""),
        )
          ? 5000
          : 30000;
        const finished = updates.some(
          (u) =>
            (u.progress?.status === "complete" || u.progress?.recentReady) &&
            !!u.syncedAt &&
            u.syncedAt !== syncVersions.current.get(u.id),
        );
        const historyChanged = updates.some(
          (u) =>
            u.progress?.recentReady &&
            u.progress.historyProcessed !==
              historicalVersions.current.get(u.id),
        );
        updates.forEach((u) => {
          syncVersions.current.set(u.id, u.syncedAt);
          historicalVersions.current.set(
            u.id,
            u.progress?.historyProcessed ?? 0,
          );
        });
        const storedChanged =
          analyticsTab &&
          updates.some(
            (u) =>
              storedVersions.current.has(u.id) &&
              storedVersions.current.get(u.id) !== (u.dataUpdatedAt ?? null),
          );
        if (analyticsTab)
          updates.forEach((u) =>
            storedVersions.current.set(u.id, u.dataUpdatedAt ?? null),
          );
        if (finished || historyChanged) requestBackgroundReportRefresh("full");
        else if (storedChanged) requestBackgroundReportRefresh("metrics");
        const byId = new Map(updates.map((u) => [u.id, u]));
        setAccounts((old) =>
          old.map((a) => {
            const update = byId.get(a.id);
            return update ? { ...a, ...update } : a;
          }),
        );
        if (finished) await refresh();
      } catch (e) {
        if (!stopped && (e as Error).name !== "AbortError") {
          delay = Math.min(60000, Math.max(10000, delay * 2));
          setProgressError(
            (e as Error).name === "TimeoutError"
              ? "El servidor tardó demasiado en responder al consultar el progreso."
              : (e as Error).message,
          );
        }
      } finally {
        if (!stopped) timer = setTimeout(poll, delay);
      }
    };
    timer = setTimeout(poll, 1000);
    return () => {
      stopped = true;
      controller.abort();
      if (timer) clearTimeout(timer);
    };
  }, [preferencesReady, pendingKey, refresh, analyticsTab]);
  const run = async (fn: () => Promise<unknown>, success?: string | ((result: any) => string)) => {
    setBusy(true);
    setMessage("");
    let processed = false;
    try {
      const result = await fn();
      processed = true;
      try {
        await refresh();
      } catch {
        await refresh();
      }
      setRevision((r) => r + 1);
      if (success)
        setMessage(
          (result as { advisorReview?: boolean } | undefined)?.advisorReview
            ? "Vinculado. Los datos se incorporan a la hoja; hay una diferencia de asesor por revisar allí. Se conserva el asesor actual."
            : typeof success === "function" ? success(result) : success,
        );
    } catch (e) {
      setMessage(
        processed
          ? "La solicitud se procesó, pero no se pudo recargar la vista. Actualiza los datos guardados antes de repetir la acción."
          : (e as Error).message,
      );
      // Failed mutations only re-read diagnostics; never repeat the provider action.
      if (!processed) {
        try {
          await refresh();
        } catch {}
      }
    } finally {
      setBusy(false);
    }
  };
  const visibleUpdated = useCallback(() => {
    setReportRevision((n) => n + 1);
  }, []);
  const requestAccountUpdate = (account: Account, fresh = false) =>
    api(`meta-ads/accounts/${account.id}/sync`, "POST", {
      focused: true,
      inventory: "all",
      ...(fresh ? { fresh: true } : {}),
      recentDays: account.progress?.focused ? account.progress.recentDays : 7,
    });
  const accountUpdatePending = useRef(false);
  const updateAccount = async (account: Account) => {
    if (account.progress?.authorizationRequired) {
      setTab("connections");
      setMessage(
        "Renueva la autorización de la conexión que usa esta cuenta. Después podrás continuar desde el avance guardado.",
      );
      return;
    }
    if (accountUpdatePending.current || busy) return;
    accountUpdatePending.current = true;
    try {
      await run(async () => {
        const result = await requestAccountUpdate(account);
        setMessage(
          result.waiting
            ? "La cuenta espera el turno indicado por Meta. El avance se conserva."
            : result.resumed
              ? "Actualización de cuenta retomada."
              : "Actualización de cuenta iniciada.",
        );
      });
    } finally {
      accountUpdatePending.current = false;
    }
  };
  const updateAccountGroup = async (targets: Account[], fresh = false) => {
    if (accountUpdatePending.current || busy || !targets.length) return;
    accountUpdatePending.current = true;
    try {
      await run(async () => {
        let queued = 0,
          waiting = 0;
        const failed: string[] = [];
        let next = 0;
        await Promise.all(
          Array.from({ length: Math.min(3, targets.length) }, async () => {
            while (next < targets.length) {
              const account = targets[next++];
              try {
                const result = await requestAccountUpdate(account, fresh);
                if (result.waiting) waiting++;
                else queued++;
              } catch (e) {
                failed.push(
                  `${account.name}: ${e instanceof Error ? e.message : "No se pudo solicitar"}`,
                );
              }
            }
          }),
        );
        setMessage(
          `${queued} ${queued === 1 ? "cuenta con actualización solicitada" : "cuentas en cola de actualización en segundo plano"}${waiting ? ` · ${waiting} en espera de Meta` : ""}${failed.length ? ` · ${failed.length} ${failed.length === 1 ? "solicitud sin confirmar" : "solicitudes sin confirmar"}: ${failed.join("; ")}` : ""}.`,
        );
        setTab("panel");
        setSyncOpen(true);
      });
    } finally {
      accountUpdatePending.current = false;
    }
  };
  const groupUpdateButton = (list: Account[]) => {
    const eligible = list.filter(
      (a) =>
        a.canSync &&
        a.connection?.verifiedAt &&
        !a.connection.disconnectedAt &&
        a.progress?.status !== "waiting" &&
        !a.progress?.authorizationRequired,
    );
    return (
      <button
        type="button"
        className="meta-update-group"
        disabled={busy || !eligible.length}
        onClick={() => void updateAccountGroup(eligible)}
      >
        Actualizar {accountGroup === "primary" ? "principales" : "secundarias"}{" "}
        ({eligible.length})
      </button>
    );
  };
  const reload = () =>
    void run(
      async () => {},
      "Datos guardados actualizados. No se consultó Meta.",
    );
  const resetPage = (fn: () => void) => {
    setPage(1);
    fn();
  };
  const chosen = accounts.filter(
    (a) =>
      (!accountIds.length || accountIds.includes(a.id)) &&
      (!business || a.businessId === business),
  );
  useEffect(() => {
    if (!analyticsTab) setMetaWindowMode("inline");
  }, [analyticsTab]);
  const changeMetaWindowMode = (next: FinancialTableWindowMode) => {
    if (metaWindowMode === "inline" && next !== "inline") {
      metaInlineX.current = tableBodyScroll.current?.scrollLeft ?? 0;
      metaInlinePage.current = { x: window.scrollX, y: window.scrollY };
    }
    setMetaWindowMode(next);
  };
  const orderByCost = (id: string) =>
    resetPage(() => {
      setSort(id);
      setDirection(sort === id && direction === "asc" ? "desc" : "asc");
    });
  const evaluationOrderControls = () => (
    <MetaEvaluationOrder
      sort={sort}
      direction={direction}
      status={evaluationStatus}
      onStatus={(value) => resetPage(() => setEvaluationStatus(value))}
      onOrder={(value) =>
        resetPage(() => {
          setSort("evaluation");
          setDirection(value);
        })
      }
      dateControl={<EvaluationDateControl
        period={evaluationChoice === "14" ? {value:"14",since:"",until:""} : { value: calendar ? "custom" : analysisPeriod, since, until }}
        onChange={(period) => { setEvaluationChoice(period.value === "14" ? "14" : "selected"); setAnalysisPeriod(period.value); setCalendar(period.value === "custom" ? "custom" : ""); setSince(period.since); setUntil(period.until); setPage(1); }} />}
      onCac={() => orderByCost("cac")}
    />
  );
  const bulkAliasControl = () => (
    <>
      {canAssignInventory && (
        <MetaAliasAction
          name="selección"
          aliases={aliases}
          catalog={aliasCatalog}
          advisors={assignmentAdvisors}
          inventories={inventories}
          tables={aliasTables}
          optionsLoading={assignmentOptionsLoading}
          optionsError={assignmentOptionsError}
          onRetryOptions={()=>setAssignmentOptionsRetry(v=>v+1)}
          onOpen={() => setAssignmentRequested(true)}
          disabled={busy}
          bulkCount={
            summarySelectionKey ? summarySelectionKey.split(",").length : 0
          }
          onAssign={(aliasId, country, selection, details) =>
            void run(
              () =>
                api("meta-ads/objects/alias", "PATCH", {
                  objectIds: summarySelectionKey.split(",").filter(Boolean),
                  aliasId,
                  country,
                  ...(selection ? { selection } : {}),
                  ...details,
                }),
              "Inventario asignado a la selección.",
            )
          }
        />
      )}
    </>
  );
  const replacementSelection=items.filter(item=>selectedIds.has(item.id)&&item.level==="campaign"&&item.alias?.tableId&&item.alias?.inventorySheetId&&item.aliasCountry&&!item.alias.detached);
  const replacementScopes=new Set(replacementSelection.map(item=>JSON.stringify([item.alias!.inventorySheetId,item.alias!.tableId,item.aliasCountry])));
  const canBatchReplace=selectedCount>0&&replacementSelection.length===selectedCount&&replacementScopes.size===1;
  const replacementSelectionNames=[...new Set(replacementSelection.map(item=>item.alias!.name))];
  const levelControls = () => (
    <>
      <label
        className="meta-selection-toggle"
        title="Marcar selecciona los elementos de esta página; desmarcar limpia la selección de este nivel"
      >
        <input
          ref={masterSelection}
          type="checkbox"
          checked={selectedCount > 0}
          disabled={loading || busy || (!items.length && !selectedCount)}
          aria-label={
            selectedCount
              ? "Deseleccionar este nivel"
              : "Seleccionar esta página"
          }
          onChange={(e) => selectPage(e.target.checked)}
        />
        <span>Selección ({selectedCount})</span>
      </label>
      {owner&&!viewOnly&&level==="campaign"&&selectedCount>0&&<button type="button" className="meta-inventory-replace-trigger" disabled={!canBatchReplace||busy} title={canBatchReplace?"Preparar cambios en la hoja y país seleccionados":"Selecciona campañas vinculadas de una misma hoja, inventario y país"} onClick={()=>{const first=replacementSelection[0];if(first?.alias)setReplacementBatch({listId:first.alias.inventorySheetId!,tableId:first.alias.tableId!,country:first.aliasCountry!,name:first.alias.name,names:replacementSelectionNames});}}>↔ Reemplazar {replacementSelectionNames.length||selectedCount} diplomados</button>}
      <div
        className="meta-level-tabs"
        role="tablist"
        aria-label="Nivel publicitario"
      >
        {[
          ["campaign", "Campañas"],
          ["adset", "Conjuntos"],
          ["ad", "Anuncios"],
        ].map(([id, label]) => (
          <button
            type="button"
            role="tab"
            aria-selected={level === id}
            key={id}
            className={level === id ? "primary" : ""}
            onClick={() => {
              resetPage(() => setLevel(id));
            }}
          >
            {label}
          </button>
        ))}
      </div>
      <button
        type="button"
        className="meta-maximize-table"
        aria-label="Maximizar tabla de Meta Ads"
        title="Maximizar tabla de Meta Ads"
        onClick={() => {
          setView("table");
          metaWindowControls.current?.changeMode("maximized");
        }}
      >
        ⛶ <span>Maximizar</span>
      </button>
      <button
        type="button"
        className="meta-selection-detail-trigger"
        aria-label={`Ver detalle de ${summarySelectionKey ? summarySelectionKey.split(",").length : 0} seleccionados`}
        disabled={!summarySelectionKey}
        onClick={() => {
          const ids = summarySelectionKey.split(",").filter(Boolean);
          if (!ids.length) return;
          const refs = selectedObjects.filter((o) => ids.includes(o.id));
          setSelectionDetail({
            ids,
            accounts: [...new Set(refs.map((o) => o.accountId))],
            level,
          });
        }}
      >
        Detalle (
        {summarySelectionKey ? summarySelectionKey.split(",").length : 0})
      </button>
      <button
        className="meta-view-toggle"
        type="button"
        onClick={() => setView(view === "cards" ? "table" : "cards")}
      >
        {view === "cards" ? "Ver tabla" : "Ver tarjetas"}
      </button>
    </>
  );
  const analysisControl = () => (
    <MetaAnalysisPeriod
      value={calendar ? "custom" : analysisPeriod}
      since={since}
      until={until}
      onPreset={(id, range) => {
        setAnalysisPeriod(id);
        setCalendar(range ? "custom" : "");
        setSince(range?.[0] ?? "");
        setUntil(range?.[1] ?? "");
        if (range || sort === "custom") {
          setSort(range ? "custom" : id);
          setDirection("asc");
        }
        setPage(1);
      }}
      onRange={(start, end) => {
        setSort("custom");
        setDirection("asc");
        setSince(start);
        setUntil(end);
        setCalendar("custom");
        setPage(1);
      }}
    />
  );
  const tableColumnSpecs: {
    key: string;
    width: number | string;
    label: ReactNode;
    cellClass?: string;
    headingClass?: string;
    title?: string;
    highlight?: boolean;
    sortKey?: string;
    sortLabel?: string;
    toolbarAction?: ReactNode;
    render: (o: Item) => ReactNode;
  }[] = [
    {
      key: "selection",
      width: 28,
      label: <span className="sr-only">Selección</span>,
      cellClass: "meta-check-cell",
      render: (o) => (
        <input
          type="checkbox"
          aria-label={`Seleccionar ${o.name}`}
          checked={selectedIds.has(o.id)}
          onChange={(e) => selectObject(o, e.target.checked)}
        />
      ),
    },
    {
      key: "status",
      width: 46,
      label: <span className="sr-only">Activado</span>,
      render: (o) => (
        <MetaStatusSwitch
          name={o.name}
          status={o.status}
          pendingStop={o.campaignTask === "STOP"}
          pendingFlow={o.campaignTask === "FLOW"}
          pendingSync={o.campaignTask === "SYNC"}
          onFlowChange={o.level === "campaign" && o.aliasId && owner ? () => changeFlowTask(o) : undefined}
          checkedAt={o.seenAt}
          stale={o.statusStale}
          delivery={
            deliveryLabels[o.effectiveStatus] ??
            o.effectiveStatus ??
            "No informado"
          }
          disabled={!owner || busy}
          onToggle={() => changeStatus(o)}
        />
      ),
    },
    {
      key: "name",
      width: "23%",
      label: "Campaña / Conjunto / Anuncio",
      cellClass: "meta-object-name",
      render: (o) => (
        <>
          <button
            className="meta-name-button"
            type="button"
            onClick={() => openChildren(o)}
            title={o.name}
          >
            {o.name}
          </button>
          <small className="meta-object-links">
            <MetaObjectLink item={o} />
            {aliasControl(o)}
            <button
              type="button"
              className="meta-inline-detail"
              onClick={() => openDetail(o)}
            >
              Ver detalle
            </button>
          </small>
        </>
      ),
    },
    {
      key: "account",
      width: "8%",
      label: "Cuenta / Resultado",
      render: (o) => (
        <>
          {o.accountName}
          <small>
            {o.metric === "MESSAGES" ? "Conversaciones" : o.metricName}
          </small>
        </>
      ),
    },
    {
      key: "start",
      width: "6%",
      label: (
        <button
          type="button"
          className="meta-inline-detail"
          onClick={() => orderByCost("start")}
          title="Ordenar por primera circulación guardada; conserva primero los activos"
        >
          Inicio · días{" "}
          {sort === "start" ? (direction === "asc" ? "↑" : "↓") : "↕"}
        </button>
      ),
      render: (o) => (
        <>
          <span
            title={`Primera circulación guardada: ${date(o.firstDelivery)}. Creación: ${date(o.createdTime)}. El histórico guardado puede comenzar después del inicio real.`}
          >
            {date(o.firstDelivery ?? o.createdTime)}
          </span>
          <small>{o.ageDays ?? "—"} días</small>
        </>
      ),
    },
    {
      key: "spend",
      width: "7%",
      label: "Gasto por fecha",
      highlight: true,
      cellClass: "meta-analysis-spend",
      title: "Suma del gasto Meta en el período seleccionado. * Datos parciales: falta confirmar parte del período.",
      render: (o) => {
        const p = o.periods[calendar ? "custom" : analysisPeriod];
        return p &&
          (p.state !== "UNAVAILABLE" || isObservedPartialPeriod(p)) &&
          (!calendar || (p.since === since && p.until === until))
          ? money(p.spend, o.currency) + (isObservedPartialPeriod(p) ? " *" : "")
          : "Informe pendiente";
      },
    },
    {
      key: "custom",
      width: "9%",
      label: (
        <>
          Costo por resultado por fecha
          <small>
            {calendar ? `${date(since)} – ${date(until)}` : "Elige un periodo"}
          </small>
        </>
      ),
      highlight: true,
      cellClass: "meta-calendar-cost",
      headingClass: "meta-calendar-column",
      sortKey: "custom",
      sortLabel: "Por fecha",
      render: (o) => (
        <>
          {calendar &&
          o.periods.custom?.since === since &&
          o.periods.custom.until === until
            ? cost(o.periods.custom, o.currency)
            : calendar
              ? "Informe pendiente"
              : "Elige un periodo"}
          {calendar &&
            o.periods.custom?.since === since &&
            o.periods.custom.until === until &&
            (o.periods.custom.state !== "UNAVAILABLE" || isObservedPartialPeriod(o.periods.custom)) && (
              <small className="meta-result-count">
                {o.periods.custom.results} resultados{isObservedPartialPeriod(o.periods.custom) ? " *" : ""}
              </small>
            )}
          {calendar &&
            o.periods.custom?.since === since &&
            o.periods.custom?.until === until &&
            periodSpend(o.periods.custom, o.currency)}
          {calendar &&
            o.periods.custom?.since === since &&
            o.periods.custom?.until === until &&
            campaignSales(o.periods.custom)}
        </>
      ),
    },
    ...periods.map(([key, label]) => ({
      key,
      width: "6%",
      label,
      sortKey: key,
      sortLabel: label,
      render: (o: Item) => (
        <>
          {cost(o.periods[key], o.currency)}
          <small
            className="meta-result-count"
            title={
              key === "lifetime"
                ? `Primera circulación guardada: ${date(o.firstDelivery)}. Informe acumulado: ${date(o.periods[key].since)} – ${date(o.periods[key].until)}.`
                : undefined
            }
          >
            {o.periods[key].state === "UNAVAILABLE"
              ? "Resultados: —"
              : `${o.periods[key].results} resultados`}
          </small>
          {periodSpend(o.periods[key], o.currency)}
          {campaignSales(
            o.periods[key],
            key === "lifetime" ? o.firstDelivery : null,
          )}
        </>
      ),
    })),
    {
      key: "rating",
      width: "190px",
      label: "Evaluación · estado",
      toolbarAction: level === "campaign" ? evaluationOrderControls() : null,
      render: (o) => (
        <button
          type="button"
          className="meta-campaign-evaluation"
          onClick={() => openDetail(o, true)}
          aria-label={`Ver evaluación de ${o.name}`}
        >
          {campaignEvaluation(o, calendar ? "custom" : analysisPeriod,evaluationChoice === "selected")}
        </button>
      ),
    },
  ];
  // Headers, cost controls and cells derive from this same ordered list, including future columns.
  const tableControlSpan = tableColumnSpecs.findIndex(
    (c) => c.highlight || c.sortKey,
  );
  const columnClass = (
    column: (typeof tableColumnSpecs)[number],
    heading = false,
  ) =>
    [
      heading ? column.headingClass : column.cellClass,
      column.highlight ? "meta-date-highlight" : "",
    ]
      .filter(Boolean)
      .join(" ") || undefined;
  const tableColumns = () => (
    <colgroup>
      {tableColumnSpecs.map((c) => (
        <col key={c.key} style={{ width: c.width }} />
      ))}
    </colgroup>
  );
  const tableHead = (hidden = false) => (
    <thead className={hidden ? "sr-only" : undefined}>
      {!hidden && (
        <tr className="meta-aligned-order">
          <th colSpan={tableControlSpan}>
            <div className="meta-table-level-controls">
              {levelControls()}
              <span>Ordenar por costo</span>
            </div>
          </th>
          {tableColumnSpecs.slice(tableControlSpan).map((c) => (
            <th
              key={c.key}
              className={c.highlight ? "meta-date-highlight" : undefined}
            >
              {c.sortKey ? (
                <MetaCostButton
                  id={c.sortKey}
                  label={c.sortLabel!}
                  value={sort}
                  direction={direction}
                  calendar={!!calendar}
                  onChange={orderByCost}
                />
              ) : (
                (c.toolbarAction ?? null)
              )}
            </th>
          ))}
        </tr>
      )}
      <tr aria-hidden={!hidden ? true : undefined}>
        {tableColumnSpecs.map((c) => (
          <th
            key={c.key}
            scope="col"
            className={columnClass(c, true)}
            title={c.title}
          >
            {c.label}
          </th>
        ))}
      </tr>
    </thead>
  );
  const renderCard = (o: Item) => {
    const savedSummary = o.periods[calendar ? "custom" : analysisPeriod];
    const summary: Period =
      savedSummary &&
      (!calendar ||
        (savedSummary.since === since && savedSummary.until === until))
        ? savedSummary
        : {
            spend: 0,
            results: 0,
            cost: null,
            state: "UNAVAILABLE",
            since: calendar ? since : "",
            until: calendar ? until : "",
          };
    const summaryLabel = calendar
      ? "Calendario elegido"
      : (periods.find(([id]) => id === analysisPeriod)?.[1] ?? "30 días");
    return (
      <article
        className={
          "meta-card meta-rating-" +
          o.rating.toLowerCase() +
          (selectedIds.has(o.id) ? " meta-object-selected" : "")
        }
        key={o.id}
        data-object-id={o.id}
      >
        <header>
          <MetaStatusSwitch
            name={o.name}
            status={o.status}
          pendingStop={o.campaignTask === "STOP"}
          pendingFlow={o.campaignTask === "FLOW"}
          pendingSync={o.campaignTask === "SYNC"}
          onFlowChange={o.level === "campaign" && o.aliasId && owner ? () => changeFlowTask(o) : undefined}
            checkedAt={o.seenAt}
            stale={o.statusStale}
            delivery={
              deliveryLabels[o.effectiveStatus] ??
              o.effectiveStatus ??
              "No informado"
            }
            disabled={!owner || busy}
            onToggle={() => changeStatus(o)}
          />
          <label className="meta-object-check">
            <input
              type="checkbox"
              aria-label={`Seleccionar ${o.name}`}
              checked={selectedIds.has(o.id)}
              onChange={(e) => selectObject(o, e.target.checked)}
            />
            <span className="meta-account-name">
              {o.accountName} · {o.currency}
            </span>
          </label>
          <span
            className={
              "meta-delivery " +
              (o.effectiveStatus === "ACTIVE" ? "is-active" : "")
            }
          >
            {deliveryLabels[o.effectiveStatus] ??
              o.effectiveStatus ??
              (o.status === "ACTIVE"
                ? "Activo · entrega por confirmar"
                : "Entrega no informada")}
          </span>
        </header>
        <div className="meta-card-heading">
          {(o.level==="ad"||o.thumbnailUrl)&&<MetaAdImage id={o.id} name={o.name} thumbnailUrl={o.thumbnailUrl}/>}
          <div>
            <small className="meta-object-level">
              {o.level === "ad"
                ? "Anuncio"
                : o.level === "adset"
                  ? "Conjunto de anuncios"
                  : "Campaña"}
            </small>
            <h2>
              <button
                className="meta-name-button"
                type="button"
                onClick={() => openChildren(o)}
              >
                {o.name}
              </button>
            </h2>
            <small className="meta-object-links">
              <MetaObjectLink item={o} />
              {aliasControl(o)}
              <button
                type="button"
                className="meta-inline-detail"
                onClick={() => openDetail(o)}
              >
                Ver detalle
              </button>
            </small>
          </div>
        </div>
        <div className="meta-circulation">
          <div>
            <span>
              {o.createdTime ? "Creado el" : "Entrega registrada desde"}
            </span>
            <strong>
              {date(o.createdTime ?? o.firstDelivery, o.timezone)}
            </strong>
          </div>
          <div>
            <span>{o.ageFromCreation ? "Antigüedad" : "Días registrados"}</span>
            <strong>
              {o.ageDays !== null ? `${o.ageDays} días` : "Por confirmar"}
            </strong>
          </div>
        </div>
        <div className="meta-summary-heading">
          <strong>Resumen · {summaryLabel}</strong>
          <small>
            {date(summary.since)} → {date(summary.until)}
          </small>
        </div>
        <div className="meta-summary-metrics">
          <div>
            <span>Gasto</span>
            <strong>
              {summary.state === "UNAVAILABLE"
                ? "—"
                : money(summary.spend, o.currency)}
            </strong>
          </div>
          <div title={o.metricName}>
            <span>Resultados</span>
            <strong>
              {summary.state === "UNAVAILABLE"
                ? "—"
                : summary.results.toLocaleString("es-PE")}
            </strong>
            <span className="sr-only">{o.metricName}</span>
          </div>
          <div>
            <span>Costo por resultado</span>
            <strong>{cost(summary, o.currency)}</strong>
          </div>
        </div>
        <strong className="meta-metric-name">
          {costLabels[o.metric] ?? "Costo por resultado"}
        </strong>
        <div className="meta-periods">
          {periods.map(([key, label]) => (
            <div
              key={key}
              title={`${o.periods[key].since} → ${o.periods[key].until}`}
            >
              <span>{label}</span>
              <strong>{cost(o.periods[key], o.currency)}</strong>
              <small className="meta-result-count">
                {o.periods[key].state === "UNAVAILABLE" ? (
                  "Informe todavía no recibido de Meta"
                ) : (
                  <>
                    {o.periods[key].results} resultados
                    {o.periods[key].state === "PARTIAL"
                      ? " · registros recibidos, cobertura parcial"
                      : ""}
                  </>
                )}
              </small>
              {periodSpend(o.periods[key], o.currency)}
              {campaignSales(
                o.periods[key],
                key === "lifetime" ? o.firstDelivery : null,
              )}
            </div>
          ))}
          <div
            className="meta-calendar-period"
            title={
              calendar
                ? `${since} → ${until}`
                : "Selecciona un rango en Calendario"
            }
          >
            <span>Por fecha</span>
            <strong>
              {calendar &&
              o.periods.custom?.since === since &&
              o.periods.custom.until === until
                ? cost(o.periods.custom, o.currency)
                : calendar
                  ? "Informe pendiente"
                  : "Elige un periodo"}
            </strong>
            <small>
              {calendar
                ? `${date(since)} – ${date(until)}`
                : "Costo por resultado del rango elegido"}
            </small>
            {calendar &&
              o.periods.custom?.since === since &&
              o.periods.custom.until === until &&
              o.periods.custom.state !== "UNAVAILABLE" && (
                <small className="meta-result-count">
                  {o.periods.custom.results} resultados
                </small>
              )}
            {calendar &&
              o.periods.custom?.since === since &&
              o.periods.custom?.until === until &&
              periodSpend(o.periods.custom, o.currency)}
            {calendar &&
              o.periods.custom?.since === since &&
              o.periods.custom?.until === until &&
              campaignSales(o.periods.custom)}
          </div>
        </div>
        <div className="meta-card-evaluation">
          {campaignSales(summary)}
          <span className="badge">
            {campaignEvaluation(o, calendar ? "custom" : analysisPeriod,evaluationChoice === "selected")}
          </span>
          <small>{o.level === "campaign" ? evaluationChoice === "14" ? "Evaluación orientativa · últimos 14 días" : "Evaluación orientativa · período elegido" : "Evaluación orientativa · últimos 7 días"}</small>
        </div>
        <div className="meta-dates">
          <span>
            Creado: {date(o.createdTime, o.timezone)} · Activos conocidos:{" "}
            {o.activeDays} días
          </span>
          <span>
            {o.historyPending
              ? "Histórico en preparación"
              : "Histórico disponible en Meta"}{" "}
            · Actualizado: {displayTime(o.historyUpdatedAt ?? o.syncedAt)}
          </span>
        </div>
        {o.changePercent !== null && (
          <p className="hint">
            Costo de 7 días completos frente a los 7 anteriores:{" "}
            {o.changePercent > 0 ? "+" : ""}
            {o.changePercent.toFixed(1)}%.{" "}
            {o.changePercent > 0 ? "Aumento" : "Reducción"} del costo; compara
            también el volumen.
          </p>
        )}
        {o.pausedCandidate && (
          <p className="notice">
            Pausado con buen historial · candidato a revisión manual.
          </p>
        )}
        <div className="row">
          {o.level !== "ad" && (
            <button type="button" onClick={() => openChildren(o)}>
              {o.level === "campaign" ? "Ver conjuntos" : "Ver anuncios"}
            </button>
          )}
        </div>
      </article>
    );
  };
  const minimizeSync = () => {
    setSyncOpen(false);
    setTab("panel");
    performanceTab.current?.focus({ preventScroll: true });
  };
  if (!preferencesReady || !moduleAccess)
    return (
      <section
        className="panel stack meta-access-loading"
        aria-label="Cargando acceso a Meta Ads"
        aria-busy={accessLoading}
      >
        <p role={accessError ? "alert" : "status"}>
          {accessError || "Comprobando tu acceso a Meta Ads…"}
        </p>
        {accessError && (
          <button
            type="button"
            disabled={accessLoading}
            onClick={() => {
              setAccessError("");
              setAccessRetry((n) => n + 1);
            }}
          >
            Reintentar acceso
          </button>
        )}
      </section>
    );
  return (
    <section className="meta-ads stack" {...stableViewport}>
      {sharingWorkspace && (
        <MetaWorkspaceSharing
          pinnedAccountIds={pinnedAccountIds}
          onClose={() => setSharingWorkspace(false)}
        />
      )}
      {headerSlots ? <>{createPortal(
<div className="row" role="tablist" aria-label="Secciones Meta Ads">
          {[
            ["panel", "Rendimiento"],
            ...(!viewOnly
              ? [
                  ["sync", "Sincronización de cuentas"],
                  ["alerts", "Alertas"],
                  ["accounts", "Cuentas publicitarias"],
                ]
              : []),
            ...(owner ? [["connections", "Conexiones"]] : []),
          ].map(([id, label]) => (
            <button
              type="button"
              role="tab"
              aria-selected={
                id === "sync"
                  ? syncOpen && tab === "panel"
                  : tab === id && !(id === "panel" && syncOpen)
              }
              aria-expanded={
                id === "sync" ? syncOpen && tab === "panel" : undefined
              }
              aria-controls={
                id === "sync" && syncOpen && tab === "panel"
                  ? "meta-account-sync-panel"
                  : undefined
              }
              ref={id === "panel" ? performanceTab : undefined}
              className={
                (
                  id === "sync"
                    ? syncOpen && tab === "panel"
                    : tab === id && !(id === "panel" && syncOpen)
                )
                  ? "primary"
                  : ""
              }
              key={id}
              onClick={() => {
                if (id === "sync") {
                  setTab("panel");
                  setSyncOpen((v) => !v);
                } else {
                  setSyncOpen(false);
                  setTab(id);
                }
              }}
            >
              {label}
            </button>
          ))}
        </div>,headerSlots.navigation)}{createPortal(
(moduleAccess?.canShare ?? role === "OWNER") && (
          <button
            type="button"
            className="meta-share-button"
            onClick={() => setSharingWorkspace(true)}
          >
            <span aria-hidden="true">↗</span> Compartir
          </button>
        ),headerSlots.share)}</> : <div className="meta-section-toolbar">
<div className="row" role="tablist" aria-label="Secciones Meta Ads">
          {[
            ["panel", "Rendimiento"],
            ...(!viewOnly
              ? [
                  ["sync", "Sincronización de cuentas"],
                  ["alerts", "Alertas"],
                  ["accounts", "Cuentas publicitarias"],
                ]
              : []),
            ...(owner ? [["connections", "Conexiones"]] : []),
          ].map(([id, label]) => (
            <button
              type="button"
              role="tab"
              aria-selected={
                id === "sync"
                  ? syncOpen && tab === "panel"
                  : tab === id && !(id === "panel" && syncOpen)
              }
              aria-expanded={
                id === "sync" ? syncOpen && tab === "panel" : undefined
              }
              aria-controls={
                id === "sync" && syncOpen && tab === "panel"
                  ? "meta-account-sync-panel"
                  : undefined
              }
              ref={id === "panel" ? performanceTab : undefined}
              className={
                (
                  id === "sync"
                    ? syncOpen && tab === "panel"
                    : tab === id && !(id === "panel" && syncOpen)
                )
                  ? "primary"
                  : ""
              }
              key={id}
              onClick={() => {
                if (id === "sync") {
                  setTab("panel");
                  setSyncOpen((v) => !v);
                } else {
                  setSyncOpen(false);
                  setTab(id);
                }
              }}
            >
              {label}
            </button>
          ))}
        </div>
{(moduleAccess?.canShare ?? role === "OWNER") && (
          <button
            type="button"
            className="meta-share-button"
            onClick={() => setSharingWorkspace(true)}
          >
            <span aria-hidden="true">↗</span> Compartir
          </button>
        )}
</div>}
      {message && (
        <aside className="notice meta-feedback" role="status">
          <span>{message}</span>
          <button
            className="ui-close-button"
            type="button"
            aria-label="Cerrar aviso"
            onClick={() => setMessage("")}
          >
            ×
          </button>
        </aside>
      )}
      {progressError && (
        <p className="notice" role="status">
          {progressError} Se conserva el último avance conocido y se volverá a
          consultar automáticamente. Este aviso no confirma que la importación
          se haya detenido.
        </p>
      )}
      <FinancialTableWindow
        title="Meta Ads"
        scrollRef={metaContentScroll}
        mode={metaWindowMode}
        onModeChange={changeMetaWindowMode}
        controlsRef={metaWindowControls}
        toolbar={
          <div className="financial-table-window-toolbar meta-expanded-filters">
            <strong>
              Meta Ads ·{" "}
              {level === "campaign"
                ? "Campañas"
                : level === "adset"
                  ? "Conjuntos"
                  : "Anuncios"}
            </strong>
            <MetaKeywordSearch expanded value={q} draft={keywordDraft}
              onChange={setQ} onDraftChange={setKeywordDraft} />
            {analysisControl()}
          </div>
        }
      >
        <div className="meta-content" ref={metaContentScroll}>
          {tab === "connections" && owner ? (
            <>
              <details className="panel meta-new-connection">
                <summary>＋ Añadir conexión de Meta</summary>
                <section
                  className="stack"
                  aria-label="Agregar conexión de Meta"
                >
                  <h3>Conectar cuentas de Meta</h3>
                  <p>
                    Elige cómo conectar. Cada conexión utiliza un único método
                    de acceso.
                  </p>
                  <div
                    className="row"
                    role="group"
                    aria-label="Opciones para conectar con Meta"
                  >
                    {[
                      ["manual", "Manual (token)"],
                      ["quick", "Conexión OAuth con Meta"],
                      ["oauth", "Agregar conexión OAuth"],
                    ].map(([mode, label]) => (
                      <button
                        key={mode}
                        type="button"
                        className={apiMode === mode ? "primary" : ""}
                        aria-expanded={apiMode === mode}
                        onClick={() => setApiMode(apiMode === mode ? "" : mode)}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                  <div className="stack">
                    {apiMode === "quick" && (
                      <section
                        className="stack"
                        aria-label="Conexiones OAuth disponibles"
                      >
                        <p>
                          Abre Facebook con una conexión cuya app ya esté
                          configurada. Al completar la autorización se
                          reemplazará su credencial actual.
                        </p>
                        {connections
                          .filter(
                            (c) =>
                              c.transport === "API" &&
                              !c.disconnectedAt &&
                              c.appId &&
                              c.appSecretConfiguredAt,
                          )
                          .map((c) => (
                            <div className="panel stack" key={c.id}>
                              <strong>{c.name}</strong>
                              <MetaOAuthQuickConnect
                                connection={c}
                                info={marketingInfo}
                              />
                            </div>
                          ))}
                        {!connections.some(
                          (c) =>
                            c.transport === "API" &&
                            !c.disconnectedAt &&
                            c.appId &&
                            c.appSecretConfiguredAt,
                        ) && (
                          <p>
                            Primero usa «Agregar conexión OAuth» para configurar
                            tu app de Meta.
                          </p>
                        )}
                      </section>
                    )}
                    {apiMode === "oauth" ? (
                      <MetaMarketingOAuth
                        info={marketingInfo}
                        onUpdated={() => {
                          void refresh();
                          setRevision((r) => r + 1);
                        }}
                      />
                    ) : apiMode === "manual" ? (
                      <form
                        className="stack"
                        onSubmit={(e) => {
                          e.preventDefault();
                          const form = e.currentTarget,
                            data = new FormData(form);
                          void run(async () => {
                            await api("meta-ads/connections", "POST", {
                              name: String(data.get("name")),
                              transport: "API",
                              apiVersion: String(data.get("version")),
                              token: String(data.get("token")),
                            });
                            form.reset();
                            setApiMode("");
                          }, "Conexión guardada. El token aparece oculto en su tarjeta. Verifica el acceso para traer tus cuentas.");
                        }}
                      >
                        <div className="fields">
                          <label>
                            Nombre
                            <input name="name" required maxLength={100} />
                          </label>
                          <label>
                            Versión Graph
                            <input
                              name="version"
                              defaultValue="v26.0"
                              required
                              pattern="v[0-9]{2}\.0"
                            />
                          </label>
                        </div>
                        <label>
                          Token oficial de Marketing API
                          <PasswordInput
                            name="token"
                            required
                            secretLabel="token de Meta"
                            autoComplete="off"
                          />
                        </label>
                        <button disabled={busy}>Guardar conexión API</button>
                      </form>
                    ) : null}
                  </div>
                </section>
              </details>
              {connections.some(
                (c) => c.transport === "API" && c.disconnectedAt,
              ) && (
                <label className="row">
                  <input
                    type="checkbox"
                    checked={showDisconnected}
                    onChange={(e) => setShowDisconnected(e.target.checked)}
                  />
                  Ver conexiones retiradas (
                  {
                    connections.filter(
                      (c) => c.transport === "API" && c.disconnectedAt,
                    ).length
                  }
                  )
                </label>
              )}
              {connections
                .filter(
                  (c) =>
                    c.transport === "API" &&
                    (showDisconnected || !c.disconnectedAt),
                )
                .map((c) => {
                  const linked = accounts.filter(
                    (a) => a.connectionId === c.id,
                  );
                  const needsAuth =
                    linked.some((a) => a.progress?.authorizationRequired) ||
                    !!(
                      c.tokenExpiresAt &&
                      Date.parse(c.tokenExpiresAt) <= Date.now()
                    ) ||
                    /(?:código|code)\s*(?:190|102)\b|HTTP\s*401/i.test(
                      c.lastError ?? "",
                    );
                  const quotaHealth = connectionQuotaHealth(c, linked);
                  const quotaWait = quotaHealth.limited;
                  const retryAt = quotaHealth.retryAt;
                  return (
                    <article
                      className="panel stack meta-connection-card"
                      key={c.id}
                    >
                      <div className="row spread">
                        <h3>{c.name}</h3>
                        <span
                          className="badge"
                          data-health={
                            needsAuth
                              ? "auth"
                              : quotaWait
                                ? "quota"
                                : c.verifiedAt
                                  ? "verified"
                                  : "pending"
                          }
                        >
                          {c.transport} ·{" "}
                          {c.disconnectedAt
                            ? "Desconectada"
                            : needsAuth
                              ? "Requiere reconectar"
                              : quotaWait
                                ? "Límite de consultas"
                                : c.verifiedAt
                                  ? "Acceso comprobado anteriormente"
                                  : "Pendiente de verificar"}
                        </span>
                      </div>
                      <small>
                        {c.tokenMask ?? "Sin token guardado"} · Última
                        verificación: {displayTime(c.verifiedAt)}
                      </small>
                      {c.transport === "API" && (
                        <small>
                          Credencial:{" "}
                          {!c.tokenMask
                            ? "Sin autorización"
                            : c.authMethod === "OAUTH"
                              ? "OAuth de tu app"
                              : "Token manual"}{" "}
                          · Caducidad:{" "}
                          {c.tokenExpiresAt
                            ? displayTime(c.tokenExpiresAt)
                            : "No informada"}
                          {c.tokenExpiresAt &&
                          Date.parse(c.tokenExpiresAt) <= Date.now()
                            ? " · Reconecta con Facebook"
                            : ""}
                        </small>
                      )}
                      {needsAuth && (
                        <p className="notice" role="status">
                          Meta rechazó o venció la autorización. Renueva el
                          acceso de esta conexión para volver a recibir datos.
                        </p>
                      )}
                      {!needsAuth && quotaWait && (
                        <p className="notice" role="status">
                          <strong>Meta limitó las consultas.</strong> Los datos
                          pueden estar atrasados; se conserva el avance. La
                          conexión no necesita volver a autorizarse por este
                          aviso. Comprobar acceso permite revisar la espera sin
                          reiniciar el histórico.{" "}
                          {retryAt
                            ? `Reintento previsto: ${displayTime(retryAt)}.`
                            : "Es el último aviso guardado de la conexión."}
                        </p>
                      )}
                      {!needsAuth && !quotaWait && quotaHealth.pendingResume && (
                        <p className="notice" role="status">
                          La pausa compartida anterior ya no está vigente. Hay sincronizaciones pendientes de reanudar; sus datos todavía no se han actualizado.
                        </p>
                      )}
                      {!c.disconnectedAt && (
                        <MetaConnectionAccess
                          connection={c}
                          info={marketingInfo}
                          onUpdated={async () => {
                            await refresh();
                            setRevision((r) => r + 1);
                          }}
                        />
                      )}
                      <details className="meta-connection-details">
                        <summary>
                          Cuentas y opciones avanzadas · {linked.length}
                        </summary>
                        <MetaConnectionScope accounts={linked} />
                        {!c.disconnectedAt && (
                          <details>
                            <summary>
                              Permiso para activar y pausar en Meta
                            </summary>
                            <p>
                              Estos controles requieren ads_management y acceso
                              para administrar la cuenta. ads_read permite
                              consultar estadísticas y miniaturas.
                            </p>
                            {c.appSecretConfiguredAt && c.appId && (
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => {
                                  if (
                                    !window.confirm(
                                      "Autorizar administración con Facebook sustituirá la credencial actual al completar el acceso. ¿Continuar?",
                                    )
                                  )
                                    return;
                                  void run(async () => {
                                    const r = await api(
                                      `meta-ads/connections/${c.id}/manage-oauth`,
                                      "POST",
                                      {},
                                    );
                                    window.location.assign(r.url);
                                  });
                                }}
                              >
                                Autorizar activar y pausar con Facebook
                              </button>
                            )}
                            {c.appSecretConfiguredAt && c.appId && <button type="button" disabled={busy} onClick={() => { void run(async () => { const auth = await api(`meta-ads/connections/${c.id}/pages-oauth`, "POST", {}); window.location.assign(auth.url); }); }}>Autorizar páginas con Facebook</button>}
                            <p>Para elegir páginas al crear anuncios necesitas pages_show_list y acceso a esas páginas. El permiso se concede en Facebook; la conexión anterior se conserva si falta autorización.</p>
                            {c.loginConfigId && (
                              <p>
                                En tu configuración de Facebook Login para
                                empresas incluye ads_read, ads_management y pages_show_list antes
                                de autorizar.
                              </p>
                            )}
                            <p>
                              Si usas token manual, reemplázalo por uno que
                              incluya ads_management y verifica la conexión.
                            </p>
                          </details>
                        )}
                        {c.lastError &&
                          (c.verifiedAt ? (
                            <details>
                              <summary>Información de la verificación</summary>
                              <p>{c.lastError}</p>
                            </details>
                          ) : (
                            <p className="notice">{c.lastError}</p>
                          ))}
                        {c.transport === "API" && (
                          <details>
                            <summary>Versión de la API · avanzado</summary>
                            <form
                              className="row"
                              onSubmit={(e) => {
                                e.preventDefault();
                                const apiVersion = String(
                                  new FormData(e.currentTarget).get(
                                    "apiVersion",
                                  ),
                                );
                                void run(async () => {
                                  await api(
                                    `meta-ads/connections/${c.id}`,
                                    "PATCH",
                                    {
                                      apiVersion,
                                    },
                                  );
                                }, "Versión actualizada. Se conserva el token; pulsa Comprobar acceso.");
                              }}
                            >
                              <label>
                                Versión Graph guardada
                                <input
                                  name="apiVersion"
                                  defaultValue={c.apiVersion}
                                  key={c.apiVersion}
                                  required
                                  pattern="v[0-9]{2}\.0"
                                />
                              </label>
                              <button disabled={busy}>
                                Actualizar versión sin cambiar token
                              </button>
                              <small>
                                Usa la misma versión que funcionó en Explorer.
                                Actualizar el formulario de una conexión nueva
                                no cambia esta conexión.
                              </small>
                            </form>
                          </details>
                        )}
                      </details>
                      <div className="row meta-connection-actions">
                        <button
                          type="button"
                          disabled={busy || !c.tokenMask || !!c.disconnectedAt}
                          onClick={() =>
                            void run(
                              () =>
                                api(
                                  `meta-ads/connections/${c.id}/refresh`,
                                  "POST",
                                  {},
                                ),
                              connectionCheckMessage,
                            )
                          }
                        >
                          Comprobar acceso
                        </button>
                        <button
                          type="button"
                          disabled={busy || !c.tokenMask || !!c.disconnectedAt}
                          onClick={() =>
                            void run(async () => {
                              const r = await api(
                                `meta-ads/connections/${c.id}/verify`,
                                "POST",
                                {},
                              );
                              setMessage(
                                `Acceso verificado · ${r.accounts} cuentas disponibles.`,
                              );
                            })
                          }
                        >
                          Buscar cuentas nuevas
                        </button>
                        <button
                          type="button"
                          className="danger"
                          disabled={busy || !!c.disconnectedAt}
                          onClick={() => {
                            if (
                              confirm(
                                "¿Eliminar esta conexión de la lista activa? Se retirará su token y se desactivará su sincronización. Se conservan las cuentas y el histórico. No se modifica nada en Meta ni otras conexiones.",
                              )
                            )
                              void run(
                                () =>
                                  api("meta-ads/connections/" + c.id, "DELETE"),
                                "Conexión retirada de la lista activa. Se conserva el histórico; puedes consultarla en Ver conexiones retiradas.",
                              );
                          }}
                        >
                          {c.disconnectedAt
                            ? "Conexión retirada"
                            : "Eliminar conexión"}
                        </button>
                      </div>
                    </article>
                  );
                })}
            </>
          ) : tab === "accounts" && !viewOnly ? (
            <>
              <div className="row">
                <h2>Cuentas autorizadas · {accounts.length}</h2>
                <button type="button" disabled={busy} onClick={reload}>
                  Actualizar vista
                </button>
              </div>
              {accountGroupControls()}
              {groupUpdateButton(filteredAccounts)}
              <p className="hint">
                Se actualizan automáticamente las cuentas principales
                habilitadas. Las secundarias se actualizan cuando lo pides;
                conservan sus datos e histórico.
              </p>
              <div className="fields meta-filters panel">
                <label>
                  Buscar cuenta por nombre o ID
                  <input
                    type="search"
                    value={accountListQuery}
                    onChange={(e) => {
                      setAccountListQuery(e.target.value);
                      setAccountListPage(1);
                    }}
                    placeholder="Nombre, negocio o act_…"
                  />
                </label>
                <label>
                  Actividad de cuentas
                  <select
                    value={accountListActivity}
                    onChange={(e) => {
                      setAccountListActivity(e.target.value);
                      setAccountListPage(1);
                    }}
                  >
                    {activityOptions.map(([value, label]) => (
                      <option key={value} value={value}>
                        {label}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  Negocio informado por Meta
                  <select
                    value={accountListBusiness}
                    onChange={(e) => {
                      setAccountListBusiness(e.target.value);
                      setAccountListPage(1);
                    }}
                  >
                    <option value="">Todos los autorizados</option>
                    <option value="__unknown">Sin agrupación disponible</option>
                    {businesses.map(([id, name]) => (
                      <option key={id} value={id}>
                        {name}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
              <small>
                {filteredAccounts.length} de {groupAccounts.length} cuentas{" "}
                {accountGroup === "primary" ? "principales" : "secundarias"} ·
                actividad basada en la última importación completa de hoy. Antes
                de sincronizar, el gasto y las campañas activas son
                desconocidos.
              </small>
              {!!accounts.length && !filteredAccounts.length && (
                <p className="panel">
                  {accountGroup === "primary" && !primaryCount
                    ? "Todavía no has marcado cuentas principales. Abre Cuentas secundarias y marca Cuenta principal."
                    : "No hay cuentas que coincidan en esta vista. Prueba otro nombre o revisa los filtros."}
                </p>
              )}
              {!accounts.length && (
                <p className="panel">
                  {owner
                    ? "Conecta Meta y pulsa Buscar cuentas nuevas para empezar."
                    : "El OWNER todavía no te ha asignado cuentas publicitarias."}
                </p>
              )}
              {visibleAccounts.map((a) => (
                <article className="panel stack" key={a.id}>
                  <div className="row spread">
                    <h3>
                      {a.name} <small>act_{a.id}</small>
                    </h3>
                    <label className="check meta-account-primary">
                      <input
                        type="checkbox"
                        checked={primarySet.has(a.id)}
                        disabled={busy || sharedAccountsBusy}
                        aria-label={`Cuenta principal ${a.name}`}
                        onChange={(e) =>
                          setPrimaryAccount(a.id, e.target.checked)
                        }
                      />
                      Cuenta principal
                    </label>
                  </div>
                  <p>
                    {a.businessName ? `${a.businessName} · ` : ""}
                    {a.currency} · {a.timezone}
                  </p>
                  <div className="row spread">
                    <small>Datos recientes: {displayTime(a.syncedAt)}</small>
                    {owner && a.sources && (
                      <label>
                        Conexión
                        <select
                          aria-label={`Conexión de ${a.name}`}
                          value={a.connectionId}
                          disabled={busy}
                          onChange={(e) =>
                            void run(
                              () =>
                                api(`meta-ads/accounts/${a.id}`, "PATCH", {
                                  connectionId: e.target.value,
                                }),
                              "Conexión actualizada.",
                            )
                          }
                        >
                          {a.sources
                            .filter(
                              (source) =>
                                source.connection.transport === "API" &&
                                !source.connection.disconnectedAt,
                            )
                            .map((source) => (
                              <option
                                key={source.connectionId}
                                value={source.connectionId}
                              >
                                {source.connection.name}
                              </option>
                            ))}
                        </select>
                      </label>
                    )}
                  </div>
                  {a.connection && !a.connection.verifiedAt && (
                    <p className="notice">
                      Verifica esta conexión en Conexiones antes de sincronizar.
                    </p>
                  )}
                  <small className="meta-account-activity">
                    {accountActivityText(a)}
                  </small>
                  {a.progress && (
                    <SyncIndicator
                      account={a}
                      onRefresh={
                        a.canSync ? () => void updateAccount(a) : undefined
                      }
                      onAnalyze={() => {
                        chooseAccounts([a.id]);
                        setBusiness("");
                        setPage(1);
                        setTab("panel");
                        setRevision((r) => r + 1);
                      }}
                      busy={busy}
                      onResume={
                        a.canSync
                          ? () =>
                              void run(
                                () =>
                                  api(
                                    `meta-ads/accounts/${a.id}/sync`,
                                    "POST",
                                    {
                                      focused: true,
                                      inventory: "all",
                                      recentDays: a.progress?.focused
                                        ? a.progress.recentDays
                                        : 7,
                                    },
                                  ),
                                "Sincronización retomada.",
                              )
                          : undefined
                      }
                      onControl={
                        a.canSync
                          ? (action) =>
                              void run(
                                () =>
                                  api(
                                    `meta-ads/accounts/${a.id}/control`,
                                    "POST",
                                    { action },
                                  ),
                                action === "pause"
                                  ? "Sincronización pausada; puedes retomarla."
                                  : "Sincronización cancelada. Los datos guardados se conservan.",
                              )
                          : undefined
                      }
                    />
                  )}
                  <MetaSyncNotice userId={userId} account={a} />
                  {a.canSync && (
                    <form
                      className="row meta-sync-actions"
                      onSubmit={(e) => {
                        e.preventDefault();
                        void run(async () => {
                          const r = await api(
                            `meta-ads/accounts/${a.id}/sync`,
                            "POST",
                            { focused: true, recentDays: 7, inventory: "all" },
                          );
                          setMessage(
                            r.waiting
                              ? "Sincronización programada después de la pausa por límite de Meta."
                              : (r.syncError ??
                                  (r.resumed
                                    ? "Sincronización retomada."
                                    : "Análisis iniciado. Primero se cargarán los datos recientes y después el histórico.")),
                          );
                        });
                      }}
                    >
                      <button
                        className="primary"
                        disabled={
                          busy ||
                          !a.connection?.verifiedAt ||
                          a.progress?.status === "waiting"
                        }
                      >
                        {busy
                          ? "Procesando…"
                          : a.progress?.status === "waiting"
                            ? "Esperando a Meta"
                            : a.progress &&
                                [
                                  "running",
                                  "stalled",
                                  "error",
                                  "paused",
                                ].includes(a.progress.status)
                              ? a.progress?.inventory === "all"
                                ? "Continuar sincronización"
                                : "Sincronizar todos"
                              : "Sincronizar todos"}
                      </button>
                    </form>
                  )}
                  <small>
                    Incluye campañas, conjuntos y anuncios activos y
                    desactivados de cualquier antigüedad. Los comparativos
                    muestran hoy, 7, 15, 30 días y el histórico disponible en
                    Meta.
                  </small>
                  {role === "OWNER" && (
                    <div className="row">
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => setSharing(a)}
                      >
                        Permisos de esta cuenta
                      </button>
                      <small>
                        Elige quién puede ver esta cuenta o actualizar sus
                        datos.
                      </small>
                    </div>
                  )}
                </article>
              ))}
              {!!filteredAccounts.length && (
                <div className="row" aria-label="Paginación de cuentas">
                  <button
                    type="button"
                    disabled={accountPage === 1}
                    onClick={() => setAccountListPage(accountPage - 1)}
                  >
                    Anterior
                  </button>
                  <span>
                    {filteredAccounts.length} cuentas · Página {accountPage} de{" "}
                    {accountPages}
                  </span>
                  <button
                    type="button"
                    disabled={accountPage === accountPages}
                    onClick={() => setAccountListPage(accountPage + 1)}
                  >
                    Siguiente
                  </button>
                </div>
              )}
              <p className="hint">
                La actualización continúa en segundo plano. Consultar
                estadísticas no consume IA.
              </p>
            </>
          ) : (
            <>
              {syncOpen && tab === "panel" && !viewOnly && (
                <section
                  className="meta-account-sync-panel"
                  id="meta-account-sync-panel"
                  aria-label="Sincronización de cuentas"
                >
                  <div className="row spread">
                    <h2>Sincronización de cuentas</h2>
                    <button type="button" onClick={minimizeSync}>
                      Minimizar
                    </button>
                  </div>
                  {accountGroupControls()}
                  {groupUpdateButton(groupAccounts)}
                  <div className="meta-sync-grid">
                    {groupAccounts
                      .filter(
                        (a) =>
                          a.progress &&
                          !["complete", "disabled", "cancelled"].includes(
                            a.progress.status,
                          ),
                      )
                      .map((a) => (
                        <div
                          className="panel meta-analysis-progress"
                          key={a.id}
                        >
                          <SyncIndicator
                            compactHeader
                            account={a}
                            primary={primarySet.has(a.id)}
                            onPrimaryChange={(value) =>
                              setPrimaryAccount(a.id, value)
                            }
                            onRefresh={
                              a.canSync
                                ? () => void updateAccount(a)
                                : undefined
                            }
                            busy={busy}
                            onResume={
                              a.canSync
                                ? () =>
                                    void run(
                                      () =>
                                        api(
                                          `meta-ads/accounts/${a.id}/sync`,
                                          "POST",
                                          {
                                            focused: true,
                                            inventory: "all",
                                            recentDays: a.progress?.focused
                                              ? a.progress.recentDays
                                              : 7,
                                          },
                                        ),
                                      "Sincronización retomada.",
                                    )
                                : undefined
                            }
                            onControl={
                              a.canSync
                                ? (action) =>
                                    void run(
                                      () =>
                                        api(
                                          `meta-ads/accounts/${a.id}/control`,
                                          "POST",
                                          { action },
                                        ),
                                      action === "pause"
                                        ? "Sincronización pausada; puedes retomarla."
                                        : "Sincronización cancelada. Los datos guardados se conservan.",
                                    )
                                : undefined
                            }
                          />
                          <MetaSyncNotice userId={userId} account={a} />
                        </div>
                      ))}
                  </div>
                  {!groupAccounts.some(
                    (a) =>
                      a.progress &&
                      !["complete", "disabled", "cancelled"].includes(
                        a.progress.status,
                      ),
                  ) && (
                    <p className="hint">
                      No hay sincronizaciones en curso en esta vista.
                    </p>
                  )}
                  <button type="button" onClick={minimizeSync}>
                    Minimizar y volver a Rendimiento
                  </button>
                </section>
              )}
              <div
                className={
                  "meta-sticky-controls" +
                  (view === "table" ? " meta-table-sticky" : "")
                }
                aria-label="Filtros y niveles de Meta Ads"
              >
                <div className="panel stack">
                  <div className="fields meta-filters meta-main-filters">
                    <MetaAccountPicker
                      primaryAccountIds={primaryAccountIds}
                      accounts={accounts}
                      selected={accountIds}
                      business={business}
                      query={accountPickerQuery}
                      activity={accountPickerActivity}
                      onQueryChange={setAccountPickerQuery}
                      onActivityChange={setAccountPickerActivity}
                      onChange={(ids) => chooseAccounts(ids)}
                    />
                    <label>
                      Medir resultado
                      <select
                        value={metric}
                        onChange={(e) =>
                          resetPage(() => setMetric(e.target.value))
                        }
                      >
                        <option value="">Automático según objetivo</option>
                        {metrics
                          .filter(([id]) => id !== "AUTO")
                          .map(([id, label]) => (
                            <option key={id} value={id}>
                              {label}
                            </option>
                          ))}
                      </select>
                    </label>
                    <MetaDeliveryFilter
                      value={state}
                      onChange={(value) => resetPage(() => setState(value))}
                    />

                    <MetaKeywordSearch value={q} draft={keywordDraft}
                      onChange={setQ} onDraftChange={setKeywordDraft} />
                    <div className="meta-alias-country-filter">
                      <span>Buscar por inventario y país</span>
                      <div>
                        <SheetSearchSelect
                          label="Buscar por inventario"
                          placeholder="Todo el inventario"
                          value={aliasFilter}
                          options={[
                            { value: "", label: "Todo el inventario" },
                            { value: "__none", label: "Sin inventario" },
                            ...aliases.map((a) => ({
                              value: a.id,
                              label: a.name,
                            })),
                          ]}
                          onSelect={(v) => resetPage(() => setAliasFilter(v))}
                        />
                        <SheetSearchSelect
                          label="Filtrar por país del inventario"
                          placeholder="País: todos"
                          value={countryFilter}
                          options={[
                            { value: "", label: "País: todos" },
                            { value: "__none", label: "Sin país" },
                            ...countryOptions.map((c) => ({
                              value: c.code,
                              label: `${c.code} · ${c.name}`,
                            })),
                          ]}
                          onSelect={(v) => resetPage(() => setCountryFilter(v))}
                        />
                      </div>
                    </div>
                    <div className="meta-filter-actions">
                      <button
                        type="button"
                        onClick={clearFilters}
                        title="Volver a todas las cuentas y al periodo Hoy; conserva tus checks y cuentas fijadas"
                      >
                        Borrar filtros
                      </button>

                    </div>
                  </div>
                  <div
                    className="meta-pinned-accounts"
                    aria-label="Cuentas fijadas"
                  >
                    <div className="meta-pins-list">
                      <span>Cuentas fijadas</span>
                      <button
                        type="button"
                        aria-pressed={!accountIds.length}
                        className={!accountIds.length ? "primary" : ""}
                        onClick={() => chooseAccounts([], false)}
                      >
                        Todas
                      </button>
                      {sharedAccountsBusy && (
                        <small
                          role="status"
                          className="meta-shared-accounts-saving"
                        >
                          Guardando cuentas compartidas…
                        </small>
                      )}
                      {pinnedAccountIds.map((id) => {
                        const a = accounts.find((a) => a.id === id);
                        return a ? (
                          <div className="meta-account-pin" key={id}>
                            <button
                              type="button"
                              aria-pressed={accountIds.includes(id)}
                              className={
                                accountIds.includes(id) ? "primary" : ""
                              }
                              onClick={() => chooseAccounts([id], false)}
                            >
                              {a.name}
                            </button>
                            {(!moduleAccess?.permission ||
                              moduleAccess.canEdit) && (
                              <button
                                type="button"
                                disabled={sharedAccountsBusy}
                                className="meta-unpin"
                                aria-label={`Desfijar ${a.name}`}
                                onClick={() =>
                                  void changeAccountPreferences(
                                    "PINNED",
                                    "REMOVE",
                                    [id],
                                  )
                                }
                              >
                                <span aria-hidden="true">×</span>
                              </button>
                            )}
                          </div>
                        ) : null;
                      })}
                    </div>
                  </div>
                  <div
                    className="meta-summary-row"
                    aria-label="Resumen y actualización"
                  >
                    <div className="meta-summary-date">
                      <MetaSalesCounter
                        sales={summary?.sales}
                        loading={loading && !summary}
                        manualSince={salesSince}
                        onSinceChange={setSalesSince}
                      />
                      <MetaSummaryCounters
                        summary={summary}
                        loading={loading && !summary}
                        compact
                      />
                      {analysisControl()}
                    </div>
                    <div className="meta-pinned-actions">
                      <MetaVisibleRefresh
                        manualOnly={!items.length && !selected && !selectionDetail && !chosen.length}
                        catalogueLevel={!selected && !selectionDetail ? level as "campaign" | "adset" | "ad" : undefined}
                        catalogueAccountIds={!selected && !selectionDetail ? chosen.map(a => a.id) : []}
                        items={selectionDetail
                          ? selectedObjects.filter(o => selectionDetail.ids.includes(o.id))
                          : selected ? [selected] : items.length ? items : refreshTargets}
                        accounts={accounts.map((a) => ({
                          ...a,
                          autoSync:
                            a.enabled &&
                            (!moduleAccess?.primaryInitialized ||
                              primarySet.has(a.id)),
                        }))}
                        extraActions={<>                      {chosen.some((a) => a.canSync) && (
                        <button
                          type="button"
                          className="meta-live-refresh"
                          disabled={busy || !accountIds.length}
                          title={
                            accountIds.length
                              ? "Importación completa del catálogo, comparativos e histórico desde Meta"
                              : "Selecciona una cuenta para actualizar desde Meta"
                          }
                          onClick={() =>
                            void updateAccountGroup(
                              chosen.filter((a) => a.canSync),
                              true,
                            )
                          }
                        >
                          ↻ Actualizar catálogo e histórico
                        </button>
                      )}
                      <MetaDataFreshness accounts={chosen} compact />
</>}
                        onUpdated={visibleUpdated}
                        onReconnect={() => setTab("connections")}
                      />
                      <MetaCountryCampaigns countries={countryCounts} canCreate={canCreateCampaign} loading={loading} periodLabel={calendar?`${since} → ${until}`:(periods.find(([id])=>id===analysisPeriod)?.[1]??analysisPeriod)}/>
                      {bulkAliasControl()}
                    </div>
                  </div>
                </div>

                {view === "cards" && (
                  <div className="meta-result-controls">
                    {levelControls()}
                    <MetaCostOrder
                      calendar={!!calendar}
                      value={sort}
                      direction={direction}
                      onChange={orderByCost}
                      afterLifetime={
                        level === "campaign" ? evaluationOrderControls() : null
                      }
                    />
                  </div>
                )}
                {view === "table" && (
                  <div
                    className="meta-fixed-table-head"
                    ref={tableHeaderScroll}
                  >
                    <table role="presentation">
                      {tableColumns()}
                      {tableHead()}
                    </table>
                  </div>
                )}
              </div>
              <div data-meta-result-region className="meta-results-stage">
                <div className="meta-results" aria-busy={loading}>
                  {limited && (
                    <p className="notice">
                      Hay más de 10.000 elementos: filtra por cuenta o campaña
                      para acotar los resultados.
                    </p>
                  )}
                  <div
                    className="meta-load-status"
                    role="status"
                    aria-live="polite"
                  >
                    {loading ? "Consultando estadísticas guardadas…" : ""}
                  </div>
                  {reportError && (
                    <section className="notice" role="alert">
                      <p>No se pudieron actualizar los resultados con los filtros elegidos: {reportError}</p>
                      <button type="button" disabled={loading} onClick={() => setRevision(n => n + 1)}>Reintentar consulta</button>
                    </section>
                  )}
                  {!loading && !reportError && !items.length && (
                    <section className="panel meta-empty">
                      <h2>
                        {accounts.length && parseDeliveryFilters(state)?.includes("delivery")
                          ? "No hay gasto registrado en el período seleccionado"
                          : accounts.length
                          ? "No hay resultados para esta selección"
                          : "Conecta tus cuentas publicitarias"}
                      </h2>
                      <p>
                        {accounts.length && parseDeliveryFilters(state)?.includes("delivery")
                          ? "Ajusta las fechas o consulta Todos para ver también los elementos sin gasto en ese período."
                          : accounts.length
                          ? "Ajusta los filtros o revisa la sincronización de la cuenta seleccionada."
                          : owner
                            ? "Conecta tu cuenta de Facebook para empezar."
                            : "Solicita al OWNER acceso a las cuentas que necesitas consultar."}
                      </p>
                      {accounts.length>0 && parseDeliveryFilters(state)?.includes("delivery") && <button type="button" onClick={()=>setState(encodeDeliveryFilters((parseDeliveryFilters(state)??[]).filter(v=>v!=="delivery")))}>Ver sin filtro de entrega</button>}
                      {owner && !parseDeliveryFilters(state)?.includes("delivery") && (
                        <button
                          type="button"
                          onClick={() =>
                            setTab(accounts.length ? "accounts" : "connections")
                          }
                        >
                          {accounts.length
                            ? "Configurar cuentas"
                            : "Conectar Meta"}
                        </button>
                      )}
                    </section>
                  )}
                  {view === "table" ? (
                    <div
                      ref={tableBodyScroll}
                      className="meta-table"
                      onScroll={(e) => {
                        if (tableHeaderScroll.current)
                          tableHeaderScroll.current.scrollLeft =
                            e.currentTarget.scrollLeft;
                      }}
                    >
                      <table>
                        {tableColumns()}
                        {tableHead(true)}
                        <tbody>
                          {items
                            .filter(
                              (o) =>
                                tab !== "alerts" ||
                                ["CRITICAL", "WATCH", "DETERIORATING"].includes(
                                  o.rating,
                                ),
                            )
                            .map((o) => (
                              <tr
                                key={o.id}
                                data-object-id={o.id}
                                aria-selected={selectedIds.has(o.id)}
                                className={
                                  selectedIds.has(o.id)
                                    ? "meta-object-selected"
                                    : ""
                                }
                              >
                                {tableColumnSpecs.map((column) => (
                                  <td
                                    key={column.key}
                                    className={columnClass(column)}
                                  >
                                    {column.render(o)}
                                  </td>
                                ))}
                              </tr>
                            ))}
                        </tbody>
                      </table>
                    </div>
                  ) : (
                    <div className="meta-cards">
                      {items
                        .filter(
                          (o) =>
                            tab !== "alerts" ||
                            [
                              "CRITICAL",
                              "WATCH",
                              "DETERIORATING",
                              "STALE",
                            ].includes(o.rating),
                        )
                        .map(renderCard)}
                    </div>
                  )}
                  <div className="row">
                    <button
                      type="button"
                      disabled={page <= 1}
                      onClick={() => setPage((p) => p - 1)}
                    >
                      Anterior
                    </button>
                    <span>
                      {items.length}{" "}
                      {level === "campaign"
                        ? "campañas"
                        : level === "adset"
                          ? "conjuntos de anuncios"
                          : "anuncios"}{" "}
                      en esta página · {total.toLocaleString("es-PE")} en total
                      · Página {page} de{" "}
                      {Math.max(1, Math.ceil(total / pageSize))}
                    </span>
                    <button
                      type="button"
                      disabled={page * pageSize >= total}
                      onClick={() => setPage((p) => p + 1)}
                    >
                      Siguiente
                    </button>
                    <form
                      className="meta-page-size"
                      onSubmit={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        const n = Number(pageSizeDraft);
                        if (Number.isInteger(n) && n >= 1 && n <= 100) {
                          setPageSize(n);
                          setPageSizeDraft(String(n));
                          setPage(1);
                        }
                      }}
                    >
                      <label>
                        Por página{" "}
                        <input
                          aria-label="Elementos por página en Meta Ads"
                          type="number"
                          min="1"
                          max="100"
                          step="1"
                          required
                          value={pageSizeDraft}
                          onChange={(e) => setPageSizeDraft(e.target.value)}
                        />
                      </label>
                      <button
                        type="submit"
                        disabled={loading || Number(pageSizeDraft) === pageSize}
                      >
                        Aplicar
                      </button>
                    </form>
                  </div>
                </div>
              </div>
            </>
          )}
        </div>
      </FinancialTableWindow>
      {replacementBatch&&<MetaReplacementWindow key={JSON.stringify([replacementBatch.listId,replacementBatch.tableId,replacementBatch.country])} scope={replacementBatch} onClose={()=>setReplacementBatch(null)} onChanged={async()=>{setReportRevision(n=>n+1);invalidateGroupDirectories();notifyAdvisorSalesChanged();}} onCompleted={notice=>{setMessage(notice);setReplacementBatch(null)}}/>}
      {tab === "panel" && pendingCampaigns.length>0 && <aside className="meta-future-campaigns" aria-label="Diplomados por hacer campaña"><strong>Por hacer campaña · {pendingCampaigns.length}</strong><small>Preparación interna · no son campañas activas de Meta</small><div>{pendingCampaigns.map(p=><div key={p.aliasId+"|"+p.country}><span><b>{p.name}</b><small>{countryName(p.country)} · {p.createdPaused?"Creada, pendiente de activar":"Por hacer campaña"}</small></span><button type="button" disabled={!owner || busy} onClick={()=>{const target=window.open("about:blank","_blank");if(!target){setMessage("Permite abrir una pestaña nueva para continuar a Proyectos.");return;}target.opener=null;void studioRequest("/selections","POST",{listId:p.listId,country:p.country,itemIds:[p.itemId]}).then(s=>target.location.replace("?"+new URLSearchParams({view:"projects",selection:s.id}))).catch(e=>{target.close();setMessage(e.message)});}}>Anuncios ↗</button></div>)}</div></aside>}
      {selectionDetail && (
        <MetaSelectionDetail
          statusAck={statusAck}
          dataRevision={revision + reportRevision}
          {...selectionDetail}
          initialPeriod={calendar ? "custom" : analysisPeriod}
          initialSince={calendar ? since : undefined}
          initialUntil={calendar ? until : undefined}
          onClose={() => setSelectionDetail(null)}
        />
      )}
      {selected && (
        <MetaDetail
          item={selected}
          dataRevision={reportRevision}
          canReplace={owner && !viewOnly}
          onChanged={async()=>{setReportRevision(n=>n+1);invalidateGroupDirectories();notifyAdvisorSalesChanged();}}
          onCompleted={notice=>{setMessage(notice);setSelected(null);setDetailPeriod(null)}}
          period={detailPeriod ?? (calendar ? "custom" : analysisPeriod)}
          onClose={() => {
            setSelected(null);
            setDetailPeriod(null);
          }}
        />
      )}
      {sharing && (
        <MetaSharing account={sharing} onClose={() => setSharing(null)} />
      )}
    </section>
  );
}
function MetaDetail({
  item: o,
  dataRevision,
  period,
  canReplace,
  onChanged,
  onCompleted,
  onClose,
}: {
  item: Item;
  dataRevision: number;
  period: string;
  canReplace: boolean;
  onChanged:()=>Promise<void>;
  onCompleted:(notice:string)=>void;
  onClose: () => void;
}) {
  const replacement = o.level === "campaign" && o.alias?.tableId && o.alias?.inventorySheetId && o.aliasCountry && !o.alias.detached ? {listId:o.alias.inventorySheetId,tableId:o.alias.tableId,country:o.aliasCountry,name:o.alias.name} : null;
  const ref = useRef<HTMLDialogElement>(null);
  const [replacementOpen,setReplacementOpen]=useState(false),[minimized,setMinimized]=useState(false),[expanded,setExpanded]=useState(false);
  useEffect(() => { if(minimized)ref.current?.close();else if(!ref.current?.open)ref.current?.showModal(); }, [minimized]);
  return (
    <>
    <dialog
      ref={ref}
      className="meta-detail"
      data-expanded={expanded || undefined}
      onCancel={e=>{if(e.target===e.currentTarget)onClose()}}
      onClick={(e) => {
        if (e.target !== e.currentTarget) return;
        const r = e.currentTarget.getBoundingClientRect();
        if (
          e.clientX < r.left ||
          e.clientX > r.right ||
          e.clientY < r.top ||
          e.clientY > r.bottom
        )
          onClose();
      }}
    >
      <header className="row spread">
        <h2>{o.name}</h2>
        <div className="meta-detail-window-actions"><button type="button" onClick={()=>setMinimized(true)} aria-label="Minimizar evaluación">−</button><button type="button" onClick={()=>setExpanded(v=>!v)} aria-label={expanded?"Restaurar tamaño de evaluación":"Maximizar evaluación"}>{expanded?"❐":"□"}</button>
        <button className="ui-close-button" type="button" onClick={onClose}>
          Cerrar
        </button></div>
      </header>
      <p>
        {o.campaignName} / {o.adsetName} / {o.accountName}
      </p>
      <p>
        {o.metricName} · {o.timezone}
      </p>
      <p className="meta-detail-alias">
        Inventario: <strong>{o.alias?.name ?? "Sin inventario"}</strong> · País:{" "}
        <strong>{countryName(o.aliasCountry)}</strong>
        {canReplace && replacement && <button type="button" className="meta-inventory-replace-trigger" onClick={()=>setReplacementOpen(v=>!v)} aria-expanded={replacementOpen}>↔ Reemplazar</button>}
      </p>
      {o.aliasId && o.alias?.tableId && o.aliasCountry && (
        <PulpoDiplomaObservations
          aliasId={o.aliasId}
          tableId={o.alias.tableId}
          country={o.aliasCountry}
          campaign={o.level === "campaign" ? o.id : o.campaignId || undefined}
        />
      )}
      {replacementOpen && replacement && <MetaInventoryReplacement {...replacement} names={[replacement.name]} source="meta" sheetName={o.alias?.table?.name??"Hoja sincronizada"} since={o.periods[period]?.since??""} until={o.periods[period]?.until??""} onClose={()=>setReplacementOpen(false)} onChanged={onChanged} onCompleted={onCompleted}/>}


      {o.level === "campaign" && <CampaignTiming meta={campaignMetaTiming([{id:o.id,scheduledStart:o.scheduledStart,createdTime:o.createdTime,firstReport:o.firstDelivery}],new Date().toISOString(),o.timezone)}/>}
      {o.level === "campaign" && (
        <div className="meta-table">
          <table className="meta-campaign-periods">
            <caption>
              Ventas del diplomado y país · comparativos de campaña
            </caption>
            <thead>
              <tr>
                <th>Periodo</th>
                <th>Ventas</th>
                <th>Resultados Meta</th>
                <th>Gasto Meta</th>
                <th>CAC</th>
                <th>Efectividad V/B</th>
                <th>Estado CAC</th>
              </tr>
            </thead>
            <tbody>
              {[["custom", "Por fecha"], ...periods]
                .filter(([k]) => o.periods[k])
                .map(([k, label]) => {
                  const p = o.periods[k],
                    v = p.sales;
                  return (
                    <tr key={k}>
                      <th>
                        {label}
                        <small>
                          {date(p.since)} – {date(p.until)}
                        </small>
                      </th>
                      <td>{campaignSales(p)}</td>
                      <td>{p.state === "UNAVAILABLE" ? "—" : p.results}</td>
                      <td>
                        {p.state === "UNAVAILABLE"
                          ? "—"
                          : money(p.spend, o.currency)}
                      </td>
                      <td>
                        {v?.cac != null
                          ? money(v.cac, o.currency) +
                            (v.provisional ? "*" : "")
                          : "—"}
                      </td>
                      <td>
                        {v?.effectiveness != null
                          ? `${v.effectiveness.toFixed(2)}%${v.provisional ? "*" : ""}`
                          : "—"}
                      </td>
                      <td>
                        <MetaCampaignAssessment
                          value={v}
                          today={localDay(o.timezone)}
                        />
                      </td>
                    </tr>
                  );
                })}
            </tbody>
          </table>
          <p className="hint">
            Ventas totales del diplomado y país, de todos los asesores. El CAC
            compara el gasto de la campaña con ese total del mismo período;
            no representa atribución individual de compras por Meta. * Suma
            parcial: faltan días de ventas; CAC y efectividad con asterisco son
            provisionales y usan las ventas registradas. Evaluación de
            resultados: {ratings[o.rating]}.
          </p>
        </div>
      )}
      <MetaDailyDetail
        dataRevision={dataRevision}
        key={o.id}
        item={o}
        initialPeriod={period}
        initialSince={o.periods[period]?.since}
        initialUntil={o.periods[period]?.until}
      />
      <p>
        Primera circulación conocida: {date(o.firstDelivery)} ·{" "}
        {o.ageDays ?? "—"} días transcurridos. Última circulación:{" "}
        {date(o.lastDelivery)}. El histórico disponible puede empezar después de
        la circulación real.
      </p>
      <p>
        Las clasificaciones son cálculos internos, según los criterios de
        evaluación y el volumen de resultados disponible. No son puntuaciones
        oficiales de Meta. Un estado efectivo activo no garantiza entrega
        actual.
      </p>
      <MetaObjectLink item={o} />
    </dialog>
    {minimized&&<button type="button" className="meta-detail-dock" onClick={()=>setMinimized(false)}>↗ {replacementOpen?"Reemplazar":"Evaluación"} · {o.alias?.name??o.name}</button>}
    </>
  );
}
function MetaSharing({
  account,
  onClose,
}: {
  account: Account;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const [users, setUsers] = useState<
      { id: string; name: string; email: string; role: string }[]
    >([]),
    [grants, setGrants] = useState<{ userId: string; canSync: boolean }[]>([]),
    [message, setMessage] = useState(""),
    [busy, setBusy] = useState(false);
  useEffect(() => {
    ref.current?.showModal();
    let live = true;
    Promise.all([
      api("meta-ads/directory"),
      api(`meta-ads/accounts/${account.id}/grants`),
    ])
      .then(([u, g]) => {
        if (live) {
          setUsers(u);
          setGrants(g);
        }
      })
      .catch((e) => setMessage(e.message));
    return () => {
      live = false;
    };
  }, [account.id]);
  return (
    <dialog
      ref={ref}
      className="meta-detail"
      onCancel={onClose}
      onClick={(e) => {
        if (e.target !== e.currentTarget) return;
        const r = e.currentTarget.getBoundingClientRect();
        if (
          e.clientX < r.left ||
          e.clientX > r.right ||
          e.clientY < r.top ||
          e.clientY > r.bottom
        )
          onClose();
      }}
    >
      <h2>Permisos · {account.name}</h2>
      <p>
        Selecciona quién puede ver los resultados y el gasto de esta cuenta. A
        los administradores también puedes permitirles actualizar sus datos
        desde Meta. Tu acceso como OWNER se conserva siempre.
      </p>
      <div className="stack">
        {users.map((u) => (
          <div className="row" key={u.id}>
            <label className="check">
              <input
                type="checkbox"
                aria-label={`Permitir ver esta cuenta a ${u.name}`}
                checked={grants.some((g) => g.userId === u.id)}
                disabled={busy || u.role === "OWNER"}
                onChange={(e) =>
                  setGrants((old) =>
                    e.target.checked
                      ? [...old, { userId: u.id, canSync: false }]
                      : old.filter((g) => g.userId !== u.id),
                  )
                }
              />
              {u.name} · {u.email} · {u.role}
            </label>
            {u.role === "ADMIN" && grants.some((g) => g.userId === u.id) && (
              <label className="check">
                <input
                  type="checkbox"
                  checked={
                    grants.find((g) => g.userId === u.id)?.canSync ?? false
                  }
                  onChange={(e) =>
                    setGrants((old) =>
                      old.map((g) =>
                        g.userId === u.id
                          ? { ...g, canSync: e.target.checked }
                          : g,
                      ),
                    )
                  }
                />
                Puede actualizar datos desde Meta
              </label>
            )}
          </div>
        ))}
      </div>
      {message && <p role="status">{message}</p>}
      <div className="row">
        <button
          type="button"
          disabled={busy}
          onClick={() => {
            setBusy(true);
            api(`meta-ads/accounts/${account.id}/grants`, "PUT", { grants })
              .then(onClose)
              .catch((e) => setMessage(e.message))
              .finally(() => setBusy(false));
          }}
        >
          Guardar permisos
        </button>
        <button
          className="ui-close-button"
          type="button"
          disabled={busy}
          onClick={onClose}
        >
          Cerrar
        </button>
      </div>
    </dialog>
  );
}
