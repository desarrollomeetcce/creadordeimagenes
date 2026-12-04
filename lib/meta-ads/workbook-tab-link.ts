export type WorkbookTabKind = "TABLE" | "TOTALS" | "INVENTORY" | "ADVISORS";
export type WorkbookTabLink = { id: string; kind: WorkbookTabKind };
export function workbookTabModule(kind: WorkbookTabKind) {
  return kind === "INVENTORY"
    ? "inventory"
    : kind === "ADVISORS"
      ? "advisors"
      : "sales";
}
export function workbookTabUrl(tab: WorkbookTabLink) {
  return (
    "/?" +
    new URLSearchParams({
      view:
        tab.kind === "INVENTORY"
          ? "inventory"
          : tab.kind === "ADVISORS"
            ? "advisors"
            : "products",
      workbookSheet: tab.id,
      workbookKind: tab.kind,
    })
  );
}
export function parseWorkbookTabLink(
  params: URLSearchParams,
): WorkbookTabLink | null {
  const id = params.get("workbookSheet") ?? "",
    kind = params.get("workbookKind") ?? "";
  if (
    !/^[A-Za-z0-9_-]{1,100}$/.test(id) ||
    !["TABLE", "TOTALS", "INVENTORY", "ADVISORS"].includes(kind)
  )
    return null;
  return { id, kind: kind as WorkbookTabKind };
}
