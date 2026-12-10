"use client";
import { useEffect, useRef, useState } from "react";
import {
  compressionPlan,
  compressionPresets,
  videoBytes,
  type CompressionPreset,
} from "../../../lib/video-editor/compression";
import { importMedia, download } from "../../../lib/video-editor/media";
import {
  safeName,
  seconds,
  type Clip,
  type MediaAsset,
} from "../../../lib/video-editor/model";
import {
  saveVideoFile,
  canChooseSaveLocation,
} from "../../../lib/video-editor/save-video";
import { StudioIcon } from "./icons";

export function VideoCompressor({
  assets,
  initialAsset,
  onClose,
}: {
  assets: MediaAsset[];
  initialAsset?: MediaAsset;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null),
    preview = useRef<HTMLVideoElement>(null),
    input = useRef<HTMLInputElement>(null);
  const alive = useRef(true),
    pending = useRef(false),
    controller = useRef<AbortController | null>(null),
    ownedUrl = useRef(""),
    loadVersion = useRef(0);
  const [source, setSource] = useState<MediaAsset | null>(initialAsset ?? null),
    [size, setSize] = useState<[number, number] | null>(null);
  const [preset, setPreset] = useState<CompressionPreset>("balanced"),
    [busy, setBusy] = useState(""),
    [progress, setProgress] = useState(0);
  const [result, setResult] = useState<File | null>(null),
    [resultUrl, setResultUrl] = useState(""),
    [showResult, setShowResult] = useState(false);
  const [error, setError] = useState(""),
    [message, setMessage] = useState("");
  useEffect(() => {
    alive.current = true;
    const previous = document.activeElement as HTMLElement | null;
    dialog.current?.showModal();
    return () => {
      alive.current = false;
      loadVersion.current++;
      controller.current?.abort();
      if (ownedUrl.current) URL.revokeObjectURL(ownedUrl.current);
      if (previous?.isConnected) previous.focus();
    };
  }, []);
  useEffect(() => {
    if (!result) {
      setResultUrl("");
      return;
    }
    const url = URL.createObjectURL(result);
    setResultUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [result]);
  useEffect(() => {
    if (!busy) return;
    const leave = (e: BeforeUnloadEvent) => e.preventDefault();
    const ask = (e: Event) => {
      if (
        !e.defaultPrevented &&
        !confirm("Hay una compresión o guardado en curso. ¿Salir y cancelarlo?")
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
  useEffect(() => {
    const element = preview.current;
    if (!source || showResult || !element) return;
    const readSize = () => {
      if (
        element.readyState < 1 ||
        element.videoWidth < 2 ||
        element.videoHeight < 2
      )
        return;
      try {
        compressionPlan(
          element.videoWidth,
          element.videoHeight,
          source.duration,
          source.file.size,
          preset,
        );
        setSize([element.videoWidth, element.videoHeight]);
      } catch (e) {
        setError(
          e instanceof Error ? e.message : "No se pudo leer este video.",
        );
      }
    };
    element.addEventListener("loadedmetadata", readSize);
    element.addEventListener("loadeddata", readSize);
    // A library Blob may already have metadata before the modal's effects run.
    readSize();
    return () => {
      element.removeEventListener("loadedmetadata", readSize);
      element.removeEventListener("loadeddata", readSize);
    };
  }, [source, showResult, preset]);
  let plan: ReturnType<typeof compressionPlan> | null = null;
  if (source && size) {
    try {
      plan = compressionPlan(
        ...size,
        source.duration,
        source.file.size,
        preset,
      );
    } catch {
      /* metadata error is reported by the player */
    }
  }
  function replace(next: MediaAsset) {
    if (source?.id === next.id && source.url === next.url) return;
    preview.current?.pause();
    if (ownedUrl.current && ownedUrl.current !== next.url)
      URL.revokeObjectURL(ownedUrl.current);
    ownedUrl.current = assets.some((a) => a.url === next.url) ? "" : next.url;
    setSource(next);
    setSize(null);
    setResult(null);
    setShowResult(false);
    setError("");
    setMessage("");
  }
  async function load(file: File) {
    if (pending.current) return;
    pending.current = true;
    setBusy("loading");
    setError("");
    const version = ++loadVersion.current;
    try {
      if (!/^video\/(mp4|webm|quicktime)$/.test(file.type))
        throw new Error("Elige un video MP4, MOV o WebM.");
      const next = await importMedia(file);
      if (!alive.current || version !== loadVersion.current) {
        URL.revokeObjectURL(next.url);
        return;
      }
      if (next.duration < 0.2) {
        URL.revokeObjectURL(next.url);
        throw new Error("El video debe durar al menos 0,2 segundos.");
      }
      replace(next);
    } catch (e) {
      if (alive.current)
        setError(e instanceof Error ? e.message : "No se pudo abrir el video.");
    } finally {
      pending.current = false;
      if (alive.current) setBusy("");
    }
  }
  async function compress() {
    if (!source || !plan || pending.current) return;
    pending.current = true;
    setBusy("compressing");
    setProgress(0);
    setError("");
    setMessage("");
    preview.current?.pause();
    const abort = new AbortController();
    controller.current = abort;
    try {
      const { exportVideo } = await import("../../../lib/video-editor/export");
      const clip: Clip = {
        id: "compression",
        assetId: source.id,
        start: 0,
        end: source.duration,
        title: "",
        look: "original",
        volume: 1,
      };
      const blob = await exportVideo(
        [clip],
        [source],
        "16:9",
        false,
        abort.signal,
        (p) => {
          if (alive.current) setProgress(p);
        },
        "classic",
        plan.size,
        plan,
      );
      if (alive.current && !abort.signal.aborted) {
        setResult(
          new File(
            [blob],
            `${safeName(source.name.replace(/\.[^.]+$/, ""))}-comprimido.${blob.type.includes("mp4") ? "mp4" : "webm"}`,
            { type: blob.type.split(";")[0] },
          ),
        );
        setShowResult(true);
      }
    } catch (e) {
      if (alive.current) {
        if (abort.signal.aborted)
          setMessage("Compresión cancelada. El original sigue disponible.");
        else
          setError(
            e instanceof Error ? e.message : "No se pudo comprimir este video.",
          );
      }
    } finally {
      pending.current = false;
      controller.current = null;
      if (alive.current) setBusy("");
    }
  }
  async function save() {
    if (!result || pending.current) return;
    pending.current = true;
    setBusy("saving");
    setError("");
    setMessage("");
    try {
      const outcome = await saveVideoFile(result);
      if (alive.current)
        setMessage(
          outcome === "saved"
            ? "Video guardado en la ubicación elegida."
            : "Descarga iniciada. Tu video sigue disponible aquí.",
        );
    } catch (e) {
      if (alive.current) {
        if (e instanceof Error && e.name === "AbortError")
          setMessage("Guardado cancelado. El resultado sigue disponible.");
        else
          setError(
            "No se pudo guardar. Puedes descargar el resultado directamente o volver a intentarlo.",
          );
      }
    } finally {
      pending.current = false;
      if (alive.current) setBusy("");
    }
  }
  const reduction =
    source && result ? (1 - result.size / source.file.size) * 100 : null;
  const compatible =
    typeof MediaRecorder !== "undefined" &&
    typeof HTMLCanvasElement.prototype.captureStream === "function";
  return (
    <dialog
      ref={dialog}
      className="ve-dialog ve-compressor"
      aria-labelledby="compressor-title"
      onCancel={(e) => {
        e.preventDefault();
        if (busy !== "saving") onClose();
      }}
    >
      <header>
        <div className="ve-compressor-heading">
          <span className="ve-compressor-icon">
            <StudioIcon name="compress" size={26} />
          </span>
          <div>
            <span className="ve-kicker">MENOS PESO. MÁS POSIBILIDADES.</span>
            <h2 id="compressor-title">Comprimir video</h2>
          </div>
        </div>
        <button
          type="button"
          aria-label="Cerrar compresor"
          disabled={busy === "saving"}
          onClick={onClose}
        >
          <StudioIcon name="close" />
        </button>
      </header>
      <p>
        Listo para compartir, con el equilibrio que tú elijas. Tu archivo
        original se conserva.
      </p>
      <input
        ref={input}
        type="file"
        className="sr-only"
        aria-label="Archivo para comprimir"
        accept="video/mp4,video/webm,video/quicktime"
        disabled={!!busy}
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = "";
          if (file) void load(file);
        }}
      />
      <div className="ve-compressor-layout">
        <div className="ve-compressor-media">
          {source ? (
            <>
              <div className="ve-compressor-player">
                <video
                  key={source.id + (showResult ? "result" : "original")}
                  ref={preview}
                  src={showResult && resultUrl ? resultUrl : source.url}
                  controls
                  playsInline
                  preload="metadata"
                  onError={() =>
                    setError(
                      "No se puede reproducir este video. Prueba un MP4 con H.264.",
                    )
                  }
                />
              </div>
              <div className="ve-compressor-file">
                <strong title={source.name}>{source.name}</strong>
                <small>
                  {seconds(source.duration)}
                  {size ? ` · ${size[0]} × ${size[1]}` : ""}
                </small>
              </div>
              {result && (
                <div
                  className="ve-compressor-compare"
                  role="group"
                  aria-label="Vista previa del video"
                >
                  <button
                    type="button"
                    aria-pressed={!showResult}
                    disabled={!!busy}
                    onClick={() => setShowResult(false)}
                  >
                    Original
                  </button>
                  <button
                    type="button"
                    aria-pressed={showResult}
                    disabled={!!busy}
                    onClick={() => setShowResult(true)}
                  >
                    Comprimido
                  </button>
                </div>
              )}
            </>
          ) : (
            <div className="ve-compressor-empty">
              <StudioIcon name="media" size={52} />
              <h3>Tu video, más ligero</h3>
              <p>
                Elige un archivo o una grabación de tu biblioteca para empezar.
              </p>
              <button
                type="button"
                className="ve-primary"
                disabled={!!busy}
                onClick={() => input.current?.click()}
              >
                <StudioIcon name="upload" size={17} /> Elegir video
              </button>
            </div>
          )}
          <div className="ve-compressor-sources">
            {source && (
              <button
                type="button"
                disabled={!!busy}
                onClick={() => input.current?.click()}
              >
                <StudioIcon name="upload" size={16} /> Cambiar video
              </button>
            )}
            {assets.some((a) => a.kind === "video") && (
              <label>
                Desde tu biblioteca
                <select
                  aria-label="Video de la biblioteca para comprimir"
                  disabled={!!busy}
                  value={
                    assets.some((a) => a.id === source?.id) ? source!.id : ""
                  }
                  onChange={(e) => {
                    const next = assets.find((a) => a.id === e.target.value);
                    if (next) replace(next);
                  }}
                >
                  <option value="" disabled>
                    Elegir grabación o video…
                  </option>
                  {assets
                    .filter((a) => a.kind === "video")
                    .map((a) => (
                      <option value={a.id} key={a.id}>
                        {a.name}
                      </option>
                    ))}
                </select>
              </label>
            )}
          </div>
          <small className="ve-compressor-note">
            MP4, MOV o WebM · hasta 100 MB y 5 minutos
          </small>
        </div>
        <div className="ve-compressor-settings">
          <h3>¿Qué prefieres?</h3>
          <div
            className="ve-compressor-presets"
            role="group"
            aria-label="Calidad de compresión"
          >
            {(
              Object.entries(compressionPresets) as [
                CompressionPreset,
                (typeof compressionPresets)[CompressionPreset],
              ][]
            ).map(([key, p]) => (
              <button
                key={key}
                type="button"
                aria-pressed={preset === key}
                disabled={!!busy}
                onClick={() => {
                  setPreset(key);
                  setResult(null);
                  setShowResult(false);
                  setError("");
                  setMessage("");
                }}
              >
                <span>
                  <strong>{p.label}</strong>
                  <small>{p.detail}</small>
                </span>
                <span className="ve-compressor-radio" aria-hidden="true">
                  {preset === key && <StudioIcon name="check" size={14} />}
                </span>
              </button>
            ))}
          </div>
          <div className="ve-compressor-sizes">
            <div>
              <small>Original</small>
              <strong>{source ? videoBytes(source.file.size) : "—"}</strong>
            </div>
            <StudioIcon name="right" size={19} />
            <div>
              <small>{result ? "Resultado real" : "Tamaño estimado"}</small>
              <strong>
                {result
                  ? videoBytes(result.size)
                  : plan
                    ? `≈ ${videoBytes(plan.estimatedBytes)}`
                    : "—"}
              </strong>
            </div>
          </div>
          {reduction !== null && (
            <p
              className="ve-compressor-outcome"
              role="status"
              data-reduced={reduction > 0}
            >
              {reduction > 0
                ? `${reduction.toFixed(1)} % menos peso. Listo para descargar.`
                : "Este original ya es ligero: el resultado no es más pequeño. Prueba Más ligero o conserva el original."}
            </p>
          )}
          {plan && (
            <small className="ve-compressor-note">
              Salida {plan.size[0]} × {plan.size[1]} · conserva la proporción,
              sin ampliar.
            </small>
          )}
          {!result &&
            plan &&
            plan.estimatedBytes >= (source?.file.size ?? 0) && (
              <p>El original ya es muy ligero; podría no reducirse más.</p>
            )}
          <button
            type="button"
            className="ve-primary ve-compressor-start"
            disabled={!!busy || !plan || !compatible}
            onClick={() => void compress()}
          >
            <StudioIcon name="compress" size={18} />
            {busy === "compressing"
              ? "Comprimiendo…"
              : result
                ? "Comprimir de nuevo"
                : "Comprimir video"}
          </button>
          {result && (
            <>
              <button
                type="button"
                className="ve-primary ve-compressor-start"
                disabled={!!busy}
                onClick={() => void save()}
              >
                <StudioIcon name="download" size={18} /> Guardar video
                comprimido
              </button>
              <button
                type="button"
                disabled={!!busy}
                onClick={() => download(result, result.name)}
              >
                Descargar resultado directamente
              </button>
            </>
          )}
          {!compatible && (
            <p role="alert">
              Este navegador no permite comprimir videos. Usa Chrome, Edge o una
              versión compatible actualizada.
            </p>
          )}
          <small className="ve-compressor-note">
            Procesamiento local en tiempo real: puede tardar lo que dura el
            video. Mantén esta ventana visible. El tamaño y formato final
            dependen del navegador.
          </small>
          {result && (
            <small className="ve-compressor-note">
              {result.type.includes("mp4") ? "Archivo MP4" : "Archivo WebM"} ·{" "}
              {canChooseSaveLocation()
                ? "Puedes elegir carpeta al guardar."
                : "La carpeta de descarga depende del navegador."}
            </small>
          )}
        </div>
      </div>
      {busy && (
        <div className="ve-compressor-progress" role="status">
          <span>
            {busy === "compressing"
              ? `Comprimiendo · ${progress} %`
              : busy === "saving"
                ? "Guardando video…"
                : "Abriendo video…"}
          </span>
          {busy === "compressing" && (
            <>
              <progress
                value={progress}
                max={100}
                aria-label="Progreso de compresión"
              />
              <button type="button" onClick={() => controller.current?.abort()}>
                Cancelar compresión
              </button>
            </>
          )}
        </div>
      )}
      {error && (
        <p className="ve-compressor-error" role="alert">
          {error}
        </p>
      )}
      {message && <p role="status">{message}</p>}
      <footer>
        <small>
          <StudioIcon name="check" size={14} /> Solo en tu dispositivo · sin
          subir archivos
        </small>
        <button type="button" disabled={busy === "saving"} onClick={onClose}>
          Cerrar
        </button>
      </footer>
    </dialog>
  );
}
