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
  const page = await browser.newPage({
    viewport: { width: 1280, height: 850 },
  });
  page.setDefaultTimeout(10000);
  page.on("pageerror", (e) => console.log("PAGE ERROR", e.message));
  let serverRows = [],
    businesses = ["Negocio A", "Negocio B"],
    submitted;
  const fixture = {
    projects: businesses,
    units: ["Tecnología"],
    owner: true,
    canEdit: true,
    sheets: [{ id: "sheet", name: "Tecnología" }],
    rows: [],
    total: 0,
    countries: [],
    categories: [],
    groups: [],
  };
  await page.route("**/api/fixed-costs**", async (route) => {
    const u = new URL(route.request().url()),
      method = route.request().method();
    if (u.pathname === "/api/fixed-costs/servers" && method === "GET")
      return route.fulfill({ json: { rows: serverRows } });
    if (u.pathname === "/api/fixed-costs/servers" && method === "POST") {
      submitted = route.request().postDataJSON();
      serverRows = [
        { ...submitted.hosting, version: 1, hasAccess: !!submitted.access },
      ];
      return route.fulfill({ json: { row: serverRows[0] } });
    }
    if (u.pathname === "/api/fixed-costs/options") {
      const body = route.request().postDataJSON();
      const list = body.kind === "PROJECT" ? fixture.projects : fixture.units;
      const next =
        method === "DELETE"
          ? list.filter((name) => name !== body.name)
          : [...list, ...body.names];
      if (body.kind === "PROJECT") {
        businesses = next;
        fixture.projects = next;
      } else fixture.units = next;
      return route.fulfill({ json: { ok: true } });
    }
    assert.equal(method, "GET");
    await route.fulfill({ json: fixture });
  });
  await page.goto(`http://127.0.0.1:${server.address().port}`);
  const grid = page.getByLabel("Tabla de gastos editable");
  await grid.waitFor();
  await grid.getByRole("columnheader", { name: /^Tipo de negocio/ }).waitFor();
  await grid.getByRole("columnheader", { name: /^Tipo de costo/ }).waitFor();
  await page.locator(".fc-column-settings summary").click();
  await page.getByLabel("Mostrar columna Subtotal", { exact: true }).uncheck();
  assert.equal(
    await grid.getByRole("columnheader", { name: /^Subtotal/ }).count(),
    0,
  );
  await page
    .getByLabel("Nombre de columna Tipo de costo", { exact: true })
    .fill("Categoría propia");
  await grid.getByRole("columnheader", { name: /^Categoría propia/ }).waitFor();
  await page
    .getByRole("button", { name: "Fijar Concepto", exact: true })
    .click();
  assert.equal(
    await grid
      .getByRole("columnheader", { name: /^Concepto/ })
      .evaluate((el) => getComputedStyle(el).position),
    "sticky",
  );
  await page.locator(".fc-column-settings summary").click();
  // Column controls are directly reachable from the table headings.
  await grid
    .getByRole("button", { name: "Tipo de negocio", exact: true })
    .click();
  let menu = page.getByRole("dialog", {
    name: "Editar columna Tipo de negocio",
    exact: true,
  });
  await menu
    .getByLabel("Nombre de la columna", { exact: true })
    .fill("Mi negocio");
  await menu
    .getByRole("button", { name: "Guardar nombre", exact: true })
    .click();
  await grid.getByRole("button", { name: "Mi negocio", exact: true }).waitFor();
  await page.reload();
  await grid.getByRole("button", { name: "Mi negocio", exact: true }).waitFor();
  await grid.getByRole("button", { name: "Monto", exact: true }).click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Mover a la izquierda", exact: true })
    .click();
  const headings = await grid
    .locator("thead tr")
    .last()
    .locator("th")
    .allTextContents();
  assert(
    headings.findIndex((n) => n.startsWith("Monto")) <
      headings.findIndex((n) => n.startsWith("País")),
  );
  await grid.getByRole("button", { name: "Mi negocio", exact: true }).click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Eliminar columna", exact: true })
    .click();
  assert.equal(
    await grid.getByRole("button", { name: "Mi negocio", exact: true }).count(),
    0,
  );
  await page.locator(".fc-column-settings summary").click();
  await page
    .getByRole("button", { name: "Eliminar columna Monto", exact: true })
    .click();
  assert.equal(
    await grid.getByRole("button", { name: "Monto", exact: true }).count(),
    0,
  );
  await page.getByLabel("Mostrar columna Monto", { exact: true }).check();
  await grid.getByRole("button", { name: "Monto", exact: true }).waitFor();
  await page
    .getByRole("button", { name: "Cerrar parámetros", exact: true })
    .click();
  await grid.getByRole("button", { name: "País", exact: true }).click();
  await page
    .getByRole("dialog")
    .getByLabel("Reemplazar columna por", { exact: true })
    .selectOption("notes");
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Reemplazar columna", exact: true })
    .click();
  assert.equal(
    await grid.getByRole("button", { name: "País", exact: true }).count(),
    0,
  );
  await grid.getByLabel("Descripción fila 1", { exact: true }).click();
  await grid
    .locator('textarea[aria-label="Descripción fila 1"]')
    .fill("Actividad del proyecto");
  assert.equal(
    await grid.locator('textarea[aria-label="Descripción fila 1"]').inputValue(),
    "Actividad del proyecto",
  );
  await page.getByRole("button", { name: "Descartar", exact: true }).click();
  await grid.getByRole("button", { name: "Descripción", exact: true }).click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Eliminar columna", exact: true })
    .click();
  await page.locator(".fc-column-settings summary").click();
  await page
    .getByRole("button", {
      name: "Insertar columna de descripción",
      exact: true,
    })
    .click();
  await grid
    .getByRole("button", { name: "Descripción", exact: true })
    .waitFor();
  await page
    .getByRole("button", { name: "Servidores y hosting", exact: true })
    .click();
  const hosting = page.getByRole("region", {
    name: "Servidores y hosting",
    exact: true,
  });
  await hosting
    .getByRole("button", { name: "Costo contratado", exact: true })
    .click();
  await page
    .getByRole("dialog")
    .getByLabel("Nombre de la columna", { exact: true })
    .fill("Costo del servicio");
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Guardar nombre", exact: true })
    .click();
  await hosting
    .getByRole("button", { name: "Costo del servicio", exact: true })
    .waitFor();
  await hosting
    .getByRole("button", { name: "Añadir servidor", exact: true })
    .click();
  await hosting
    .getByLabel("Hosting", { exact: true })
    .fill("Proveedor fixture");
  await hosting.getByLabel("Servidor", { exact: true }).fill("Servidor A");
  await hosting
    .getByLabel("Fecha de creación", { exact: true })
    .fill("2020-01-01");
  await hosting.getByLabel("Caducidad", { exact: true }).fill("2099-12-31");
  await hosting.getByLabel("Costo contratado", { exact: true }).fill("1200");
  await hosting
    .getByLabel("Moneda del costo contratado", { exact: true })
    .selectOption("USD");
  for (const name of ["Negocio A", "Negocio B"]) {
    await hosting
      .getByRole("button", {
        name: "Añadir tipo de negocio al servidor",
        exact: true,
      })
      .click();
    await hosting
      .getByLabel("Tipo de negocio", { exact: true })
      .last()
      .selectOption(name);
  }
  await hosting
    .getByLabel("URL del proyecto 1", { exact: true })
    .fill("https://example.test/a");
  await hosting
    .getByLabel("URL del proyecto 2", { exact: true })
    .fill("https://example.test/b");
  await hosting
    .getByRole("button", { name: "Configurar accesos", exact: true })
    .click();
  await hosting
    .getByLabel("Usuario del servidor", { exact: true })
    .fill("fixture-user");
  await hosting
    .getByLabel("Contraseña del servidor", { exact: true })
    .fill("fixture-password");
  await hosting
    .getByRole("button", { name: "Ocultar contraseñas", exact: true })
    .click();
  assert.equal(
    await hosting
      .getByLabel("Contraseña del servidor", { exact: true })
      .getAttribute("type"),
    "password",
  );
  // Catalog can be extended while preserving an unfinished server draft.
  await hosting
    .getByRole("button", { name: "Catálogo de tipos de negocio", exact: true })
    .click();
  const catalogWindow = page.getByRole("dialog", {
    name: "Catálogo de tipos de negocio",
    exact: true,
  });
  const initialWidth = (await catalogWindow.boundingBox()).width;
  await catalogWindow
    .getByRole("button", { name: "Ampliar catálogo", exact: true })
    .click();
  assert((await catalogWindow.boundingBox()).width > initialWidth);
  await page
    .getByLabel("Nombres de tipos de negocio", { exact: true })
    .fill("Negocio C");
  await page
    .getByRole("button", { name: "Guardar nombres", exact: true })
    .click();
  await hosting
    .getByRole("option", { name: "Negocio C", exact: true })
    .first()
    .waitFor({ state: "attached" });
  await page
    .getByRole("button", { name: "Cerrar catálogo", exact: true })
    .click();
  assert.equal(
    await hosting.getByLabel("Servidor", { exact: true }).inputValue(),
    "Servidor A",
  );
  await hosting
    .getByRole("button", { name: "Guardar servidor", exact: true })
    .click();
  await hosting
    .getByRole("cell", { name: "USD 100.00", exact: true })
    .waitFor();
  assert.equal(serverRows.length, 1);
  assert.equal(submitted.hosting.projects.length, 2);
  assert.equal(submitted.access.server.password, "fixture-password");
  assert.equal(
    await hosting
      .getByLabel("Contraseña del servidor", { exact: true })
      .count(),
    0,
  );
  assert(
    !(await page.evaluate(() => JSON.stringify(localStorage))).includes(
      "fixture-password",
    ),
  );
  assert.equal(await hosting.getByRole("link").count(), 2);
  if (
    !(await page
      .getByRole("table", { name: "Catálogo de tipos de negocio", exact: true })
      .isVisible())
  )
    await page
      .getByRole("button", {
        name: "Catálogo de tipos de negocio",
        exact: true,
      })
      .click();
  let catalog = page.getByRole("table", {
    name: "Catálogo de tipos de negocio",
    exact: true,
  });
  await catalog
    .getByRole("button", {
      name: "Eliminar del catálogo Negocio A",
      exact: true,
    })
    .click();
  await catalog
    .getByRole("button", {
      name: "Eliminar del catálogo Negocio A",
      exact: true,
    })
    .waitFor({ state: "detached" });
  await catalog
    .getByRole("button", {
      name: "Eliminar del catálogo Negocio B",
      exact: true,
    })
    .waitFor();
  assert.equal(
    await catalog
      .getByRole("button", {
        name: "Eliminar del catálogo Negocio A",
        exact: true,
      })
      .count(),
    0,
  );
  assert.equal(serverRows[0].projects[0].name, "Negocio A");
  await page
    .getByRole("button", { name: "Cerrar catálogo", exact: true })
    .click();
  await page
    .getByRole("button", { name: "Catálogo de tipos de costo", exact: true })
    .click();
  catalog = page.getByRole("table", {
    name: "Catálogo de tipos de costo",
    exact: true,
  });
  await catalog
    .getByRole("button", {
      name: "Eliminar del catálogo Tecnología",
      exact: true,
    })
    .click();
  await page
    .getByRole("button", { name: "Actualizar tabla", exact: true })
    .waitFor();
  await catalog
    .getByRole("button", {
      name: "Eliminar del catálogo Tecnología",
      exact: true,
    })
    .waitFor({ state: "detached" });
  assert.equal(
    await page
      .getByRole("dialog", { name: "Catálogo de tipos de costo", exact: true })
      .getByRole("textbox")
      .count(),
    1,
  );
  assert.equal(fixture.sheets.length, 1);
  console.log(
    "PASS: direct header rename/move/delete and reload persistence; parameters delete/restore; final business/cost labels; hide/rename/pin columns; server with two projects, annual monthly equivalent, protected credentials and inline catalog without losing draft",
  );
} finally {
  await browser.close();
  await new Promise((r) => server.close(r));
  await rm(dir, { recursive: true, force: true });
}
