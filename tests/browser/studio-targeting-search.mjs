// Synthetic regression of the real audience component. Never calls live Meta or publishes.
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { resolve, join } from "node:path";
import { createServer } from "node:http";
const { build } = await import(process.env.ESBUILD_MODULE_PATH ?? "esbuild");
const { chromium } = await import(
  process.env.PLAYWRIGHT_MODULE_PATH ?? "playwright"
);
const dir = await mkdtemp(join(tmpdir(), "studio-targeting-"));
await build({
  stdin: {
    contents: `import React,{useState}from'react';import{createRoot}from'react-dom/client';import{StudioCampaignAudience}from'./app/components/studio-campaign-audience';function App(){const[value,setValue]=useState({name:'Conjunto',ageMin:18,ageMax:65,gender:'ALL',strictAge:false});const[country,setCountry]=useState('PE');return <div className="studio-campaign"><button onClick={()=>setCountry('CO')}>País CO</button><button onClick={()=>setCountry('PE')}>País PE</button><StudioCampaignAudience index={0} value={value} onChange={setValue} accountId="123" categoryId="category" config={{country,specialCategory:'NONE',platforms:['facebook']}}/><pre id="selection">{JSON.stringify(value)}</pre></div>};createRoot(document.getElementById('root')).render(<App/>);`,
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
    viewport: { width: 640, height: 400 },
    isMobile: true,
    hasTouch: true,
  });
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  let mode = "empty",
    requests = 0;
  const holds = new Map();
  await page.route("**/api/**", async (route) => {
    const u = new URL(route.request().url());
    assert(u.pathname.startsWith("/api/creative-studio/audience-options/"));
    assert.equal(route.request().method(), "GET");
    requests++;
    const q = u.searchParams.get("q");
    if(mode==="auth") {
      await route.fulfill({status:409,json:{error:"Revisa Facebook",lookupIssue:{kind:"AUTH",action:"FACEBOOK_CHECK",retryAt:null,message:"Facebook requiere revisar el acceso de la cuenta (190/452)."}}}); return;
    }
    if(mode==="quota") {
      await route.fulfill({status:429,json:{error:"En espera",lookupIssue:{kind:"RATE_LIMIT",action:"WAIT",retryAt:new Date(Date.now()+1200).toISOString(),message:"La búsqueda está temporalmente en espera."}}});return;
    }
    if (q === "página vacía") {
      await route.fulfill({
        json: {
          items: u.searchParams.has("after")
            ? [{ id: "777", name: "Última página válida", field: "behaviors" }]
            : [],
          proof: "empty-page-proof",
          after: u.searchParams.has("after") ? null : "empty-next",
        },
      });
      return;
    }
    if (q === "catálogo completo") {
      const fields = [
        "interests",
        "behaviors",
        "education_majors",
        "education_schools",
        "education_statuses",
        "college_years",
        "relationship_statuses",
        "income",
        "family_statuses",
        "industries",
        "life_events",
        "work_employers",
        "work_positions",
        "generation",
        "home_ownership",
        "home_type",
        "home_value",
        "household_composition",
        "moms",
        "net_worth",
        "office_type",
      ];
      const offset = Number(u.searchParams.get("after") || 0);
      const options = fields.map((field, i) => ({
        id: String(i + 100),
        name: "Opción " + field,
        field,
      }));
      const items = options.slice(offset, offset + 5);
      if (offset) items.unshift(options[offset - 1]); // duplicate from the previous page
      await route.fulfill({
        json: {
          items,
          proof: "fixture-page-" + offset,
          after: offset + 5 < options.length ? String(offset + 5) : null,
        },
      });
      return;
    }

    if (holds.has(q)) {
      const receive = holds.get(q);
      holds.delete(q);
      receive(route);
      return;
    }
    if (mode === "denied") {
      await route.fulfill({
        status: 403,
        json: { error: "Permiso de prueba denegado" },
      });
      return;
    }
    await route.fulfill({
      json: {
        items:
          mode === "empty"
            ? []
            : [
                {
                  id: q === "Minería" ? "102" : "101",
                  name: q,
                  field: "interests",
                  path: ["Intereses"],
                },
              ],
        proof: "fixture-proof",
        after: null,
      },
    });
  });
  await page.goto(`http://127.0.0.1:${server.address().port}`);
  await page
    .getByText("Agregar segmentación · opcional", { exact: true })
    .click();
  const input = page.getByRole("textbox", {
    name: "Buscar segmentación 1",
    exact: true,
  });
  const search = page.getByRole("button", { name: "Buscar", exact: true });
  const empty = page.getByText(
    "Meta no devolvió opciones disponibles para esta búsqueda.",
    { exact: true },
  );
  await input.fill("Construcción");
  await empty.waitFor();
  assert.equal(requests, 1);
  await search.click();
  await empty.waitFor();
  assert.equal(requests, 2);
  mode = "result";
  await search.click();
  const results = page.getByLabel("Resultados de segmentación 1");
  await results.getByRole("button").filter({ hasText: "Construcción" }).click();
  const selected = JSON.parse(await page.locator("#selection").innerText());
  assert.deepEqual(selected.detailedTargeting, [
    { id: "101", name: "Construcción", field: "interests" },
  ]);
  assert.deepEqual(selected.selectionProofs, ["fixture-proof"]);
  assert.equal(await empty.count(), 0);
  // A late Forestal result cannot replace the current query's Construcción result.
  let forestal;
  const waitingForestal = new Promise((r) => holds.set("Forestal", r));
  await input.fill("Forestal");
  forestal = await waitingForestal;
  await input.fill("Construcción");
  await results
    .getByRole("button")
    .filter({ hasText: "Construcción" })
    .waitFor();
  await forestal
    .fulfill({
      json: {
        items: [{ id: "999", name: "Forestal", field: "interests" }],
        proof: "old",
        after: null,
      },
    })
    .catch(() => {});
  await page.waitForTimeout(100);
  assert.equal(await results.getByText("Forestal", { exact: true }).count(), 0);
  // Switching away and back before debounce must not retain a cancelled active key.
  const waitingMine = new Promise((r) => holds.set("Minería", r));
  await input.fill("Minería");
  const mine = await waitingMine;
  await page.getByRole("button", { name: "País CO", exact: true }).click();
  await page.getByRole("button", { name: "País PE", exact: true }).click();
  await results.getByRole("button").filter({ hasText: "Minería" }).waitFor();
  await mine
    .fulfill({
      json: {
        items: [{ id: "998", name: "Minería antigua", field: "interests" }],
        proof: "old",
        after: null,
      },
    })
    .catch(() => {});
  await page.waitForTimeout(100);
  assert.equal(
    await results.getByText("Minería antigua", { exact: true }).count(),
    0,
  );
  await input.fill("catálogo completo");
  await results.getByText("Opción interests", { exact: true }).waitFor();
  for (const last of [
    "industries",
    "home_ownership",
    "net_worth",
    "office_type",
  ]) {
    await page
      .getByRole("button", { name: "Ver más opciones", exact: true })
      .click();
    await results.getByText("Opción " + last, { exact: true }).waitFor();
  }
  assert.equal(await results.getByRole("button").count(), 21);
  assert.equal(
    await page
      .getByRole("button", { name: "Ver más opciones", exact: true })
      .count(),
    0,
  );
  await results
    .getByRole("button")
    .filter({ hasText: "Opción education_statuses" })
    .click();
  await results
    .getByRole("button")
    .filter({ hasText: "Opción work_positions" })
    .click();
  const allSelected = JSON.parse(await page.locator("#selection").innerText());
  assert(
    allSelected.detailedTargeting.some(
      (row) => row.field === "education_statuses",
    ),
  );
  assert(
    allSelected.detailedTargeting.some((row) => row.field === "work_positions"),
  );
  assert(allSelected.selectionProofs.includes("fixture-page-0"));
  assert(allSelected.selectionProofs.includes("fixture-page-10"));
  await input.fill("página vacía");
  await page
    .getByText(
      "Esta página no contiene opciones seleccionables. Pulsa «Ver más opciones» para continuar.",
      { exact: true },
    )
    .waitFor();
  await page
    .getByRole("button", { name: "Ver más opciones", exact: true })
    .click();
  await results.getByText("Última página válida", { exact: true }).waitFor();
  mode = "denied";
  await input.fill("Agua");
  await page.getByText("Permiso de prueba denegado", { exact: true }).waitFor();
  assert.equal(await results.getByRole("button").count(), 0);
  // Authorization is independent of incognito browser state. No repeated requests
  // while blocked; explicit recovery preserves selected canonical values.
  mode="auth";
  await input.fill("Comercio exterior");
  await page.getByText("Facebook requiere revisar el acceso de la cuenta (190/452).",{exact:true}).waitFor();
  const beforeBlocked=requests;
  await input.fill("Comercio internacional");
  await page.waitForTimeout(800);
  assert.equal(requests,beforeBlocked);
  assert.equal(await search.isDisabled(),true);
  assert.equal(await page.getByRole("link",{name:"Revisar acceso en Facebook",exact:true}).getAttribute("href"),"https://www.facebook.com/");
  assert.equal(await page.getByRole("link",{name:"Revisar conexión en Meta Ads",exact:true}).getAttribute("target"),"_blank");
  const retained=JSON.parse(await page.locator("#selection").innerText());
  assert.deepEqual(retained,allSelected);
  mode="result";
  await page.getByRole("button",{name:"Ya revisé la autorización, volver a consultar",exact:true}).click();
  await results.getByText("Comercio internacional",{exact:true}).waitFor();
  assert.equal(requests,beforeBlocked+1);
  await page.waitForTimeout(800);assert.equal(requests,beforeBlocked+1);
  mode="quota";await input.fill("Otra búsqueda");
  await page.getByText("La búsqueda está temporalmente en espera.",{exact:true}).waitFor();
  const waited=requests;
  const retry=page.getByRole("button",{name:"Volver a consultar segmentación",exact:true});
  assert.equal(await retry.isDisabled(),true);
  await input.fill("No repetir");
  await page.waitForTimeout(1600);assert.equal(requests,waited);
  mode="result";await retry.click();
  await results.getByText("No repetir",{exact:true}).waitFor();
  assert.equal(requests,waited+1);
  assert.deepEqual(errors, []);
  console.log(
    "PASS: mobile empty retry, all 21 fields across 5 pages, canonical selection/proof, stale results and scope cancellation, permission error, Facebook authorization recovery and quota pause without repeated reads",
  );
} finally {
  await browser.close();
  await new Promise((r) => server.close(r));
  await rm(dir, { recursive: true, force: true });
}
