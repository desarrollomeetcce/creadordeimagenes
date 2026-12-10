import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { PDFDocument } from "pdf-lib";
import JSZip from "jszip";
import {
  pagesFromRange,
  probeMetadata,
  mediaCommand,
  validateFile,
  MAX_MEDIA_BYTES,
  RUNTIME,
} from "../lib/studio-tools/model";
import { textDocx, textPdf, modifyPdf } from "../lib/studio-tools/documents";
import { GET } from "../app/api/studio-runtime/[...asset]/route";

test("page selection preserves explicit order and rejects invalid, oversized or out-of-document ranges", () => {
  assert.deepEqual(pagesFromRange("3, 1-2, 1", 3), [2, 0, 1, 0]);
  assert.deepEqual(pagesFromRange("", 3), [0, 1, 2]);
  for (const s of [
    "0",
    "4",
    "3-1",
    "1,,2",
    "1-10000",
    "1.5",
    "-1",
    "1<script>",
  ])
    assert.throws(() => pagesFromRange(s, 3));
  assert.throws(() => pagesFromRange("", 101));
  assert.throws(() => pagesFromRange(Array(101).fill("1").join(","), 2));
});
test("media commands transcode real containers and codecs and never pass through user input as a command", () => {
  assert(mediaCommand("in.ogg", "out.mp3", "mp3").includes("libmp3lame"));
  const ogg = mediaCommand("in.mp3", "out.ogg", "ogg");
  assert.equal(ogg[ogg.indexOf("-ar") + 1], "44100");
  assert(ogg.includes("libvorbis"));
  const mov = mediaCommand("in.webm", "out.mov", "mov");
  assert(mov.includes("libx264"));
  assert(mov.includes("mov"));
  assert(mov.includes("file,pipe,data"));
  assert(mediaCommand("in.mp3", "out.wav", "wav").includes("pcm_s16le"));
  assert.throws(() => mediaCommand("in", "out", "exe" as never));
  assert.throws(() => mediaCommand("in", "out", "mp3", 1 as never));
});
test("metadata probing requires a real finite duration and distinguishes audio-only media", () => {
  assert.deepEqual(
    probeMetadata(
      "Duration: 00:02:03.45, start: 0.0\nStream #0:0: Audio: opus",
    ),
    { duration: 123.45, audio: true, video: false },
  );
  assert.equal(
    probeMetadata(
      "Duration: 00:00:02.00\nStream #0:0: Video: h264\nStream #0:1: Audio: aac",
    ).video,
    true,
  );
  for (const s of [
    "Duration: N/A",
    "Duration: 00:00:00.00",
    "Duration: 00:10:01.00",
  ])
    assert.throws(() => probeMetadata(s));
  assert.throws(() =>
    validateFile({ name: "x", size: MAX_MEDIA_BYTES + 1 }, MAX_MEDIA_BYTES),
  );
});
test("editable Word output is genuine OOXML and escapes user content", async () => {
  const file = await textDocx(
    "Hola Perú & Colombia\n<script>alert(1)</script>",
    "Documento",
  );
  assert(file.name.endsWith(".docx"));
  const zip = await JSZip.loadAsync(await file.arrayBuffer()),
    xml = await zip.file("word/document.xml")!.async("string");
  assert.match(xml, /Perú &amp; Colombia/);
  assert.match(xml, /&lt;script&gt;/);
  assert(!xml.includes("<script>"));
  const mammoth = await import("mammoth");
  assert.match(
    (
      await mammoth.extractRawText({
        buffer: Buffer.from(await file.arrayBuffer()),
      })
    ).value,
    /Hola Perú & Colombia/,
  );
});
test("PDF operations preserve page sizes/order, rotate only requested pages and leave originals intact", async () => {
  const a = await PDFDocument.create();
  a.addPage([200, 300]);
  a.addPage([400, 500]);
  a.addPage([600, 700]);
  const file = new File([new Uint8Array(await a.save()).buffer], "source.pdf", {
    type: "application/pdf",
  });
  const original = await file.arrayBuffer();
  const extracted = await PDFDocument.load(
    await (await modifyPdf([file], "extract", "3,1", 90)).arrayBuffer(),
  );
  assert.equal(extracted.getPageCount(), 2);
  assert.equal(extracted.getPage(0).getWidth(), 600);
  assert.equal(extracted.getPage(1).getWidth(), 200);
  const rotated = await PDFDocument.load(
    await (await modifyPdf([file], "rotate", "2", 90)).arrayBuffer(),
  );
  assert.deepEqual(
    rotated.getPages().map((p) => p.getRotation().angle),
    [0, 90, 0],
  );
  const merged = await PDFDocument.load(
    await (await modifyPdf([file, file], "merge", "", 0)).arrayBuffer(),
  );
  assert.equal(merged.getPageCount(), 6);
  assert.deepEqual(await file.arrayBuffer(), original);
  await assert.rejects(() => modifyPdf([file], "extract", "4", 0));
  await assert.rejects(() =>
    modifyPdf([file], "note", "", 0, { text: "x", page: 1, x: 500, y: 10 }),
  );
});
test("PDF text creation embeds a real Unicode font, supports Spanish and observes cancellation", async () => {
  const original = globalThis.fetch;
  globalThis.fetch = async (input) => {
    assert.equal(input, RUNTIME + "DejaVuSans.ttf");
    return new Response(
      new Uint8Array(await readFile("assets/fonts/DejaVuSans.ttf")),
    );
  };
  try {
    const out = await textPdf(
      "Educación, Perú, México, año 2026\nTexto editable <sin HTML>",
      "Prueba",
    );
    const doc = await PDFDocument.load(await out.arrayBuffer());
    assert.equal(doc.getPageCount(), 1);
    assert.equal(doc.getTitle(), "Prueba");
    const file = new File(
      [new Uint8Array(await doc.save()).buffer],
      "note.pdf",
      { type: "application/pdf" },
    );
    const note = await modifyPdf([file], "note", "", 0, {
      text: "Observación válida",
      page: 1,
      x: 50,
      y: 100,
    });
    assert((await note.arrayBuffer()).byteLength > 1000);
    const abort = new AbortController();
    abort.abort();
    await assert.rejects(
      () => textPdf("hello", "canceled", abort.signal),
      /cancelada/,
    );
    await assert.rejects(
      () => textPdf("", "empty"),
      /no contiene texto editable/,
    );
  } finally {
    globalThis.fetch = original;
  }
});
test("runtime routes expose only exact public binaries, never arbitrary paths or credentials", async () => {
  for (const asset of [
    ["tools-1", ".env"],
    ["tools-1", "constructor"],
    ["tools-1", "ffmpeg", "..", "..", "package.json"],
    ["bad", "pdf.worker.mjs"],
  ])
    assert.equal(
      (
        await GET(new Request("http://localhost/api/studio-runtime/x"), {
          params: Promise.resolve({ asset }),
        })
      ).status,
      404,
    );
  const worker = await GET(new Request("http://localhost/x"), {
    params: Promise.resolve({ asset: ["tools-1", "ffmpeg", "worker.js"] }),
  });
  assert.equal(worker.status, 200);
  assert.match(worker.headers.get("Content-Type")!, /javascript/);
  assert.match(await worker.text(), /FFMessageType/);
});
