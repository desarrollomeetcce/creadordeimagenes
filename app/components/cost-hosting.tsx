"use client";
import { useEffect, useState } from "react";
import {
  hostingCadences,
  monthlyHostingCost,
  type Hosting,
  type HostingRow,
  type HostingAccess,
} from "../../lib/cost-hosting";
import {
  CostColumnSettings,
  emptyCostLayout,
  readCostLayout,
  type CostLayout,
} from "./cost-column-settings";
import { CostCurrencySelect } from "./cost-currency-select";
import { CostColumnHeader } from "./cost-column-header";
import { limaToday } from "./date-range";
const columns = [
  { key: "provider", name: "Hosting", width: 160 },
  { key: "server", name: "Servidor", width: 160 },
  { key: "createdOn", name: "Fecha de creación", width: 130 },
  { key: "expiresOn", name: "Caducidad", width: 130 },
  { key: "price", name: "Costo contratado", width: 130 },
  { key: "cadence", name: "Periodicidad", width: 120 },
  { key: "monthly", name: "Equivalente mensual", width: 145 },
  { key: "projects", name: "Tipos de negocio y URLs", width: 290 },
  { key: "access", name: "Accesos", width: 160 },
] as const;
type ColumnKey = (typeof columns)[number]["key"];
const blankAccess = (): HostingAccess => ({
  server: { url: "", username: "", password: "" },
  projects: [],
});
async function request(
  path: string,
  method = "GET",
  body?: unknown,
  signal?: AbortSignal,
) {
  const r = await fetch("/api/fixed-costs/servers" + path, {
    method,
    headers: body ? { "Content-Type": "application/json" } : {},
    body: body ? JSON.stringify(body) : undefined,
    signal,
    cache: "no-store",
  });
  const b = await r.json();
  if (!r.ok) throw Error(b.error || "No se pudo consultar el registro.");
  return b;
}
export function CostHosting({
  sheetId,
  sheets,
  projects,
  canEdit,
  owner,
  onCatalog,
  onClose,
  onDraftChange,
}: {
  onDraftChange: (dirty: boolean) => void;
  sheetId: string;
  sheets: { id: string; name: string }[];
  projects: string[];
  canEdit: boolean;
  owner: boolean;
  onCatalog: () => void;
  onClose: () => void;
}) {
  const [rows, setRows] = useState<HostingRow[]>([]),
    [loading, setLoading] = useState(true),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [revision, setRevision] = useState(0);
  const [draft, setDraft] = useState<Hosting | null>(null),
    [access, setAccess] = useState<HostingAccess | undefined | null>(undefined),
    [reveal, setReveal] = useState(false),
    [hasAccess, setHasAccess] = useState(false);
  const [layoutValue, setLayoutValue] = useState<CostLayout>(emptyCostLayout);
  useEffect(() => {
    try {
      setLayoutValue(
        readCostLayout(
          localStorage.getItem("cost-hosting-columns"),
          columns.map((c) => c.key),
        ),
      );
    } catch {}
  }, []);
  const saveLayout = (value: CostLayout) => {
    setLayoutValue(value);
    try {
      localStorage.setItem("cost-hosting-columns", JSON.stringify(value));
    } catch {}
  };
  const { pins } = layoutValue;
  useEffect(() => {
    const c = new AbortController();
    setLoading(true);
    setRows([]);
    setError("");
    request(
      sheetId ? "?" + new URLSearchParams({ sheet: sheetId }) : "",
      "GET",
      undefined,
      c.signal,
    )
      .then((b) => {
        if (!c.signal.aborted) setRows(b.rows);
      })
      .catch((e) => {
        if (!c.signal.aborted) setError(e.message);
      })
      .finally(() => {
        if (!c.signal.aborted) setLoading(false);
      });
    return () => c.abort();
  }, [sheetId, revision]);
  useEffect(() => {
    onDraftChange(!!draft);
    return () => onDraftChange(false);
  }, [!!draft, onDraftChange]);
  const reset = () => {
    setDraft(null);
    setAccess(undefined);
    setReveal(false);
    setHasAccess(false);
    setError("");
  };
  function edit(row?: HostingRow) {
    setDraft(
      row
        ? {
            id: row.id,
            version: row.version,
            sheetId: row.sheetId,
            provider: row.provider,
            server: row.server,
            createdOn: row.createdOn,
            expiresOn: row.expiresOn,
            price: row.price,
            currency: row.currency,
            cadence: row.cadence,
            projects: row.projects,
          }
        : {
            id: crypto.randomUUID(),
            version: null,
            sheetId: sheetId || sheets[0]?.id || "",
            provider: "",
            server: "",
            createdOn: "",
            expiresOn: "",
            price: "",
            currency: "PEN",
            cadence: "ANNUAL",
            projects: [],
          },
    );
    setAccess(undefined);
    setHasAccess(!!row?.hasAccess);
    setReveal(false);
    setError("");
  }
  async function showAccess() {
    if (!draft) return;
    setBusy(true);
    setError("");
    try {
      const b = draft.version
        ? await request(`/${draft.id}/access`, "POST", {
            version: draft.version,
          })
        : { access: null };
      setAccess(b.access || blankAccess());
      setReveal(true);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  const totals = new Map<string, bigint>();
  for (const row of rows.filter(
    (r) => r.createdOn <= limaToday() && r.expiresOn >= limaToday(),
  )) {
    const [a, b] = monthlyHostingCost(row.price, row.cadence).split(".");
    totals.set(
      row.currency,
      (totals.get(row.currency) || 0n) + BigInt(a) * 100n + BigInt(b),
    );
  }
  const visible = [...layoutValue.order, ...columns.map((c) => c.key)]
    .filter((k, i, a) => a.indexOf(k) === i && !layoutValue.hidden.includes(k))
    .map((key) => columns.find((c) => c.key === key))
    .filter((c): c is (typeof columns)[number] => !!c)
    .map((c) => ({ ...c, name: layoutValue.names[c.key]?.trim() || c.name }));
  const order = visible.map((c) => c.key);
  const pinnedStyle = (key: ColumnKey) =>
    pins.includes(key)
      ? {
          position: "sticky" as const,
          left:
            42 +
            visible
              .filter(
                (c) =>
                  pins.includes(c.key) &&
                  order.indexOf(c.key) < order.indexOf(key),
              )
              .reduce((n, c) => n + c.width, 0),
          zIndex: 2,
          background: "var(--surface)",
        }
      : undefined;
  const safeLink = (url: string) =>
    url ? (
      <a href={url} target="_blank" rel="noopener noreferrer">
        {url}
      </a>
    ) : null;
  return (
    <section className="fc-hosting" aria-label="Servidores y hosting">
      <div className="fc-command-bar">
        <strong>Servidores y hosting</strong>
        <button type="button" onClick={onClose} disabled={busy || !!draft}>
          Volver a gastos
        </button>
        {canEdit && (
          <button
            type="button"
            onClick={() => edit()}
            disabled={busy || !!draft || !sheets.length}
          >
            Añadir servidor
          </button>
        )}
        <CostColumnSettings
          title="Parámetros de hosting"
          columns={[...columns]}
          value={layoutValue}
          onChange={saveLayout}
        />
      </div>
      <p className="hint">
        Previsión mensual del contrato: mensual, semestral ÷ 6 o anual ÷ 12. Se
        registra una vez por servidor, aunque tenga varios proyectos. No crea
        pagos ni duplica gastos de la hoja.
      </p>
      <div
        className="fc-summary-line"
        aria-label="Previsión mensual vigente de hosting"
      >
        {[...totals].map(([currency, cents]) => (
          <strong key={currency}>
            {cents / 100n}.{String(cents % 100n).padStart(2, "0")} {currency} /
            mes
          </strong>
        ))}
      </div>
      {error && (
        <p role="alert" className="fc-error">
          {error}
        </p>
      )}
      {draft && (
        <form
          className="fc-hosting-editor"
          onSubmit={async (e) => {
            e.preventDefault();
            if (busy) return;
            setBusy(true);
            setError("");
            try {
              await request("", "POST", {
                hosting: draft,
                ...(access !== undefined ? { access } : {}),
              });
              reset();
              setRevision((v) => v + 1);
            } catch (e) {
              setError((e as Error).message);
            } finally {
              setBusy(false);
            }
          }}
        >
          <h3>{draft.version ? "Editar servidor" : "Nuevo servidor"}</h3>
          <div className="fc-hosting-fields">
            <label>
              Hoja
              <select
                aria-label="Hoja del servidor"
                required
                value={draft.sheetId}
                disabled={!canEdit || busy}
                onChange={(e) =>
                  setDraft({ ...draft, sheetId: e.target.value })
                }
              >
                {sheets.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </label>
            {(
              [
                ["provider", "Hosting"],
                ["server", "Servidor"],
                ["createdOn", "Fecha de creación"],
                ["expiresOn", "Caducidad"],
                ["price", "Costo contratado"],
              ] as const
            ).map(([key, label]) => (
              <label key={key}>
                {label}
                {key === "price" && (
                  <CostCurrencySelect
                    label="Moneda del costo contratado"
                    value={draft.currency}
                    disabled={!canEdit || busy}
                    onChange={(currency) => setDraft({ ...draft, currency })}
                  />
                )}
                <input
                  required
                  readOnly={!canEdit || busy}
                  aria-label={label}
                  type={key.endsWith("On") ? "date" : "text"}
                  inputMode={key === "price" ? "decimal" : undefined}
                  maxLength={160}
                  value={draft[key]}
                  onChange={(e) =>
                    setDraft({
                      ...draft,
                      [key]:
                        key === "price"
                          ? e.target.value.replace(",", ".")
                          : e.target.value,
                    })
                  }
                />
              </label>
            ))}
            <label>
              Periodicidad
              <select
                aria-label="Periodicidad"
                value={draft.cadence}
                disabled={!canEdit || busy}
                onChange={(e) =>
                  setDraft({
                    ...draft,
                    cadence: e.target.value as Hosting["cadence"],
                  })
                }
              >
                {Object.entries(hostingCadences).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <h4>Tipos de negocio alojadas</h4>
          {canEdit && (
            <button type="button" onClick={onCatalog}>
              Catálogo de tipos de negocio
            </button>
          )}
          {draft.projects.map((p, i) => (
            <div className="fc-hosting-fields" key={p.id}>
              <label>
                Tipo de negocio
                <select
                  aria-label="Tipo de negocio"
                  required
                  disabled={!canEdit || busy}
                  value={p.name}
                  onChange={(e) =>
                    setDraft({
                      ...draft,
                      projects: draft.projects.map((v, j) =>
                        j === i ? { ...v, name: e.target.value } : v,
                      ),
                    })
                  }
                >
                  <option value="">Seleccionar tipo de negocio</option>
                  {p.name && !projects.includes(p.name) && (
                    <option value={p.name}>
                      {p.name} · retirado del catálogo
                    </option>
                  )}
                  {projects.map((name) => (
                    <option key={name}>{name}</option>
                  ))}
                </select>
              </label>
              {(
                [
                  ["url", "URL del proyecto"],
                  ["accessUrl", "URL de acceso"],
                ] as const
              ).map(([key, label]) => (
                <label key={key}>
                  {label}
                  <input
                    type="url"
                    aria-label={`${label} ${i + 1}`}
                    readOnly={!canEdit || busy}
                    value={p[key]}
                    onChange={(e) =>
                      setDraft({
                        ...draft,
                        projects: draft.projects.map((v, j) =>
                          j === i ? { ...v, [key]: e.target.value } : v,
                        ),
                      })
                    }
                  />
                </label>
              ))}
              {canEdit && (
                <button
                  type="button"
                  onClick={() => {
                    setDraft({
                      ...draft,
                      projects: draft.projects.filter((v) => v.id !== p.id),
                    });
                    if (access)
                      setAccess({
                        ...access,
                        projects: access.projects.filter((v) => v.id !== p.id),
                      });
                  }}
                >
                  Quitar proyecto {i + 1}
                </button>
              )}
            </div>
          ))}
          {canEdit && (
            <button
              type="button"
              disabled={busy || draft.projects.length >= 100}
              onClick={() =>
                setDraft({
                  ...draft,
                  projects: [
                    ...draft.projects,
                    {
                      id: crypto.randomUUID(),
                      name: "",
                      url: "",
                      accessUrl: "",
                    },
                  ],
                })
              }
            >
              Añadir tipo de negocio al servidor
            </button>
          )}
          {owner && (
            <fieldset>
              <legend>Credenciales · solo propietario</legend>
              {access === undefined ? (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void showAccess()}
                >
                  {hasAccess
                    ? "Mostrar accesos para editar"
                    : "Configurar accesos"}
                </button>
              ) : (
                <>
                  <button type="button" onClick={() => setReveal(!reveal)}>
                    {reveal ? "Ocultar contraseñas" : "Mostrar contraseñas"}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setAccess(null);
                      setReveal(false);
                    }}
                  >
                    Retirar accesos guardados
                  </button>
                  {access && (
                    <>
                      <h4>Acceso al servidor</h4>
                      <div className="fc-hosting-fields">
                        {(
                          [
                            ["url", "URL de acceso al servidor"],
                            ["username", "Usuario del servidor"],
                            ["password", "Contraseña del servidor"],
                          ] as const
                        ).map(([key, label]) => (
                          <label key={key}>
                            {label}
                            <input
                              autoComplete="off"
                              aria-label={label}
                              type={
                                key === "password" && !reveal
                                  ? "password"
                                  : key === "url"
                                    ? "url"
                                    : "text"
                              }
                              value={access.server[key]}
                              onChange={(e) =>
                                setAccess({
                                  ...access,
                                  server: {
                                    ...access.server,
                                    [key]: e.target.value,
                                  },
                                })
                              }
                            />
                          </label>
                        ))}
                      </div>
                      {draft.projects.map((p) => (
                        <div className="fc-hosting-fields" key={p.id}>
                          <strong>{p.name || "Proyecto"}</strong>
                          {(
                            [
                              ["username", "Usuario"],
                              ["password", "Contraseña"],
                            ] as const
                          ).map(([key, label]) => (
                            <label key={key}>
                              {label} del proyecto
                              <input
                                autoComplete="off"
                                aria-label={`${label} del proyecto ${p.name}`}
                                type={
                                  key === "password" && !reveal
                                    ? "password"
                                    : "text"
                                }
                                value={
                                  access.projects.find((v) => v.id === p.id)?.[
                                    key
                                  ] || ""
                                }
                                onChange={(e) => {
                                  const current = access.projects.find(
                                    (v) => v.id === p.id,
                                  ) || { id: p.id, username: "", password: "" };
                                  setAccess({
                                    ...access,
                                    projects: [
                                      ...access.projects.filter(
                                        (v) => v.id !== p.id,
                                      ),
                                      { ...current, [key]: e.target.value },
                                    ],
                                  });
                                }}
                              />
                            </label>
                          ))}
                        </div>
                      ))}
                    </>
                  )}
                </>
              )}
            </fieldset>
          )}
          <div className="row">
            {canEdit && (
              <button type="submit" disabled={busy}>
                {busy ? "Guardando…" : "Guardar servidor"}
              </button>
            )}
            <button type="button" disabled={busy} onClick={reset}>
              Cerrar sin guardar
            </button>
          </div>
        </form>
      )}
      <div className="fc-grid" aria-busy={loading}>
        <table>
          <colgroup>
            <col style={{ width: 42 }} />
            {visible.map((c) => (
              <col key={c.key} style={{ width: c.width }} />
            ))}
            <col style={{ width: 90 }} />
          </colgroup>
          <thead>
            <tr>
              <th
                style={{
                  position: "sticky",
                  left: 0,
                  zIndex: 3,
                  background: "var(--surface)",
                }}
              >
                #
              </th>
              {visible.map((c) => (
                <th
                  data-cost-column={c.key}
                  key={c.key}
                  style={pinnedStyle(c.key)}
                >
                  <CostColumnHeader
                    columnKey={c.key}
                    label={c.name}
                    columns={columns}
                    value={layoutValue}
                    onChange={saveLayout}
                  />
                </th>
              ))}
              <th>Detalle</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row, i) => (
              <tr key={row.id}>
                <th>{i + 1}</th>
                {visible.map((c) => (
                  <td key={c.key} style={pinnedStyle(c.key)}>
                    {c.key === "monthly"
                      ? `${row.currency} ${monthlyHostingCost(row.price, row.cadence)}`
                      : c.key === "price"
                        ? `${row.currency} ${row.price}`
                        : c.key === "cadence"
                          ? hostingCadences[row.cadence]
                          : c.key === "projects"
                            ? row.projects.map((p) => (
                                <div key={p.id}>
                                  <strong>{p.name}</strong>
                                  <div>{safeLink(p.url)}</div>
                                  <div>{safeLink(p.accessUrl)}</div>
                                </div>
                              ))
                            : c.key === "access"
                              ? row.hasAccess
                                ? "Protegidos"
                                : "Sin credenciales"
                              : row[c.key]}
                  </td>
                ))}
                <td>
                  <button
                    type="button"
                    disabled={busy || !!draft}
                    onClick={() => edit(row)}
                  >
                    {canEdit ? "Editar" : "Ver"}
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {!loading && !rows.length && (
          <p>No hay servidores registrados en esta hoja.</p>
        )}
      </div>
    </section>
  );
}
