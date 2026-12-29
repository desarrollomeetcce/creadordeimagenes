import { readTargetingCursor, targetingSearchScope, targetingResultPage } from "../creative-studio/targeting-pagination";
import {
  detailedTargetingFields,
  detailedFieldSchema,
  validDetailedId,
  detailedMetaRows,
  type BrowseCategory,
} from "../creative-studio/detailed-targeting";
import { randomUUID, createHmac } from "node:crypto";
import { AppError, demand } from "../errors";
import { focusedEffectiveStatuses } from "./focused-inventory";
import {
  MetaGraphError,
  retryDelay,
  optionalFieldError,
  type GraphDiagnostic,
} from "./graph-error";
export const MCP_URL = "https://mcp.facebook.com/ads";
export type Operation =
  "accounts" | "campaigns" | "adsets" | "ads" | "insights";
export type MetaTool = {
  name: string;
  inputSchema: {
    properties?: Record<string, { type?: string; enum?: unknown[] }>;
    required?: string[];
  };
  annotations?: { readOnlyHint?: boolean; destructiveHint?: boolean };
};
export type Page = {
  data: Record<string, unknown>[];
  after?: string;
  warnings?: GraphDiagnostic[];
};
export type Query = {
  statusOnly?: boolean;
  campaignId?: string;
  insightIds?: string[];
  objectId?: string;
  aggregate?: boolean;
  activeOnly?: boolean;
  configuredStatus?: "ACTIVE" | "PAUSED";
  inventoryAll?: boolean;
  ids?: string[];
  accountView?: "minimal" | "metadata" | "status" | "business";
  accountId?: string;
  after?: string;
  level?: string;
  since?: string;
  until?: string;
};
export async function boundedResponse(r: Response, max = 6_000_000) {
  const reader = r.body?.getReader();
  demand(reader, "Meta devolvió una respuesta vacía.", 502);
  let size = 0;
  const chunks: Uint8Array[] = [];
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      demand(
        size <= max,
        "La respuesta de Meta supera el límite. Reduce el tamaño de página.",
        502,
      );
      chunks.push(value);
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
  return Buffer.concat(chunks).toString("utf8");
}
export function safeMetaURL(raw: string) {
  const u = new URL(raw);
  demand(
    u.protocol === "https:" &&
      !u.username &&
      !u.password &&
      ["mcp.facebook.com", "www.facebook.com", "graph.facebook.com"].includes(
        u.hostname,
      ) &&
      (!u.port || u.port === "443"),
    "Meta devolvió un destino de autorización no permitido.",
    502,
  );
  return u;
}
export async function external(raw: string, init: RequestInit = {}) {
  safeMetaURL(raw);
  try {
    return await fetch(raw, {
      ...init,
      redirect: "error",
      signal: AbortSignal.timeout(25000),
    });
  } catch {
    throw new AppError(
      "No se pudo conectar con Meta. Comprueba conectividad y vuelve a intentarlo.",
      503,
    );
  }
}
function fail(status: number) {
  throw new AppError(
    status === 401 || status === 403
      ? "Meta rechazó la autorización. Reconecta y comprueba ads_read y el acceso a la cuenta."
      : status === 429
        ? "Meta limitó las consultas. Espera antes de sincronizar de nuevo."
        : "Meta no aceptó la consulta. Revisa permisos, versión y compatibilidad de campos.",
    status === 429 ? 429 : 502,
  );
}
function page(raw: unknown): Page {
  const value = raw as {
    data?: unknown[];
    paging?: { cursors?: { after?: string }; next?: string };
  };
  demand(
    Array.isArray(value?.data) && value.data.length <= 500,
    "Meta devolvió un formato incompatible con la importación.",
    502,
  );
  const after = value.paging?.next ? value.paging?.cursors?.after : undefined;
  demand(!after || after.length <= 4000, "Cursor de Meta inválido.", 502);
  return {
    data: value.data.filter(
      (r): r is Record<string, unknown> =>
        !!r && typeof r === "object" && !Array.isArray(r),
    ),
    ...(after ? { after } : {}),
  };
}
export function readTool(t: MetaTool) {
  return (
    typeof t.name === "string" &&
    /^(get|list|fetch|read|search|query)[_A-Z-]/i.test(t.name) &&
    !/(create|update|delete|pause|resume|publish|mutate|execute|batch|budget)/i.test(
      t.name,
    ) &&
    t.annotations?.destructiveHint !== true
  );
}
const patterns: Record<Operation, RegExp> = {
  accounts: /(ad_?accounts|advertising_?accounts)/i,
  campaigns: /campaigns/i,
  adsets: /ad_?sets/i,
  ads: /(^|_)ads($|_)/i,
  insights: /insights/i,
};
export function selectTool(tools: MetaTool[], op: Operation) {
  const tool = tools.find((t) => readTool(t) && patterns[op].test(t.name));
  demand(
    tool,
    `El MCP no ofrece una herramienta de lectura compatible para ${op}. Usa Marketing API o revisa las herramientas disponibles.`,
    409,
  );
  return tool;
}
export function toolArguments(tool: MetaTool, op: Operation, q: Query) {
  const props = tool.inputSchema?.properties ?? {},
    args: Record<string, unknown> = {};
  const put = (names: string[], value: unknown) => {
    const key = names.find((n) => Object.hasOwn(props, n));
    if (key && value !== undefined) {
      let v = value;
      if (props[key].type === "string" && typeof v === "object")
        v = JSON.stringify(v);
      if (props[key].type === "array" && typeof v === "string")
        v = v.split(",");
      if (props[key].enum)
        demand(
          props[key].enum!.includes(v),
          `La herramienta ${tool.name} no admite el parámetro ${key} necesario.`,
          409,
        );
      args[key] = v;
      return key;
    }
    return undefined;
  };
  if (op !== "accounts")
    demand(
      put(["ad_account_id", "account_id"], q.accountId),
      "El MCP no permite restringir esta consulta a una cuenta publicitaria.",
      409,
    );
  put(["limit", "page_size"], 100);
  if (q.after)
    demand(
      put(["after", "cursor"], q.after),
      "El MCP no ofrece paginación compatible. Usa Marketing API.",
      409,
    );
  put(["fields"], fields(op));
  if (op === "insights") {
    demand(
      put(["level"], q.level),
      "El MCP no permite seleccionar el nivel de estadísticas.",
      409,
    );
    demand(
      put(["time_increment"], 1),
      "El MCP no permite obtener datos diarios compatibles.",
      409,
    );
    demand(
      put(["action_attribution_windows"], ["7d_click", "1d_view"]),
      "El MCP no permite fijar una atribución comparable.",
      409,
    );
    demand(
      put(["action_report_time"], "impression"),
      "El MCP no permite fijar la fecha de atribución.",
      409,
    );
    if (q.since)
      demand(
        put(["time_range"], { since: q.since, until: q.until }),
        "El MCP no acepta el rango de fechas necesario.",
        409,
      );
    else
      demand(
        put(["date_preset"], "maximum"),
        "El MCP no ofrece histórico compatible.",
        409,
      );
  }
  for (const key of tool.inputSchema.required ?? [])
    demand(
      args[key] !== undefined,
      `La herramienta ${tool.name} requiere ${key}, que este adaptador no admite. Usa Marketing API.`,
      409,
    );
  return args;
}
export function fields(op: Operation) {
  return op === "accounts"
    ? "id,name,currency,timezone_name,account_status,business{id,name}"
    : op === "campaigns"
      ? "id,name,objective,status,effective_status,created_time,start_time"
      : op === "adsets"
        ? "id,name,campaign_id,optimization_goal,status,effective_status,created_time,start_time"
        : op === "ads"
          ? "id,name,campaign_id,adset_id,status,effective_status,created_time,creative{image_url,thumbnail_url}"
          : "account_id,campaign_id,campaign_name,adset_id,adset_name,ad_id,ad_name,date_start,date_stop,spend,impressions,clicks,actions";
}
// Drain reserved reads before returning an error; no requests escape a failed batch.
export async function settledReads<T>(reads: Promise<T>[]): Promise<T[]> {
  const results = await Promise.allSettled(reads);
  const error = results.find(
    (r): r is PromiseRejectedResult => r.status === "rejected",
  );
  if (error) throw error.reason;
  return results.map((r) => (r as PromiseFulfilledResult<T>).value);
}
export async function readAvailableMetadata(read: Promise<Page>): Promise<Page> {
  try {
    return await read;
  } catch (error) {
    if (
      error instanceof MetaGraphError &&
      error.diagnostic.httpStatus === 400 &&
      error.diagnostic.code === 100 &&
      error.diagnostic.subcode === 33
    ) {
      return { data: [] };
    }
    throw error;
  }
}
export class MetaReader {
  private unavailableAccountFields = new Set<string>();
  private cachedTools: MetaTool[] | null = null;
  private session = "";
  private protocol = "2025-03-26";
  constructor(
    private token: string,
    private transport: string,
    private version: string,
    private appSecret?: string,
    private quota?: {
      beforeRead: () => Promise<unknown>;
      limited: (error: MetaGraphError, retryMs: number) => Promise<void>;
    },
  ) {}
  /** Explicit studio operations; never called by polling/import or financial views. */
  async launchRequest(
    accountId: string,
    edge:
      | "assigned_pages"
      | "pages"
      | "promote_pages"
      | "saved_audiences"
      | "adimages"
      | "advideos"
      | "campaigns"
      | "adsets"
      | "adcreatives"
      | "ads"
      | "object"
      | "objects",
    body?: Record<string, unknown>,
    objectId?: string,
    readFields?: string,
    after?: string,
  ) {
    demand(
      this.transport === "API" && /^\d{1,40}$/.test(accountId),
      "Publicar requiere una conexión verificada de Marketing API.",
      409,
    );
    demand(
      (edge !== "object" && edge !== "objects") ||
        (!!objectId && /^\d{1,40}(?:,\d{1,40}){0,24}$/.test(objectId)),
      "Identificador Meta no válido.",
    );
    if (edge === "objects") {
      const ids = objectId!.split(",");
      const fields = readFields ?? "id,status,effective_status,account_id";
      demand(
        !body &&
          !after &&
          new Set(ids).size === ids.length &&
          fields
            .split(",")
            .every((f) =>
              [
                "id",
                "name",
                "status",
                "effective_status",
                "account_id",
                "campaign_id",
                "destination_type",
                "optimization_goal",
                "daily_budget",
                "lifetime_budget",
                "targeting",
                "promoted_object",
                "placement_soft_opt_out",
              ].includes(f),
            ),
        "La verificación solo permite leer estados de objetos concretos.",
      );
      const result = await this.selectedStatuses(ids, fields);
      return Object.fromEntries(
        result.data.map((row) => [String(row.id), row]),
      );
    }
    await this.quota?.beforeRead();
    const path =
      edge === "assigned_pages"
        ? "me/assigned_pages"
        : edge === "pages"
          ? "me/accounts"
          : edge === "object"
            ? objectId!
            : `act_${accountId}/${edge}`;
    const params = new URLSearchParams();
    if (body) {
      for (const [key, value] of Object.entries(body))
        if (value !== undefined && !(edge === "advideos" && key === "source") && !(edge === "adimages" && key === "filename" && value instanceof Blob))
          params.set(
            key,
            typeof value === "object" ? JSON.stringify(value) : String(value),
          );
    } else {
      params.set(
        "fields",
        readFields ??
          (edge === "saved_audiences" ? "id,name,targeting" : "id,name"),
      );
      params.set("limit", "100");
    }
    if (!body && after) {
      demand(after.length <= 1000, "Cursor Meta no válido.");
      params.set("after", after);
    }
    if (!body && edge === "object")
      params.set(
        "fields",
        readFields ?? "id,status,effective_status,account_id",
      );
    if (this.appSecret)
      params.set(
        "appsecret_proof",
        createHmac("sha256", this.appSecret).update(this.token).digest("hex"),
      );
    let multipart: FormData | undefined;
    if (edge === "advideos") {
      demand(
        body?.source instanceof Blob &&
          body.source.size > 0 &&
          body.source.size <= 64 * 1024 * 1024,
        "Video inválido o demasiado grande.",
      );
      multipart = new FormData();
      multipart.set(
        "source",
        body.source,
        body.source.type === "video/quicktime" ? "video.mov" : "video.mp4",
      );
      if (this.appSecret)
        multipart.set(
          "appsecret_proof",
          createHmac("sha256", this.appSecret).update(this.token).digest("hex"),
        );
    }
    if (edge === "adimages" && body?.filename !== undefined) {
      demand(body.filename instanceof Blob && body.filename.size > 0 && body.filename.size <= 16 * 1024 * 1024,
        "Imagen inválida o demasiado grande.");
      demand(["image/png", "image/jpeg", "image/webp"].includes(body.filename.type), "Formato de imagen no admitido.");
      multipart = new FormData();
      for (const [key, value] of params) multipart.set(key, value);
      multipart.set("filename", body.filename, body.filename.type === "image/jpeg" ? "imagen.jpg" : body.filename.type === "image/webp" ? "imagen.webp" : "imagen.png");
    }
    const response = await external(
      `https://graph.facebook.com/${this.version}/${path}${body ? "" : "?" + params}`,
      {
        method: body ? "POST" : "GET",
        headers: {
          Authorization: "Bearer " + this.token,
          ...(body && !multipart
            ? { "Content-Type": "application/x-www-form-urlencoded" }
            : {}),
        },
        ...(body ? { body: multipart ?? params.toString() } : {}),
      },
    );
    let payload: any;
    try {
      payload = JSON.parse(await boundedResponse(response, 2000000));
    } catch {
      throw new AppError(
        "Meta devolvió un resultado ilegible. Revisa la publicación antes de repetirla.",
        502,
      );
    }
    if (!response.ok || payload?.error) {
      const error = new MetaGraphError(response.status, payload, this.token, {
        version: this.version,
        endpoint: path,
        method: body ? "POST" : "GET",
        fields: body
          ? Object.keys(body)
              .filter((k) => k !== "bytes" && k !== "source")
              .join(",")
          : (readFields ?? "id,name"),
      });
      await this.quota?.limited(
        error,
        retryDelay(response.headers.get("retry-after")),
      );
      throw error;
    }
    return payload as Record<string, any>;
  }
  async targetingInterests(accountId: string, query: string) {
    demand(
      this.transport === "API" &&
        /^\d{1,40}$/.test(accountId) &&
        query.trim().length >= 2 &&
        query.length <= 80,
      "Búsqueda de intereses no válida.",
    );
    await this.quota?.beforeRead();
    const path = `act_${accountId}/targetingsearch`,
      p = new URLSearchParams({
        type: "adinterest",
        q: query.trim(),
        limit: "20",
        locale: "es_LA",
      });
    if (this.appSecret)
      p.set(
        "appsecret_proof",
        createHmac("sha256", this.appSecret).update(this.token).digest("hex"),
      );
    const response = await external(
      `https://graph.facebook.com/${this.version}/${path}?${p}`,
      { method: "GET", headers: { Authorization: "Bearer " + this.token } },
    );
    let result: any;
    try {
      result = JSON.parse(await boundedResponse(response, 2000000));
    } catch {
      throw new AppError("Meta no confirmó el directorio de intereses.", 502);
    }
    if (!response.ok || result?.error) {
      const e = new MetaGraphError(response.status, result, this.token, {
        version: this.version,
        endpoint: path,
        fields: "id,name",
        method: "GET",
      });
      await this.quota?.limited(
        e,
        retryDelay(response.headers.get("retry-after")),
      );
      throw e;
    }
    return (result.data ?? [])
      .filter(
        (v: any) =>
          /^\d{1,40}$/.test(String(v.id)) &&
          typeof v.name === "string" &&
          v.name.trim() &&
          v.name.length <= 250,
      )
      .slice(0, 20)
      .map((v: any) => ({ id: String(v.id), name: v.name }));
  }
  async campaignDirectory(
    accountId: string,
    kind:
      | "campaigns"
      | "adsets"
      | "custom_audiences"
      | "interests"
      | "detailed"
      | "cities"
      | "regions"
      | "locales",
    input: {
      query?: string;
      country?: string;
      campaignId?: string;
      after?: string;
      browse?: BrowseCategory;
    } = {},
  ) {
    if (kind === "campaigns" || kind === "adsets") return this.campaignDirectorySource(accountId, kind, input);
    const scope = targetingSearchScope(accountId, kind, input);
    const cursor = readTargetingCursor(input.after, scope);
    demand(cursor.source !== "interests" || (kind === "detailed" && !input.browse), "Cursor no válido.");
    let found = await this.campaignDirectorySource(accountId,
      cursor.source === "interests" ? "interests" : kind,
      {...input, after: cursor.after});
    if (cursor.source === "interests") found = {...found, data: found.data.map(row => ({...row, type: "interests"})), directorySource: "interests"};
    return targetingResultPage(found, scope, cursor, found.directorySource || "default");
  }
  private async campaignDirectorySource(
    accountId: string,
    kind:
      | "campaigns"
      | "adsets"
      | "custom_audiences"
      | "interests"
      | "detailed"
      | "cities"
      | "regions"
      | "locales",
    input: {
      query?: string;
      country?: string;
      campaignId?: string;
      after?: string;
      browse?: BrowseCategory;
    } = {},
  ): Promise<Page & {directorySource?: "interests"}> {
    demand(
      this.transport === "API" && /^\d{1,40}$/.test(accountId),
      "Selecciona una cuenta de Marketing API.",
      409,
    );
    demand(!input.after || input.after.length <= 4000, "Cursor no válido.");
    const interestPage = async (): Promise<Page & {directorySource: "interests"}> => {
      const found = await this.campaignDirectorySource(accountId, "interests", {query: input.query, country: input.country});
      return {...found, data: found.data.map(row => ({...row, type: "interests"})), directorySource: "interests"};
    };
    demand(
      !input.query || input.query.length <= 80,
      "Acorta la búsqueda a 80 caracteres.",
    );
    const params = new URLSearchParams({
      limit: kind === "campaigns" || kind === "adsets" ? "50" : "20",
    });
    let path = `act_${accountId}/${kind}`,
      fields = "id,name";
    if (kind === "campaigns" || kind === "adsets") {
      fields =
        kind === "campaigns"
          ? "id,name,objective,status,effective_status,daily_budget,lifetime_budget,special_ad_categories"
          : "id,name,campaign_id,status,effective_status,destination_type,optimization_goal,daily_budget,lifetime_budget,targeting,promoted_object,placement_soft_opt_out";
      const filters: { field: string; operator: string; value: string | string[] }[] = [];
      if (kind === "adsets") {
        demand(
          !!input.campaignId && /^\d{1,40}$/.test(input.campaignId),
          "Selecciona una campaña antes de buscar conjuntos.",
        );
        path = `${input.campaignId}/adsets`;
        params.set("effective_status", JSON.stringify(["ACTIVE"]));
      }
      if (kind === "campaigns" && input.query?.trim())
        filters.push({
          field: "name",
          operator: "CONTAIN",
          value: input.query.trim(),
        });
      if (filters.length) params.set("filtering", JSON.stringify(filters));
    } else if (kind === "custom_audiences") fields = "id,name,subtype";
    else {
      demand(
        (input.query?.trim().length ?? 0) >= 2 ||
          (kind === "detailed" && !!input.browse),
        "Escribe al menos dos caracteres para buscar.",
      );
      if (input.query?.trim()) params.set("q", input.query.trim());
      if (kind === "detailed") {
        if (input.browse) {
          demand(
            ["interests", "behaviors", "demographics"].includes(input.browse),
            "Elige una categoría de Meta.",
          );
          path = "search";
          params.set("type", "adTargetingCategory");
          params.set("class", input.browse);
        } else {
          path = `act_${accountId}/targetingsearch`;
          params.set(
            "whitelisted_types",
            JSON.stringify(detailedTargetingFields),
          );
          if (input.country)
            params.set("countries", JSON.stringify([input.country]));
        }
      } else if (kind === "interests") {
        path = `act_${accountId}/targetingsearch`;
        params.set("type", "adinterest");
      } else if (kind === "locales") {
        path = "search";
        params.set("type", "adlocale");
      } else {
        demand(
          /^[A-Z]{2}$/.test(input.country ?? ""),
          "Selecciona el país antes de buscar lugares.",
        );
        path = "search";
        params.set("type", "adgeolocation");
        params.set(
          "location_types",
          JSON.stringify([kind === "cities" ? "city" : "region"]),
        );
        params.set("country_code", input.country!);
      }
    }
    if (kind === "detailed" || kind === "interests") params.set("locale", "es_ES");
    params.set("fields", fields);
    if (
      ["cities", "regions", "locales", "interests", "detailed"].includes(kind)
    )
      params.delete("fields");
    const offsetPrefix = "studio-offset:";
    const sourceOffset = input.after?.startsWith(offsetPrefix) ? input.after.slice(offsetPrefix.length) : undefined;
    if (sourceOffset !== undefined) {
      demand(/^\d{1,10}$/.test(sourceOffset) && Number(sourceOffset) <= 1000000000, "Cursor no válido.");
      params.set("offset", sourceOffset);
    } else if (input.after) params.set("after", input.after);
    if (this.appSecret)
      params.set(
        "appsecret_proof",
        createHmac("sha256", this.appSecret).update(this.token).digest("hex"),
      );
    await this.quota?.beforeRead();
    const response = await external(
      `https://graph.facebook.com/${this.version}/${path}?${params}`,
      { method: "GET", headers: { Authorization: "Bearer " + this.token } },
    );
    let result: any;
    try {
      result = JSON.parse(await boundedResponse(response, 3000000));
    } catch {
      throw new AppError(
        "Meta no confirmó los resultados de la búsqueda.",
        502,
      );
    }
    if (!response.ok || result?.error) {
      const error = new MetaGraphError(response.status, result, this.token, {
        version: this.version,
        endpoint: path,
        fields,
        method: "GET",
      });
      await this.quota?.limited(
        error,
        retryDelay(response.headers.get("retry-after")),
      );
      throw error;
    }
    if (result?.paging?.next && !result.paging.cursors?.after) {
      // Some targeting searches use offset pagination. Read only continuation
      // parameters; never request the provider-supplied URL or copy its host/query.
      let continuation: string | null = null;
      try {
        const next = new URL(String(result.paging.next));
        const after = next.searchParams.get("after");
        const offset = next.searchParams.get("offset");
        if (after && after.length <= 4000) continuation = after;
        else if (offset && /^\d{1,10}$/.test(offset) && Number(offset) <= 1000000000) {
          demand(Number(offset) > Number(sourceOffset || 0), "Meta repitió la página de segmentación.", 502);
          continuation = offsetPrefix + offset;
        }
      } catch (error) {
        if (error instanceof AppError) throw error;
      }
      demand(continuation, "Meta indicó más opciones pero no entregó una continuación utilizable. Vuelve a buscar para completar la lista.", 502);
      result = {...result, paging: {...result.paging, cursors: {...result.paging.cursors, after: continuation}}};
    }
    const found = kind === "detailed"
      ? {
          // Flatten the complete category tree, then paginate locally. Each proof stays bounded.
          data: detailedMetaRows(result.data, input.browse === "interests" || input.browse === "behaviors" ? input.browse : undefined).filter(row => detailedFieldSchema.safeParse(row.type).success &&
            validDetailedId(String(row.type), String(row.id ?? "")) && typeof row.name === "string" && !!row.name.trim() && row.valid !== false),
          after: page({...result, data: []}).after,
        }
      : page(result);
    if (kind === "detailed" && !input.browse && !input.after && !found.after && !found.data.length) return interestPage();
    return found;
  }
  async setStatus(objectId: string, status: "ACTIVE" | "PAUSED", writeQuota = this.quota) {
    demand(
      this.transport === "API" &&
        /^\d{1,40}$/.test(objectId) &&
        ["ACTIVE", "PAUSED"].includes(status),
      "Cambio de estado no permitido.",
      400,
    );
    await writeQuota?.beforeRead();
    const params = new URLSearchParams({ status });
    if (this.appSecret)
      params.set(
        "appsecret_proof",
        createHmac("sha256", this.appSecret).update(this.token).digest("hex"),
      );
    let r: Response;
    try {
      r = await external(
        `https://graph.facebook.com/${this.version}/${objectId}`,
        {
          method: "POST",
          headers: {
            Authorization: "Bearer " + this.token,
            "Content-Type": "application/x-www-form-urlencoded",
          },
          body: params.toString(),
        },
      );
    } catch {
      throw new AppError(
        "No se confirmó el cambio en Meta. Actualiza el estado antes de volver a intentarlo; la solicitud pudo haberse aplicado.",
        503,
      );
    }
    let payload: unknown;
    try {
      payload = JSON.parse(await boundedResponse(r, 64000));
    } catch {
      throw new AppError(
        "Meta no confirmó el resultado del cambio. Consulta el estado antes de repetirlo.",
        502,
      );
    }
    if (!r.ok || (payload as { error?: unknown })?.error) {
      const error = new MetaGraphError(r.status, payload, this.token, {
        version: this.version,
        endpoint: objectId,
        fields: "status",
        method: "POST",
      });
      await writeQuota?.limited(
        error,
        retryDelay(r.headers.get("retry-after")),
      );
      throw error;
    }
    demand(
      (payload as { success?: unknown })?.success === true,
      "Meta no confirmó el cambio de estado. Consulta su estado antes de repetirlo.",
      502,
    );
    return { success: true };
  }
  async rpc(
    method: string,
    params: Record<string, unknown> = {},
    notification = false,
  ): Promise<unknown> {
    const id = randomUUID();
    const r = await external(MCP_URL, {
      method: "POST",
      headers: {
        Authorization: "Bearer " + this.token,
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
        ...(this.session
          ? {
              "Mcp-Session-Id": this.session,
              "MCP-Protocol-Version": this.protocol,
            }
          : {}),
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        ...(!notification ? { id } : {}),
        method,
        params,
      }),
    });
    if (!r.ok) fail(r.status);
    this.session = r.headers.get("mcp-session-id") ?? this.session;
    if (notification) {
      await r.body?.cancel();
      return null;
    }
    let envelope: Record<string, unknown> | undefined;
    if (r.headers.get("content-type")?.includes("text/event-stream")) {
      const reader = r.body?.getReader();
      demand(reader, "Respuesta MCP vacía.", 502);
      const decoder = new TextDecoder();
      let buffer = "",
        size = 0;
      try {
        while (!envelope) {
          const { done, value } = await reader.read();
          if (done) break;
          size += value.length;
          demand(size <= 6000000, "Respuesta MCP demasiado grande.", 502);
          buffer += decoder.decode(value, { stream: true });
          let match: RegExpExecArray | null;
          while ((match = /\r?\n\r?\n/.exec(buffer))) {
            const block = buffer.slice(0, match.index);
            buffer = buffer.slice(match.index + match[0].length);
            const raw = block
              .split(/\r?\n/)
              .filter((l) => l.startsWith("data:"))
              .map((l) => l.slice(5).trim())
              .join("\n");
            try {
              const event = JSON.parse(raw);
              if (event.id === id) {
                envelope = event;
                break;
              }
            } catch {}
          }
        }
      } finally {
        await reader.cancel().catch(() => {});
      }
    } else {
      try {
        envelope = JSON.parse(await boundedResponse(r));
      } catch {
        throw new AppError("Respuesta MCP no compatible.", 502);
      }
    }
    demand(
      envelope && envelope.id === id && !envelope.error,
      "El MCP rechazó la operación de lectura. Revisa la autorización y las herramientas.",
      502,
    );
    return envelope.result;
  }
  async tools(): Promise<MetaTool[]> {
    if (this.cachedTools) return this.cachedTools;
    const result = (await this.rpc("initialize", {
      protocolVersion: this.protocol,
      capabilities: {},
      clientInfo: { name: "creadordeimagenes-meta-ads", version: "1.0" },
    })) as { protocolVersion?: string };
    demand(
      ["2024-11-05", "2025-03-26", "2025-06-18"].includes(
        result.protocolVersion ?? "",
      ),
      "Versión MCP no compatible.",
      409,
    );
    this.protocol = result.protocolVersion!;
    await this.rpc("notifications/initialized", {}, true);
    const resultTools: MetaTool[] = [];
    let cursor: string | undefined;
    do {
      const listed = (await this.rpc(
        "tools/list",
        cursor ? { cursor } : {},
      )) as { tools: MetaTool[]; nextCursor?: string };
      demand(
        Array.isArray(listed.tools) &&
          resultTools.length + listed.tools.length <= 150,
        "Catálogo MCP demasiado grande o no compatible.",
        502,
      );
      resultTools.push(...listed.tools);
      cursor = listed.nextCursor;
    } while (cursor);
    return (this.cachedTools = resultTools
      .filter(
        (t) =>
          readTool(t) &&
          t.name.length < 150 &&
          JSON.stringify(t).length < 20000,
      )
      .map((t) => ({
        name: t.name,
        inputSchema: t.inputSchema,
        annotations: t.annotations,
      })));
  }
  async accounts(
    after?: string,
    progress?: (phase: string) => void,
  ): Promise<Page> {
    progress?.("lectura mínima de cuentas");
    if (this.transport !== "API") return this.get("accounts", { after });
    const minimal = await this.get("accounts", {
      after,
      accountView: "minimal",
    });
    if (!minimal.data.length) return minimal;
    const rows = new Map(
      minimal.data.map((row) => [String(row.id), { ...row }]),
    );
    const warnings: GraphDiagnostic[] = [];
    for (const view of ["metadata", "status", "business"] as const) {
      if (this.unavailableAccountFields.has(view)) continue;
      progress?.(
        view === "metadata"
          ? "lectura de moneda y zona horaria"
          : view === "status"
            ? "lectura del estado"
            : "lectura del negocio opcional",
      );
      try {
        const result = await this.get("accounts", { after, accountView: view });
        for (const row of result.data) {
          const saved = rows.get(String(row.id));
          if (saved) Object.assign(saved, row);
        }
      } catch (error) {
        if (view === "metadata" || !optionalFieldError(error)) {
          if (error instanceof MetaGraphError)
            error.message =
              "La consulta mínima id,name fue correcta, pero falló la ampliación de campos. " +
              error.message;
          throw error;
        }
        this.unavailableAccountFields.add(view);
        warnings.push(error.diagnostic);
      }
    }
    return { ...minimal, data: [...rows.values()], warnings };
  }
  private async selectedStatuses(
    ids: string[],
    selectedFields = "id,name,account_id,status,effective_status",
  ): Promise<Page> {
    const proof = this.appSecret
      ? createHmac("sha256", this.appSecret).update(this.token).digest("hex")
      : undefined;
    const batch = ids.map((id) => {
      const query = new URLSearchParams({ fields: selectedFields });
      if (proof) query.set("appsecret_proof", proof);
      return {
        method: "GET",
        relative_url: id + "?" + query.toString(),
        omit_response_on_success: false,
      };
    });
    const body = new URLSearchParams({ batch: JSON.stringify(batch) });
    if (proof) body.set("appsecret_proof", proof);
    // Graph v26 retired multi-ID reads. This envelope contains GETs only, never mutations.
    await this.quota?.beforeRead();
    const r = await external(`https://graph.facebook.com/${this.version}/`, {
      method: "POST",
      headers: {
        Authorization: "Bearer " + this.token,
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body,
    });
    let payload: unknown;
    try {
      payload = JSON.parse(await boundedResponse(r));
    } catch {
      if (r.ok)
        throw new AppError("Meta devolvió un lote de estados ilegible.", 502);
    }
    const context = {
      version: this.version,
      endpoint: "estados seleccionados (lectura)",
      fields: selectedFields,
      method: "POST" as const,
    };
    if (
      !r.ok ||
      (!Array.isArray(payload) &&
        payload &&
        typeof payload === "object" &&
        "error" in payload)
    ) {
      const error = new MetaGraphError(r.status, payload, this.token, context);
      await this.quota?.limited(
        error,
        retryDelay(r.headers.get("retry-after")),
      );
      throw error;
    }
    demand(
      Array.isArray(payload) && payload.length === ids.length,
      "Meta no devolvió todos los estados solicitados.",
      502,
    );
    const data: Record<string, unknown>[] = [];
    for (let i = 0; i < ids.length; i++) {
      const part = payload[i];
      demand(
        part &&
          typeof part === "object" &&
          typeof part.code === "number" &&
          typeof part.body === "string",
        "Respuesta de estado incompleta.",
        502,
      );
      let row: Record<string, unknown>;
      try {
        row = JSON.parse(part.body);
      } catch {
        throw new AppError("Meta devolvió un estado ilegible.", 502);
      }
      if (part.code < 200 || part.code >= 300 || row?.error) {
        const error = new MetaGraphError(part.code, row, this.token, {
          ...context,
          method: "GET",
          endpoint: ids[i],
        });
        await this.quota?.limited(
          error,
          retryDelay(r.headers.get("retry-after")),
        );
        throw error;
      }
      demand(
        row &&
          typeof row === "object" &&
          !Array.isArray(row) &&
          String(row.id) === ids[i],
        "Meta devolvió otro objeto.",
        502,
      );
      data.push(row);
    }
    return { data };
  }
  /** Creative fields have their own levels and do not support time_increment. */
  async creativeInsights(accountId: string, ids: string[], since: string, until: string, includeAccount = true) {
    demand(this.transport === "API", "La lectura creativa requiere Marketing API; esta conexión usa MCP.", 409);
    demand(/^v\d{2}\.0$/.test(this.version) && /^\d{1,40}$/.test(accountId) && ids.length > 0 && ids.length <= 25 && new Set(ids).size === ids.length && ids.every(id => /^\d{1,40}$/.test(id)), "Selección creativa inválida.");
    demand(/^\d{4}-\d{2}-\d{2}$/.test(since) && /^\d{4}-\d{2}-\d{2}$/.test(until) && since <= until, "Período creativo inválido.");
    const warnings: string[] = [], accountWarnings: string[] = [];
    const read = async (level: "adset" | "account", fields: string[], notices: string[]) => {
      let requested = [...fields];
      while (requested.length) {
        const u = new URL(`https://graph.facebook.com/${this.version}/act_${accountId}/insights`);
        u.searchParams.set("fields", ["account_id", ...(level === "adset" ? ["adset_id", "adset_name"] : []), "date_start", "date_stop", ...requested].join(","));
        u.searchParams.set("level", level);
        u.searchParams.set("limit", "25");
        u.searchParams.set("time_range", JSON.stringify({ since, until }));
        if (level === "adset") u.searchParams.set("filtering", JSON.stringify([{ field: "adset.id", operator: "IN", value: ids }]));
        if (this.appSecret) u.searchParams.set("appsecret_proof", createHmac("sha256", this.appSecret).update(this.token).digest("hex"));
        await this.quota?.beforeRead();
        const response = await external(u.href, { headers: { Authorization: "Bearer " + this.token } });
        let payload: any;
        try { payload = JSON.parse(await boundedResponse(response, 2_000_000)); }
        catch { throw new AppError("Meta devolvió un análisis creativo ilegible.", 502); }
        if (!response.ok || payload?.error) {
          const error = new MetaGraphError(response.status, payload, this.token, { version: this.version, endpoint: `act_${accountId}/insights`, fields: u.searchParams.get("fields")! });
          await this.quota?.limited(error, retryDelay(response.headers.get("retry-after")));
          const message = error.diagnostic.message;
          const unsupported = error.diagnostic.code === 100 && /not valid|not supported|nonexisting|non-existing|unknown field|invalid field|does not exist|cannot query/i.test(message)
            ? requested.find(field => message.includes(field)) : undefined;
          if (!unsupported) throw error;
          notices.push(`Meta no admite ${unsupported} a nivel ${level} en esta cuenta o versión (${this.version}).`);
          requested = requested.filter(field => field !== unsupported);
          continue;
        }
        const result = page(payload);
        demand(!result.after && (level !== "account" || result.data.length <= 1), "Meta devolvió más resultados creativos que los solicitados. Reduce la selección.", 502);
        for (const row of result.data) demand(String(row.account_id) === accountId && (level === "account" || ids.includes(String(row.adset_id))), "Meta devolvió análisis de otra cuenta o conjunto.", 502);
        return result.data;
      }
      return [];
    };
    const data = await read("adset", ["creative_diversity_label", "creative_diversity_data"], warnings);
    const missing = ids.filter(id => !data.some(row => String(row.adset_id) === id && row.creative_diversity_label != null));
    if (missing.length) {
      let nodeFields = ["creative_diversity_label", "creative_diversity_score"];
      while (nodeFields.length) {
        try {
          const nodes = await this.selectedStatuses(missing, ["id", "account_id", ...nodeFields].join(","));
          for (const node of nodes.data) {
            demand(String(node.account_id) === accountId, "Meta devolvió diversidad de otra cuenta.", 502);
            let row = data.find(item => String(item.adset_id) === String(node.id));
            if (!row) { row = { account_id: accountId, adset_id: String(node.id) }; data.push(row); }
            for (const field of nodeFields) if (Object.hasOwn(node, field)) row[field] = node[field];
          }
          break;
        } catch (e) {
          const field = e instanceof MetaGraphError && e.diagnostic.code === 100 && /not valid|not supported|nonexisting|non-existing|unknown field|invalid field|does not exist|cannot query/i.test(e.diagnostic.message)
            ? nodeFields.find(field => e.diagnostic.message.includes(field)) : undefined;
          if (!field) throw e;
          warnings.push(`Meta no admite ${field} en la lectura del conjunto (${this.version}).`);
          nodeFields = nodeFields.filter(item => item !== field);
        }
      }
    }
    let accountData: Record<string, unknown> = {};
    if (includeAccount) {
      try { accountData = (await read("account", ["creative_fatigue_summary", "creative_fatigued_ads"], accountWarnings))[0] ?? {}; }
      catch (e) {
        if (!(e instanceof AppError)) throw e;
        accountWarnings.push(e.message);
      }
    }
    return { data, warnings, accountData, accountWarnings };
  }
  async get(op: Operation, q: Query = {}): Promise<Page> {
    demand(
      !q.configuredStatus || (["ACTIVE", "PAUSED"].includes(q.configuredStatus) && this.transport === "API" && ["campaigns", "adsets", "ads"].includes(op) && /^\d{1,40}$/.test(q.accountId ?? "") && !q.campaignId && !q.activeOnly && !q.objectId && !q.ids && !q.insightIds),
      "La consulta de catálogo de estados requiere un nivel y cuenta de Marketing API.", 409,
    );
    if (this.transport === "API") {
      demand(
        /^v\d{2}\.0$/.test(this.version),
        "Configura la versión de Graph API de tu app.",
      );
      demand(
        !q.insightIds ||
          (op === "insights" &&
            !q.objectId &&
            !!q.accountId &&
            ["campaign", "adset", "ad"].includes(q.level ?? "") &&
            q.insightIds.length > 0 &&
            q.insightIds.length <= 50 &&
            new Set(q.insightIds).size === q.insightIds.length &&
            q.insightIds.every((id) => /^\d{1,40}$/.test(id))),
        "Filtro de estadísticas inválido.",
      );
      demand(
        !q.campaignId ||
          (/^\d{1,40}$/.test(q.campaignId) &&
            /^\d{1,40}$/.test(q.accountId ?? "") &&
            !q.objectId &&
            !q.ids &&
            !q.insightIds &&
            ["adsets", "ads"].includes(op)),
        "Filtro de campaña inválido.",
      );
      if (q.ids && !q.statusOnly) {
        demand(
          ["campaigns", "adsets", "ads"].includes(op) &&
            q.ids.length > 0 &&
            q.ids.length <= 50 &&
            q.ids.every((id) => /^\d{1,40}$/.test(id)),
          "Selección de objetos inválida.",
        );
        const data: Record<string, unknown>[] = [];
        for (let i = 0; i < q.ids.length; i += 5) {
          const pages = await settledReads(
            q.ids
              .slice(i, i + 5)
              .map((objectId) =>
                readAvailableMetadata(this.get(op, { accountId: q.accountId, objectId })),
              ),
          );
          pages.forEach((page) => data.push(...page.data));
        }
        return { data };
      }
      if (q.statusOnly && !q.objectId) {
        demand(
          ["campaigns", "adsets", "ads"].includes(op) &&
            !q.objectId &&
            !q.after &&
            !q.campaignId &&
            !q.insightIds &&
            !!q.ids?.length &&
            q.ids.length <= 50 &&
            new Set(q.ids).size === q.ids.length &&
            q.ids.every((id) => /^\d{1,40}$/.test(id)),
          "Selección de estados inválida.",
        );
        return this.selectedStatuses(q.ids);
      }
      demand(
        !q.objectId || /^\d{1,40}$/.test(q.objectId),
        "Identificador de objeto inválido.",
      );
      if (q.statusOnly)
        demand(
          ["campaigns", "adsets", "ads"].includes(op) && !!q.objectId &&
            /^\d{1,40}$/.test(q.accountId ?? "") &&
            !q.ids && !q.after && !q.campaignId && !q.insightIds,
          "Selección de estado inválida.",
        );
      const path = q.objectId
        ? q.objectId + (op === "insights" ? "/insights" : "")
        : op === "accounts"
          ? "me/adaccounts"
          : q.campaignId && op !== "insights"
            ? `${q.campaignId}/${op}`
            : `act_${q.accountId}/${op}`;
      const u = new URL(`https://graph.facebook.com/${this.version}/${path}`);
      const accountFields = {
        minimal: "id,name",
        metadata: "id,name,currency,timezone_name",
        status: "id,name,account_status",
        business: "id,name,business{id,name}",
      };
      u.searchParams.set(
        "fields",
        q.statusOnly
          ? "id,account_id,status,effective_status"
          : op === "accounts"
          ? accountFields[q.accountView ?? "minimal"]
          : ((q.objectId || q.activeOnly || q.inventoryAll || q.configuredStatus) && op !== "insights"
              ? "account_id,"
              : "") + fields(op),
      );
      u.searchParams.set("limit", "100");
      if (q.configuredStatus)
        u.searchParams.set("filtering", JSON.stringify([{field: "status", operator: "IN", value: [q.configuredStatus]}]));
      if (q.activeOnly)
        u.searchParams.set(
          "effective_status",
          JSON.stringify(focusedEffectiveStatuses(op === "campaigns" ? "campaign" : op)),
        );
      if (this.appSecret)
        u.searchParams.set(
          "appsecret_proof",
          createHmac("sha256", this.appSecret).update(this.token).digest("hex"),
        );
      if (q.after) u.searchParams.set("after", q.after);
      if (op === "insights") {
        if (q.insightIds)
          u.searchParams.set(
            "filtering",
            JSON.stringify([
              { field: q.level + ".id", operator: "IN", value: q.insightIds },
            ]),
          );
        u.searchParams.set("level", q.level!);
        u.searchParams.set("time_increment", q.aggregate ? "all_days" : "1");
        u.searchParams.set(
          "action_attribution_windows",
          JSON.stringify(["7d_click", "1d_view"]),
        );
        u.searchParams.set("action_report_time", "impression");
        if (q.since)
          u.searchParams.set(
            "time_range",
            JSON.stringify({ since: q.since, until: q.until }),
          );
        else u.searchParams.set("date_preset", "maximum");
      }
      await this.quota?.beforeRead();
      const r = await external(u.href, {
        headers: { Authorization: "Bearer " + this.token },
      });
      let payload: unknown;
      try {
        payload = JSON.parse(await boundedResponse(r));
      } catch {
        if (r.ok)
          throw new AppError("Formato de Marketing API no válido.", 502);
      }
      if (
        !r.ok ||
        (payload &&
          typeof payload === "object" &&
          (payload as { error?: unknown }).error)
      ) {
        const error = new MetaGraphError(r.status, payload, this.token, {
          version: this.version,
          endpoint: path,
          fields: u.searchParams.get("fields")!,
        });
        await this.quota?.limited(
          error,
          retryDelay(r.headers.get("retry-after")),
        );
        console.warn(
          JSON.stringify({ event: "meta_graph_error", ...error.diagnostic }),
        );
        throw error;
      }
      if (q.objectId && op !== "insights") {
        demand(
          payload &&
            typeof payload === "object" &&
            String((payload as Record<string, unknown>).id) === q.objectId,
          "Meta devolvió otro objeto.",
          502,
        );
        return { data: [payload as Record<string, unknown>] };
      }
      return page(payload);
    }
    demand(
      !q.statusOnly &&
        !q.campaignId &&
        !q.insightIds &&
        !q.ids &&
        !q.objectId &&
        !q.aggregate &&
        !q.activeOnly &&
        !q.inventoryAll,
      "Esta lectura acotada requiere Marketing API.",
      409,
    );
    const tools = await this.tools(),
      tool = selectTool(tools, op);
    const result = (await this.rpc("tools/call", {
      name: tool.name,
      arguments: toolArguments(tool, op, q),
    })) as {
      isError?: boolean;
      structuredContent?: unknown;
      content?: { type: string; text?: string }[];
    };
    demand(
      !result.isError,
      "La herramienta MCP no pudo completar la lectura. Usa la configuración de conexión para revisarla.",
      502,
    );
    let raw = result.structuredContent;
    if (!raw) {
      const chunks = (result.content ?? [])
        .filter((c) => c.type === "text")
        .map((c) => c.text ?? "");
      try {
        raw = JSON.parse(chunks.join("\n"));
      } catch {
        throw new AppError(
          "El MCP no devolvió datos estructurados importables. Marketing API sigue disponible.",
          409,
        );
      }
    }
    return page(Array.isArray(raw) ? { data: raw } : raw);
  }
}
