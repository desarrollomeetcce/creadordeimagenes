import {
  MAX_DOCUMENT_BYTES,
  MAX_TOOL_PAGES,
  MAX_TEXT,
  RUNTIME,
  validateFile,
  pagesFromRange,
  checkSignal,
} from "./model";
import { safeName } from "../video-editor/model";
import type { PDFDocument, PDFFont } from "pdf-lib";

let fontBytes: Promise<ArrayBuffer> | undefined;
async function fontFor(doc: PDFDocument) {
  const kit = (await import("@pdf-lib/fontkit")).default;
  doc.registerFontkit(kit);
  fontBytes ??= fetch(RUNTIME + "DejaVuSans.ttf")
    .then((r) => {
      if (!r.ok)
        throw new Error("No se pudo preparar la fuente del documento.");
      return r.arrayBuffer();
    })
    .catch((e) => {
      fontBytes = undefined;
      throw e;
    });
  return doc.embedFont(await fontBytes, { subset: true });
}
const xml = (s: string) =>
  s.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "").replace(
    /[<>&"']/g,
    (c) =>
      ({
        "<": "&lt;",
        ">": "&gt;",
        "&": "&amp;",
        '"': "&quot;",
        "'": "&apos;",
      })[c]!,
  );
function checkText(text: string) {
  if (!text.trim())
    throw new Error(
      "El documento no contiene texto editable. Un PDF escaneado necesita OCR; puedes usar las herramientas de páginas.",
    );
  if (text.length > MAX_TEXT)
    throw new Error("El documento supera 100.000 caracteres.");
}
export async function textDocx(
  text: string,
  title: string,
  signal?: AbortSignal,
) {
  checkText(text);
  checkSignal(signal);
  const JSZip = (await import("jszip")).default,
    zip = new JSZip();
  zip.file(
    "[Content_Types].xml",
    '<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>',
  );
  zip.file(
    "_rels/.rels",
    '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>',
  );
  const paragraphs = text
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map(
      (line) =>
        '<w:p><w:r><w:t xml:space="preserve">' +
        xml(line) +
        "</w:t></w:r></w:p>",
    )
    .join("");
  zip.file(
    "word/document.xml",
    '<?xml version="1.0" encoding="UTF-8"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>' +
      paragraphs +
      '<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1020" w:right="1020" w:bottom="1020" w:left="1020"/></w:sectPr></w:body></w:document>',
  );
  const data = await zip.generateAsync({
    type: "arraybuffer",
    compression: "DEFLATE",
  });
  checkSignal(signal);
  return new File([data], safeName(title) + ".docx", {
    type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  });
}
function linesFor(text: string, font: PDFFont, width: number, size: number) {
  const lines: string[] = [];
  for (const paragraph of text.replace(/\r\n?/g, "\n").split("\n")) {
    let line = "";
    for (const word of paragraph.split(/(\s+)/)) {
      if (font.widthOfTextAtSize(line + word, size) <= width) {
        line += word;
        continue;
      }
      if (line) lines.push(line.trimEnd());
      line = "";
      for (const char of word) {
        if (font.widthOfTextAtSize(line + char, size) > width && line) {
          lines.push(line);
          line = "";
        }
        line += char;
      }
    }
    lines.push(line.trimEnd());
  }
  return lines;
}
export async function textPdf(
  text: string,
  title: string,
  signal?: AbortSignal,
) {
  checkText(text);
  checkSignal(signal);
  const { PDFDocument, rgb } = await import("pdf-lib");
  const doc = await PDFDocument.create(),
    font = await fontFor(doc),
    lines = linesFor(text, font, 499, 11);
  const perPage = 48;
  if (Math.ceil(lines.length / perPage) > MAX_TOOL_PAGES)
    throw new Error("El texto genera más de 100 páginas.");
  for (let i = 0; i < lines.length; i += perPage) {
    checkSignal(signal);
    const p = doc.addPage([595, 842]);
    lines.slice(i, i + perPage).forEach((line, j) =>
      p.drawText(line, {
        x: 48,
        y: 790 - j * 15,
        font,
        size: 11,
        color: rgb(0.1, 0.12, 0.16),
      }),
    );
  }
  doc.setTitle(title);
  const data = await doc.save();
  checkSignal(signal);
  return new File([new Uint8Array(data).buffer], safeName(title) + ".pdf", {
    type: "application/pdf",
  });
}
async function pdfEngine(file: File, signal?: AbortSignal) {
  validateFile(file);
  checkSignal(signal);
  const header = new Uint8Array(await file.slice(0, 5).arrayBuffer());
  if (String.fromCharCode(...header) !== "%PDF-")
    throw new Error("El archivo no es un PDF válido.");
  const pdf = await import("pdfjs-dist/legacy/build/pdf.mjs");
  pdf.GlobalWorkerOptions.workerSrc = RUNTIME + "pdf.worker.mjs";
  const task = pdf.getDocument({
    data: new Uint8Array(await file.arrayBuffer()),
    isEvalSupported: false,
    enableXfa: false,
    useSystemFonts: true,
    useWasm: false,
    stopAtErrors: true,
  });
  const abort = () => {
    void task.destroy();
  };
  signal?.addEventListener("abort", abort, { once: true });
  try {
    const doc = await task.promise;
    if (doc.numPages > MAX_TOOL_PAGES)
      throw new Error("El PDF supera 100 páginas.");
    return {
      doc,
      close: async () => {
        signal?.removeEventListener("abort", abort);
        await task.destroy();
      },
    };
  } catch (e) {
    signal?.removeEventListener("abort", abort);
    await task.destroy().catch(() => {});
    checkSignal(signal);
    throw e;
  }
}
export async function extractText(file: File, signal?: AbortSignal) {
  validateFile(file);
  checkSignal(signal);
  const ext = file.name.split(".").pop()?.toLowerCase();
  let text = "";
  if (ext === "txt") text = await file.text();
  else if (ext === "docx") {
    const data = await file.arrayBuffer(),
      JSZip = (await import("jszip")).default,
      zip = await JSZip.loadAsync(data);
    const entries = Object.values(zip.files),
      size = entries.reduce(
        (sum, f) =>
          sum +
          ((f as unknown as { _data?: { uncompressedSize: number } })._data
            ?.uncompressedSize ?? 0),
        0,
      );
    if (
      entries.length > 1000 ||
      size > 30000000 ||
      !zip.file("word/document.xml")
    )
      throw new Error("DOCX inválido o demasiado grande al descomprimir.");
    const mammoth = await import("mammoth");
    text = (await mammoth.extractRawText({ arrayBuffer: data })).value;
  } else if (ext === "pdf") {
    const { doc, close } = await pdfEngine(file, signal);
    try {
      for (let i = 1; i <= doc.numPages; i++) {
        checkSignal(signal);
        const page = await doc.getPage(i),
          content = await page.getTextContent();
        text +=
          content.items
            .map((item) =>
              "str" in item ? item.str + (item.hasEOL ? "\n" : " ") : "",
            )
            .join("") + "\n\n";
        page.cleanup();
        if (text.length > MAX_TEXT)
          throw new Error("El PDF supera 100.000 caracteres.");
      }
    } finally {
      await close();
    }
  } else
    throw new Error(
      "Elige DOCX, PDF con texto o TXT. Para archivos .doc, guarda primero como DOCX en Word.",
    );
  checkSignal(signal);
  checkText(text);
  return text;
}
export async function inspectPdf(file: File) {
  validateFile(file);
  const { PDFDocument } = await import("pdf-lib");
  const doc = await PDFDocument.load(await file.arrayBuffer());
  if (doc.getPageCount() > MAX_TOOL_PAGES)
    throw new Error("El PDF supera 100 páginas.");
  return doc.getPageCount();
}
export async function renderPdfPage(
  file: File,
  pageNumber: number,
  canvas: HTMLCanvasElement,
  signal: AbortSignal,
) {
  const { doc, close } = await pdfEngine(file, signal);
  try {
    if (pageNumber < 1 || pageNumber > doc.numPages)
      throw new Error("Página fuera del documento.");
    const page = await doc.getPage(pageNumber),
      base = page.getViewport({ scale: 1 }),
      scale = Math.min(2, 1600 / Math.max(base.width, base.height)),
      viewport = page.getViewport({ scale });
    if (
      viewport.width * viewport.height > 4000000 ||
      viewport.width < 1 ||
      viewport.height < 1
    )
      throw new Error("La página supera el tamaño de vista previa.");
    canvas.width = Math.ceil(viewport.width);
    canvas.height = Math.ceil(viewport.height);
    const render = page.render({ canvas, viewport });
    const cancel = () => render.cancel();
    signal.addEventListener("abort", cancel, { once: true });
    try {
      await render.promise;
    } finally {
      signal.removeEventListener("abort", cancel);
    }
    checkSignal(signal);
    return {
      count: doc.numPages,
      point: (x: number, y: number) =>
        viewport.convertToPdfPoint(x * viewport.width, y * viewport.height) as [
          number,
          number,
        ],
    };
  } finally {
    await close();
  }
}
export async function modifyPdf(
  files: File[],
  action: "extract" | "merge" | "rotate" | "note",
  range: string,
  rotation: number,
  note?: { text: string; page: number; x: number; y: number },
  signal?: AbortSignal,
) {
  if (
    !files.length ||
    files.length > 10 ||
    files.reduce((s, f) => s + f.size, 0) > 40 * 1048576
  )
    throw new Error("Usa hasta 10 PDF y 40 MB en total.");
  const { PDFDocument, degrees } = await import("pdf-lib"),
    out = await PDFDocument.create();
  for (const file of action === "merge" ? files : files.slice(0, 1)) {
    validateFile(file, MAX_DOCUMENT_BYTES);
    checkSignal(signal);
    const doc = await PDFDocument.load(await file.arrayBuffer()),
      count = doc.getPageCount();
    const selected = pagesFromRange(action === "extract" ? range : "", count);
    if (out.getPageCount() + selected.length > MAX_TOOL_PAGES)
      throw new Error("El resultado supera 100 páginas.");
    const copied = await out.copyPages(doc, selected);
    copied.forEach((p) => out.addPage(p));
  }
  if (action === "rotate") {
    if (![0, 90, 180, 270].includes(rotation))
      throw new Error("Rotación inválida.");
    for (const index of new Set(pagesFromRange(range, out.getPageCount()))) {
      const p = out.getPage(index);
      p.setRotation(degrees((p.getRotation().angle + rotation) % 360));
    }
  }
  if (action === "note") {
    if (
      !note?.text.trim() ||
      note.text.length > 300 ||
      !Number.isInteger(note.page) ||
      note.page < 1 ||
      note.page > out.getPageCount() ||
      !Number.isFinite(note.x) ||
      !Number.isFinite(note.y)
    )
      throw new Error(
        "Escribe hasta 300 caracteres y marca la posición en la página.",
      );
    const p = out.getPage(note.page - 1),
      box = p.getCropBox();
    if (
      note.x < box.x ||
      note.x > box.x + box.width ||
      note.y < box.y ||
      note.y > box.y + box.height
    )
      throw new Error("Marca una posición dentro de la página.");
    const font = await fontFor(out);
    p.drawText(note.text, {
      x: note.x,
      y: note.y,
      font,
      size: 14,
      maxWidth: Math.max(40, box.x + box.width - note.x),
      lineHeight: 18,
      rotate: degrees(p.getRotation().angle),
    });
  }
  checkSignal(signal);
  const bytes = await out.save();
  checkSignal(signal);
  return new File(
    [new Uint8Array(bytes).buffer],
    safeName(files[0].name.replace(/\.pdf$/i, "")) + "-editado.pdf",
    { type: "application/pdf" },
  );
}
