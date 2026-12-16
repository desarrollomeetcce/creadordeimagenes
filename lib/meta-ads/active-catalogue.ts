import { createHash } from "node:crypto";
import { demand } from "../errors";
import { metadata } from "./focused-sync";
import type { MetaReader, Operation } from "./provider";

export type CatalogueLevel = "campaign" | "adset" | "ad";
export type ActiveCatalogueState = {
  level: CatalogueLevel;
  status?: "ACTIVE" | "PAUSED";
  after?: string;
  visited?: string[];
  pages: number;
  count: number;
  complete: boolean;
  checkedAt: string;
};
const operations: Record<CatalogueLevel, Operation> = {
  campaign: "campaigns",
  adset: "adsets",
  ad: "ads",
};
const hash = (s: string) => createHash("sha256").update(s).digest("hex");

/** Bounded public GET inventory reads; reports and historical cursors are independent. */
export async function readActiveCatalogue(
  reader: Pick<MetaReader, "get">,
  accountId: string,
  level: CatalogueLevel,
  previous?: ActiveCatalogueState | null,
  status: "ACTIVE" | "PAUSED" = "ACTIVE",
  budget = 3,
) {
  demand(
    Number.isInteger(budget) && budget >= 1 && budget <= 3,
    "Presupuesto de lectura inválido.",
  );
  const resume =
    previous?.level === level &&
    (previous.status ?? "ACTIVE") === status &&
    !previous.complete;
  let after = resume ? previous.after : undefined;
  let pages = resume ? previous.pages : 0;
  let count = resume ? previous.count : 0;
  const visited = new Set(resume ? previous.visited : []);
  const ids = new Set<string>();
  const objects: ReturnType<typeof metadata>[] = [];
  for (let batch = 0; batch < budget; batch++) {
    demand(
      pages < 50,
      "El catálogo de estados superó 50 páginas; la lectura sigue incompleta.",
      502,
    );
    if (after) {
      const key = hash(after);
      demand(
        !visited.has(key),
        "Meta repitió un cursor del catálogo de estados.",
        502,
      );
      visited.add(key);
    }
    const result = await reader.get(operations[level], {
      accountId,
      configuredStatus: status,
      after,
    });
    pages++;
    for (const row of result.data) {
      const object = metadata(row, accountId, level);
      demand(
        !ids.has(object.id) &&
          typeof row.status === "string" &&
          typeof row.effective_status === "string" &&
          !!row.effective_status,
        "Meta devolvió objetos repetidos o estados incompletos en el catálogo de estados.",
        502,
      );
      ids.add(object.id);
      if (row.status === status) objects.push(object);
    }
    count += result.data.filter((row) => row.status === status).length;
    after = result.after;
    if (!after) break;
    demand(
      !visited.has(hash(after)),
      "Meta repitió un cursor del catálogo de estados.",
      502,
    );
  }
  const state: ActiveCatalogueState = {
    level,
    status,
    pages,
    count,
    complete: !after,
    checkedAt: new Date().toISOString(),
    ...(after ? { after, visited: [...visited] } : {}),
  };
  return { objects, state };
}
