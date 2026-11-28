"use client";
import { useMemo, useRef, useState } from "react";
import { download } from "../../../lib/video-editor/media";
import { StudioIcon } from "./icons";
export function ExportResult({
  file,
  disabled,
  onClose,
  onMessage,
  onError,
}: {
  file: File;
  disabled: boolean;
  onClose: () => void;
  onMessage: (text: string) => void;
  onError: (text: string) => void;
}) {
  const pending = useRef(false),
    [sharing, setSharing] = useState(false);
  const shareable = useMemo(() => {
    try {
      return (
        typeof navigator.share === "function" &&
        typeof navigator.canShare === "function" &&
        navigator.canShare({ files: [file] })
      );
    } catch {
      return false;
    }
  }, [file]);
  async function share() {
    if (pending.current) return;
    pending.current = true;
    setSharing(true);
    try {
      await navigator.share({ files: [file], title: file.name });
      onMessage("Acción de compartir finalizada.");
    } catch (e) {
      if (e instanceof Error && e.name === "AbortError")
        onMessage("Se canceló compartir. Tu video sigue disponible.");
      else
        onError(
          "No se pudo compartir. Puedes descargar el video y enviarlo desde tu dispositivo.",
        );
    } finally {
      pending.current = false;
      setSharing(false);
    }
  }
  return (
    <section className="ve-export-result" aria-label="Último video exportado">
      <span className="ve-export-check">
        <StudioIcon name="check" />
      </span>
      <div>
        <strong>Última exportación</strong>
        <small>
          {file.name} · {(file.size / 1048576).toFixed(1)} MB
        </small>
      </div>
      <button
        type="button"
        disabled={disabled || sharing}
        onClick={() => download(file, file.name)}
      >
        <StudioIcon name="download" size={16} />
        Descargar de nuevo
      </button>
      {shareable && (
        <button
          type="button"
          disabled={disabled || sharing}
          onClick={() => void share()}
        >
          {sharing ? "Abriendo…" : "Compartir video"}
        </button>
      )}
      <button
        type="button"
        className="ve-text-button"
        disabled={sharing}
        aria-label="Ocultar resultado de exportación"
        onClick={onClose}
      >
        <StudioIcon name="close" size={16} />
      </button>
    </section>
  );
}
