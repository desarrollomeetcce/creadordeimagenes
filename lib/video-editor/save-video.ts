import { download } from "./media";
type WritableFile = {
  createWritable: () => Promise<{
    write: (file: Blob) => Promise<void>;
    close: () => Promise<void>;
    abort: () => Promise<void>;
  }>;
};
type SaveWindow = Window & {
  showSaveFilePicker?: (options: {
    suggestedName: string;
    types: { description: string; accept: Record<string, string[]> }[];
  }) => Promise<WritableFile>;
};
export function canChooseSaveLocation() {
  return typeof (window as SaveWindow).showSaveFilePicker === "function";
}
/** Call directly from the user's click, before asynchronous rendering or other work. */
export async function saveVideoFile(file: File) {
  const picker = (window as SaveWindow).showSaveFilePicker;
  if (!picker) {
    download(file, file.name);
    return "download" as const;
  }
  const mp4 = file.type.includes("mp4");
  const handle = await picker.call(window, {
    suggestedName: file.name,
    types: [
      {
        description: mp4 ? "Video MP4" : "Video WebM",
        accept: {
          [mp4 ? "video/mp4" : "video/webm"]: [mp4 ? ".mp4" : ".webm"],
        },
      },
    ],
  });
  const target = await handle.createWritable();
  try {
    await target.write(file);
    await target.close();
  } catch (error) {
    try {
      await target.abort();
    } catch {}
    throw error;
  }
  return "saved" as const;
}
