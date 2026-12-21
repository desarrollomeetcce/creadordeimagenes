import { AppError } from "../errors";
export type GraphDiagnostic = {
  httpStatus: number;
  method?: "GET" | "POST";
  code: number | null;
  subcode: number | null;
  message: string;
  userTitle?: string;
  userMessage?: string;
  version: string;
  endpoint: string;
  fields: string;
};
export function redactGraphMessage(value: unknown, token: string) {
  let message =
    typeof value === "string"
      ? value
      : "Meta no devolvió un mensaje de error compatible.";
  message = message.replace(/(?:%[0-9a-f]{2})+/gi, (fragment) => {
    try {
      return decodeURIComponent(fragment);
    } catch {
      return "[dato omitido]";
    }
  });
  // Only this bounded, scrubbed message may reach the UI/audit. Never retain the response envelope.
  for (const secret of [
    token,
    encodeURIComponent(token),
    JSON.stringify(token).slice(1, -1),
  ])
    if (secret) message = message.split(secret).join("[credencial omitida]");
  return message
    .replace(/https?:\/\/[^\s<>"']+/gi, "[URL omitida]")
    .replace(/(?:Bearer\s+)[^\s,"';]+/gi, "Bearer [credencial omitida]")
    .replace(
      /(?:access_token|client_secret|appsecret_proof|authorization)\s*[=:]\s*["']?[^\s,"';}]+/gi,
      "credencial=[omitida]",
    )
    .replace(/[A-Za-z0-9_.~+\/-]{32,}/g, "[dato omitido]")
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .slice(0, 600);
}
// Graph often reports throttling as HTTP 400, rather than HTTP 429.
export function isGraphQuota(status: number, code: number | null) {
  return status === 429 || [4, 17, 32, 613, 80000, 80004].includes(code ?? -1);
}
/** Stored diagnostics are already scrubbed; authorization failures require a person to reconnect. */
export function requiresMetaReconnect(error: unknown): boolean {
  if (error instanceof MetaGraphError)
    return (
      error.diagnostic.httpStatus === 401 ||
      [102, 190].includes(error.diagnostic.code ?? -1)
    );
  const text =
    typeof error === "string"
      ? error
      : error instanceof AppError && error.status === 409
        ? error.message
        : null;
  return (
    !!text &&
    /(?:c[oó]digo|code)\s*(?:190|102)\b|HTTP\s*401\b|(?:access token|token de acceso|token de Facebook).*(?:expired|caduc|expir)/i.test(
      text,
    )
  );
}
export function retryDelay(header: string | null, now = Date.now()) {
  if (!header || header.length > 100) return 0;
  const seconds = /^\d+(?:\.\d+)?$/.test(header)
    ? Number(header)
    : (Date.parse(header) - now) / 1000;
  return Number.isFinite(seconds)
    ? Math.max(0, Math.min(86400000, seconds * 1000))
    : 0;
}
export class MetaGraphError extends AppError {
  diagnostic: GraphDiagnostic;
  retryAt?: Date;
  constructor(
    status: number,
    payload: unknown,
    token: string,
    context: {
      version: string;
      endpoint: string;
      fields: string;
      method?: "GET" | "POST";
    },
  ) {
    const raw =
      payload && typeof payload === "object"
        ? (payload as { error?: unknown }).error
        : null;
    const error =
      raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
    const integer = (v: unknown) =>
      typeof v === "number" && Number.isSafeInteger(v) ? v : null;
    const diagnostic = {
      httpStatus: status,
      code: integer(error.code),
      subcode: integer(error.error_subcode),
      message: redactGraphMessage(error.message, token),
      ...(typeof error.error_user_title === "string"
        ? { userTitle: redactGraphMessage(error.error_user_title, token) }
        : {}),
      ...(typeof error.error_user_msg === "string"
        ? { userMessage: redactGraphMessage(error.error_user_msg, token) }
        : {}),
      ...context,
    };
    super(
      `Meta Graph ${context.version} · ${context.method ?? "GET"} /${context.endpoint} · campos ${context.fields} · HTTP ${status}${diagnostic.code !== null ? ` · código ${diagnostic.code}` : ""}${diagnostic.subcode !== null ? ` / subcódigo ${diagnostic.subcode}` : ""}: ${diagnostic.message}${diagnostic.userTitle ? " · " + diagnostic.userTitle : ""}${diagnostic.userMessage ? " · " + diagnostic.userMessage : ""}`,
      isGraphQuota(status, diagnostic.code) ? 429 : 502,
    );
    this.name = "MetaGraphError";
    this.diagnostic = diagnostic;
  }
}
export const optionalFieldError = (e: unknown): e is MetaGraphError =>
  e instanceof MetaGraphError &&
  [10, 100, 200].includes(e.diagnostic.code ?? -1) &&
  e.diagnostic.httpStatus !== 429;

// Prisma/driver messages may contain query arguments. Only expose a recognized code.
export function internalErrorCode(error: unknown): string | null {
  const code =
    error && typeof error === "object"
      ? (error as { code?: unknown }).code
      : null;
  return typeof code === "string" &&
    /^(?:P\d{4}|[0-9A-Z]{5}|ECONNREFUSED|ECONNRESET|ETIMEDOUT)$/.test(code)
    ? code
    : null;
}
