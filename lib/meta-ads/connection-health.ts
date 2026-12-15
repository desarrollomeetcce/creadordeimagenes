/** Presentation policy: live shared quota is authoritative; saved account waits are historical. */
export function connectionQuotaHealth(
  connection: { quotaBlockedUntil?: string | null; lastError?: string | null },
  accounts: {
    progress?: {
      status?: string;
      waitReason?: string | null;
      nextSyncAt?: string | null;
    };
  }[],
  now = Date.now(),
) {
  const timestamp = (value: string | null | undefined) =>
    value ? Date.parse(value) : NaN;
  const retry = timestamp(connection.quotaBlockedUntil);
  // Compatibility with older API responses while the deployment rolls over.
  const known = connection.quotaBlockedUntil !== undefined;
  const waits = accounts.filter(
    (a) =>
      a.progress?.status === "waiting" && a.progress.waitReason === "quota",
  );
  const fallback = waits
    .map((a) => timestamp(a.progress?.nextSyncAt))
    .filter((n) => Number.isFinite(n) && n > now);
  const deadline = known
    ? retry
    : fallback.length
      ? Math.max(...fallback)
      : NaN;
  return {
    limited: Number.isFinite(deadline) && deadline > now,
    retryAt:
      Number.isFinite(deadline) && deadline > now
        ? new Date(deadline).toISOString()
        : null,
    pendingResume:
      waits.length > 0 && !(Number.isFinite(deadline) && deadline > now),
  };
}
export function connectionCheckMessage(result: {
  quotaBlockedUntil?: string | null;
}) {
  return result.quotaBlockedUntil
    ? "Credencial comprobada. Meta mantiene una pausa compartida de consultas; espera al reintento indicado en la conexión. Los datos guardados se conservan."
    : "Credencial comprobada. Esta acción no actualiza los datos de Rendimiento ni confirma que todas sus consultas estén disponibles.";
}
