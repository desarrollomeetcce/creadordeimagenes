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
const dir = await mkdtemp(join(tmpdir(), "hosting-ui-"));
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
  const context = await browser.newContext({
    viewport: { width: 1280, height: 850 },
  });
  const one = await context.newPage(),
    two = await context.newPage();
  one.setDefaultTimeout(15000);
  two.setDefaultTimeout(15000);
  const errors = [];
  one.on("pageerror", (e) => errors.push(e.message));
  two.on("pageerror", (e) => errors.push(e.message));
  const first = {
    id: "entry",
    version: 1,
    project: "Educación",
    unit: "Servidores",
    bonus: "0.00",
    conversionRate: null,
    targetCurrency: "PEN",
    entryType: "EXPENSE",
    sheetId: "sheet",
    date: "2026-12-19",
    kind: "FIXED",
    concept: "Hostinger",
    category: "",
    country: "Colombia",
    location: "",
    person: "",
    quantity: 1,
    unitPrice: "10.00",
    amount: "10.00",
    currency: "PEN",
    paid: false,
    notes: "",
  };
  let rows = [first],
    drafts = [],
    details = [],
    sheets = [{ id: "sheet", name: "Servidores" }],
    copies = new Map();
  await context.route("**/api/fixed-costs**", async (route) => {
    const u = new URL(route.request().url()),
      method = route.request().method(),
      body = method === "GET" ? null : route.request().postDataJSON();
    if (u.pathname.endsWith("/live")) {
      const result = [];
      for (const item of body.rows) {
        const id = item.id || item.requestId,
          old =
            rows.find((r) => r.id === id) || drafts.find((r) => r.id === id);
        const entry = { ...(old || item.entry) };
        for (const [field, value] of Object.entries(item.entry)) {
          if (
            field === "amount" ||
            JSON.stringify(value) === JSON.stringify(item.base[field])
          )
            continue;
          if (
            old &&
            JSON.stringify(old[field]) !== JSON.stringify(item.base[field]) &&
            JSON.stringify(old[field]) !== JSON.stringify(value)
          )
            return route.fulfill({
              status: 409,
              json: { error: "Otra persona cambió el campo" },
            });
          entry[field] = value;
        }
        entry.id = id;
        entry.version = (old?.version || 0) + 1;
        if (entry.concept.trim() && /^\d+(\.\d*)?$/.test(entry.unitPrice)) {
          entry.amount = (Number(entry.unitPrice) * entry.quantity).toFixed(2);
          delete entry.isDraft;
          delete entry.draftIssue;
          drafts = drafts.filter((r) => r.id !== id);
          const at = rows.findIndex((r) => r.id === id);
          if (at >= 0) rows[at] = entry;
          else rows.push(entry);
        } else {
          entry.isDraft = true;
          entry.draftIssue = "Borrador compartido";
          drafts = drafts.filter((r) => r.id !== id);
          drafts.push(entry);
        }
        result.push({ key: item.key, row: entry });
      }
      return route.fulfill({ json: { rows: result } });
    }
    if (u.pathname.endsWith("/details") && method === "POST") {
      let row = details.find((r) => r.id === body.id);
      if (!row) {
        row = {
          id: body.id,
          parentId: body.parentId,
          sheetId: "sheet",
          position: details.length + 1,
          name: "",
          domain: "",
          description: "",
          url: "",
          loginUrl: "",
          username: "",
          hasPassword: false,
          version: 1,
        };
        details.push(row);
      }
      return route.fulfill({ json: { row } });
    }
    if (u.pathname.includes("/details/") && method === "PATCH") {
      const id = u.pathname.split("/").at(-1),
        row = details.find((r) => r.id === id);
      Object.assign(row, body.entry, { version: row.version + 1 });
      return route.fulfill({ json: { row } });
    }
    if (u.pathname.includes("/sheets/") && u.pathname.endsWith("/summary")) {
      const id = u.pathname.split("/").at(-2),
        count = rows.filter((r) => r.sheetId === id).length;
      return route.fulfill({
        json: { entries: count, totalEntries: count, hosting: 0 },
      });
    }
    if (u.pathname.includes("/sheets/") && method === "PATCH") {
      const id = u.pathname.split("/").at(-1);
      sheets.find((s) => s.id === id).name = body.name;
      return route.fulfill({ json: { ok: true } });
    }
    if (u.pathname.endsWith("/duplicate")) {
      if (copies.has(body.requestId))
        return route.fulfill({ json: copies.get(body.requestId) });
      const sheet = { id: "copy-" + sheets.length, name: body.name };
      sheets.push(sheet);
      const value = { sheet, copiedCount: 0 };
      copies.set(body.requestId, value);
      return route.fulfill({ json: value });
    }
    if (u.pathname.includes("/sheets/") && method === "DELETE") {
      const id = u.pathname.split("/").at(-1);
      sheets = sheets.filter((s) => s.id !== id);
      return route.fulfill({ json: { ok: true } });
    }
    assert.equal(method, "GET");
    const scope = u.searchParams.get("sheet"),
      expanded = (u.searchParams.get("details") || "").split(",");
    return route.fulfill({
      json: {
        autoSave: true,
        projects: ["Educación"],
        units: ["Servidores"],
        owner: true,
        canEdit: true,
        sheets,
        rows: rows.filter((r) => !scope || r.sheetId === scope),
        drafts: drafts.filter((r) => !scope || r.sheetId === scope),
        total: rows.length,
        countries: ["Colombia"],
        categories: [],
        groups: [],
        details: details.filter((d) => expanded.includes(d.parentId)),
        detailParents: expanded,
        detailCounts: [{ parentId: "entry", count: details.length }],
      },
    });
  });
  const address = `http://127.0.0.1:${server.address().port}`;
  await Promise.all([one.goto(address), two.goto(address)]);
  const grid1 = one.getByLabel("Tabla de gastos editable"),
    grid2 = two.getByLabel("Tabla de gastos editable");
  await grid1.waitFor();
  await grid2.waitFor();
  assert.equal(
    await one.getByRole("button", { name: /Guardar cambios/ }).count(),
    0,
  );
  await grid1.getByLabel("Concepto fila 1", { exact: true }).click();
  await grid1
    .locator('textarea[aria-label="Concepto fila 1"]')
    .fill("Hostinger compartido\nTexto completo");
  await grid2
    .getByLabel("Concepto fila 1", { exact: true })
    .filter({ hasText: "Hostinger compartido" })
    .waitFor();
  await grid2.getByLabel("Monto fila 1", { exact: true }).click();
  const numeric = grid2.locator('input[aria-label="Monto fila 1"]');
  assert((await numeric.boundingBox()).width > 60);
  await numeric.click();
  await numeric.fill("25");
  await grid1
    .getByLabel("Monto fila 1", { exact: true })
    .filter({ hasText: "PEN 25" })
    .waitFor();
  assert.equal(rows[0].amount, "25.00");
  await grid1.getByLabel("Concepto fila 2", { exact: true }).click();
  await grid1
    .locator('textarea[aria-label="Concepto fila 2"]')
    .fill("Borrador visible");
  await grid2
    .getByLabel("Concepto fila 2", { exact: true })
    .filter({ hasText: "Borrador visible" })
    .waitFor();
  assert.equal(rows.length, 1);
  assert.equal(drafts.length, 1);
  await grid1.getByLabel("Monto fila 2", { exact: true }).click();
  await grid1.locator('input[aria-label="Monto fila 2"]').fill("12");
  await one.waitForFunction(() =>
    document
      .querySelector(".fc-command-bar")
      ?.textContent.includes("Datos compartidos"),
  );
  assert.equal(rows.length, 2);
  // Open and scroll the country chooser without closing it, then commit a typed country.
  await grid1.getByLabel("País fila 1", { exact: true }).click();
  assert.equal(await grid1.getByRole("listbox").count(), 0);
  await grid1
    .getByRole("button", { name: "Opciones de País fila 1", exact: true })
    .click();
  const picker = grid1.getByRole("listbox");
  await picker.waitFor();
  await picker.evaluate((el) => {
    el.scrollTop = el.scrollHeight;
  });
  await picker.waitFor();
  const pickerBox = await picker.boundingBox();
  await one.mouse.move(pickerBox.x + pickerBox.width - 3, pickerBox.y + 30);
  await one.mouse.down();
  await grid1
    .getByRole("combobox", { name: "País fila 1", exact: true })
    .evaluate((el) => el.blur());
  await picker.waitFor();
  await one.mouse.up();
  await picker.waitFor();
  await grid1
    .getByRole("combobox", { name: "País fila 1", exact: true })
    .fill("Ecuador");
  await grid1.getByLabel("Monto fila 1", { exact: true }).click();
  await grid2
    .getByLabel("País fila 1", { exact: true })
    .filter({ hasText: "Ecuador" })
    .waitFor();
  // Parent-child rows contain no monetary field; editing a project never increases the cost total.
  await grid1
    .getByRole("button", { name: "Proyectos de fila 1", exact: true })
    .click();
  const group = one.getByRole("region", {
    name: /Proyectos vinculados a Hostinger/,
  });
  await group
    .getByRole("button", { name: "＋ Añadir proyecto", exact: true })
    .click();
  await group
    .getByLabel("Proyecto / web de proyecto 1", { exact: true })
    .click();
  await group
    .getByRole("textbox", { name: "Proyecto / web de proyecto 1", exact: true })
    .fill("Web principal");
  await one.waitForFunction(() =>
    document
      .querySelector(".fc-cost-details")
      ?.textContent.includes("Compartido"),
  );
  await grid2
    .getByRole("button", { name: "Proyectos de fila 1", exact: true })
    .click();
  const otherGroup = two.getByRole("region", {
    name: /Proyectos vinculados a Hostinger/,
  });
  await otherGroup
    .getByLabel("Proyecto / web de proyecto 1", { exact: true })
    .filter({ hasText: "Web principal" })
    .waitFor();
  assert.equal(rows.length, 2);
  assert.equal(rows[0].amount, "25.00");
  await group
    .getByRole("button", { name: "＋ Añadir proyecto", exact: true })
    .click();
  await group
    .getByLabel("Proyecto / web de proyecto 2", { exact: true })
    .waitFor();
  await group
    .getByLabel("Proyecto / web de proyecto 1", { exact: true })
    .focus();
  await one.keyboard.press("Shift+ArrowDown");
  await one.keyboard.press("Shift+ArrowRight");
  assert.equal(await group.locator(".fc-range-selected").count(), 4);
  // Per-sheet actions use explicit dots and a review dialog.
  await one
    .getByRole("button", { name: "Opciones de hoja Servidores", exact: true })
    .click();
  await one
    .getByRole("dialog", { name: "Opciones de hoja Servidores", exact: true })
    .getByRole("button", { name: "Cambiar nombre", exact: true })
    .click();
  await one
    .getByLabel("Nombre de la hoja", { exact: true })
    .fill("Servidores compartidos");
  await one
    .getByRole("button", { name: "Guardar nombre", exact: true })
    .click();
  await two
    .getByRole("button", {
      name: "Opciones de hoja Servidores compartidos",
      exact: true,
    })
    .waitFor();
  await one
    .getByRole("button", {
      name: "Opciones de hoja Servidores compartidos",
      exact: true,
    })
    .click();
  await one
    .getByRole("dialog", {
      name: "Opciones de hoja Servidores compartidos",
      exact: true,
    })
    .getByRole("button", { name: "Duplicar hoja", exact: true })
    .click();
  await one
    .getByRole("dialog", {
      name: "Duplicar hoja Servidores compartidos",
      exact: true,
    })
    .getByRole("button", { name: "Duplicar hoja", exact: true })
    .click();
  await one
    .getByRole("button", {
      name: "Opciones de hoja Servidores compartidos copia",
      exact: true,
    })
    .waitFor();
  assert.equal(rows.length, 2);
  await one
    .getByRole("button", {
      name: "Opciones de hoja Servidores compartidos copia",
      exact: true,
    })
    .click();
  await one
    .getByRole("dialog", {
      name: "Opciones de hoja Servidores compartidos copia",
      exact: true,
    })
    .getByRole("button", { name: "Eliminar hoja", exact: true })
    .click();
  await one
    .getByRole("dialog", {
      name: "Eliminar hoja Servidores compartidos copia",
      exact: true,
    })
    .getByRole("button", { name: "Eliminar hoja", exact: true })
    .click();
  await one
    .getByRole("button", {
      name: "Opciones de hoja Servidores compartidos copia",
      exact: true,
    })
    .waitFor({ state: "detached" });
  assert.deepEqual(errors, []);
  console.log(
    "PASS: two-window autosave and shared drafts, visible amount input, typed country, scrolling chooser, child projects without duplicate cost, Shift ranges and per-sheet rename/duplicate/delete",
  );
  await context.close();
} finally {
  await browser.close();
  await new Promise((r) => server.close(r));
  await rm(dir, { recursive: true, force: true });
}
