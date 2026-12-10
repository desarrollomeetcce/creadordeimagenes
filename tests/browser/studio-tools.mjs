import assert from "node:assert/strict";
import { mkdtemp, readFile, stat } from "node:fs/promises";
import { execFileSync } from "node:child_process";
import path from "node:path";
import { tmpdir } from "node:os";
import sharp from "sharp";
import JSZip from "jszip";
import pdfLib from "pdf-lib";
const { PDFDocument, StandardFonts } = pdfLib;
const imported = await import(
    process.env.PLAYWRIGHT_MODULE_PATH || "playwright"
  ),
  { chromium } = imported.default || imported;
const base = process.env.EDITOR_BASE_URL || "http://127.0.0.1:3184";
assert(["localhost", "127.0.0.1"].includes(new URL(base).hostname));
const artifacts = await mkdtemp(path.join(tmpdir(), "studio-tools-"));
const audio = path.join(artifacts, "whatsapp.ogg"),
  video = path.join(artifacts, "clip.webm"),
  image = path.join(artifacts, "foto.png"),
  pdf = path.join(artifacts, "original.pdf");
execFileSync("ffmpeg", [
  "-f",
  "lavfi",
  "-i",
  "sine=frequency=440:duration=2",
  "-c:a",
  "libopus",
  "-b:a",
  "24k",
  "-y",
  "-loglevel",
  "error",
  audio,
]);
execFileSync("ffmpeg", [
  "-f",
  "lavfi",
  "-i",
  "testsrc2=size=320x240:duration=2:rate=15",
  "-f",
  "lavfi",
  "-i",
  "sine=frequency=500:duration=2",
  "-c:v",
  "libvpx",
  "-b:v",
  "300k",
  "-c:a",
  "libopus",
  "-shortest",
  "-y",
  "-loglevel",
  "error",
  video,
]);
await sharp({
  create: {
    width: 640,
    height: 320,
    channels: 4,
    background: { r: 100, g: 70, b: 180, alpha: 0.5 },
  },
})
  .png()
  .toFile(image);
const pd = await PDFDocument.create(),
  font = await pd.embedFont(StandardFonts.Helvetica);
for (const [i, w] of [300, 400, 500].entries()) {
  const p = pd.addPage([w, 600]);
  p.drawText(`Página ${i + 1}: Educación en Perú`, {
    x: 25,
    y: 550,
    font,
    size: 14,
  });
}
await (await import("node:fs/promises")).writeFile(pdf, await pd.save());
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH || "/usr/bin/chromium",
  headless: true,
  args: ["--no-sandbox", "--autoplay-policy=no-user-gesture-required"],
});
let page;
const errors = [],
  writes = [],
  external = [],
  runtimeRequests = [];
