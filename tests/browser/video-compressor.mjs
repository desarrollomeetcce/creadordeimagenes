import assert from "node:assert/strict";
import { mkdtemp, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
const loaded = await import(process.env.PLAYWRIGHT_MODULE_PATH || "playwright");
const { chromium } = loaded.default || loaded;
const base = process.env.EDITOR_BASE_URL || "http://127.0.0.1:3184";
assert(["localhost", "127.0.0.1"].includes(new URL(base).hostname));
const artifacts = await mkdtemp(path.join(tmpdir(), "pulpo-compressor-"));
const original = path.join(artifacts, "original.mp4"),
  tiny = path.join(artifacts, "ligero.webm");
execFileSync("ffmpeg", [
  "-f",
  "lavfi",
  "-i",
  "testsrc2=size=960x540:rate=30:duration=4",
  "-f",
  "lavfi",
  "-i",
  "sine=frequency=440:duration=4",
  "-c:v",
  "libx264",
  "-crf",
  "0",
  "-pix_fmt",
  "yuv420p",
  "-c:a",
  "aac",
  "-shortest",
  "-y",
  "-loglevel",
  "error",
  original,
]);
execFileSync("ffmpeg", [
  "-f",
  "lavfi",
  "-i",
  "color=black:size=320x240:rate=15:duration=2",
  "-f",
  "lavfi",
  "-i",
  "sine=frequency=440:duration=2",
  "-c:v",
  "libvpx-vp9",
  "-b:v",
  "4k",
  "-c:a",
  "libopus",
  "-b:a",
  "6k",
  "-pix_fmt",
  "yuv420p",
  "-y",
  "-loglevel",
  "error",
  tiny,
]);
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH || "/usr/bin/chromium",
  headless: true,
  args: ["--no-sandbox", "--autoplay-policy=no-user-gesture-required"],
});
const errors = [],
  writes = [],
  external = [];
