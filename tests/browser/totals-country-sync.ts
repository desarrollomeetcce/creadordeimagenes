import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { db } from "../../lib/db";
import { localDay, shiftDay } from "../../lib/meta-ads/analytics";
const base = process.env.EDITOR_BASE_URL ?? "http://127.0.0.1:3196";
assert(["127.0.0.1", "localhost"].includes(new URL(base).hostname));
assert(
  process.env.DATABASE_URL?.includes("library_organization_test") &&
    process.env.DATABASE_URL.includes("/workspace/work/pgdata"),
);
const imported = await import(
  process.env.PLAYWRIGHT_MODULE_PATH ?? "playwright"
);
const { chromium } = imported.default ?? imported;
const tag = randomUUID(),
  raw = randomUUID(),
  today = shiftDay(localDay("America/Lima"), -1);
const owner = await db.user.create({
  data: {
    name: "QA Totales",
    email: `totals-${tag}@example.test`,
    passwordHash: "synthetic",
    role: "OWNER",
    status: "APPROVED",
  },
});
const inventory = await db.metaEffectivenessSheet.create({
  data: { name: `QA inventario ${tag}`, kind: "INVENTORY" },
});
const totals = await db.metaEffectivenessSheet.create({
  data: { name: `QA Totales ${tag}`, kind: "TOTALS" },
});
const tables = await Promise.all(
  ["MX", "HN", "PY"].map((code, i) =>
    db.metaAliasTable.create({
      data: {
        name:
          ["México QA", "Honduras QA", "Paraguay QA"][i] +
          " " +
          tag.slice(0, 5),
        defaultCountry: code,
        defaultCurrency: "PEN",
      },
    }),
  ),
);
const aliases = await Promise.all(
  tables.map((table, i) =>
    db.metaAlias.create({
      data: {
        tableId: table.id,
        inventorySheetId: inventory.id,
        name: `Curso ${i} ${tag}`,
      },
    }),
  ),
);
await db.metaEffectivenessRow.createMany({
  data: [
    { aliasId: aliases[0].id, country: "MX" },
    { aliasId: aliases[0].id, country: "HN" },
    { aliasId: aliases[1].id, country: "HN" },
    { aliasId: aliases[2].id, country: "PY" },
  ].map((r) => ({ ...r, currency: "", displayCurrency: "PEN" })),
});
const unassigned = await db.metaAlias.create({
  data: {
    tableId: tables[2].id,
    inventorySheetId: inventory.id,
    name: "Sin moneda " + tag,
  },
});
aliases.push(unassigned);
await db.metaEffectivenessRow.create({
  data: {
    aliasId: unassigned.id,
    country: "PY",
    currency: "",
    displayCurrency: "",
  },
});
const rows = await db.metaEffectivenessRow.findMany({
  where: { aliasId: { in: aliases.map((a) => a.id) } },
});
for (const row of rows)
  await db.metaEffectivenessDay.create({
    data: {
      rowId: row.id,
      day: today,
      sales:
        row.aliasId === unassigned.id
          ? 2
          : row.country === "HN"
            ? row.aliasId === aliases[0].id
              ? 1
              : 4
            : row.country === "PY"
              ? 1
              : 3,
      salesOverridden: true,
    },
  });
