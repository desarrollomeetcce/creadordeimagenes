// Real StudioCampaign; only the API is synthetic. No live Meta/advertising calls.
import assert from "node:assert/strict";
import{mkdtemp,readFile,rm}from"node:fs/promises";
import{tmpdir}from"node:os";
import{join,resolve}from"node:path";
import{createServer}from"node:http";
const{build}=await import("esbuild");
const{chromium}=await import(process.env.PLAYWRIGHT_MODULE_PATH??"playwright");
const dir=await mkdtemp(join(tmpdir(),"targeting-account-"));
await build({stdin:{contents:`import React from'react';import{createRoot}from'react-dom/client';import{StudioCampaign}from'./app/components/studio-campaign';createRoot(document.getElementById('root')).render(<StudioCampaign categoryId="fixture" country="CO" accounts={[{id:'123',name:'Cuenta de prueba',canPublish:true,currency:'PEN'}]} items={[]} template={{specialCategory:location.search?'EMPLOYMENT':'NONE'}} onRestore={()=>{}}/>);`,loader:"tsx",resolveDir:resolve(".")},bundle:true,jsx:"automatic",platform:"browser",outfile:join(dir,"app.js"),define:{"process.env.NODE_ENV":'"production"'}});
const server=createServer(async(req,res)=>{
  if(req.url==="/app.js"||req.url==="/app.css"){res.setHeader("Content-Type",req.url.endsWith("js")?"text/javascript":"text/css");res.end(await readFile(join(dir,req.url.slice(1))));}
  else res.end('<html><head><link rel="stylesheet" href="/app.css"></head><body><div id="root"></div><script src="/app.js"></script></body></html>');
});await new Promise(r=>server.listen(0,"127.0.0.1",r));
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH??"/usr/bin/chromium",headless:true,args:["--no-sandbox"]});
try{
  const page=await browser.newPage({viewport:{width:1200,height:900}});
  let queries=0,writes=0;const errors=[];page.on("pageerror",e=>errors.push(e.message));
  await page.route("**/api/**",async route=>{
    const url=new URL(route.request().url());if(route.request().method()!=="GET")writes++;
    if(url.pathname.includes("/audience-options/")){
      queries++;assert.equal(url.pathname,"/api/creative-studio/audience-options/123");assert.equal(url.searchParams.get("q"),"Auto");assert.equal(url.searchParams.get("country"),"CO");
      await route.fulfill({json:{items:[{id:"101",name:"Automóviles",field:"interests"}],proof:"fixture-proof",after:null}});return;
    }
    if(url.pathname.includes("/account-resources/")){await route.fulfill({json:{pages:[{id:"456",name:"Página fixture"}],audiences:[],partial:false}});return;}
    await route.fulfill({json:{presets:[],conversations:[],campaignConfigurations:[],adConfigurations:[],items:[]}});
  });
  const base=`http://127.0.0.1:${server.address().port}`;
  await page.goto(base);
  await page.locator(".stage-audiences > summary").click();
  await page.getByText("Agregar segmentación · opcional",{exact:true}).first().click();
  const input=page.getByRole("textbox",{name:"Buscar segmentación 1",exact:true});
  await input.fill("Auto");await page.waitForTimeout(800);
  const search=page.getByRole("button",{name:"Buscar",exact:true});
  assert(await search.isDisabled());assert.equal(queries,0);
  await page.getByText("Selecciona una cuenta publicitaria principal para buscar segmentaciones.",{exact:false}).first().waitFor();
  await page.getByRole("button",{name:"Elegir cuenta publicitaria",exact:true}).click();
  assert.equal(await page.evaluate(()=>document.activeElement?.getAttribute("aria-label")),"Cuenta publicitaria principal");
  await page.getByLabel("Cuenta publicitaria principal",{exact:true}).selectOption("123");
  const results=page.getByLabel("Resultados de segmentación 1",{exact:true});
  await results.getByRole("button").filter({hasText:"Automóviles"}).waitFor();
  assert.equal(queries,1);assert.equal(await input.inputValue(),"Auto");assert(await search.isEnabled());
  await page.getByText("Cuenta para esta búsqueda: Cuenta de prueba",{exact:true}).first().waitFor();
  assert.equal(await page.locator(".studio-targeting-account").count(),0);
  await results.getByRole("button").filter({hasText:"Automóviles"}).click();
  assert.equal(writes,0,"Selecting an option does not publish or create an audience remotely");
  queries=0;await page.goto(base+"?special=1");
  await page.locator(".stage-audiences > summary").click();await page.getByText("Agregar segmentación · opcional",{exact:true}).first().click();
  await page.getByLabel("Cuenta publicitaria principal",{exact:true}).selectOption("123");await input.fill("Auto");
  await page.getByText("La categoría publicitaria seleccionada limita esta segmentación.",{exact:false}).first().waitFor();
  assert(await search.isDisabled());await page.waitForTimeout(800);assert.equal(queries,0);
  assert.deepEqual(errors,[]);assert.equal(writes,0);
  console.log("PASS Auto with no account explains disabled search and focuses account picker; selecting account preserves query and returns options with no creatives; special-category restriction remains explained and enforced; zero remote writes");
}finally{await browser.close();await new Promise(r=>server.close(r));await rm(dir,{recursive:true,force:true});}
