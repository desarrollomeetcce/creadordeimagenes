import type { Prisma } from "@prisma/client";
import { isCountryCode } from "./countries";
/** Inside the existing authorized 884411 transaction. Internal labels only; never Graph/delivery/targeting. */
export async function syncFinancialCountries(
  tx: Prisma.TransactionClient,
  actorId: string,
  changes: { aliasId: string; from: string; to: string }[],
) {
  const pairs = changes.filter(
    (c) => c.from !== c.to && isCountryCode(c.from) && isCountryCode(c.to),
  );
  if (!pairs.length) return;
  const { activationSettings } = await import("./inventory-sheet-activation");
  const aliases = await tx.metaAlias.findMany({
    where: { id: { in: pairs.map((c) => c.aliasId) } },
    select: { id: true, inventorySheetId: true },
  });
  const states = await tx.metaEffectivenessState.findMany({
    where: {
      OR: pairs.flatMap((c) => [
        { aliasId: c.aliasId, country: c.from },
        { aliasId: c.aliasId, country: c.to },
      ]),
    },
  });
  const lists = await tx.metaEffectivenessSheet.findMany({
    where: { id: { in: aliases.map((a) => a.inventorySheetId) } },
    select: { id: true, config: true },
  });
  const settings = new Map(
    lists.map((l) => [l.id, activationSettings(l.config)]),
  );
  for (const c of pairs) {
    const source = states.find(
        (s) => s.aliasId === c.aliasId && s.country === c.from,
      ),
      destination = states.find(
        (s) => s.aliasId === c.aliasId && s.country === c.to,
      );
    const active = source?.active ?? true;
    const event = (stateId: string, value: boolean, priorActive: boolean) =>
      tx.metaEffectivenessEvent.create({
        data: {
          stateId,
          actorId,
          active: value,
          snapshot: {
            source: "COUNTRY_CORRECTION",
            fromCountry: c.from,
            country: c.to,
            priorActive,
            deliveryUnchanged: true,
          },
        },
      });
    if (source && !destination) {
      // The same state ID and its original events follow the corrected identity.
      await tx.metaEffectivenessState.update({
        where: { id: source.id },
        data: { country: c.to, revision: { increment: 1 } },
      });
      await event(source.id, active, active);
    } else if (destination) {
      await tx.metaEffectivenessState.update({
        where: { id: destination.id },
        data: { active, revision: { increment: 1 } },
      });
      await event(destination.id, active, destination.active);
    } else {
      const next = await tx.metaEffectivenessState.create({
        data: { aliasId: c.aliasId, country: c.to, active, revision: 1 },
      });
      await event(next.id, active, active);
    }
    // Retire only the old local identity. Its Meta campaign remains untouched.
    if (source && destination) {
      if (source.active) {
        await tx.metaEffectivenessState.update({
          where: { id: source.id },
          data: { active: false, revision: { increment: 1 } },
        });
        await event(source.id, false, true);
      }
    } else {
      const old = await tx.metaEffectivenessState.create({
        data: {
          aliasId: c.aliasId,
          country: c.from,
          active: false,
          revision: 1,
        },
      });
      await event(old.id, false, active);
    }
    const listId = aliases.find((a) => a.id === c.aliasId)!.inventorySheetId,
      config = settings.get(listId)!;
    const oldKey = c.aliasId + "|" + c.from,
      newKey = c.aliasId + "|" + c.to;
    const prior = config.rows[oldKey],
      target = config.rows[newKey];
    const reviews = [
      ...new Map(
        [
          ...(target?.advisorReviews ?? []),
          ...(prior?.advisorReviews ?? []),
        ].map((r) => [r.advisorId, r]),
      ).values(),
    ];
    const origins = [target?.metaOrigin, prior?.metaOrigin].filter(Boolean);
    config.rows[newKey] = {
      ...target,
      ...prior,
      correctedFromCountry: c.from,
      pinned: prior?.pinned ?? !active,
      campaignTask: prior?.campaignTask ?? "NONE",
      ...(reviews.length ? { advisorReviews: reviews } : {}),
      ...(origins.length
        ? {
            metaOrigin: {
              accountIds: [...new Set(origins.flatMap((o) => o!.accountIds))],
              campaignIds: [...new Set(origins.flatMap((o) => o!.campaignIds))],
            },
          }
        : {}),
    };
    delete config.rows[oldKey];
  }
  const destinations = new Set(pairs.map((c) => c.to));
  for (const to of destinations)
    await tx.metaAdObject.updateMany({
      where: {
        OR: pairs
          .filter((c) => c.to === to)
          .map((c) => ({ aliasId: c.aliasId, aliasCountry: c.from })),
      },
      data: { aliasCountry: to },
    });
  for (const list of lists)
    await tx.metaEffectivenessSheet.update({
      where: { id: list.id },
      data: {
        config: {
          ...(list.config as Prisma.JsonObject),
          inventoryActivation: {
            ...(((list.config as Prisma.JsonObject)
              ?.inventoryActivation as Prisma.JsonObject) ?? {}),
            ...settings.get(list.id),
          } as unknown as Prisma.InputJsonValue,
        },
        revision: { increment: 1 },
      },
    });
}