await db.metaEffectivenessTotalDay.create({
  data: {
    sheetId: totals.id,
    tableId: tables[2].id,
    country: "PY",
    currency: "PEN",
    day: today,
    values: { historicalSales: 1 },
  },
});
await db.session.create({
  data: {
    id: createHash("sha256").update(raw).digest("hex"),
    userId: owner.id,
    expiresAt: new Date(Date.now() + 3600000),
  },
});
const artifacts = await mkdtemp(path.join(tmpdir(), "totals-country-sync-"));
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH ?? "/usr/bin/chromium",
  headless: true,
  args: ["--no-sandbox"],
});
let page: any;
try {
  const context = await browser.newContext({
    viewport: { width: 1560, height: 1000 },
  });
  await context.addCookies([
    {
      name: "session",
      value: raw,
      url: base,
      httpOnly: true,
      sameSite: "Strict",
    },
  ]);
  await context.addInitScript(
    ({ user, list, ids, today, origin }: any) => {
      if (window.location.origin !== origin) return;
      const location = JSON.stringify({
        specialId: list,
        kind: "TOTALS",
        tableId: ids[0],
        view: "automatic",
      });
      localStorage.setItem(`effectiveness-location:v2:${user}:sales`, location);
      for (const [key, value] of Object.entries({
        selected: ids,
        since: today,
        until: today,
        country: "",
        currency: "PEN",
      }))
        localStorage.setItem(
          `effectiveness-tab:v1:${user}:${list}:${key}`,
          JSON.stringify(value),
        );
    },
    {
      user: owner.id,
      list: totals.id,
      ids: tables.map((t) => t.id),
      today,
      origin: new URL(base).origin,
    },
  );
  page = await context.newPage();
  const errors: string[] = [],
    writes: string[] = [],
    requests: string[] = [];
  page.on("pageerror", (e: Error) => errors.push(e.message));
  context.on("request", (r: any) => {
    if (r.method() !== "GET") writes.push(r.url());
    if (r.url().includes("/effectiveness/totals?")) requests.push(r.url());
  });
  await page.goto(base + "/?view=products", { waitUntil: "networkidle" });
  const region = page.getByRole("region", { name: "Totales de efectividad" });
  await region.waitFor();
  const value = (index: number, country: string) =>
    page.locator(
      `td[data-source-table="${tables[index].id}"][data-country="${country}"][data-metric="sales"]`,
    );
  await value(2, "PY").waitFor();
  assert.equal((await value(2, "PY").innerText()).trim(), "1");
  assert.equal(await region.locator(".totals-source-heading").count(), 4);
  async function openSync(code: string, index: number) {
    await region
      .getByRole("button", {
        name: `Sincronizar ${code} desde ${tables[index].name}, PEN`,
        exact: true,
      })
      .click();
    return page.getByRole("dialog", {
      name: `Sincronizar hoja de ${code}`,
      exact: true,
    });
  }
  let dialog = await openSync("Honduras", 0);
  await page.screenshot({ path: path.join(artifacts, "seleccionar-hoja.png") });
  await dialog
    .getByRole("combobox", { name: "Hoja de origen del país" })
    .selectOption(tables[1].id);
  await dialog
    .getByRole("button", { name: "Sincronizar hoja", exact: true })
    .click();
  await dialog.waitFor({ state: "hidden" });
  assert.equal(await value(0, "HN").count(), 0);
  assert.equal((await value(1, "HN").innerText()).trim(), "4");
  assert.equal((await value(0, "MX").innerText()).trim(), "3");
  const before = requests.length;
  dialog = await openSync("Paraguay", 2);
  await dialog
    .getByRole("button", { name: "Sincronizar hoja", exact: true })
    .click();
  await dialog.waitFor({ state: "hidden" });
  assert.equal((await value(2, "PY").innerText()).trim(), "3");
  assert.equal(
    requests
      .slice(before)
      .filter((u) => new URL(u).searchParams.get("tableId") === tables[2].id)
      .length,
    1,
    "One targeted sheet read; no re-fetch per diploma",
  );
  await page.screenshot({
    path: path.join(artifacts, "totales-sincronizados.png"),
  });
  dialog = await openSync("Paraguay", 2);
  await dialog
    .getByRole("combobox", { name: "Hoja de origen del país" })
    .selectOption(tables[0].id);
  await dialog
    .getByRole("button", { name: "Sincronizar hoja", exact: true })
    .click();
  await dialog.getByRole("alert").waitFor();
  assert.match(
    await dialog.getByRole("alert").innerText(),
    /no contiene registros de Paraguay/,
  );
  await dialog
    .getByRole("button", { name: "Cerrar sincronización de país" })
    .click();
  assert.equal((await value(2, "PY").innerText()).trim(), "3");
  const updated = page.waitForResponse(
    (r: any) =>
      r.url().includes("/effectiveness/totals?") &&
      new URL(r.url()).searchParams.get("tableId") === tables[2].id,
  );
  await region
    .getByRole("button", { name: "Actualizar totales", exact: true })
    .click();
  await updated;
  assert.equal((await value(2, "PY").innerText()).trim(), "3");
  const remove = region.getByRole("button", {
    name: `Eliminar bloque de México, PEN, hoja ${tables[0].name}`,
    exact: true,
  });
  await remove.click();
  dialog = page.getByRole("dialog", {
    name: "Confirmar eliminación de bloque de Totales",
  });
  await page.screenshot({
    path: path.join(artifacts, "confirmar-eliminacion.png"),
  });
  await dialog.getByRole("button", { name: "Cancelar", exact: true }).click();
  assert.equal(await value(0, "MX").count(), 1);
  await remove.click();
  await dialog
    .getByRole("button", { name: "Sí, eliminar de Totales", exact: true })
    .click();
  assert.equal(await value(0, "MX").count(), 0);
  assert.equal((await value(2, "PY").innerText()).trim(), "3");
  await page.reload({ waitUntil: "networkidle" });
  await value(2, "PY").waitFor();
  assert.equal((await value(2, "PY").innerText()).trim(), "3");
  assert.equal(await value(0, "MX").count(), 0);
  assert.equal(await value(0, "HN").count(), 0);
  await region.getByRole("button", { name: /Restaurar bloques/ }).click();
  assert.equal(await value(0, "MX").count(), 1);
  assert.equal(
    await db.metaEffectivenessRow.count({
      where: { id: { in: rows.map((r) => r.id) } },
    }),
    5,
  );
  const originalHistory = await db.metaEffectivenessTotalDay.findUniqueOrThrow({
    where: {
      sheetId_tableId_country_currency_day: {
        sheetId: totals.id,
        tableId: tables[2].id,
        country: "PY",
        currency: "PEN",
        day: today,
      },
    },
  });
  assert.equal((originalHistory.values as any).historicalSales, 1);
  const salesRows = await db.metaEffectivenessDay.findMany({
    where: {
      rowId: { in: rows.filter((r) => r.country === "PY").map((r) => r.id) },
      day: today,
    },
  });
  assert.equal(
    salesRows.reduce((n, r) => n + (r.sales ?? 0), 0),
    3,
  );
  assert.equal(
    (
      await db.metaEffectivenessRow.findFirstOrThrow({
        where: { aliasId: unassigned.id },
      })
    ).displayCurrency,
    "",
  );
  // Context-menu links open exact sheets without replacing the original tab's location.
  for (const [name, id, kind] of [
    [tables[2].name, tables[2].id, "TABLE"],
    [totals.name, totals.id, "TOTALS"],
  ]) {
    await page
      .getByRole("tab", { name, exact: true })
      .click({ button: "right" });
    const menu = page.getByRole("menu", { name: "Opciones de tabla" });
    await menu.waitFor();
    const link = menu.getByRole("menuitem", {
      name: "Abrir en una nueva pestaña",
      exact: true,
    });
    assert.match(
      await link.getAttribute("href"),
      new RegExp(`workbookSheet=${id}`),
    );
    await page.keyboard.press("End");
    await page.keyboard.press("Home");
    assert(
      await link.evaluate((el: HTMLElement) => el === document.activeElement),
    );
    if (kind === "TABLE")
      await page.screenshot({
        path: path.join(artifacts, "abrir-nueva-pestana.png"),
      });
    const opened = context.waitForEvent("page");
    await page.keyboard.press("Enter");
    const child = await opened;
    child.on("pageerror", (e: Error) => errors.push(e.message));
    await child.waitForLoadState("networkidle");
    assert.equal(new URL(child.url()).searchParams.get("workbookKind"), kind);
    assert.equal(await child.evaluate(() => window.opener), null);
    try {
      if (kind === "TABLE")
        await child
          .locator(`button[data-sheet-id="${id}"][aria-selected="true"]`)
          .waitFor();
      else
        await child
          .getByRole("tab", { name, exact: true, selected: true })
          .waitFor();
    } catch (e) {
      await child.screenshot({
        path: path.join(artifacts, "nueva-pestana-fallo.png"),
      });
      console.error(
        "New tab content:",
        (await child.locator("body").innerText()).slice(0, 1800),
      );
      throw e;
    }
    assert.equal(
      await page
        .getByRole("tab", { name: totals.name, exact: true })
        .getAttribute("aria-selected"),
      "true",
    );
    await child.close();
  }
  await page.setViewportSize({ width: 390, height: 844 });
  dialog = await openSync("México", 0);
  const bounds = await dialog.boundingBox();
  assert(
    bounds &&
      bounds.x >= 0 &&
      bounds.x + bounds.width <= 390 &&
      bounds.height <= 844,
    "Mobile dialog remains inside viewport",
  );
  await page.screenshot({
    path: path.join(artifacts, "sincronizar-movil.png"),
  });
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "hidden" });
  assert.deepEqual(writes, []);
  assert.deepEqual(errors, []);
  console.log(
    JSON.stringify({
      artifacts,
      realSessionApiDatabase: true,
      yesterday: today,
      unassignedCurrencyCounted: true,
      newTabsExactAndIndependent: true,
      paraguayBefore: 1,
      paraguayAfter: 3,
      hondurasExactSource: true,
      unrelatedMexicoUnchanged: true,
      wrongCountryRejected: true,
      oneReadPerSync: true,
      removeCancelConfirmRestore: true,
      persistedAfterReload: true,
      sourceRowsPreserved: true,
      errors,
      writes,
    }),
  );
} catch (e) {
  if (page) {
    await page.screenshot({ path: path.join(artifacts, "failure.png") });
    console.error((await page.locator("body").innerText()).slice(0, 3000));
  }
  throw e;
} finally {
  await browser.close();
  await db.session.deleteMany({ where: { userId: owner.id } });
  await db.metaEffectivenessTotalDay.deleteMany({
    where: { sheetId: totals.id },
  });
  await db.metaEffectivenessRow.deleteMany({
    where: { id: { in: rows.map((r) => r.id) } },
  });
  await db.metaAlias.deleteMany({
    where: { id: { in: aliases.map((a) => a.id) } },
  });
  await db.metaAliasTable.deleteMany({
    where: { id: { in: tables.map((t) => t.id) } },
  });
  await db.metaEffectivenessSheet.deleteMany({
    where: { id: { in: [inventory.id, totals.id] } },
  });
  await db.auditEvent.deleteMany({ where: { actorId: owner.id } });
  await db.user.delete({ where: { id: owner.id } });
  await db.$disconnect();
}
