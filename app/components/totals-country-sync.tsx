"use client";
import { useEffect, useRef, useState } from "react";
import { countryName } from "../../lib/meta-ads/countries";
export function TotalsCountrySync({
  country,
  tableId,
  tables,
  onSync,
  onReset,
  onClose,
}: {
  country: string;
  tableId: string;
  tables: { id: string; name: string }[];
  onSync: (id: string) => Promise<void>;
  onReset: () => void;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [source, setSource] = useState(tableId),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const pending = useRef(false);
  useEffect(() => {
    const el = dialog.current;
    el?.showModal();
    return () => el?.close();
  }, []);
  return (
    <dialog
      ref={dialog}
      className="totals-country-sync"
      aria-label={`Sincronizar hoja de ${countryName(country)}`}
      onCancel={(e) => {
        e.preventDefault();
        if (!pending.current) onClose();
      }}
    >
      <header>
        <h2>Sincronizar {countryName(country)}</h2>
        <button
          type="button"
          disabled={busy}
          onClick={onClose}
          aria-label="Cerrar sincronización de país"
        >
          ×
        </button>
      </header>
      <p>
        Elige la hoja completa que debe aparecer para este país. Se actualizarán
        todos sus diplomados, días del período y monedas. Se usarán las ventas
        actuales de la hoja; el histórico importado quedará como respaldo.
      </p>
      <label>
        Hoja de origen
        <select
          aria-label="Hoja de origen del país"
          value={source}
          disabled={busy}
          onChange={(e) => {
            setSource(e.target.value);
            setError("");
          }}
        >
          {tables.map((t) => (
            <option key={t.id} value={t.id}>
              {t.name}
            </option>
          ))}
        </select>
      </label>
      <small>
        Para este bloque se usan los registros de {countryName(country)} de esa hoja.
        Las ventas y los vínculos de Meta Ads se conservan. Esta selección de
        fuente se guarda en tu vista de Totales.
      </small>
      {error && (
        <p role="alert" className="notice">
          {error}
        </p>
      )}
      <footer>
        <button type="button" disabled={busy} onClick={onReset}>
          Mostrar todas las fuentes de este país
        </button>
        <button
          type="button"
          className="primary"
          disabled={busy || !source}
          onClick={async () => {
            if (pending.current) return;
            pending.current = true;
            setBusy(true);
            setError("");
            try {
              await onSync(source);
              onClose();
            } catch (e) {
              setError(
                e instanceof Error
                  ? e.message
                  : "No se pudo sincronizar la hoja.",
              );
            } finally {
              pending.current = false;
              setBusy(false);
            }
          }}
        >
          {busy ? "Sincronizando…" : "Sincronizar hoja"}
        </button>
      </footer>
    </dialog>
  );
}
