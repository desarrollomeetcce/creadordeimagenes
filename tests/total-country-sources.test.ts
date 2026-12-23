import test from "node:test";
import assert from "node:assert/strict";
import {
  bindTotalCountrySource,
  totalCountrySources,
} from "../lib/meta-ads/total-country-sources";
import { totalSourceBlocks } from "../lib/meta-ads/total-source-blocks";
const group = (country: string, value: number, currency = "PEN") => ({
  country,
  currency,
  hasData: true,
  days: { "2026-12-04": { sums: { sales: { value, known: 1 } } } },
});
const tables = [
  {
    tableId: "mexico",
    name: "México",
    groups: [group("MX", 3), group("HN", 1)],
  },
  {
    tableId: "honduras",
    name: "Honduras",
    groups: [group("HN", 4), group("HN", 2, "USD")],
  },
  { tableId: "paraguay", name: "Paraguay", groups: [group("PY", 3)] },
];
test("Binding one country selects its exact complete source, preserves currencies and every other country", () => {
  const before = structuredClone(tables);
  const values = bindTotalCountrySource([], "HN", "honduras");
  const blocks = totalSourceBlocks(tables, "", "", totalCountrySources(values));
  assert.deepEqual(
    blocks.map((b) => [b.table.tableId, b.country, b.currency]),
    [
      ["mexico", "MX", "PEN"],
      ["honduras", "HN", "PEN"],
      ["honduras", "HN", "USD"],
      ["paraguay", "PY", "PEN"],
    ],
  );
  assert.equal(
    blocks.find((b) => b.country === "PY")?.table.groups[0].days["2026-12-04"]
      .sums.sales.value,
    3,
  );
  assert.equal(
    totalSourceBlocks(tables, "HN", "PEN", totalCountrySources(values)).length,
    1,
  );
  assert.deepEqual(tables, before);
  const reset = bindTotalCountrySource(values, "HN", null);
  assert.equal(
    totalSourceBlocks(tables, "HN", "PEN", totalCountrySources(reset)).filter(
      (b) => b.table.groups.some((g) => g.country === "HN"),
    ).length,
    2,
  );
});
test("Bindings use exact country IDs, never sheet names, unrelated countries or duplicate source entries", () => {
  const values = bindTotalCountrySource(
    ["HN:mexico", "HN:honduras", "MX:mexico"],
    "HN",
    "honduras",
  );
  assert.equal(totalCountrySources(values).size, 2);
  assert.equal(
    totalCountrySources(["invalid", "honduras:foo", "mx:foo", "HN:"]).size,
    0,
  );
  const oddName = [{ ...tables[2], name: "México" }];
  assert.equal(totalSourceBlocks(oddName)[0].country, "PY");
  assert.equal(
    totalSourceBlocks(
      tables,
      "PY",
      "PEN",
      totalCountrySources(["HN:honduras", "PY:paraguay"]),
    )[0].table.tableId,
    "paraguay",
  );
});

test("BO/PEN filtering never manufactures Bolivia in unrelated selected sheets",()=>{
  const sources=[
    {tableId:"bo",name:"Bolivia",groups:[group("BO",7)]},
    {tableId:"ar",name:"Argentina",groups:[group("AR",4)]},
    {tableId:"usd",name:"Otra moneda",groups:[group("BO",3,"USD")]},
  ];
  assert.deepEqual(totalSourceBlocks(sources,"BO","PEN").map(b=>[b.table.tableId,b.country,b.currency]),[["bo","BO","PEN"]]);
  assert.deepEqual(totalSourceBlocks(sources,"AR").map(b=>b.table.tableId),["ar"]);
  // A country that has not been entered anywhere still has an editable template.
  assert(totalSourceBlocks([sources[1]],"BO","PEN").length===1);
});

test("repeated source IDs and repeated country/currency snapshots render once without doubling values",()=>{
  const source={tableId:"bo",name:"Bolivia",groups:[group("BO",7),group("BO",7)]};
  const before=JSON.stringify(source);
  const result=totalSourceBlocks([source,source]);
  assert.equal(result.length,1);assert.equal(result[0].table.groups.length,1);
  assert.equal(result[0].table.groups[0].days["2026-12-04"].sums.sales.value,7);
  assert.equal(JSON.stringify(source),before);
});

test("a confirmed empty Bolivia template is suppressed beside populated Bolivia, including in Todos",()=>{
  const empty={tableId:"empty",name:"Otra hoja",groups:[{country:"BO",currency:"PEN",hasData:false,days:{}}]};
  const populated={tableId:"bo",name:"Bolivia",groups:[group("BO",7)]};
  for(const country of ["","BO"])
    assert.deepEqual(totalSourceBlocks([empty,populated],country,"PEN").map(b=>b.table.tableId),["bo"]);
  assert.equal(totalSourceBlocks([empty],"BO","PEN").length,1);
  assert.equal(totalSourceBlocks([{...empty,groups:[]},populated]).length,2,"A fully empty independent source is not silently removed in Todos");
  assert.deepEqual(totalSourceBlocks([empty,populated],"BO","PEN",totalCountrySources(["BO:empty"])).map(b=>b.table.tableId),["empty"]);
  assert.deepEqual(totalSourceBlocks([{...empty,name:"Bolivia"},populated],"","PEN",totalCountrySources(["BO:empty"])).map(b=>b.table.tableId),["empty"]);
});

test("distinct real sources, explicit zero, manual N.A., unknown metadata and pending FX are never deduplicated by country or PEN",()=>{
  const populated={tableId:"bo",name:"Bolivia",groups:[group("BO",7)]};
  const variants=[
    group("BO",0),
    {country:"BO",currency:"PEN",hasData:false,days:{"2026-12-04":{manual:{baseManual:"NA"}}}},
    {country:"BO",currency:"PEN"},
    {country:"BO",currency:"PEN",hasData:false,days:{"2026-12-04":{sums:{spend:{value:null,pending:true}}}}},
  ];
  for(const candidate of variants){
    const second={tableId:"different",name:"Bolivia",groups:[candidate]};
    assert.equal(totalSourceBlocks([populated,second],"BO","PEN").length,2);
  }
});
