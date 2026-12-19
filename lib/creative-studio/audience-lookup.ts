import { AppError } from "../errors";
import { MetaGraphError, requiresMetaReconnect } from "../meta-ads/graph-error";
import type { AudienceLookupIssue } from "./audience-lookup-issue";
export class AudienceLookupError extends AppError {
  constructor(public issue: AudienceLookupIssue) {
    super(issue.message, issue.kind === "AUTH" ? 409 : 429);
  }
}
export function audienceLookupError(error: unknown): unknown {
  if (error instanceof AudienceLookupError) return error;
  if (
    requiresMetaReconnect(error) ||
    (error instanceof AppError &&
      /token de Facebook caducó/.test(error.message))
  ) {
    const checkpoint =
      error instanceof MetaGraphError &&
      error.diagnostic.code === 190 &&
      error.diagnostic.subcode === 452;
    return new AudienceLookupError({
      kind: "AUTH",
      action: checkpoint ? "FACEBOOK_CHECK" : "RECONNECT",
      retryAt: null,
      message: checkpoint
        ? "Facebook está solicitando revisar el acceso de la cuenta que autorizó esta conexión (190/452). Su titular debe entrar a Facebook y completar las indicaciones que aparezcan; después vuelve a consultar. Si sigue rechazando el acceso, reconecta en Meta Ads. El modo incógnito no renueva la autorización guardada."
        : "Meta rechazó o caducó la autorización guardada para esta cuenta. Reconecta la misma conexión desde Meta Ads y vuelve a consultar. Se conserva la segmentación seleccionada.",
    });
  }
  if (error instanceof AppError && error.status === 429) {
    const deadline = (error as { retryAt?: Date }).retryAt;
    return new AudienceLookupError({
      kind: "RATE_LIMIT",
      action: "WAIT",
      retryAt:
        deadline instanceof Date && Number.isFinite(deadline.valueOf())
          ? deadline.toISOString()
          : null,
      message:
        "La búsqueda está temporalmente en espera. Se conservan tus selecciones; vuelve a consultar después de la pausa indicada. Este aviso no requiere reconectar Facebook.",
    });
  }
  return error;
}
/** Share identical in-flight reads only. Callers authorize before joining and
 * recheck scope before issuing a proof. No completed result, permission or
 * authorization failure is cached: an explicit recovery retry checks Meta again. */
export class AudienceLookupReads<T> {
  private pending = new Map<string, Promise<T>>();
  async run(scope: string, query: string, work: () => Promise<T>): Promise<T> {
    const key = JSON.stringify([scope, query]);
    const found = this.pending.get(key);
    if (found) return found;
    if (this.pending.size >= 100)
      throw new AudienceLookupError({
        kind: "RATE_LIMIT",
        action: "WAIT",
        retryAt: new Date(Date.now() + 1000).toISOString(),
        message:
          "Hay búsquedas en curso. Espera un momento y vuelve a consultar.",
      });
    const task = Promise.resolve()
      .then(work)
      .catch((error) => {
        throw audienceLookupError(error);
      })
      .finally(() => this.pending.delete(key));
    this.pending.set(key, task);
    return task;
  }
}
