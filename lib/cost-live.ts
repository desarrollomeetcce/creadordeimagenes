import { z } from "zod";
import type { Prisma } from "@prisma/client";
import { Prisma as P } from "@prisma/client";
import {
  costEntryFields,
  costEntrySchema,
  costMonth,
  canonicalCostOptions,
} from "./fixed-costs";
import { AppError } from "./errors";
import { demand } from "./errors";
import { recordActivity } from "./activity";
type Tx = Prisma.TransactionClient;
const money = ["amount", "unitPrice", "bonus", "conversionRate"];
export function liveCostSchema() {
  return costEntryFields.extend({
    concept: z.string().trim().max(160),
    unitPrice: z.string().max(40),
    amount: z.string().max(40),
    bonus: z.string().max(40),
    conversionRate: z.string().max(40).nullable(),
  });
}
export function costCellEqual(key: string, a: unknown, b: unknown) {
  if (
    money.includes(key) &&
    typeof a === "string" &&
    typeof b === "string" &&
    /^\d+(\.\d*)?$/.test(a.replace(",", ".")) &&
    /^\d+(\.\d*)?$/.test(b.replace(",", "."))
  )
    return new P.Decimal(a.replace(",", ".")).equals(b.replace(",", "."));
  return a === b;
}
export function serializeCostEntry(row: Record<string, any>) {
  const keys = [
    "project",
    "unit",
    "bonus",
    "conversionRate",
    "targetCurrency",
    "entryType",
    "sheetId",
    "date",
    "kind",
    "concept",
    "category",
    "country",
    "location",
    "person",
    "quantity",
    "unitPrice",
    "amount",
    "currency",
    "paid",
    "notes",
  ];
  return Object.fromEntries(
    keys.map((key) => [
      key,
      key === "unitPrice" && row[key] === null
        ? String(row.amount)
        : money.includes(key) && row[key] != null
          ? String(row[key])
          : row[key],
    ]),
  );
}
export function withCostDraft(
  row: Record<string, any> | null,
  draft?: {
    id: string;
    entry: Prisma.JsonValue;
    version: number;
    issue: string;
  } | null,
) {
  return draft
    ? {
        ...(draft.entry as object),
        id: draft.id,
        version: draft.version,
        isDraft: true,
        draftIssue: draft.issue,
      }
    : row;
}
export async function loadCostDrafts(
  tx: Tx,
  where: Prisma.FixedCostDraftWhereInput,
  q: URLSearchParams,
) {
  const filters: Prisma.FixedCostDraftWhereInput[] = [];
  for (const field of ["country", "category", "project", "unit", "kind"])
    if (q.get(field))
      filters.push({ entry: { path: [field], equals: q.get(field)! } });
  if (q.get("paid"))
    filters.push({
      entry: { path: ["paid"], equals: q.get("paid") === "yes" },
    });
  const rows = await tx.fixedCostDraft.findMany({
    where: { ...where, AND: filters },
    orderBy: [{ updatedAt: "asc" }, { id: "asc" }],
    take: 101,
  });
  demand(
    rows.length <= 100,
    "Hay más de 100 borradores; filtra por hoja o periodo para verlos.",
  );
  return rows;
}
export async function costLiveRoute(
  tx: Tx,
  user: { id: string },
  method: string,
  p: string[],
  body: () => Promise<unknown>,
) {
  if (p[0] === "drafts" && p[1] && method === "DELETE") {
    const { version } = z
      .object({ version: z.number().int().positive() })
      .strict()
      .parse(await body());
    const draft = await tx.fixedCostDraft.findUnique({ where: { id: p[1] } });
    demand(
      draft && draft.version === version,
      "El borrador cambió; actualiza antes de retirarlo.",
      409,
    );
    demand(
      (await tx.fixedCostDetail.count({ where: { parentId: draft.id } })) === 0,
      "Retira primero los proyectos vinculados.",
      409,
    );
    await tx.fixedCostDraft.delete({ where: { id: draft.id } });
    await recordActivity(tx, {
      data: {
        actorId: user.id,
        action: "COSTO_BORRADOR_RETIRADO",
        resourceId: draft.id,
      },
    });
    return { ok: true };
  }
  demand(
    method === "POST" && p[0] === "live" && !p[1],
    "Ruta no disponible.",
    404,
  );
  const schema = liveCostSchema();
  const input = z
    .object({
      rows: z
        .array(
          z
            .object({
              key: z.string().min(1).max(100),
              id: z.string().max(100).optional(),
              requestId: z.uuid().optional(),
              entry: schema,
              base: schema,
            })
            .strict(),
        )
        .min(1)
        .max(100),
    })
    .strict()
    .parse(await body());
  const ids = input.rows.map((r) => r.id ?? r.requestId);
  demand(
    ids.every(Boolean) && new Set(ids).size === ids.length,
    "Las filas deben tener identidades únicas.",
  );
  const result = [];
  for (const item of input.rows) {
    const id = (item.id ?? item.requestId)!,
      actual = await tx.fixedCostEntry.findUnique({ where: { id } }),
      draft = await tx.fixedCostDraft.findUnique({ where: { id } });
    if (!actual && !draft) {
      demand(
        !item.id,
        "La fila fue retirada. Tu edición no recreará el gasto.",
        409,
      );
      demand(
        !(await tx.fixedCostLiveIdentity.findUnique({ where: { id } })),
        "Esta fila ya fue retirada; crea otra explícitamente si corresponde.",
        409,
      );
      await tx.fixedCostLiveIdentity.create({
        data: { id, createdById: user.id },
      });
    }
    if (draft?.baseEntryVersion != null)
      demand(
        actual?.version === draft.baseEntryVersion,
        "El registro cambió mientras tenía un borrador; revisa los datos compartidos.",
        409,
      );
    const stored = draft
      ? schema.parse(draft.entry)
      : actual
        ? schema.parse(serializeCostEntry(actual))
        : null;
    const merged = { ...(stored ?? item.entry) };
    for (const key of Object.keys(item.entry) as (keyof typeof item.entry)[]) {
      if (key === "amount") continue;
      if (stored && costCellEqual(key, item.entry[key], item.base[key]))
        continue;
      demand(
        !stored ||
          costCellEqual(key, stored[key], item.base[key]) ||
          costCellEqual(key, stored[key], item.entry[key]),
        `Otra persona cambió ${key}; tu edición se conserva sin sobrescribirla.`,
        409,
      );
      (merged as Record<string, unknown>)[key] = item.entry[key];
    }
    demand(
      !(actual ?? draft) || (actual ?? draft)!.sheetId === merged.sheetId,
      "No cambies la hoja de una fila compartida desde una celda.",
      409,
    );
    costMonth.parse(merged.date.slice(0, 7));
    demand(
      await tx.fixedCostSheet.findUnique({
        where: { id: merged.sheetId },
        select: { id: true },
      }),
      "La hoja ya no existe.",
      409,
    );
    const candidate = costEntrySchema.safeParse({
      ...merged,
      unitPrice: merged.unitPrice.replace(",", "."),
      bonus: merged.bonus.replace(",", "."),
      conversionRate: merged.conversionRate?.replace(",", ".") ?? null,
      amount: "0",
    });
    let issue =
        "Completa el concepto y revisa los importes para confirmar el gasto.",
      valid = candidate.success ? candidate.data : null;
    if (valid)
      try {
        await canonicalCostOptions(tx, valid, undefined, actual);
      } catch (error) {
        if (!(error instanceof AppError) || error.status !== 400) throw error;
        valid = null;
        issue =
          "Revisa las opciones del catálogo antes de confirmar esta fila.";
      }
    const version = Math.max(actual?.version ?? 0, draft?.version ?? 0) + 1;
    if (valid) {
      const row = actual
        ? await tx.fixedCostEntry.update({
            where: { id },
            data: {
              ...valid,
              month: valid.date.slice(0, 7),
              updatedById: user.id,
              version,
            },
          })
        : await tx.fixedCostEntry.create({
            data: {
              ...valid,
              id,
              seriesId: id,
              month: valid.date.slice(0, 7),
              version,
              createdById: user.id,
              updatedById: user.id,
            },
          });
      if (draft) await tx.fixedCostDraft.delete({ where: { id } });
      await recordActivity(tx, {
        data: {
          actorId: user.id,
          action: actual ? "COSTO_ACTUALIZADO" : "COSTO_REGISTRADO",
          resourceId: id,
        },
      });
      result.push({
        key: item.key,
        row: { ...serializeCostEntry(row), id, version },
      });
    } else {
      const data = {
        sheetId: merged.sheetId,
        date: merged.date,
        entryType: merged.entryType,
        entry: merged as Prisma.InputJsonObject,
        version,
        baseEntryVersion: draft?.baseEntryVersion ?? actual?.version ?? null,
        issue,
        updatedById: user.id,
      };
      const saved = await tx.fixedCostDraft.upsert({
        where: { id },
        create: { id, ...data },
        update: data,
      });
      result.push({ key: item.key, row: withCostDraft(null, saved) });
    }
  }
  return { rows: result };
}
