import { campaignPageIssue } from "./page-errors";

const MAX_DIRECTORY_REQUESTS = 50;
/** Read all accessible page directories of the chosen connection, never ad history. */
export async function discoverCampaignPages(
  read: (
    edge: "promote_pages" | "pages" | "assigned_pages",
    after?: string,
  ) => Promise<Record<string, any>>,
) {
  const pages = new Map<string, any>();
  let partial = false, requests = 0;
  async function collect(edge: "promote_pages" | "pages" | "assigned_pages") {
    let after: string | undefined;
    const cursors = new Set<string>();
    let started = false;
    try {
      while (requests < MAX_DIRECTORY_REQUESTS) {
        requests++;
        const result = await read(edge, after);
        if (!Array.isArray(result.data))
          throw Error("Meta no devolvió un directorio de páginas válido.");
        started = true;
        for (const item of result.data) {
          const id = String(item.id);
          if (/^\d{1,40}$/.test(id))
            // Preserve richer primary metadata and add fields missing from it.
            pages.set(id, { ...item, ...pages.get(id) });
        }
        if (!result.paging?.next) return;
        const next = result.paging?.cursors?.after;
        if (
          typeof next !== "string" || !next || next.length > 1000 ||
          cursors.has(next)
        ) {
          partial = true;
          return;
        }
        cursors.add(next);
        after = next;
      }
      // Never claim that the catalog is complete when a safety budget is reached.
      partial = true;
    } catch (error) {
      if (started) partial = true;
      throw error;
    }
  }
  let firstError: unknown;
  for (const edge of ["promote_pages", "pages", "assigned_pages"] as const) {
    try {
      // A nonempty promote_pages list is only one source, not the whole catalog.
      await collect(edge);
    } catch (error) {
      const issue = campaignPageIssue(error);
      if (["RATE_LIMIT", "AUTH"].includes(issue.kind)) throw error;
      // Optional directories may be unavailable for this kind of credential.
      // A transport failure can hide accessible pages; expose that incompleteness.
      if (issue.kind === "UNAVAILABLE") partial = true;
      firstError ??= error;
    }
  }
  if (!pages.size && firstError) throw firstError;
  return {
    data: [...pages.values()],
    ...(partial ? { paging: { next: true } } : {}),
  };
}
