import { demand, AppError } from "../errors";
export const PUBLICATION_PAGE_BATCH_SIZE = 500;
export const MAX_PUBLICATION_PAGES = 5000;
export async function readPublicationPageCatalog(
  read: (fields: Record<string, unknown>) => Promise<any>,
  ig: boolean,
  selectedPageId?: string,
) {
  const results: any[] = [];
  let after: string | undefined;
  const seenIds = new Set<string>(),
    seenCursors = new Set<string>();
  for (let i = 0; i < 50; i++) {
    const r = await read({
      fields:
        "id,name,tasks,access_token" +
        (ig ? ",instagram_business_account{id,username}" : ""),
      limit: PUBLICATION_PAGE_BATCH_SIZE,
      ...(after ? { after } : {}),
    });
    demand(
      Array.isArray(r.data),
      "Meta no devolvió un listado válido de páginas.",
      502,
    );
    for (const p of r.data)
      if (p && /^\d{1,40}$/.test(String(p.id)) && !seenIds.has(String(p.id))) {
        seenIds.add(String(p.id));
        results.push(p);
        demand(
          results.length <= MAX_PUBLICATION_PAGES,
          "El catálogo supera 5000 páginas. No se completó ni se guardó una lista truncada.",
          502,
        );
      }
    // Publishing rechecks only as far as the chosen page, never reloads the full catalog unnecessarily.
    if (
      selectedPageId &&
      r.data.some((p: any) => p && String(p.id) === selectedPageId)
    )
      return results;
    // Some Graph responses provide a cursor for a full batch but omit the next URL.
    // Probe that cursor rather than silently truncating at100; never follow provider URLs.
    if (
      !r.paging?.next &&
      !(
        [100, PUBLICATION_PAGE_BATCH_SIZE].includes(r.data.length) &&
        r.paging?.cursors?.after
      )
    )
      return results;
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
