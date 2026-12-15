import { z } from "zod";
import { db } from "../db";
import { demand } from "../errors";
import { socialAccess } from "./authorization";
import type { Actor } from "../creative-studio/service";
import { metaId } from "./policy";
export const pageFolderSchema = z
  .object({
    id: z.uuid(),
    name: z.string().trim().min(1).max(80),
    pageIds: z.array(metaId).min(1).max(30),
    revision: z.number().int().min(0),
  })
  .strict();
export async function publicationPageFolders(actor: Actor, authId: string) {
  const { connection } = await socialAccess(actor, authId);
  return db.$queryRaw<
    any[]
  >`SELECT id,name,"pageIds",revision FROM "SocialPageFolder" WHERE "actorId"=${actor.id} AND "connectionId"=${connection.id} ORDER BY lower(name),id`;
}
export async function savePublicationPageFolder(
  actor: Actor,
  authId: string,
  input: unknown,
) {
  const { connection } = await socialAccess(actor, authId),
    b = pageFolderSchema.parse(input);
  demand(
    new Set(b.pageIds).size === b.pageIds.length,
    "La carpeta contiene páginas repetidas.",
    400,
  );
  await db.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(445110)`;
    const names = await tx.$queryRaw<
      any[]
    >`SELECT id,name FROM "SocialPageFolder" WHERE "actorId"=${actor.id} AND "connectionId"=${connection.id}`;
    demand(
      !names.some(
        (n) =>
          n.id !== b.id &&
          n.name.toLocaleLowerCase() === b.name.toLocaleLowerCase(),
      ),
      "Ya existe una carpeta con ese nombre.",
      409,
    );
    if (b.revision === 0) {
      demand(
        names.length < 50,
        "Puedes guardar hasta 50 carpetas por aplicación.",
        400,
      );
      const exists = await tx.$queryRaw<
        any[]
      >`SELECT id FROM "SocialPageFolder" WHERE id=${b.id}`;
      demand(!exists.length, "La carpeta ya cambió. Actualiza la lista.", 409);
      await tx.$executeRaw`INSERT INTO "SocialPageFolder" (id,"actorId","connectionId",name,"pageIds") VALUES (${b.id},${actor.id},${connection.id},${b.name},${JSON.stringify(b.pageIds)}::jsonb)`;
    } else {
      const n =
        await tx.$executeRaw`UPDATE "SocialPageFolder" SET name=${b.name},"pageIds"=${JSON.stringify(b.pageIds)}::jsonb,revision=revision+1,"updatedAt"=NOW() WHERE id=${b.id} AND "actorId"=${actor.id} AND "connectionId"=${connection.id} AND revision=${b.revision}`;
      demand(
        n === 1,
        "La carpeta cambió o no está disponible. Actualiza antes de guardar.",
        409,
      );
    }
  });
  return publicationPageFolders(actor, authId);
}
export async function deletePublicationPageFolder(
  actor: Actor,
  authId: string,
  folderId: string,
  input: unknown,
) {
  const { connection } = await socialAccess(actor, authId),
    b = z
      .object({ revision: z.number().int().min(1) })
      .strict()
      .parse(input);
  const n =
    await db.$executeRaw`DELETE FROM "SocialPageFolder" WHERE id=${z.uuid().parse(folderId)} AND "actorId"=${actor.id} AND "connectionId"=${connection.id} AND revision=${b.revision}`;
  demand(
    n === 1,
    "La carpeta cambió o no está disponible. Actualiza la lista.",
    409,
  );
  return publicationPageFolders(actor, authId);
}
