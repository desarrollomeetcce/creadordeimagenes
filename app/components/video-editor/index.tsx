"use client";
import { useEffect, useRef, useState } from "react";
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
import { ScreenCapture } from "./capture";
import "./video-editor.css";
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
    [consent, setConsent] = useState(false),
    [language, setLanguage] = useState("spanish");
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
    currentCue = asset?.cues.find((c) => c.start <= time && c.end > time);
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
    if (!dirty && !busy) return;
    const leave = (e: BeforeUnloadEvent) => {
      e.preventDefault();
    };
    const ask = (e: Event) => {
      if (
        !confirm(
          busy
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
  }, [dirty, busy]);
  function notify(e: unknown) {
    if (alive.current)
      setError(
        e instanceof Error ? e.message : "No se pudo completar la operación.",
      );
  }
  function validateTrims() {
    const invalid = editor.current?.querySelector<HTMLInputElement>(
      ".ve-trim input:invalid",
    );
    if (invalid) {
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
    setDirty(true);
  }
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
      );
      if (alive.current) {
        download(
          blob,
          `${safeName(name)}${suffix}.${blob.type.includes("mp4") ? "mp4" : "webm"}`,
        );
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
      className="ve-editor"
      aria-label="Editor de video"
      data-standalone={standalone}
    >
      <header className="ve-header">
        <div className="ve-logo" aria-hidden="true">
          ✦
        </div>
        <div className="ve-project-name">
          <span className="ve-kicker">ESTUDIO · VIDEO</span>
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
        <span className="ve-local">● Archivos en tu equipo</span>
        <div className="ve-header-actions">
          <button
            type="button"
            disabled={!!busy}
            onClick={() => void restore()}
          >
            Abrir
          </button>
          <button
            type="button"
            disabled={!!busy || !assets.length}
            onClick={() => void save()}
          >
            Guardar proyecto{dirty ? " ·" : ""}
          </button>
          <a
            className="ve-install"
            href="/editor-app"
            target="_blank"
            rel="noopener noreferrer"
          >
            ↓ Instalar app
          </a>
          <button
            type="button"
            className="ve-primary"
            disabled={!!busy || !clips.length}
            onClick={() => void exportMovie()}
          >
            Exportar ↗
          </button>
        </div>
      </header>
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
      <div className="ve-workbench">
        <aside className="ve-library">
          <nav className="ve-tabs" aria-label="Herramientas de edición">
            {(
              [
                ["medios", "▧", "Medios"],
                ["estilo", "◐", "Estilo"],
                ["subtitulos", "T", "Subtítulos"],
                ["clips", "✦", "Clips IA"],
              ] as const
            ).map(([id, icon, title]) => (
              <button
                type="button"
                key={id}
                aria-pressed={tab === id}
                onClick={() => setTab(id)}
              >
                <span aria-hidden="true">{icon}</span>
                {title}
              </button>
            ))}
          </nav>
          <div className="ve-tool-panel">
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
                    <span>＋</span>
                    <strong>Subir videos o imágenes</strong>
                    <small>MP4, MOV, WebM · JPG, PNG, WebP</small>
                  </button>
                  <input
                    className="sr-only"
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
                  <button
                    type="button"
                    className="ve-capture-button"
                    onClick={() => setCapture(true)}
                  >
                    ▣ Capturar pantalla o ventana
                  </button>
                  <div className="ve-assets">
                    {assets.map((a) => (
                      <article className="ve-asset" key={a.id}>
                        <div className="ve-asset-thumb">
                          {a.kind === "image" ? (
                            <img src={a.url} alt="" loading="lazy" />
                          ) : (
                            <video
                              src={a.url}
                              muted
                              preload="metadata"
                              playsInline
                            />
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
                  <span className="ve-ai-badge">✦ IA EN TU EQUIPO</span>
                  <h2>
                    {tab === "clips"
                      ? "De un video a varios clips"
                      : "Tu voz, en palabras"}
                  </h2>
                  <p className="ve-hint">
                    Transcribe el clip seleccionado para crear subtítulos y
                    sugerir cortes por frases. Puedes editar todo antes de
                    exportar.
                  </p>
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
                    Permitir descargar el modelo de voz local (aprox. 80 MB la
                    primera vez). Tu audio se procesa en este equipo.
                  </label>
                  <button
                    type="button"
                    className="ve-primary ve-wide"
                    disabled={!active || asset?.kind !== "video" || !consent}
                    onClick={() => void transcribe()}
                  >
                    ✦ Generar subtítulos con IA
                  </button>
                  <p className="ve-hint">
                    Máximo 2 minutos por tramo. Puedes cancelar; la velocidad
                    depende de tu equipo. Revisa los nombres propios.
                  </p>
                  {tab === "subtitulos" && (
                    <>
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
                      <div className="ve-cues">
                        {asset?.cues.map((cue, i) => (
                          <label className="ve-cue" key={`${i}:${cue.start}`}>
                            <span>
                              {seconds(cue.start)} — {seconds(cue.end)}
                            </span>
                            <textarea
                              maxLength={500}
                              rows={2}
                              value={cue.text}
                              onChange={(e) => {
                                const text = e.target.value;
                                setAssets((as) =>
                                  as.map((a) =>
                                    a.id === asset.id
                                      ? {
                                          ...a,
                                          cues: a.cues.map((c, index) =>
                                            index === i ? { ...c, text } : c,
                                          ),
                                        }
                                      : a,
                                  ),
                                );
                                setDirty(true);
                              }}
                            />
                          </label>
                        ))}
                      </div>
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
              style={{ aspectRatio: aspect.replace(":", "/") }}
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
                  {captions && currentCue && (
                    <span className="ve-caption-overlay">
                      {currentCue.text}
                    </span>
                  )}
                </>
              ) : (
                <div className="ve-empty">
                  <span>✦</span>
                  <h2>
                    Tu próxima gran idea
                    <br />
                    empieza aquí.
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
                    ＋ Crear mi video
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
              {playing ? "Ⅱ" : "▶"}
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
        <aside className="ve-inspector">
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
          00:00<span>00:30</span>
          <span>01:00</span>
          <span>01:30</span>
          <span>02:00</span>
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
                  onClick={() => choose(c)}
                >
                  <span>{String(i + 1).padStart(2, "0")}</span>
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
                    ←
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
                    →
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
      {capture && (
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
