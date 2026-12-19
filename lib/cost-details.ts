import type { Prisma } from "@prisma/client";
import { z } from "zod";
import { demand } from "./errors";
import { encryptKey, decryptKey } from "./crypto";
import { recordActivity } from "./activity";
type Tx = Prisma.TransactionClient;
const fields = [
  "name",
  "domain",
  "description",
  "url",
  "loginUrl",
  "username",
] as const;
const safeUrl = z
  .string()
  .trim()
  .max(2000)
  .refine((value) => {
    if (!value) return true;
    try {
      const url = new URL(value);
      return (
        ["http:", "https:"].includes(url.protocol) &&
        !url.username &&
        !url.password
      );
    } catch {
      return false;
    }
  }, "Usa una URL http o https sin contraseñas.");
const shape = z
  .object({
    name: z.string().max(160),
    domain: z.string().max(255),
    description: z.string().max(2000),
    url: safeUrl,
    loginUrl: safeUrl,
    username: z.string().max(500),
  })
  .strict();
export const publicCostDetail = {
  id: true,
  parentId: true,
  sheetId: true,
  position: true,
  name: true,
  domain: true,
  description: true,
  url: true,
  loginUrl: true,
  username: true,
  version: true,
} as const;
export function cleanCostDetail(row: Record<string, any>) {
  const { passwordCiphertext, ...data } = row;
  return { ...data, hasPassword: !!passwordCiphertext };
}
async function parent(
  tx: Tx,
  id: string,
  rights: { sheetIds: string[] | null },
) {
  const row =
    (await tx.fixedCostEntry.findUnique({
      where: { id },
      select: { id: true, sheetId: true },
    })) ??
    (await tx.fixedCostDraft.findUnique({
      where: { id },
      select: { id: true, sheetId: true },
    }));
  demand(row, "Espera a que se guarde la fila principal.", 409);
  demand(
    !rights.sheetIds || rights.sheetIds.includes(row.sheetId),
    "No tienes acceso a esta hoja.",
    403,
  );
  return row;
}
export async function costDetailRoute(
  tx: Tx,
  user: { id: string },
  rights: { owner: boolean; sheetIds: string[] | null },
  method: string,
  p: string[],
  body: () => Promise<unknown>,
) {
  if (method === "POST" && !p[1]) {
    const input = z
      .object({ id: z.uuid(), parentId: z.string().min(1).max(100) })
      .strict()
      .parse(await body());
    const source = await parent(tx, input.parentId, rights);
    const found = await tx.fixedCostDetail.findUnique({
      where: { id: input.id },
    });
    if (found) {
      demand(found.parentId === source.id, "Identificador ya utilizado.", 409);
      return { row: cleanCostDetail(found) };
    }
    const rows = await tx.fixedCostDetail.aggregate({
      where: { parentId: source.id },
      _count: { _all: true },
      _max: { position: true },
    });
    demand(rows._count._all < 200, "Usa hasta 200 proyectos por costo.");
    const row = await tx.fixedCostDetail.create({
      data: {
        id: input.id,
        parentId: source.id,
        sheetId: source.sheetId,
        position: (rows._max.position ?? 0) + 1,
        updatedById: user.id,
      },
    });
    return { row: cleanCostDetail(row) };
  }
  const id = z.string().min(1).max(100).parse(p[1]),
    row = await tx.fixedCostDetail.findUnique({ where: { id } });
  demand(row, "El proyecto ya no existe.", 404);
  await parent(tx, row.parentId, rights);
  if (p[2] === "password" && method === "POST") {
    demand(
      rights.owner,
      "Solo el propietario puede consultar o cambiar contraseñas.",
      403,
    );
    const input = z
      .object({
        version: z.number().int().positive(),
        value: z.string().min(1).max(4000).optional(),
        clear: z.literal(true).optional(),
      })
      .strict()
      .parse(await body());
    demand(
      row.version === input.version,
      "El proyecto cambió; actualiza antes de acceder.",
      409,
    );
    if (input.value !== undefined || input.clear) {
      const updated = await tx.fixedCostDetail.update({
        where: { id, version: input.version },
        data: {
          passwordCiphertext: input.clear
            ? null
            : encryptKey(input.value!, `cost-detail:${id}`),
          version: { increment: 1 },
          updatedById: user.id,
        },
      });
      await recordActivity(tx, {
        data: {
          actorId: user.id,
          action: "COSTO_ACCESO_ACTUALIZADO",
          resourceId: id,
        },
      });
      return { row: cleanCostDetail(updated) };
    }
    await recordActivity(tx, {
      data: {
        actorId: user.id,
        action: "COSTO_ACCESO_CONSULTADO",
        resourceId: id,
      },
    });
    return {
      password: row.passwordCiphertext
        ? decryptKey(row.passwordCiphertext, `cost-detail:${id}`)
        : "",
    };
  }
  if (method === "DELETE") {
    const input = z
      .object({ version: z.number().int().positive() })
      .strict()
      .parse(await body());
    demand(
      row.version === input.version,
      "El proyecto cambió; actualiza antes de retirarlo.",
      409,
    );
    demand(
      !row.passwordCiphertext || rights.owner,
      "Solo el propietario puede retirar un proyecto con contraseña guardada.",
      403,
    );
    await tx.fixedCostDetail.delete({ where: { id, version: input.version } });
    await recordActivity(tx, {
      data: {
        actorId: user.id,
        action: "COSTO_PROYECTO_RETIRADO",
        resourceId: id,
      },
    });
    return { ok: true };
  }
  demand(method === "PATCH" && !p[2], "Ruta no disponible.", 404);
  const input = z
    .object({ entry: shape, base: shape })
    .strict()
    .parse(await body());
  const changes: Record<string, string> = {};
  for (const field of fields) {
    if (input.entry[field] === input.base[field]) continue;
    demand(
      row[field] === input.base[field] || row[field] === input.entry[field],
      `Otra persona cambió ${field}; tu texto se conserva sin sobrescribirlo.`,
      409,
    );
    changes[field] = input.entry[field];
  }
  const updated = await tx.fixedCostDetail.update({
    where: { id },
    data: { ...changes, version: { increment: 1 }, updatedById: user.id },
  });
  return { row: cleanCostDetail(updated) };
}
