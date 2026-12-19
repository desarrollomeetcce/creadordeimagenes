"use client";
const currencies = (() => {
  try {
    return Intl.supportedValuesOf("currency");
  } catch {
    return ["PEN", "USD", "COP", "EUR", "MXN", "CLP", "ARS", "BOB", "BRL"];
  }
})();
const names = new Intl.DisplayNames(["es"], { type: "currency" });
export function CostCurrencySelect({
  value,
  label,
  disabled,
  onChange,
  row,
  col,
}: {
  value: string;
  label: string;
  disabled?: boolean;
  onChange: (value: string) => void;
  row?: string;
  col?: number;
}) {
  return (
    <select
      className="fc-money-currency"
      aria-label={label}
      value={value}
      disabled={disabled}
      data-row={row}
      data-col={col}
      onChange={(e) => onChange(e.target.value)}
    >
      {!currencies.includes(value) && <option value={value}>{value}</option>}
      {currencies.map((code) => (
        <option value={code} key={code}>
          {code} · {names.of(code)}
        </option>
      ))}
    </select>
  );
}
