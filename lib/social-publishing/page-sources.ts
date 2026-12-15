import { AppError } from "../errors";
import {
  readPublicationPageCatalog,
  PUBLICATION_PAGE_BATCH_SIZE,
  MAX_PUBLICATION_PAGES,
} from "./page-catalog";
import { pagePublishingIssue } from "./page-access";
export type PublicationPageSource = "accounts" | "assigned_pages";
export type PublicationSourceStatus = {
  source: PublicationPageSource;
  count: number;
  complete: boolean;
  available: boolean;
};
/** Same publishing credential for both directories. No advertising token/cached page grants. */
export async function readPublicationPageSources(
  read: (
    source: PublicationPageSource,
    fields: Record<string, unknown>,
  ) => Promise<any>,
  instagram: boolean,
  selectedPageId?: string,
) {
  const pages = new Map<string, any>(),
    sources: PublicationSourceStatus[] = [];
  let requests = 0;
  for (const source of ["accounts", "assigned_pages"] as const) {
    let complete = true;
    let count = 0;
    try {
      const rows = await readPublicationPageCatalog(
        async (fields) => {
          if (requests >= 50)
            throw new AppError(
              "No se completó el catálogo de publicaciones tras 50 consultas. Actualiza las páginas cuando haya disponibilidad.",
              502,
            );
          requests++;
          const result = await read(
            source,
            source === "assigned_pages" && selectedPageId
              ? { ...fields, pages: [selectedPageId] }
              : fields,
          );
          if (
            Array.isArray(result?.data) &&
            [100, PUBLICATION_PAGE_BATCH_SIZE].includes(result.data.length) &&
            !result.paging?.next &&
            !result.paging?.cursors?.after
          )
            complete = false;
          return result;
        },
        instagram,
        selectedPageId,
      );
      count = rows.length;
      for (const incoming of rows) {
        const id = String(incoming.id),
          existing = pages.get(id);
        // Prefer one complete proof. Never synthesize publishing rights by combining
        // content tasks from one incomplete record with another record's credential.
        const chosen =
          !existing ||
          (pagePublishingIssue(existing) && !pagePublishingIssue(incoming))
            ? incoming
            : existing;
        if (!pages.has(id) && pages.size >= MAX_PUBLICATION_PAGES)
          throw new AppError(
            "El catálogo supera 5000 páginas. No se completó ni se guardó una lista truncada.",
            502,
          );
        pages.set(id, {
          ...incoming,
          ...chosen,
          id,
          tasks: chosen.tasks,
          access_token: chosen.access_token,
          name: chosen.name ?? incoming.name,
          instagram_business_account:
            chosen.instagram_business_account ??
            incoming.instagram_business_account,
        });
      }
    } catch (error) {
      const e = error as {
        graphCode?: number | null;
        httpStatus?: number | null;
      };
      // A user/system credential may not support this optional directory. Quotas,
      // authentication, transport and malformed pages always propagate intact.
      if (
        source !== "assigned_pages" ||
        ![10, 100, 200].includes(e.graphCode ?? -1) ||
        [401, 429].includes(e.httpStatus ?? 0)
      )
        throw error;
      complete = false;
      sources.push({ source, count: 0, complete: false, available: false });
      continue;
    }
    sources.push({ source, count, complete, available: true });
    if (
      selectedPageId &&
      pages.has(selectedPageId) &&
      !pagePublishingIssue(pages.get(selectedPageId))
    )
      break;
  }
  return {
    pages: [...pages.values()],
    sources,
    complete: sources.every((s) => s.complete && s.available),
    requests,
  };
}
