import { readSocialGraphResponse } from "./graph-response";
import { joinPendingMetaRead } from "../meta-ads/pending-read";
import { createHmac } from "node:crypto";
import { external } from "../meta-ads/provider";
import {
  MetaGraphError,
  isGraphQuota,
  retryDelay,
} from "../meta-ads/graph-error";
import { metaQuotaScope, quotaHooks } from "../meta-ads/quota";
import { demand, AppError } from "../errors";
import { socialAccess } from "./authorization";
import { readPublicationPageSources } from "./page-sources";
import { pagePublishingIssue } from "./page-access";
import type { Actor } from "../creative-studio/service";
export class SocialGraphFailure extends AppError {
  constructor(
    message: string,
    public uncertain = false,
    public graphCode: number | null = null,
    public httpStatus: number | null = null,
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
      /^(me\/(accounts|assigned_pages|permissions)|\d{1,40}(?:_\d{1,40})?(?:\/(photos|feed|videos|media|media_publish|call_to_actions))?)$/.test(
        edge,
      ),
      "Destino Meta no permitido.",
    );
    demand(
      (edge !== "me/assigned_pages" && !edge.endsWith("/call_to_actions")) ||
        method === "GET",
      "El directorio de páginas solo permite lectura.",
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
      value = await readSocialGraphResponse(response, method, edge);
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
        error.diagnostic.code,
        response.status,
      );
    }
    return value;
  }
  async function pageCatalog(selectedPageId?: string) {
    return readPublicationPageSources(
      (source, fields) => call("GET", `me/${source}`, fields),
      auth.scopes.includes("instagram_basic") &&
        auth.scopes.includes("instagram_content_publish"),
      selectedPageId,
    );
  }
  async function pages(selectedPageId?: string) {
    return (await pageCatalog(selectedPageId)).pages.filter(
      (p) => !pagePublishingIssue(p),
    );
  }
  return { ...access, call, pages, pageCatalog };
}
const pendingTargets = new Map<
  string,
  Promise<Awaited<ReturnType<typeof readPublishingTargets>>>
>();
export async function publishingTargets(actor: Actor, id: string) {
  const g = await socialGraph(actor, id);
  const key = JSON.stringify([
    actor.id,
    id,
    g.auth.revision,
    g.connection.revision,
  ]);
  return joinPendingMetaRead(pendingTargets, key, () =>
    readPublishingTargets(g),
  );
}
async function readPublishingTargets(
  g: Awaited<ReturnType<typeof socialGraph>>,
) {
  const result = await g.pageCatalog(),
    catalog = result.pages,
    pages = catalog.filter((p) => !pagePublishingIssue(p));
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
    sourceStatus: result.sources,
    catalogueComplete: result.complete,
    applicationId: g.connection.appId,
    inspectedPageCount: catalog.length,
    unavailablePages: catalog.flatMap((p) => {
      const reason = pagePublishingIssue(p);
      return reason
        ? [
            {
              id: String(p.id),
              name: String(p.name ?? "").slice(0, 200),
              reason,
            },
          ]
        : [];
    }),
    canDisableInstagramComments: g.auth.scopes.includes(
      "instagram_manage_comments",
    ),
  };
}
