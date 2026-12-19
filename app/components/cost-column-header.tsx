"use client";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { CostLayout } from "./cost-column-settings";
export function CostColumnHeader({
  columnKey,
  label,
  columns,
  value,
  onChange,
}: {
  columnKey: string;
  label: string;
  columns: readonly { key: string; name: string }[];
  value: CostLayout;
  onChange: (v: CostLayout) => void;
}) {
  const [position, setPosition] = useState<{
      left: number;
      top: number;
    } | null>(null),
    [name, setName] = useState(label),
    [replacement, setReplacement] = useState("");
  const trigger = useRef<HTMLButtonElement>(null),
    panel = useRef<HTMLDivElement>(null);
  const ordered = [...value.order, ...columns.map((c) => c.key)].filter(
    (key, i, a) => a.indexOf(key) === i && columns.some((c) => c.key === key),
  );
  const visible = ordered.filter((key) => !value.hidden.includes(key)),
    index = visible.indexOf(columnKey);
  function close(restore = false) {
    setPosition(null);
    if (restore) trigger.current?.focus();
  }
  useEffect(() => {
    if (!position) return;
    const outside = (e: PointerEvent) => {
      if (
        !panel.current?.contains(e.target as Node) &&
        !trigger.current?.contains(e.target as Node)
      )
        close();
    };
    const escape = (e: globalThis.KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        close(true);
      }
    };
    const scroll = (e: Event) => {
      if (!(e.target instanceof Node) || !panel.current?.contains(e.target))
        close();
    };
    const resize = () => close();
    document.addEventListener("pointerdown", outside);
    document.addEventListener("keydown", escape);
    window.addEventListener("resize", resize);
    document.addEventListener("scroll", scroll, true);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("keydown", escape);
      document.removeEventListener("scroll", scroll, true);
      window.removeEventListener("resize", resize);
    };
  }, [position]);
  function move(direction: number) {
    const next = visible[index + direction];
    if (!next) return;
    const order = [...ordered],
      a = order.indexOf(columnKey),
      b = order.indexOf(next);
    [order[a], order[b]] = [order[b], order[a]];
    onChange({ ...value, order });
    close(true);
  }
  return (
    <>
      <button
        ref={trigger}
        type="button"
        className="fc-column-title"
        aria-haspopup="dialog"
        aria-expanded={!!position}
        title="Cambiar nombre, ordenar o quitar columna"
        onClick={() => {
          if (position) {
            close();
            return;
          }
          const r = trigger.current!.getBoundingClientRect();
          setName(label);
          setReplacement("");
          setPosition({
            left: Math.max(8, Math.min(r.left, window.innerWidth - 296)),
            top: Math.max(8, Math.min(r.bottom + 4, window.innerHeight - 300)),
          });
        }}
      >
        {label}
        <span aria-hidden="true"> ▾</span>
      </button>
      {position &&
        createPortal(
          <div
            ref={panel}
            className="fc-column-menu"
            role="dialog"
            aria-label={`Editar columna ${label}`}
            style={position}
          >
            <form
              onSubmit={(e) => {
                e.preventDefault();
                const trimmed = name.trim();
                if (!trimmed) return;
                onChange({
                  ...value,
                  names: { ...value.names, [columnKey]: trimmed },
                });
                close(true);
              }}
            >
              <label>
                Nombre de la columna
                <input
                  autoFocus
                  aria-label="Nombre de la columna"
                  value={name}
                  maxLength={80}
                  onChange={(e) => setName(e.target.value)}
                />
              </label>
              <button type="submit" disabled={!name.trim()}>
                Guardar nombre
              </button>
            </form>
            {columns.some((c) => c.key === "notes") &&
              columnKey !== "notes" && (
                <button
                  type="button"
                  onClick={() => {
                    const order = ordered.filter((k) => k !== "notes");
                    order.splice(order.indexOf(columnKey) + 1, 0, "notes");
                    onChange({
                      ...value,
                      order,
                      hidden: value.hidden.filter((k) => k !== "notes"),
                    });
                    close(true);
                  }}
                >
                  Insertar descripción a continuación
                </button>
              )}
            <label>
              Reemplazar columna por
              <select
                aria-label="Reemplazar columna por"
                value={replacement}
                onChange={(e) => setReplacement(e.target.value)}
              >
                <option value="">Elegir otro campo</option>
                {columns
                  .filter((c) => c.key !== columnKey)
                  .map((c) => (
                    <option value={c.key} key={c.key}>
                      {value.names[c.key]?.trim() || c.name}
                    </option>
                  ))}
              </select>
            </label>
            <button
              type="button"
              disabled={!replacement}
              onClick={() => {
                const table = trigger.current?.closest("table"),
                  order = ordered.filter((k) => k !== replacement);
                order[order.indexOf(columnKey)] = replacement;
                order.push(columnKey);
                onChange({
                  ...value,
                  order,
                  hidden: [
                    ...value.hidden.filter(
                      (k) => k !== replacement && k !== columnKey,
                    ),
                    columnKey,
                  ],
                  pins: value.pins.filter((k) => k !== columnKey),
                });
                close();
                requestAnimationFrame(() =>
                  table
                    ?.querySelector<HTMLButtonElement>(
                      `[data-cost-column="${replacement}"] button`,
                    )
                    ?.focus(),
                );
              }}
            >
              Reemplazar columna
            </button>
            <div className="row">
              <button
                type="button"
                disabled={index <= 0}
                onClick={() => move(-1)}
              >
                Mover a la izquierda
              </button>
              <button
                type="button"
                disabled={index < 0 || index >= visible.length - 1}
                onClick={() => move(1)}
              >
                Mover a la derecha
              </button>
            </div>
            <button
              type="button"
              onClick={() => {
                onChange({
                  ...value,
                  pins: value.pins.includes(columnKey)
                    ? value.pins.filter((k) => k !== columnKey)
                    : [...value.pins, columnKey],
                });
                close(true);
              }}
            >
              {value.pins.includes(columnKey)
                ? "Desfijar columna"
                : "Fijar columna"}
            </button>
            <button
              type="button"
              disabled={visible.length <= 1}
              onClick={() => {
                onChange({ ...value, hidden: [...value.hidden, columnKey] });
                close();
              }}
            >
              Eliminar columna
            </button>
            <small>
              Puedes recuperarla en los parámetros de esta tabla. Sus datos se
              conservan.
            </small>
            <button type="button" onClick={() => close(true)}>
              Cerrar
            </button>
          </div>,
          document.body,
        )}
    </>
  );
}
