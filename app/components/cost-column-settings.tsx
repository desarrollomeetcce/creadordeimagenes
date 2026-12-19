"use client";
export type CostLayout = {
  order: string[];
  hidden: string[];
  names: Record<string, string>;
  pins: string[];
};
export const emptyCostLayout = (): CostLayout => ({
  order: [],
  hidden: [],
  names: {},
  pins: [],
});
export function CostColumnSettings({
  columns,
  value,
  onChange,
  title = "Parámetros de costos fijos",
}: {
  title?: string;
  columns: { key: string; name: string }[];
  value: CostLayout;
  onChange: (v: CostLayout) => void;
}) {
  const ordered = [...value.order, ...columns.map((c) => c.key)]
    .filter((k, i, a) => a.indexOf(k) === i)
    .map((k) => columns.find((c) => c.key === k))
    .filter((c): c is (typeof columns)[number] => !!c);
  return (
    <details className="fc-column-settings">
      <summary>{title}</summary>
      <div>
        <button
          type="button"
          onClick={(e) => {
            e.currentTarget.closest("details")?.removeAttribute("open");
          }}
        >
          Cerrar parámetros
        </button>
        <p>
          Edita nombres, orden y columnas visibles. Eliminar una columna de la
          tabla conserva sus datos. Los nombres y el orden se guardan en este
          navegador.
        </p>
        {columns.some((c) => c.key === "notes") && (
          <button
            type="button"
            onClick={(e) => {
              onChange({
                ...value,
                hidden: value.hidden.filter((k) => k !== "notes"),
              });
              e.currentTarget.closest("details")?.removeAttribute("open");
              requestAnimationFrame(() =>
                document
                  .querySelector('[data-cost-column="notes"]')
                  ?.scrollIntoView({ block: "nearest", inline: "center" }),
              );
            }}
          >
            Insertar columna de descripción
          </button>
        )}
        {ordered.map((c, i) => (
          <div className="fc-column-setting" key={c.key}>
            <label>
              <input
                type="checkbox"
                aria-label={`Mostrar columna ${c.name}`}
                checked={!value.hidden.includes(c.key)}
                disabled={
                  !value.hidden.includes(c.key) &&
                  ordered.filter((c) => !value.hidden.includes(c.key))
                    .length === 1
                }
                onChange={(e) =>
                  onChange({
                    ...value,
                    hidden: e.target.checked
                      ? value.hidden.filter((k) => k !== c.key)
                      : [...value.hidden, c.key],
                  })
                }
              />
              {c.name}
            </label>
            <button
              type="button"
              disabled={
                value.hidden.includes(c.key) ||
                ordered.filter((c) => !value.hidden.includes(c.key)).length <= 1
              }
              onClick={() =>
                onChange({ ...value, hidden: [...value.hidden, c.key] })
              }
            >
              Eliminar columna {c.name}
            </button>
            <input
              aria-label={`Nombre de columna ${c.name}`}
              value={value.names[c.key] ?? c.name}
              maxLength={80}
              onChange={(e) =>
                onChange({
                  ...value,
                  names: { ...value.names, [c.key]: e.target.value },
                })
              }
            />
            <button
              type="button"
              aria-label={`Mover columna ${c.name} a la izquierda`}
              disabled={i === 0}
              onClick={() => {
                const order = ordered.map((c) => c.key);
                [order[i - 1], order[i]] = [order[i], order[i - 1]];
                onChange({ ...value, order });
              }}
            >
              ←
            </button>
            <button
              type="button"
              aria-label={`Mover columna ${c.name} a la derecha`}
              disabled={i === ordered.length - 1}
              onClick={() => {
                const order = ordered.map((c) => c.key);
                [order[i + 1], order[i]] = [order[i], order[i + 1]];
                onChange({ ...value, order });
              }}
            >
              →
            </button>
            <button
              type="button"
              aria-pressed={value.pins.includes(c.key)}
              onClick={() =>
                onChange({
                  ...value,
                  pins: value.pins.includes(c.key)
                    ? value.pins.filter((k) => k !== c.key)
                    : [...value.pins, c.key],
                })
              }
            >
              {value.pins.includes(c.key) ? "Desfijar" : "Fijar"} {c.name}
            </button>
          </div>
        ))}
        <button type="button" onClick={() => onChange(emptyCostLayout())}>
          Restablecer columnas
        </button>
      </div>
    </details>
  );
}
export function readCostLayout(raw: string | null, keys: string[]): CostLayout {
  try {
    const v = JSON.parse(raw || "null");
    if (!v) return emptyCostLayout();
    const list = (v: unknown) =>
      Array.isArray(v)
        ? [
            ...new Set(
              v.filter(
                (k): k is string => typeof k === "string" && keys.includes(k),
              ),
            ),
          ]
        : [];
    const hidden = list(v.hidden);
    return {
      order: list(v.order),
      hidden: hidden.length < keys.length ? hidden : [],
      pins: list(v.pins),
      names: Object.fromEntries(
        Object.entries(v.names || {}).filter(
          ([k, n]) =>
            keys.includes(k) && typeof n === "string" && n.length <= 80,
        ),
      ) as Record<string, string>,
    };
  } catch {
    return emptyCostLayout();
  }
}
