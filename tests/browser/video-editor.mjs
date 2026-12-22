import assert from "node:assert/strict";
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { execFileSync, spawnSync } from "node:child_process";
import sharp from "sharp";
const imported = await import(
  process.env.PLAYWRIGHT_MODULE_PATH || "playwright"
);
const { chromium } = imported.default || imported;
const base = process.env.EDITOR_BASE_URL || "http://127.0.0.1:3184";
if (!["127.0.0.1", "localhost"].includes(new URL(base).hostname))
  throw new Error("Browser QA only targets localhost.");
const artifacts = await mkdtemp(path.join(tmpdir(), "estudio-editor-qa-"));
execFileSync("ffmpeg", [
  "-f",
  "lavfi",
  "-i",
  "testsrc2=size=320x240:rate=25:duration=3",
  "-f",
  "lavfi",
  "-i",
  "sine=frequency=440:duration=3",
  "-c:v",
  "libx264",
  "-pix_fmt",
  "yuv420p",
  "-c:a",
  "aac",
  "-shortest",
  path.join(artifacts, "editor-test.mp4"),
  "-y",
  "-loglevel",
  "error",
]);
await sharp(
  Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="720" height="1280" viewBox="0 0 720 1280"><defs><linearGradient id="p" x2="1" y2="1"><stop stop-color="#184848"/><stop offset="1" stop-color="#112d39"/></linearGradient></defs><rect width="720" height="1280" fill="url(#p)"/><circle cx="605" cy="380" r="235" fill="#bca5e5"/><circle cx="600" cy="380" r="175" fill="#ebbc9f"/><path d="M0 920Q270 600 720 830V1280H0Z" fill="#45766b"/><path d="M0 1060Q350 830 720 1010V1280H0Z" fill="#315b55"/><text x="62" y="126" font-family="DejaVu Sans" font-size="18" fill="#bfdbcb" letter-spacing="5">DEMO VISUAL</text><text x="60" y="680" font-family="DejaVu Sans" font-size="80" font-weight="bold" fill="#fff8f2">Historias</text><text x="60" y="774" font-family="DejaVu Sans" font-size="80" font-weight="bold" fill="#fff8f2">que conectan.</text><text x="64" y="1160" font-family="DejaVu Sans" font-size="23" fill="#d7e8d9">Tu próxima idea empieza aquí.</text></svg>`,
  ),
)
  .png()
  .toFile(path.join(artifacts, "editor-test.png"));
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH || "/usr/bin/chromium",
  headless: true,
  args: ["--no-sandbox", "--autoplay-policy=no-user-gesture-required"],
});
try {
  const context = await browser.newContext({
    viewport: { width: 1500, height: 1050 },
    acceptDownloads: true,
  });
  const page = await context.newPage(),
    errors = [],
    requests = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("dialog", async (d) => {
    console.log("dialog", d.type(), d.message());
    await d.accept();
  });
  await page.route("**/api/**", async (route) => {
    const url = new URL(route.request().url());
    requests.push({ path: url.pathname, method: route.request().method() });
    const body =
      url.pathname === "/api/auth/me"
        ? {
            id: "editor-qa-user",
            role: "OWNER",
            name: "Marketing QA",
            email: "qa@example.invalid",
            aiAccessEnabled: true,
          }
        : url.pathname === "/api/privacy/visual-audit"
          ? { enabled: false, retentionDays: 7 }
          : url.pathname === "/api/platforms/pulpo/status"
            ? { enabled: false }
            : {};
    await route.fulfill({ json: body });
  });
  const runtime = await context.request.get(
    base + "/api/editor-runtime/ort-wasm-simd-threaded.mjs",
  );
  assert.equal(runtime.status(), 200);
  assert.match(runtime.headers()["content-type"], /javascript/);
  assert.equal(
    (
      await context.request.get(base + "/api/editor-runtime/not-allowed.txt")
    ).status(),
    404,
  );
  const sw = await context.request.get(base + "/editor-app/sw.js");
  assert.equal(sw.headers()["service-worker-allowed"], "/editor-app");
  const manifest = await (
    await context.request.get(base + "/editor-app/manifest.webmanifest")
  ).json();
  assert.equal(manifest.name, "Pulpo Studio");
  assert.equal(manifest.display, "standalone");
  assert.equal(manifest.start_url, "/editor-app");
  await page.goto(base + "/?view=video-editor");
  const scope = await page.evaluate(
    async () =>
      (
        await navigator.serviceWorker.register("/editor-app/sw.js", {
          scope: "/editor-app",
        })
      ).scope,
  );
  assert.equal(new URL(scope).pathname, "/editor-app");
  await page.getByRole("heading", { name: "Tu biblioteca" }).waitFor();
  await page.screenshot({
    path: path.join(artifacts, "editor-empty.png"),
    fullPage: true,
  });
  await page
    .locator(".ve-editor input[type=file]")
    .setInputFiles([
      path.join(artifacts, "editor-test.mp4"),
      path.join(artifacts, "editor-test.png"),
    ]);
  await page.getByText("2 archivos listos.", { exact: false }).waitFor();
  assert.equal(await page.locator(".ve-asset").count(), 2);
  assert.equal(await page.locator(".ve-clip").count(), 1);
  await page
    .getByRole("button", {
      name: "Añadir editor-test.png a la línea de tiempo",
      exact: true,
    })
    .click();
  assert.equal(await page.locator(".ve-clip").count(), 2);
  await page
    .getByRole("textbox", { name: "Texto sobre el video" })
    .fill("Tu historia merece verse increíble");
  await page.getByRole("button", { name: "Estilo", exact: true }).click();
  await page.getByRole("button", { name: /Color vivo/ }).click();
  assert.ok(
    (await page.locator(".ve-screen>img").getAttribute("style")).includes(
      "saturate",
    ),
  );
  await page.locator(".ve-clip").first().click();
  await page.getByRole("button", { name: "Subtítulos", exact: true }).click();
  await page.locator(".ve-subtitle-file").setInputFiles({
    name: "ejemplo.srt",
    mimeType: "text/plain",
    buffer: Buffer.from(
      "1\n00:00:00,000 --> 00:00:02,500\nSubtítulo de prueba\n",
    ),
  });
  await page
    .getByRole("textbox", { name: "Texto del subtítulo 1", exact: true })
    .waitFor();
  await page.getByRole("button", { name: /Destacado/ }).click();
  assert.equal(
    await page
      .locator(".ve-caption-overlay")
      .getAttribute("data-caption-style"),
    "accent",
  );
  const vttDownload = page.waitForEvent("download");
  await page
    .getByRole("button", { name: "Descargar subtítulos .vtt", exact: true })
    .click();
  const vttFile = await vttDownload;
  const vttPath = path.join(artifacts, "subtitulos.vtt");
  await vttFile.saveAs(vttPath);
  assert.match(await readFile(vttPath, "utf8"), /^WEBVTT/);
  await page.evaluate(() => {
    window.__captionPaint = [];
    const original = CanvasRenderingContext2D.prototype.fillText;
    CanvasRenderingContext2D.prototype.fillText = function (text, ...args) {
      if (String(text).includes("Subtítulo de prueba"))
        window.__captionPaint.push(this.fillStyle);
      return original.call(this, text, ...args);
    };
    navigator.canShare = (data) => Boolean(data.files?.length);
    navigator.share = async (data) => {
      window.__sharedFiles = data.files.map((file) => ({
        name: file.name,
        type: file.type,
        size: file.size,
      }));
    };
  });
  const endInput = page.getByLabel("Hasta (s)", { exact: false });
  await endInput.fill("");
  await page.getByRole("button", { name: "Exportar", exact: true }).click();
  assert.equal(
    await endInput.evaluate((input) => input.checkValidity()),
    false,
  );
  assert.equal(await page.locator(".ve-busy").count(), 0);
  await endInput.fill("2");
  await endInput.press("Tab");
  assert.equal(await endInput.inputValue(), "2");
  await endInput.fill("3");
  await endInput.press("Tab");
  await page
    .getByRole("button", { name: "Guardar proyecto", exact: false })
    .click();
  await page
    .getByText("Proyecto guardado en este navegador y equipo.")
    .waitFor();
  await page.getByRole("button", { name: "Exportar", exact: true }).click();
  const download = await page.waitForEvent("download", { timeout: 50000 });
  await download.saveAs(path.join(artifacts, "editor-export.webm"));
  const inspection = spawnSync(
    "ffprobe",
    [
      "-v",
      "error",
      "-show_entries",
      "format=duration:stream=codec_type,width,height",
      "-of",
      "json",
      path.join(artifacts, "editor-export.webm"),
    ],
    { encoding: "utf8" },
  );
  assert.equal(inspection.status, 0);
  assert.equal(inspection.stderr.trim(), "");
  const probe = JSON.parse(inspection.stdout);
  const sound = spawnSync(
    "ffmpeg",
    [
      "-hide_banner",
      "-i",
      path.join(artifacts, "editor-export.webm"),
      "-vn",
      "-af",
      "volumedetect",
      "-f",
      "null",
      "-",
    ],
    { encoding: "utf8" },
  );
  assert.equal(sound.status, 0);
  assert.match(sound.stderr, /max_volume:\s*-?[\d.]+ dB/);
  assert.ok(
    Number(probe.format.duration) >= 7.8 && Number(probe.format.duration) < 9,
  );
  assert.ok(probe.streams.some((s) => s.codec_type === "audio"));
  assert.match(download.suggestedFilename(), /\.(mp4|webm)$/);
  await page.getByText("Video exportado.", { exact: false }).waitFor();
  assert.ok(
    await page.evaluate(() => window.__captionPaint.includes("#ffe277")),
  );
  await page
    .getByRole("button", { name: "Compartir video", exact: true })
    .click();
  await page
    .getByText("Acción de compartir finalizada.", { exact: false })
    .waitFor();
  const shared = await page.evaluate(() => window.__sharedFiles);
  assert.equal(shared.length, 1);
  assert.ok(shared[0].size > 0);
  assert.match(shared[0].type, /^video\/(webm|mp4)$/);

  await page.screenshot({
    path: path.join(artifacts, "editor-desktop.png"),
    fullPage: true,
  });
  await page.getByRole("button", { name: "Subtítulos", exact: true }).click();
  await page
    .getByRole("button", { name: "Automáticos con IA", exact: true })
    .click();
  assert.ok(
    await page
      .getByRole("button", { name: "Generar subtítulos con IA", exact: false })
      .isDisabled(),
  );
  await page
    .getByRole("button", { name: "Manual / archivo", exact: true })
    .click();
  await page.locator(".ve-clip").last().click();
  const cursor = page.getByRole("slider", {
    name: "Posición dentro del clip",
    exact: true,
  });
  await cursor.press("Home");
  for (let i = 0; i < 5; i++) await cursor.press("ArrowRight");
  await page
    .getByRole("button", { name: "Dividir en el cursor", exact: false })
    .click();
  assert.equal(await page.locator(".ve-clip").count(), 3);
  await page.getByRole("button", { name: "Abrir", exact: true }).click();
  await page.waitForTimeout(1000);
  await page.getByText("Proyecto restaurado.", { exact: false }).waitFor();
  assert.equal(await page.locator(".ve-clip").count(), 2);
  assert.equal(
    await page
      .getByRole("button", { name: /Destacado/ })
      .getAttribute("aria-pressed"),
    "true",
  );
  const oneClipDownload = page.waitForEvent("download");
  await page
    .getByRole("button", { name: "Exportar solo este clip", exact: false })
    .click();
  const oneClip = await oneClipDownload;
  await oneClip.saveAs(path.join(artifacts, "editor-one-clip.webm"));
  const clipProbe = spawnSync(
    "ffprobe",
    [
      "-v",
      "error",
      "-show_entries",
      "format=duration",
      "-of",
      "json",
      path.join(artifacts, "editor-one-clip.webm"),
    ],
    { encoding: "utf8" },
  );
  assert.equal(clipProbe.status, 0);
  assert.equal(clipProbe.stderr.trim(), "");
  const clipSeconds = Number(JSON.parse(clipProbe.stdout).format.duration);
  assert.ok(clipSeconds >= 2.8 && clipSeconds < 3.3);
  assert.equal(await page.locator(".ve-clip").count(), 2);
  // Capture uses a deterministic browser MediaStream double; real canvas / MediaRecorder / PNG encoding remain active.
  await page.evaluate(() => {
    window.__nativePip = window.documentPictureInPicture;
    Object.defineProperty(window, "documentPictureInPicture", {
      configurable: true,
      value: undefined,
    });
    const canvas = document.createElement("canvas");
    canvas.width = 640;
    canvas.height = 360;
    const ctx = canvas.getContext("2d");
    window.__captureCanvas = canvas;
    window.__captureContext = ctx;
    ctx.fillStyle = "#694db0";
    ctx.fillRect(0, 0, 640, 360);
    navigator.mediaDevices.getDisplayMedia = async () => {
      const stream = canvas.captureStream(15),
        timer = setInterval(() => ctx.fillRect(0, 0, 640, 360), 50);
      stream
        .getVideoTracks()[0]
        .addEventListener("ended", () => clearInterval(timer));
      return stream;
    };
  });
  await page.getByRole("button", { name: "Medios", exact: true }).click();
  await page
    .getByRole("button", {
      name: "Capturar pantalla, ventana o pestaña",
      exact: false,
    })
    .click();
  await page
    .getByRole("button", {
      name: "Elegir pantalla, ventana o pestaña",
      exact: true,
    })
    .click();
  await page
    .getByRole("button", { name: "Tomar captura", exact: true })
    .waitFor();
  await page
    .getByRole("button", { name: "Seleccionar un área", exact: false })
    .click();
  assert.equal(
    await page
      .getByRole("button", { name: "Preparar grabación", exact: true })
      .isDisabled(),
    true,
  );
  const selection = await page.locator(".ve-capture-preview").boundingBox();
  await page.mouse.move(
    selection.x + selection.width * 0.1,
    selection.y + selection.height * 0.15,
  );
  await page.mouse.down();
  await page.mouse.move(
    selection.x + selection.width * 0.6,
    selection.y + selection.height * 0.65,
    { steps: 8 },
  );
  await page.mouse.up();
  assert.equal(
    await page
      .getByRole("button", { name: "Preparar grabación", exact: true })
      .isEnabled(),
    true,
  );
  await page.screenshot({
    path: path.join(artifacts, "seleccion-seccion.png"),
    fullPage: false,
  });
  await page
    .getByRole("button", { name: "Tomar captura", exact: true })
    .click();
  await page.getByText("1 archivo listo.", { exact: false }).waitFor();
  assert.equal(await page.locator(".ve-asset").count(), 3);
  assert.deepEqual(
    await page
      .locator(".ve-asset-thumb img")
      .last()
      .evaluate((img) => [img.naturalWidth, img.naturalHeight]),
    [320, 180],
  );

  await page
    .getByRole("button", { name: "Guardar proyecto", exact: false })
    .click();
  await page
    .getByText("Proyecto guardado en este navegador y equipo.")
    .waitFor();
  await page
    .getByRole("button", {
      name: "Capturar pantalla, ventana o pestaña",
      exact: false,
    })
    .click();
  await page
    .getByRole("button", {
      name: "Elegir pantalla, ventana o pestaña",
      exact: true,
    })
    .click();
  await page
    .getByRole("button", { name: "Preparar grabación", exact: true })
    .click();
  await page.getByRole("button", { name: "Grabar", exact: true }).click();
  const recordingStartedAt = Date.now();
  await page.getByRole("region", { name: "Controles de grabación" }).waitFor();
  assert.equal(
    await page.locator(".ve-capture").evaluate((d) => d.open),
    false,
    "Large capture dialog must close while recording",
  );
  const beforeMove = await page.locator(".ve-recorder-bar").boundingBox();
  const grip = page.getByRole("button", {
    name: "Mover controles de grabación",
  });
  await grip.focus();
  await page.keyboard.press("Alt+ArrowLeft");
  const afterMove = await page.locator(".ve-recorder-bar").boundingBox();
  assert.ok(
    afterMove.x < beforeMove.x,
    "Compact controls must move by keyboard",
  );
  const gripBox = await grip.boundingBox();
  await page.mouse.move(gripBox.x + 10, gripBox.y + 10);
  await page.mouse.down();
  await page.mouse.move(gripBox.x - 80, gripBox.y - 80, { steps: 8 });
  await page.mouse.up();
  assert.ok(
    (await page.locator(".ve-recorder-bar").boundingBox()).y < afterMove.y,
    "Compact controls must move by pointer",
  );
  await page.waitForTimeout(1200);
  await page.getByRole("button", { name: "Pausar", exact: true }).click();
  await page.getByText("En pausa", { exact: true }).waitFor();
  const pausedClock = await page.getByLabel("Tiempo grabado").innerText();
  await page.waitForTimeout(1200);
  assert.equal(
    await page.getByLabel("Tiempo grabado").innerText(),
    pausedClock,
    "Paused time must not count",
  );
  await page.screenshot({
    path: path.join(artifacts, "grabador-compacto.png"),
  });
  await page.getByRole("button", { name: "Reanudar", exact: true }).click();
  await page.evaluate(() => {
    window.__captureCanvas.width = 320;
    window.__captureCanvas.height = 180;
    window.__captureContext.fillStyle = "#f1c96b";
    window.__captureContext.fillRect(0, 0, 640, 360);
  });
  await page.waitForTimeout(600);

  const recordingStoppedAt = Date.now();
  await page
    .getByRole("button", { name: "Detener y guardar", exact: false })
    .click();
  await page.waitForFunction(
    () => document.querySelectorAll(".ve-asset").length === 4,
  );
  assert.ok(
    await page
      .locator(".ve-assets")
      .getByText("grabacion-", { exact: false })
      .count(),
  );
  const review = page.getByRole("dialog", { name: "Tu video está listo" });
  await review.waitFor();
  await review
    .getByRole("button", { name: "Comprimir grabación", exact: true })
    .click();
  const compressor = page.getByRole("dialog", {
    name: "Comprimir video",
    exact: true,
  });
  await compressor.waitFor();
  await compressor.locator("video").waitFor();
  await page.waitForFunction(
    () => {
      const button = document.querySelector(".ve-compressor-start");
      return button && !button.disabled;
    },
    null,
    { timeout: 15000 },
  );
  await page.screenshot({
    path: path.join(artifacts, "compresor-grabacion.png"),
  });
  await compressor
    .getByRole("button", { name: "Comprimir video", exact: true })
    .click();
  await compressor
    .getByRole("button", { name: "Guardar video comprimido", exact: true })
    .waitFor({ timeout: 30000 });
  const compressedDownload = page.waitForEvent("download");
  await compressor
    .getByRole("button", {
      name: "Descargar resultado directamente",
      exact: true,
    })
    .click();
  const compressedRecording = await compressedDownload;
  const compressedRecordingPath = path.join(
    artifacts,
    compressedRecording.suggestedFilename(),
  );
  await compressedRecording.saveAs(compressedRecordingPath);
  const compressedProbe = JSON.parse(
    execFileSync(
      "ffprobe",
      [
        "-v",
        "quiet",
        "-count_frames",
        "-show_format",
        "-show_streams",
        "-of",
        "json",
        compressedRecordingPath,
      ],
      { encoding: "utf8" },
    ),
  );
  const compressedVideo = compressedProbe.streams.find(
    (s) => s.codec_type === "video",
  );
  assert.equal(compressedVideo.width, 640);
  assert.equal(compressedVideo.height, 360);
  assert(
    Number(compressedVideo.nb_read_frames) > 0,
    "Silent screen recordings must retain actual video frames",
  );
  assert(Number(compressedProbe.format.duration) > 1);
  await compressor
    .getByRole("button", { name: "Cerrar compresor", exact: true })
    .click();
  await page
    .getByRole("button", { name: "Ver mis grabaciones", exact: true })
    .click();
  await review.waitFor();
  await review.getByText("640 × 360 píxeles", { exact: false }).waitFor();
  await review
    .locator(".ve-recording-stage video")
    .evaluate((v) =>
      v.readyState >= 2
        ? Promise.resolve()
        : new Promise((resolve) =>
            v.addEventListener("loadeddata", resolve, { once: true }),
          ),
    );
  await page.screenshot({
    path: path.join(artifacts, "revision-grabaciones.png"),
  });
  await review.getByLabel("Resolución de la grabación").selectOption("480");
  await review
    .getByRole("button", { name: "Exportar esta grabación", exact: true })
    .click();
  await review
    .getByRole("button", { name: "Guardar video exportado", exact: true })
    .waitFor();
  await page.evaluate(() => {
    Object.defineProperty(window, "showSaveFilePicker", {
      configurable: true,
      value: async () => ({
        createWritable: async () => ({
          write: async (f) => {
            window.__savedVideo = { size: f.size, type: f.type, name: f.name };
            window.__savedVideoFile = f;
          },
          close: async () => {},
          abort: async () => {},
        }),
      }),
    });
  });
  await review
    .getByRole("button", { name: "Guardar video exportado", exact: true })
    .click();
  await review.getByText("Video guardado en la ubicación elegida.").waitFor();
  const chosen = await page.evaluate(() => window.__savedVideo);
  assert.ok(chosen.size > 100 && chosen.type === "video/webm");
  const renderedBytes = await page.evaluate(async () =>
    Array.from(new Uint8Array(await window.__savedVideoFile.arrayBuffer())),
  );
  const renderedPath = path.join(artifacts, "grabacion-exportada.webm");
  await writeFile(renderedPath, Buffer.from(renderedBytes));
  const renderedProbe = JSON.parse(
    execFileSync(
      "ffprobe",
      [
        "-v",
        "error",
        "-select_streams",
        "v:0",
        "-show_entries",
        "stream=width,height",
        "-of",
        "json",
        renderedPath,
      ],
      { encoding: "utf8" },
    ),
  );
  assert.deepEqual(
    [renderedProbe.streams[0].width, renderedProbe.streams[0].height],
    [640, 360],
  );

  await page.evaluate(() => {
    Object.defineProperty(window, "showSaveFilePicker", {
      configurable: true,
      value: async () => {
        throw new DOMException("cancel", "AbortError");
      },
    });
  });
  await review
    .getByRole("button", { name: "Guardar original", exact: true })
    .click();
  await review
    .getByText("Guardado cancelado. La grabación sigue disponible.")
    .waitFor();
  const fallbackDownload = page.waitForEvent("download");
  await review
    .getByRole("button", {
      name: "Descargar original directamente",
      exact: true,
    })
    .click();
  await (
    await fallbackDownload
  ).saveAs(path.join(artifacts, "grabacion-descarga-directa.webm"));

  await review
    .getByRole("button", { name: "Cerrar revisión de grabaciones" })
    .click();

  const recordingDownload = page.waitForEvent("download");
  await page
    .getByRole("button", { name: "Descargar original", exact: true })
    .last()
    .click();
  const recorded = await recordingDownload;
  const recordedPath = path.join(artifacts, "recording-resized.webm");
  await recorded.saveAs(recordedPath);
  const recordedProbe = JSON.parse(
    execFileSync(
      "ffprobe",
      [
        "-v",
        "error",
        "-show_entries",
        "format=duration",
        "-of",
        "json",
        recordedPath,
      ],
      { encoding: "utf8" },
    ),
  );
  assert.ok(
    Number(recordedProbe.format.duration) <
      (recordingStoppedAt - recordingStartedAt) / 1000 - 0.8,
    "Final duration must exclude paused time",
  );
  const pixel = execFileSync("ffmpeg", [
    "-v",
    "error",
    "-ss",
    String(Number(recordedProbe.format.duration) - 0.2),
    "-i",
    recordedPath,
    "-vf",
    "crop=2:2:600:200",
    "-frames:v",
    "1",
    "-f",
    "rawvideo",
    "-pix_fmt",
    "rgb24",
    "pipe:1",
  ]);
  assert.ok(
    pixel.length >= 3 && pixel[0] > 200 && pixel[1] > 160 && pixel[2] < 150,
    "Capture must keep the selected normalized region when the shared source resizes.",
  );
  // Exercise native Document PiP when Chromium exposes it, with the same synthetic display stream.
  const nativePip = await page.evaluate(() => {
    Object.defineProperty(window, "documentPictureInPicture", {
      configurable: true,
      value: window.__nativePip,
    });
    return !!window.__nativePip;
  });
  assert.equal(nativePip, true, "This Chromium QA requires Document PiP");
  await page
    .getByRole("button", {
      name: "Capturar pantalla, ventana o pestaña",
      exact: false,
    })
    .click();
  await page
    .getByRole("button", {
      name: "Elegir pantalla, ventana o pestaña",
      exact: true,
    })
    .click();
  await page
    .getByRole("button", { name: "Preparar grabación", exact: true })
    .click();
  await page.waitForFunction(
    () =>
      !!window.documentPictureInPicture.window?.document.querySelector(
        ".ve-recorder-bar",
      ),
  );
  await page.waitForTimeout(800);
  await page.evaluate(() => window.documentPictureInPicture.window.document
    .querySelector(".ve-recorder-actions button").click());
  await page.waitForTimeout(800);
  await page.evaluate(() =>
    window.documentPictureInPicture.window.document
      .querySelector(".ve-recorder-actions button")
      .click(),
  );
  assert.equal(
    await page.evaluate(
      () =>
        window.documentPictureInPicture.window.document.querySelector(
          "[role=status]",
        ).textContent,
    ),
    "En pausa",
  );
  await page.evaluate(() =>
    window.documentPictureInPicture.window.document
      .querySelector(".ve-recorder-actions button")
      .click(),
  );
  await page.evaluate(() => window.documentPictureInPicture.window.close());
  await page.getByText("En pausa", { exact: true }).waitFor();
  await page.getByText("Ventana flotante cerrada.", { exact: false }).waitFor();
  await page.getByRole("button", { name: "Reanudar", exact: true }).click();
  await page.waitForTimeout(500);
  await page
    .getByRole("button", { name: "Ventana flotante", exact: false })
    .click();
  await page.waitForFunction(
    () =>
      !!window.documentPictureInPicture.window?.document.querySelector(
        ".ve-recorder-bar",
      ),
  );
  await page.evaluate(() =>
    window.documentPictureInPicture.window.document
      .querySelector(".ve-recorder-actions button")
      .click(),
  );
  await page.evaluate(() =>
    window.documentPictureInPicture.window.document
      .querySelector(".ve-recorder-stop")
      .click(),
  );
  await page.getByRole("dialog", { name: "Tu video está listo" }).waitFor();
  await page
    .getByRole("button", { name: "Cerrar revisión de grabaciones" })
    .click();
  await page
    .getByRole("button", { name: "Ver mis grabaciones", exact: true })
    .click();
  assert.equal(
    await page.locator(".ve-recording-library .ve-recording-thumb").count(),
    2,
  );
  const persistedRecordings = await page.evaluate(
    () =>
      new Promise((resolve, reject) => {
        const open = indexedDB.open("estudio-video-v1", 1);
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const db = open.result;
          const req = db
            .transaction("projects")
            .objectStore("projects")
            .get("editor-qa-user");
          req.onsuccess = () => {
            resolve(req.result.assets.filter((a) => a.recording).length);
            db.close();
          };
          req.onerror = () => {
            db.close();
            reject(req.error);
          };
        };
      }),
  );
  assert.equal(
    persistedRecordings,
    2,
    "New recordings must persist automatically in the local project",
  );
  await page.screenshot({
    path: path.join(artifacts, "biblioteca-grabaciones.png"),
  });

  await page
    .getByRole("button", { name: "Cerrar revisión de grabaciones" })
    .click();
  await page
    .getByRole("button", { name: "Guardar proyecto", exact: false })
    .click();
  await page
    .getByText("Proyecto guardado en este navegador y equipo.")
    .waitFor();
  await page.setViewportSize({ width: 390, height: 844 });
  if (
    await page
      .getByRole("button", { name: "Cerrar herramientas", exact: true })
      .isVisible()
  )
    await page
      .getByRole("button", { name: "Cerrar herramientas", exact: true })
      .click();
  if (
    await page
      .getByRole("button", { name: "Cerrar ajustes", exact: true })
      .isVisible()
  )
    await page
      .getByRole("button", { name: "Cerrar ajustes", exact: true })
      .click();
  await page.getByRole("button", { name: "Medios", exact: true }).click();
  await page
    .getByRole("dialog", { name: "Herramientas del video", exact: true })
    .waitFor();
  await page.keyboard.press("Escape");
  assert.equal(
    await page
      .getByRole("button", { name: "Medios", exact: true })
      .getAttribute("aria-expanded"),
    "false",
  );

  await page.screenshot({
    path: path.join(artifacts, "editor-mobile.png"),
    fullPage: true,
  });
  assert.ok(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth + 2,
    ),
  );
  await page.getByRole("button", { name: "Subtítulos", exact: true }).click();
  const subtitleEnd = page.getByLabel("Final del subtítulo 1", { exact: true });
  await subtitleEnd.fill("");
  await page
    .getByRole("button", { name: "Cerrar herramientas", exact: true })
    .click();
  await page.getByRole("button", { name: "Exportar", exact: true }).click();
  await page
    .getByRole("dialog", { name: "Herramientas del video", exact: true })
    .waitFor();
  assert.equal(await subtitleEnd.evaluate((el) => el.checkValidity()), false);
  await subtitleEnd.fill("2.5");
  await subtitleEnd.press("Tab");
  await page.screenshot({
    path: path.join(artifacts, "subtitulos-mobile.png"),
    fullPage: false,
  });
  await page
    .getByRole("button", { name: "Cerrar herramientas", exact: true })
    .click();
  assert.deepEqual(errors, []);
  assert.ok(
    !requests.some(
      (r) =>
        r.method !== "GET" &&
        /^\/api\/(projects|subproducts|variations|jobs|creative-studio)/.test(
          r.path,
        ),
    ),
  );
  console.log(
    JSON.stringify({
      artifacts,
      import: true,
      styles: true,
      timeline: true,
      indexedDB: true,
      export: download.suggestedFilename(),
      regionScreenshot: true,
      mobile: true,
      requests,
      errors,
    }),
  );
  await context.close();
} finally {
  await browser.close();
}
