"use client";
import { useEffect, useRef, useState } from "react";
import { StudioIcon } from "./icons";

export function RecordingControls({
  started = true,
  paused,
  finishing,
  elapsed,
  floating,
  canFloat,
  note,
  onPause,
  onStop,
  onFloat,
  onStart,
  onSelect,
}: {
  started?: boolean;
  paused: boolean;
  finishing: boolean;
  elapsed: number;
  floating: boolean;
  canFloat: boolean;
  note: string;
  onPause: () => void;
  onStop: () => void;
  onFloat: () => void;
  onStart: () => void;
  onSelect: () => void;
}) {
  const bar = useRef<HTMLDivElement>(null);
  const pauseButton = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    pauseButton.current?.focus();
  }, []);
  const [position, setPosition] = useState<{ x: number; y: number } | null>(
    null,
  );
  const drag = useRef<{
    x: number;
    y: number;
    left: number;
    top: number;
  } | null>(null);
  const clamp = (x: number, y: number) => {
    const el = bar.current,
      win = el?.ownerDocument.defaultView;
    return {
      x: Math.max(
        8,
        Math.min(x, (win?.innerWidth ?? 400) - (el?.offsetWidth ?? 320) - 8),
      ),
      y: Math.max(
        8,
        Math.min(y, (win?.innerHeight ?? 200) - (el?.offsetHeight ?? 100) - 8),
      ),
    };
  };
  useEffect(() => {
    const win = bar.current?.ownerDocument.defaultView;
    const resize = () => setPosition((p) => (p ? clamp(p.x, p.y) : null));
    win?.addEventListener("resize", resize);
    return () => win?.removeEventListener("resize", resize);
  }, []);
  const seconds = Math.floor(elapsed);
  return (
    <div
      ref={bar}
      className="ve-recorder-bar"
      data-floating={floating}
      data-paused={paused}
      data-started={started}
      style={
        position && !floating
          ? { left: position.x, top: position.y, right: "auto", bottom: "auto" }
          : undefined
      }
      role="region"
      aria-label="Controles de grabación"
    >
      <div className="ve-recorder-heading">
        {!floating && (
          <button
            type="button"
            className="ve-recorder-grip"
            aria-label="Mover controles de grabación"
            title="Arrastra para mover · Alt + flechas"
            onKeyDown={(e) => {
              if (
                !e.altKey ||
                !["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(
                  e.key,
                )
              )
                return;
              e.preventDefault();
              const r = bar.current!.getBoundingClientRect();
              setPosition(
                clamp(
                  r.left +
                    (e.key === "ArrowRight"
                      ? 20
                      : e.key === "ArrowLeft"
                        ? -20
                        : 0),
                  r.top +
                    (e.key === "ArrowDown"
                      ? 20
                      : e.key === "ArrowUp"
                        ? -20
                        : 0),
                ),
              );
            }}
            onPointerDown={(e) => {
              if (e.button !== 0) return;
              const r = bar.current!.getBoundingClientRect();
              drag.current = {
                x: e.clientX,
                y: e.clientY,
                left: r.left,
                top: r.top,
              };
              e.currentTarget.setPointerCapture(e.pointerId);
            }}
            onPointerMove={(e) => {
              const from = drag.current;
              if (from)
                setPosition(
                  clamp(
                    from.left + e.clientX - from.x,
                    from.top + e.clientY - from.y,
                  ),
                );
            }}
            onPointerUp={() => {
              drag.current = null;
            }}
            onPointerCancel={() => {
              drag.current = null;
            }}
          >
            ⠿
          </button>
        )}
        <span className="ve-record-dot" aria-hidden="true" />
        <strong role="status">
          {finishing ? "Guardando…" : !started ? "Listo para grabar" : paused ? "En pausa" : "Grabando"}
        </strong>
        <span className="ve-recorder-clock" aria-label="Tiempo grabado">
          {Math.floor(seconds / 60)
            .toString()
            .padStart(2, "0")}
          :{(seconds % 60).toString().padStart(2, "0")}
        </span>
        <small>Máx. 5 min</small>
      </div>
      <div className="ve-recorder-actions">
        <button
          ref={pauseButton}
          type="button"
          disabled={finishing}
          onClick={started ? onPause : onStart}
        >
          <StudioIcon name={!started || paused ? "play" : "pause"} size={16} />
          {!started ? "Grabar" : paused ? "Reanudar" : "Pausar"}
        </button>
        <button
          type="button"
          className="ve-recorder-stop"
          disabled={finishing}
          onClick={onStop}
        >
          <span aria-hidden="true">■</span> {started ? "Detener y guardar" : "Cancelar captura"}
        </button>
        {!started && <button type="button" onClick={onSelect}>Cambiar área</button>}
        {!floating && canFloat && (
          <button
            type="button"
            onClick={onFloat}
            disabled={finishing}
            title="Mantener los controles sobre otras ventanas"
          >
            Ventana flotante ↗
          </button>
        )}
      </div>
      {!floating && (
        <p className="ve-recorder-note" role="status">
          {note ||
            (canFloat
              ? "Arrastra el tirador para mover esta barra."
              : "Barra disponible dentro de Pulpo. Chrome o Edge de escritorio pueden ofrecer controles sobre otras ventanas.")}
        </p>
      )}
      {floating && (
        <p className="ve-recorder-note">
          {started ? "Mueve esta ventana desde su barra superior. Cerrar la pausa." : "Ve a la página que quieres y pulsa Grabar. Aún no se está grabando."}
        </p>
      )}
    </div>
  );
}
