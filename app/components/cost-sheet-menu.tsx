"use client";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
export type SheetAction = "edit" | "rename" | "duplicate" | "delete";
export function CostSheetMenu({
  name,
  disabled,
  onAction,
}: {
  name: string;
  disabled: boolean;
  onAction: (action: SheetAction) => void;
}) {
  const [position, setPosition] = useState<{
      left: number;
      top: number;
    } | null>(null),
    trigger = useRef<HTMLButtonElement>(null),
    menu = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!position) return;
    const outside = (e: PointerEvent) => {
      if (
        !menu.current?.contains(e.target as Node) &&
        !trigger.current?.contains(e.target as Node)
      )
        setPosition(null);
    };
    const key = (e: globalThis.KeyboardEvent) => {
      if (e.key === "Escape") {
        setPosition(null);
        trigger.current?.focus();
      }
    };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("keydown", key);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("keydown", key);
    };
  }, [position]);
  return (
    <>
      <button
        type="button"
        ref={trigger}
        disabled={disabled}
        aria-label={`Opciones de hoja ${name}`}
        aria-haspopup="dialog"
        aria-expanded={!!position}
        onClick={() => {
          if (position) {
            setPosition(null);
            return;
          }
          const r = trigger.current!.getBoundingClientRect();
          setPosition({
            left: Math.max(8, Math.min(r.left, window.innerWidth - 228)),
            top: Math.max(8, r.top - 174),
          });
        }}
      >
        ⋯
      </button>
      {position &&
        createPortal(
          <div
            className="fc-sheet-menu"
            ref={menu}
            role="dialog"
            aria-label={`Opciones de hoja ${name}`}
            style={position}
          >
            {(
              [
                ["edit", "Editar hoja"],
                ["rename", "Cambiar nombre"],
                ["duplicate", "Duplicar hoja"],
                ["delete", "Eliminar hoja"],
              ] as const
            ).map(([action, label]) => (
              <button
                type="button"
                key={action}
                onClick={() => {
                  setPosition(null);
                  onAction(action);
                }}
              >
                {label}
              </button>
            ))}
          </div>,
          document.body,
        )}
    </>
  );
}
export function CostSheetDialog({
  action,
  sheet,
  from,
  to,
  onClose,
  request,
  onDone,
}: {
  action: Exclude<SheetAction, "edit">;
  sheet: { id: string; name: string };
  from: string;
  to: string;
  onClose: () => void;
  request: (path: string, method?: string, body?: unknown) => Promise<any>;
  onDone: (removed?: boolean) => void;
}) {
  const [name, setName] = useState(
      action === "duplicate" ? sheet.name + " copia" : sheet.name,
    ),
    [includeEntries, setIncludeEntries] = useState(false),
    [summary, setSummary] = useState<{
      entries: number;
      totalEntries: number;
      hosting: number;
    } | null>(null),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const command = useRef<{ signature: string; id: string } | null>(null);
  useEffect(() => {
    if (action === "rename") return;
    let active = true;
    request(`/sheets/${sheet.id}/summary?` + new URLSearchParams({ from, to }))
      .then((value) => {
        if (active) setSummary(value);
      })
      .catch((e) => {
        if (active) setError(e.message);
      });
    return () => {
      active = false;
    };
  }, [sheet.id, action, from, to]);
  const locked =
    action === "delete"
      ? !summary || summary.totalEntries > 0 || summary.hosting > 0
      : action === "duplicate"
        ? !summary
        : false;
  return createPortal(
    <div className="fc-catalog-backdrop">
      <form
        className="fc-sheet-dialog"
        role="dialog"
        aria-modal="true"
        aria-label={`${action === "rename" ? "Cambiar nombre" : action === "duplicate" ? "Duplicar hoja" : "Eliminar hoja"} ${sheet.name}`}
        onSubmit={async (e) => {
          e.preventDefault();
          if (busy || locked) return;
          setBusy(true);
          setError("");
          try {
            if (action === "rename")
              await request(`/sheets/${sheet.id}`, "PATCH", { name });
            else if (action === "delete")
              await request(`/sheets/${sheet.id}`, "DELETE", {});
            else {
              const values = { name, from, to, includeEntries };
              const signature = JSON.stringify(values);
              if (command.current?.signature !== signature)
                command.current = { signature, id: crypto.randomUUID() };
              await request(`/sheets/${sheet.id}/duplicate`, "POST", {
                ...values,
                requestId: command.current.id,
              });
            }
            onDone(action === "delete");
          } catch (e) {
            setError((e as Error).message);
          } finally {
            setBusy(false);
          }
        }}
      >
        <h3>
          {action === "rename"
            ? "Cambiar nombre"
            : action === "duplicate"
              ? "Duplicar hoja"
              : "Eliminar hoja"}
          : {sheet.name}
        </h3>
        {action !== "delete" && (
          <label>
            Nombre de la hoja
            <input
              autoFocus
              aria-label="Nombre de la hoja"
              maxLength={160}
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              disabled={busy}
            />
          </label>
        )}
        {action === "duplicate" && (
          <>
            <p>
              Se crea otra hoja. Puedes copiar también los gastos e ingresos
              guardados entre {from} y {to}.
            </p>
            <label>
              <input
                type="checkbox"
                checked={includeEntries}
                onChange={(e) => setIncludeEntries(e.target.checked)}
                disabled={busy || !summary}
              />
              Copiar {summary?.entries ?? "…"} registros del periodo y sus
              proyectos
            </label>
            {includeEntries && (
              <p>
                Esas copias serán registros nuevos y se sumarán a los totales.
              </p>
            )}
            <small>
              Los borradores, contratos de hosting y contraseñas permanecen en
              la hoja original.
            </small>
          </>
        )}
        {action === "delete" && (
          <p>
            {summary
              ? summary.totalEntries || summary.hosting
                ? "La hoja tiene registros, borradores o servidores. Debe quedar vacía para eliminarla; se conserva su historial."
                : "Se eliminará esta hoja vacía."
              : "Comprobando la hoja…"}
          </p>
        )}
        {error && (
          <p role="alert" className="fc-error">
            {error}
          </p>
        )}
        <footer>
          <button
            type="submit"
            disabled={busy || locked || (!name.trim() && action !== "delete")}
          >
            {busy
              ? "Guardando…"
              : action === "delete"
                ? "Eliminar hoja"
                : action === "duplicate"
                  ? "Duplicar hoja"
                  : "Guardar nombre"}
          </button>
          <button type="button" disabled={busy} onClick={onClose}>
            Cancelar
          </button>
        </footer>
      </form>
    </div>,
    document.body,
  );
}
