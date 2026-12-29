import { randomUUID } from "node:crypto";
import { AppError } from "../errors";
import { MetaQuotaWait } from "./quota";
import { MetaGraphError, isGraphQuota } from "./graph-error";

export type StatusStage = "PERMISSIONS" | "INVENTORY" | "READ" | "QUOTA" | "VALIDATION" | "WRITE" | "SAVE";
/** Unknown driver errors may contain SQL, URLs or credentials. Never forward them. */
export function metaStatusFailure(error: unknown, stage: StatusStage) {
  if (error instanceof MetaQuotaWait ||
      (error instanceof MetaGraphError && isGraphQuota(error.diagnostic.httpStatus, error.diagnostic.code))) {
    const retryAt = error.retryAt;
    const when = retryAt && Number.isFinite(retryAt.valueOf())
      ? ` Puedes volver a intentarlo después del ${retryAt.toLocaleString("es-PE", { timeZone: "America/Lima" })} (hora de Perú).`
      : " Vuelve a intentarlo cuando termine la pausa de Meta.";
    return new AppError(
      (error instanceof MetaQuotaWait && error.reason === "pacing"
        ? "La cola de consultas está ocupada."
        : "Hay una pausa vigente por límite de consultas a Meta.") +
      (stage === "WRITE" && error instanceof MetaGraphError
        ? " Meta rechazó el cambio; no confirmó el nuevo estado."
        : " No se envió la orden de cambio a Meta.") +
      " Un pendiente interno no confirma el estado en Meta. Esta acción no se reintenta automáticamente." + when,
      429,
    );
  }
  if (error instanceof AppError) return error;
  const raw = error && typeof error === "object" ? (error as { code?: unknown }).code : null;
  const code = typeof raw === "string" && /^(?:P100[012]|P101[017]|P202[458]|P2034|40001|40P01|53300|57014)$/.test(raw)
    ? raw : "INTERNAL";
  const reference = randomUUID();
  console.error(JSON.stringify({ event: "meta_status_error", stage, code, reference }));
  return new AppError(
    (stage === "WRITE" || stage === "SAVE"
      ? "No se pudo confirmar el resultado del cambio. Actualiza el estado antes de repetir la acción."
      : "No se pudo preparar el cambio de estado. No se envió la orden a Meta.") +
    ` Paso: ${stage} · código ${code} · referencia ${reference}.`,
    503,
  );
}
