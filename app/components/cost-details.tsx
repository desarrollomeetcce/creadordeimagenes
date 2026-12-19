"use client";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
export type CostDetailRow = {
  id: string;
  parentId: string;
  sheetId: string;
  position: number;
  version: number;
  name: string;
  domain: string;
  description: string;
  url: string;
  loginUrl: string;
  username: string;
  hasPassword: boolean;
};
const cols = [
  { key: "name", label: "Proyecto / web", width: 180 },
  { key: "domain", label: "Dominio", width: 190 },
  { key: "description", label: "Descripción", width: 260 },
  { key: "url", label: "URL de la web", width: 230 },
  { key: "loginUrl", label: "URL de acceso", width: 230 },
  { key: "username", label: "Usuario / login", width: 170 },
] as const;
type Key = (typeof cols)[number]["key"];
type Values = Pick<CostDetailRow, Key>;
const values = (row: CostDetailRow): Values => ({
  name: row.name,
  domain: row.domain,
  description: row.description,
  url: row.url,
  loginUrl: row.loginUrl,
  username: row.username,
});
export function CostDetails({
  parentId,
  title,
  rows,
  canEdit,
  owner,
  request,
  onRefresh,
  onPendingChange,
  loading = false,
}: {
  parentId: string;
  loading?: boolean;
  title: string;
  rows: CostDetailRow[];
  canEdit: boolean;
  owner: boolean;
  request: (path: string, method?: string, data?: unknown) => Promise<any>;
  onRefresh: () => void;
  onPendingChange: (pending: boolean) => void;
}) {
  const added = useRef(new Set<string>()),
    removed = useRef(new Set<string>());
  const [known, setKnown] = useState(rows),
    [pending, setPending] = useState<
      Record<string, { entry: Values; base: Values }>
    >({}),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [active, setActive] = useState<{ id: string; col: number } | null>(null),
    [widths, setWidths] = useState<Record<string, number>>({});
  const [range, setRange] = useState<{
      r: number;
      c: number;
      r2: number;
      c2: number;
    } | null>(null),
    table = useRef<HTMLTableElement>(null),
    flight = useRef(false),
    writer = useRef(() => {}),
    addId = useRef<string | null>(null);
  const [passwordId, setPasswordId] = useState<string | null>(null),
    [secret, setSecret] = useState(""),
    [secretBase, setSecretBase] = useState(""),
    [secretVisible, setSecretVisible] = useState(false);
  const hasPending =
    !!Object.keys(pending).length || busy || secret !== secretBase;
  useEffect(() => {
    onPendingChange(hasPending);
  }, [hasPending, onPendingChange]);
  useEffect(() => {
    if (loading) return;
    for (const row of rows) added.current.delete(row.id);
    setKnown((old) => {
      const incoming = rows
        .filter((row) => !removed.current.has(row.id))
        .map((row) => {
          const cached = old.find((r) => r.id === row.id);
          return cached && cached.version > row.version ? cached : row;
        });
      return [
        ...incoming,
        ...old.filter(
          (row) =>
            !rows.some((r) => r.id === row.id) &&
            !removed.current.has(row.id) &&
            (pending[row.id] || added.current.has(row.id)),
        ),
      ].sort((a, b) => a.position - b.position);
    });
  }, [rows, loading, pending]);
  const displayed = known.map((row) => ({ ...row, ...pending[row.id]?.entry }));
  function apply(row: CostDetailRow) {
    setKnown((old) => {
      const index = old.findIndex((r) => r.id === row.id);
      if (index < 0)
        return [...old, row].sort((a, b) => a.position - b.position);
      return old.map((r) => (r.id === row.id ? row : r));
    });
  }
  function edit(row: CostDetailRow, key: Key, value: string) {
    setError("");
    setPending((old) => ({
      ...old,
      [row.id]: {
        base: old[row.id]?.base ?? values(row),
        entry: { ...(old[row.id]?.entry ?? values(row)), [key]: value },
      },
    }));
  }
  writer.current = () => {
    if (flight.current || !Object.keys(pending).length || !canEdit) return;
    const snapshot = pending;
    flight.current = true;
    setBusy(true);
    void Promise.allSettled(
      Object.entries(snapshot).map(async ([id, body]) => {
        const response = await request(`/details/${id}`, "PATCH", body);
        apply(response.row);
        setPending((old) => {
          const next = { ...old },
            current = next[id];
          if (current === body) delete next[id];
          else if (current) {
            const entry = values(response.row);
            for (const key of cols.map((c) => c.key))
              if (current.entry[key] !== body.entry[key])
                entry[key] = current.entry[key];
            next[id] = { base: values(response.row), entry };
          }
          return next;
        });
      }),
    )
      .then((results) => {
        const failed = results.find((r) => r.status === "rejected");
        if (failed?.status === "rejected")
          setError(failed.reason.message ?? "No se confirmó la edición.");
        else onRefresh();
      })
      .finally(() => {
        flight.current = false;
        setBusy(false);
      });
  };
  useEffect(() => {
    if (!Object.keys(pending).length || busy || error) return;
    const timer = setTimeout(() => writer.current(), 900);
    return () => clearTimeout(timer);
  }, [pending, busy, error]);
  async function add() {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      if (!addId.current) addId.current = crypto.randomUUID();
      const result = await request("/details", "POST", {
        id: addId.current,
        parentId,
      });
      added.current.add(result.row.id);
      apply(result.row);
      addId.current = null;
      onRefresh();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  function navigate(e: React.KeyboardEvent<HTMLElement>, r: number, c: number) {
    const directions: Record<string, [number, number]> = {
      ArrowUp: [-1, 0],
      ArrowDown: [1, 0],
      ArrowLeft: [0, -1],
      ArrowRight: [0, 1],
    };
    if (!directions[e.key]) return;
    e.preventDefault();
    const [dr, dc] = directions[e.key],
      nextR = Math.max(0, Math.min(displayed.length - 1, r + dr)),
      nextC = Math.max(0, Math.min(cols.length - 1, c + dc));
    setRange((old) =>
      e.shiftKey
        ? { r: old?.r ?? r, c: old?.c ?? c, r2: nextR, c2: nextC }
        : { r: nextR, c: nextC, r2: nextR, c2: nextC },
    );
    table.current
      ?.querySelector<HTMLElement>(
        `[data-detail-row="${displayed[nextR].id}"][data-detail-col="${nextC}"]`,
      )
      ?.focus();
  }
  useEffect(() => {
    if (!passwordId || secret === secretBase || !secret) return;
    const timer = setTimeout(() => {
      const row = known.find((r) => r.id === passwordId);
      if (!row) return;
      void request(`/details/${row.id}/password`, "POST", {
        version: row.version,
        value: secret,
      })
        .then((result) => {
          apply(result.row);
          setSecretBase(secret);
          onRefresh();
        })
        .catch((e) => setError(e.message));
    }, 1000);
    return () => clearTimeout(timer);
  }, [secret, passwordId, secretBase]);
  return (
    <section
      className="fc-cost-details"
      aria-label={`Proyectos vinculados a ${title}`}
    >
      <header>
        <strong>Proyectos de {title}</strong>
        <small>
          El monto pertenece al costo principal y se contabiliza una sola vez.
        </small>
        {canEdit && (
          <button
            type="button"
            disabled={busy || loading || displayed.length >= 200}
            onClick={() => void add()}
          >
            ＋ Añadir proyecto
          </button>
        )}
        <span role="status">
          {busy
            ? "Autoguardando…"
            : Object.keys(pending).length
              ? "Cambios pendientes"
              : "Compartido"}
        </span>
      </header>
      {error && (
        <p role="alert" className="fc-error">
          {error}
          <button
            type="button"
            onClick={() => {
              setError("");
              writer.current();
            }}
          >
            Reintentar
          </button>
          <button
            type="button"
            onClick={() => {
              setPending({});
              setError("");
              onRefresh();
            }}
          >
            Descartar texto local y ver datos compartidos
          </button>
        </p>
      )}
      <div className="fc-detail-scroll">
        <table
          style={{
            width:
              38 +
              cols.reduce((sum, c) => sum + (widths[c.key] ?? c.width), 0) +
              150 +
              (canEdit ? 40 : 0),
          }}
          ref={table}
          className="fc-detail-table"
          onCopy={(e) => {
            if (active || !range) return;
            const lines = [];
            for (
              let r = Math.min(range.r, range.r2);
              r <= Math.max(range.r, range.r2);
              r++
            )
              lines.push(
                cols
                  .slice(
                    Math.min(range.c, range.c2),
                    Math.max(range.c, range.c2) + 1,
                  )
                  .map((c) => displayed[r][c.key])
                  .join("\t"),
              );
            e.preventDefault();
            e.stopPropagation();
            e.clipboardData.setData("text/plain", lines.join("\n"));
          }}
        >
          <colgroup>
            <col style={{ width: 38 }} />
            {cols.map((c) => (
              <col key={c.key} style={{ width: widths[c.key] ?? c.width }} />
            ))}
            <col style={{ width: 150 }} />
            {canEdit && <col style={{ width: 40 }} />}
          </colgroup>
          <thead>
            <tr>
              <th>#</th>
              {cols.map((c) => (
                <th key={c.key}>
                  {c.label}
                  <span
                    className="fc-resize"
                    role="separator"
                    tabIndex={0}
                    aria-label={`Ancho de proyectos ${c.label}`}
                    aria-orientation="vertical"
                    onPointerDown={(e) => {
                      e.preventDefault();
                      const element = e.currentTarget,
                        start = e.clientX,
                        width = widths[c.key] ?? c.width;
                      element.setPointerCapture(e.pointerId);
                      const move = (event: PointerEvent) =>
                        setWidths((old) => ({
                          ...old,
                          [c.key]: Math.max(
                            90,
                            Math.min(700, width + event.clientX - start),
                          ),
                        }));
                      const end = () => {
                        element.removeEventListener("pointermove", move);
                        element.removeEventListener("pointerup", end);
                      };
                      element.addEventListener("pointermove", move);
                      element.addEventListener("pointerup", end);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
                        e.preventDefault();
                        setWidths((old) => ({
                          ...old,
                          [c.key]: Math.max(
                            90,
                            (old[c.key] ?? c.width) +
                              (e.key === "ArrowLeft" ? -10 : 10),
                          ),
                        }));
                      }
                    }}
                  />
                </th>
              ))}
              <th>Contraseña</th>
              {canEdit && <th />}
            </tr>
          </thead>
          <tbody>
            {displayed.map((row, r) => (
              <tr key={row.id}>
                <th>{r + 1}</th>
                {cols.map((c, i) => (
                  <td
                    key={c.key}
                    className={
                      range &&
                      r >= Math.min(range.r, range.r2) &&
                      r <= Math.max(range.r, range.r2) &&
                      i >= Math.min(range.c, range.c2) &&
                      i <= Math.max(range.c, range.c2)
                        ? "fc-range-selected"
                        : ""
                    }
                    onPointerDown={(event) => {
                      if (
                        event.button !== 0 ||
                        !canEdit ||
                        (active?.id === row.id && active.col === i)
                      )
                        return;
                      event.preventDefault();
                      (document.activeElement as HTMLElement | null)?.blur();
                      setActive({ id: row.id, col: i });
                    }}
                    onClick={() => {
                      if (canEdit) setActive({ id: row.id, col: i });
                    }}
                    onBlur={(e) => {
                      if (
                        !e.currentTarget.contains(
                          e.relatedTarget as Node | null,
                        )
                      )
                        setActive((old) =>
                          old?.id === row.id && old.col === i ? null : old,
                        );
                    }}
                  >
                    {active?.id === row.id && active.col === i ? (
                      <textarea
                        autoFocus
                        className="fc-text-editor"
                        rows={1}
                        aria-label={`${c.label} de proyecto ${r + 1}`}
                        value={row[c.key]}
                        maxLength={
                          c.key === "description"
                            ? 2000
                            : c.key === "name"
                              ? 160
                              : c.key === "domain"
                                ? 255
                                : c.key === "username"
                                  ? 500
                                  : 2000
                        }
                        ref={(el) => {
                          if (el) {
                            el.style.height = "auto";
                            el.style.height = `${el.scrollHeight}px`;
                          }
                        }}
                        onChange={(e) => edit(row, c.key, e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === "Escape") {
                            e.preventDefault();
                            setActive(null);
                            requestAnimationFrame(() =>
                              table.current
                                ?.querySelector<HTMLElement>(
                                  `[data-detail-row="${row.id}"][data-detail-col="${i}"]`,
                                )
                                ?.focus(),
                            );
                          }
                        }}
                      />
                    ) : (
                      <span
                        tabIndex={0}
                        className="fc-cell-idle fc-cell-wrap"
                        data-detail-row={row.id}
                        data-detail-col={i}
                        aria-label={`${c.label} de proyecto ${r + 1}`}
                        onKeyDown={(e) => navigate(e, r, i)}
                      >
                        {row[c.key] || ""}
                      </span>
                    )}
                  </td>
                ))}
                <td>
                  {owner ? (
                    <button
                      type="button"
                      onClick={() => {
                        setPasswordId(row.id);
                        setSecret("");
                        setSecretBase("");
                        setSecretVisible(false);
                      }}
                    >
                      {row.hasPassword ? "•••••••• · acceso" : "Configurar"}
                    </button>
                  ) : (
                    <span>{row.hasPassword ? "Protegida" : "—"}</span>
                  )}
                </td>
                {canEdit && (
                  <td>
                    <button
                      type="button"
                      aria-label={`Eliminar proyecto ${r + 1}`}
                      disabled={busy || (row.hasPassword && !owner)}
                      onClick={() => {
                        setBusy(true);
                        void request(`/details/${row.id}`, "DELETE", {
                          version: row.version,
                        })
                          .then(() => {
                            removed.current.add(row.id);
                            setKnown((old) =>
                              old.filter((v) => v.id !== row.id),
                            );
                            setPending((old) => {
                              const next = { ...old };
                              delete next[row.id];
                              return next;
                            });
                            onRefresh();
                          })
                          .catch((e) => setError(e.message))
                          .finally(() => setBusy(false));
                      }}
                    >
                      ×
                    </button>
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {passwordId &&
        createPortal(
          <div className="fc-catalog-backdrop">
            <div
              role="dialog"
              aria-modal="true"
              aria-label="Acceso del proyecto"
              className="fc-sheet-dialog"
            >
              <h3>Contraseña · solo propietario</h3>
              {error && (
                <p role="alert" className="fc-error">
                  {error}
                </p>
              )}
              <input
                type={secretVisible ? "text" : "password"}
                aria-label="Contraseña del proyecto"
                autoComplete="off"
                value={secret}
                onChange={(e) => setSecret(e.target.value)}
              />
              <p>
                Los cambios se guardan automáticamente. La contraseña no aparece
                en la tabla compartida.
              </p>
              <button
                type="button"
                onClick={() => {
                  const row = known.find((r) => r.id === passwordId);
                  if (!row) return;
                  void request(`/details/${row.id}/password`, "POST", {
                    version: row.version,
                  })
                    .then((result) => {
                      setSecret(result.password);
                      setSecretBase(result.password);
                      setSecretVisible(true);
                    })
                    .catch((e) => setError(e.message));
                }}
              >
                Revelar contraseña guardada
              </button>
              <button
                type="button"
                onClick={() => {
                  const row = known.find((r) => r.id === passwordId);
                  if (!row) return;
                  void request(`/details/${row.id}/password`, "POST", {
                    version: row.version,
                    clear: true,
                  })
                    .then((result) => {
                      apply(result.row);
                      setSecret("");
                      setSecretBase("");
                      onRefresh();
                    })
                    .catch((e) => setError(e.message));
                }}
              >
                Retirar contraseña
              </button>
              <button
                type="button"
                onClick={() => {
                  setPasswordId(null);
                  setSecret("");
                  setSecretBase("");
                }}
              >
                Descartar texto local y cerrar
              </button>
              <button
                type="button"
                disabled={secret !== secretBase}
                onClick={() => {
                  setPasswordId(null);
                  setSecret("");
                  setSecretBase("");
                }}
              >
                Cerrar
              </button>
            </div>
          </div>,
          document.body,
        )}
    </section>
  );
}
