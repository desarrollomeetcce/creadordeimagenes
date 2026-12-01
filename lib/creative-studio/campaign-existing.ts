import { z } from "zod";
import { demand } from "../errors";
import { rateLimit } from "../auth";
import { db } from "../db";
import { metaSearchConditions } from "../meta-ads/keyword-search";
import { searchOptions } from "../search";
import { reader } from "../meta-ads/service";
import type { MetaReader } from "../meta-ads/provider";
import {
  campaignDestination,
  campaignObjective,
  hasCampaignBudget,
  type CampaignConfig,
} from "./campaign-policy";
import type { Actor } from "./service";
import { metaId } from "./campaign-workbench-policy";

const campaignFields =
  "id,name,account_id,objective,status,effective_status,daily_budget,lifetime_budget,special_ad_categories";
const adsetFields =
  "id,name,account_id,campaign_id,status,effective_status,destination_type,optimization_goal,daily_budget,lifetime_budget,targeting,promoted_object,placement_soft_opt_out";

function existingAdsetCountry(targeting: unknown): string | null {
  const geo = (targeting as { geo_locations?: Record<string, unknown> } | null)
    ?.geo_locations;
  const locations = (field: string) =>
    Array.isArray(geo?.[field]) ? geo[field] : [];
  const countries = new Set(
    [
      ...locations("countries"),
      ...[...locations("cities"), ...locations("regions")].map(
        (place) => place?.country,
      ),
    ].filter(
      (value): value is string =>
        typeof value === "string" && /^[A-Z]{2}$/.test(value),
    ),
  );
  return countries.size === 1 ? [...countries][0] : null;
}
export async function existingCampaignContext(
  r: MetaReader,
  accountId: string,
  config: CampaignConfig,
) {
  if (!config.existingCampaignId) return {};
  const campaign = await r.launchRequest(
    accountId,
    "object",
    undefined,
    config.existingCampaignId,
    campaignFields,
  );
  demand(
    String(campaign.id) === config.existingCampaignId &&
      String(campaign.account_id).replace(/^act_/, "") === accountId,
    "La campaña no pertenece a la cuenta seleccionada.",
    409,
  );
  demand(
    campaign.status === "ACTIVE" && campaign.effective_status === "ACTIVE",
    "Selecciona una campaña activa; su estado cambió.",
    409,
  );
  demand(
    campaign.objective === campaignObjective(config),
    "El objetivo no coincide con la campaña seleccionada.",
    409,
  );
  const categories = Array.isArray(campaign.special_ad_categories)
    ? campaign.special_ad_categories
    : [];
  demand(
    JSON.stringify(categories) ===
      JSON.stringify(
        config.specialCategory === "NONE" ? [] : [config.specialCategory],
      ),
    "La categoría publicitaria no coincide con la campaña existente.",
    409,
  );
  const ids =
    config.existingAdsetIds ??
    (config.existingAdsetId ? [config.existingAdsetId] : []);
  if (!ids.length) {
    demand(
      hasCampaignBudget(campaign.daily_budget, campaign.lifetime_budget) ||
        !!config.adsetDailyBudget,
      "Esta campaña usa presupuesto por conjunto. Indica el presupuesto de los nuevos conjuntos.",
      409,
    );
    return { existingCampaign: campaign };
  }
  const found = await r.launchRequest(
    accountId,
    "objects",
    undefined,
    ids.join(","),
    adsetFields,
  );
  const adsets = ids.map((id) => {
    const adset = found[id];
    demand(
      adset &&
        String(adset.id) === id &&
        String(adset.account_id).replace(/^act_/, "") === accountId &&
        String(adset.campaign_id) === String(campaign.id),
      "El conjunto no pertenece a la campaña y cuenta elegidas.",
      409,
    );
    demand(
      adset.status === "ACTIVE" && adset.effective_status === "ACTIVE",
      "Selecciona un conjunto activo; su estado cambió.",
      409,
    );
    demand(
      adset.destination_type === campaignDestination(config),
      "El destino no coincide con el conjunto seleccionado.",
      409,
    );
    demand(
      existingAdsetCountry(adset.targeting) === config.country,
      "El país del conjunto no coincide o no se puede verificar. Selecciona otro conjunto.",
      409,
    );
    if (config.objective !== "TRAFFIC")
      demand(
        String(adset.promoted_object?.page_id) === config.pageId,
        "El conjunto pertenece a otra página. Selecciona la misma página para añadir sus anuncios.",
        409,
      );
    return adset;
  });
  return {
    existingCampaign: campaign,
    existingAdset: adsets[0],
    existingAdsets: adsets,
  };
}
export async function searchCampaignParents(
  actor: Actor,
  accountId: string,
  input: unknown,
) {
  const b = z
    .object({
      kind: z.enum(["campaigns", "adsets"]),
      campaignId: metaId.optional(),
      verifyId: metaId.optional(),
      q: z.string().trim().max(80).optional(),
      after: z.string().max(1000).optional(),
    })
    .strict()
    .parse(input);
  const { primaryAccount } = await import("./campaigns");
  const a = await primaryAccount(actor, accountId);
  await rateLimit("studio-search:" + actor.id, 60);
  const { reader: r } = await reader(a.connectionId, false, true);
  const exactId = b.kind === "campaigns" ? b.verifyId : undefined;
  if (exactId) {
    const row = await r.launchRequest(
      a.id,
      "object",
      undefined,
      exactId,
      campaignFields,
    );
    demand(
      String(row.id) === exactId &&
        String(row.account_id).replace(/^act_/, "") === a.id,
      "La campaña no pertenece a la cuenta seleccionada.",
      409,
    );
    return { items: [campaignParentOption("campaigns", row)], after: null };
  }
  if (b.kind === "adsets") {
    demand(b.campaignId, "Selecciona primero una campaña.");
    const parent = await r.launchRequest(
      accountId,
      "object",
      undefined,
      b.campaignId,
      campaignFields,
    );
    demand(
      String(parent.id) === b.campaignId &&
        String(parent.account_id).replace(/^act_/, "") === a.id &&
        parent.status === "ACTIVE" &&
        parent.effective_status === "ACTIVE",
      "La campaña ya no está activa o autorizada.",
      409,
    );
  }
  const remote = r.campaignDirectory(a.id, b.kind, {
    campaignId: b.campaignId,
    query: b.q,
    after: b.after,
  });
  if (b.kind === "adsets") {
    const result = await remote;
    const items = result.data
      .filter(
        (row: any) =>
          metaId.safeParse(String(row.id)).success &&
          row.status === "ACTIVE" &&
          row.effective_status === "ACTIVE" &&
          String(row.campaign_id) === b.campaignId,
      )
      .map((row: any) => campaignParentOption("adsets", row));
    return {
      items: searchOptions(items, b.q ?? "", (row) => row.name, (row) => row.id),
      after: result.after ?? null,
    };
  }
  const [live, saved] = await Promise.allSettled([
    remote,
    !b.after && b.q
      ? db.metaAdObject.findMany({
          where: {
            accountId: a.id,
            level: "campaign",
            OR: [{ AND: metaSearchConditions(b.q) }, { id: b.q }],
          },
          select: {
            id: true,
            name: true,
            status: true,
            effectiveStatus: true,
            objective: true,
          },
          orderBy: [{ name: "asc" }, { id: "asc" }],
          take: 50,
        })
      : [],
  ]);
  if (
    live.status === "rejected" &&
    (saved.status === "rejected" || !saved.value.length)
  )
    throw live.reason;
  return {
    items: mergeCampaignDirectory(
      live.status === "fulfilled" ? live.value.data : [],
      saved.status === "fulfilled" ? saved.value : [],
      b.q ?? "",
    ),
    after: live.status === "fulfilled" ? (live.value.after ?? null) : null,
    ...(live.status === "rejected"
      ? { notice: "Meta no respondió. Mostramos las campañas guardadas." }
      : {}),
  };
}

