import { MAX_BYTES, MAX_SECONDS, recordingDimensions } from "./model";

export const compressionPresets = {
  high: {
    label: "Calidad alta",
    detail: "Hasta 1080p · más detalle",
    resolution: 1080,
    bitrate: 3200000,
    audio: 128000,
    ratio: 0.8,
    fps: 30,
  },
  balanced: {
    label: "Equilibrado",
    detail: "Hasta 720p · recomendado",
    resolution: 720,
    bitrate: 1600000,
    audio: 96000,
    ratio: 0.6,
    fps: 24,
  },
  light: {
    label: "Más ligero",
    detail: "Hasta 480p · fácil de compartir",
    resolution: 480,
    bitrate: 650000,
    audio: 64000,
    ratio: 0.4,
    fps: 24,
  },
} as const;
export type CompressionPreset = keyof typeof compressionPresets;

/** Bitrates are targets; only the actual encoded file establishes the final size. */
export function compressionPlan(
  width: number,
  height: number,
  duration: number,
  bytes: number,
  preset: CompressionPreset,
) {
  if (
    !compressionPresets[preset] ||
    !Number.isFinite(duration) ||
    duration < 0.2 ||
    duration > MAX_SECONDS ||
    !Number.isFinite(bytes) ||
    bytes <= 0 ||
    bytes > MAX_BYTES
  )
    throw new Error("Elige un video de hasta 100 MB y cinco minutos.");
  const selected = compressionPresets[preset];
  const size = recordingDimensions(width, height, selected.resolution);
  if (!size) throw new Error("No se pudo leer la resolución del video.");
  const originalBitrate = (bytes * 8) / duration;
  const videoBitsPerSecond = Math.max(
    80000,
    Math.round(
      Math.min(
        selected.bitrate,
        originalBitrate * selected.ratio - selected.audio,
      ),
    ),
  );
  const estimatedBytes = Math.ceil(
    (((videoBitsPerSecond + selected.audio) * duration) / 8) * 1.04 + 4096,
  );
  return {
    size,
    videoBitsPerSecond,
    audioBitsPerSecond: selected.audio,
    frameRate: selected.fps,
    estimatedBytes,
  };
}
export function videoBytes(bytes: number) {
  return bytes < 1048576
    ? `${(bytes / 1024).toFixed(0)} KB`
    : `${(bytes / 1048576).toFixed(1)} MB`;
}
