"use client";
import { useEffect, useRef, useState } from "react";
import {
  MAX_DOCUMENT_BYTES,
  validateFile,
} from "../../../lib/studio-tools/model";
import { safeName } from "../../../lib/video-editor/model";
import {
  useToolJob,
  JobStatus,
  ToolResult,
  SourceFile,
  type BusyHandler,
} from "./common";
type Action = "extract" | "merge" | "rotate" | "note";
export function PdfTools({ onBusy }: { onBusy: BusyHandler }) {
  const job = useToolJob(onBusy),
    [files, setFiles] = useState<File[]>([]),
    [count, setCount] = useState(0),
    [page, setPage] = useState(1),
    [range, setRange] = useState(""),
    [action, setAction] = useState<Action>("extract"),
    [rotation, setRotation] = useState(90),
    [note, setNote] = useState("");
  const [position, setPosition] = useState<{
      x: number;
      y: number;
      px: number;
      py: number;
    } | null>(null),
    canvas = useRef<HTMLCanvasElement>(null),
    point = useRef<((x: number, y: number) => [number, number]) | null>(null);
  const choose = (next: File[]) =>
    void job.run(
      "Leyendo PDF…",
      async () => {
        if (
          next.length > 10 ||
          next.reduce((s, f) => s + f.size, 0) > 40 * 1048576
        )
          throw new Error("Usa hasta 10 PDF y 40 MB en total.");
        next.forEach((f) => validateFile(f, MAX_DOCUMENT_BYTES));
        const { inspectPdf } =
          await import("../../../lib/studio-tools/documents");
        return inspectPdf(next[0]);
      },
      (n) => {
        setFiles(next);
        setPage(1);
        setCount(n);
        setRange("");
        setPosition(null);
        job.setResult(null);
      },
    );
  useEffect(() => {
    point.current = null;
    setPosition(null);
    if (!files[0] || !canvas.current) return;
    void job.run(
      "Preparando vista de la página…",
      async (signal) => {
        const { renderPdfPage } =
          await import("../../../lib/studio-tools/documents");
        return renderPdfPage(files[0], page, canvas.current!, signal);
      },
      (preview) => {
        point.current = preview.point;
        setCount(preview.count);
        const [x, y] = preview.point(0.1, 0.2);
        setPosition({ x, y, px: 0.1, py: 0.2 });
      },
    );
  }, [files, page]);
  const modify = () =>
    void job.run(
      "Creando nueva versión del PDF…",
      async (signal) => {
        const { modifyPdf } =
          await import("../../../lib/studio-tools/documents");
        return modifyPdf(
          files,
          action,
          range,
          rotation,
          position
            ? { text: note, page, x: position.x, y: position.y }
            : undefined,
          signal,
        );
      },
      job.setResult,
    );
  const png = () =>
    void job.run(
      "Exportando página como imagen…",
      async () => {
        const { canvasBlob } = await import("../../../lib/studio-tools/images");
        return new File(
          [await canvasBlob(canvas.current!)],
          `${safeName(files[0].name.replace(/\.pdf$/i, ""))}-pagina-${page}.png`,
          { type: "image/png" },
        );
      },
      job.setResult,
    );
  function move(index: number, delta: number) {
    const next = [...files],
      other = index + delta;
    if (other < 0 || other >= next.length) return;
    [next[index], next[other]] = [next[other], next[index]];
    setPage(1);
    setFiles(next);
    job.setResult(null);
  }
  return (
    <div className="st-pane">
      <h3>Trabaja con tus PDF</h3>
      <p>
        Conserva las páginas originales: une archivos, extrae o reordena
        páginas, gíralas, añade notas o exporta una página a PNG.
      </p>
      <SourceFile
        label="Elegir PDF"
        accept="application/pdf,.pdf"
        multiple
        disabled={!!job.busy}
        onFiles={choose}
      />
      {!!files.length && (
        <>
          <div className="st-pdf-list" aria-label="Orden de los PDF">
            {files.map((f, i) => (
              <div key={i + f.name}>
                <span>
                  {i + 1}. {f.name}
                </span>
                {files.length > 1 && (
                  <>
                    <button
                      type="button"
                      aria-label={`Subir PDF ${i + 1}`}
                      disabled={!!job.busy || i === 0}
                      onClick={() => move(i, -1)}
                    >
                      ↑
                    </button>
                    <button
                      type="button"
                      aria-label={`Bajar PDF ${i + 1}`}
                      disabled={!!job.busy || i === files.length - 1}
                      onClick={() => move(i, 1)}
                    >
                      ↓
                    </button>
                  </>
                )}
              </div>
            ))}
          </div>
          <div className="st-pdf-layout">
            <div>
              <div
                className="st-pdf-preview"
                aria-label="Vista previa del PDF original"
              >
                <canvas
                  ref={canvas}
                  aria-label="Página del PDF"
                  onClick={(e) => {
                    if (action !== "note" || job.busy || !point.current) return;
                    const r = e.currentTarget.getBoundingClientRect(),
                      px = (e.clientX - r.left) / r.width,
                      py = (e.clientY - r.top) / r.height;
                    const [x, y] = point.current(px, py);
                    setPosition({ x, y, px, py });
                    job.setResult(null);
                  }}
                />
                {action === "note" && position && (
                  <span
                    className="st-pdf-note"
                    style={{
                      left: `${position.px * 100}%`,
                      top: `${position.py * 100}%`,
                    }}
                  >
                    {note || "Tu texto aquí"}
                  </span>
                )}
              </div>
              <div className="st-page-nav">
                <button
                  type="button"
                  aria-label="Página anterior del PDF"
                  disabled={!!job.busy || page <= 1}
                  onClick={() => setPage((p) => p - 1)}
                >
                  ←
                </button>
                <span>
                  Página {page} de {count}
                </span>
                <button
                  type="button"
                  aria-label="Página siguiente del PDF"
                  disabled={!!job.busy || page >= count}
                  onClick={() => setPage((p) => p + 1)}
                >
                  →
                </button>
              </div>
              <small className="st-note">
                Vista del primer PDF original. El resultado se guarda como otro
                archivo.
              </small>
            </div>
            <div className="st-pdf-options">
              <label>
                Herramienta PDF
                <select
                  aria-label="Herramienta PDF"
                  disabled={!!job.busy}
                  value={action}
                  onChange={(e) => {
                    setAction(e.target.value as Action);
                    job.setResult(null);
                  }}
                >
                  <option value="extract">Extraer / reordenar páginas</option>
                  <option value="merge">Unir PDF en el orden indicado</option>
                  <option value="rotate">Girar páginas</option>
                  <option value="note">Añadir texto / nota</option>
                </select>
              </label>
              {(action === "extract" || action === "rotate") && (
                <label>
                  Páginas (vacío = todas)
                  <input
                    aria-label="Páginas del PDF"
                    maxLength={1000}
                    value={range}
                    disabled={!!job.busy}
                    placeholder="Ej. 1-3, 5, 4"
                    onChange={(e) => {
                      setRange(e.target.value);
                      job.setResult(null);
                    }}
                  />
                </label>
              )}
              {action === "rotate" && (
                <label>
                  Girar a la derecha
                  <select
                    aria-label="Giro de páginas"
                    disabled={!!job.busy}
                    value={rotation}
                    onChange={(e) => {
                      setRotation(Number(e.target.value));
                      job.setResult(null);
                    }}
                  >
                    <option value={90}>90°</option>
                    <option value={180}>180°</option>
                    <option value={270}>270°</option>
                  </select>
                </label>
              )}
              {action === "note" && (
                <>
                  <label>
                    Texto que vas a añadir
                    <textarea
                      aria-label="Nota para el PDF"
                      maxLength={300}
                      rows={4}
                      value={note}
                      disabled={!!job.busy}
                      onChange={(e) => {
                        setNote(e.target.value);
                        job.setResult(null);
                      }}
                    />
                  </label>
                  <p className="st-note">
                    Haz clic sobre la página {page} para colocar el texto. Se
                    añade una nota; no sustituye el texto original. Para cambiar
                    su contenido, usa Documentos y reconstruye una versión
                    editable.
                  </p>
                </>
              )}
              <button
                type="button"
                className="ve-primary"
                disabled={
                  !!job.busy ||
                  !point.current ||
                  (action === "note" && (!note.trim() || !position))
                }
                onClick={modify}
              >
                Crear PDF editado
              </button>
              <button
                type="button"
                disabled={!!job.busy || !point.current}
                onClick={png}
              >
                Página actual a PNG
              </button>
              <p className="st-note">
                Hasta 100 páginas de resultado. Los formularios interactivos y
                firmas digitales no conservan su validez al modificar un PDF.
              </p>
            </div>
          </div>
        </>
      )}
      <JobStatus job={job} />
      <ToolResult job={job} />
    </div>
  );
}
