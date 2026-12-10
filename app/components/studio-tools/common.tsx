"use client";
import { useEffect, useRef, useState } from "react";
import { download } from "../../../lib/video-editor/media";
import { videoBytes } from "../../../lib/video-editor/compression";
import { StudioIcon } from "../video-editor/icons";
export type BusyHandler = (label: string) => void;
export function useToolJob(onBusy: BusyHandler) {
  const [busy, setBusy] = useState(""),
    [progress, setProgress] = useState(0),
    [error, setError] = useState(""),
    [message, setMessage] = useState(""),
    [result, setResult] = useState<File | null>(null);
  const alive = useRef(true),
    pending = useRef(false),
    abort = useRef<AbortController | null>(null);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      abort.current?.abort();
      onBusy("");
    };
  }, [onBusy]);
  async function run<T>(
    label: string,
    work: (
      signal: AbortSignal,
      report: (label: string, n: number) => void,
    ) => Promise<T>,
    done: (value: T) => void,
  ) {
    if (pending.current) return;
    pending.current = true;
    setBusy(label);
    onBusy(label);
    setProgress(0);
    setError("");
    setMessage("");
    const controller = new AbortController();
    abort.current = controller;
    try {
      const value = await work(controller.signal, (text, n) => {
        if (alive.current && !controller.signal.aborted) {
          setBusy(text);
          onBusy(text);
          setProgress(n);
        }
      });
      if (alive.current && !controller.signal.aborted) done(value);
    } catch (e) {
      if (alive.current) {
        if (
          controller.signal.aborted ||
          (e instanceof Error && e.name === "AbortError")
        )
          setMessage("Operación cancelada. El original se conserva.");
        else
          setError(
            e instanceof Error
              ? e.message
              : "No se pudo completar la operación.",
          );
      }
    } finally {
      pending.current = false;
      abort.current = null;
      if (alive.current) {
        setBusy("");
        onBusy("");
      }
    }
  }
  return {
    busy,
    progress,
    error,
    message,
    result,
    setResult,
    setError,
    setMessage,
    run,
    cancel: () => abort.current?.abort(),
  };
}
export type ToolJob = ReturnType<typeof useToolJob>;
export function JobStatus({ job }: { job: ToolJob }) {
  return (
    <>
      {job.busy && (
        <div className="st-job" role="status">
          <span className="ve-spinner" />
          <span>{job.busy}</span>
          {job.progress > 0 && (
            <progress
              value={job.progress}
              max={100}
              aria-label="Progreso de conversión"
            />
          )}
          {!job.busy.startsWith("Guardando") && (
            <button type="button" onClick={job.cancel}>
              Cancelar
            </button>
          )}
        </div>
      )}
      {job.error && (
        <p className="st-error" role="alert">
          {job.error}
        </p>
      )}
      {job.message && <p role="status">{job.message}</p>}
    </>
  );
}
export function ToolResult({ job }: { job: ToolJob }) {
  const file = job.result;
  if (!file) return null;
  const save = () =>
    void job.run(
      "Guardando archivo…",
      async () => {
        const picker = (
          window as unknown as {
            showSaveFilePicker?: (options: unknown) => Promise<{
              createWritable: () => Promise<{
                write: (file: File) => Promise<void>;
                close: () => Promise<void>;
                abort: () => Promise<void>;
              }>;
            }>;
          }
        ).showSaveFilePicker;
        if (!picker) {
          download(file, file.name);
          return "Descarga iniciada.";
        }
        const extension = "." + file.name.split(".").pop();
        const handle = await picker.call(window, {
          suggestedName: file.name,
          types: [
            {
              description: "Archivo convertido",
              accept: {
                [file.type || "application/octet-stream"]: [extension],
              },
            },
          ],
        });
        const stream = await handle.createWritable();
        try {
          await stream.write(file);
          await stream.close();
        } catch (e) {
          await stream.abort().catch(() => {});
          throw e;
        }
        return "Archivo guardado en la ubicación elegida.";
      },
      job.setMessage,
    );
  return (
    <section className="st-result" aria-label="Archivo convertido">
      <span className="st-success">
        <StudioIcon name="check" />
      </span>
      <div>
        <strong>{file.name}</strong>
        <small>{videoBytes(file.size)} · resultado listo</small>
      </div>
      <button
        type="button"
        className="ve-primary"
        disabled={!!job.busy}
        onClick={save}
      >
        <StudioIcon name="save" size={17} /> Guardar archivo
      </button>
      <button
        type="button"
        disabled={!!job.busy}
        onClick={() => download(file, file.name)}
      >
        Descargar directamente
      </button>
    </section>
  );
}
export function SourceFile({
  accept,
  label,
  onFiles,
  multiple = false,
  disabled = false,
}: {
  accept: string;
  label: string;
  onFiles: (files: File[]) => void;
  multiple?: boolean;
  disabled?: boolean;
}) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <>
      <input
        hidden
        ref={input}
        type="file"
        accept={accept}
        multiple={multiple}
        aria-label={label}
        disabled={disabled}
        onChange={(e) => {
          const files = Array.from(e.target.files ?? []);
          e.target.value = "";
          if (files.length) onFiles(files);
        }}
      />
      <button
        type="button"
        disabled={disabled}
        onClick={() => input.current?.click()}
      >
        <StudioIcon name="upload" size={17} /> {label}
      </button>
    </>
  );
}
