import { demand } from "../errors";
import { z } from "zod";
// Field types come from Meta SDK FlexibleTargeting. Options/IDs must still be
// returned by Meta; retired/sensitive categories are never inferred from names.
export const detailedTargetingFields = [
  "interests",
  "behaviors",
  "education_majors",
  "education_schools",
  "education_statuses",
  "college_years",
  "relationship_statuses",
  "income",
  "family_statuses",
  "industries",
  "life_events",
  "work_employers",
  "work_positions",
  "generation",
  "home_ownership",
  "home_type",
  "home_value",
  "household_composition",
  "moms",
  "net_worth",
  "office_type",
] as const;
export const detailedFieldSchema = z.enum(detailedTargetingFields);
export const numericDetailedFields = new Set<string>([
  "education_statuses",
  "college_years",
  "relationship_statuses",
]);
export function validDetailedId(field: string, id: string) {
  return (
    /^\d{1,40}$/.test(id) &&
    (!numericDetailedFields.has(field) ||
      (Number.isSafeInteger(Number(id)) &&
        Number(id) >= 0 &&
        Number(id) <= 4294967295))
  );
}
export const detailedSelectionSchema = z
  .object({
    id: z.string().regex(/^\d{1,40}$/),
    name: z.string().trim().min(1).max(250),
    field: detailedFieldSchema,
  })
  .strict()
  .refine(
    (value) => validDetailedId(value.field, value.id),
    "La opción numérica de segmentación no es válida.",
  );
export const detailedFieldNames: Record<
  z.infer<typeof detailedFieldSchema>,
  string
> = {
  interests: "Intereses",
  behaviors: "Comportamientos",
  education_majors: "Campos de estudio",
  education_schools: "Centros de estudios",
  education_statuses: "Nivel de estudios",
  college_years: "Años de graduación",
  relationship_statuses: "Estado civil",
  income: "Ingresos",
  family_statuses: "Padres y familia",
  industries: "Sectores laborales",
  life_events: "Acontecimientos",
  work_employers: "Empresas",
  work_positions: "Cargos",
  generation: "Generaciones",
  home_ownership: "Propiedad de vivienda",
  home_type: "Tipo de vivienda",
  home_value: "Valor de vivienda",
  household_composition: "Composición del hogar",
  moms: "Madres",
  net_worth: "Patrimonio",
  office_type: "Tipo de oficina",
};
export const browseCategories = {
  interests: "Intereses",
  behaviors: "Comportamientos",
  demographics: "Datos demográficos",
} as const;
export type BrowseCategory = keyof typeof browseCategories;
export const audienceSearchDelay = 650;
export const audienceSearchCacheMs = 120000;
export function detailedGroups(
  interests: { id: string; name: string }[] | undefined,
  selections: z.infer<typeof detailedSelectionSchema>[] | undefined,
) {
  const groups: Record<string, ({ id: string; name: string } | number)[]> = {};
  for (const row of [
    ...(interests ?? []).map((i) => ({ ...i, field: "interests" })),
    ...(selections ?? []),
  ]) {
    const values = (groups[row.field] ??= []);
    demand(
      validDetailedId(row.field, row.id),
      "La opción de segmentación no es válida.",
    );
    if (numericDetailedFields.has(row.field)) {
      const id = Number(row.id);
      if (!values.includes(id)) values.push(id);
    } else if (!values.some((i) => typeof i === "object" && i.id === row.id))
      values.push({ id: row.id, name: row.name });
    groups[row.field] = values;
  }
  return Object.keys(groups).length ? { flexible_spec: [groups] } : {};
}

/** Some category responses use a dictionary keyed by targeting field. */
export function detailedMetaRows(
  data: unknown,
  field?: z.infer<typeof detailedFieldSchema>,
): Record<string, unknown>[] {
  const rows: Record<string, unknown>[] = [];
  let visited = 0;
  function walk(value: unknown, field?: string, depth = 0) {
    if (!value || typeof value !== "object") return;
    demand(
      ++visited <= 100000 && depth <= 32,
      "La lista de Meta es demasiado grande. Acota la búsqueda para consultarla completa.",
      502,
    );
    if (Array.isArray(value)) {
      for (const row of value) walk(row, field, depth + 1);
      return;
    }
    const row = value as Record<string, unknown>;
    if (row.id !== undefined && typeof row.name === "string") {
      demand(
        rows.length < 10000,
        "La lista de Meta es demasiado grande. Acota la búsqueda para consultarla completa.",
        502,
      );
      rows.push({ ...row, ...(!row.type && field ? { type: field } : {}) });
    }
    for (const [key, child] of Object.entries(row)) {
      // Breadcrumbs describe an option; they are not additional selectable options.
      if (["path", "parent", "parents"].includes(key)) continue;
      walk(
        child,
        detailedFieldSchema.safeParse(key).success
          ? key
          : detailedFieldSchema.safeParse(row.type).success
            ? String(row.type)
            : field,
        depth + 1,
      );
    }
  }
  walk(data, field);
  return rows;
}
