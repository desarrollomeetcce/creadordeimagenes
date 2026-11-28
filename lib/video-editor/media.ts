import { preserveWebmCluster } from "./webm";
import { MAX_BYTES, MAX_SECONDS, type MediaAsset } from "./model";
export function download(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob),
    a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}
export async function importMedia(file: File): Promise<MediaAsset> {
  if (
    !file.size ||
    file.size > MAX_BYTES ||
    !/^(image\/(png|jpeg|webp)|video\/(mp4|webm|quicktime))$/.test(file.type)
  )
    throw new Error("Elige JPG, PNG, WebP, MP4, WebM o MOV de hasta 100 MB.");
  const kind = file.type.startsWith("image/") ? "image" : "video",
    url = URL.createObjectURL(file);
  try {
    let duration = MAX_SECONDS;
    if (kind === "image") {
      const image = new Image();
      image.src = url;
      await image.decode();
      if (image.naturalWidth * image.naturalHeight > 40000000)
        throw new Error("La imagen supera 40 megapíxeles.");
    } else {
      const v = document.createElement("video");
      try {
        v.preload = "metadata";
        v.src = url;
        await eventReady(v, "loadedmetadata");
        duration = v.duration;
        if (
          !Number.isFinite(duration) ||
          duration <= 0 ||
          duration > MAX_SECONDS
        )
          throw new Error(
            "Importa videos de hasta cinco minutos con duración válida. Si es una grabación WebM, recórtala o conviértela a MP4 primero.",
          );
      } finally {
        v.removeAttribute("src");
        v.load();
      }
    }
    return {
      id: crypto.randomUUID(),
      kind,
      url,
      file,
      name: file.name,
      duration,
      cues: [],
    };
  } catch (e) {
    URL.revokeObjectURL(url);
    throw e;
  }
}
export function eventReady(
  element: HTMLMediaElement,
  type: string,
  signal?: AbortSignal,
) {
  return new Promise<void>((resolve, reject) => {
    const timer = setTimeout(
      () =>
        done(
          new Error(
            "El video tardó demasiado en responder. Prueba un MP4 H.264.",
          ),
        ),
      15000,
    );
    const cleanup = () => {
      clearTimeout(timer);
      element.removeEventListener(type, success);
      element.removeEventListener("error", failure);
      signal?.removeEventListener("abort", aborted);
    };
    const done = (err?: Error) => {
      cleanup();
      err ? reject(err) : resolve();
    };
    const success = () => done(),
      failure = () =>
        done(new Error("No se puede leer este video. Prueba MP4 con H.264.")),
      aborted = () => done(new Error("Operación cancelada."));
    element.addEventListener(type, success, { once: true });
    element.addEventListener("error", failure, { once: true });
    signal?.addEventListener("abort", aborted, { once: true });
    if (signal?.aborted) aborted();
  });
}
export async function audioSamples(file: File, start: number, end: number) {
  if (end - start > 120)
    throw new Error("Para IA selecciona un tramo de hasta dos minutos.");
  const ctx = new AudioContext();
  try {
    const buffer = await ctx.decodeAudioData(await file.arrayBuffer());
    const first = Math.floor(start * buffer.sampleRate),
      length = Math.min(
        buffer.length - first,
        Math.ceil((end - start) * buffer.sampleRate),
      );
    if (length <= 0) throw new Error("Este tramo no contiene audio.");
    const offline = new OfflineAudioContext(
        1,
        Math.ceil((length / buffer.sampleRate) * 16000),
        16000,
      ),
      src = offline.createBufferSource();
    const mono = offline.createBuffer(1, length, buffer.sampleRate),
      samples = mono.getChannelData(0);
    for (let channel = 0; channel < buffer.numberOfChannels; channel++) {
      const values = buffer.getChannelData(channel);
      for (let i = 0; i < length; i++)
        samples[i] += values[first + i] / buffer.numberOfChannels;
    }
    src.buffer = mono;
    src.connect(offline.destination);
    src.start();
    return (await offline.startRendering()).getChannelData(0);
  } finally {
    await ctx.close();
  }
}
export function recordingMime() {
  return [
    "video/mp4;codecs=avc1.42001E,mp4a.40.2",
    "video/webm;codecs=vp9,opus",
    "video/webm;codecs=vp8,opus",
    "video/webm",
    "video/mp4",
  ].find((t) => MediaRecorder.isTypeSupported(t));
}

export async function finalizeRecording(blob: Blob, duration: number) {
  if (!blob.type.includes("webm")) return blob;
  const { fixWebmDuration } = await import("@fix-webm-duration/fix");
  const fixed = await fixWebmDuration(blob, duration * 1000, { logger: false });
  return preserveWebmCluster(blob, fixed);
}
