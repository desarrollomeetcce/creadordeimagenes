import type { Prisma } from "@prisma/client";
import { z } from "zod";
import { demand } from "./errors";
import { costCatalogName } from "./cost-ledger";
import { hostingSchema, hostingAccessSchema } from "./cost-hosting";
import { encryptKey, decryptKey } from "./crypto";
import { recordActivity } from "./activity";
type Rights = { owner: boolean; canEdit: boolean; sheetIds: string[] | null };
const publicColumns = {
  id: true,
  sheetId: true,
  provider: true,
  server: true,
  createdOn: true,
  expiresOn: true,
  price: true,
  currency: true,
  cadence: true,
  projects: true,
  version: true,
} as const;
export async function hostingRoute(
  tx: Prisma.TransactionClient,
  rights: Rights,
  user: { id: string },
  method: string,
  parts: string[],
  query: URLSearchParams,
  body: () => Promise<unknown>,
) {
  if (method === "GET" && parts.length === 1) {
    const sheetId = query.get("sheet");
    demand(
      !rights.sheetIds || !sheetId || rights.sheetIds.includes(sheetId),
      "No tienes acceso a esta hoja.",
      403,
    );
    const rows = await tx.fixedCostHosting.findMany({
      where: {
        sheetId:
          sheetId || (rights.sheetIds ? { in: rights.sheetIds } : undefined),
      },
      select: { ...publicColumns, accessCiphertext: true },
      orderBy: [{ expiresOn: "asc" }, { id: "asc" }],
      take: 501,
    });
    demand(
      rows.length <= 500,
      "Filtra por hoja para consultar hasta 500 servidores.",
    );
    return {
      rows: rows.map(({ accessCiphertext, ...r }) => ({
        ...r,
        price: String(r.price),
        hasAccess: !!accessCiphertext,
      })),
    };
  }
  if (method === "POST" && parts.length === 3 && parts[2] === "access") {
    demand(
      rights.owner,
      "Solo el propietario puede mostrar credenciales.",
      403,
    );
    const row = await tx.fixedCostHosting.findUnique({
      where: { id: z.uuid().parse(parts[1]) },
      select: { id: true, version: true, accessCiphertext: true },
    });
    demand(row, "Servidor no disponible.", 404);
    const { version } = z
      .object({ version: z.number().int().positive() })
      .strict()
      .parse(await body());
    demand(
      row.version === version,
      "El servidor cambió; actualiza antes de mostrar sus accesos.",
      409,
    );
    await recordActivity(tx, {
      data: {
        actorId: user.id,
        action: "COSTO_ACCESO_CONSULTADO",
        resourceId: row.id,
      },
    });
    return {
      access: row.accessCiphertext
        ? hostingAccessSchema.parse(
            JSON.parse(
              decryptKey(row.accessCiphertext, `cost-hosting:${row.id}`),
            ),
          )
        : null,
    };
  }
  if (method === "POST" && parts.length === 1) {
    demand(rights.canEdit, "No tienes permiso para editar servidores.", 403);
    const input = z
      .object({
        hosting: hostingSchema,
        access: hostingAccessSchema.nullable().optional(),
      })
      .strict()
      .parse(await body());
    const { version, ...entry } = input.hosting;
    demand(
      await tx.fixedCostSheet.findUnique({
        where: { id: entry.sheetId },
        select: { id: true },
      }),
      "La hoja ya no existe.",
      409,
    );
    const current = await tx.fixedCostHosting.findUnique({
      where: { id: entry.id },
    });
    demand(
      current ? current.version === version : version === null,
      "El servidor cambió en otra ventana. Actualiza antes de guardar.",
      409,
    );
    demand(
      input.access === undefined || rights.owner,
      "Solo el propietario puede modificar credenciales.",
      403,
    );
    if (input.access)
      demand(
        input.access.projects.every((p) =>
          entry.projects.some((v) => v.id === p.id),
        ),
        "Un acceso pertenece a un proyecto no incluido.",
      );
    const options = await tx.fixedCostOption.findMany({
      where: { kind: "PROJECT", archivedAt: null },
      take: 5000,
    });
    for (const project of entry.projects) {
      const previous = current?.projects as
        { id: string; name: string }[] | undefined;
      const name = costCatalogName(
        project.name,
        options,
        previous?.find((p) => p.id === project.id)?.name,
      );
      demand(
        name !== null,
        "Registra primero el tipo de negocio en el catálogo.",
      );
      project.name = name!;
    }
    // Removing a project also removes its credentials; absent access otherwise preserves existing secrets.
    let access = input.access;
    if (access === undefined && current?.accessCiphertext) {
      access = hostingAccessSchema.parse(
        JSON.parse(
          decryptKey(current.accessCiphertext, `cost-hosting:${entry.id}`),
        ),
      );
      access.projects = access.projects.filter((p) =>
        entry.projects.some((v) => v.id === p.id),
      );
    }
    const accessCiphertext =
      access === undefined
        ? undefined
        : access === null
          ? null
          : encryptKey(JSON.stringify(access), `cost-hosting:${entry.id}`);
    const row = current
      ? await tx.fixedCostHosting.update({
          where: { id: entry.id, version: version! },
          data: {
            ...entry,
            accessCiphertext,
            version: { increment: 1 },
            updatedById: user.id,
          },
          select: publicColumns,
        })
      : await tx.fixedCostHosting.create({
          data: {
            ...entry,
            accessCiphertext,
            createdById: user.id,
            updatedById: user.id,
          },
          select: publicColumns,
        });
    await recordActivity(tx, {
      data: {
        actorId: user.id,
        action: current
          ? "COSTO_SERVIDOR_ACTUALIZADO"
          : "COSTO_SERVIDOR_REGISTRADO",
        resourceId: row.id,
      },
    });
    return {
      row: {
        ...row,
        price: String(row.price),
        hasAccess:
          accessCiphertext === undefined
            ? !!current?.accessCiphertext
            : !!accessCiphertext,
      },
    };
  }
  demand(false, "Ruta de servidores no disponible.", 404);
}
