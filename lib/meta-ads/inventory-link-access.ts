import type { Prisma } from "@prisma/client";
import { db } from "../db";
import { demand } from "../errors";
import { workspaceAccess } from "./workspace-access";
import { financialAccess, scopePermission } from "./financial-access";
type Actor = { id: string; role: string };
type Client = Prisma.TransactionClient;
export type InventoryLinkAccess = {
  full: boolean;
  inventoryIds: string[];
  tableIds: string[];
};
/** Internal inventory linking only. Never grants Graph, connections or delivery permissions. */
export async function inventoryLinkAccess(
  actor: Actor,
  tx: Client = db,
): Promise<InventoryLinkAccess | null> {
  if ((await workspaceAccess(actor, tx)).canEdit)
    return { full: true, inventoryIds: [], tableIds: [] };
  const user = await tx.user.findUnique({
    where: { id: actor.id },
    select: { role: true, status: true },
  });
  if (user?.role !== "SUPERADMIN" || user.status !== "APPROVED") return null;
  const access = await financialAccess(actor, tx);
  const sheets = await tx.metaEffectivenessSheet.findMany({
    where: { kind: "INVENTORY", archivedAt: null },
    select: { id: true, config: true },
  });
  const editable = sheets.filter(
    (s) => scopePermission(access, "TAB:" + s.id) === "EDIT",
  );
  if (!editable.length) return null;
  const inventoryIds = editable.map((s) => s.id);
  const aliases = await tx.metaAlias.findMany({
    where: { inventorySheetId: { in: inventoryIds } },
    select: { tableId: true },
  });
  const tableIds = new Set(aliases.map((a) => a.tableId));
  for (const s of editable) {
    const internal = (
      s.config as { inventoryActivation?: { sheets?: unknown } } | null
    )?.inventoryActivation;
    if (Array.isArray(internal?.sheets))
      for (const id of internal.sheets)
        if (typeof id === "string") tableIds.add(id);
  }
  for (const g of access.grants)
    if (g.scope.startsWith("TABLE:") && g.permission === "EDIT")
      tableIds.add(g.scope.slice(6));
  return { full: false, inventoryIds, tableIds: [...tableIds] };
}
export async function requireInventoryLinkAccess(
  actor: Actor,
  tx: Client = db,
) {
  const scope = await inventoryLinkAccess(actor, tx);
  demand(
    scope,
    "Necesitas edición en Meta Ads o acceso de superadministrador a un inventario compartido con edición.",
    403,
  );
  return scope;
}
export function checkInventoryLinkTarget(
  scope: InventoryLinkAccess,
  target: { tableId: string; inventorySheetId: string },
) {
  demand(
    scope.full ||
      (scope.tableIds.includes(target.tableId) &&
        scope.inventoryIds.includes(target.inventorySheetId)),
    "La hoja o lista de este diplomado no está compartida contigo para editar.",
    403,
  );
}
export async function checkInventoryLinkSelection(
  scope: InventoryLinkAccess,
  tx: Client,
  input: { tableId: string; catalogId?: string; inventorySheetId?: string },
) {
  if (scope.full) return;
  let listId = input.inventorySheetId;
  if (input.catalogId?.startsWith("item:"))
    listId = (
      await tx.metaInventoryItem.findUnique({
        where: { id: input.catalogId.slice(5) },
        select: { sheetId: true },
      })
    )?.sheetId;
  else if (input.catalogId?.startsWith("alias:"))
    listId = (
      await tx.metaAlias.findUnique({
        where: { id: input.catalogId.slice(6) },
        select: { inventorySheetId: true },
      })
    )?.inventorySheetId;
  demand(
    listId,
    "Selecciona la lista de inventario compartida antes de guardar.",
    403,
  );
  checkInventoryLinkTarget(scope, {
    tableId: input.tableId,
    inventorySheetId: listId,
  });
  if (input.inventorySheetId)
    demand(
      input.inventorySheetId === listId,
      "El diplomado no pertenece a esa lista.",
      409,
    );
}
export async function requireInventoryLinkAliasEdit(
  actor: Actor,
  aliasId: string,
  tx: Client = db,
) {
  const scope = await requireInventoryLinkAccess(actor, tx);
  if (!scope.full) {
    const alias = await tx.metaAlias.findUnique({
      where: { id: aliasId },
      select: { tableId: true, inventorySheetId: true },
    });
    demand(alias, "Inventario no disponible.", 404);
    checkInventoryLinkTarget(scope, alias);
  }
  return scope;
}
