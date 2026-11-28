"use client";
import { useEffect, useRef, useState } from "react";
import {
  recordingMime,
  finalizeRecording,
} from "../../../lib/video-editor/media";
import { MAX_BYTES, MAX_SECONDS } from "../../../lib/video-editor/model";
type Region = { x: number; y: number; w: number; h: number };
const full: Region = { x: 0, y: 0, w: 1, h: 1 };
export function ScreenCapture({
  onCapture,
  onClose,
}: {
  onCapture: (file: File, duration?: number) => void;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null),
    preview = useRef<HTMLVideoElement>(null),
    stream = useRef<MediaStream | null>(null),
    recorder = useRef<MediaRecorder | null>(null),
    frame = useRef(0),
    timeout = useRef<ReturnType<typeof setTimeout> | undefined>(undefined),
    alive = useRef(true),
    operation = useRef(false),
    cancelRecording = useRef(false);
  const [ready, setReady] = useState(false),
    [recording, setRecording] = useState(false),
    [region, setRegion] = useState<Region>(full),
    [area, setArea] = useState(false),
    [error, setError] = useState("");
  const drag = useRef<{ x: number; y: number } | null>(null);
  function cleanup() {
    cancelAnimationFrame(frame.current);
    clearTimeout(timeout.current);
    stream.current?.getTracks().forEach((t) => t.stop());
    stream.current = null;
  }
  useEffect(() => {
    alive.current = true;
    dialog.current?.showModal();
    return () => {
      alive.current = false;
      cancelRecording.current = true;
      if (recorder.current?.state === "recording") recorder.current.stop();
      cleanup();
    };
  }, []);
  async function choose() {
    if (operation.current) return;
    operation.current = true;
    setError("");
    try {
      if (!navigator.mediaDevices?.getDisplayMedia)
        throw new Error(
          "La captura requiere HTTPS y Chrome, Edge o un navegador compatible.",
        );
      const media = await navigator.mediaDevices.getDisplayMedia({
        video: { frameRate: 30 },
        audio: true,
      });
      if (!alive.current) {
        media.getTracks().forEach((t) => t.stop());
        return;
      }
      cleanup();
      stream.current = media;
      if (preview.current) {
        preview.current.srcObject = media;
        await preview.current.play();
      }
      media.getVideoTracks()[0].addEventListener(
        "ended",
        () => {
          if (recorder.current?.state === "recording") recorder.current.stop();
          else {
            cleanup();
            setReady(false);
          }
        },
        { once: true },
      );
      setReady(true);
      setRegion(full);
    } catch (e) {
      setError(
        e instanceof Error && e.name !== "NotAllowedError"
          ? e.message
          : "No se compartió ninguna pantalla. Puedes volver a elegir.",
      );
    } finally {
      operation.current = false;
    }
  }
  function canvasSource() {
    const video = preview.current!;
    if (!video.videoWidth || !video.videoHeight)
      throw new Error("Espera a que aparezca la vista previa.");
    const r = area ? region : full;
    if (r.w < 0.03 || r.h < 0.03) throw new Error("Marca un área más grande.");
    const sw = Math.round(video.videoWidth * r.w),
      sh = Math.round(video.videoHeight * r.h),
      scale = Math.min(1, 1920 / Math.max(sw, sh));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(2, Math.round((sw * scale) / 2) * 2);
    canvas.height = Math.max(2, Math.round((sh * scale) / 2) * 2);
    const ctx = canvas.getContext("2d")!;
    const draw = () =>
      ctx.drawImage(
        video,
        video.videoWidth * r.x,
        video.videoHeight * r.y,
        sw,
        sh,
        0,
        0,
        canvas.width,
        canvas.height,
      );
    return { canvas, draw };
  }
  function screenshot() {
    if (operation.current) return;
    operation.current = true;
    try {
      const { canvas, draw } = canvasSource();
      draw();
      canvas.toBlob((blob) => {
        if (!alive.current) return;
        if (!blob) {
          operation.current = false;
          setError("No se pudo tomar la captura. Inténtalo de nuevo.");
          return;
        }
        onCapture(
          new File([blob], `captura-${Date.now()}.png`, { type: "image/png" }),
        );
        onClose();
      }, "image/png");
    } catch (e) {
      operation.current = false;
      setError((e as Error).message);
    }
  }
  function record() {
    if (operation.current || recorder.current?.state === "recording") return;
    try {
      if (!window.MediaRecorder)
        throw new Error(
          "Este navegador no permite grabar. Prueba Chrome o Edge.",
        );
      const mimeType = recordingMime();
      if (!mimeType) throw new Error("Formato de grabación no disponible.");
      const { canvas, draw } = canvasSource(),
        output = canvas.captureStream(30);
      stream.current
        ?.getAudioTracks()
        .forEach((t) => output.addTrack(t.clone()));
      const rec = new MediaRecorder(output, {
        mimeType,
        videoBitsPerSecond: 2400000,
      });
      const chunks: Blob[] = [];
      let bytes = 0,
        failed = false;
      const started = performance.now();
      cancelRecording.current = false;
      recorder.current = rec;
      rec.ondataavailable = (e) => {
        bytes += e.data.size;
        if (bytes > MAX_BYTES) {
          failed = true;
          if (rec.state !== "inactive") rec.stop();
          return;
        }
        chunks.push(e.data);
      };
      rec.onerror = () => {
        failed = true;
      };
      rec.onstop = async () => {
        const duration = Math.min(
          MAX_SECONDS,
          (performance.now() - started) / 1000,
        );
        output.getTracks().forEach((t) => t.stop());
        cleanup();
        if (!alive.current || cancelRecording.current) return;
        setRecording(false);
        setReady(false);
        if (failed) {
          setError(
            "La grabación no se completó o superó 100 MB. Graba un tramo más corto.",
          );
          return;
        }
        if (duration < 0.2 || !bytes) {
          setError("La grabación es demasiado corta.");
          return;
        }
        let finalized: Blob;
        try {
          finalized = await finalizeRecording(
            new Blob(chunks, { type: mimeType }),
            duration,
          );
        } catch {
          if (alive.current)
            setError(
              "No se pudo finalizar la grabación. Vuelve a grabar un tramo más corto.",
            );
          return;
        }
        if (!alive.current) return;
        onCapture(
          new File(
            [finalized],
            `grabacion-${Date.now()}.${mimeType.includes("mp4") ? "mp4" : "webm"}`,
            { type: mimeType.split(";")[0] },
          ),
          duration,
        );
        onClose();
      };
      const loop = () => {
        draw();
        frame.current = requestAnimationFrame(loop);
      };
      loop();
      rec.start(1000);
      setRecording(true);
      timeout.current = setTimeout(() => {
        if (rec.state !== "inactive") rec.stop();
      }, MAX_SECONDS * 1000);
    } catch (e) {
      setError((e as Error).message);
    }
  }
  return (
    <dialog
      ref={dialog}
      className="ve-dialog ve-capture"
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      aria-labelledby="capture-title"
    >
      <header>
        <div>
          <span className="ve-kicker">TU PANTALLA, A TU MANERA</span>
          <h2 id="capture-title">Capturar pantalla</h2>
        </div>
        <button type="button" aria-label="Cerrar captura" onClick={onClose}>
          ×
        </button>
      </header>
      <p>
        Elige pantalla, ventana o pestaña en el selector del sistema. Luego
        graba todo o marca solo una parte. El audio disponible depende del
        sistema y de la opción compartida.
      </p>
      <div
        className="ve-capture-preview"
        data-ready={ready}
        onPointerDown={(e) => {
          if (!area || recording) return;
          const r = e.currentTarget.getBoundingClientRect();
          drag.current = {
            x: (e.clientX - r.left) / r.width,
            y: (e.clientY - r.top) / r.height,
          };
          e.currentTarget.setPointerCapture(e.pointerId);
        }}
        onPointerMove={(e) => {
          const from = drag.current;
          if (!from || !area || recording) return;
          const r = e.currentTarget.getBoundingClientRect(),
            x = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)),
            y = Math.max(0, Math.min(1, (e.clientY - r.top) / r.height));
          setRegion({
            x: Math.min(x, from.x),
            y: Math.min(y, from.y),
            w: Math.abs(x - from.x),
            h: Math.abs(y - from.y),
          });
        }}
        onPointerUp={() => {
          drag.current = null;
        }}
        onPointerCancel={() => {
          drag.current = null;
        }}
      >
        <video ref={preview} muted playsInline />
        {!ready && <span>Tu vista previa aparecerá aquí</span>}
        {ready && area && (
          <div
            className="ve-crop"
            style={{
              left: `${region.x * 100}%`,
              top: `${region.y * 100}%`,
              width: `${region.w * 100}%`,
              height: `${region.h * 100}%`,
            }}
          />
        )}
      </div>
      {ready && !recording && (
        <>
          <label className="ve-check">
            <input
              type="checkbox"
              checked={area}
              onChange={(e) => {
                setArea(e.target.checked);
                setRegion(full);
              }}
            />
            Grabar o capturar solo un área · arrastra sobre la vista previa
          </label>
          {area && (
            <div className="ve-crop-fields">
              {(["x", "y", "w", "h"] as const).map((key, i) => (
                <label key={key}>
                  {["Izquierda", "Arriba", "Ancho", "Alto"][i]} %
                  <input
                    type="number"
                    min={0}
                    max={100}
                    value={Math.round(region[key] * 100)}
                    onChange={(e) => {
                      const value = Math.max(
                        0,
                        Math.min(1, Number(e.target.value) / 100),
                      );
                      setRegion((r) => {
                        const next = { ...r, [key]: value };
                        next.w = Math.min(next.w, 1 - next.x);
                        next.h = Math.min(next.h, 1 - next.y);
                        return next;
                      });
                    }}
                  />
                </label>
              ))}
            </div>
          )}
        </>
      )}
      {error && (
        <p role="alert" className="ve-alert">
          {error}
        </p>
      )}
      <footer>
        {!recording && (
          <button type="button" onClick={() => void choose()}>
            {ready
              ? "Elegir otra pantalla o ventana"
              : "Elegir pantalla o ventana"}
          </button>
        )}
        {ready && !recording && (
          <>
            <button type="button" onClick={screenshot}>
              Tomar captura
            </button>
            <button type="button" className="ve-primary" onClick={record}>
              ● Comenzar a grabar
            </button>
          </>
        )}
        {recording && (
          <>
            <span role="status">● Grabando · máximo 5 minutos</span>
            <button
              type="button"
              className="ve-primary"
              onClick={() => recorder.current?.stop()}
            >
              ■ Detener y usar grabación
            </button>
          </>
        )}
      </footer>
    </dialog>
  );
}
