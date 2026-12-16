export type CatalogueReceipt = {
  complete: boolean;
  checkedAt: string;
  level: string;
};
export type CatalogueReceipts = {
  active?: CatalogueReceipt | null;
  paused?: CatalogueReceipt | null;
};
/** A partial, absent, future or old account receipt never makes the selection current. */
export function catalogueFreshness(
  receipts: Record<string, CatalogueReceipts>,
  accounts: string[],
  level: string,
  now = Date.now(),
) {
  const ids = [...new Set(accounts)];
  const fresh = (r?: CatalogueReceipt | null) => {
    const at = Date.parse(r?.checkedAt ?? "");
    return (
      !!r?.complete &&
      r.level === level &&
      Number.isFinite(at) &&
      at <= now &&
      now - at <= 120000
    );
  };
  return {
    total: ids.length,
    active: ids.filter((id) => fresh(receipts[id]?.active)).length,
    paused: ids.filter((id) => fresh(receipts[id]?.paused)).length,
  };
}
