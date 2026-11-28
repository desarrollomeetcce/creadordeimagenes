import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import assert from "node:assert/strict";
import sharp from "sharp";
const loaded = await import(process.env.PLAYWRIGHT_MODULE_PATH || "playwright"),
  { chromium } = loaded.default || loaded;
const base = process.env.EDITOR_BASE_URL || "http://127.0.0.1:3185";
if (!["localhost", "127.0.0.1"].includes(new URL(base).hostname))
  throw new Error("Local QA only");
const artifacts = await mkdtemp(path.join(tmpdir(), "pulpo-studio-devices-"));
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH || "/usr/bin/chromium",
  headless: true,
  args: ["--no-sandbox"],
});
const devices = [
  {
    name: "desktop",
    viewport: { width: 1440, height: 1000 },
    userAgent:
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/140.0.0.0 Safari/537.36",
  },
  {
    name: "android",
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
    userAgent:
      "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/140.0.0.0 Mobile Safari/537.36",
  },
  {
    name: "iphone",
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
    userAgent:
      "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Version/18.0 Mobile/15E148 Safari/604.1",
  },
];
const errors = [];
try {
  for (const device of devices) {
    const { name, ...config } = device,
      context = await browser.newContext(config),
      page = await context.newPage();
    page.on("pageerror", (e) => errors.push(e.message));
    await page.goto(base + "/editor-app/install");
    await page.getByRole("heading", { name: /Un estudio/ }).waitFor();
    await page
      .getByText("Cómo instalar en Windows, Mac, Android o iPhone", {
        exact: true,
      })
      .click();
    if (name === "iphone")
      await page
        .getByText("Abre esta página en Safari.", { exact: false })
        .waitFor();
    if (name === "android")
      await page
        .getByText("En Chrome, abre el menú", { exact: false })
        .waitFor();
    assert.ok(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth + 2,
      ),
    );
    await page.screenshot({
      path: path.join(artifacts, `install-${name}.png`),
      fullPage: true,
    });
    if (name === "desktop") {
      await page.evaluate(() => {
        const e = new Event("beforeinstallprompt");
        Object.assign(e, {
          prompt: async () => {},
          userChoice: Promise.resolve({ outcome: "dismissed" }),
        });
        window.dispatchEvent(e);
      });
      await page
        .getByRole("button", { name: "Instalar Pulpo Studio", exact: true })
        .click();
      await page
        .getByText("Puedes seguir creando aquí", { exact: false })
        .waitFor();
    }
    if (name === "android") {
      await page.addInitScript(() => {
        if (navigator.mediaDevices)
          Object.defineProperty(navigator.mediaDevices, "getDisplayMedia", {
            value: undefined,
            configurable: true,
          });
      });
      await page.route("**/api/**", async (route) => {
        const url = new URL(route.request().url());
        await route.fulfill({
          json:
            url.pathname === "/api/auth/me"
              ? {
                  id: "studio-phone-qa",
                  role: "OWNER",
                  name: "Marketing QA",
                  email: "qa@example.invalid",
                  aiAccessEnabled: true,
                }
              : url.pathname === "/api/privacy/visual-audit"
                ? { enabled: false, retentionDays: 7 }
                : {},
        });
      });
      await page.goto(base + "/?view=video-editor");
      await page.locator(".ve-editor").waitFor();
      assert.equal(await page.locator(".ve-tool-panel").isVisible(), false);
      await page.getByRole("button", { name: "Estilo", exact: true }).click();
      await page
        .getByRole("dialog", { name: "Herramientas del video", exact: true })
        .waitFor();
      await page.keyboard.press("Tab");
      assert.ok(
        await page.evaluate(() =>
          document
            .querySelector(".ve-tool-panel")
            .contains(document.activeElement),
        ),
      );
      await page.keyboard.press("Escape");
      assert.equal(await page.locator(".ve-tool-panel").isVisible(), false);
      // The upload input remains mounted while Style is selected; the empty-stage CTA must still work.
      const fixture = path.join(artifacts, "Portada.png");
      await sharp(
        Buffer.from(
          '<svg xmlns="http://www.w3.org/2000/svg" width="720" height="1280"><rect width="720" height="1280" fill="#26434c"/><circle cx="650" cy="300" r="240" fill="#bda1ec"/><circle cx="650" cy="300" r="180" fill="#e6b496"/><path d="M0 950Q350 700 720 950V1280H0Z" fill="#5b8574"/><text x="60" y="695" fill="#f4f0e6" font-family="DejaVu Sans" font-size="76" font-weight="bold">Historias</text><text x="60" y="785" fill="#f4f0e6" font-family="DejaVu Sans" font-size="76" font-weight="bold">que conectan.</text><text x="60" y="1130" fill="#d5e2d6" font-family="DejaVu Sans" font-size="20">DEMO VISUAL · PULPO STUDIO</text></svg>',
        ),
      )
        .png()
        .toFile(fixture);
      const choosing = page.waitForEvent("filechooser");
      await page
        .getByRole("button", { name: "Crear mi video", exact: true })
        .click();
      await (await choosing).setFiles(fixture);
      await page.getByText("1 archivo listo.", { exact: false }).waitFor();
      assert.equal(await page.locator(".ve-clip").count(), 1);
      await page
        .getByRole("button", { name: "Ajustes del clip", exact: true })
        .click();
      await page
        .getByRole("dialog", { name: "Ajustes del clip", exact: true })
        .waitFor();
      const field = page.getByRole("textbox", { name: "Texto sobre el video" });
      assert.ok(
        await field.evaluate(
          (el) => parseFloat(getComputedStyle(el).fontSize) >= 16,
        ),
      );
      await field.fill("Crea algo tuyo");
      const ending = page.getByLabel("Hasta (s)", { exact: false });
      await ending.fill("");
      await page
        .getByRole("button", { name: "Cerrar ajustes", exact: true })
        .click();
      await page.getByRole("button", { name: "Exportar", exact: true }).click();
      await page
        .getByRole("dialog", { name: "Ajustes del clip", exact: true })
        .waitFor();
      assert.equal(await ending.evaluate((el) => el.checkValidity()), false);
      await ending.fill("5");
      await ending.press("Tab");

      await page
        .getByRole("button", { name: "Cerrar ajustes", exact: true })
        .click();
      const frame = await page.locator(".ve-screen").boundingBox();
      assert.ok(Math.abs(frame.width / frame.height - 9 / 16) < 0.03);
      const dock = await page.locator(".ve-tabs").boundingBox();
      assert.ok(dock.y + dock.height <= 844 + 1);
      assert.ok(dock.y > 730);
      const closeNotice = page.getByRole("button", {
        name: "Cerrar aviso del editor",
        exact: true,
      });
      if (await closeNotice.isVisible()) await closeNotice.click();
      await page.screenshot({
        path: path.join(artifacts, "editor-phone.png"),
        fullPage: false,
      });
      await page.getByRole("button", { name: "Medios", exact: true }).click();
      assert.equal(
        await page
          .getByRole("button", {
            name: "Capturar pantalla, ventana o pestaña",
            exact: false,
          })
          .isDisabled(),
        true,
      );
      await page
        .getByText("usa el grabador del teléfono", { exact: false })
        .waitFor();
      await page.screenshot({
        path: path.join(artifacts, "editor-phone-tools.png"),
        fullPage: true,
      });
      await page
        .getByRole("button", { name: "Cerrar herramientas", exact: true })
        .click();
      assert.ok(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth + 2,
        ),
      );
    }
    await context.close();
  }
  assert.deepEqual(errors, []);
  console.log(
    JSON.stringify({
      artifacts,
      installerPlatforms: ["desktop", "android", "iphone"],
      mobileDrawers: true,
      focusAndEscape: true,
      uploadsFromStyle: true,
      frameAspect: true,
      captureLimits: true,
      errors,
    }),
  );
} finally {
  await browser.close();
}
