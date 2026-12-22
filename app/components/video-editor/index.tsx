"use client";
import { useEffect, useRef, useState, type CSSProperties } from "react";
import dynamic from "next/dynamic";
import {
  MAX_BYTES,
  MAX_CLIPS,
  MAX_SECONDS,
  seconds,
  clipDuration,
  projectDuration,
  splitClip,
  normalizeCues,
  suggestClips,
  captionsForTimeline,
  srt,
  safeName,
  looks,
  validateClip,
  type CaptionStyle,
  type MediaAsset,
  type Clip,
  type EditorProject,
} from "../../../lib/video-editor/model";
import {
  download,
  importMedia,
  audioSamples,
} from "../../../lib/video-editor/media";
import {
  loadProject,
  saveProject,
  deleteProject,
} from "../../../lib/video-editor/storage";
import {
  captionStyles,
  captionStyle as readCaptionStyle,
  activeCaption,
  webvtt,
} from "../../../lib/video-editor/captions";
import { SubtitleTools } from "./subtitles";
import { ExportResult } from "./export-result";
import { StudioIcon } from "./icons";
import { useStudioDevice } from "./device";
import { Recordings } from "./recordings";
import { ScreenCapture } from "./capture";
import "./video-editor.css";
const VideoCompressor = dynamic(() =>
  import("./compressor").then((m) => m.VideoCompressor),
);
const StudioTools = dynamic(() =>
  import("../studio-tools").then((m) => m.StudioTools),
);
type Tab = "medios" | "estilo" | "subtitulos" | "clips";
export function VideoEditor({
  userId,
  captureFirst = false,
  standalone = false,
}: {
  userId: string;
  captureFirst?: boolean;
  standalone?: boolean;
}) {
  const [reviewId, setReviewId] = useState("");
  const [toolsOpen, setToolsOpen] = useState(false);
  const [compression, setCompression] = useState<{
    initialAsset?: MediaAsset;
  } | null>(null);
  const pendingRecordingSave = useRef("");
  const [assets, setAssets] = useState<MediaAsset[]>([]),
    [clips, setClips] = useState<Clip[]>([]),
    [activeId, setActiveId] = useState(""),
    [name, setName] = useState("Mi primer video"),
    [aspect, setAspect] = useState<EditorProject["aspect"]>("9:16");
  const [tab, setTab] = useState<Tab>("medios"),
    [capture, setCapture] = useState(captureFirst),
    [message, setMessage] = useState(""),
    [error, setError] = useState(""),
    [dirty, setDirty] = useState(false),
    [time, setTime] = useState(0),
    [playing, setPlaying] = useState(false),
    [busy, setBusy] = useState(""),
    [progress, setProgress] = useState(0),
    [captions, setCaptions] = useState(true),
    [subtitleStyle, setSubtitleStyle] = useState<CaptionStyle>("classic"),
    [captionMode, setCaptionMode] = useState<"manual" | "ai">("manual"),
    [exported, setExported] = useState<File | null>(null),
    [consent, setConsent] = useState(false),
    [language, setLanguage] = useState("spanish");
  const { mobile, canCapture } = useStudioDevice();
  const [panelOpen, setPanelOpen] = useState(false),
    [inspectorOpen, setInspectorOpen] = useState(false);
  const toolPanel = useRef<HTMLDivElement>(null),
    inspectorPanel = useRef<HTMLElement>(null);
  const [mediaFilter, setMediaFilter] = useState<"all" | "video" | "image">(
    "all",
  );
  const [suggestions, setSuggestions] = useState<
    ReturnType<typeof suggestClips>
  >([]);
  const editor = useRef<HTMLElement>(null),
    fileInput = useRef<HTMLInputElement>(null),
    video = useRef<HTMLVideoElement>(null),
    urls = useRef(new Set<string>()),
    worker = useRef<Worker | null>(null),
    abort = useRef<AbortController | null>(null),
    operation = useRef(false),
    aiVersion = useRef(0),
    alive = useRef(true);
  const active = clips.find((c) => c.id === activeId),
    asset = assets.find((a) => a.id === active?.assetId),
    total = projectDuration(clips),
    currentText = activeCaption(asset?.cues ?? [], time);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      abort.current?.abort();
      worker.current?.terminate();
      urls.current.forEach((u) => URL.revokeObjectURL(u));
    };
  }, []);
  useEffect(() => {
    if (!dirty && !busy && !capture) return;
    const leave = (e: BeforeUnloadEvent) => {
      e.preventDefault();
    };
    const ask = (e: Event) => {
      if (
        !confirm(
          capture
            ? "Hay una captura abierta. ¿Salir del editor y descartarla?"
            : busy
              ? "Hay una operación en curso. ¿Salir del editor y cancelarla?"
              : "Tienes cambios sin guardar. ¿Salir del editor?",
        )
      )
        e.preventDefault();
    };
    window.addEventListener("beforeunload", leave);
    window.addEventListener("studio-video-leave", ask);
    return () => {
      window.removeEventListener("beforeunload", leave);
      window.removeEventListener("studio-video-leave", ask);
    };
  }, [dirty, busy, capture]);
  useEffect(() => {
    if (capture || !mobile || (!panelOpen && !inspectorOpen)) return;
    const panel = inspectorOpen ? inspectorPanel.current : toolPanel.current,
      previous = document.activeElement as HTMLElement | null;
    if (!panel) return;
    const animation = requestAnimationFrame(() => {
      const invalid = panel.querySelector<HTMLInputElement>("input:invalid");
      if (invalid) {
        invalid.reportValidity();
        invalid.focus();
      } else panel.focus();
    });
    const keys = (e: KeyboardEvent) => {
      if (document.querySelector("dialog[open]")) return;
      if (e.key === "Escape") {
        e.preventDefault();
        setPanelOpen(false);
        setInspectorOpen(false);
      }
      if (e.key === "Tab") {
        const items = Array.from(
          panel.querySelectorAll<HTMLElement>(
            'button:not(:disabled),a[href],input:not(:disabled):not([type=file]),select:not(:disabled),textarea:not(:disabled),[tabindex="0"]',
          ),
        ).filter((el) => el.getClientRects().length);
        if (!items.length) {
          e.preventDefault();
          return;
        }
        const first = items[0],
          last = items[items.length - 1];
        if (
          e.shiftKey &&
          (document.activeElement === first || document.activeElement === panel)
        ) {
          e.preventDefault();
          last.focus();
        } else if (
          !e.shiftKey &&
          (document.activeElement === last || document.activeElement === panel)
        ) {
          e.preventDefault();
          first.focus();
        }
      }
    };
    document.addEventListener("keydown", keys);
    return () => {
      cancelAnimationFrame(animation);
      document.removeEventListener("keydown", keys);
      if (previous?.isConnected) previous.focus();
    };
  }, [capture, mobile, panelOpen, inspectorOpen]);
  function notify(e: unknown) {
    if (alive.current)
      setError(
        e instanceof Error ? e.message : "No se pudo completar la operación.",
      );
  }
  function validateTrims() {
    const invalid = editor.current?.querySelector<HTMLInputElement>(
      ".ve-trim input:invalid, .ve-subtitle-times input:invalid",
    );
    if (invalid) {
      if (mobile && invalid.closest(".ve-subtitle-times") && !panelOpen) {
        setInspectorOpen(false);
        setTab("subtitulos");
        setPanelOpen(true);
        return false;
      }
      if (mobile && !invalid.closest(".ve-subtitle-times") && !inspectorOpen) {
        setPanelOpen(false);
        setInspectorOpen(true);
        return false;
      }
      invalid.reportValidity();
      invalid.focus();
      return false;
    }
    return true;
  }
  function changeClip(patch: Partial<Clip>) {
    if (!active) return;
    const next = { ...active, ...patch };
    if (
      video.current &&
      (video.current.currentTime < next.start ||
        video.current.currentTime >= next.end)
    ) {
      video.current.currentTime = next.start;
      setTime(next.start);
    }
    setClips((cs) =>
      cs.map((c) => (c.id === active.id ? { ...c, ...patch } : c)),
    );
    setDirty(true);
  }
  function choose(clip: Clip) {
    video.current?.pause();
    if (video.current && Number.isFinite(video.current.duration)) {
      video.current.currentTime = clip.start;
      video.current.volume = clip.volume;
    }
    setPlaying(false);
    setActiveId(clip.id);
    setTime(clip.start);
    setSuggestions([]);
  }
  function addClip(a: MediaAsset, range?: { start: number; end: number }) {
    if (clips.length >= MAX_CLIPS) {
      setError("Puedes montar hasta 40 clips por proyecto.");
      return;
    }
    const next: Clip = {
      id: crypto.randomUUID(),
      assetId: a.id,
      start: range?.start ?? 0,
      end: range?.end ?? (a.kind === "image" ? 5 : a.duration),
      title: "",
      look: "original",
      volume: 1,
    };
    if (total + clipDuration(next) > MAX_SECONDS) {
      setError(
        "El montaje admite hasta cinco minutos. Acorta un clip antes de agregar otro.",
      );
      return;
    }
    setClips((cs) => [...cs, next]);
    choose(next);
    if (mobile) setPanelOpen(false);
    setDirty(true);
  }
  useEffect(() => {
    const id = pendingRecordingSave.current;
    if (!id || !assets.some((a) => a.id === id) || operation.current) return;
    pendingRecordingSave.current = "";
    operation.current = true;
    setBusy("Guardando grabación…");
    void saveProject(userId, {
      version: 1,
      name,
      aspect,
      captionStyle: subtitleStyle,
      captionsVisible: captions,
      clips,
      assets: assets.map(({ url: _url, ...a }) => a),
    })
      .then(() => {
        if (alive.current)
          setMessage(
            "Grabación conservada en la copia local de este proyecto. Guarda los próximos cambios antes de salir.",
          );
      })
      .catch((e) => {
        if (alive.current) notify(e);
      })
      .finally(() => {
        operation.current = false;
        if (alive.current) setBusy("");
      });
  }, [assets, clips, userId, name, aspect, subtitleStyle, captions]);
  async function addFiles(files: File[], recordedDuration?: number) {
    if (operation.current) return;
    operation.current = true;
    setBusy("Importando archivos…");
    setError("");
    const incoming: MediaAsset[] = [];
    try {
      if (
        assets.length + files.length > 30 ||
        files.reduce(
          (s, f) => s + f.size,
          assets.reduce((s, a) => s + a.file.size, 0),
        ) >
          2 * MAX_BYTES
      )
        throw new Error("Usa hasta 30 archivos y 200 MB por proyecto.");
      for (const file of files) {
        let a: MediaAsset;
        if (
          recordedDuration !== undefined &&
          files.length === 1 &&
          recordedDuration >= 0.2 &&
          recordedDuration <= MAX_SECONDS &&
          file.size <= MAX_BYTES
        ) {
          const url = URL.createObjectURL(file);
          a = {
            id: crypto.randomUUID(),
            name: file.name,
            kind: "video",
            file,
            url,
            duration: recordedDuration,
            cues: [],
            recording: true,
          };
        } else a = await importMedia(file);
        urls.current.add(a.url);
        incoming.push(a);
      }
      if (!alive.current) {
        incoming.forEach((a) => {
          URL.revokeObjectURL(a.url);
          urls.current.delete(a.url);
        });
        return;
      }
      setAssets((as) => [...as, ...incoming]);
      setDirty(true);
      setMessage(
        `${incoming.length} archivo${incoming.length === 1 ? "" : "s"} listo${incoming.length === 1 ? "" : "s"}. Pulsa + para añadir a tu video.`,
      );
      if (!clips.length && incoming[0]) addClip(incoming[0]);
      if (recordedDuration !== undefined && incoming[0]) {
        pendingRecordingSave.current = incoming[0].id;
        setReviewId(incoming[0].id);
      }
    } catch (e) {
      incoming.forEach((a) => {
        URL.revokeObjectURL(a.url);
        urls.current.delete(a.url);
      });
      notify(e);
    } finally {
      operation.current = false;
      if (alive.current) setBusy("");
    }
  }
  async function save() {
    if (!validateTrims()) return;
    if (operation.current) return;
    operation.current = true;
    setBusy("Guardando…");
    setError("");
    try {
      await saveProject(userId, {
        version: 1,
        name,
        aspect,
        captionStyle: subtitleStyle,
        captionsVisible: captions,
        clips,
        assets: assets.map(({ url: _url, ...a }) => a),
      });
      setDirty(false);
      setMessage("Proyecto guardado en este navegador y equipo.");
    } catch (e) {
      notify(e);
    } finally {
      operation.current = false;
      if (alive.current) setBusy("");
    }
  }
  async function restore() {
    if (
      operation.current ||
      (dirty &&
        !confirm(
          "¿Abrir la copia local guardada? Se perderán los cambios sin guardar.",
        ))
    )
      return;
    operation.current = true;
    setBusy("Abriendo proyecto…");
    setError("");
    try {
      const p = await loadProject(userId);
      if (!p) {
        setMessage("Todavía no hay un proyecto guardado en este navegador.");
        return;
      }
      if (
        p.version !== 1 ||
        !Array.isArray(p.assets) ||
        !Array.isArray(p.clips) ||
        p.assets.length > 30 ||
        p.clips.length > MAX_CLIPS ||
        !["16:9", "9:16", "1:1"].includes(p.aspect) ||
        projectDuration(p.clips) > MAX_SECONDS ||
        p.assets.reduce((s, a) => s + a.file.size, 0) > 2 * MAX_BYTES
      )
        throw new Error("La copia local no es compatible.");
      const restored = p.assets.map((a) => ({ ...a, url: "" }));
      if (
        p.clips.some((c) => {
          const a = restored.find((a) => a.id === c.assetId);
          return !a || !validateClip(c, a) || !(c.look in looks);
        })
      )
        throw new Error("Revisa los cortes del proyecto guardado.");
      if (!alive.current) return;
      restored.forEach((a) => {
        a.url = URL.createObjectURL(a.file);
        urls.current.add(a.url);
      });
      assets.forEach((a) => {
        URL.revokeObjectURL(a.url);
        urls.current.delete(a.url);
      });
      setAssets(restored);
      setClips(p.clips);
      setName(p.name);
      setAspect(p.aspect);
      setSubtitleStyle(readCaptionStyle(p.captionStyle));
      setCaptions(p.captionsVisible !== false);
      if (p.clips[0]) choose(p.clips[0]);
      else setActiveId("");
      setDirty(false);
      setMessage("Proyecto restaurado.");
    } catch (e) {
      notify(e);
    } finally {
      operation.current = false;
      if (alive.current) setBusy("");
    }
  }
  async function transcribe() {
    if (operation.current || !active || !asset || asset.kind !== "video")
      return;
    if (!consent) {
      setError("Activa la descarga del modelo local antes de transcribir.");
      return;
    }
    if (clipDuration(active) > 120) {
      setError(
        "Recorta este clip a un máximo de dos minutos para transcribir.",
      );
      return;
    }
    operation.current = true;
    setBusy("Preparando audio…");
    setError("");
    setProgress(0);
    video.current?.pause();
    setPlaying(false);
    const selected = { ...active },
      sourceId = asset.id,
      version = ++aiVersion.current;
    try {
      const audio = await audioSamples(
        asset.file,
        selected.start,
        selected.end,
      );
      if (!alive.current || version !== aiVersion.current) return;
      worker.current ??= new Worker(
        new URL(
          "../../../lib/video-editor/transcribe.worker.ts",
          import.meta.url,
        ),
        { type: "module" },
      );
      const w = worker.current;
      w.onerror = () => {
        if (!alive.current || version !== aiVersion.current) return;
        setError(
          "No se pudo iniciar la IA local en este navegador. Prueba Chrome o Edge y comprueba la descarga del modelo.",
        );
        setBusy("");
        operation.current = false;
        w.terminate();
        worker.current = null;
      };
      w.onmessage = (e) => {
        if (!alive.current || version !== aiVersion.current) return;
        if (e.data.type === "progress") {
          setBusy("Descargando archivo del modelo IA…");
          setProgress(Math.round(e.data.progress ?? 0));
        }
        if (e.data.type === "working") {
          setBusy("Transcribiendo en tu equipo…");
          setProgress(0);
        }
        if (e.data.type === "error") {
          setError(e.data.message);
          setBusy("");
          operation.current = false;
        }
        if (e.data.type === "result") {
          const result = Array.isArray(e.data.result)
            ? e.data.result[0]
            : e.data.result;
          const cues = normalizeCues(
            result?.chunks,
            selected.end - selected.start,
          ).map((c) => ({
            ...c,
            start: c.start + selected.start,
            end: c.end + selected.start,
          }));
          setAssets((as) =>
            as.map((a) =>
              a.id === sourceId
                ? {
                    ...a,
                    cues: [
                      ...a.cues.filter(
                        (c) =>
                          c.end <= selected.start || c.start >= selected.end,
                      ),
                      ...cues,
                    ].sort((a, b) => a.start - b.start),
                  }
                : a,
            ),
          );
          setBusy("");
          operation.current = false;
          setDirty(true);
          setTab("subtitulos");
          setCaptionMode("manual");
          setMessage(
            cues.length
              ? "Subtítulos listos. Revisa y corrige el texto antes de exportar."
              : "No se detectó voz en este tramo.",
          );
        }
      };
      setBusy("Cargando modelo de subtítulos…");
      w.postMessage({ audio, language }, [audio.buffer]);
    } catch (e) {
      if (version !== aiVersion.current) return;
      notify(e);
      operation.current = false;
      if (alive.current) setBusy("");
    }
  }
  function cancel() {
    aiVersion.current++;
    abort.current?.abort();
    if (worker.current) {
      worker.current.terminate();
      worker.current = null;
    }
    if (!abort.current) {
      operation.current = false;
      setBusy("");
    }
  }
  async function exportMovie(exportClips: Clip[] = clips, suffix = "") {
    if (!validateTrims()) return;
    if (operation.current) return;
    operation.current = true;
    setError("");
    setBusy("Exportando video…");
    setProgress(0);
    video.current?.pause();
    setPlaying(false);
    const controller = new AbortController();
    abort.current = controller;
    try {
      const { exportVideo } = await import("../../../lib/video-editor/export");
      const blob = await exportVideo(
        exportClips,
        assets,
        aspect,
        captions,
        controller.signal,
        (p) => {
          if (alive.current) setProgress(p);
        },
        subtitleStyle,
      );
      if (alive.current) {
        const file = new File(
          [blob],
          `${safeName(name)}${suffix}.${blob.type.includes("mp4") ? "mp4" : "webm"}`,
          { type: blob.type.split(";")[0] },
        );
        download(file, file.name);
        setExported(file);
        setMessage("Video exportado. Tu montaje sigue disponible para editar.");
      }
    } catch (e) {
      notify(e);
    } finally {
      operation.current = false;
      abort.current = null;
      if (alive.current) setBusy("");
    }
  }
  function removeClip() {
    if (!active) return;
    const next = clips.filter((c) => c.id !== active.id);
    setClips(next);
    if (next[0]) choose(next[0]);
    else setActiveId("");
    setDirty(true);
  }
  function play() {
    if (!video.current || !active) return;
    if (playing) video.current.pause();
    else {
      if (
        video.current.currentTime >= active.end ||
        video.current.currentTime < active.start
      )
        video.current.currentTime = active.start;
      void video.current.play().catch(notify);
    }
  }
  return (
    <section
      ref={editor}
      inert={capture}
      className="ve-editor"
      aria-label="Editor de video"
      data-standalone={standalone}
      data-panel-open={panelOpen}
      data-inspector-open={inspectorOpen}
    >
      <header className="ve-header">
        <div className="ve-brand">
          <img src="/editor-app/icon.svg" alt="" width="44" height="44" />
          <div>
            <strong>
              Pulpo <span>Studio</span>
            </strong>
            <small>Dale vida a tus ideas</small>
          </div>
        </div>
        <div className="ve-project-name">
          <span className="ve-kicker">PROYECTO</span>
          <label>
            <span className="sr-only">Nombre del proyecto de video</span>
            <input
              maxLength={80}
              value={name}
              onChange={(e) => {
                setName(e.target.value);
                setDirty(true);
              }}
            />
          </label>
        </div>
        <span className="ve-local">
          <i />
          {dirty ? "Cambios sin guardar" : "Archivos en tu equipo"}
        </span>
        <div className="ve-header-actions">
          <button
            type="button"
            disabled={!!busy}
            aria-label="Abrir"
            onClick={() => void restore()}
          >
            <StudioIcon name="folder" size={17} />
            <span>Abrir</span>
          </button>
          <button
            type="button"
            disabled={!!busy || !assets.length}
            aria-label={
              dirty
                ? "Guardar proyecto. Cambios pendientes"
                : "Guardar proyecto"
            }
            onClick={() => void save()}
          >
            <StudioIcon name="save" size={17} />
            <span>Guardar proyecto{dirty ? " ·" : ""}</span>
          </button>
          <a
            className="ve-install"
            aria-label="Instalar Pulpo Studio"
            href="/editor-app/install"
            target="_blank"
            rel="noopener noreferrer"
          >
            <StudioIcon name="download" size={16} />
            <span>Instalar app</span>
          </a>
          <button
            type="button"
            className="ve-compress-launch"
            aria-label="Comprimir"
            disabled={!!busy}
            onClick={() => {
              video.current?.pause();
              setPlaying(false);
              setCompression({
                initialAsset: asset?.kind === "video" ? asset : undefined,
              });
            }}
          >
            <StudioIcon name="compress" size={17} />
            <span>Comprimir</span>
          </button>
          <button
            type="button"
            className="ve-primary"
            disabled={!!busy || !clips.length}
            onClick={() => void exportMovie()}
          >
            <span>Exportar</span>
            <StudioIcon name="download" size={17} />
          </button>
          <button
            type="button"
            className="ve-tools-launch"
            aria-label="Herramientas de archivos"
            disabled={!!busy}
            onClick={() => {
              video.current?.pause();
              setPlaying(false);
              setToolsOpen(true);
            }}
          >
            <StudioIcon name="tools" size={17} />
            <span>Herramientas</span>
          </button>
        </div>
      </header>
      <input
        className="sr-only"
        tabIndex={-1}
        aria-hidden="true"
        ref={fileInput}
        type="file"
        multiple
        accept="image/png,image/jpeg,image/webp,video/mp4,video/webm,video/quicktime"
        onChange={(e) => {
          const files = Array.from(e.target.files ?? []);
          e.target.value = "";
          if (files.length) void addFiles(files);
        }}
      />

      {(error || message) && (
        <div
          className={error ? "ve-alert" : "ve-message"}
          role={error ? "alert" : "status"}
        >
          {error || message}
          <button
            type="button"
            aria-label="Cerrar aviso del editor"
            onClick={() => {
              setError("");
              setMessage("");
            }}
          >
            ×
          </button>
        </div>
      )}
      {exported && (
        <ExportResult
          file={exported}
          disabled={!!busy}
          onClose={() => setExported(null)}
          onMessage={setMessage}
          onError={setError}
        />
      )}
      <div className="ve-workbench">
        {mobile && (panelOpen || inspectorOpen) && (
          <button
            type="button"
            className="ve-drawer-backdrop"
            tabIndex={-1}
            aria-label="Cerrar panel de edición"
            onClick={() => {
              setPanelOpen(false);
              setInspectorOpen(false);
            }}
          />
        )}
        <aside className="ve-library">
          <nav className="ve-tabs" aria-label="Herramientas de edición">
            {(
              [
                ["medios", "media", "Medios"],
                ["estilo", "sliders", "Estilo"],
                ["subtitulos", "text", "Subtítulos"],
                ["clips", "sparkle", "Clips IA"],
              ] as const
            ).map(([id, icon, title]) => (
              <button
                type="button"
                key={id}
                aria-pressed={tab === id}
                aria-expanded={mobile ? panelOpen && tab === id : undefined}
                onClick={() => {
                  setTab(id);
                  setInspectorOpen(false);
                  setPanelOpen(!panelOpen || tab !== id);
                }}
              >
                <span aria-hidden="true">
                  <StudioIcon name={icon} size={22} />
                </span>
                {title}
              </button>
            ))}
            <button
              type="button"
              className="ve-mobile-only"
              aria-label="Ajustes del clip"
              aria-expanded={inspectorOpen}
              onClick={() => {
                setInspectorOpen(!inspectorOpen);
                setPanelOpen(false);
              }}
            >
              <span>
                <StudioIcon name="scissors" size={22} />
              </span>
              Ajustes
            </button>
          </nav>
          <div
            ref={toolPanel}
            className="ve-tool-panel"
            role={mobile && panelOpen ? "dialog" : undefined}
            aria-modal={mobile && panelOpen ? true : undefined}
            aria-label="Herramientas del video"
            tabIndex={-1}
          >
            <div className="ve-mobile-panel-heading">
              <strong>
                {
                  {
                    medios: "Tu biblioteca",
                    estilo: "Estilo del video",
                    subtitulos: "Subtítulos",
                    clips: "Clips con IA",
                  }[tab]
                }
              </strong>
              <button
                type="button"
                aria-label="Cerrar herramientas"
                onClick={() => setPanelOpen(false)}
              >
                <StudioIcon name="close" />
              </button>
            </div>
            <fieldset disabled={!!busy}>
              {tab === "medios" && (
                <>
                  <div className="ve-section-title">
                    <h2>Tu biblioteca</h2>
                    <small>{assets.length} archivos</small>
                  </div>
                  <button
                    className="ve-upload"
                    type="button"
                    onClick={() => fileInput.current?.click()}
                  >
                    <span>
                      <StudioIcon name="upload" size={27} />
                    </span>
                    <strong>Subir videos o imágenes</strong>
                    <small>MP4, MOV, WebM · JPG, PNG, WebP</small>
                  </button>
                  <button
                    type="button"
                    className="ve-capture-button"
                    disabled={!canCapture}
                    onClick={() => setCapture(true)}
                  >
                    <StudioIcon name="screen" size={17} />
                    Capturar pantalla, ventana o pestaña · elegir área
                  </button>
                  {!canCapture && (
                    <p className="ve-hint ve-mobile-capture-note">
                      Para capturar la pantalla en el celular, usa el grabador
                      del teléfono y luego sube el video aquí.
                    </p>
                  )}
                  <div
                    className="ve-media-filters"
                    aria-label="Filtrar archivos"
                  >
                    {(
                      [
                        ["all", "Todo"],
                        ["video", "Videos"],
                        ["image", "Imágenes"],
                      ] as const
                    ).map(([id, label]) => (
                      <button
                        type="button"
                        key={id}
                        aria-pressed={mediaFilter === id}
                        onClick={() => setMediaFilter(id)}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                  <div className="ve-assets">
                    {assets
                      .filter(
                        (a) => mediaFilter === "all" || a.kind === mediaFilter,
                      )
                      .map((a) => (
                        <article className="ve-asset" key={a.id}>
                          <div className="ve-asset-thumb" data-kind={a.kind}>
                            {a.kind === "image" ? (
                              <img src={a.url} alt="" loading="lazy" />
                            ) : (
                              <video
                                src={a.url}
                                muted
                                preload="none"
                                playsInline
                              />
                            )}
                            {a.kind === "video" && (
                              <div className="ve-video-placeholder">
                                <StudioIcon name="play" size={26} />
                              </div>
                            )}
                            <span>
                              {a.kind === "video"
                                ? seconds(a.duration)
                                : "Imagen"}
                            </span>
                          </div>
                          <div>
                            <strong title={a.name}>{a.name}</strong>
                            <button
                              type="button"
                              aria-label={`Añadir ${a.name} a la línea de tiempo`}
                              onClick={() => addClip(a)}
                            >
                              ＋
                            </button>
                          </div>
                          <button
                            className="ve-text-button"
                            type="button"
                            onClick={() => download(a.file, a.name)}
                          >
                            Descargar original
                          </button>
                          <button
                            className="ve-text-button"
                            type="button"
                            disabled={clips.some((c) => c.assetId === a.id)}
                            title="Retira primero los clips que usan este archivo"
                            onClick={() => {
                              URL.revokeObjectURL(a.url);
                              urls.current.delete(a.url);
                              setAssets((as) =>
                                as.filter((item) => item.id !== a.id),
                              );
                              setDirty(true);
                            }}
                          >
                            Quitar archivo
                          </button>
                        </article>
                      ))}
                  </div>
                  {assets.some((a) => a.recording) && (
                    <button
                      type="button"
                      className="ve-wide"
                      onClick={() =>
                        setReviewId(assets.find((a) => a.recording)!.id)
                      }
                    >
                      Ver mis grabaciones
                    </button>
                  )}
                  <p className="ve-hint">
                    Hasta 100 MB por archivo y 5 min por video. Guardar conserva
                    una copia local en este navegador; no la sube al servidor.
                  </p>
                </>
              )}
              {tab === "estilo" && (
                <>
                  <h2>Tu toque creativo</h2>
                  <p className="ve-hint">
                    Selecciona un clip y elige su estilo. Verás el resultado
                    antes de exportar.
                  </p>
                  <div className="ve-looks">
                    {(Object.keys(looks) as Clip["look"][]).map((look) => (
                      <button
                        key={look}
                        type="button"
                        disabled={!active}
                        aria-pressed={active?.look === look}
                        onClick={() => changeClip({ look })}
                      >
                        <span
                          className={`ve-look-sample ve-look-${look}`}
                          aria-hidden="true"
                        >
                          Aa
                        </span>
                        {
                          {
                            original: "Original",
                            luz: "Luz suave",
                            cine: "Cinemático",
                            vivo: "Color vivo",
                          }[look]
                        }
                      </button>
                    ))}
                  </div>
                  <a
                    className="ve-ai-link"
                    href="/?view=projects"
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    ✦ Crear imágenes con IA en Proyectos ↗
                  </a>
                  <p className="ve-hint">
                    Genera tus imágenes allí y súbelas a este montaje. Los
                    estilos de arriba son ajustes locales de luz y color.
                  </p>
                </>
              )}
              {(tab === "subtitulos" || tab === "clips") && (
                <>
                  <span className="ve-ai-badge">
                    {tab === "clips" || captionMode === "ai"
                      ? "✦ IA EN TU EQUIPO"
                      : "SUBTÍTULOS · TU ESTILO"}
                  </span>
                  <h2>
                    {tab === "clips"
                      ? "De un video a varios clips"
                      : "Tu voz, en palabras"}
                  </h2>
                  {tab === "subtitulos" && (
                    <div
                      className="ve-caption-modes"
                      aria-label="Cómo crear los subtítulos"
                    >
                      <button
                        type="button"
                        aria-pressed={captionMode === "manual"}
                        onClick={() => setCaptionMode("manual")}
                      >
                        Manual / archivo
                      </button>
                      <button
                        type="button"
                        aria-pressed={captionMode === "ai"}
                        onClick={() => setCaptionMode("ai")}
                      >
                        Automáticos con IA
                      </button>
                    </div>
                  )}
                  <p className="ve-hint">
                    {tab === "clips" || captionMode === "ai"
                      ? "Transcribe el clip seleccionado. Revisa y corrige el resultado antes de exportar."
                      : "Importa un archivo SRT/VTT o escribe tus subtítulos, sin descargar modelos ni usar IA."}
                  </p>
                  {(tab === "clips" || captionMode === "ai") && (
                    <>
                      <label className="ve-field">
                        Idioma
                        <select
                          value={language}
                          onChange={(e) => setLanguage(e.target.value)}
                        >
                          <option value="spanish">Español</option>
                          <option value="english">English</option>
                          <option value="portuguese">Português</option>
                        </select>
                      </label>
                      <label className="ve-check">
                        <input
                          type="checkbox"
                          checked={consent}
                          onChange={(e) => setConsent(e.target.checked)}
                        />
                        Permitir descargar el modelo de voz local (aprox. 80 MB
                        la primera vez). Tu audio se procesa en este equipo.
                      </label>
                      <button
                        type="button"
                        className="ve-primary ve-wide"
                        disabled={
                          !active || asset?.kind !== "video" || !consent
                        }
                        onClick={() => void transcribe()}
                      >
                        ✦ Generar subtítulos con IA
                      </button>
                      <p className="ve-hint">
                        Máximo 2 minutos por tramo. Puedes cancelar; la
                        velocidad depende de tu equipo. Revisa los nombres
                        propios.
                      </p>
                    </>
                  )}
                  {tab === "subtitulos" && (
                    <>
                      <div
                        className="ve-caption-presets"
                        aria-label="Estilo de subtítulos"
                      >
                        {(
                          Object.entries(captionStyles) as [
                            CaptionStyle,
                            (typeof captionStyles)[CaptionStyle],
                          ][]
                        ).map(([id, theme]) => (
                          <button
                            type="button"
                            key={id}
                            aria-pressed={subtitleStyle === id}
                            onClick={() => {
                              setSubtitleStyle(id);
                              setDirty(true);
                            }}
                          >
                            <span data-caption-style={id}>Tu historia</span>
                            <small>{theme.name}</small>
                          </button>
                        ))}
                      </div>
                      <p className="ve-hint">
                        El estilo se aplica al video. SRT y VTT conservan texto
                        y tiempos.
                      </p>
                      <label className="ve-check">
                        <input
                          type="checkbox"
                          checked={captions}
                          onChange={(e) => {
                            setCaptions(e.target.checked);
                            setDirty(true);
                          }}
                        />
                        Mostrar subtítulos en el video exportado
                      </label>
                      <button
                        type="button"
                        disabled={!captionsForTimeline(clips, assets).length}
                        onClick={() =>
                          download(
                            new Blob(
                              [srt(captionsForTimeline(clips, assets))],
                              { type: "text/plain;charset=utf-8" },
                            ),
                            `${safeName(name)}.srt`,
                          )
                        }
                      >
                        ↓ Descargar subtítulos .srt
                      </button>
                      <button
                        type="button"
                        disabled={!captionsForTimeline(clips, assets).length}
                        onClick={() =>
                          download(
                            new Blob(
                              [webvtt(captionsForTimeline(clips, assets))],
                              { type: "text/vtt;charset=utf-8" },
                            ),
                            `${safeName(name)}.vtt`,
                          )
                        }
                      >
                        Descargar subtítulos .vtt
                      </button>
                      <SubtitleTools
                        key={asset?.id ?? "none"}
                        asset={asset}
                        start={Math.max(active?.start ?? 0, time)}
                        end={active?.end ?? 0}
                        onError={setError}
                        onChange={(id, cues) => {
                          setAssets((as) =>
                            as.map((a) => (a.id === id ? { ...a, cues } : a)),
                          );
                          setDirty(true);
                        }}
                      />
                    </>
                  )}
                  {tab === "clips" && (
                    <>
                      <button
                        type="button"
                        className="ve-wide"
                        disabled={!asset?.cues.length}
                        onClick={() =>
                          setSuggestions(
                            suggestClips(asset!.cues, asset!.duration),
                          )
                        }
                      >
                        Buscar cortes de unos 30 segundos
                      </button>
                      <p className="ve-hint">
                        Sugerencias por frases de la transcripción. Revisa el
                        contenido y pulsa + para añadir cada corte al montaje.
                      </p>
                      {suggestions.map((s, i) => (
                        <article className="ve-suggestion" key={i}>
                          <small>
                            {seconds(s.start)} — {seconds(s.end)}
                          </small>
                          <p>{s.title}</p>
                          <button
                            type="button"
                            onClick={() => {
                              if (asset) addClip(asset, s);
                            }}
                          >
                            ＋ Añadir este clip
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              if (active)
                                void exportMovie(
                                  [
                                    {
                                      ...active,
                                      id: crypto.randomUUID(),
                                      start: s.start,
                                      end: s.end,
                                    },
                                  ],
                                  `-clip-${i + 1}`,
                                );
                            }}
                          >
                            ↓ Exportar este clip
                          </button>
                        </article>
                      ))}
                    </>
                  )}
                </>
              )}
            </fieldset>
          </div>
        </aside>
        <div className="ve-preview-section">
          <div className="ve-preview-bar">
            <span>Vista previa</span>
            <label>
              Formato
              <select
                aria-label="Formato del video"
                value={aspect}
                disabled={!!busy}
                onChange={(e) => {
                  setAspect(e.target.value as EditorProject["aspect"]);
                  setDirty(true);
                }}
              >
                <option value="9:16">9:16 · Reels</option>
                <option value="16:9">16:9 · Horizontal</option>
                <option value="1:1">1:1 · Cuadrado</option>
              </select>
            </label>
          </div>
          <div className="ve-stage">
            <div
              className="ve-screen"
              style={
                {
                  aspectRatio: aspect.replace(":", "/"),
                  "--ve-aspect":
                    aspect === "9:16" ? 9 / 16 : aspect === "16:9" ? 16 / 9 : 1,
                } as CSSProperties
              }
            >
              {asset && active ? (
                <>
                  {asset.kind === "video" ? (
                    <video
                      key={asset.id}
                      ref={video}
                      src={asset.url}
                      playsInline
                      preload="metadata"
                      style={{ filter: looks[active.look] }}
                      onLoadedMetadata={(e) => {
                        e.currentTarget.currentTime = active.start;
                        e.currentTarget.volume = active.volume;
                        setTime(active.start);
                      }}
                      onTimeUpdate={(e) => {
                        const v = e.currentTarget;
                        setTime(v.currentTime);
                        if (
                          v.currentTime >= active.end ||
                          v.currentTime < active.start - 0.1
                        ) {
                          v.pause();
                          v.currentTime = active.start;
                          setTime(active.start);
                        }
                      }}
                      onPlay={() => setPlaying(true)}
                      onPause={() => setPlaying(false)}
                      onError={() =>
                        setError(
                          "No se puede reproducir el video. Prueba MP4 H.264.",
                        )
                      }
                    />
                  ) : (
                    <img
                      src={asset.url}
                      alt={asset.name}
                      style={{ filter: looks[active.look] }}
                    />
                  )}
                  {active.title && (
                    <span className="ve-title-overlay">{active.title}</span>
                  )}
                  {captions && currentText && (
                    <span
                      className="ve-caption-overlay"
                      data-caption-style={subtitleStyle}
                    >
                      {currentText}
                    </span>
                  )}
                </>
              ) : (
                <div className="ve-empty">
                  <div className="ve-empty-brand">
                    <img
                      src="/editor-app/icon.svg"
                      alt=""
                      width="80"
                      height="80"
                    />
                  </div>
                  <span className="ve-empty-eyebrow">
                    UN ESPACIO. MIL POSIBILIDADES.
                  </span>
                  <h2>
                    Un video.
                    <br />
                    Tu manera de contar.
                  </h2>
                  <p>
                    Sube un video, una imagen
                    <br />o captura tu pantalla.
                  </p>
                  <button
                    type="button"
                    onClick={() => fileInput.current?.click()}
                    disabled={!!busy}
                  >
                    <StudioIcon name="plus" size={18} />
                    Crear mi video
                  </button>
                </div>
              )}
            </div>
          </div>
          <div className="ve-playback">
            <button
              type="button"
              aria-label={playing ? "Pausar clip" : "Reproducir clip"}
              disabled={!active || asset?.kind !== "video" || !!busy}
              onClick={play}
            >
              <StudioIcon name={playing ? "pause" : "play"} size={20} />
            </button>
            <span>
              {seconds(Math.max(0, time - (active?.start ?? 0)))}{" "}
              <small>/ {seconds(active ? clipDuration(active) : 0)}</small>
            </span>
            <input
              aria-label="Posición dentro del clip"
              type="range"
              min={0}
              max={active ? clipDuration(active) : 1}
              step={0.1}
              value={Math.max(
                0,
                Math.min(
                  active ? clipDuration(active) : 1,
                  time - (active?.start ?? 0),
                ),
              )}
              disabled={!active || !!busy}
              onChange={(e) => {
                const t = (active?.start ?? 0) + Number(e.target.value);
                setTime(t);
                if (video.current) video.current.currentTime = t;
              }}
            />
            <small>{aspect} · HD</small>
          </div>
        </div>
        <aside
          ref={inspectorPanel}
          className="ve-inspector"
          role={mobile && inspectorOpen ? "dialog" : undefined}
          aria-modal={mobile && inspectorOpen ? true : undefined}
          aria-label="Ajustes del clip"
          tabIndex={-1}
        >
          <div className="ve-mobile-panel-heading">
            <strong>Ajustes del clip</strong>
            <button
              type="button"
              aria-label="Cerrar ajustes"
              onClick={() => setInspectorOpen(false)}
            >
              <StudioIcon name="close" />
            </button>
          </div>
          <span className="ve-kicker">HAZLO TUYO</span>
          <h2>{active ? "Ajustar clip" : "Todo a tu ritmo"}</h2>
          {active && asset ? (
            <fieldset disabled={!!busy}>
              <p className="ve-selected-name">{asset.name}</p>
              <label className="ve-field">
                Texto sobre el video
                <textarea
                  rows={3}
                  maxLength={180}
                  placeholder="Tu mensaje, tu estilo…"
                  value={active.title}
                  onChange={(e) => changeClip({ title: e.target.value })}
                />
              </label>
              <div className="ve-trim">
                <label className="ve-field">
                  Desde (s)
                  <input
                    key={`${active.id}:start:${active.start}`}
                    required
                    type="number"
                    min={0}
                    max={active.end - 0.2}
                    step="any"
                    defaultValue={active.start}
                    onBlur={(e) => {
                      if (e.currentTarget.checkValidity())
                        changeClip({ start: Number(e.currentTarget.value) });
                    }}
                  />
                  <small>
                    Escribe un inicio entre 0 y {(active.end - 0.2).toFixed(1)}{" "}
                    segundos.
                  </small>
                </label>
                <label className="ve-field">
                  Hasta (s)
                  <input
                    key={`${active.id}:end:${active.end}`}
                    required
                    type="number"
                    min={active.start + 0.2}
                    max={Math.min(
                      asset.duration,
                      MAX_SECONDS - total + clipDuration(active) + active.start,
                    )}
                    step="any"
                    defaultValue={active.end}
                    onBlur={(e) => {
                      if (e.currentTarget.checkValidity())
                        changeClip({ end: Number(e.currentTarget.value) });
                    }}
                  />
                  <small>
                    El final debe superar el inicio y respetar los 5 minutos del
                    montaje.
                  </small>
                </label>
              </div>
              {asset.kind === "video" && (
                <label className="ve-field">
                  Volumen · {Math.round(active.volume * 100)} %
                  <input
                    type="range"
                    min={0}
                    max={1}
                    step={0.05}
                    value={active.volume}
                    onChange={(e) => {
                      changeClip({ volume: Number(e.target.value) });
                      if (video.current)
                        video.current.volume = Number(e.target.value);
                    }}
                  />
                </label>
              )}
              <button
                type="button"
                className="ve-wide"
                disabled={clips.length >= MAX_CLIPS}
                onClick={() => {
                  const parts = splitClip(
                    active,
                    time - active.start,
                    crypto.randomUUID(),
                  );
                  if (!parts) {
                    setError(
                      "Mueve el cursor al punto donde quieras dividir el clip.",
                    );
                    return;
                  }
                  setClips((cs) =>
                    cs.flatMap((c) => (c.id === active.id ? parts : [c])),
                  );
                  setDirty(true);
                }}
              >
                ✂ Dividir en el cursor
              </button>
              <button
                type="button"
                className="ve-text-button ve-danger"
                onClick={removeClip}
              >
                Quitar de la línea de tiempo
              </button>
              <button
                type="button"
                className="ve-wide"
                onClick={() => void exportMovie([active], "-clip")}
              >
                ↓ Exportar solo este clip
              </button>
            </fieldset>
          ) : (
            <p className="ve-hint">
              Selecciona un clip de la línea de tiempo para recortar, ajustar la
              luz o añadir un título.
            </p>
          )}
          <div className="ve-tip">
            <span>✦ Un pequeño consejo</span>
            <p>
              Empieza con lo más interesante. Usa 9:16 para Reels y subtítulos
              para que tu mensaje se entienda sin sonido.
            </p>
          </div>
        </aside>
      </div>
      <section className="ve-timeline" aria-label="Línea de tiempo">
        <header>
          <div>
            <strong>Tu historia</strong>
            <span>
              {clips.length} clips · {seconds(total)}
            </span>
          </div>
          <small>
            Selecciona un clip para editarlo · usa las flechas para cambiar el
            orden
          </small>
        </header>
        <div className="ve-ruler" aria-hidden="true">
          {clips.length ? (
            [0, 0.25, 0.5, 0.75, 1].map((n) => (
              <span key={n}>{seconds(total * n)}</span>
            ))
          ) : (
            <span>Añade tus archivos para empezar a crear</span>
          )}
        </div>
        <div className="ve-track">
          <span className="ve-track-label">▧ VIDEO</span>
          {clips.map((c, i) => {
            const a = assets.find((a) => a.id === c.assetId);
            return (
              <div
                className="ve-timeline-item"
                data-active={c.id === activeId}
                key={c.id}
              >
                <button
                  type="button"
                  className="ve-clip"
                  disabled={!!busy}
                  aria-pressed={c.id === activeId}
                  onClick={() => {
                    choose(c);
                    if (mobile) {
                      setInspectorOpen(true);
                      setPanelOpen(false);
                    }
                  }}
                >
                  <span className="ve-clip-thumb">
                    {a?.kind === "image" ? (
                      <img src={a.url} alt="" loading="lazy" />
                    ) : (
                      <StudioIcon name="play" size={19} />
                    )}
                  </span>
                  <span className="ve-clip-index">
                    {String(i + 1).padStart(2, "0")}
                  </span>
                  <strong>{a?.name}</strong>
                  <small>{seconds(clipDuration(c))}</small>
                </button>
                <div className="ve-order">
                  <button
                    type="button"
                    disabled={!!busy || i === 0}
                    aria-label={`Mover clip ${i + 1} antes`}
                    onClick={() => {
                      setClips((cs) => {
                        const n = [...cs];
                        [n[i - 1], n[i]] = [n[i], n[i - 1]];
                        return n;
                      });
                      setDirty(true);
                    }}
                  >
                    <StudioIcon name="left" size={14} />
                  </button>
                  <button
                    type="button"
                    disabled={!!busy || i === clips.length - 1}
                    aria-label={`Mover clip ${i + 1} después`}
                    onClick={() => {
                      setClips((cs) => {
                        const n = [...cs];
                        [n[i + 1], n[i]] = [n[i], n[i + 1]];
                        return n;
                      });
                      setDirty(true);
                    }}
                  >
                    <StudioIcon name="right" size={14} />
                  </button>
                </div>
              </div>
            );
          })}
          <button
            type="button"
            className="ve-track-add"
            disabled={!!busy}
            onClick={() => {
              setTab("medios");
              fileInput.current?.click();
            }}
            aria-label="Añadir archivos al montaje"
          >
            ＋
          </button>
        </div>
      </section>
      <footer className="ve-footer">
        <span>
          Tu contenido permanece en este equipo ·{" "}
          {dirty ? "Cambios sin guardar" : "Listo para crear"}
        </span>
        <span>
          Exportación local en tiempo real · MP4 si está disponible, WebM en
          otros navegadores
        </span>
        <button
          type="button"
          className="ve-text-button"
          disabled={!!busy}
          onClick={async () => {
            if (
              confirm(
                "¿Eliminar la copia guardada de este proyecto en este navegador? El montaje abierto se conserva.",
              )
            )
              try {
                await deleteProject(userId);
                setDirty(true);
                setMessage("Copia local eliminada.");
              } catch (e) {
                notify(e);
              }
          }}
        >
          Borrar copia local
        </button>
      </footer>
      {busy && (
        <div className="ve-busy" role="status">
          <span className="ve-spinner" />
          <div>
            <strong>{busy}</strong>
            {progress > 0 && <progress max={100} value={progress} />}
            <small>
              {progress > 0
                ? `${progress} %`
                : "Puedes cancelar sin perder tu montaje."}
            </small>
          </div>
          {!busy.startsWith("Importando") &&
            !busy.startsWith("Guardando") &&
            !busy.startsWith("Abriendo") && (
              <button type="button" onClick={cancel}>
                Cancelar
              </button>
            )}
        </div>
      )}
      {reviewId && assets.some((a) => a.recording) && (
        <Recordings
          assets={assets.filter((a) => a.recording)}
          selected={reviewId}
          storageMessage={message}
          storageError={error}
          onSelect={setReviewId}
          onClose={() => setReviewId("")}
          onCompress={(a) => {
            setReviewId("");
            setCompression({ initialAsset: a });
          }}
          onAdd={(a) => {
            addClip(a);
            setReviewId("");
          }}
          onSaveProject={() => {
            void save();
          }}
          onRemove={(a) => {
            if (clips.some((c) => c.assetId === a.id)) {
              setError(
                "Retira primero los clips que usan esta grabación para quitarla.",
              );
              setReviewId("");
              return;
            }
            if (
              !confirm(
                "¿Quitar esta grabación de la biblioteca del proyecto? Los archivos descargados no se borran.",
              )
            )
              return;
            URL.revokeObjectURL(a.url);
            urls.current.delete(a.url);
            setAssets((as) => as.filter((item) => item.id !== a.id));
            setDirty(true);
            setReviewId(
              assets.find((item) => item.recording && item.id !== a.id)?.id ??
                "",
            );
          }}
        />
      )}
      {compression && (
        <VideoCompressor
          assets={assets}
          initialAsset={compression.initialAsset}
          onClose={() => setCompression(null)}
        />
      )}
      {toolsOpen && (
        <StudioTools assets={assets} onClose={() => setToolsOpen(false)} />
      )}
      {capture && canCapture && (
        <ScreenCapture
          onCapture={(file, duration) => {
            void addFiles([file], duration);
          }}
          onClose={() => setCapture(false)}
        />
      )}
    </section>
  );
}
