export type CaptionStyle = "classic" | "accent" | "clean";
export type Cue = { start: number; end: number; text: string };
export type MediaAsset = {
  id: string;
  name: string;
  kind: "video" | "image";
  file: File;
  url: string;
  duration: number;
  cues: Cue[];
  recording?: boolean;
};
export type Clip = {
  id: string;
  assetId: string;
  start: number;
  end: number;
  title: string;
  look: "original" | "luz" | "cine" | "vivo";
  volume: number;
};
export type EditorProject = {
  version: 1;
  name: string;
  aspect: "16:9" | "9:16" | "1:1";
  clips: Clip[];
  assets: Omit<MediaAsset, "url">[];
  captionStyle?: CaptionStyle;
  captionsVisible?: boolean;
};
export const MAX_BYTES = 100 * 1024 * 1024;
export const MAX_SECONDS = 300;
export const MAX_CLIPS = 40;
export const looks = {
  original: "none",
  luz: "brightness(1.1) contrast(1.07) saturate(1.08)",
  cine: "contrast(1.15) saturate(.8) sepia(.12)",
  vivo: "contrast(1.08) saturate(1.3)",
};
export function seconds(value: number) {
  const n = Math.max(0, Number.isFinite(value) ? value : 0);
  return `${Math.floor(n / 60)
    .toString()
    .padStart(2, "0")}:${Math.floor(n % 60)
    .toString()
    .padStart(2, "0")}`;
}
export function clipDuration(clip: Clip) {
  return Math.max(0, clip.end - clip.start);
}
export function projectDuration(clips: Clip[]) {
  return clips.reduce((n, c) => n + clipDuration(c), 0);
}
export function validateClip(c: Clip, a: MediaAsset) {
  return (
    Number.isFinite(c.start) &&
    Number.isFinite(c.end) &&
    c.start >= 0 &&
    c.end - c.start >= 0.2 &&
    c.end <= a.duration &&
    Number.isFinite(c.volume) &&
    c.volume >= 0 &&
    c.volume <= 1
  );
}
export function splitClip(
  c: Clip,
  offset: number,
  newId: string,
): [Clip, Clip] | null {
  if (
    !Number.isFinite(offset) ||
    offset < 0.2 ||
    offset > clipDuration(c) - 0.2
  )
    return null;
  const cut = c.start + offset;
  return [
    { ...c, end: cut },
    { ...c, id: newId, start: cut },
  ];
}
export function normalizeCues(raw: unknown, duration: number): Cue[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .slice(0, 2000)
    .flatMap((v) => {
      if (!v || typeof v.text !== "string" || !Array.isArray(v.timestamp))
        return [];
      const start = Math.max(0, Number(v.timestamp[0])),
        end = Math.min(
          duration,
          v.timestamp[1] == null ? duration : Number(v.timestamp[1]),
        );
      const text = v.text.replace(/\s+/g, " ").trim().slice(0, 500);
      return text &&
        Number.isFinite(start) &&
        Number.isFinite(end) &&
        end > start
        ? [{ start, end, text }]
        : [];
    })
    .sort((a, b) => a.start - b.start);
}
/** Candidate cuts use sentence boundaries from AI transcription, not invented engagement scores. */
export function suggestClips(
  cues: Cue[],
  duration: number,
  target = 30,
): { start: number; end: number; title: string }[] {
  const valid = cues.filter(
    (c) => c.start >= 0 && c.end <= duration && c.end > c.start,
  );
  const out: { start: number; end: number; title: string }[] = [];
  let start = -1,
    end = 0,
    text = "";
  for (const cue of valid) {
    if (start < 0) start = cue.start;
    end = cue.end;
    text += " " + cue.text;
    if (
      end - start >= target ||
      (end - start >= target * 0.6 && /[.!?]$/.test(cue.text.trim()))
    ) {
      out.push({ start, end, title: text.trim().slice(0, 90) });
      start = -1;
      text = "";
    }
    if (out.length >= 10) break;
  }
  if (start >= 0 && end - start >= 2 && out.length < 10)
    out.push({ start, end, title: text.trim().slice(0, 90) });
  return out;
}
export function captionsForTimeline(
  clips: Clip[],
  assets: MediaAsset[],
): Cue[] {
  let offset = 0;
  return clips
    .flatMap((c) => {
      const base = offset;
      offset += clipDuration(c);
      return (assets.find((a) => a.id === c.assetId)?.cues ?? [])
        .filter((q) => q.text.trim() && q.end > c.start && q.start < c.end)
        .map((q) => ({
          start: base + Math.max(0, q.start - c.start),
          end: base + Math.min(clipDuration(c), q.end - c.start),
          text: q.text.replace(/\s+/g, " ").trim(),
        }));
    })
    .sort((a, b) => a.start - b.start);
}
export function srt(cues: Cue[]) {
  const stamp = (n: number) => {
    const ms = Math.round(n * 1000);
    return `${Math.floor(ms / 3600000)
      .toString()
      .padStart(2, "0")}:${Math.floor((ms / 60000) % 60)
      .toString()
      .padStart(2, "0")}:${Math.floor((ms / 1000) % 60)
      .toString()
      .padStart(2, "0")},${(ms % 1000).toString().padStart(3, "0")}`;
  };
  return cues
    .map(
      (c, i) =>
        `${i + 1}\n${stamp(c.start)} --> ${stamp(c.end)}\n${c.text.replace(/-->/g, "→")}\n`,
    )
    .join("\n");
}
export function dimensions(aspect: EditorProject["aspect"]) {
  return aspect === "9:16"
    ? [720, 1280]
    : aspect === "1:1"
      ? [1080, 1080]
      : [1280, 720];
}
export function safeName(name: string) {
  return name.replace(/[^\p{L}\p{N}_-]+/gu, "-").slice(0, 70) || "mi-video";
}

export function recordingDimensions(
  width: number,
  height: number,
  quality: 480 | 720 | 1080,
): [number, number] {
  if (
    !Number.isFinite(width) ||
    !Number.isFinite(height) ||
    width < 2 ||
    height < 2 ||
    width > 16384 ||
    height > 16384 ||
    ![480, 720, 1080].includes(quality)
  )
    throw new Error("Resolución de video inválida.");
  const scale = Math.min(
    1,
    quality / Math.min(width, height),
    1920 / Math.max(width, height),
  );
  return [
    Math.max(2, Math.floor((width * scale) / 2) * 2),
    Math.max(2, Math.floor((height * scale) / 2) * 2),
  ];
}
