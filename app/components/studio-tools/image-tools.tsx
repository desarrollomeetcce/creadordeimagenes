"use client";
import { useState } from "react";
import { validateFile } from "../../../lib/studio-tools/model";
import {
  useToolJob,
  JobStatus,
  ToolResult,
  SourceFile,
  type BusyHandler,
} from "./common";
export function ImageTools({ onBusy }: { onBusy: BusyHandler }) {
  const job = useToolJob(onBusy),
    [files, setFiles] = useState<File[]>([]),
    [format, setFormat] = useState<"jpeg" | "png" | "webp">("jpeg"),
    [side, setSide] = useState(1920),
    [quality, setQuality] = useState(0.85);
  const choose = (next: File[]) => {
    try {
      if (
        next.length > 30 ||
        next.reduce((s, f) => s + f.size, 0) > 40 * 1048576
      )
        throw new Error("Usa hasta 30 imágenes y 40 MB en total.");
      next.forEach((f) => {
        validateFile(f);
        if (!/^image\/(jpeg|png|webp)$/.test(f.type))
          throw new Error("Elige JPG, PNG o WebP.");
      });
      setFiles(next);
      job.setResult(null);
      job.setError("");
    } catch (e) {
      job.setError((e as Error).message);
    }
  };
  const convert = (pdf = false) =>
    void job.run(
      pdf ? "Creando PDF de imágenes…" : "Convirtiendo imagen…",
      async (signal) => {
        const m = await import("../../../lib/studio-tools/images");
        return pdf
          ? m.imagesPdf(files, signal)
          : m.imageConvert(files[0], format, side, quality, signal);
      },
      job.setResult,
    );
  return (
    <div className="st-pane">
      <h3>Imágenes listas para usar</h3>
      <p>
        Convierte JPG, PNG y WebP; reduce dimensiones conservando la proporción
        o reúne varias imágenes en un PDF.
      </p>
      <SourceFile
        label="Elegir imágenes"
        accept="image/jpeg,image/png,image/webp"
        multiple
        disabled={!!job.busy}
        onFiles={choose}
      />
      {!!files.length && (
        <div className="st-file">
          <strong>
            {files.length === 1
              ? files[0].name
              : `${files.length} imágenes en orden de selección`}
          </strong>
          <small>{files.map((f) => f.name).join(" · ")}</small>
        </div>
      )}
      <div className="st-fields">
        <label>
          Formato de imagen
          <select
            aria-label="Formato de imagen"
            disabled={!!job.busy}
            value={format}
            onChange={(e) => {
              setFormat(e.target.value as typeof format);
              job.setResult(null);
            }}
          >
            <option value="jpeg">JPG · fondo blanco</option>
            <option value="png">PNG · conserva transparencia</option>
            <option value="webp">WebP · ligero</option>
          </select>
        </label>
        <label>
          Lado más largo
          <select
            aria-label="Tamaño de imagen"
            value={side}
            disabled={!!job.busy}
            onChange={(e) => {
              setSide(Number(e.target.value));
              job.setResult(null);
            }}
          >
            {[640, 1280, 1920, 4096].map((n) => (
              <option key={n} value={n}>
                Hasta {n} px
              </option>
            ))}
          </select>
        </label>
        {format !== "png" && (
          <label>
            Calidad
            <select
              aria-label="Calidad de imagen"
              value={quality}
              disabled={!!job.busy}
              onChange={(e) => {
                setQuality(Number(e.target.value));
                job.setResult(null);
              }}
            >
              <option value={0.65}>65 % · más ligero</option>
              <option value={0.85}>85 % · equilibrado</option>
              <option value={1}>100 % · alta</option>
            </select>
          </label>
        )}
      </div>
      <p className="st-note">
        Convertir imagen usa el primer archivo; crear PDF usa todas en el orden
        indicado. Sin ampliar dimensiones ni subir archivos. JPG elimina la
        transparencia con fondo blanco. Máximo 20 MB / 40 megapíxeles por
        imagen; conjunto hasta 40 MB.
      </p>
      <div className="st-actions">
        <button
          type="button"
          className="ve-primary"
          disabled={!files.length || !!job.busy}
          onClick={() => convert()}
        >
          Convertir imagen
        </button>
        <button
          type="button"
          disabled={!files.length || !!job.busy}
          onClick={() => convert(true)}
        >
          Imágenes a PDF
        </button>
      </div>
      <JobStatus job={job} />
      <ToolResult job={job} />
    </div>
  );
}
