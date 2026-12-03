import { z } from "zod";
import { db } from "../db";
import { demand, AppError } from "../errors";
import { rateLimit } from "../auth";
import { access, reader, type Actor } from "./service";
import { isFinancialActor } from "./financial-access";
import { localDay, shiftDay } from "./analytics";
import { MetaGraphError, redactGraphMessage } from "./graph-error";
import { MetaQuotaWait } from "./quota";
import { creativeFields, type CreativeResult, type CreativeValue, type CreativeObservation, type CreativeAccountObservation } from "./creative-insights-data";
const request = z.object({
  accountId: z.string().regex(/^\d{1,40}$/),
  includeAccount: z.boolean().default(true),
  objectIds: z.array(z.string().regex(/^\d{1,40}$/)).min(1).max(25),
}).strict();
// The feature may contain nested diagnostic data. Retain bounded, inert text only;
// never expose a provider envelope, credential or executable markup/remote iframe.
function clean(value: unknown, depth = 0, budget = { left: 16000 }): CreativeValue {
  if (depth > 6 || budget.left <= 0) return "…";
  if (value === null || typeof value === "boolean") return value;
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value === "string") {
    const text = redactGraphMessage(value, "").slice(0, Math.min(600, budget.left));
    budget.left -= text.length;
    return text;
  }
  if (Array.isArray(value)) return value.slice(0, 25).map(v => clean(v, depth + 1, budget));
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value)
    .filter(([key]) => !/token|secret|proof|authorization|__proto__|constructor/i.test(key))
    .slice(0, 25).map(([key, v]) => [key.slice(0, 100), clean(v, depth + 1, budget)]));
  return null;
}
export async function readCreativeInsights(actor: Actor, raw: unknown): Promise<{ items: CreativeResult[]; accountObservation?: CreativeAccountObservation }> {
  demand(!isFinancialActor(actor), "Esta consulta requiere acceso a Meta Ads.", 403);
  const input = request.parse(raw);
  const ids = [...new Set(input.objectIds)];
  const account = await access(actor, input.accountId);
  const objects = await db.metaAdObject.findMany({
    where: { id: { in: ids }, accountId: account.id, level: { in: ["campaign", "ad", "adset"] } },
    select: { id: true, adsetId: true, level: true, name: true },
  });
  demand(objects.length === ids.length, "Anuncio o conjunto no disponible en esta cuenta.", 404);
  const target = (o: typeof objects[number]) => o.level === "adset" ? o.id : o.adsetId;
  const campaignIds = objects.filter(o => o.level === "campaign").map(o => o.id);
  const childWhere = { accountId: account.id, level: "adset", campaignId: { in: campaignIds } };
  const [children, totals] = campaignIds.length ? await Promise.all([
    db.metaAdObject.findMany({ where: childWhere, select: { id: true, name: true, campaignId: true }, orderBy: { id: "asc" }, take: 250 }),
    db.metaAdObject.groupBy({ by: ["campaignId"], where: childWhere, _count: { id: true } }),
  ]) : [[], []];
  const totalByCampaign = new Map(totals.map(row => [row.campaignId, row._count.id]));
  const names = new Map([...objects, ...children].map(o => [o.id, o.name]));
  const adsets = [...new Set([...objects.filter(o => o.level !== "campaign").map(target), ...children.map(o => o.id)].filter((id): id is string => !!id && /^\d{1,40}$/.test(id)))].slice(0, 250);
  if (!adsets.length) return { items: objects.map(o => ({ objectId: o.id, adsetId: null, observation: null, ...(o.level === "campaign" ? { children: [], totalChildren: 0 } : {}), error: "Sin conjuntos identificados. Actualiza la importación de Meta para obtener sus vínculos." })) };
  await rateLimit("meta:creative:" + actor.id, 30);
  const today = localDay(account.timezone), since = shiftDay(today, -13);
  const observations = new Map<string, CreativeObservation>();
  let error: string | null = null, retryAt: string | undefined;
  let accountObservation: CreativeAccountObservation | undefined;
  try {
    const { connection, reader: remote } = await reader(account.connectionId, false, true);
    const result = { data: [] as Record<string, unknown>[], warnings: [] as string[], accountData: {} as Record<string, unknown>, accountWarnings: [] as string[] };
    for (let offset = 0; offset < adsets.length; offset += 25) {
      const page = await remote.creativeInsights(account.id, adsets.slice(offset, offset + 25), since, today, input.includeAccount && offset === 0);
      result.data.push(...page.data); result.warnings.push(...page.warnings);
      if (offset === 0) { result.accountData = page.accountData; result.accountWarnings = page.accountWarnings; }
    }
    if (input.includeAccount) accountObservation = {
      checkedAt: new Date().toISOString(), since, until: today,
      values: Object.fromEntries(["creative_fatigue_summary", "creative_fatigued_ads"].filter(field => Object.hasOwn(result.accountData, field)).map(field => [field, clean(result.accountData[field])])),
      warnings: result.accountWarnings,
    };
    for (const row of result.data) {
      const values = Object.fromEntries(creativeFields.filter(field => !["creative_fatigue_summary", "creative_fatigued_ads"].includes(field)).filter(field => Object.hasOwn(row, field))
        .map(field => [field, clean(row[field])]));
      observations.set(String(row.adset_id), {
        adsetId: String(row.adset_id), name: names.get(String(row.adset_id)), checkedAt: new Date().toISOString(), since, until: today,
        values, warnings: result.warnings,
      });
    }
    for (const id of adsets) if (!observations.has(id)) observations.set(id, {
      adsetId: id, name: names.get(id), checkedAt: new Date().toISOString(), since, until: today, values: {},
      warnings: result.warnings.length ? result.warnings : ["Meta respondió correctamente, pero no devolvió indicadores creativos para este conjunto y período. No equivale a diversidad baja."],
    });
    // A response in flight cannot bypass a revoked grant or credential rotation.
    const current = await access(actor, account.id);
    demand(current.connectionId === connection.id && current.connection.revision === connection.revision && !current.connection.disconnectedAt && current.connection.verifiedAt, "La conexión cambió durante la lectura. Vuelve a consultar.", 409);
  } catch (e) {
    if (e instanceof MetaQuotaWait) { error = e.message; retryAt = e.retryAt.toISOString(); }
    else if (e instanceof MetaGraphError) { error = e.message; retryAt = e.retryAt?.toISOString(); }
    else if (e instanceof AppError && [409, 503, 502].includes(e.status)) error = e.message;
    else throw e;
  }
  // Revalidate even when returning a provider error, not just on success.
  await access(actor, account.id);
  return { ...(!error && accountObservation ? { accountObservation } : {}), items: objects.map(o => ({
    objectId: o.id, adsetId: target(o), observation: error ? null : observations.get(target(o) ?? "") ?? null,
    error: o.level === "campaign" || target(o) ? error : "Sin conjunto identificado en la importación actual.",
    ...(o.level === "campaign" ? { children: error ? [] : children.filter(child => child.campaignId === o.id).flatMap(child => observations.has(child.id) ? [observations.get(child.id)!] : []), totalChildren: totalByCampaign.get(o.id) ?? 0 } : {}),
    ...(retryAt ? { retryAt } : {}),
  })) };
}
