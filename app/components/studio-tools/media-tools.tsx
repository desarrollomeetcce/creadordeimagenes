"use client";
import { useState } from "react";
import {
  audioFormats,
  videoFormats,
  type MediaFormat,
  validateFile,
  MAX_MEDIA_BYTES,
} from "../../../lib/studio-tools/model";
import { videoBytes } from "../../../lib/video-editor/compression";
import type { MediaAsset } from "../../../lib/video-editor/model";
import {
  useToolJob,
  JobStatus,
  ToolResult,
  SourceFile,
  type BusyHandler,
} from "./common";
export function MediaTools({
  kind,
  assets,
  onBusy,
}: {
  kind: "audio" | "video";
  assets: MediaAsset[];
  onBusy: BusyHandler;
}) {
  const job = useToolJob(onBusy),
    [file, setFile] = useState<File | null>(null),
    [format, setFormat] = useState<MediaFormat>(
      kind === "audio" ? "mp3" : "mp4",
    ),
    [bitrate, setBitrate] = useState<64 | 128 | 192>(128);
  const formats = kind === "audio" ? audioFormats : videoFormats;
  const choose = (next: File) => {
    try {
      validateFile(next, MAX_MEDIA_BYTES);
      setFile(next);
      job.setResult(null);
      job.setError("");
      job.setMessage("");
    } catch (e) {
      job.setError((e as Error).message);
    }
  };
  const convert = () =>
    void job.run(
      "Preparando conversión…",
      async (signal, report) => {
        const { convertMedia } =
          await import("../../../lib/studio-tools/media");
        return convertMedia(file!, format, bitrate, signal, report);
      },
      job.setResult,
    );
  return (
    <div className="st-pane">
      <h3>
        {kind === "audio"
          ? "Audio a tu medida"
          : "Video en el formato que necesitas"}
      </h3>
      <p>
        {kind === "audio"
          ? "Convierte OGG/Opus de WhatsApp a MP3, cambia el formato de un audio o extrae el sonido de un video."
          : "Crea un MP4, MOV o WebM real. Conserva la proporción y el audio, con salida de hasta 1280 píxeles sin ampliar el original."}
      </p>
      <div className="st-source">
        <SourceFile
          label={kind === "audio" ? "Elegir audio o video" : "Elegir video"}
          accept=".mp3,.ogg,.oga,.opus,.m4a,.aac,.wav,.flac,.mp4,.mov,.webm,.mkv,.avi,.m4v,.ogv"
          disabled={!!job.busy}
          onFiles={(f) => choose(f[0])}
        />
        {assets.some((a) => a.kind === "video") && (
          <label>
            O desde la biblioteca
            <select
              aria-label="Archivo de la biblioteca"
              disabled={!!job.busy}
              value=""
              onChange={(e) => {
                const a = assets.find((a) => a.id === e.target.value);
                if (a) choose(a.file);
              }}
            >
              <option value="">Elegir video o grabación…</option>
              {assets
                .filter((a) => a.kind === "video")
                .map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name}
                  </option>
                ))}
            </select>
          </label>
        )}
      </div>
      {file && (
        <div className="st-file">
          <strong>{file.name}</strong>
          <small>{videoBytes(file.size)} · original sin cambios</small>
        </div>
      )}
      <div className="st-fields">
        <label>
          Formato de salida
          <select
            aria-label="Formato de salida"
            value={format}
            disabled={!!job.busy}
            onChange={(e) => {
              setFormat(e.target.value as MediaFormat);
              job.setResult(null);
            }}
          >
            {Object.entries(formats).map(([value, v]) => (
              <option key={value} value={value}>
                {v.label}
              </option>
            ))}
          </select>
        </label>
        {kind === "audio" && !["wav", "flac"].includes(format) && (
          <label>
            Calidad del audio
            <select
              aria-label="Calidad del audio convertido"
              value={bitrate}
              disabled={!!job.busy}
              onChange={(e) => {
                setBitrate(Number(e.target.value) as 64 | 128 | 192);
                job.setResult(null);
              }}
            >
              <option value={64}>64 kbps · voz / ligero</option>
              <option value={128}>128 kbps · equilibrado</option>
              <option value={192}>192 kbps · más detalle</option>
            </select>
          </label>
        )}
      </div>
      <p className="st-note">
        Hasta 100 MB y 10 minutos. El motor local se descarga al convertir (unos
        32 MB la primera vez); su preparación puede tardar. Mantén la ventana
        abierta. Convertir a WAV/FLAC no recupera calidad perdida y puede
        aumentar el peso.
      </p>
      <button
        type="button"
        className="ve-primary"
        disabled={!file || !!job.busy}
        onClick={convert}
      >
        Convertir {kind === "audio" ? "audio" : "video"}
      </button>
      <JobStatus job={job} />
      <ToolResult job={job} />
    </div>
  );
}
