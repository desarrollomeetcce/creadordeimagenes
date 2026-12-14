import { randomUUID } from "node:crypto";
import { db } from "../db";
import { encryptKey, decryptKey } from "../crypto";
import { demand } from "../errors";
import { metaEditorOnly } from "../meta-ads/workspace-access";
import { studioAccess, type Actor } from "../creative-studio/service";
import { requiredPageScopes, type SocialAuthorization } from "./policy";
export const socialKey = (connectionId: string, actorId: string) =>
  `social-meta:${connectionId}:${actorId}`;
export async function saveSocialAuthorization(
  actor: Actor,
  connectionId: string,
  connectionRevision: number,
  token: string,
  metaUserId: string,
  scopes: string[],
  expiresAt: Date | null,
) {
  actor = await socialActor(actor.id);
  await metaEditorOnly(actor);
  studioAccess(actor);
  demand(
    requiredPageScopes.every((p) => scopes.includes(p)),
    "Faltan permisos de publicación de páginas.",
    403,
  );
  const encrypted = encryptKey(token, socialKey(connectionId, actor.id)),
    id = randomUUID();
  await db.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(884411)`;
    await metaEditorOnly(actor, tx);
    const c = await tx.metaConnection.findFirst({
      where: {
        id: connectionId,
        revision: connectionRevision,
        disconnectedAt: null,
        transport: "API",
      },
    });
    demand(c, "La conexión cambió durante la autorización.", 409);
    await tx.$executeRaw`INSERT INTO "SocialMetaAuthorization" (id,"actorId","connectionId","connectionRevision","encryptedToken","metaUserId",scopes,"expiresAt") VALUES (${id},${actor.id},${connectionId},${connectionRevision},${encrypted},${metaUserId},${JSON.stringify(scopes)}::jsonb,${expiresAt}) ON CONFLICT ("actorId","connectionId") DO UPDATE SET "encryptedToken"=EXCLUDED."encryptedToken","metaUserId"=EXCLUDED."metaUserId",scopes=EXCLUDED.scopes,"expiresAt"=EXCLUDED."expiresAt","connectionRevision"=EXCLUDED."connectionRevision",revision="SocialMetaAuthorization".revision+1,"updatedAt"=NOW()`;
  });
}
export async function socialAccess(actor: Actor, authorizationId: string) {
  studioAccess(actor);
  await metaEditorOnly(actor);
  const rows = await db.$queryRaw<
    SocialAuthorization[]
  >`SELECT * FROM "SocialMetaAuthorization" WHERE id=${authorizationId} AND "actorId"=${actor.id}`;
  const auth = rows[0];
  demand(auth, "Autoriza publicaciones con Facebook desde esta cuenta.", 403);
  const connection = await db.metaConnection.findFirst({
    where: {
      id: auth.connectionId,
      revision: auth.connectionRevision,
      transport: "API",
      disconnectedAt: null,
    },
  });
  demand(
    connection?.encryptedAppSecret && connection.appId,
    "La conexión cambió. Vuelve a autorizar publicaciones.",
    409,
  );
  demand(
    !auth.expiresAt || auth.expiresAt > new Date(),
    "La autorización caducó. Vuelve a conectar publicaciones.",
    409,
  );
  demand(
    requiredPageScopes.every((p) => auth.scopes.includes(p)),
    "Faltan permisos de publicación.",
    403,
  );
  return {
    auth,
    connection,
    token: decryptKey(
      auth.encryptedToken,
      socialKey(auth.connectionId, actor.id),
    ),
    secret: decryptKey(
      connection.encryptedAppSecret,
      "meta-app:" + connection.id,
    ),
  };
}
export async function socialActor(actorId: string) {
  const actor = await db.user.findUnique({
    where: { id: actorId },
    select: { id: true, role: true, status: true, aiAccessEnabled: true },
  });
  demand(actor?.status === "APPROVED", "La cuenta ya no está habilitada.", 403);
  studioAccess(actor);
  return actor;
}
