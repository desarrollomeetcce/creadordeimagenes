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
  page.setDefaultTimeout(10000);
  page.on("pageerror", (e) => console.log("PAGE ERROR", e.message));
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
      for (const [i, r] of body.rows.entries()) {
        if (r.id === row.id) Object.assign(row, r.entry);
        else saved.push({ ...r.entry, id: "new" + i, version: 1 });
      }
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
    "Monto fila 30",
    "Comisión / bono fila 21",
    "Pago fila 19",
    "Fecha fila 18",
    "Subtotal fila 15",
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
    await grid.locator('textarea[aria-label="Concepto fila 2"]').count(),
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
    .locator('textarea[aria-label="Concepto fila 12"]')
    .fill("Nuevo gasto\nDetalle completo");
  await cell("Monto fila 12").click();
  await grid.locator('input[aria-label="Monto fila 12"]').fill("25.00");
  await cell("Tipo de negocio fila 12").click();
  assert.equal(await grid.getByRole("listbox").count(), 0);
  await grid
    .getByRole("combobox", { name: "Tipo de negocio fila 12", exact: true })
    .fill("Proy");
  assert.equal(await grid.getByRole("listbox").count(), 0);
  // Lower rows remain visible and clickable while editing the catalog cell.
  await cell("Tipo de negocio fila 13").click();
  assert.equal(await grid.getByRole("listbox").count(), 0);
  await cell("Tipo de negocio fila 12").click();
  const toggle = grid.getByRole("button", {
    name: "Opciones de Tipo de negocio fila 12",
    exact: true,
  });
  await toggle.click();
  await grid.getByRole("listbox").waitFor();
  await toggle.click();
  assert.equal(await grid.getByRole("listbox").count(), 0);
  await grid
    .getByRole("combobox", { name: "Tipo de negocio fila 12", exact: true })
    .press("Alt+ArrowDown");
  await grid.getByRole("option", { name: "Proyecto Uno", exact: true }).click();
  assert.equal(await grid.getByRole("listbox").count(), 0);
  await page
    .getByRole("button", { name: "Guardar cambios (1)", exact: true })
    .click();
  await page.getByText("Cambios guardados.", { exact: true }).waitFor();
  assert.equal(writes.length, 1);
  assert.equal(writes[0].rows.length, 1);
  assert.equal(
    writes[0].rows[0].entry.concept,
    "Nuevo gasto\nDetalle completo",
  );
  assert.equal(writes[0].rows[0].entry.project, "Proyecto Uno");
  assert.equal(writes[0].rows[0].entry.amount, "25.00");
  assert.equal(writes[0].rows[0].id, undefined);
  assert.equal("convertedAmount" in writes[0].rows[0].entry, false);
  await cell("Concepto fila 2")
    .filter({ hasText: "Nuevo gasto\nDetalle completo" })
    .waitFor();
  // Country does not choose currency; rate and converted amount are separate cells.
  await cell("País fila 1").click();
  await grid.locator('input[aria-label="País fila 1"]').fill("Colombia");
  await cell("Monto fila 1").click();
  await grid.locator('input[aria-label="Monto fila 1"]').waitFor();
  await grid.locator('input[aria-label="Monto fila 1"]').fill("100000");
  assert.equal(
    await grid
      .getByLabel("Moneda de monto fila 1", { exact: true })
      .inputValue(),
    "PEN",
  );
  await grid
    .getByLabel("Moneda de monto fila 1", { exact: true })
    .selectOption("COP");
  await cell("Comisión / bono fila 1").click();
  assert.equal(
    await grid
      .getByLabel("Moneda de comisión / bono fila 1", { exact: true })
      .inputValue(),
    "COP",
  );
  await grid
    .locator('input[aria-label="Comisión / bono fila 1"]')
    .fill("10000");
  await cell("Subtotal fila 1").click();
  await grid
    .getByLabel("Tasa de conversión fila 1", { exact: true })
    .fill("0.001");
  await cell("País fila 1").click();
  await grid.locator('input[aria-label="País fila 1"]').fill("Perú");
  assert.equal(await cell("Monto fila 1").innerText(), "COP 100000");
  assert.equal(await cell("Comisión / bono fila 1").innerText(), "COP 10000");
  assert.equal(await cell("Subtotal fila 1").innerText(), "PEN 110.00");
  await cell("Subtotal fila 1").click();
  assert.equal(
    await grid
      .getByLabel("Tasa de conversión fila 1", { exact: true })
      .inputValue(),
    "0.001",
  );
  await grid
    .getByLabel("Moneda del subtotal fila 1", { exact: true })
    .selectOption("USD");
  assert.equal(
    await grid
      .getByLabel("Resultado del subtotal fila 1", { exact: true })
      .innerText(),
    "—",
  );
  await grid
    .getByLabel("Tasa de conversión fila 1", { exact: true })
    .fill("0.00025");
  assert.equal(
    await grid
      .getByLabel("Resultado del subtotal fila 1", { exact: true })
      .innerText(),
    "27.50",
  );
  await cell("Descripción fila 1").click();
  await grid
    .locator('textarea[aria-label="Descripción fila 1"]')
    .fill("Actividad de servidores\nDominio principal");
  await page
    .getByRole("button", { name: "Guardar cambios (1)", exact: true })
    .click();
  await cell("País fila 1").filter({ hasText: "Perú" }).waitFor();
  assert.equal(writes.length, 2);
  assert.equal(
    writes[1].rows[0].entry.notes,
    "Actividad de servidores\nDominio principal",
  );
  assert.equal(writes[1].rows[0].entry.currency, "COP");
  assert.equal(writes[1].rows[0].entry.targetCurrency, "USD");
  assert.equal(writes[1].rows[0].entry.country, "Perú");
  assert.equal(writes[1].rows[0].entry.amount, "100000.00");
  assert.equal("convertedAmount" in writes[1].rows[0].entry, false);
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
  assert.equal(writes.length, 2);
  console.log(
    "PASS: inline amount/bonus currencies and subtotal target/rate, country independence and original save amount; blank clicks never add rows or dirty values; navigation stays read-only; explicit cell editing and canonical catalog save only the touched row",
  );
} finally {
  await browser.close();
  await new Promise((r) => server.close(r));
  await rm(dir, { recursive: true, force: true });
}
