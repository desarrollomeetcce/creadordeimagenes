import test from "node:test";
import assert from "node:assert/strict";
import { totalsPeriodSubtotals } from "../lib/meta-ads/totals-period-subtotals";
import { automaticTotalColumns, manualTotalColumns, formatTotalDetail, type TotalDay, type TotalSheet } from "../lib/meta-ads/totals-detail";
import type { TotalValue } from "../lib/meta-ads/effectiveness-total-values";

const value = (n: number | null, extra: Partial<TotalValue> = {}): TotalValue => ({value:n,known:n===null?0:1,expected:1,na:0,pending:false,partial:n===null,...extra});
const cell = (sales:number|null,base:number|null,spend:number|null,penRate:number|null=1):TotalDay => ({
  sums:{sales:value(sales),base:value(999),spend:value(888),budget:value(null),fixedCost:value(null)},
  metaSums:{base:value(base),spend:value(spend)},manual:{baseManual:17,totalSpend:90},penRate,revision:0,
});
const days=Array.from({length:10},(_,i)=>new Date(Date.UTC(2026,10,22+i)).toISOString().slice(0,10));
const table = (country:string,currency:string,cells:Record<string,TotalDay>,tableId="source"):TotalSheet => ({tableId,name:tableId,missingFxDays:[],groups:[{country,currency,days:cells}]});
const block=(sheet:TotalSheet)=>({key:sheet.tableId+":"+sheet.groups[0].country+":"+sheet.groups[0].currency,country:sheet.groups[0].country,currency:sheet.groups[0].currency,table:sheet});
const columns=automaticTotalColumns.filter(c=>["sales","base","spend"].includes(c.key));

test("filtered-period subtotals reproduce Argentina's seven sales, base and spend without manual overrides",()=>{
  const sales=[0,0,3,1,0,0,0,0,2,1],base=[12,170,222,156,173,160,0,12,119,219],spend=[8.07,130.82,140,102.91,115.97,92.3,0,17.1,99.07,131.14];
  const ar=block(table("AR","PEN",Object.fromEntries(days.map((day,i)=>[day,cell(sales[i],base[i],spend[i])]))));
  const result=totalsPeriodSubtotals([ar],days,columns,"automatic","PEN"), sums=result.byBlock.get(ar.key)!;
  assert.equal(sums.get("sales")!.value,7);assert.equal(sums.get("base")!.value,1243);
  assert(Math.abs(sums.get("spend")!.value!-837.38)<1e-8);assert.equal(result.totals[0].value,7);
  assert.equal(sums.get("sales")!.partial,false);
  // A date page is a presentation choice; days outside the loaded page still count.
  assert.equal(totalsPeriodSubtotals([ar],days.slice(0,4),columns,"automatic","PEN").totals[0].value,4);
});

test("overall spend uses each day's FX rate and sums only supplied country/source blocks",()=>{
  const usd=block(table("MX","USD",{[days[0]]:cell(2,10,10,3),[days[1]]:cell(3,20,20,4)},"usd"));
  const pen=block(table("AR","PEN",{[days[0]]:cell(7,12,50),[days[1]]:cell(0,0,0)},"pen"));
  const result=totalsPeriodSubtotals([pen,usd],days.slice(0,2),columns,"automatic","PEN");
  assert.equal(result.totals[0].value,12);assert.equal(result.totals[1].value,42);assert.equal(result.totals[2].value,160);
  assert.equal(result.byBlock.get(usd.key)!.get("spend")!.value,30);
  assert.equal(totalsPeriodSubtotals([pen],days.slice(0,2),columns,"automatic","PEN").totals[2].value,50);
  assert.equal(totalsPeriodSubtotals([usd],days.slice(0,2),columns,"automatic","USD").totals[2].value,30);
});

test("missing days, explicit zero, N.A., incomplete facts and missing FX stay distinct",()=>{
  const first=cell(0,0,0,null), second=cell(null,null,null,null);
  second.sums.sales=value(null,{na:1,partial:false});
  const ar=block(table("AR","PEN",{[days[0]]:first,[days[1]]:second}));
  const result=totalsPeriodSubtotals([ar],days.slice(0,3),columns,"automatic","PEN");
  assert.equal(formatTotalDetail(result.byBlock.get(ar.key)!.get("sales")!),"0 *");
  assert.equal(formatTotalDetail(totalsPeriodSubtotals([ar],[days[1]],columns,"automatic","PEN").totals[0]),"N.A.");
  assert.equal(formatTotalDetail(totalsPeriodSubtotals([ar],[days[2]],columns,"automatic","PEN").totals[0]),"—");
  const unknown=block(table("MX","USD",{[days[0]]:cell(2,5,10,null)}));
  const pending=totalsPeriodSubtotals([ar,unknown],[days[0]],columns,"automatic","PEN");
  assert.equal(formatTotalDetail(pending.totals[2]),"Sin tasa");assert.equal(pending.totals[0].value,2);
  assert.equal(totalsPeriodSubtotals([unknown],[days[0]],columns,"automatic","USD").totals[2].value,10);
});

test("manual mode sums manual base/spend, follows column order and never changes source cells",()=>{
  const input=block(table("AR","PEN",{[days[0]]:cell(3,100,200),[days[1]]:cell(4,300,400)}));
  const snapshot=JSON.stringify(input);
  const manual=manualTotalColumns.filter(c=>["sales","baseManual","totalSpend"].includes(c.key)).reverse();
  const result=totalsPeriodSubtotals([input],days.slice(0,2),manual,"manual","PEN");
  const sums=result.byBlock.get(input.key)!;
  assert.deepEqual([...sums.keys()],["totalSpend","baseManual","sales"]);
  assert.equal(sums.get("sales")!.value,7);assert.equal(sums.get("baseManual")!.value,34);assert.equal(sums.get("totalSpend")!.value,180);
  assert.deepEqual(result.totals,[]);assert.equal(JSON.stringify(input),snapshot);
});
