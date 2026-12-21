// Real StudioCampaign UI against loopback fixtures. No live advertising calls.
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { resolve, join } from "node:path";
import { createServer } from "node:http";
const { build } = await import("esbuild");
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE_PATH ?? "playwright");
const dir=await mkdtemp(join(tmpdir(),"meta-launch-history-"));
await build({stdin:{contents:`import React from'react';import{createRoot}from'react-dom/client';import{StudioCampaign}from'./app/components/studio-campaign';createRoot(document.getElementById('root')).render(<StudioCampaign categoryId="category" country="MX" accounts={[{id:'1',name:'Fixture',canPublish:true,currency:'PEN'}]} items={[]} onRestore={()=>{}}/>);`,loader:"tsx",resolveDir:resolve(".")},bundle:true,jsx:"automatic",outfile:join(dir,"app.js"),platform:"browser",define:{"process.env.NODE_ENV":'"production"'}});
const server=createServer(async(req,res)=>{
  if(req.url==="/app.js"||req.url==="/app.css"){
    res.setHeader("content-type",req.url.endsWith("js")?"text/javascript":"text/css");res.end(await readFile(join(dir,req.url.slice(1))));
  }else res.end('<html><head><link rel="stylesheet" href="/app.css"></head><body><div id="root"></div><script src="/app.js"></script></body></html>');
});
await new Promise(r=>server.listen(0,"127.0.0.1",r));
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH,headless:true,args:["--no-sandbox"]});
const config={accountId:"1",pageId:"2",country:"MX",dailyBudget:10,body:"Texto guardado",headline:"Curso",description:"",code:"",targetStatus:"PAUSED",objective:"TRAFFIC",website:"https://example.test",audiences:[{name:"Público 1",ageMin:18,ageMax:65,gender:"ALL",strictAge:false}],platforms:["facebook"],specialCategory:"NONE",beneficiary:"",payor:"",variables:{},distribution:{}};
try {
  const page=await browser.newPage({viewport:{width:1280,height:900}});
  let ticks=0,mutations=0,reads=0;
  const error="Se interrumpió la confirmación de una solicitud a Meta. Revisa los objetos creados; no se repetirá automáticamente.";
  await page.route("**/api/**",async route=>{
    const url=new URL(route.request().url());
    if(route.request().method()!=="GET")mutations++;
    if(url.pathname.endsWith("/tick"))ticks++;
    if(url.pathname.includes("/launch-history/")){
      await route.fulfill({json:{items:[{id:"attempt",status:"NEEDS_REVIEW",createdAt:"2026-12-03T12:00:00Z",config,error,current:{kind:"VERIFY",state:"RUNNING"},createdCampaigns:[{key:"campaign",name:"Campaña confirmada",campaignId:"123",href:"https://adsmanager.facebook.com/adsmanager/manage/campaigns?act=1&selected_campaign_ids=123"}]}]}});return;
    }
    if(url.pathname.endsWith("/launches/attempt")){
      reads++;
      await route.fulfill({json:{id:"attempt",status:"PUBLISHING",revision:3,config,items:[],createdCampaigns:[{id:"123",name:"Campaña confirmada"}],completed:1,total:2,current:"VERIFY",receipts:[],waiting:false,canResumeVerification:false}});return;
    }
    if(url.pathname.includes("/account-resources/")){
      await route.fulfill({json:{pages:[{id:"2",name:"Página fixture"}],audiences:[],partial:false,pageIssue:null}});return;
    }
    await route.fulfill({json:{presets:[],conversations:[],campaignConfigurations:[],adConfigurations:[],items:[]}});
  });
  await page.goto(`http://127.0.0.1:${server.address().port}`);
  await page.getByRole("button",{name:"Bitácora",exact:true}).click();
  await page.getByText("Intento incompleto",{exact:true}).waitFor();
  await page.getByText("Ver motivo",{exact:true}).click();
  await page.getByText("Paso pendiente: Comprobar campaña.",{exact:true}).waitFor();
  const link=page.getByRole("link",{name:"Ver en Meta ↗",exact:true});
  assert.equal(new URL(await link.getAttribute("href")).searchParams.get("selected_campaign_ids"),"123");
  assert.equal(await link.getAttribute("target"),"_blank");
  await page.getByRole("button",{name:"Revisar este intento",exact:true}).click();
  await page.getByText("Reintentar",{exact:true}).waitFor();
  // More than the normal 300ms tick delay: inspecting PUBLISHING history must remain read-only.
  await page.waitForTimeout(900);
  assert.equal(reads,1);assert.equal(ticks,0);assert.equal(mutations,0);
  console.log("PASS: interrupted step and confirmed Meta link; opening the original attempt does not publish, recreate or tick");
} finally {await browser.close();await new Promise(r=>server.close(r));await rm(dir,{recursive:true,force:true});}
