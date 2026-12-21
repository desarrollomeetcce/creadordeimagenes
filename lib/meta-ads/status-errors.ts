import { randomUUID } from "node:crypto";
import { AppError } from "../errors";

export type StatusStage = "PERMISSIONS" | "INVENTORY" | "READ" | "QUOTA" | "VALIDATION" | "WRITE" | "SAVE";
/** Unknown driver errors may contain SQL, URLs or credentials. Never forward them. */
export function metaStatusFailure(error: unknown, stage: StatusStage) {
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