export function mergeCampaignDirectory(
  live: any[],
  saved: {
    id: string;
    name: string;
    status: string | null;
    effectiveStatus: string | null;
    objective: string | null;
  }[],
  query: string,
) {
  const byId = new Map<string, ReturnType<typeof campaignParentOption>>();
  for (const row of saved)
    if (metaId.safeParse(row.id).success)
      byId.set(
        row.id,
        campaignParentOption(
          "campaigns",
          { ...row, effective_status: row.effectiveStatus },
          true,
        ),
      );
  for (const row of live) {
    const id = String(row.id);
    if (metaId.safeParse(id).success)
      byId.set(id, campaignParentOption("campaigns", row));
  }
  return searchOptions(
    [...byId.values()],
    query,
    (row) => row.name,
    (row) => row.id,
  )
    .filter((row) => row.state !== "DELETED")
    .sort(
      (a, b) => Number(b.state === "ACTIVE") - Number(a.state === "ACTIVE"),
    );
}

function campaignParentOption(
  kind: "campaigns" | "adsets",
  v: any,
  saved = false,
) {
  return {
    id: String(v.id),
    name: String(v.name ?? v.id).slice(0, 250),
    state:
      v.status === "ACTIVE" && v.effective_status === "ACTIVE"
        ? "ACTIVE"
        : v.effective_status && v.effective_status !== "ACTIVE"
          ? v.effective_status
          : v.status === "ACTIVE"
            ? null
            : (v.status ?? null),
    saved,
    objective: v.objective,
    supported:
      kind === "campaigns"
        ? (saved && !v.objective) ||
          ["OUTCOME_ENGAGEMENT", "OUTCOME_LEADS", "OUTCOME_TRAFFIC"].includes(
            v.objective,
          )
        : v.destination_type === "WEBSITE" ||
          (["WHATSAPP", "ON_AD"].includes(v.destination_type) &&
            !!v.promoted_object?.page_id),
    campaignId: v.campaign_id,
    dailyBudget: v.daily_budget ?? null,
    lifetimeBudget: v.lifetime_budget ?? null,
    specialCategories: v.special_ad_categories ?? [],
    destination: v.destination_type,
    optimizationGoal: v.optimization_goal,
    targeting: kind === "adsets" ? v.targeting : undefined,
    country: kind === "adsets" ? existingAdsetCountry(v.targeting) : undefined,
    pageId: v.promoted_object?.page_id
      ? String(v.promoted_object.page_id)
      : undefined,
    placementSoftOptOut: v.placement_soft_opt_out,
  };
}