let page;
try {
  const context = await browser.newContext({
    viewport: { width: 1440, height: 1000 },
    acceptDownloads: true,
  });
  page = await context.newPage();
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("request", (r) => {
    if (r.method() !== "GET") writes.push(r.url());
    if (
      new URL(r.url()).protocol.startsWith("http") &&
      new URL(r.url()).origin !== new URL(base).origin
    )
      external.push(r.url());
  });
  await page.route("**/api/**", async (route) => {
    const p = new URL(route.request().url()).pathname;
    const body =
      p === "/api/auth/me"
        ? {
            id: "compressor-qa",
            role: "OWNER",
            name: "QA",
            aiAccessEnabled: true,
          }
        : p === "/api/privacy/visual-audit"
          ? { enabled: false, retentionDays: 7 }
          : {};
    await route.fulfill({ json: body });
  });
  await page.goto(base + "/?view=video-editor");
  await page
    .getByRole("heading", { name: "Tu biblioteca", exact: true })
    .waitFor();
  await page.getByRole("button", { name: "Comprimir", exact: true }).click();
  const panel = page.getByRole("dialog", {
    name: "Comprimir video",
    exact: true,
  });
  await panel.waitFor();
  await page.screenshot({ path: path.join(artifacts, "compresor-vacio.png") });
  assert(
    await panel
      .getByRole("button", { name: "Comprimir video", exact: true })
      .isDisabled(),
  );
  await panel.getByLabel("Archivo para comprimir").setInputFiles(original);
  const compress = panel.getByRole("button", {
    name: "Comprimir video",
    exact: true,
  });
  await compress.waitFor();
  await page.waitForFunction(
    () => !document.querySelector(".ve-compressor-start")?.disabled,
  );
  assert.match(await panel.innerText(), /960 × 540/);
  await panel.getByRole("button", { name: /Más ligero/ }).click();
  assert.match(await panel.innerText(), /852 × 480/);
  await page.screenshot({
    path: path.join(artifacts, "compresor-ajustes.png"),
  });
  await compress.click();
  await panel
    .getByRole("button", { name: "Guardar video comprimido", exact: true })
    .waitFor({ timeout: 30000 });
  assert.match(
    await panel.locator(".ve-compressor-outcome").innerText(),
    /menos peso/,
  );
  await page.screenshot({
    path: path.join(artifacts, "compresor-resultado.png"),
  });
  await page.evaluate(() => {
    window.showSaveFilePicker = async () => {
      throw new DOMException("Cancelado", "AbortError");
    };
  });
  await panel
    .getByRole("button", { name: "Guardar video comprimido", exact: true })
    .click();
  await panel
    .getByText("Guardado cancelado. El resultado sigue disponible.", {
      exact: true,
    })
    .waitFor();
  const download = page.waitForEvent("download");
  await panel
    .getByRole("button", {
      name: "Descargar resultado directamente",
      exact: true,
    })
    .click();
  const file = await download,
    output = path.join(artifacts, file.suggestedFilename());
  await file.saveAs(output);
  const actual = await stat(output),
    input = await stat(original);
  assert(actual.size < input.size);
  const probe = JSON.parse(
    execFileSync(
      "ffprobe",
      ["-v", "quiet", "-show_format", "-show_streams", "-of", "json", output],
      { encoding: "utf8" },
    ),
  );
  const video = probe.streams.find((s) => s.codec_type === "video"),
    audio = probe.streams.find((s) => s.codec_type === "audio");
  assert.equal(video.width, 852);
  assert.equal(video.height, 480);
  assert(audio, "source audio must be preserved");
  assert(
    Number(probe.format.duration) >= 3.5 && Number(probe.format.duration) < 5,
  );
  // Invalid import leaves both the original and previous compressed result usable.
  await panel.getByLabel("Archivo para comprimir").setInputFiles({
    name: "foto.png",
    mimeType: "image/png",
    buffer: Buffer.from("invalid"),
  });
  await panel
    .getByRole("alert")
    .filter({ hasText: "Elige un video" })
    .waitFor();
  assert(
    await panel
      .getByRole("button", { name: "Guardar video comprimido", exact: true })
      .isEnabled(),
  );
  // Recompression can be stopped and retried without losing the source.
  await panel.getByRole("button", { name: /Equilibrado/ }).click();
  await panel
    .getByRole("button", { name: "Comprimir video", exact: true })
    .click();
  await panel
    .getByRole("button", { name: "Cancelar compresión", exact: true })
    .click();
  await panel
    .getByText("Compresión cancelada. El original sigue disponible.", {
      exact: true,
    })
    .waitFor();
  await panel
    .getByRole("button", { name: "Comprimir video", exact: true })
    .waitFor();
  // A tiny source must never be reported as a successful size reduction.
  await panel.getByLabel("Archivo para comprimir").setInputFiles(tiny);
  await page.waitForFunction(
    () => !document.querySelector(".ve-compressor-start")?.disabled,
  );
  await panel
    .getByRole("button", { name: "Comprimir video", exact: true })
    .click();
  await panel
    .getByRole("button", { name: "Guardar video comprimido", exact: true })
    .waitFor({ timeout: 30000 });
  assert.match(
    await panel.locator(".ve-compressor-outcome").innerText(),
    /no es más pequeño/,
  );
  assert.equal(
    await panel.locator(".ve-compressor-outcome").getAttribute("data-reduced"),
    "false",
  );
  await panel
    .getByRole("button", { name: "Cerrar compresor", exact: true })
    .click();
  assert.equal(await page.locator(".ve-asset").count(), 0);
  assert.equal(await page.locator(".ve-clip").count(), 0);
  // Same tools work with an existing project and mobile layout, without modifying its timeline.
  await page.locator(".ve-editor > input[type=file]").setInputFiles(original);
  await page.getByText("1 archivo", { exact: false }).first().waitFor();
  await page.waitForFunction(
    () => document.querySelectorAll(".ve-asset").length === 1,
  );
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole("button", { name: "Comprimir", exact: true }).click();
  await panel.waitFor();
  await panel
    .getByLabel("Video de la biblioteca para comprimir")
    .selectOption({ label: "original.mp4" });
  await page.screenshot({
    path: path.join(artifacts, "compresor-movil.png"),
    fullPage: true,
  });
  assert(
    await panel.evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
    await panel.evaluate((el) =>
      JSON.stringify({
        width: el.clientWidth,
        scroll: el.scrollWidth,
        wide: [...el.querySelectorAll("*")]
          .filter(
            (c) =>
              c.getBoundingClientRect().right >
              el.getBoundingClientRect().right,
          )
          .map((c) => ({
            tag: c.tagName,
            cls: c.className,
            width: c.getBoundingClientRect().width,
          })),
      }),
    ),
  );
  assert(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth + 1,
    ),
  );
  await page.keyboard.press("Escape");
  assert.equal(await page.locator(".ve-asset").count(), 1);
  assert.equal(await page.locator(".ve-clip").count(), 1);
  assert.deepEqual(errors, []);
  assert.deepEqual(writes, []);
  assert.deepEqual(external, []);
  console.log(
    JSON.stringify({
      artifacts,
      originalBytes: input.size,
      compressedBytes: actual.size,
      video: {
        width: video.width,
        height: video.height,
        duration: probe.format.duration,
      },
      audio: audio.codec_name,
      canceledSaveRetainsResult: true,
      canceledCompression: true,
      honestTinyResult: true,
      mobile: true,
      projectPreserved: true,
      errors,
      writes,
      external,
    }),
  );
} catch (e) {
  if (page)
    await page.screenshot({
      path: path.join(artifacts, "failure.png"),
      fullPage: true,
    });
  throw e;
} finally {
  await browser.close();
}
