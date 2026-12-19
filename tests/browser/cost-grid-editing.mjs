// Synthetic regression of the real cost grid. Uses loopback fixtures; never writes financial records.
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { resolve, join } from "node:path";
import { createServer } from "node:http";
const { build } = await import(process.env.ESBUILD_MODULE_PATH ?? "esbuild");
const { chromium } = await import(
  process.env.PLAYWRIGHT_MODULE_PATH ?? "playwright"
);
const dir = await mkdtemp(join(tmpdir(), "cost-grid-"));
await build({
  stdin: {
    contents: `import React from'react';import{createRoot}from'react-dom/client';import{FixedCosts}from'./app/components/fixed-costs';createRoot(document.getElementById('root')).render(<FixedCosts/>);`,
    loader: "tsx",
    resolveDir: resolve("."),
  },
  bundle: true,
  jsx: "automatic",
  outfile: join(dir, "app.js"),
  platform: "browser",
  define: { "process.env.NODE_ENV": '"production"' },
});
const server = createServer(async (req, res) => {
  if (req.url === "/app.css") {
    res.setHeader("content-type", "text/css");
    res.end(await readFile(join(dir, "app.css")));
  } else if (req.url === "/app.js") {
    res.setHeader("content-type", "text/javascript");
    res.end(await readFile(join(dir, "app.js")));
  } else
    res.end(
      '<html><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/app.css"><body><div id="root"></div><script src="/app.js"></script></body></html>',
    );
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH,
  headless: true,
  args: ["--no-sandbox"],
});
try {
  const page = await browser.newPage({
    viewport: { width: 1280, height: 800 },
  });
  const writes = [];
  const row = {
    id: "existing",
    version: 1,
    project: "Proyecto Uno",
    unit: "Asesores",
    bonus: "0.00",
    conversionRate: null,
    targetCurrency: "PEN",
    entryType: "EXPENSE",
    sheetId: "sheet",
    date: "2026-12-18",
    kind: "FIXED",
    concept: "Guardado",
    category: "",
    country: "PE",
    location: "",
    person: "",
    quantity: 1,
    unitPrice: "10.00",
    amount: "10.00",
    currency: "PEN",
    paid: false,
    notes: "",
  };
  let saved = [];
  await page.route("**/api/fixed-costs**", async (route) => {
    const method = route.request().method();
    if (method === "POST") {
      const body = route.request().postDataJSON();
      writes.push(body);
      saved = body.rows.map((r, i) => ({
        ...r.entry,
        id: "new" + i,
        version: 1,
      }));
      await route.fulfill({ json: {} });
      return;
    }
    assert.equal(method, "GET");
    await route.fulfill({
      json: {
        projects: ["Proyecto Uno"],
        units: ["Asesores"],
        owner: true,
        canEdit: true,
        sheets: [{ id: "sheet", name: "Asesores" }],
        rows: [row, ...saved],
        total: 1 + saved.length,
        countries: ["PE"],
        categories: [],
        groups: [],
      },
    });
  });
  await page.goto(`http://127.0.0.1:${server.address().port}`);
  const grid = page.getByLabel("Tabla de gastos editable");
  await grid.waitFor();
  const cell = (label) => grid.getByLabel(label, { exact: true });
  // Empty clicks remain presentation only, even deep in the sheet.
  for (const label of [
    "Tipo de negocio fila 12",
    "Comisión / bono fila 20",
    "Concepto fila 5",
    "Moneda fila 30",
    "Convertir a fila 21",
    "Pago fila 19",
    "Fecha fila 18",
    "Conversión fila 15",
  ]) {
    await cell(label).click();
    await page
      .getByRole("heading", { name: "Costos fijos", exact: true })
      .click({ force: true });
    assert.equal(
      await page.getByRole("button", { name: /Guardar cambios/ }).count(),
      0,
    );
  }
  assert.equal(await grid.locator("tbody tr").count(), 51); // 50 rows + explicit append action.
  assert.equal(await cell("Tipo de costo fila 12").innerText(), "");
  assert.equal(writes.length, 0);
  // Keyboard navigation selects a cell without activating input or catalog.
  await cell("Concepto fila 1").focus();
  await page.keyboard.press("ArrowDown");
  assert.equal(
    await page.evaluate(() =>
      document.activeElement?.getAttribute("aria-label"),
    ),
    "Concepto fila 2",
  );
  assert.equal(
    await grid.locator('input[aria-label="Concepto fila 2"]').count(),
    0,
  );
  await page.keyboard.press("Tab");
  assert.equal(await grid.getByRole("listbox").count(), 0);
  await page.keyboard.type("No escribir");
  assert.equal(
    await page.getByRole("button", { name: /Guardar cambios/ }).count(),
    0,
  );
  // A direct click permits input; only that touched row enters the save payload.
  await cell("Concepto fila 12").click();
  await grid
    .locator('input[aria-label="Concepto fila 12"]')
    .fill("Nuevo gasto");
  await cell("Monto fila 12").click();
  await grid.locator('input[aria-label="Monto fila 12"]').fill("25.00");
  await cell("Tipo de negocio fila 12").click();
  await grid.getByRole("option", { name: "Proyecto Uno", exact: true }).click();
  await page
    .getByRole("button", { name: "Guardar cambios (1)", exact: true })
    .click();
  await page.getByText("Cambios guardados.", { exact: true }).waitFor();
  assert.equal(writes.length, 1);
  assert.equal(writes[0].rows.length, 1);
  assert.equal(writes[0].rows[0].entry.concept, "Nuevo gasto");
  assert.equal(writes[0].rows[0].entry.project, "Proyecto Uno");
  assert.equal(writes[0].rows[0].entry.amount, "25.00");
  assert.equal(writes[0].rows[0].id, undefined);
  await cell("Concepto fila 2").filter({ hasText: "Nuevo gasto" }).waitFor();
  // Pasting a block retains row positions without creating intervening records.
  await cell("Concepto fila 8").evaluate((el) => {
    const clipboardData = new DataTransfer();
    clipboardData.setData(
      "text/plain",
      "Pegado A\tProyecto Uno\tAsesores\tPE\t12.00\nPegado B\tProyecto Uno\tAsesores\tPE\t14.00",
    );
    el.dispatchEvent(
      new ClipboardEvent("paste", {
        clipboardData,
        bubbles: true,
        cancelable: true,
      }),
    );
  });
  await page
    .getByRole("button", { name: "Guardar cambios (2)", exact: true })
    .waitFor();
  assert.equal(await cell("Concepto fila 8").innerText(), "Pegado A");
  assert.equal(await cell("Concepto fila 9").innerText(), "Pegado B");
  assert.equal(await cell("Tipo de costo fila 7").innerText(), "");
  await page.getByRole("button", { name: "Descartar", exact: true }).click();
  assert.equal(await cell("Concepto fila 8").innerText(), "");
  assert.equal(writes.length, 1);
  console.log(
    "PASS: blank clicks never add rows or dirty values; navigation stays read-only; explicit cell editing and canonical catalog save only the touched row",
  );
} finally {
  await browser.close();
  await new Promise((r) => server.close(r));
  await rm(dir, { recursive: true, force: true });
}
