import { mkdtemp } from "node:fs/promises";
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
await sharp({
  create: { width: 640, height: 360, channels: 3, background: "#80c7b3" },
})
  .png()
  .toFile(path.join(artifacts, "editor-test.png"));
import assert from "node:assert/strict";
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
  const endInput = page.getByLabel("Hasta (s)", { exact: false });
  await endInput.fill("");
  await page.getByRole("button", { name: "Exportar ↗", exact: true }).click();
  assert.equal(
    await endInput.evaluate((input) => input.checkValidity()),
    false,
  );
  assert.equal(await page.locator(".ve-busy").count(), 0);
  await endInput.fill("2");
  await endInput.press("Tab");
  assert.equal(await endInput.inputValue(), "2");
  await endInput.fill("5");
  await endInput.press("Tab");
  await page
    .getByRole("button", { name: "Guardar proyecto", exact: false })
    .click();
  await page
    .getByText("Proyecto guardado en este navegador y equipo.")
    .waitFor();
  await page.getByRole("button", { name: "Exportar ↗", exact: true }).click();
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
  await page.screenshot({
    path: path.join(artifacts, "editor-desktop.png"),
    fullPage: true,
  });
  await page.getByRole("button", { name: "Subtítulos", exact: true }).click();
  assert.ok(
    await page
      .getByRole("button", { name: "Generar subtítulos con IA", exact: false })
      .isDisabled(),
  );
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
    const canvas = document.createElement("canvas");
    canvas.width = 640;
    canvas.height = 360;
    const ctx = canvas.getContext("2d");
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
    .getByRole("button", { name: "Capturar pantalla o ventana", exact: false })
    .click();
  await page
    .getByRole("button", { name: "Elegir pantalla o ventana", exact: true })
    .click();
  await page
    .getByRole("button", { name: "Tomar captura", exact: true })
    .waitFor();
  await page
    .getByLabel("Grabar o capturar solo un área", { exact: false })
    .check();
  await page.locator(".ve-crop-fields input").nth(0).fill("10");
  await page.locator(".ve-crop-fields input").nth(2).fill("50");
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
    [320, 360],
  );

  await page
    .getByRole("button", { name: "Guardar proyecto", exact: false })
    .click();
  await page
    .getByText("Proyecto guardado en este navegador y equipo.")
    .waitFor();
  await page
    .getByRole("button", { name: "Capturar pantalla o ventana", exact: false })
    .click();
  await page
    .getByRole("button", { name: "Elegir pantalla o ventana", exact: true })
    .click();
  await page
    .getByRole("button", { name: "Comenzar a grabar", exact: false })
    .click();
  await page.waitForTimeout(1200);
  await page
    .getByRole("button", { name: "Detener y usar grabación", exact: false })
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
  await page
    .getByRole("button", { name: "Guardar proyecto", exact: false })
    .click();
  await page
    .getByText("Proyecto guardado en este navegador y equipo.")
    .waitFor();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({
    path: path.join(artifacts, "editor-mobile.png"),
    fullPage: true,
  });
  assert.ok(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth + 2,
    ),
  );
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
