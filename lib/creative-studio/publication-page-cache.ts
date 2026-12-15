/** Redacted page metadata only. Authorization remains a server decision. */
export type PublicationTargets = {
  pages: {
    id: string;
    name: string;
    instagramId: string | null;
    instagramName: string;
  }[];
  catalogueComplete?: boolean;
  sourceStatus?: {
    source: "accounts" | "assigned_pages";
    count: number;
    complete: boolean;
    available: boolean;
  }[];
  applicationId?: string;
  inspectedPageCount?: number;
  unavailablePages?: {
    id: string;
    name: string;
    reason: "CONTENT_PERMISSION" | "PAGE_CREDENTIAL";
  }[];
  canDisableInstagramComments: boolean;
};
type Authorization = { id: string; revision: number; valid: boolean };
type CacheStorage = Pick<Storage, "getItem" | "setItem">;
const key = (actor: string, a: Authorization) =>
  `studio-publication-pages:v4:${actor}:${a.id}:${a.revision}`;
export function readPublicationPages(
  storage: CacheStorage,
  actor: string,
  a: Authorization | undefined,
): { targets: PublicationTargets; pageId: string } | null {
  if (!actor || !a?.valid) return null;
  try {
    const raw = storage.getItem(key(actor, a));
    if (!raw || raw.length > 3000000) return null;
    const value = JSON.parse(raw),
      pages = value.targets?.pages;
    if (
      !Array.isArray(pages) ||
      pages.length > 5000 ||
      !pages.every(
        (p: any) =>
          typeof p.id === "string" &&
          /^\d{1,40}$/.test(p.id) &&
          typeof p.name === "string" &&
          p.name.length <= 200 &&
          (p.instagramId === null ||
            (typeof p.instagramId === "string" &&
              /^\d{1,40}$/.test(p.instagramId))) &&
          typeof p.instagramName === "string" &&
          p.instagramName.length <= 100,
      )
    )
      return null;
    return {
      targets: {
        pages: pages.map((p: any) => ({
          id: p.id,
          name: p.name,
          instagramId: p.instagramId,
          instagramName: p.instagramName,
        })),
        ...publicDiagnostics(value.targets),
        canDisableInstagramComments:
          value.targets.canDisableInstagramComments === true,
      },
      pageId: pages.some((p: any) => p.id === value.pageId) ? value.pageId : "",
    };
  } catch {
    return null;
  }
}
export function rememberPublicationPages(
  storage: CacheStorage,
  actor: string,
  a: Authorization | undefined,
  targets: PublicationTargets,
  pageId: string,
) {
  if (!actor || !a?.valid) return;
  // Project known public fields so future API additions cannot persist a page token here.
  const value = {
    targets: {
      pages: targets.pages.map((p) => ({
        id: p.id,
        name: p.name,
        instagramId: p.instagramId,
        instagramName: p.instagramName,
      })),
      ...publicDiagnostics(targets),
      canDisableInstagramComments: targets.canDisableInstagramComments === true,
    },
    pageId,
  };
  try {
    storage.setItem(key(actor, a), JSON.stringify(value));
  } catch {
    /* Storage restrictions never prevent choosing a page. */
  }
}

// Explicit projection: diagnostics must never expose page tokens or raw Graph responses.
function publicDiagnostics(value: PublicationTargets) {
  return {
    catalogueComplete:
      typeof value.catalogueComplete === "boolean"
        ? value.catalogueComplete
        : undefined,
    sourceStatus: Array.isArray(value.sourceStatus)
      ? value.sourceStatus
          .slice(0, 2)
          .filter(
            (s) =>
              s &&
              ["accounts", "assigned_pages"].includes(s.source) &&
              Number.isInteger(s.count) &&
              s.count >= 0 &&
              s.count <= 5000,
          )
          .map((s) => ({
            source: s.source,
            count: s.count,
            complete: s.complete === true,
            available: s.available === true,
          }))
      : [],
    applicationId:
      typeof value.applicationId === "string" &&
      /^\d{1,40}$/.test(value.applicationId)
        ? value.applicationId
        : undefined,
    inspectedPageCount:
      Number.isInteger(value.inspectedPageCount) &&
      value.inspectedPageCount! >= 0 &&
      value.inspectedPageCount! <= 5000
        ? value.inspectedPageCount
        : undefined,
    unavailablePages: Array.isArray(value.unavailablePages)
      ? value.unavailablePages
          .slice(0, 5000)
          .filter(
            (p) =>
              p &&
              typeof p.id === "string" &&
              /^\d{1,40}$/.test(p.id) &&
              typeof p.name === "string" &&
              (p.reason === "CONTENT_PERMISSION" ||
                p.reason === "PAGE_CREDENTIAL"),
          )
          .map((p) => ({
            id: p.id,
            name: p.name.slice(0, 200),
            reason: p.reason,
          }))
      : [],
  };
}
