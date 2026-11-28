import type { CaptionStyle, Cue } from "./model";
export const captionStyles = {
  classic: {
    name: "Clásico",
    color: "#ffffff",
    background: "rgba(0,0,0,.7)",
    fontScale: 0.037,
    outline: false,
  },
  accent: {
    name: "Destacado",
    color: "#ffe277",
    background: "rgba(20,15,28,.88)",
    fontScale: 0.045,
    outline: false,
  },
  clean: {
    name: "Limpio",
    color: "#ffffff",
    background: "transparent",
    fontScale: 0.04,
    outline: true,
  },
} as const;
export function captionStyle(value: unknown): CaptionStyle {
  return typeof value === "string" && Object.hasOwn(captionStyles, value)
    ? (value as CaptionStyle)
    : "classic";
}
export function activeCaption(cues: Cue[], time: number) {
  return cues
    .filter((c) => c.start <= time && c.end > time)
    .map((c) => c.text.trim())
    .filter(Boolean)
    .join(" ");
}
const time = (value: string) => {
  const match = /^(?:(\d{1,}):)?([0-5]\d):([0-5]\d)[,.](\d{3})$/.exec(value);
  if (!match)
    throw new Error(
      "Usa tiempos HH:MM:SS,mmm o MM:SS.mmm en el archivo de subtítulos.",
    );
  return (
    Number(match[1] ?? 0) * 3600 +
    Number(match[2]) * 60 +
    Number(match[3]) +
    Number(match[4]) / 1000
  );
};
/** Bounded text-only SRT/WebVTT import. Never executes HTML, CSS or cue settings. */
export function parseSubtitleFile(text: string, duration: number): Cue[] {
  if (new TextEncoder().encode(text).length > 262144)
    throw new Error("El archivo de subtítulos supera 256 KB.");
  if (!Number.isFinite(duration) || duration <= 0)
    throw new Error("Selecciona un video válido antes de importar.");
  const normalized = text
      .replace(/^\uFEFF/, "")
      .replace(/\r\n?/g, "\n")
      .trim(),
    isVtt = /^WEBVTT(?:\s|$)/.test(normalized);
  const blocks = normalized.split(/\n[\t ]*\n/);
  const cues: Cue[] = [];
  for (const block of blocks) {
    if (isVtt && /^(WEBVTT|NOTE|STYLE|REGION)(?:\s|$)/.test(block)) continue;
    const lines = block.split("\n"),
      at = lines.findIndex((line) => line.includes("-->"));
    if (at < 0 || at > 1)
      throw new Error(
        `El bloque ${cues.length + 1} no contiene tiempos válidos.`,
      );
    const stamps = /^(\S+)\s+-->\s+(\S+)(?:\s+.*)?$/.exec(lines[at].trim());
    if (!stamps)
      throw new Error(`Revisa los tiempos del subtítulo ${cues.length + 1}.`);
    const start = time(stamps[1]),
      end = time(stamps[2]);
    if (start < 0 || start >= duration || end <= start || end > duration + 0.05)
      throw new Error(
        `El subtítulo ${cues.length + 1} debe estar entre 0 y ${duration.toFixed(1)} segundos, con final posterior al inicio.`,
      );
    const content = lines
      .slice(at + 1)
      .join(" ")
      .replace(/<\/?(?:b|i|u|font)(?:\s[^>]*)?>/gi, "")
      .replace(/\s+/g, " ")
      .trim();
    if (!content || content.length > 500)
      throw new Error(
        `El subtítulo ${cues.length + 1} debe contener entre 1 y 500 caracteres.`,
      );
    cues.push({ start, end: Math.min(end, duration), text: content });
    if (cues.length > 1000)
      throw new Error("Puedes importar hasta 1000 subtítulos por video.");
  }
  if (!cues.length)
    throw new Error("No se encontraron subtítulos en el archivo.");
  return cues.sort((a, b) => a.start - b.start);
}
export function webvtt(cues: Cue[]) {
  const stamp = (seconds: number) => {
    const value = Math.round(seconds * 1000);
    return `${Math.floor(value / 3600000)
      .toString()
      .padStart(2, "0")}:${Math.floor((value / 60000) % 60)
      .toString()
      .padStart(2, "0")}:${Math.floor((value / 1000) % 60)
      .toString()
      .padStart(2, "0")}.${(value % 1000).toString().padStart(3, "0")}`;
  };
  return (
    "WEBVTT\n\n" +
    cues
      .filter((c) => c.text.trim())
      .map(
        (c, i) =>
          `${i + 1}\n${stamp(c.start)} --> ${stamp(c.end)}\n${c.text
            .replace(/-->/g, "→")
            .replace(/&/g, "&amp;")
            .replace(/</g, "&lt;")
            .replace(/>/g, "&gt;")
            .replace(/\n\s*\n/g, "\n")}\n`,
      )
      .join("\n")
  );
}
