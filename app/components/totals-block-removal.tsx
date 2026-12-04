"use client";
import { useEffect, useRef } from "react";
import { countryName } from "../../lib/meta-ads/countries";
export function TotalsBlockRemoval({
  country,
  currency,
  source,
  onClose,
  onRemove,
}: {
  country: string;
  currency: string;
  source: string;
  onClose: () => void;
  onRemove: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const el = dialog.current;
    el?.showModal();
    return () => el?.close();
  }, []);
  return (
    <dialog
      ref={dialog}
      className="totals-country-sync"
      aria-label="Confirmar eliminación de bloque de Totales"
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
    >
      <header>
        <h2>¿Eliminar este bloque de Totales?</h2>
        <button
          type="button"
          aria-label="Cerrar confirmación de eliminación"
          onClick={onClose}
        >
          ×
        </button>
      </header>
      <p>
        <strong>
          {countryName(country)} · {currency || "sin moneda"}
        </strong>
        <br />
        Hoja de origen: {source}
      </p>
      <p>
        Se quitará de tu vista el bloque completo: país, moneda, ventas, base,
        gasto, efectividad, CAC y estado. Los registros de la hoja original se
        conservan.
      </p>
      <small>Podrás recuperarlo con «Restaurar bloques».</small>
      <footer>
        <button type="button" onClick={onClose}>
          Cancelar
        </button>
        <button type="button" className="danger" onClick={onRemove}>
          Sí, eliminar de Totales
        </button>
      </footer>
    </dialog>
  );
}
