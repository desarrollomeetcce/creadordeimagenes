export type PublicationHistoryItem = {
  id: string;
  status: string;
  scheduledAt: string;
  remoteId?: string | null;
  publicationConfirmedAt?: string | null;
  whatsappRequested?: boolean;
  whatsappStatus?: string | null;
};
export function publicationHistoryState(
  p: PublicationHistoryItem,
  now = Date.now(),
) {
  const confirmed =
    p.status === "PUBLISHED" ||
    (p.status === "PUBLISHED_WARNING" &&
      !!p.publicationConfirmedAt &&
      Number.isFinite(Date.parse(p.publicationConfirmedAt)));
  const missingWhatsapp =
    p.whatsappRequested && p.whatsappStatus !== "CONFIRMED";
  if (confirmed)
    return {
      confirmed: true,
      label: missingWhatsapp
        ? "Publicada · WhatsApp sin confirmar"
        : p.status === "PUBLISHED_WARNING"
          ? "Publicada · revisar opciones"
          : "Publicada",
      tone:
        missingWhatsapp || p.status === "PUBLISHED_WARNING"
          ? "warning"
          : "published",
    };
  if (p.status === "PUBLISHED_WARNING")
    return {
      confirmed: false,
      label: "Confirmación pendiente · revisar",
      tone: "warning",
    };
  if (p.status === "PUBLISHING" || (p.status === "SCHEDULED" && p.remoteId))
    return {
      confirmed: false,
      label: "Meta está procesando",
      tone: "processing",
    };
  if (p.status === "SCHEDULED")
    return {
      confirmed: false,
      label:
        Date.parse(p.scheduledAt) <= now
          ? "Pendiente de procesamiento"
          : "Programada",
      tone: "pending",
    };
  return {
    confirmed: false,
    label:
      (
        {
          FAILED: "No publicada · revisar",
          UNCERTAIN: "Resultado por confirmar",
          CANCELLED: "Cancelada",
        } as Record<string, string>
      )[p.status] ?? p.status,
    tone: p.status === "CANCELLED" ? "pending" : "warning",
  };
}
/** History reads only our stored receipts. No Graph calls or publication writes. */
export function publicationHistoryDelay(
  rows: PublicationHistoryItem[],
  now = Date.now(),
): number | null {
  if (rows.some((p) => p.status === "PUBLISHING")) return 5000;
  const dates = rows
    .filter((p) => p.status === "SCHEDULED")
    .map((p) => Date.parse(p.scheduledAt))
    .filter(Number.isFinite);
  if (!dates.length) return null;
  return Math.min(...dates) <= now + 60000
    ? 5000
    : Math.min(60000, Math.max(5000, Math.min(...dates) - now));
}
