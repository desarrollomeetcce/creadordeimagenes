// Actual Totales component against local fixtures; no real financial writes or Meta requests.
import assert from "node:assert/strict";
import{mkdtemp,readFile,rm}from"node:fs/promises";
import{tmpdir}from"node:os";
import{join,resolve}from"node:path";
import{createServer}from"node:http";
const{build}=await import("esbuild");
const{chromium}=await import(process.env.PLAYWRIGHT_MODULE_PATH??"playwright");
const dir=await mkdtemp(join(tmpdir(),"totals-duplicates-"));
await build({stdin:{contents:`import React from'react';import{createRoot}from'react-dom/client';import{EffectivenessTotals}from'./app/components/effectiveness-totals';import{CurrentUserId,CurrentRole}from'./app/components/role-guide';import'./app/globals.css';createRoot(document.getElementById('root')).render(<CurrentUserId.Provider value="fixture"><CurrentRole.Provider value="OWNER"><div className="products-catalog"><EffectivenessTotals listId="fixture" tables={[{id:'bo',name:'Bolivia principal'},{id:'ar',name:'Argentina'},{id:'empty',name:'Plantilla vacía'},{id:'usd',name:'Bolivia USD'},{id:'second',name:'Fuente adicional'}]} initialTableId="bo" initialSelected={['bo']} sheetTabs={<div/>}/></div></CurrentRole.Provider></CurrentUserId.Provider>);`,loader:"tsx",resolveDir:resolve(".")},bundle:true,jsx:"automatic",platform:"browser",outfile:join(dir,"app.js"),define:{"process.env.NODE_ENV":'"production"'}});
const server=createServer(async(req,res)=>{
  if(req.url==="/app.js"||req.url==="/app.css"){res.setHeader("Content-Type",req.url.endsWith("js")?"text/javascript":"text/css");res.end(await readFile(join(dir,req.url.slice(1))));}
  else res.end('<html><head><link rel="stylesheet" href="/app.css"></head><body><div id="root"></div><script src="/app.js"></script></body></html>');
});await new Promise(r=>server.listen(0,"127.0.0.1",r));
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH??"/usr/bin/chromium",headless:true,args:["--no-sandbox"]});
const value=n=>({value:n,known:n===null?0:1,expected:1,na:0,pending:false,partial:false});
const group=(country,currency,sales,hasData=true)=>({country,currency,hasData,days:Object.fromEntries(["2026-12-04","2026-12-05"].map((day,i)=>[day,{revision:0,penRate:1,sums:{sales:value(sales===null?null:i?0:sales),base:value(null),spend:value(null),budget:value(null),fixedCost:value(null)},metaSums:{base:value(hasData?i?0:5:null),spend:value(hasData?i?0:10:null)},manual:{}}]))});
const fixtures={bo:[group("BO","PEN",7)],ar:[group("AR","PEN",3)],empty:[group("BO","PEN",null,false)],usd:[group("BO","USD",8)],second:[group("BO","PEN",2)]};
try{
  const page=await browser.newPage({viewport:{width:1500,height:950}});let reads=new Map(),writes=0;const errors=[];
  page.on("pageerror",e=>errors.push(e.message));
  await page.addInitScript(()=>{const q=new URLSearchParams(location.search);for(const[field,v]of Object.entries({since:"2026-12-04",until:"2026-12-05",country:"BO",currency:"PEN",selected:["bo","bo","ar","empty","usd",...(q.has("real")?["second"]:[])],countrySources:q.has("bound")?["BO:bo"]:[]}))localStorage.setItem("effectiveness-tab:v1:fixture:fixture:"+field,JSON.stringify(v));});
  await page.route("**/api/**",async route=>{
    const url=new URL(route.request().url());if(route.request().method()!=="GET")writes++;
    if(url.pathname.endsWith("/effectiveness/totals")){const id=url.searchParams.get("tableId");reads.set(id,(reads.get(id)??0)+1);await route.fulfill({json:{tableId:id,name:({bo:"Bolivia principal",ar:"Argentina",empty:"Plantilla vacía",usd:"Bolivia USD",second:"Fuente adicional"})[id],missingFxDays:[],groups:fixtures[id]}});return;}
    await route.fulfill({json:{items:[],since:null}});
  });
  const base=`http://127.0.0.1:${server.address().port}`;
  await page.goto(base);
  const headings=()=>page.locator('.totals-source-heading > span').filter({hasText:/^Bolivia$/});
  await headings().first().waitFor();assert.equal(await headings().count(),1,"BO/PEN is not fabricated in every selected sheet");assert.equal(reads.get("bo"),1,"Saved duplicate source IDs must trigger one read");
  const stripe=page.locator('[data-total-subtotal="period"]');assert.equal(await stripe.locator('.totals-daily-summary[data-subtotal-metric="sales"]').innerText(),"7");
  assert.equal(await page.locator('[data-total-day="2026-12-04"] td[data-country="BO"][data-metric="sales"]').count(),1);
  assert.equal(await page.locator('.totals-source-review').count(),0);
  await page.goto(base+"?real=1");await page.getByText("Revisar países en varias hojas (1)",{exact:true}).waitFor();
  assert.equal(await headings().count(),2,"Different source IDs containing real entries must not be merged or deleted by country/PEN");
  assert.equal(await stripe.locator('.totals-daily-summary[data-subtotal-metric="sales"]').innerText(),"9");
  await page.locator('.totals-source-review summary').click();await page.locator('.totals-source-review').getByText(/Fuente adicional/).waitFor();
  await page.goto(base+"?real=1&bound=1");await headings().first().waitFor();assert.equal(await headings().count(),1);
  assert.equal(await stripe.locator('.totals-daily-summary[data-subtotal-metric="sales"]').innerText(),"7");
  assert.equal(writes,0);assert.deepEqual(errors,[]);
  console.log("PASS saved duplicate selection read once, BO/PEN templates removed, correct daily/subtotal values, real sources identified and explicit source binding retained; zero financial writes");
}finally{await browser.close();await new Promise(r=>server.close(r));await rm(dir,{recursive:true,force:true});}
