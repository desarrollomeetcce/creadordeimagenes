import { createHmac } from "node:crypto";
import { external, boundedResponse } from "../meta-ads/provider";
import {
  MetaGraphError,
  isGraphQuota,
  retryDelay,
} from "../meta-ads/graph-error";
import { metaQuotaScope, quotaHooks } from "../meta-ads/quota";
import { demand, AppError } from "../errors";
import { socialAccess } from "./authorization";
import type { Actor } from "../creative-studio/service";
export class SocialGraphFailure extends AppError {
  constructor(
    message: string,
    public uncertain = false,
  ) {
    super(message, 502);
  }
}
export async function socialGraph(actor: Actor, id: string) {
  const access = await socialAccess(actor, id),
    { connection, auth, token, secret } = access;
  const quota = quotaHooks(
    metaQuotaScope(
      { appId: connection.appId, metaUserId: auth.metaUserId },
      token,
    ),
    true,
  );
  async function call(
    method: "GET" | "POST",
    edge: string,
    fields: Record<string, unknown> = {},
    pageToken = token,
    file?: { bytes: Buffer; mime: string },
  ) {
    demand(
      /^(me\/(accounts|permissions)|\d{1,40}(?:_\d{1,40})?(?:\/(photos|feed|videos|media|media_publish))?)$/.test(
        edge,
      ),
      "Destino Meta no permitido.",
    );
    await quota.beforeRead();
    const url = new URL(
        `https://graph.facebook.com/${connection.apiVersion}/${edge}`,
      ),
      proof = createHmac("sha256", secret).update(pageToken).digest("hex");
    let body: URLSearchParams | FormData | undefined;
    const values = { ...fields, appsecret_proof: proof };
    if (method === "GET")
      for (const [k, v] of Object.entries(values))
        url.searchParams.set(k, typeof v === "string" ? v : JSON.stringify(v));
    else if (file) {
      body = new FormData();
      for (const [k, v] of Object.entries(values))
        body.set(k, typeof v === "string" ? v : JSON.stringify(v));
      body.set(
        "source",
        new Blob([new Uint8Array(file.bytes)], { type: file.mime }),
        file.mime === "video/quicktime"
          ? "video.mov"
          : file.mime.startsWith("video")
            ? "video.mp4"
            : "imagen.jpg",
      );
    } else {
      body = new URLSearchParams();
      for (const [k, v] of Object.entries(values))
        body.set(k, typeof v === "string" ? v : JSON.stringify(v));
    }
    let response: Response, value: any;
    try {
      response = await external(url.href, {
        method,
        headers: { Authorization: "Bearer " + pageToken },
        body,
      });
      value = JSON.parse(await boundedResponse(response, 500000));
    } catch {
      throw new SocialGraphFailure(
        "Meta no confirmó la operación. Revisa la página antes de repetirla.",
        method === "POST",
      );
    }
    if (!response.ok || value?.error) {
      const error = new MetaGraphError(response.status, value, pageToken, {
        version: connection.apiVersion,
        endpoint: edge,
        fields: Object.keys(fields).join(","),
        method,
      });
      if (isGraphQuota(response.status, error.diagnostic.code)) {
        await quota.limited(
          error,
          retryDelay(response.headers.get("retry-after")),
        );
        throw error;
      }
      throw new SocialGraphFailure(
        `Meta rechazó la operación${error.diagnostic.code !== null ? ` · código ${error.diagnostic.code}` : ""}. Revisa permisos, formato y disponibilidad de la página.`,
        method === "POST" && response.status >= 500,
      );
    }
    return value;
  }
  async function pages(selectedPageId?: string) {
    const results: any[] = [];
    let after: string | undefined;
    const seenIds = new Set<string>(),
      seenCursors = new Set<string>();
    const ig =
      auth.scopes.includes("instagram_basic") &&
      auth.scopes.includes("instagram_content_publish");
    for (let i = 0; i < 50; i++) {
      const r = await call("GET", "me/accounts", {
        fields:
          "id,name,tasks,access_token" +
          (ig ? ",instagram_business_account{id,username}" : ""),
        limit: 100,
        ...(after ? { after } : {}),
      });
      demand(
        Array.isArray(r.data),
        "Meta no devolvió un listado válido de páginas.",
        502,
      );
      for (const p of r.data)
        if (
          /^\d{1,40}$/.test(String(p.id)) &&
          Array.isArray(p.tasks) &&
          p.tasks.some((t: string) =>
            ["CREATE_CONTENT", "MANAGE"].includes(t),
          ) &&
          typeof p.access_token === "string" &&
          !seenIds.has(String(p.id))
        ) {
          seenIds.add(String(p.id));
          results.push(p);
        }
      // Publishing rechecks only as far as the chosen page, never reloads the full catalog unnecessarily.
      if (
        selectedPageId &&
        r.data.some((p: any) => String(p.id) === selectedPageId)
      )
        return results;
      if (!r.paging?.next) return results;
      after = r.paging?.cursors?.after;
      demand(
        typeof after === "string" &&
          after.length > 0 &&
          after.length < 2000 &&
          !seenCursors.has(after),
        "Meta devolvió un cursor inválido o repetido. Actualiza las páginas para reintentar.",
        502,
      );
      seenCursors.add(after!);
    }
    throw new AppError(
      "Meta sigue devolviendo páginas tras 50 consultas. No se completó el catálogo; revisa la selección de páginas de la autorización.",
      502,
    );
  }
  return { ...access, call, pages };
}
export async function publishingTargets(actor: Actor, id: string) {
  const g = await socialGraph(actor, id),
    pages = await g.pages();
  return {
    pages: pages.map((p) => ({
      id: String(p.id),
      name: String(p.name).slice(0, 200),
      instagramId: p.instagram_business_account?.id
        ? String(p.instagram_business_account.id)
        : null,
      instagramName: String(p.instagram_business_account?.username ?? "").slice(
        0,
        100,
      ),
    })),
    canDisableInstagramComments: g.auth.scopes.includes(
      "instagram_manage_comments",
    ),
  };
}
