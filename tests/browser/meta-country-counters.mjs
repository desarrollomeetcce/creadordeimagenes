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
    contents: `import React,{useState}from'react';import{createRoot}from'react-dom/client';import{MetaCountryCampaigns}from'./app/components/meta-country-campaigns';import './app/components/meta-header.css';function App(){const[loading,setLoading]=useState(false);return <><button onClick={()=>setLoading(!loading)}>Cargar</button><MetaCountryCampaigns canCreate={false} loading={loading} periodLabel="Ayer" countries={[{country:'MX',active:2,delivered:1},{country:'BO',active:0,delivered:3}]}/></>};createRoot(document.getElementById('root')).render(<App/>);`,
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
  const page = await browser.newPage({ viewport: { width: 640, height: 480 } });
  await page.goto(`http://127.0.0.1:${server.address().port}`);
  const active = page.getByRole("group", {
    name: "Campañas activas vinculadas por país en las cuentas seleccionadas",
    exact: true,
  });
  const delivered = page.getByRole("group", {
    name: "Campañas con entrega por país · Ayer",
    exact: true,
  });
  await active
    .getByLabel("México: 2 campañas activas vinculadas", { exact: true })
    .waitFor();
  await delivered
    .getByLabel("Bolivia: 3 campañas con entrega", { exact: true })
    .waitFor();
  assert.equal(await active.getByText("BO", { exact: true }).count(), 0);
  await page.getByRole("button", { name: "Cargar", exact: true }).click();
  assert.equal(
    await delivered
      .getByLabel("Bolivia: 3 campañas con entrega", { exact: true })
      .count(),
    0,
  );
  await delivered.getByText("Cargando…", { exact: true }).waitFor();
  console.log(
    "PASS: mobile separate active/delivery headings, paused-only country, explicit period, stale delivery hidden while loading",
  );
} finally {
  await browser.close();
  await new Promise((r) => server.close(r));
  await rm(dir, { recursive: true, force: true });
}
