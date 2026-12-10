"use client";
import { useState } from "react";
import { MAX_TEXT } from "../../../lib/studio-tools/model";
import { safeName } from "../../../lib/video-editor/model";
import {
  useToolJob,
  JobStatus,
  ToolResult,
  SourceFile,
  type BusyHandler,
} from "./common";
export function DocumentTools({ onBusy }: { onBusy: BusyHandler }) {
  const job = useToolJob(onBusy),
    [text, setText] = useState(""),
    [name, setName] = useState("Mi documento"),
    [source, setSource] = useState("");
  const read = (file: File) =>
    void job.run(
      "Recuperando texto…",
      async (signal) => {
        const { extractText } =
          await import("../../../lib/studio-tools/documents");
        return extractText(file, signal);
      },
      (value) => {
        setText(value);
        setName(file.name.replace(/\.[^.]+$/, ""));
        setSource(file.name);
        job.setResult(null);
      },
    );
  const exportDoc = (format: "pdf" | "docx" | "txt") =>
    void job.run(
      "Creando documento…",
      async (signal) => {
        if (format === "txt")
          return new File([text], safeName(name) + ".txt", {
            type: "text/plain",
          });
        const m = await import("../../../lib/studio-tools/documents");
        return format === "pdf"
          ? m.textPdf(text, name, signal)
          : m.textDocx(text, name, signal);
      },
      job.setResult,
    );
  return (
    <div className="st-pane">
      <h3>Documentos editables</h3>
      <p>
        Abre un Word DOCX, un PDF con texto o un TXT. Revisa y edita el
        contenido, y crea una versión nueva en Word, PDF o texto.
      </p>
      <SourceFile
        accept=".docx,.pdf,.txt"
        label="Abrir documento"
        disabled={!!job.busy}
        onFiles={(f) => read(f[0])}
      />
      {source && <small className="st-note">Origen: {source}</small>}
      <p className="st-notice">
        Esta herramienta reconstruye el texto: no conserva el diseño original,
        tablas, imágenes ni firmas. Para unir, girar o añadir notas conservando
        las páginas, usa PDF. Los escaneados necesitan OCR; aquí no se reconoce
        texto de imágenes.
      </p>
      <label>
        Nombre del documento
        <input
          aria-label="Nombre del documento"
          maxLength={80}
          value={name}
          disabled={!!job.busy}
          onChange={(e) => {
            setName(e.target.value);
            job.setResult(null);
          }}
        />
      </label>
      <label>
        Texto editable
        <textarea
          aria-label="Texto editable del documento"
          rows={12}
          value={text}
          maxLength={MAX_TEXT}
          disabled={!!job.busy}
          onChange={(e) => {
            setText(e.target.value);
            job.setResult(null);
          }}
          placeholder="También puedes escribir o pegar texto para crear un documento…"
        />
      </label>
      <small className="st-note">
        {text.length.toLocaleString("es")} / 100.000 caracteres · archivos de
        hasta 20 MB · PDF hasta 100 páginas
      </small>
      <div className="st-actions">
        <button
          type="button"
          className="ve-primary"
          disabled={!text.trim() || !!job.busy}
          onClick={() => exportDoc("pdf")}
        >
          Crear PDF
        </button>
        <button
          type="button"
          disabled={!text.trim() || !!job.busy}
          onClick={() => exportDoc("docx")}
        >
          Crear Word editable
        </button>
        <button
          type="button"
          disabled={!text.trim() || !!job.busy}
          onClick={() => exportDoc("txt")}
        >
          Descargar texto
        </button>
      </div>
      <JobStatus job={job} />
      <ToolResult job={job} />
    </div>
  );
}
