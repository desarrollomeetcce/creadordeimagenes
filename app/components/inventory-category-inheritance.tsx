"use client";
import { useEffect, useRef, useState } from "react";

export function InventoryCategoryInheritance({
  destination,
  sources,
  onClose,
  onApply,
}: {
  destination: string;
  sources: { id: string; name: string }[];
  onClose: () => void;
  onApply: (sourceId: string) => Promise<void>;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [sourceId, setSourceId] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => { dialog.current?.showModal(); }, []);
  return (
    <dialog ref={dialog} className="trial-dialog inventory-category-inheritance" aria-label="Heredar categorías"
      onCancel={(event) => { event.preventDefault(); if (!busy) onClose(); }}>
      <form onSubmit={async (event) => {
        event.preventDefault();
        if (busy || !sources.some(({ id }) => id === sourceId)) return;
        setBusy(true);
        setError("");
        try {
          await onApply(sourceId);
          onClose();
        } catch (e) {
          setError((e as Error).message);
        } finally {
          setBusy(false);
        }
      }}>
        <h2>Heredar categorías</h2>
        <p>Copia las categorías principales y secundarias a <strong>{destination}</strong>. Solo se copia el catálogo de categorías.</p>
        {sources.length ? (
          <label>
            Lista de origen
            <select value={sourceId} disabled={busy} required onChange={(event) => setSourceId(event.target.value)}>
              <option value="">Selecciona una lista</option>
              {sources.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
            </select>
          </label>
        ) : <p>No tienes otra lista de inventario disponible.</p>}
        {error && <p role="alert" className="notice error">{error}</p>}
        <footer className="row">
          <button type="button" disabled={busy} onClick={onClose}>Cancelar</button>
          <button type="submit" className="primary" disabled={busy || !sourceId}>{busy ? "Copiando…" : "Heredar categorías"}</button>
        </footer>
      </form>
    </dialog>
  );
}
