/** Official Ads Insights fields. These are observations from Meta, never local scores. */
export const creativeFields = [
  "creative_diversity_label", "creative_diversity_score", "creative_diversity_data",
  "creative_fatigue_summary", "creative_fatigued_ads",
] as const;
export type CreativeField = typeof creativeFields[number];
export type CreativeValue = string | number | boolean | null | CreativeValue[] | { [key: string]: CreativeValue };
export type CreativeObservation = {
  adsetId: string;
  name?: string;
  checkedAt: string;
  since: string;
  until: string;
  values: Partial<Record<CreativeField, CreativeValue>>;
  warnings: string[];
};
export type CreativeAccountObservation = Omit<CreativeObservation, "adsetId">;
export type CreativeResult = {
  accountObservation?: CreativeAccountObservation;
  children?: CreativeObservation[];
  totalChildren?: number;
  objectId: string;
  adsetId: string | null;
  observation: CreativeObservation | null;
  error: string | null;
  retryAt?: string;
};
export const creativeFieldLabels: Record<CreativeField, string> = {
  creative_diversity_label: "Diversidad creativa",
  creative_diversity_score: "Puntuación informada por Meta",
  creative_diversity_data: "Análisis de diversidad",
  creative_fatigue_summary: "Resumen de fatiga creativa",
  creative_fatigued_ads: "Anuncios con fatiga",
};
export function diversityPresentation(value: CreativeValue | undefined) {
  const raw = Array.isArray(value) && value.length === 1 ? value[0] : value;
  const label = typeof raw === "string" ? raw.trim() : "";
  switch (label.toUpperCase()) {
    case "HIGH": return { text: "Alta", tone: "high" };
    case "MEDIUM": return { text: "Media", tone: "medium" };
    case "LOW": return { text: "Baja", tone: "low" };
    default: return { text: label.slice(0, 60) || "Sin dato", tone: "unknown" };
  }
}
export function hasCreativeValue(v: CreativeValue | undefined): boolean {
  return v !== undefined && v !== null && v !== "" &&
    (!Array.isArray(v) || v.length > 0) &&
    (typeof v !== "object" || Array.isArray(v) || Object.keys(v).length > 0);
}
