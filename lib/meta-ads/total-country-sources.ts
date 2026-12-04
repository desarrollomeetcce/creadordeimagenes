/** Personal view bindings: exact country → authorized source ID; never infer by a sheet name. */
export function totalCountrySources(values: string[]) {
  const sources = new Map<string, string>();
  for (const value of values) {
    const separator = value.indexOf(":");
    const country = value.slice(0, separator),
      tableId = value.slice(separator + 1);
    if (
      separator >= 0 &&
      (country === "" || /^[A-Z]{2}$/.test(country)) &&
      tableId &&
      tableId.length <= 100
    )
      sources.set(country, tableId);
  }
  return sources;
}
export function bindTotalCountrySource(
  values: string[],
  country: string,
  tableId: string | null,
) {
  const sources = totalCountrySources(values);
  if (tableId === null) sources.delete(country);
  else sources.set(country, tableId);
  return [...sources].map(([code, id]) => `${code}:${id}`);
}
