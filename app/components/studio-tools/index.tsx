"use client";
import dynamic from "next/dynamic";
import { useEffect, useRef, useState } from "react";
import type { MediaAsset } from "../../../lib/video-editor/model";
import { StudioIcon } from "../video-editor/icons";
import "./tools.css";
const MediaTools = dynamic(() =>
  import("./media-tools").then((m) => m.MediaTools),
);
const DocumentTools = dynamic(() =>
  import("./document-tools").then((m) => m.DocumentTools),
);
const PdfTools = dynamic(() => import("./pdf-tools").then((m) => m.PdfTools));
const ImageTools = dynamic(() =>
  import("./image-tools").then((m) => m.ImageTools),
);
const tabs = [
  ["audio", "Audio"],
  ["video", "Video"],
  ["documents", "Documentos"],
  ["pdf", "PDF"],
  ["images", "Imágenes"],
] as const;
export function StudioTools({
  assets,
  onClose,
}: {
  assets: MediaAsset[];
  onClose: () => void;
}) {
  const modal = useRef<HTMLDialogElement>(null),
    [tab, setTab] = useState<(typeof tabs)[number][0]>("audio"),
    [busy, setBusy] = useState("");
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    modal.current?.showModal();
    return () => {
      if (previous?.isConnected) previous.focus();
    };
  }, []);
  useEffect(() => {
    if (!busy) return;
    const leave = (e: BeforeUnloadEvent) => e.preventDefault();
    const ask = (e: Event) => {
      if (
        !e.defaultPrevented &&
        !confirm("Hay una operación en curso. ¿Salir y cancelarla?")
      )
        e.preventDefault();
    };
    window.addEventListener("beforeunload", leave);
    window.addEventListener("studio-video-leave", ask);
    return () => {
      window.removeEventListener("beforeunload", leave);
      window.removeEventListener("studio-video-leave", ask);
    };
  }, [busy]);
  return (
    <dialog
      ref={modal}
      className="ve-dialog st-tools"
      data-window-static="true"
      aria-labelledby="studio-tools-title"
      onCancel={(e) => {
        e.preventDefault();
        if (!busy.startsWith("Guardando")) onClose();
      }}
    >
      <header>
        <div className="st-heading">
          <span className="st-heading-icon">
            <StudioIcon name="tools" size={25} />
          </span>
          <div>
            <span className="ve-kicker">TUS ARCHIVOS. MÁS POSIBILIDADES.</span>
            <h2 id="studio-tools-title">Herramientas de Pulpo Studio</h2>
          </div>
        </div>
        <button
          type="button"
          aria-label="Cerrar herramientas de archivos"
          disabled={busy.startsWith("Guardando")}
          onClick={onClose}
        >
          <StudioIcon name="close" />
        </button>
      </header>
      <nav className="st-tabs" aria-label="Tipo de herramienta">
        {tabs.map(([id, title]) => (
          <button
            type="button"
            key={id}
            aria-pressed={tab === id}
            disabled={!!busy}
            onClick={() => setTab(id)}
          >
            {title}
          </button>
        ))}
      </nav>
      <div className="st-content">
        {(tab === "audio" || tab === "video") && (
          <MediaTools key={tab} kind={tab} assets={assets} onBusy={setBusy} />
        )}
        {tab === "documents" && <DocumentTools onBusy={setBusy} />}
        {tab === "pdf" && <PdfTools onBusy={setBusy} />}
        {tab === "images" && <ImageTools onBusy={setBusy} />}
      </div>
      <footer>
        <small>
          Procesamiento local · originales intactos · guarda el resultado antes
          de cerrar o cambiar de herramienta.
        </small>
        <a
          href="/editor-app/licenses"
          target="_blank"
          rel="noopener noreferrer"
        >
          Licencias y motores
        </a>
        <button
          type="button"
          disabled={busy.startsWith("Guardando")}
          onClick={onClose}
        >
          Cerrar
        </button>
      </footer>
    </dialog>
  );
}