let current = "";
try {
  const context = await browser.newContext({
    viewport: { width: 1440, height: 1050 },
    acceptDownloads: true,
  });
  page = await context.newPage();
  page.setDefaultTimeout(20000);
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => {
    if (m.type() === "error") console.error("browser-console", m.text());
  });
  page.on("request", (r) => {
    if (r.method() !== "GET") writes.push(r.url());
    if (
      r.url().startsWith("http") &&
      new URL(r.url()).origin !== new URL(base).origin
    )
      external.push(r.url());
    if (r.url().includes("/api/studio-runtime/")) runtimeRequests.push(r.url());
  });
  await page.route("**/api/**", async (r) => {
    const p = new URL(r.request().url()).pathname;
    if (
      p.startsWith("/api/studio-runtime/") ||
      p.startsWith("/api/editor-runtime/")
    )
      return r.continue();
    await r.fulfill({
      json:
        p === "/api/auth/me"
          ? { id: "tools-qa", role: "OWNER", name: "QA", aiAccessEnabled: true }
          : p === "/api/privacy/visual-audit"
            ? { enabled: false, retentionDays: 7 }
            : {},
    });
  });
  await page.goto(base + "/?view=video-editor");
  await page
    .getByRole("button", { name: "Herramientas de archivos", exact: true })
    .click();
  const dialog = page.getByRole("dialog", {
    name: "Herramientas de Pulpo Studio",
    exact: true,
  });
  await dialog.waitFor();
  assert(
    !runtimeRequests.some((r) => r.includes("ffmpeg-core")),
    "Entering tools must not load the media engine",
  );
  const tab = async (name) => {
    current = name;
    await dialog.getByRole("button", { name, exact: true }).click();
  };
  const save = async (name) => {
    const dl = page.waitForEvent("download");
    await dialog
      .getByRole("button", { name: "Descargar directamente", exact: true })
      .click();
    const result = await dl,
      p = path.join(artifacts, name || result.suggestedFilename());
    await result.saveAs(p);
    return p;
  };
  const ready = () =>
    Promise.race([
      dialog
        .getByRole("button", { name: "Guardar archivo", exact: true })
        .waitFor({ timeout: 180000 }),
      dialog
        .locator(".st-error")
        .waitFor({ timeout: 180000 })
        .then(async () => {
          throw new Error(await dialog.locator(".st-error").innerText());
        }),
    ]);
  current = "OGG a MP3";
  await dialog
    .getByLabel("Elegir audio o video", { exact: true })
    .setInputFiles(audio);
  await dialog
    .getByRole("button", { name: "Convertir audio", exact: true })
    .click();
  await ready();
  await page.evaluate(() => {
    window.showSaveFilePicker = async function () {
      if (this !== window) throw new Error("Picker receiver must be window");
      throw new DOMException("Cancelado", "AbortError");
    };
  });
  await dialog
    .getByRole("button", { name: "Guardar archivo", exact: true })
    .click();
  await dialog
    .getByText("Operación cancelada. El original se conserva.", { exact: true })
    .waitFor();
  assert(
    await dialog
      .getByRole("button", { name: "Guardar archivo", exact: true })
      .isEnabled(),
  );
  const mp3 = await save("whatsapp-convertido.mp3");
  const probe = (p) =>
    JSON.parse(
      execFileSync(
        "ffprobe",
        ["-v", "quiet", "-show_format", "-show_streams", "-of", "json", p],
        { encoding: "utf8" },
      ),
    );
  assert.equal(probe(mp3).streams[0].codec_name, "mp3");
  assert(Number(probe(mp3).format.duration) > 1.8);
  await page.screenshot({ path: path.join(artifacts, "audio-mp3.png") });
  console.log("passed OGG to MP3");
  // All offered audio output encoders execute for real.
  for (const fmt of ["wav", "m4a", "ogg", "flac"]) {
    current = "audio " + fmt;
    await dialog
      .getByLabel("Formato de salida", { exact: true })
      .selectOption(fmt);
    await dialog
      .getByRole("button", { name: "Convertir audio", exact: true })
      .click();
    await ready();
    const out = await save("audio." + fmt);
    const stream = probe(out).streams[0];
    assert.equal(stream.codec_type, "audio");
    assert(Number(probe(out).format.duration) > 1.5);
    console.log("passed", fmt, stream.codec_name);
  }
  // Cancellation keeps source, kills the worker and supports a clean restart.
  await dialog
    .getByLabel("Formato de salida", { exact: true })
    .selectOption("mp3");
  await dialog
    .getByRole("button", { name: "Convertir audio", exact: true })
    .click();
  await dialog.getByRole("button", { name: "Cancelar", exact: true }).click();
  await dialog
    .getByText("Operación cancelada. El original se conserva.", { exact: true })
    .waitFor();
  assert(
    await dialog
      .getByRole("button", { name: "Convertir audio", exact: true })
      .isEnabled(),
  );
  await tab("Video");
  await dialog.getByLabel("Elegir video", { exact: true }).setInputFiles(video);
  for (const fmt of ["mp4", "mov", "webm"]) {
    current = "video " + fmt;
    await dialog
      .getByLabel("Formato de salida", { exact: true })
      .selectOption(fmt);
    await dialog
      .getByRole("button", { name: "Convertir video", exact: true })
      .click();
    await ready();
    const out = await save("video." + fmt),
      p = probe(out);
    assert(p.streams.some((s) => s.codec_type === "audio"));
    assert(p.streams.some((s) => s.codec_type === "video"));
    assert(Number(p.format.duration) > 1.5);
    if (fmt === "mov") assert.equal(p.format.tags.major_brand.trim(), "qt");
    console.log("passed video", fmt);
  }
  await tab("Documentos");
  const text =
    "Educación en Perú, México y Colombia.\nTexto editable & seguro <script>alert(1)</script>.";
  await dialog
    .getByLabel("Texto editable del documento", { exact: true })
    .fill(text);
  await dialog
    .getByLabel("Nombre del documento", { exact: true })
    .fill("Mi documento");
  await dialog
    .getByRole("button", { name: "Crear Word editable", exact: true })
    .click();
  await ready();
  const word = await save("editable.docx");
  const zip = await JSZip.loadAsync(await readFile(word));
  assert.match(
    await zip.file("word/document.xml").async("string"),
    /&lt;script&gt;/,
  );
  // Opening DOCX in the browser uses the real Mammoth browser build.
  await dialog
    .getByLabel("Abrir documento", { exact: true })
    .setInputFiles(word);
  await page.waitForFunction(
    () =>
      document
        .querySelector(
          '.st-tools textarea[aria-label="Texto editable del documento"]',
        )
        ?.value.includes("Educación"),
    null,
    { timeout: 20000 },
  );
  assert.match(
    await dialog
      .getByLabel("Texto editable del documento", { exact: true })
      .inputValue(),
    /México/,
  );
  await dialog.getByRole("button", { name: "Crear PDF", exact: true }).click();
  await ready();
  const created = await save("word-a-pdf.pdf");
  assert.equal(
    (await PDFDocument.load(await readFile(created))).getPageCount(),
    1,
  );
  // Extract selectable PDF text, edit it and produce another real Word document.
  await dialog
    .getByLabel("Abrir documento", { exact: true })
    .setInputFiles(pdf);
  await page.waitForFunction(
    () =>
      document
        .querySelector(
          '.st-tools textarea[aria-label="Texto editable del documento"]',
        )
        ?.value.includes("Página 3"),
    null,
    { timeout: 30000 },
  );
  await dialog
    .getByLabel("Texto editable del documento", { exact: true })
    .fill("Versión corregida desde un PDF.\nEducación y año.");
  await dialog
    .getByRole("button", { name: "Crear Word editable", exact: true })
    .click();
  await ready();
  const fromPdf = await save("pdf-editable.docx");
  assert.match(
    await (
      await JSZip.loadAsync(await readFile(fromPdf))
    )
      .file("word/document.xml")
      .async("string"),
    /Versión corregida/,
  );
  console.log("passed DOCX/PDF/text editing");
  await tab("PDF");
  await dialog.getByLabel("Elegir PDF", { exact: true }).setInputFiles(pdf);
  await dialog
    .getByRole("button", { name: "Crear PDF editado", exact: true })
    .waitFor();
  await page.waitForFunction(
    () => {
      const b = [...document.querySelectorAll(".st-tools button")].find(
        (b) => b.textContent === "Crear PDF editado",
      );
      return b && !b.disabled;
    },
    null,
    { timeout: 30000 },
  );
  await dialog.getByLabel("Páginas del PDF", { exact: true }).fill("3,1");
  await dialog
    .getByRole("button", { name: "Crear PDF editado", exact: true })
    .click();
  await ready();
  let edited = await PDFDocument.load(
    await readFile(await save("paginas.pdf")),
  );
  assert.equal(edited.getPageCount(), 2);
  assert.equal(edited.getPage(0).getWidth(), 500);
  assert.equal(edited.getPage(1).getWidth(), 300);
  await dialog
    .getByLabel("Herramienta PDF", { exact: true })
    .selectOption("rotate");
  await dialog.getByLabel("Páginas del PDF", { exact: true }).fill("2");
  await dialog
    .getByRole("button", { name: "Crear PDF editado", exact: true })
    .click();
  await ready();
  edited = await PDFDocument.load(await readFile(await save("girado.pdf")));
  assert.deepEqual(
    edited.getPages().map((p) => p.getRotation().angle),
    [0, 90, 0],
  );
  await dialog
    .getByLabel("Herramienta PDF", { exact: true })
    .selectOption("note");
  await dialog
    .getByLabel("Nota para el PDF", { exact: true })
    .fill("Nota añadida: matrícula vigente.");
  await dialog
    .getByRole("button", { name: "Crear PDF editado", exact: true })
    .click();
  await ready();
  assert.equal(
    (
      await PDFDocument.load(await readFile(await save("anotado.pdf")))
    ).getPageCount(),
    3,
  );
  await dialog.locator(".st-content").evaluate((el) => {
    el.scrollTop = 0;
  });
  await page.screenshot({ path: path.join(artifacts, "pdf-notas.png") });
  await dialog
    .getByRole("button", { name: "Página actual a PNG", exact: true })
    .click();
  await ready();
  const pagePng = await save("pagina.png");
  assert.equal((await sharp(pagePng).metadata()).format, "png");
  await dialog
    .getByLabel("Elegir PDF", { exact: true })
    .setInputFiles([pdf, created]);
  await page.waitForFunction(
    () => {
      const b = [...document.querySelectorAll(".st-tools button")].find(
        (b) => b.textContent === "Crear PDF editado",
      );
      return b && !b.disabled;
    },
    null,
    { timeout: 30000 },
  );
  await dialog
    .getByLabel("Herramienta PDF", { exact: true })
    .selectOption("merge");
  await dialog
    .getByRole("button", { name: "Crear PDF editado", exact: true })
    .click();
  await ready();
  assert.equal(
    (
      await PDFDocument.load(await readFile(await save("unidos.pdf")))
    ).getPageCount(),
    4,
  );
  console.log("passed PDF pages/rotate/note/PNG/merge");
  await tab("Documentos");
  await dialog
    .getByLabel("Abrir documento", { exact: true })
    .setInputFiles(path.join(artifacts, "anotado.pdf"));
  await page.waitForFunction(
    () =>
      document
        .querySelector(
          '.st-tools textarea[aria-label="Texto editable del documento"]',
        )
        ?.value.includes("Nota añadida"),
    null,
    { timeout: 30000 },
  );
  await tab("Imágenes");
  await dialog
    .getByLabel("Elegir imágenes", { exact: true })
    .setInputFiles(image);
  await dialog
    .getByLabel("Formato de imagen", { exact: true })
    .selectOption("webp");
  await dialog
    .getByRole("button", { name: "Convertir imagen", exact: true })
    .click();
  await ready();
  const webp = await save("foto.webp");
  const dimensions = await sharp(webp).metadata();
  assert.equal(dimensions.format, "webp");
  assert.equal(dimensions.width, 640);
  assert.equal(dimensions.height, 320);
  await dialog
    .getByLabel("Elegir imágenes", { exact: true })
    .setInputFiles([image, webp]);
  await dialog
    .getByRole("button", { name: "Imágenes a PDF", exact: true })
    .click();
  await ready();
  const imagePdf = await save("imagenes.pdf");
  assert.equal(
    (await PDFDocument.load(await readFile(imagePdf))).getPageCount(),
    2,
  );
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({
    path: path.join(artifacts, "herramientas-movil.png"),
    fullPage: true,
  });
  assert(await dialog.evaluate((d) => d.scrollWidth <= d.clientWidth + 1));
  const audioTab = await dialog
    .getByRole("button", { name: "Audio", exact: true })
    .boundingBox();
  const videoTab = await dialog
    .getByRole("button", { name: "Video", exact: true })
    .boundingBox();
  assert(
    Math.abs(audioTab.y - videoTab.y) < 2,
    "Tool tabs stay on one compact row on mobile",
  );
  assert(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth + 1,
    ),
  );
  await tab("Documentos");
  await dialog
    .getByLabel("Abrir documento", { exact: true })
    .setInputFiles(imagePdf);
  await dialog
    .locator(".st-error")
    .filter({ hasText: "necesita OCR" })
    .waitFor();
  await page.keyboard.press("Escape");
  assert.equal(await page.locator(".ve-asset").count(), 0);
  // Runtime endpoints cannot serve arbitrary files.
  assert.equal(
    (
      await context.request.get(
        base + "/api/studio-runtime/tools-1/package.json",
      )
    ).status(),
    404,
  );
  assert.equal(
    (
      await context.request.get(
        base + "/api/studio-runtime/tools-1/ffmpeg/ffmpeg-core.wasm",
      )
    ).headers()["content-type"],
    "application/wasm",
  );
  assert.deepEqual(errors, []);
  assert.deepEqual(writes, []);
  assert.deepEqual(external, []);
  console.log(
    JSON.stringify({
      artifacts,
      oggToMp3: true,
      audioFormats: 5,
      videoFormats: 3,
      docxPdfEditable: true,
      pdfPages: true,
      pdfNote: true,
      pdfPng: true,
      images: true,
      cancellation: true,
      mobile: true,
      errors,
      writes,
      external,
      runtimeRequests: runtimeRequests.length,
      mp3Bytes: (await stat(mp3)).size,
    }),
  );
} catch (e) {
  console.error("FAILED PHASE", current);
  if (page) {
    console.error((await page.locator("body").innerText()).slice(-5000));
    await page.screenshot({
      path: path.join(artifacts, "failure.png"),
      fullPage: true,
    });
  }
  throw e;
} finally {
  await browser.close();
}
