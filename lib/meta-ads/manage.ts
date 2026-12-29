import { prepareCampaignInventoryStatus, checkCampaignInventoryStatus, confirmCampaignInventoryStatus } from "./campaign-inventory-status";
import {
  metaEditorOnly,
  metaEditorUserWhere,
  metaCanSync,
} from "./workspace-access";
import { db } from "../db";
import { ownerOnly, rateLimit } from "../auth";
import { AppError, demand } from "../errors";
import { recordActivity } from "../activity";
import { reader, type Actor } from "./service";
import { MetaGraphError } from "./graph-error";
import type { Operation } from "./provider";
import { reserveMetaStatusWrite } from "./quota";
import { metaStatusFailure, type StatusStage } from "./status-errors";

// A separate explicit write path; never used by polling, import, filters or MCP.
export async function setMetaStatus(
  actor: Actor,
  objectId: string,
  status: "ACTIVE" | "PAUSED",
  expectedStatus: "ACTIVE" | "PAUSED",
  options?: { confirmPaused?: boolean; aliasId: string; country: string },
) {
  const progress: { stage: StatusStage } = { stage: "PERMISSIONS" };
  try {
    return await performMetaStatus(actor, objectId, status, expectedStatus, options, progress);
  } catch (error) {
    throw metaStatusFailure(error, progress.stage);
  }
}

async function performMetaStatus(
  actor: Actor,
  objectId: string,
  status: "ACTIVE" | "PAUSED",
  expectedStatus: "ACTIVE" | "PAUSED",
  options: { confirmPaused?: boolean; aliasId: string; country: string } | undefined,
  progress: { stage: StatusStage },
) {
  demand(status !== expectedStatus || (status === "PAUSED" && options?.confirmPaused), "El elemento ya tiene ese estado.", 409);
  await metaEditorOnly(actor);
  await rateLimit("meta:manage:" + actor.id, 20);
  const object = await db.metaAdObject.findUnique({
    where: { id: objectId },
    include: { account: true },
  });
  demand(object, "Elemento no disponible.", 404);
  if(options) demand(object.aliasId === options.aliasId && object.aliasCountry === options.country, "La vinculación cambió. Actualiza antes de continuar.", 409);
  progress.stage = "INVENTORY";
  const inventory = await prepareCampaignInventoryStatus(actor, object, status);
  progress.stage = "READ";
  const { connection, reader: r, quotaScope } = await reader(
    object.account.connectionId,
    true,
    true,
  );
  demand(
    connection.transport === "API" && connection.verifiedAt,
    "Verifica primero la conexión de Marketing API.",
    409,
  );
  const op = (
    { campaign: "campaigns", adset: "adsets", ad: "ads" } as Record<
      string,
      Operation
    >
  )[object.level];
  demand(op, "Nivel publicitario no permitido.");
  const remote = (await r.get(op, { accountId: object.accountId, objectId, statusOnly: true }))
    .data[0];
  demand(
    String(remote?.account_id).replace(/^act_/, "") === object.accountId &&
      String(remote?.id) === objectId,
    "Meta devolvió un elemento de otra cuenta.",
    502,
  );
  demand(
    remote.status === expectedStatus || remote.status === status,
    "El estado cambió en Meta. Sincroniza y revisa antes de modificarlo.",
    409,
  );
  // A previous POST may have reached Meta while its receipt/local save was lost.
  // A fresh, scoped GET is sufficient to reconcile that result; never replay it.
  const needsWrite = remote.status !== status;
  progress.stage = "QUOTA";
  // Reserve the shared pacing slot without holding the local advertising lock.
  const writeQuota = needsWrite
    ? await reserveMetaStatusWrite(quotaScope!)
    : null;
  let applied = false;
  progress.stage = "VALIDATION";
  try {
    return await db.$transaction(
      async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(884411)`;
        demand(
          await tx.user.findFirst({
            where: metaEditorUserWhere(actor.id),
          }),
          "Ya no tienes permiso para modificar Meta.",
          403,
        );
        demand(
          await tx.user.findFirst({
            where: {
              id: connection.ownerId,
              role: "OWNER",
              status: "APPROVED",
            },
          }),
          "El propietario de la conexión ya no está autorizado.",
          403,
        );
        const current = await tx.metaAdObject.findFirst({
          where: {
            id: objectId,
            accountId: object.accountId,
            account: {
              is: {
                connectionId: connection.id,
                connection: {
                  is: {
                    revision: connection.revision,
                    disconnectedAt: null,
                    verifiedAt: { not: null },
                    ownerId: connection.ownerId,
                  },
                },
              },
            },
          },
        });
        demand(
          current && current.status === expectedStatus,
          "La conexión o los permisos cambiaron. Verifica antes de continuar.",
          409,
        );
        await checkCampaignInventoryStatus(tx, inventory, objectId);
        if (needsWrite) {
          progress.stage = "WRITE";
          await r.setStatus(objectId, status, writeQuota!.forTransaction(tx));
          applied = true;
        }
        progress.stage = "SAVE";
        const confirmedAt = new Date();
        // Never invent effective status: parents/review can prevent delivery even when configured active.
        await tx.metaAdObject.update({
          where: { id: objectId },
          data: {
            status,
            seenAt: confirmedAt,
            effectiveStatus: status === "PAUSED" ? "PAUSED" : null,
          },
        });
        if (object.level !== "ad")
          await tx.metaAdObject.updateMany({
            where: {
              accountId: object.accountId,
              id: { not: objectId },
              ...(object.level === "campaign"
                ? { campaignId: objectId }
                : { adsetId: objectId }),
              status: "ACTIVE",
            },
            data: {
              seenAt: confirmedAt,
              effectiveStatus:
                status === "PAUSED"
                  ? object.level === "campaign"
                    ? "CAMPAIGN_PAUSED"
                    : "ADSET_PAUSED"
                  : null,
            },
          });
        const inventoryStatus = await confirmCampaignInventoryStatus(tx, inventory, status);
        // Preserve the import lease/cursor: seenAt fences older in-flight metadata.
        await recordActivity(tx, {
          data: {
            actorId: actor.id,
            action: needsWrite ? "META_ESTADO_CAMBIADO" : "META_ESTADO_VERIFICADO",
            resourceId: objectId,
            detail: {
              accountId: object.accountId,
              level: object.level,
              from: expectedStatus,
              to: status,
            },
          },
        });
        return { ok: true, ...inventoryStatus, status, objectId, accountId: object.accountId,
          level: object.level, effectiveStatus: status === "PAUSED" ? "PAUSED" : null,
          seenAt: confirmedAt.toISOString() };
      },
      { timeout: 45000, maxWait: 10000 },
    );
  } catch (error) {
    // The write transaction has rolled back/released its connection. Provider
    // deadlines must be persisted outside it, rather than undone by that rollback.
    await writeQuota?.persistLimit();
    if (applied)
      throw new AppError(
        "Meta confirmó el cambio, pero no se pudo actualizar la copia local. Sincroniza para comprobarlo; no repitas la acción.",
        503,
      );
    if (
      error instanceof MetaGraphError &&
      [10, 200].includes(error.diagnostic.code ?? -1)
    )
      throw new AppError(
        error.message +
          " Para activar o pausar, autoriza ads_management y verifica el acceso de administración a esta cuenta.",
        403,
      );
    throw error;
  }
}
