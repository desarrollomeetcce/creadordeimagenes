// Standalone synthetic browser regression; bundles the real component, with no live Meta requests.
// Requires esbuild and Playwright (module paths may be supplied through environment variables).
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { resolve, join } from "node:path";
import { createServer } from "node:http";
const { build } = await import(process.env.ESBUILD_MODULE_PATH ?? "esbuild");
const { chromium } = await import(
  process.env.PLAYWRIGHT_MODULE_PATH ?? "playwright"
);
const temp = await mkdtemp(join(tmpdir(), "meta-country-"));
await build({
  stdin: {
    contents: `import React from 'react';import{createRoot}from'react-dom/client';import{MetaAds}from './app/components/meta-ads';createRoot(document.getElementById('root')).render(<MetaAds role="OWNER" userId="country-qa"/>);`,
    loader: "tsx",
    resolveDir: resolve("."),
  },
  bundle: true,
  jsx: "automatic",
  outfile: join(temp, "app.js"),
  platform: "browser",
  define: { "process.env.NODE_ENV": '"production"' },
});
const server = createServer(async (req, res) => {
  if (req.url === "/app.js") {
    res.setHeader("content-type", "text/javascript");
    res.end(await readFile(join(temp, "app.js")));
  } else
    res.end(
      '<!doctype html><html><meta name="viewport" content="width=device-width,initial-scale=1"><body><div id="root"></div><script src="/app.js"></script></body></html>',
    );
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const base = `http://127.0.0.1:${server.address().port}`;
import assert from "node:assert/strict";
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH,
  headless: true,
  args: ["--no-sandbox"],
});
try {
  const page = await browser.newPage({
    viewport: { width: 1440, height: 1000 },
  });
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.addInitScript(() =>
    localStorage.setItem(
      "meta-ads:preferences:v1:country-qa",
      JSON.stringify({
        level: "campaign",
        view: "cards",
        accountIds: ["123"],
        accountGroup: "secondary",
        state: "all",
      }),
    ),
  );
  const period = {
    cost: null,
    spend: 0,
    results: 0,
    state: "EMPTY",
    since: "2026-01-01",
    until: "2026-01-01",
  };
  const item = (country) => ({
    id: country === "CO" ? "12301" : "12302",
    accountId: "123",
    name: country === "CO" ? "COLOMBIA QA" : "PERU QA",
    level: "campaign",
    aliasId: null,
    aliasCountry: country,
    alias: null,
    accountName: "QA",
    campaignId: null,
    adsetId: null,
    currency: "PEN",
    timezone: "America/Lima",
    status: "ACTIVE",
    effectiveStatus: "ACTIVE",
    metric: "MESSAGES",
    metricName: "Mensajes",
    periods: Object.fromEntries(
      ["today", "7", "14", "15", "30", "lifetime", "custom"].map((k) => [
        k,
        period,
      ]),
    ),
    changePercent: null,
    activeDays: 0,
    rating: "PENDING",
    seenAt: new Date().toISOString(),
    syncedAt: null,
    createdTime: null,
    firstDelivery: null,
    lastDelivery: null,
    ageDays: null,
  });
  let mode = "fail",
    held = [],
    requests = [];
  await page.route("**/api/**", async (route) => {
    let u = new URL(route.request().url()),
      body = {};
    if (u.pathname.endsWith("workspace-access"))
      body = {
        permission: null,
        canEdit: true,
        canShare: false,
        shared: false,
        pinnedAccountIds: [],
        primaryAccountIds: [],
        pinsInitialized: false,
        primaryInitialized: false,
        accountPreferencesRevision: 0,
      };
    else if (u.pathname.endsWith("/accounts"))
      body = [
        {
          id: "123",
          name: "QA",
          enabled: true,
          autoSync: false,
          canSync: false,
          currency: "PEN",
          timezone: "America/Lima",
          connection: { name: "QA", transport: "API" },
          syncState: { phase: null },
        },
      ];
    else if (u.pathname.endsWith("/dashboard")) {
      let c = u.searchParams.get("country");
      requests.push(c);
      if (mode === "sameFail") {
        await route.fulfill({
          status: 400,
          json: { error: "QA actualización fallida" },
        });
        return;
      }
      if (c === "CO" && mode === "fail") {
        held.push(route);
        return;
      }
      body = {
        items: [item(c || "PE")],
        total: 1,
        limited: false,
        pendingCampaigns: [],
        linkedCampaignCountries: [],
        refreshTargets: [],
        summary: null,
      };
    } else if (u.pathname.endsWith("/progress")) body = [];
    else if (u.pathname.includes("aliases")) body = [];
    else body = [];
    await route.fulfill({ status: 200, json: body });
  });
  await page.goto(base);
  await page.getByText("PERU QA", { exact: true }).first().waitFor();
  console.log("INITIAL OK");

  await page
    .getByRole("button", { name: "Filtrar por país del inventario" })
    .click();

  await page
    .getByRole("option", { name: "CO · Colombia", exact: true })
    .click();
  await page.waitForFunction(
    () => !document.body.textContent.includes("PERU QA"),
  );
  assert(held.length > 0);
  console.log("CLEARED ON FILTER");
  for (const route of held.splice(0))
    await route.fulfill({
      status: 400,
      json: { error: "QA consulta fallida" },
    });
  await page.getByRole("button", { name: "Reintentar consulta" }).waitFor();
  assert(
    !(await page
      .getByText("No hay resultados para esta selección", { exact: true })
      .count()),
  );
  mode = "ok";
  await page.getByRole("button", { name: "Reintentar consulta" }).click();
  await page.getByText("COLOMBIA QA", { exact: true }).first().waitFor();
  assert(!(await page.getByText("PERU QA", { exact: true }).count()));
  console.log("RETRY CO OK", requests);
  // Refreshing the same country preserves matching rows when its read fails.
  mode = "sameFail";
  await page.locator('[data-cost-period="today"]').first().click();
  await page.getByRole("button", { name: "Reintentar consulta" }).waitFor();
  assert(await page.getByText("COLOMBIA QA", { exact: true }).count());
  assert(!(await page.getByText("PERU QA", { exact: true }).count()));
  // A delayed response from a previous country cannot overwrite a newer scope.
  mode = "fail";
  await page
    .getByRole("button", { name: "Filtrar por país del inventario" })
    .click();
  await page.getByRole("option", { name: "PE · Perú", exact: true }).click();
  await page.getByText("PERU QA", { exact: true }).first().waitFor();
  await page
    .getByRole("button", { name: "Filtrar por país del inventario" })
    .click();
  await page
    .getByRole("option", { name: "CO · Colombia", exact: true })
    .click();
  await page.waitForFunction(
    () => !document.body.textContent.includes("PERU QA"),
  );
  assert(held.length > 0);
  await page
    .getByRole("button", { name: "Filtrar por país del inventario" })
    .click();
  await page.getByRole("option", { name: "PE · Perú", exact: true }).click();
  await page.getByText("PERU QA", { exact: true }).first().waitFor();
  for (const route of held.splice(0))
    await route
      .fulfill({
        status: 200,
        json: { items: [item("CO")], total: 1, summary: null },
      })
      .catch(() => {});
  await page.waitForTimeout(100);
  assert(!(await page.getByText("COLOMBIA QA", { exact: true }).count()));
  assert.deepEqual(errors, []);
  console.log(
    "PASS: real country selector, clear on change, failure and retry, late response isolation",
  );
} finally {
  await browser.close();
  await new Promise((r) => server.close(r));
  await rm(temp, { recursive: true, force: true });
}
