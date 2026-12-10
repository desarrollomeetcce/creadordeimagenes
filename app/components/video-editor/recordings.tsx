"use client";
import { useEffect, useRef, useState } from "react";
import {
  type MediaAsset,
  type Clip,
  safeName,
  seconds,
  recordingDimensions,
} from "../../../lib/video-editor/model";
import {
  canChooseSaveLocation,
  saveVideoFile,
} from "../../../lib/video-editor/save-video";
import { download } from "../../../lib/video-editor/media";
import { StudioIcon } from "./icons";
export function Recordings({
  assets,
  selected,
  onSelect,
  onClose,
  onRemove,
  onAdd,
  onSaveProject,
  onCompress,
  storageMessage,
  storageError,
}: {
  assets: MediaAsset[];
  selected: string;
  onSelect: (id: string) => void;
  onClose: () => void;
  onRemove: (asset: MediaAsset) => void;
  onAdd: (asset: MediaAsset) => void;
  onSaveProject: () => void;
  onCompress: (asset: MediaAsset) => void;
  storageMessage: string;
  storageError: string;
}) {
  const modal = useRef<HTMLDialogElement>(null),
    video = useRef<HTMLVideoElement>(null),
    alive = useRef(true),
    pending = useRef(false),
    abort = useRef<AbortController | null>(null);
  const [size, setSize] = useState<[number, number] | null>(null),
    [quality, setQuality] = useState<480 | 720 | 1080>(720),
    [result, setResult] = useState<File | null>(null),
    [busy, setBusy] = useState(""),
    [progress, setProgress] = useState(0),
    [message, setMessage] = useState("");
  const asset = assets.find((a) => a.id === selected) ?? assets[0];
  useEffect(() => {
    alive.current = true;
    modal.current?.showModal();
    return () => {
      alive.current = false;
      abort.current?.abort();
    };
  }, []);
  useEffect(() => {
    setSize(null);
    setResult(null);
    setMessage("");
  }, [asset?.id]);
  if (!asset) return null;
  const dimensions = size
    ? recordingDimensions(size[0], size[1], quality)
    : null;
  async function save(file: File) {
    if (pending.current) return;
    pending.current = true;
    setBusy("Guardando video…");
    setMessage("");
    try {
      const outcome = await saveVideoFile(file);
      if (alive.current)
        setMessage(
          outcome === "saved"
            ? "Video guardado en la ubicación elegida."
            : "Descarga iniciada. La ubicación depende de la configuración del navegador.",
        );
    } catch (e) {
      if (alive.current)
        setMessage(
          e instanceof Error && e.name === "AbortError"
            ? "Guardado cancelado. La grabación sigue disponible."
            : "No se pudo guardar. La grabación sigue disponible; puedes volver a intentarlo.",
        );
    } finally {
      pending.current = false;
      if (alive.current) setBusy("");
    }
  }
  async function render() {
    if (!asset || !dimensions || pending.current) return;
    pending.current = true;
    const controller = new AbortController();
    abort.current = controller;
    setBusy("Exportando video…");
    setProgress(0);
    setMessage("");
    video.current?.pause();
    try {
      const { exportVideo } = await import("../../../lib/video-editor/export");
      const clip: Clip = {
        id: crypto.randomUUID(),
        assetId: asset.id,
        start: 0,
        end: asset.duration,
        title: "",
        look: "original",
        volume: 1,
      };
      const blob = await exportVideo(
        [clip],
        [asset],
        "16:9",
        false,
        controller.signal,
        (p) => {
          if (alive.current) setProgress(p);
        },
        "classic",
        dimensions,
      );
      if (alive.current) {
        setResult(
          new File(
            [blob],
            `${safeName(asset.name.replace(/\.[^.]+$/, ""))}-${dimensions[0]}x${dimensions[1]}.${blob.type.includes("mp4") ? "mp4" : "webm"}`,
            { type: blob.type.split(";")[0] },
          ),
        );
        setMessage("Exportación lista. Pulsa Guardar video para descargarla.");
      }
    } catch (e) {
      if (alive.current)
        setMessage(
          controller.signal.aborted
            ? "Exportación cancelada. Se conserva el original."
            : e instanceof Error
              ? e.message
              : "No se pudo exportar.",
        );
    } finally {
      pending.current = false;
      abort.current = null;
      if (alive.current) setBusy("");
    }
  }
  const thumb = (a: MediaAsset, film = false) => (
    <button
      key={a.id}
      type="button"
      className="ve-recording-thumb"
      aria-pressed={a.id === asset.id}
      disabled={!!busy}
      onClick={() => onSelect(a.id)}
      title={a.name}
    >
      <video src={a.url} muted playsInline preload="metadata" />
      <span>{a.name}</span>
      <small>
        {seconds(a.duration)}
        {film ? "" : " · " + (a.file.size / 1048576).toFixed(1) + " MB"}
      </small>
    </button>
  );
  return (
    <dialog
      ref={modal}
      className="ve-dialog ve-recordings"
      aria-labelledby="recordings-title"
      onCancel={(e) => {
        e.preventDefault();
        if (!busy) onClose();
      }}
    >
      <header>
        <div>
          <span className="ve-kicker">TU BIBLIOTECA DE GRABACIONES</span>
          <h2 id="recordings-title">Tu video está listo</h2>
        </div>
        <button
          type="button"
          aria-label="Cerrar revisión de grabaciones"
          disabled={!!busy}
          onClick={onClose}
        >
          <StudioIcon name="close" />
        </button>
      </header>
      <div className="ve-recordings-layout">
        <aside className="ve-recording-options">
          <h3>Guardar y exportar</h3>
          <p>
            El original ya está en tu biblioteca. Exportar crea otra versión sin
            cambiarlo.
          </p>
          <button
            type="button"
            disabled={!!busy}
            onClick={() => void save(asset.file)}
          >
            <StudioIcon name="download" size={16} /> Guardar original
          </button>
          <button
            type="button"
            className="ve-text-button"
            disabled={!!busy}
            onClick={() => download(asset.file, asset.name)}
          >
            Descargar original directamente
          </button>
          <label>
            Resolución de exportación
            <select
              aria-label="Resolución de la grabación"
              value={quality}
              disabled={!!busy}
              onChange={(e) => {
                setQuality(Number(e.target.value) as 480 | 720 | 1080);
                setResult(null);
              }}
            >
              <option value={480}>480p · Ligero</option>
              <option value={720}>720p · HD</option>
              <option value={1080}>1080p · Full HD</option>
            </select>
          </label>
          <small>
            {dimensions
              ? `${dimensions[0]} × ${dimensions[1]} píxeles · conserva la proporción`
              : "Leyendo resolución…"}
          </small>
          <small>
            No amplía por encima de la resolución original. Exporta MP4 o WebM
            según el navegador, en tiempo real.
          </small>
          <button
            type="button"
            className="ve-primary"
            disabled={!!busy || !dimensions}
            onClick={() => void render()}
          >
            Exportar esta grabación
          </button>
          {result && (
            <button
              type="button"
              className="ve-primary"
              disabled={!!busy}
              onClick={() => void save(result)}
            >
              Guardar video exportado
            </button>
          )}
          <small>
            {canChooseSaveLocation()
              ? "Al guardar puedes elegir nombre y carpeta."
              : "La carpeta de descarga depende de tu navegador."}
          </small>
          <button type="button" disabled={!!busy} onClick={() => onAdd(asset)}>
            Añadir al montaje
          </button>
          <button type="button" disabled={!!busy} onClick={() => onCompress(asset)}>
            <StudioIcon name="compress" size={16} /> Comprimir grabación
          </button>
          <button type="button" disabled={!!busy} onClick={onSaveProject}>
            Guardar proyecto local
          </button>
          <button
            type="button"
            className="ve-text-button"
            disabled={!!busy}
            onClick={() => onRemove(asset)}
          >
            Quitar esta grabación
          </button>
        </aside>
        <div className="ve-recording-stage">
          <video
            key={asset.id}
            ref={video}
            src={asset.url}
            controls
            playsInline
            preload="auto"
            onLoadedMetadata={(e) => {
              setSize([
                e.currentTarget.videoWidth,
                e.currentTarget.videoHeight,
              ]);
            }}
          />
          <strong>{asset.name}</strong>
          <small>
            {seconds(asset.duration)} · Original{" "}
            {(asset.file.size / 1048576).toFixed(1)} MB
          </small>
        </div>
        <aside className="ve-recording-library">
          <h3>Grabaciones · {assets.length}</h3>
          <div>
            {assets.map((a) => (
              <div key={a.id} className="ve-recording-item">
                {thumb(a)}
                <button
                  type="button"
                  className="ve-recording-remove"
                  aria-label={`Quitar grabación ${a.name}`}
                  disabled={!!busy}
                  onClick={() => onRemove(a)}
                >
                  <StudioIcon name="close" size={12} />
                </button>
              </div>
            ))}
          </div>
        </aside>
      </div>
      {busy && (
        <div className="ve-recording-progress" role="status">
          <strong>{busy}</strong>
          {busy.startsWith("Exportando") && (
            <>
              <progress max={100} value={progress} />
              <span>{progress}%</span>
              <button type="button" onClick={() => abort.current?.abort()}>
                Cancelar exportación
              </button>
            </>
          )}
        </div>
      )}
      {storageError && (
        <p className="ve-alert" role="alert">
          {storageError} Descarga el original antes de salir si no se pudo
          conservar la copia local.
        </p>
      )}
      {!message && storageMessage && (
        <p className="ve-recording-message" role="status">
          {storageMessage}
        </p>
      )}
      {message && (
        <p role="status" className="ve-recording-message">
          {message}
        </p>
      )}
      <footer
        className="ve-recording-filmstrip"
        aria-label="Grabaciones anteriores"
      >
        {assets.map((a) => thumb(a, true))}
      </footer>
    </dialog>
  );
}
