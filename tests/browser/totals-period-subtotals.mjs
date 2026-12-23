// Real Totals view, local API fixture; no live financial records or Meta calls.
import assert from "node:assert/strict";
import {mkdtemp,readFile,rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join,resolve} from "node:path";
import {createServer} from "node:http";
const {build}=await import("esbuild");
const {chromium}=await import(process.env.PLAYWRIGHT_MODULE_PATH??"playwright");
const dir=await mkdtemp(join(tmpdir(),"totals-period-"));
await build({stdin:{contents:`import React from'react';import{createRoot}from'react-dom/client';import{EffectivenessTotals}from'./app/components/effectiveness-totals';import{CurrentUserId,CurrentRole}from'./app/components/role-guide';import'./app/globals.css';createRoot(document.getElementById('root')).render(<CurrentUserId.Provider value="fixture"><CurrentRole.Provider value="OWNER"><div className="products-catalog"><EffectivenessTotals listId="fixture" tables={[{id:'source',name:'Fuente'}]} initialTableId="source" initialSelected={['source']} sheetTabs={<div/>}/></div></CurrentRole.Provider></CurrentUserId.Provider>);`,loader:"tsx",resolveDir:resolve(".")},bundle:true,jsx:"automatic",platform:"browser",outfile:join(dir,"app.js"),define:{"process.env.NODE_ENV":'"production"'}});
const server=createServer(async(req,res)=>{
  if(req.url==="/app.js"||req.url==="/app.css"){res.setHeader("Content-Type",req.url.endsWith("js")?"text/javascript":"text/css");res.end(await readFile(join(dir,req.url.slice(1))));}
  else res.end('<html><head><link rel="stylesheet" href="/app.css"></head><body><div id="root"></div><script src="/app.js"></script></body></html>');
});
await new Promise(r=>server.listen(0,"127.0.0.1",r));
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH??"/usr/bin/chromium",headless:true,args:["--no-sandbox"]});
const days=Array.from({length:42},(_,i)=>new Date(Date.UTC(2026,9,22+i)).toISOString().slice(0,10));
const total=n=>({value:n,known:1,expected:1,na:0,pending:false,partial:false});
const data={tableId:"source",name:"Fuente",missingFxDays:[],groups:["AR","MX"].map(country=>({country,currency:country==="AR"?"PEN":"USD",hasData:true,days:Object.fromEntries(days.map((day,i)=>[day,{revision:0,penRate:country==="AR"?1:3,sums:{sales:total(country==="AR"?({0:3,1:1,32:2,41:1}[i]??0):1),base:total(999),spend:total(888),budget:total(0),fixedCost:total(0)},metaSums:{base:total(country==="AR"?2:3),spend:total(country==="AR"?1:2)},manual:{baseManual:10,totalSpend:5}}]))}))};
try{
  const page=await browser.newPage({viewport:{width:1500,height:950}});
  await page.addInitScript(({since,until})=>{for(const[field,v]of Object.entries({since,until,daysPerPage:"31"}))localStorage.setItem("effectiveness-tab:v1:fixture:fixture:"+field,JSON.stringify(v));},{since:days[0],until:days.at(-1)});
  let reads=0,writes=0;const errors=[];page.on("pageerror",e=>errors.push(e.message));
  await page.route("**/api/**",async route=>{
    const url=new URL(route.request().url());if(route.request().method()!=="GET")writes++;
    if(url.pathname.endsWith("/effectiveness/totals")){
      reads++;const since=url.searchParams.get("since"),until=url.searchParams.get("until");
      await route.fulfill({json:{...data,groups:data.groups.map(g=>({...g,days:Object.fromEntries(Object.entries(g.days).filter(([day])=>day>=since&&day<=until))}))}});return;
    }
    await route.fulfill({json:{items:[],since:null}});
  });
  await page.goto(`http://127.0.0.1:${server.address().port}`);
  const stripe=page.locator('[data-total-subtotal="period"]');
  const metric=(country,key)=>stripe.locator(`[data-subtotal-country="${country}"][data-subtotal-metric="${key}"]`);
  await metric("AR","sales").waitFor();assert.equal(await metric("AR","sales").innerText(),"7");
  assert.equal(await metric("AR","base").innerText(),"84");assert.equal(await metric("AR","spend").innerText(),"42");
  const overall=key=>stripe.locator(`.totals-daily-summary[data-subtotal-metric="${key}"]`);
  assert.equal(await overall("sales").innerText(),"49");assert.equal(await overall("base").innerText(),"210");assert.equal(await overall("spend").innerText(),"294");
  assert.equal(await stripe.locator("input,button").count(),0,"Subtotal is read-only");
  await page.locator(".totals-scroll").evaluate(el=>{el.scrollTop=250;});
  const headerPosition=await stripe.boundingBox(),scrollPosition=await page.locator(".totals-scroll").boundingBox();
  assert(headerPosition.y>=scrollPosition.y&&headerPosition.y<scrollPosition.y+200,"Subtotal stays with the fixed header while scrolling through dates");
  await page.locator(".totals-scroll").evaluate(el=>{el.scrollTop=0;});
  const before=reads;
  await page.getByRole("button",{name:"Siguiente",exact:true}).click();
  await page.locator('[data-total-day="2026-11-22"]').waitFor();
  assert.equal(await metric("AR","sales").innerText(),"7","The date page cannot reduce the full-period subtotal");assert.equal(reads,before);
  for(const key of ["sales","base","spend"]){
    const a=await metric("AR",key).boundingBox(),b=await page.locator(`[data-total-day] td[data-country="AR"][data-metric="${key}"]`).first().boundingBox();
    assert(Math.abs(a.x-b.x)<2&&Math.abs(a.width-b.width)<2,"Subtotal follows the same resizable columns as daily values");
  }
  await page.getByRole("button",{name:"Total manual",exact:true}).click();
  await metric("AR","baseManual").waitFor();assert.equal(await metric("AR","baseManual").innerText(),"420");assert.equal(await metric("AR","totalSpend").innerText(),"210");assert.equal(reads,before);
  await page.getByRole("button",{name:"Total automático",exact:true}).click();
  await page.getByRole("button",{name:"País de totales",exact:true}).click();
  await page.getByRole("option",{name:"AR · Argentina",exact:true}).click();
  assert.equal(await stripe.locator('[data-subtotal-country="MX"]').count(),0);assert.equal(await overall("sales").innerText(),"7");assert.equal(await overall("spend").innerText(),"42");assert.equal(reads,before);
  await page.locator(".meta-range > button").first().click();
  await page.getByLabel("Desde",{exact:true}).fill(days[0]);await page.getByLabel("Hasta",{exact:true}).fill(days[1]);
  await page.getByRole("button",{name:"Actualizar",exact:true}).click();
  await page.waitForFunction(()=>document.querySelector('[data-subtotal-country="AR"][data-subtotal-metric="sales"]')?.textContent.trim()==="4");
  assert.equal(await metric("AR","base").innerText(),"4");assert.equal(await metric("AR","spend").innerText(),"2");
  assert.equal(writes,0);assert.deepEqual(errors,[]);
  console.log("PASS: full-period country/overall subtotal, daily alignment, pagination, manual/automatic, country filter, date change; no new requests on local view changes and no writes");
}finally{await browser.close();await new Promise(r=>server.close(r));await rm(dir,{recursive:true,force:true});}
