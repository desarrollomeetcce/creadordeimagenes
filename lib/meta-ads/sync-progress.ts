import {syncAuthorizationNeedsReconnect} from "./credential-recovery";
import { focusedLabels } from "./focused-labels";
import { requiresMetaReconnect } from "./graph-error";
const labels = [
  "Campañas",
  "Conjuntos de anuncios",
  "Anuncios",
  "Resultados de campañas",
  "Resultados de conjuntos",
  "Resultados de anuncios",
];
export type SyncProgress = {
  authorizationRequired: boolean;
  focused: boolean;
  inventory: "all" | "recent";
  recentReady: boolean;
  historyProcessed: number;
  historyTotal: number;
  waitReason: "quota" | "pacing" | null;
  recentDays: number;
  scope: string | null;
  status:
    | "waiting"
    | "paused"
    | "cancelled"
    | "disabled"
    | "queued"
    | "running"
    | "error"
    | "complete"
    | "stalled";
  phase: number;
  totalPhases: number;
  label: string;
  pages: number;
  processed: number;
  lastActivityAt: string | null;
  nextSyncAt: string | null;
  attemptAt: string | null;
  credentialRevision: number | null;
};
export function syncProgress(
  a: {
    enabled: boolean;
    syncedAt: Date | null;
    nextSyncAt: Date | null;
    syncError: string | null;
    syncState: unknown;
    connectionQuotaBlockedUntil?: string | null;
    connection?:{verifiedAt?:Date|string|null};
    connectionVerifiedAt?:Date|string|null;
  },
  now = Date.now(),
): SyncProgress {
  const s = (
    a.syncState && typeof a.syncState === "object" ? a.syncState : {}
  ) as {
    stop?: string;
    refreshOnly?: boolean;
    quotaUntil?: unknown;
    waitReason?: unknown;
    recentReady?: boolean;
    historyProcessed?: unknown;
    historyTotal?: unknown;
    inventory?: "all" | "recent";
    recentDays?: number;
    plan?: string;
    since?: string;
    until?: string;
    phase?: unknown;
    pages?: unknown;
    processed?: unknown;
    updatedAt?: unknown;
    started?: unknown;
    lastRun?: {
      refreshOnly?: boolean;
      historyProcessed?: unknown;
      historyTotal?: unknown;
      pages?: unknown;
      processed?: unknown;
      finishedAt?: unknown;
      since?: string;
      until?: string;
      plan?: string;
      inventory?: "all" | "recent";
      recentDays?: number;
      recentReady?: boolean;
    };
    lastAttempt?: { at?: unknown; revision?: unknown };
  };
  const integer = (n: unknown) =>
    typeof n === "number" && Number.isSafeInteger(n) && n >= 0 ? n : 0;
  const date = (d: unknown) =>
    typeof d === "string" && Number.isFinite(Date.parse(d)) ? d : null;
  const focused = s.plan === "focus" || s.lastRun?.plan === "focus";
  const refreshOnly = typeof s.phase === "number" ? !!s.refreshOnly : !!s.lastRun?.refreshOnly;
  const totalPhases = focused ? (refreshOnly ? 10 : focusedLabels.length) : 6;
  const phase =
    typeof s.phase === "number" && s.phase >= 0 && s.phase < totalPhases
      ? Math.floor(s.phase)
      : null;
  const lastActivityAt = date(s.updatedAt) ?? date(s.started);
  const waiting = a.enabled && phase === null && !a.syncedAt;
  const stale =
    phase !== null
      ? !!lastActivityAt && now - Date.parse(lastActivityAt) > 180000
      : waiting && !!a.nextSyncAt && now - a.nextSyncAt.valueOf() > 180000;
  const activeQuota = a.connectionQuotaBlockedUntil !== undefined
    ? (a.connectionQuotaBlockedUntil ?? (s.waitReason === "pacing" ? s.quotaUntil : null))
    : s.quotaUntil;
  const quotaWaiting = !!date(activeQuota) && Date.parse(date(activeQuota)!) > now;
  const status = !a.enabled
    ? s.stop === "paused"
      ? "paused"
      : s.stop === "cancelled"
        ? "cancelled"
        : "disabled"
    : quotaWaiting
      ? "waiting"
      : a.syncError
        ? "error"
        : stale
          ? "stalled"
          : phase !== null
            ? "running"
            : waiting
              ? "queued"
              : "complete";
  const authorizationRequired = syncAuthorizationNeedsReconnect(a);
  const awaitingAuthorizationRead = requiresMetaReconnect(a.syncError) && !authorizationRequired;
  return {
    authorizationRequired,
    focused,
    inventory:
      (phase === null ? s.lastRun?.inventory : s.inventory) === "all"
        ? "all"
        : "recent",
    historyProcessed: integer(
      phase === null ? s.lastRun?.historyProcessed : s.historyProcessed,
    ),
    historyTotal: integer(
      phase === null ? s.lastRun?.historyTotal : s.historyTotal,
    ),
    waitReason:
      status === "waiting"
        ? a.connectionQuotaBlockedUntil ? "quota" : s.waitReason === "pacing"
          ? "pacing"
          : "quota"
        : null,
    recentReady: !!(
      s.recentReady ||
      (phase === null && s.lastRun?.recentReady)
    ),
    recentDays: s.recentDays ?? s.lastRun?.recentDays ?? (focused ? 7 : 30),
    scope:
      refreshOnly ? "Actualización de 7 días y estados activos; catálogo e histórico previos conservados" : (phase !== null ? s.inventory : s.lastRun?.inventory) === "all"
        ? "Catálogo activo y desactivado sin límite de antigüedad · comparativos de 30 días e histórico disponible en Meta"
        : (phase !== null ? s.since : s.lastRun?.since)
          ? `${phase !== null ? s.since : s.lastRun?.since} → ${phase !== null ? s.until : s.lastRun?.until} · ${(phase !== null ? s.plan : s.lastRun?.plan) === "focus" ? ((phase !== null ? s.inventory : s.lastRun?.inventory) === "all" ? "activos y desactivados, sin límite de antigüedad; estadísticas históricas independientes" : "activos o con entrega reciente; estadísticas históricas independientes") : (phase !== null ? s.plan : s.lastRun?.plan) === "activity" ? "solo objetos con actividad en el periodo" : "catálogo completo"}`
          : null,
    status,
    phase: status === "complete" ? totalPhases : (phase ?? 0),
    totalPhases,
    label: authorizationRequired
      ? "Reconectar Meta para continuar"
      : awaitingAuthorizationRead ? "Conexión comprobada; pendiente de una nueva lectura"
      : status === "waiting"
        ? !a.connectionQuotaBlockedUntil && s.waitReason === "pacing"
          ? "Esperando el turno de consulta"
          : "En espera por límite de consultas de Meta"
        : status === "paused"
          ? "Sincronización pausada"
          : status === "cancelled"
            ? "Sincronización cancelada"
            : status === "disabled"
              ? "Sincronización deshabilitada"
              : status === "error"
                ? "Importación detenida por un error"
                : status === "stalled"
                  ? "Sin avance reciente confirmado"
                  : status === "queued"
                    ? "Esperando al ejecutor"
                    : status === "complete"
                      ? (refreshOnly ? "Actualización reciente completada" : "Última importación completada")
                      : s.plan === "focus"
                        ? !refreshOnly && s.inventory === "all" &&
                          phase !== null &&
                          phase >= 3 &&
                          phase < 6
                          ? [
                              "Todas las campañas",
                              "Todos los conjuntos",
                              "Todos los anuncios",
                            ][phase - 3]
                          : focusedLabels[phase ?? 0]
                        : (s.plan === "activity"
                            ? [
                                "Resultados de campañas",
                                "Resultados de conjuntos",
                                "Resultados de anuncios",
                                "Detalles de campañas",
                                "Detalles de conjuntos",
                                "Detalles de anuncios",
                              ]
                            : labels)[phase ?? 0],
    pages: integer(phase === null ? s.lastRun?.pages : s.pages),
    processed: integer(phase === null ? s.lastRun?.processed : s.processed),
    lastActivityAt: lastActivityAt ?? date(s.lastRun?.finishedAt),
    nextSyncAt: quotaWaiting ? date(activeQuota) : a.nextSyncAt?.toISOString() ?? null,
    attemptAt: date(s.lastAttempt?.at),
    credentialRevision: integer(s.lastAttempt?.revision) || null,
  };
}
