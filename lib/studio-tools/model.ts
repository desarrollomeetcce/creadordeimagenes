export const MAX_MEDIA_BYTES = 100 * 1048576;
export const MAX_DOCUMENT_BYTES = 20 * 1048576;
export const MAX_TOOL_PAGES = 100;
export const MAX_TEXT = 100000;
export const RUNTIME = "/api/studio-runtime/tools-1/";
export const audioFormats = {
  mp3: { label: "MP3 · compatible", mime: "audio/mpeg", codec: "libmp3lame" },
  m4a: { label: "M4A · AAC", mime: "audio/mp4", codec: "aac" },
  wav: { label: "WAV · sin compresión", mime: "audio/wav", codec: "pcm_s16le" },
  ogg: { label: "OGG · Vorbis", mime: "audio/ogg", codec: "libvorbis" },
  flac: {
    label: "FLAC · sin pérdida adicional",
    mime: "audio/flac",
    codec: "flac",
  },
} as const;
export const videoFormats = {
  mp4: { label: "MP4 · H.264", mime: "video/mp4" },
  mov: { label: "MOV · QuickTime", mime: "video/quicktime" },
  webm: { label: "WebM · VP8", mime: "video/webm" },
} as const;
export type MediaFormat = keyof typeof audioFormats | keyof typeof videoFormats;
export function validateFile(
  file: Pick<File, "size" | "name">,
  max = MAX_DOCUMENT_BYTES,
) {
  if (!file.size || file.size > max)
    throw new Error(`Elige un archivo de hasta ${max / 1048576} MB.`);
}
export function pagesFromRange(value: string, count: number): number[] {
  if (!Number.isInteger(count) || count < 1 || count > MAX_TOOL_PAGES)
    throw new Error("Admite hasta 100 páginas.");
  if (!value.trim()) return Array.from({ length: count }, (_, i) => i);
  const pages: number[] = [];
  for (const part of value.split(",")) {
    const m = part.trim().match(/^(\d+)(?:\s*-\s*(\d+))?$/);
    if (!m) throw new Error("Usa páginas como 1-3, 5, 4.");
    const start = Number(m[1]),
      end = Number(m[2] ?? m[1]);
    if (
      start < 1 ||
      end < start ||
      end > count ||
      pages.length + end - start + 1 > MAX_TOOL_PAGES
    )
      throw new Error(
        "El rango está fuera del documento o supera 100 páginas.",
      );
    for (let n = start; n <= end; n++) pages.push(n - 1);
  }
  return pages;
}
export function mediaCommand(
  input: string,
  output: string,
  format: MediaFormat,
  bitrate: 64 | 128 | 192 = 128,
) {
  if (
    !Object.hasOwn(audioFormats, format) &&
    !Object.hasOwn(videoFormats, format)
  )
    throw new Error("Formato no compatible.");
  if (![64, 128, 192].includes(bitrate)) throw new Error("Calidad inválida.");
  const base = [
    "-hide_banner",
    "-protocol_whitelist",
    "file,pipe,data",
    "-i",
    input,
    "-map_metadata",
    "-1",
  ];
  if (Object.hasOwn(audioFormats, format)) {
    const codec = audioFormats[format as keyof typeof audioFormats].codec;
    return [
      ...base,
      "-map",
      "0:a:0",
      "-vn",
      "-c:a",
      codec,
      "-ar",
      "44100",
      "-ac",
      "2",
      ...(format === "wav" || format === "flac" ? [] : ["-b:a", `${bitrate}k`]),
      output,
    ];
  }
  const scale =
    "scale=w='min(1280,iw)':h='min(1280,ih)':force_original_aspect_ratio=decrease:force_divisible_by=2";
  return [
    ...base,
    "-map",
    "0:v:0",
    "-map",
    "0:a:0?",
    "-vf",
    scale,
    "-r",
    "30",
    ...(format === "webm"
      ? [
          "-c:v",
          "libvpx",
          "-b:v",
          "1200k",
          "-deadline",
          "realtime",
          "-cpu-used",
          "8",
          "-c:a",
          "libvorbis",
        ]
      : [
          "-c:v",
          "libx264",
          "-preset",
          "ultrafast",
          "-crf",
          "25",
          "-maxrate",
          "1200k",
          "-bufsize",
          "2400k",
          "-pix_fmt",
          "yuv420p",
          "-c:a",
          "aac",
          "-movflags",
          "+faststart",
          ...(format === "mov" ? ["-f", "mov"] : []),
        ]),
    "-b:a",
    "128k",
    output,
  ];
}
export function probeMetadata(logs: string) {
  const m = logs.match(/Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/);
  const duration = m
    ? Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3])
    : NaN;
  if (!Number.isFinite(duration) || duration <= 0 || duration > 600)
    throw new Error("Usa un archivo con duración válida de hasta 10 minutos.");
  return {
    duration,
    audio: /Stream[^\n]*Audio:/.test(logs),
    video: /Stream[^\n]*Video:/.test(logs),
  };
}
export function checkSignal(signal?: AbortSignal) {
  if (signal?.aborted)
    throw new DOMException("Operación cancelada.", "AbortError");
}
