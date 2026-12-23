type DayData = {
  sums?: Record<
    string,
    { value?: number | null; known?: number; na?: number; pending?: boolean }
  >;
  manual?: Record<string, unknown>;
};
export function totalGroupHasData(group: {
  hasData?: boolean;
  days?: Record<string, DayData>;
}) {
  if (group.hasData === true) return true;
  if (group.days === undefined) return group.hasData !== false; // Missing metadata cannot prove a source is empty.
  return Object.values(group.days).some(
    (d) =>
      Object.values(d.manual ?? {}).some(
        (v) => v !== undefined && v !== null,
      ) ||
      Object.values(d.sums ?? {}).some(
        (v) =>
          v.value != null ||
          (v.known ?? 0) > 0 ||
          v.pending ||
          (group.hasData === undefined && (v.na ?? 0) > 0),
      ),
  );
}
/** One horizontal block per source/country/currency. Never merge amounts across identities. */
export function totalSourceBlocks<
  T extends {
    tableId: string;
    name?: string;
    groups: {
      country: string;
      currency: string;
      hasData?: boolean;
      days?: Record<string, DayData>;
    }[];
  },
>(
  tables: T[],
  country = "",
  currency = "",
  countrySources: ReadonlyMap<string, string> = new Map(),
) {
  // A saved selection or repeated API snapshot may contain the same source twice.
  // Identity is the ID, never its display name or its country's currency.
  const seenSources = new Set<string>();
  tables = tables.filter(table => {
    if (seenSources.has(table.tableId)) return false;
    seenSources.add(table.tableId);
    return true;
  }).map(table => {
    const seenPairs = new Set<string>();
    return { ...table, groups: table.groups.filter(group => {
      const key = JSON.stringify([group.country,group.currency]);
      if (seenPairs.has(key)) return false;
      seenPairs.add(key);
      return true;
    }) };
  });
  const selectedCountry = country === "__none" ? "" : country;
  const eligible = tables.flatMap(table => table.groups.filter(group =>
    !countrySources.has(group.country) || countrySources.get(group.country) === table.tableId,
  ).map(group => ({ tableId: table.tableId, group })));
  const matchingSources = new Set(eligible.filter(({group}) =>
    (!country || group.country === selectedCountry) && (!currency || group.currency === currency),
  ).map(({tableId}) => tableId));
  const populatedPairs = new Set(eligible.filter(({group}) => totalGroupHasData(group))
    .map(({group}) => JSON.stringify([group.country, group.currency])));
  const populatedSources = new Set(eligible.filter(({group}) => totalGroupHasData(group)).map(({tableId}) => tableId));
  const nameKey = (name: string) =>
    name
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .trim()
      .toLocaleLowerCase("es");
  const populatedNames = new Set(
    tables
      .filter((t) => t.name && populatedSources.has(t.tableId))
      .map((t) => nameKey(t.name!)),
  );
  return tables.flatMap((table) => {
    const originalGroups = table.groups;
    const sourceForFilter = countrySources.get(
      country === "__none" ? "" : country,
    );
    if (country && sourceForFilter && sourceForFilter !== table.tableId)
      return [];
    const scopedGroups = table.groups.filter(
      (g) =>
        !countrySources.has(g.country) ||
        countrySources.get(g.country) === table.tableId,
    );
    if (originalGroups.length && !scopedGroups.length) return [];
    table = { ...table, groups: scopedGroups };
    if (
      !country &&
      table.name &&
      populatedNames.has(nameKey(table.name)) &&
      !table.groups.some(totalGroupHasData)
    )
      return [];
    const hasCountryData = table.groups.some((g) => !!g.country);
    const hasPopulatedCountry = table.groups.some(
      (g) =>
        !!g.country &&
        (!currency || g.currency === currency) &&
        totalGroupHasData(g),
    );
    const groups = table.groups.filter(
      (g) =>
        // An explicitly empty template must not repeat a populated country in
        // another selected source. A personal binding still keeps its chosen source.
        !(g.hasData === false && !totalGroupHasData(g) &&
          populatedPairs.has(JSON.stringify([g.country,g.currency]))) &&
        // Explicit country filters keep editable templates. In Todos, do not
        // place confirmed empty countries under a populated source's heading.
        (country ||
          !hasPopulatedCountry ||
          g.hasData !== false ||
          totalGroupHasData(g)) &&
        (country || g.country || !hasCountryData || totalGroupHasData(g)),
    );
    if (table.groups.length && !groups.length) return [];
    const pairs = new Map(
      groups.map((g) => [
        JSON.stringify([g.country, g.currency]),
        { country: g.country, currency: g.currency },
      ]),
    );
    if (country && currency && !matchingSources.size)
      pairs.set(JSON.stringify([selectedCountry, currency]), {
        country: selectedCountry,
        currency,
      });
    const visible = [...pairs.values()]
      .filter(
        (g) =>
          (!country || g.country === selectedCountry) &&
          (!currency || g.currency === currency),
      )
      .sort(
        (a, b) =>
          a.country.localeCompare(b.country) ||
          a.currency.localeCompare(b.currency),
      );
    // Empty cells are an editable template, not invented totals.
    if (!visible.length) {
      // Filtering BO/PEN must not manufacture BO/PEN in every unrelated sheet.
      if ((country || currency) && matchingSources.size) return [];
      visible.push({ country: selectedCountry, currency });
    }
    return visible.map((g) => ({
      ...g,
      table,
      // Width preferences accept identifier characters; country/currency have no colons.
      key: `${table.tableId}:${g.country}:${g.currency}`,
    }));
  });
}
