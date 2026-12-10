import { checkSignal, validateFile } from "./model";
import { safeName } from "../video-editor/model";
export async function readImage(file: File) {
  validateFile(file);
  if (!/^image\/(png|jpeg|webp)$/.test(file.type))
    throw new Error("Elige JPG, PNG o WebP.");
  const url = URL.createObjectURL(file),
    image = new Image();
  try {
    image.src = url;
    await image.decode();
    if (image.naturalWidth * image.naturalHeight > 40000000)
      throw new Error("La imagen supera 40 megapíxeles.");
    return { image, close: () => URL.revokeObjectURL(url) };
  } catch (e) {
    URL.revokeObjectURL(url);
    throw e;
  }
}
export async function imageConvert(
  file: File,
  format: "png" | "jpeg" | "webp",
  maxSide: number,
  quality: number,
  signal?: AbortSignal,
) {
  if (
    ![640, 1280, 1920, 4096].includes(maxSide) ||
    !Number.isFinite(quality) ||
    quality < 0.5 ||
    quality > 1
  )
    throw new Error("Parámetros de imagen inválidos.");
  const { image, close } = await readImage(file);
  try {
    checkSignal(signal);
    const scale = Math.min(
        1,
        maxSide / Math.max(image.naturalWidth, image.naturalHeight),
      ),
      canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
    const ctx = canvas.getContext("2d")!;
    if (format === "jpeg") {
      ctx.fillStyle = "white";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
    }
    ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
    const blob = await canvasBlob(canvas, "image/" + format, quality);
    checkSignal(signal);
    if (blob.type !== "image/" + format)
      throw new Error("El navegador no permite exportar ese formato.");
    return new File(
      [blob],
      safeName(file.name.replace(/\.[^.]+$/, "")) +
        "-convertido." +
        (format === "jpeg" ? "jpg" : format),
      { type: blob.type },
    );
  } finally {
    close();
  }
}
export function canvasBlob(
  canvas: HTMLCanvasElement,
  type = "image/png",
  quality = 0.9,
) {
  return new Promise<Blob>((resolve, reject) =>
    canvas.toBlob(
      (b) =>
        b ? resolve(b) : reject(new Error("No se pudo crear la imagen.")),
      type,
      quality,
    ),
  );
}
export async function imagesPdf(files: File[], signal?: AbortSignal) {
  if (
    !files.length ||
    files.length > 30 ||
    files.reduce((s, f) => s + f.size, 0) > 40 * 1048576
  )
    throw new Error("Usa hasta 30 imágenes y 40 MB en total.");
  const { PDFDocument } = await import("pdf-lib"),
    doc = await PDFDocument.create();
  for (const file of files) {
    checkSignal(signal);
    const { image, close } = await readImage(file);
    try {
      const scale = Math.min(
          1,
          2000 / Math.max(image.naturalWidth, image.naturalHeight),
        ),
        canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
      canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
      canvas
        .getContext("2d")!
        .drawImage(image, 0, 0, canvas.width, canvas.height);
      const blob = await canvasBlob(canvas),
        embedded = await doc.embedPng(await blob.arrayBuffer()),
        p = doc.addPage([canvas.width, canvas.height]);
      p.drawImage(embedded, {
        x: 0,
        y: 0,
        width: canvas.width,
        height: canvas.height,
      });
    } finally {
      close();
    }
  }
  checkSignal(signal);
  const data = await doc.save();
  return new File([new Uint8Array(data).buffer], "imagenes.pdf", {
    type: "application/pdf",
  });
}
