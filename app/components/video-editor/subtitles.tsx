"use client";
import { useEffect, useRef, useState } from "react";
import type { Cue, MediaAsset } from "../../../lib/video-editor/model";
import { parseSubtitleFile } from "../../../lib/video-editor/captions";
import { StudioIcon } from "./icons";
export function SubtitleTools({
  asset,
  start,
  end,
  onChange,
  onError,
}: {
  asset?: MediaAsset;
  start: number;
  end: number;
  onChange: (id: string, cues: Cue[]) => void;
  onError: (message: string) => void;
}) {
  const input = useRef<HTMLInputElement>(null),
    alive = useRef(true),
    [importing, setImporting] = useState(false),
    pending = useRef(false);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  async function read(file: File) {
    if (!asset || pending.current) return;
    pending.current = true;
    setImporting(true);
    try {
      if (!/\.(srt|vtt)$/i.test(file.name) || file.size > 262144)
        throw new Error("Selecciona un archivo SRT o VTT de hasta 256 KB.");
      const cues = parseSubtitleFile(await file.text(), asset.duration);
      if (!alive.current) return;
      if (
        asset.cues.length &&
        !confirm(
          "¿Reemplazar los subtítulos de este video por el archivo importado?",
        )
      )
        return;
      onChange(asset.id, cues);
    } catch (e) {
      if (alive.current)
        onError(
          e instanceof Error
            ? e.message
            : "No se pudieron importar los subtítulos.",
        );
    } finally {
      pending.current = false;
      if (alive.current) setImporting(false);
    }
  }
  function edit(index: number, patch: Partial<Cue>) {
    if (asset)
      onChange(
        asset.id,
        asset.cues.map((c, i) => (i === index ? { ...c, ...patch } : c)),
      );
  }
  return (
    <div className="ve-subtitle-tools">
      <div className="ve-subtitle-actions">
        <button
          type="button"
          disabled={!asset || asset.kind !== "video" || importing}
          onClick={() => input.current?.click()}
        >
          <StudioIcon name="upload" size={16} />
          {importing ? "Importando…" : "Importar SRT / VTT"}
        </button>
        <button
          type="button"
          disabled={!asset || importing || asset.cues.length >= 1000}
          onClick={() => {
            if (asset) {
              const first = Math.max(0, Math.min(start, asset.duration - 0.05)),
                last = Math.min(
                  asset.duration,
                  Math.max(first + 0.05, Math.min(end, first + 2)),
                );
              onChange(asset.id, [
                ...asset.cues,
                { start: first, end: last, text: "" },
              ]);
            }
          }}
        >
          <StudioIcon name="plus" size={16} />
          Añadir subtítulo
        </button>
      </div>
      <input
        ref={input}
        type="file"
        className="sr-only ve-subtitle-file"
        aria-label="Importar archivo de subtítulos"
        tabIndex={-1}
        accept=".srt,.vtt"
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = "";
          if (file) void read(file);
        }}
      />
      <p className="ve-hint">
        Puedes escribirlos a mano o importar un archivo, sin usar IA. Los
        tiempos corresponden al video original.
      </p>
      <div className="ve-cues">
        {asset?.cues.map((cue, i) => (
          <section
            className="ve-cue"
            key={`${asset.id}:${i}`}
            aria-label={`Subtítulo ${i + 1}`}
          >
            <div className="ve-cue-heading">
              <span>SUBTÍTULO {String(i + 1).padStart(2, "0")}</span>
              <button
                type="button"
                aria-label={`Eliminar subtítulo ${i + 1}`}
                onClick={() =>
                  onChange(
                    asset.id,
                    asset.cues.filter((_, n) => n !== i),
                  )
                }
              >
                <StudioIcon name="close" size={14} />
              </button>
            </div>
            <div className="ve-subtitle-times">
              <label>
                Desde (s)
                <input
                  key={`start:${cue.start}`}
                  type="number"
                  required
                  min={0}
                  max={Math.max(0, cue.end - 0.001)}
                  step="any"
                  defaultValue={cue.start}
                  aria-label={`Inicio del subtítulo ${i + 1}`}
                  onBlur={(e) => {
                    if (e.currentTarget.checkValidity())
                      edit(i, { start: Number(e.currentTarget.value) });
                  }}
                />
              </label>
              <label>
                Hasta (s)
                <input
                  key={`end:${cue.end}`}
                  type="number"
                  required
                  min={cue.start + 0.001}
                  max={asset.duration}
                  step="any"
                  defaultValue={cue.end}
                  aria-label={`Final del subtítulo ${i + 1}`}
                  onBlur={(e) => {
                    if (e.currentTarget.checkValidity())
                      edit(i, { end: Number(e.currentTarget.value) });
                  }}
                />
              </label>
            </div>
            <textarea
              maxLength={500}
              rows={2}
              aria-label={`Texto del subtítulo ${i + 1}`}
              placeholder="Escribe lo que quieres mostrar…"
              value={cue.text}
              onChange={(e) => edit(i, { text: e.target.value })}
            />
          </section>
        ))}
      </div>
    </div>
  );
}
