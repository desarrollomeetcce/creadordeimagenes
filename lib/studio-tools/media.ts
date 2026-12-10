import {
  audioFormats,
  videoFormats,
  type MediaFormat,
  RUNTIME,
  MAX_MEDIA_BYTES,
  validateFile,
  mediaCommand,
  probeMetadata,
  checkSignal,
} from "./model";
import { safeName } from "../video-editor/model";
export async function convertMedia(
  file: File,
  format: MediaFormat,
  bitrate: 64 | 128 | 192,
  signal: AbortSignal,
  report: (label: string, progress: number) => void,
) {
  validateFile(file, MAX_MEDIA_BYTES);
  checkSignal(signal);
  const ext = file.name.split(".").pop()?.toLowerCase();
  if (
    !ext ||
    !/^(mp3|ogg|oga|opus|m4a|aac|wav|flac|mp4|mov|webm|mkv|avi|m4v|ogv)$/.test(
      ext,
    )
  )
    throw new Error(
      "Usa MP3, OGG/Opus, M4A, AAC, WAV, FLAC o un video MP4/MOV/WebM/MKV/AVI.",
    );
  report("Preparando el motor local (32 MB la primera vez)…", 0);
  const { FFmpeg } = await import("@ffmpeg/ffmpeg");
  checkSignal(signal);
  const ffmpeg = new FFmpeg();
  const runtime = new URL(RUNTIME, window.location.href).href;
  let preparationTimedOut = false;
  let preparationTimer: ReturnType<typeof setTimeout> | undefined;
  let logs = "",
    encoding = false,
    duration = 0;
  const abort = () => ffmpeg.terminate();
  signal.addEventListener("abort", abort, { once: true });
  ffmpeg.on("log", ({ message }) => {
    if (!encoding) logs = (logs + "\n" + message).slice(-32000);
  });
  ffmpeg.on("progress", ({ time }) => {
    if (encoding)
      report(
        "Convirtiendo en tu dispositivo…",
        Math.min(
          99,
          Math.max(0, Math.round((time / 1000000 / duration) * 100)),
        ),
      );
  });
  try {
    preparationTimer = setTimeout(() => {
      preparationTimedOut = true;
      ffmpeg.terminate();
    }, 90000);
    await ffmpeg.load(
      {
        classWorkerURL: runtime + "ffmpeg/worker.js",
        coreURL: runtime + "ffmpeg/ffmpeg-core.js",
        wasmURL: runtime + "ffmpeg/ffmpeg-core.wasm",
      },
      { signal },
    );
    clearTimeout(preparationTimer);
    checkSignal(signal);
    report("Leyendo el archivo…", 0);
    const input = "entrada." + ext,
      output = "salida." + format;
    await ffmpeg.writeFile(input, new Uint8Array(await file.arrayBuffer()), {
      signal,
    });
    await ffmpeg.exec(
      ["-hide_banner", "-protocol_whitelist", "file,pipe,data", "-i", input],
      15000,
      { signal },
    );
    const metadata = probeMetadata(logs);
    duration = metadata.duration;
    if (Object.hasOwn(audioFormats, format) && !metadata.audio)
      throw new Error(
        "El archivo no contiene una pista de audio para convertir.",
      );
    if (Object.hasOwn(videoFormats, format) && !metadata.video)
      throw new Error("Elige un archivo con video para crear MP4, MOV o WebM.");
    encoding = true;
    report("Convirtiendo en tu dispositivo…", 0);
    const code = await ffmpeg.exec(
      mediaCommand(input, output, format, bitrate),
      600000,
      { signal },
    );
    checkSignal(signal);
    if (code !== 0)
      throw new Error(
        "No se pudo convertir este archivo. Prueba otro formato o un archivo más corto.",
      );
    const data = await ffmpeg.readFile(output, "binary", { signal });
    if (
      typeof data === "string" ||
      !data.byteLength ||
      data.byteLength > 128 * 1048576
    )
      throw new Error(
        "El resultado supera 128 MB o está vacío. Prueba un formato más ligero.",
      );
    const mime = Object.hasOwn(audioFormats, format)
      ? audioFormats[format as keyof typeof audioFormats].mime
      : videoFormats[format as keyof typeof videoFormats].mime;
    report("Conversión lista.", 100);
    return new File(
      [new Uint8Array(data).buffer],
      `${safeName(file.name.replace(/\.[^.]+$/, ""))}-convertido.${format}`,
      { type: mime },
    );
  } catch (e) {
    checkSignal(signal);
    if (preparationTimedOut)
      throw new Error(
        "El motor tardó demasiado en prepararse. Comprueba la conexión y vuelve a intentarlo.",
      );
    if (e instanceof Error) throw e;
    throw new Error(
      "No se pudo convertir este archivo. Prueba un formato diferente o un archivo más corto.",
    );
  } finally {
    clearTimeout(preparationTimer);
    signal.removeEventListener("abort", abort);
    ffmpeg.terminate();
  }
}
