import type { LaunchStep } from "./campaign-policy";

// This exact historical message was emitted only before a transport request.
// Never infer safety from a generic timeout, a Meta rejection or an unknown result.
export const legacyPacingMessage =
  "Las consultas están en cola para evitar ráfagas. El avance está guardado.";
export const interruptedMetaConfirmation =
  "Se interrumpió la confirmación de una solicitud a Meta. Revisa los objetos creados; no se repetirá automáticamente.";
export function canResumeLocalWait(d: {
  status: string;
  error: string | null;
  steps: LaunchStep[];
}) {
  if (d.status !== "NEEDS_REVIEW" || d.error !== legacyPacingMessage)
    return false;
  const index = d.steps.findIndex((s) => s.state !== "DONE");
  return (
    index >= 0 &&
    d.steps[index].state === "UNCERTAIN" &&
    !d.steps[index].receipt &&
    d.steps.slice(index + 1).every((s) => s.state === "PENDING" && !s.receipt)
  );
}
export function canResumeReadVerification(d: {
  status: string;
  error: string | null;
  steps: LaunchStep[];
}) {
  if (d.status !== "NEEDS_REVIEW") return false;
  const index = d.steps.findIndex((s) => s.state !== "DONE");
  const step = d.steps[index];
  if (
    !step ||
    step.receipt ||
    !d.steps.slice(index + 1).every((s) => s.state === "PENDING" && !s.receipt)
  )
    return false;
  if (d.error === interruptedMetaConfirmation)
    return (
      step.state === "RUNNING" &&
      ["VERIFY", "VERIFY_LIVE", "VERIFY_CREATIVE", "VIDEO_READY"].includes(step.kind)
    );
  return (
    (step.kind === "VERIFY" || step.kind === "VERIFY_LIVE") &&
    step.state === "UNCERTAIN" &&
    !!d.error?.includes("The ids query parameter is deprecated in v26.0+")
  );
}
export function launchPollDelay(
  next: {
    waiting?: boolean;
    nextAttemptAt?: string | null;
  },
  now = Date.now(),
) {
  const until = Date.parse(next.nextAttemptAt ?? "");
  return next.waiting && Number.isFinite(until)
    ? Math.max(300, Math.min(86400000, until - now + 100))
    : 300;
}
