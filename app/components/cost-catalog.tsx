"use client";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
export function CostCatalog({
  kind,
  names,
  canEdit,
  onSave,
  onRemove,
  onClose,
}: {
  kind: "PROJECT" | "UNIT";
  names: string[];
  canEdit: boolean;
  onSave: (names: string[]) => Promise<void>;
  onRemove: (name: string) => Promise<void>;
  onClose: () => void;
}) {
  const [drafts, setDrafts] = useState([""]),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [expanded, setExpanded] = useState(false);
  const panel = useRef<HTMLDivElement>(null);
  const title =
      kind === "PROJECT"
        ? "Catálogo de tipos de negocio"
        : "Catálogo de tipos de costo",
    inputLabel =
      kind === "PROJECT"
        ? "Nombres de tipos de negocio"
        : "Nombres de tipos de costo";
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    panel.current?.querySelector<HTMLInputElement>("input")?.focus();
    return () => {
      if (previous?.isConnected) previous.focus();
    };
  }, []);
  async function mutate(action: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await action();
    } catch (e) {
      setError(
        e instanceof Error ? e.message : "No se pudo actualizar el catálogo.",
      );
    } finally {
      setBusy(false);
    }
  }
  if (typeof document === "undefined") return null;
  return createPortal(
    <div className="fc-catalog-backdrop">
      <div
        ref={panel}
        className={`fc-catalog-dialog${expanded ? " fc-catalog-expanded" : ""}`}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        onKeyDown={(e) => {
          if (e.key === "Escape" && !busy) {
            e.preventDefault();
            onClose();
          }
          if (e.key === "Tab") {
            const focusable = Array.from(
                panel.current?.querySelectorAll<HTMLElement>(
                  "button:not([disabled]),input:not([disabled])",
                ) || [],
              ),
              first = focusable[0],
              last = focusable.at(-1);
            if (e.shiftKey && document.activeElement === first) {
              e.preventDefault();
              last?.focus();
            } else if (!e.shiftKey && document.activeElement === last) {
              e.preventDefault();
              first?.focus();
            }
          }
        }}
      >
        <header>
          <strong>{title}</strong>
          <button
            type="button"
            aria-pressed={expanded}
            onClick={() => setExpanded(!expanded)}
          >
            {expanded ? "Restaurar tamaño" : "Ampliar catálogo"}
          </button>
          <button type="button" disabled={busy} onClick={onClose}>
            {drafts.some((n) => n.trim())
              ? "Cerrar sin guardar"
              : "Cerrar catálogo"}
          </button>
        </header>
        <p>
          Común a todas las hojas. Escribe en la última fila para añadir otro
          nombre. La X retira opciones del catálogo y conserva los registros que
          ya las usan.
        </p>
        {error && (
          <p className="fc-error" role="alert">
            {error}
          </p>
        )}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            const values = drafts.map((n) => n.trim()).filter(Boolean);
            if (!values.length) return;
            void mutate(async () => {
              await onSave(values);
              setDrafts([""]);
            });
          }}
        >
          <div className="fc-catalog-table-scroll">
            <table className="fc-catalog-table" aria-label={title}>
              <thead>
                <tr>
                  <th>#</th>
                  <th>Nombre</th>
                  <th>Eliminar</th>
                </tr>
              </thead>
              <tbody>
                {names.map((name, i) => (
                  <tr key={name}>
                    <td>{i + 1}</td>
                    <td>{name}</td>
                    <td>
                      <button
                        type="button"
                        disabled={busy || !canEdit}
                        aria-label={`Eliminar del catálogo ${name}`}
                        onClick={() => void mutate(() => onRemove(name))}
                      >
                        ×
                      </button>
                    </td>
                  </tr>
                ))}
                {canEdit &&
                  drafts.map((name, i) => (
                    <tr key={`draft-${i}`}>
                      <td>{names.length + i + 1}</td>
                      <td>
                        <input
                          aria-label={
                            i === 0
                              ? inputLabel
                              : `Nuevo nombre fila ${names.length + i + 1}`
                          }
                          placeholder="Escribe un nombre"
                          value={name}
                          maxLength={160}
                          disabled={busy}
                          onChange={(e) => {
                            const next = [...drafts];
                            next[i] = e.target.value;
                            if (
                              i === next.length - 1 &&
                              e.target.value.trim() &&
                              next.length < 200
                            )
                              next.push("");
                            setDrafts(next);
                          }}
                          onPaste={(e) => {
                            const text = e.clipboardData.getData("text/plain");
                            if (!/[\n\t]/.test(text)) return;
                            e.preventDefault();
                            const values = text
                              .split(/[\r\n\t]+/)
                              .map((n) => n.trim())
                              .filter(Boolean);
                            if (
                              i + values.length > 200 ||
                              values.some((n) => n.length > 160)
                            ) {
                              setError(
                                "Usa hasta 200 nombres de 160 caracteres.",
                              );
                              return;
                            }
                            const next = [...drafts];
                            values.forEach((n, j) => {
                              next[i + j] = n;
                            });
                            if (next.at(-1)?.trim() && next.length < 200)
                              next.push("");
                            setDrafts(next);
                          }}
                        />
                      </td>
                      <td>
                        <button
                          type="button"
                          disabled={busy || (!name && drafts.length === 1)}
                          aria-label={`Quitar nombre sin guardar fila ${names.length + i + 1}`}
                          onClick={() => {
                            const next = drafts.filter((_, j) => j !== i);
                            if (!next.length || next.at(-1)?.trim())
                              next.push("");
                            setDrafts(next);
                          }}
                        >
                          ×
                        </button>
                      </td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </div>
          {canEdit && (
            <footer>
              <button
                type="submit"
                disabled={busy || !drafts.some((n) => n.trim())}
              >
                {busy ? "Guardando…" : "Guardar nombres"}
              </button>
              <small>
                La ventana se puede ampliar con el botón superior o arrastrando
                su esquina.
              </small>
            </footer>
          )}
        </form>
      </div>
    </div>,
    document.body,
  );
}
