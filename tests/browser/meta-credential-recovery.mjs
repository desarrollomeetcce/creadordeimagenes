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
    contents: `import React,{useState}from'react';import{createRoot}from'react-dom/client';import{StudioCampaign}from'./app/components/studio-campaign';import './app/components/meta-header.css';import{MetaVisibleRefresh}from'./app/components/meta-visible-refresh';function App(){const[verifiedAt,setVerifiedAt]=useState('2026-01-01T00:00:00Z');return <><button onClick={()=>setVerifiedAt(new Date().toISOString())}>Comprobación correcta de conexión</button><MetaVisibleRefresh manualOnly accounts={[{id:'123',canSync:true,connectionId:'conn',connectionVerifiedAt:verifiedAt,connection:{revision:4,verifiedAt:'2026-01-01T00:00:00Z'}}]} items={[{id:'456',accountId:'123'}]} onUpdated={()=>{}} onReconnect={()=>{}}/></>};function StudioApp(){return <StudioCampaign categoryId="fixture" country="CO" accounts={[{id:'123',name:'Cuenta fixture',canPublish:true,currency:'PEN'}]} items={[]} template={{accountId:'123',pageId:'456',country:'CO',body:'Texto conservado',objective:'TRAFFIC'}} onRestore={()=>{}} onWorkspaceState={state=>window.lastForm=state.form}/>};createRoot(document.getElementById('root')).render(location.search?<StudioApp/>:<App/>);`,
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
  const page = await browser.newPage({ viewport: { width: 900, height: 600 } });
  let mode = "auth",
    calls = 0;
  await page.route(
    "**/api/meta-ads/accounts/123/refresh-visible",
    async (route) => {
      calls++;
      const body = route.request().postDataJSON();
      assert.equal(body.manual, true);
      assert.deepEqual(body.objects, ["456"]);
      await route.fulfill({
        json:
          mode === "auth"
            ? {
                updated: false,
                authorizationRequired: true,
                error: "Meta requiere revisar autorización",
              }
            : mode === "quota"
              ? {
                  updated: false,
                  authorizationRequired: false,
                  waiting: true,
                  nextAt: new Date(Date.now() + 60000).toISOString(),
                  error: "Meta limitó las consultas",
                }
              : {
                  updated: true,
                  authorizationRequired: false,
                  checkedAt: new Date().toISOString(),
                },
      });
    },
  );
  await page.goto(`http://127.0.0.1:${server.address().port}`);
  const update = page.getByRole("button", {
    name: "↻ Actualizar vista",
    exact: true,
  });
  const reconnect = page.getByRole("button", {
    name: "Reconectar Meta",
    exact: true,
  });
  await update.click();
  await reconnect.waitFor();
  assert.equal(calls, 1);
  await update.click();
  assert.equal(
    calls,
    1,
    "automatic and manual callers retain a genuine unresolved auth hold",
  );
  mode = "ok";
  await page
    .getByRole("button", {
      name: "Comprobación correcta de conexión",
      exact: true,
    })
    .click();
  await update.click();
  await reconnect.waitFor({ state: "detached" });
  assert.equal(
    calls,
    2,
    "new verification on the same revision releases the browser auth memo",
  );
  mode = "quota";
  await update.click();
  await page
    .getByRole("button", { name: "Meta en pausa", exact: true })
    .waitFor();
  assert.equal(calls, 3);
  await page
    .getByRole("button", {
      name: "Comprobación correcta de conexión",
      exact: true,
    })
    .click();
  // Verification changes must not clear the independent provider-wait memo.
  await update.waitFor();
  await update.click();
  await page
    .getByRole("button", { name: "Meta en pausa", exact: true })
    .waitFor();
  assert.equal(calls, 3);
  const studio = await browser.newPage({
    viewport: { width: 1280, height: 900 },
  });
  const errors = [];
  studio.on("pageerror", (e) => errors.push(e.message));
  let directoryMode = "ok";
  await studio.route("**/api/**", async (route) => {
    const u = new URL(route.request().url());
    if (u.pathname.includes("/account-resources/")) {
      if (directoryMode === "unavailable") {
        await route.fulfill({
          status: 500,
          json: { error: "Fallo temporal de prueba" },
        });
        return;
      }
      const failed = directoryMode === "auth";
      await route.fulfill({
        json: {
          pages: failed
            ? []
            : [
                {
                  id: directoryMode === "partial" ? "789" : "456",
                  name: "Página fixture",
                  picture: "",
                  whatsapp: "",
                },
              ],
          partial: directoryMode === "partial",
          audiences: [],
          connectionId: "conn",
          canAuthorizePages: false,
          pageWarning: failed
            ? "Facebook solicita revisar acceso (190/452)."
            : "",
          pageIssue: failed
            ? {
                kind: "AUTH",
                action: "FACEBOOK_CHECK",
                retryAt: null,
                diagnostic: {
                  httpStatus: 401,
                  code: 190,
                  subcode: 452,
                  version: "v26.0",
                  endpoint: "me/accounts",
                },
              }
            : null,
          pageConnection: {
            name: "Conexión fixture",
            appId: "98765",
            authMethod: "MANUAL",
            revision: 4,
          },
        },
      });
      return;
    }
    await route.fulfill({
      json: {
        presets: [],
        conversations: [],
        campaignConfigurations: [],
        adConfigurations: [],
        items: [],
      },
    });
  });
  await studio.goto(`http://127.0.0.1:${server.address().port}/?studio`);
  await studio.waitForFunction(() => window.lastForm?.pageId === "456");
  const refresh = studio.getByRole("button", {
    name: "Actualizar páginas de Facebook",
    exact: true,
  });
  await refresh.waitFor();
  directoryMode = "unavailable";
  await refresh.click();
  await studio.getByText("Fallo temporal de prueba", { exact: true }).waitFor();
  assert.equal(await studio.evaluate(() => window.lastForm.pageId), "456");
  directoryMode = "auth";
  await refresh.click();
  await studio
    .getByText("Facebook solicita revisar acceso (190/452).", { exact: true })
    .waitFor();
  assert.equal(await studio.evaluate(() => window.lastForm.pageId), "456");
  assert.equal(
    await studio.evaluate(() => window.lastForm.body),
    "Texto conservado",
  );
  await studio.getByText("Diagnóstico de páginas", { exact: true }).click();
  await studio.getByText(/Subcódigo 452/).waitFor();
  await studio.getByText(/Conexión: Conexión fixture/).waitFor();
  assert.equal(
    await studio
      .getByRole("link", { name: "Revisar conexión Meta", exact: true })
      .getAttribute("target"),
    "_blank",
  );
  directoryMode = "partial";
  await refresh.click();
  await studio.getByText(/Meta no confirmó el listado completo/).waitFor();
  assert.equal(
    await studio.evaluate(() => window.lastForm.pageId),
    "456",
    "partial directories cannot silently replace the selected page",
  );
  directoryMode = "ok";
  await refresh.click();
  await studio.getByText(/1 páginas disponibles/).waitFor();
  assert.equal(await studio.evaluate(() => window.lastForm.pageId), "456");
  assert.deepEqual(errors, []);
  console.log(
    "PASS: same-revision verification resumes visible reads without clearing quota; page refresh preserves selections/text across errors and partial results, and exposes scoped recovery diagnostics.",
  );
} finally {
  await browser.close();
  await new Promise((r) => server.close(r));
  await rm(dir, { recursive: true, force: true });
}
