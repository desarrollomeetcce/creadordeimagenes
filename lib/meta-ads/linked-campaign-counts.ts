import { db } from "../db";
import { deliveryActivityWhere } from "./delivery-scope";
import { countryCodes } from "./countries";

export type LinkedCampaignCountryCount = {
  country: string;
  active: number;
  delivered?: number;
};

/** Account IDs come from dashboard's authorized account scope, never from an unchecked request. */
export async function linkedCampaignCountryCounts(
  authorizedAccountIds: string[],
  delivery?: {
    accounts: { id: string; timezone: string }[];
    period: string;
    since: string | null;
    until: string | null;
  },
): Promise<LinkedCampaignCountryCount[]> {
  if (!authorizedAccountIds.length) return [];
  const groups = await db.metaAdObject.groupBy({
    by: ["aliasCountry"],
    where: {
      accountId: { in: authorizedAccountIds },
      level: "campaign",
      status: "ACTIVE",
      aliasCountry: { in: countryCodes },
      alias: {
        is: { inventorySheet: { is: { kind: "INVENTORY", archivedAt: null } } },
      },
    },
    _count: { _all: true },
    orderBy: { aliasCountry: "asc" },
  });
  const active = groups.map((g) => ({
    country: g.aliasCountry!,
    active: g._count._all,
  }));
  if (!delivery) return active;
  const delivered = await db.metaAdObject.groupBy({
    by: ["aliasCountry"],
    where: {
      accountId: { in: authorizedAccountIds },
      level: "campaign",
      aliasCountry: { in: countryCodes },
      alias: {
        is: { inventorySheet: { is: { kind: "INVENTORY", archivedAt: null } } },
      },
      AND: [
        deliveryActivityWhere(
          delivery.accounts.filter((a) => authorizedAccountIds.includes(a.id)),
          delivery.period,
          delivery.since,
          delivery.until,
        ),
      ],
    },
    _count: { _all: true },
    orderBy: { aliasCountry: "asc" },
  });
  const counts = new Map(
    active.map((row) => [row.country, { ...row, delivered: 0 }]),
  );
  for (const row of delivered) {
    const country = row.aliasCountry!;
    const value = counts.get(country) || { country, active: 0, delivered: 0 };
    value.delivered = row._count._all;
    counts.set(country, value);
  }
  return [...counts.values()].sort((a, b) =>
    a.country.localeCompare(b.country),
  );
}
