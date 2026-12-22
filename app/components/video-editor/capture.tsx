"use client";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { RecordingControls } from "./recording-controls";
import {
  recordingMime,
  finalizeRecording,
} from "../../../lib/video-editor/media";
import { StudioIcon } from "./icons";
import { MAX_BYTES, MAX_SECONDS } from "../../../lib/video-editor/model";
type PipAPI = {
  requestWindow: (options: {
    width: number;
    height: number;
  }) => Promise<Window>;
};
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
    alive = useRef(true),
    operation = useRef(false),
    cancelRecording = useRef(false);
  const [ready, setReady] = useState(false),
    [armed, setArmed] = useState(false),
    [recording, setRecording] = useState(false),
    [finishing, setFinishing] = useState(false),
    [region, setRegion] = useState<Region>(full),
    [area, setArea] = useState(false),
    [error, setError] = useState(""),
    [areaSelected, setAreaSelected] = useState(false),
    [sourceName, setSourceName] = useState("");
  const [paused, setPaused] = useState(false),
    [elapsed, setElapsed] = useState(0),
    [pip, setPip] = useState<Window | null>(null),
    [controlNote, setControlNote] = useState("");
  const frameHost = useRef<Window | null>(null),
    drawLoop = useRef<(() => void) | null>(null);
  function scheduleFrame() {
    (frameHost.current ?? window).cancelAnimationFrame(frame.current);
    frameHost.current = pipRef.current ?? window;
    if (drawLoop.current)
      frame.current = frameHost.current.requestAnimationFrame(drawLoop.current);
  }
  const pipRef = useRef<Window | null>(null),
    pipSession = useRef(0),
    pipPending = useRef(false),
    clock = useRef({ elapsed: 0, since: 0 }),
    ticker = useRef<ReturnType<typeof setInterval> | undefined>(undefined);
  const pipAPI = () =>
    (window as Window & { documentPictureInPicture?: PipAPI })
      .documentPictureInPicture;
  function durationNow() {
    return (
      clock.current.elapsed +
      (recorder.current?.state === "recording"
        ? (performance.now() - clock.current.since) / 1000
        : 0)
    );
  }
  function togglePause() {
    const rec = recorder.current;
    if (!rec || rec.state === "inactive") return;
    if (rec.state === "recording") {
      clock.current.elapsed = durationNow();
      rec.pause();
      setPaused(true);
    } else {
      clock.current.since = performance.now();
      rec.resume();
      setPaused(false);
      setControlNote("");
    }
    setElapsed(durationNow());
  }
  function stopRecording() {
    const rec = recorder.current;
    if (rec && rec.state !== "inactive") {
      clock.current.elapsed = durationNow();
      rec.stop();
    }
  }
  async function floatControls() {
    const api = pipAPI();
    if (!api || pipPending.current || pipRef.current) return;
    pipPending.current = true;
    const session = pipSession.current;
    try {
      const win = await api.requestWindow({ width: 390, height: 155 });
      if (
        !alive.current ||
        session !== pipSession.current ||
        !stream.current?.getVideoTracks().some(t => t.readyState === "live")
      ) {
        win.close();
        return;
      }
      win.document.title = "Pulpo · Grabación";
      document
        .querySelectorAll('link[rel="stylesheet"], style')
        .forEach((sheet) =>
          win.document.head.appendChild(sheet.cloneNode(true)),
        );
      win.document.body.className = "ve-recorder-window";
      pipRef.current = win;
      setPip(win);
      scheduleFrame();
      setControlNote("");
      win.addEventListener(
        "pagehide",
        () => {
          if (pipRef.current !== win) return;
          pipRef.current = null;
          if (!alive.current) return;
          setPip(null);
          scheduleFrame();
          if (recorder.current?.state === "recording") {
            togglePause();
            setControlNote(
              "Ventana flotante cerrada. Grabación en pausa; puedes reanudar aquí.",
            );
          } else if (!recorder.current || recorder.current.state === "inactive")
            setControlNote("Ventana flotante cerrada. Todavía no has empezado a grabar.");
        },
        { once: true },
      );
    } catch {
      if (alive.current)
        setControlNote(
          "No se pudo abrir la ventana flotante. Los controles quedan dentro de Pulpo y no se mantienen sobre otras páginas o aplicaciones.",
        );
    } finally {
      pipPending.current = false;
    }
  }
  useEffect(() => {
    const modal = dialog.current;
    if (recording || armed) {
      modal?.close();
    } else {
      if (modal && !modal.open) modal.showModal();
      pipRef.current?.close();
      pipRef.current = null;
      setPip(null);
    }
  }, [recording, armed]);
  const drag = useRef<{ x: number; y: number } | null>(null);
  const drawnRegion = useRef<Region | null>(null);
  function selectMode(next: boolean) {
    setArea(next);
    setAreaSelected(false);
    setRegion(full);
    drawnRegion.current = null;
    setError("");
  }
  function cleanup() {
    (frameHost.current ?? window).cancelAnimationFrame(frame.current);
    drawLoop.current = null;
    clearInterval(ticker.current);
    stream.current?.getTracks().forEach((t) => t.stop());
    stream.current = null;
  }
  useEffect(() => {
    alive.current = true;
    dialog.current?.showModal();
    return () => {
      alive.current = false;
      cancelRecording.current = true;
      if (recorder.current && recorder.current.state !== "inactive")
        recorder.current.stop();
      pipRef.current?.close();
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
          if (recorder.current && recorder.current.state !== "inactive")
            stopRecording();
          else {
            cleanup();
            setReady(false);
            setArmed(false);
          }
        },
        { once: true },
      );
      const surface = media.getVideoTracks()[0].getSettings().displaySurface;
      setSourceName(
        (
          {
            browser: "Pestaña",
            window: "Ventana",
            monitor: "Pantalla",
          } as Record<string, string>
        )[surface ?? ""] ?? "Contenido compartido",
      );
      setReady(true);
      setAreaSelected(false);
      drawnRegion.current = null;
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
    if (area && !areaSelected)
      throw new Error(
        "Primero arrastra sobre la vista previa para marcar la sección que quieres guardar.",
      );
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
        video.videoWidth * r.w,
        video.videoHeight * r.h,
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
    if (
      operation.current ||
      (recorder.current && recorder.current.state !== "inactive")
    )
      return;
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
      clock.current = { elapsed: 0, since: performance.now() };
      setElapsed(0);
      setFinishing(false);
      setPaused(false);
      setControlNote("");
      cancelRecording.current = false;
      recorder.current = rec;
      rec.ondataavailable = (e) => {
        bytes += e.data.size;
        if (bytes > MAX_BYTES) {
          failed = true;
          if (rec.state !== "inactive") stopRecording();
          return;
        }
        chunks.push(e.data);
      };
      rec.onerror = () => {
        failed = true;
        if (rec.state !== "inactive") stopRecording();
      };
      rec.onstop = async () => {
        setArmed(false);
        operation.current = true;
        const duration = Math.min(MAX_SECONDS, clock.current.elapsed);
        output.getTracks().forEach((t) => t.stop());
        cleanup();
        if (!alive.current || cancelRecording.current) return;
        setFinishing(true);
        setReady(false);
        if (failed) {
          setFinishing(false);
          setRecording(false);
          operation.current = false;
          setError(
            "La grabación no se completó o superó 100 MB. Graba un tramo más corto.",
          );
          return;
        }
        if (duration < 0.2 || !bytes) {
          setFinishing(false);
          setRecording(false);
          operation.current = false;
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
          operation.current = false;
          if (alive.current) {
            setFinishing(false);
            setRecording(false);
          }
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
      drawLoop.current = () => {
        try {
          if (rec.state === "recording") draw();
        } catch {
          failed = true;
          stopRecording();
          return;
        }
        scheduleFrame();
      };
      draw();
      rec.start(1000);
      scheduleFrame();
      setRecording(true);
      ticker.current = setInterval(() => {
        const duration = durationNow();
        setElapsed(duration);
        if (duration >= MAX_SECONDS && rec.state !== "inactive")
          stopRecording();
      }, 250);
      if (!pipRef.current) void floatControls();
    } catch (e) {
      setArmed(false);
      setError((e as Error).message);
    }
  }
  function prepareRecording() {
    if (operation.current || pipPending.current) return;
    try {
      // Validate the crop now, but create no recorder or output stream until
      // Grabar is pressed from the controls (possibly on another page).
      canvasSource();
      setError("");
      setArmed(true);
      setElapsed(0);
      setControlNote(pipAPI()
        ? "Todavía no se está grabando. Pulsa Grabar cuando estés en la página que quieres."
        : "Todavía no se está grabando. Esta barra solo está disponible dentro de Pulpo; los controles sobre otras ventanas requieren Chrome o Edge de escritorio compatible.");
      void floatControls();
    } catch (e) { setError((e as Error).message); }
  }
  return (
    <>
      {(recording || armed) &&
        createPortal(
          <RecordingControls
            started={recording}
            paused={paused}
            finishing={finishing}
            elapsed={elapsed}
            floating={!!pip}
            canFloat={!!pipAPI()}
            note={controlNote}
            onPause={togglePause}
            onStart={record}
            onSelect={() => { pipSession.current++; setArmed(false); }}
            onStop={recording ? stopRecording : onClose}
            onFloat={() => void floatControls()}
          />,
          pip?.document.body ?? document.body,
        )}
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
            <h2 id="capture-title">Tu pantalla. Solo la parte que quieras.</h2>
          </div>
          <button type="button" aria-label="Cerrar captura" onClick={onClose}>
            <StudioIcon name="close" />
          </button>
        </header>
        <p>
          Primero elige una pantalla, ventana o pestaña en el selector del
          navegador. Después decide si quieres guardar todo o dibujar una
          área. Después abre los controles y pulsa Grabar solo cuando estés listo.
          El audio depende de la fuente que compartas.
        </p>
        <div className="ve-capture-steps">
          <span data-active={!ready}>
            <b>1</b>Elige qué compartir
          </span>
          <span data-active={ready}>
            <b>2</b>Completo o una sección
          </span>
          <span><b>3</b>Prepara los controles y graba cuando quieras</span>
        </div>
        {!recording && (
          <div className="ve-capture-modes" aria-label="Zona que se guardará">
            <button
              type="button"
              aria-pressed={!area}
              onClick={() => selectMode(false)}
            >
              <StudioIcon name="screen" />
              <span>
                <strong>Todo lo compartido</strong>
                <small>La pantalla, ventana o pestaña elegida.</small>
              </span>
            </button>
            <button
              type="button"
              aria-pressed={area}
              onClick={() => selectMode(true)}
            >
              <StudioIcon name="sliders" />
              <span>
                <strong>Seleccionar un área</strong>
                <small>Arrastra un recuadro sobre la vista previa.</small>
              </span>
            </button>
          </div>
        )}
        <div
          className="ve-capture-preview"
          data-ready={ready}
          data-area={area && ready && !recording}
          onPointerDown={(e) => {
            if (!ready || !area || recording || e.button !== 0) return;
            const r = e.currentTarget.getBoundingClientRect();
            drag.current = {
              x: Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)),
              y: Math.max(0, Math.min(1, (e.clientY - r.top) / r.height)),
            };
            drawnRegion.current = null;
            setAreaSelected(false);
            e.currentTarget.setPointerCapture(e.pointerId);
          }}
          onPointerMove={(e) => {
            const from = drag.current;
            if (!from || !area || recording) return;
            const r = e.currentTarget.getBoundingClientRect(),
              x = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)),
              y = Math.max(0, Math.min(1, (e.clientY - r.top) / r.height));
            const next = {
              x: Math.min(x, from.x),
              y: Math.min(y, from.y),
              w: Math.abs(x - from.x),
              h: Math.abs(y - from.y),
            };
            drawnRegion.current = next;
            setRegion(next);
          }}
          onPointerUp={() => {
            const selected = drawnRegion.current;
            setAreaSelected(
              !!selected && selected.w >= 0.03 && selected.h >= 0.03,
            );
            drag.current = null;
          }}
          onPointerCancel={() => {
            drag.current = null;
          }}
        >
          <video ref={preview} muted playsInline />
          {!ready && <span>Tu vista previa aparecerá aquí</span>}
          {ready && area && !areaSelected && !drag.current && (
            <div className="ve-selection-prompt">
              Arrastra desde una esquina hasta la otra para seleccionar tu
              sección.
            </div>
          )}
          {ready && area && (
            <div
              className="ve-crop"
              style={{
                left: `${region.x * 100}%`,
                top: `${region.y * 100}%`,
                width: `${region.w * 100}%`,
                height: `${region.h * 100}%`,
              }}
            >
              <span>
                {areaSelected
                  ? "Se guardará solo este recuadro"
                  : "Marca tu sección"}
              </span>
            </div>
          )}
        </div>
        {ready && !recording && (
          <>
            <p className="ve-capture-choice" role="status">
              {sourceName} ·{" "}
              {area
                ? areaSelected
                  ? "Se guardará únicamente la sección marcada."
                  : "Marca una sección para habilitar la captura y la grabación."
                : "Se guardará todo lo compartido."}
            </p>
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
                        const next = { ...region, [key]: value };
                        next.w = Math.min(next.w, 1 - next.x);
                        next.h = Math.min(next.h, 1 - next.y);
                        drawnRegion.current = next;
                        setRegion(next);
                        setAreaSelected(next.w >= 0.03 && next.h >= 0.03);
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
                ? "Cambiar pantalla, ventana o pestaña"
                : "Elegir pantalla, ventana o pestaña"}
            </button>
          )}
          {ready && !recording && (
            <>
              <button
                type="button"
                disabled={area && !areaSelected}
                onClick={screenshot}
              >
                Tomar captura
              </button>
              <button
                type="button"
                className="ve-primary"
                disabled={area && !areaSelected}
                onClick={prepareRecording}
              >
                Preparar grabación
              </button>
              <small>No empieza a grabar: primero abre los controles y cambia a la página que quieres.</small>
            </>
          )}
        </footer>
      </dialog>
    </>
  );
}
