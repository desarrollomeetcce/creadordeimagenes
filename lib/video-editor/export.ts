import {
  dimensions,
  looks,
  projectDuration,
  clipDuration,
  MAX_BYTES,
  MAX_SECONDS,
  validateClip,
  type CaptionStyle,
  type Clip,
  type MediaAsset,
  type EditorProject,
} from "./model";
import { captionStyles, activeCaption } from "./captions";
import { eventReady, recordingMime, finalizeRecording } from "./media";
function overlay(
  ctx: CanvasRenderingContext2D,
  text: string,
  w: number,
  h: number,
  subtitle = false,
  style: CaptionStyle = "classic",
) {
  if (!text.trim()) return;
  const theme = captionStyles[style];
  const font = Math.round(w * (subtitle ? theme.fontScale : 0.055));
  ctx.font = `700 ${font}px system-ui`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  const lines: string[] = [];
  let line = "";
  for (const word of text.slice(0, 500).split(/\s+/)) {
    if (ctx.measureText(line + " " + word).width > w * 0.82 && line) {
      lines.push(line);
      line = word;
    } else line += (line ? " " : "") + word;
  }
  if (line) lines.push(line);
  const shown = lines.slice(0, 4),
    lineHeight = font * 1.35,
    y = subtitle ? h * 0.83 - (shown.length * lineHeight) / 2 : h * 0.14;
  ctx.fillStyle = subtitle ? theme.background : "rgba(0,0,0,.7)";
  ctx.fillRect(
    w * 0.06,
    y - lineHeight / 2,
    w * 0.88,
    shown.length * lineHeight + 10,
  );
  ctx.fillStyle = subtitle ? theme.color : "#fff";
  shown.forEach((l, i) => {
    if (subtitle && theme.outline) {
      ctx.strokeStyle = "#111019";
      ctx.lineWidth = Math.max(2, w * 0.004);
      ctx.lineJoin = "round";
      ctx.strokeText(l, w / 2, y + i * lineHeight, w * 0.84);
    }
    ctx.fillText(l, w / 2, y + i * lineHeight, w * 0.84);
  });
}
export async function exportVideo(
  clips: Clip[],
  assets: MediaAsset[],
  aspect: EditorProject["aspect"],
  captions: boolean,
  signal: AbortSignal,
  progress: (value: number) => void,
  style: CaptionStyle = "classic",
  outputSize?: [number, number],
  encoding?: {
    videoBitsPerSecond: number;
    audioBitsPerSecond: number;
    frameRate: number;
  },
) {
  if (
    encoding &&
    (!Number.isInteger(encoding.videoBitsPerSecond) ||
      encoding.videoBitsPerSecond < 80000 ||
      encoding.videoBitsPerSecond > 8000000 ||
      !Number.isInteger(encoding.audioBitsPerSecond) ||
      encoding.audioBitsPerSecond < 32000 ||
      encoding.audioBitsPerSecond > 256000 ||
      ![15, 24, 30].includes(encoding.frameRate))
  )
    throw new Error("Parámetros de compresión inválidos.");
  if (
    outputSize &&
    (outputSize.some(
      (v) => !Number.isInteger(v) || v < 2 || v > 1920 || v % 2 !== 0,
    ) ||
      outputSize[0] * outputSize[1] > 2073600)
  )
    throw new Error("Resolución de exportación inválida.");
  const total = projectDuration(clips);
  if (
    !clips.length ||
    total > MAX_SECONDS ||
    clips.some((c) => {
      const a = assets.find((a) => a.id === c.assetId);
      return !a || !validateClip(c, a);
    })
  )
    throw new Error(
      "Revisa los cortes. El montaje debe durar hasta cinco minutos.",
    );
  if (!window.MediaRecorder)
    throw new Error(
      "Este navegador no permite exportar. Usa Chrome o Edge actualizado.",
    );
  const mimeType = recordingMime();
  if (!mimeType)
    throw new Error("No hay un formato de exportación compatible.");
  const [w, h] = outputSize ?? dimensions(aspect),
    canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d")!;
  const stream = canvas.captureStream(encoding?.frameRate ?? 30),
    audio = new AudioContext(),
    dest = audio.createMediaStreamDestination();
  await audio.resume();
  dest.stream.getAudioTracks().forEach((t) => stream.addTrack(t));
  const recorder = new MediaRecorder(stream, {
    mimeType,
    videoBitsPerSecond: encoding?.videoBitsPerSecond ?? 2400000,
    ...(encoding ? { audioBitsPerSecond: encoding.audioBitsPerSecond } : {}),
  });
  let chunks: Blob[] = [],
    bytes = 0,
    failure: Error | undefined,
    video: HTMLVideoElement | undefined,
    animation = 0;
  const finish = new Promise<Blob>((resolve, reject) => {
    recorder.ondataavailable = (e) => {
      if (bytes + e.data.size > MAX_BYTES) {
        failure = new Error("La exportación superó 100 MB. Acorta el montaje.");
        if (recorder.state !== "inactive") recorder.stop();
        return;
      }
      bytes += e.data.size;
      chunks.push(e.data);
    };
    recorder.onerror = () => {
      failure = new Error("El navegador no pudo codificar el video.");
    };
    recorder.onstop = () => {
      failure ? reject(failure) : resolve(new Blob(chunks, { type: mimeType }));
    };
  });
  // Attach immediately so aborts never leave an unhandled rejected promise.
  void finish.catch(() => undefined);
  const abort = () => {
    failure ??= new Error("Exportación cancelada.");
    video?.pause();
    if (recorder.state !== "inactive") recorder.stop();
  };
  signal.addEventListener("abort", abort, { once: true });
  try {
    if (signal.aborted) throw new Error("Exportación cancelada.");
    recorder.start(500);
    recorder.pause();
    let elapsed = 0;
    for (const clip of clips) {
      if (signal.aborted || failure)
        throw failure ?? new Error("Exportación cancelada.");
      const asset = assets.find((a) => a.id === clip.assetId)!;
      let source: CanvasImageSource,
        sound: MediaElementAudioSourceNode | undefined;
      if (asset.kind === "video") {
        video = document.createElement("video");
        video.playsInline = true;
        video.preload = "auto";
        video.src = asset.url;
        await eventReady(video, "loadeddata", signal);
        if (clip.start > 0) {
          video.currentTime = clip.start;
          await eventReady(video, "seeked", signal);
        }
        sound = audio.createMediaElementSource(video);
        const gain = audio.createGain();
        gain.gain.value = clip.volume;
        sound.connect(gain);
        gain.connect(dest);
        await video.play();
        source = video;
      } else {
        const image = new Image();
        image.src = asset.url;
        await image.decode();
        source = image;
      }
      if (recorder.state === "paused") recorder.resume();
      const beginning = performance.now(),
        duration = clipDuration(clip),
        currentVideo = video;
      await new Promise<void>((resolve, reject) => {
        const draw = () => {
          if (signal.aborted || failure)
            return reject(failure ?? new Error("Exportación cancelada."));
          const t = currentVideo
            ? currentVideo.currentTime - clip.start
            : (performance.now() - beginning) / 1000;
          if (t >= duration || currentVideo?.ended) return resolve();
          if (currentVideo?.error)
            return reject(new Error("Error al leer el video."));
          if (performance.now() - beginning > (duration + 30) * 1000)
            return reject(new Error("El video dejó de responder."));
          const sw =
              currentVideo?.videoWidth ??
              (source as HTMLImageElement).naturalWidth,
            sh =
              currentVideo?.videoHeight ??
              (source as HTMLImageElement).naturalHeight;
          const scale = Math.min(w / sw, h / sh);
          ctx.filter = "none";
          ctx.fillStyle = "#10131b";
          ctx.fillRect(0, 0, w, h);
          ctx.filter = looks[clip.look];
          ctx.drawImage(
            source,
            (w - sw * scale) / 2,
            (h - sh * scale) / 2,
            sw * scale,
            sh * scale,
          );
          ctx.filter = "none";
          overlay(ctx, clip.title, w, h);
          if (captions) {
            const text = activeCaption(asset.cues, clip.start + t);
            if (text) overlay(ctx, text, w, h, true, style);
          }
          progress(Math.min(99, Math.floor(((elapsed + t) / total) * 100)));
          animation = requestAnimationFrame(draw);
        };
        draw();
      });
      if (recorder.state === "recording") recorder.pause();
      video?.pause();
      sound?.disconnect();
      video?.removeAttribute("src");
      video?.load();
      video = undefined;
      elapsed += duration;
    }
    if (recorder.state !== "inactive") recorder.stop();
    const result = await finish;
    progress(100);
    const finalized = await finalizeRecording(result, total);
    if (signal.aborted) throw new Error("Exportación cancelada.");
    return finalized;
  } catch (e) {
    failure = e instanceof Error ? e : new Error("No se pudo exportar.");
    if (recorder.state !== "inactive") recorder.stop();
    throw failure;
  } finally {
    cancelAnimationFrame(animation);
    signal.removeEventListener("abort", abort);
    video?.pause();
    video?.removeAttribute("src");
    video?.load();
    stream.getTracks().forEach((t) => t.stop());
    await audio.close();
    chunks = [];
  }
}
