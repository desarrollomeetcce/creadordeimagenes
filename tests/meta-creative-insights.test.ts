import test from "node:test";
import assert from "node:assert/strict";
import { MetaReader } from "../lib/meta-ads/provider";
import { MetaGraphError } from "../lib/meta-ads/graph-error";
import { creativeFields, diversityPresentation, hasCreativeValue } from "../lib/meta-ads/creative-insights-data";
test("Creatividad: etiquetas de Meta, sin umbrales inventados ni cero confundido con ausencia", () => {
  assert.deepEqual(diversityPresentation("HIGH"), { text: "Alta", tone: "high" });
  assert.equal(diversityPresentation(["LOW"]).tone, "low");
  assert.equal(diversityPresentation("medium").text, "Media");
  for (const value of [undefined, null, 0, 88, ["LOW", "HIGH"]]) assert.equal(diversityPresentation(value).tone, "unknown");
  assert.equal(hasCreativeValue(0), true);
  for (const value of [undefined, null, "", [], {}]) assert.equal(hasCreativeValue(value), false);
});
test("Creatividad: API real por conjuntos, filtros, bearer/proof y compatibilidad aislada", async () => {
  const native = globalThis.fetch;
  const urls: URL[] = [];
  let reads = 0;
  const client = new MetaReader("synthetic-creative-token", "API", "v26.0", "synthetic-secret", { beforeRead: async () => { reads++; }, limited: async () => {} });
  globalThis.fetch = async (input, init) => {
    const url = new URL(String(input)); urls.push(url);
    assert.equal(url.pathname, "/v26.0/act_11/insights");
    assert.equal(init?.method ?? "GET", "GET");
    assert.equal(new Headers(init?.headers).get("authorization"), "Bearer synthetic-creative-token");
    assert(!url.searchParams.has("access_token")); assert(url.searchParams.has("appsecret_proof"));
    assert.equal(url.searchParams.get("level"), "adset");
    assert(!url.searchParams.has("time_increment"));
    assert.deepEqual(JSON.parse(url.searchParams.get("filtering")!), [{ field: "adset.id", operator: "IN", value: ["22", "23"] }]);
    if (urls.length === 1) return Response.json({ error: { code: 100, message: "creative_diversity_data is not valid for fields param" } }, { status: 400 });
    assert(!url.searchParams.get("fields")!.includes("creative_diversity_data"));
    assert(url.searchParams.get("fields")!.includes("creative_diversity_label"));
    assert(!url.searchParams.get("fields")!.includes("creative_fatigued_ads"));
    return Response.json({ data: [{ account_id: "11", adset_id: "22", creative_diversity_label: "HIGH", creative_diversity_score: "0", creative_fatigue_summary: [{ message: "Probar nuevos conceptos" }] }, { account_id: "11", adset_id: "23", creative_diversity_label: "LOW" }] });
  };
  try {
    const result = await client.creativeInsights("11", ["22", "23"], "2026-11-20", "2026-12-03", false);
    assert.equal(reads, 2); assert.equal(result.data[0].creative_diversity_score, "0");
    assert.equal(result.warnings.length, 1); assert.match(result.warnings[0], /creative_diversity_data/);
    for (const payload of [
      { data: [{ account_id: "99", adset_id: "22" }] },
      { data: [{ account_id: "11", adset_id: "99" }] },
      { data: [], paging: { next: "https://graph.facebook.com/next", cursors: { after: "other" } } },
    ]) {
      globalThis.fetch = async () => Response.json(payload);
      await assert.rejects(client.creativeInsights("11", ["22"], "2026-11-20", "2026-12-03", false), /otra cuenta|más resultados/);
    }
    let attempts = 0;
    globalThis.fetch = async () => { attempts++; return Response.json({ error: { code: 200, message: "Permissions error" } }, { status: 403 }); };
    await assert.rejects(client.creativeInsights("11", ["22"], "2026-11-20", "2026-12-03", false), MetaGraphError);
    assert.equal(attempts, 1);
    globalThis.fetch = async () => { throw Error("Must not call provider"); };
    await assert.rejects(client.creativeInsights("11", Array(26).fill("22"), "2026-11-20", "2026-12-03", false), /inválida/);
    await assert.rejects(new MetaReader("x", "MCP", "v26.0").creativeInsights("11", ["22"], "2026-11-20", "2026-12-03", false), /MCP/);
  } finally { globalThis.fetch = native; }
});
test("Creatividad: respaldo del nodo AdSet usa lote GET, no escrituras ni datos de otra cuenta", async () => {
  const native = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async (input, init) => {
    calls++;
    const url = new URL(String(input));
    if (url.pathname.endsWith("/insights")) return Response.json({ data: [] });
    assert.equal(init?.method, "POST");
    const batch = JSON.parse(new URLSearchParams(String(init?.body)).get("batch")!);
    assert.equal(batch.length, 1);
    assert.equal(batch[0].method, "GET");
    assert.match(batch[0].relative_url, /creative_diversity_label/);
    return Response.json([{ code: 200, body: JSON.stringify({ id: "22", account_id: "11", creative_diversity_label: "HIGH", creative_diversity_score: "0.9" }) }]);
  };
  try {
    const result = await new MetaReader("synthetic", "API", "v26.0").creativeInsights("11", ["22"], "2026-11-20", "2026-12-03", false);
    assert.equal(calls, 2);
    assert.equal(result.data[0].adset_id, "22");
    assert.equal(result.data[0].creative_diversity_label, "HIGH");
  } finally { globalThis.fetch = native; }
});
test("Creatividad: fatiga de cuenta separada, sin filtrar conjuntos ni time_increment", async () => {
  const native = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async input => {
    const u = new URL(String(input)); calls++;
    assert(!u.searchParams.has("time_increment"));
    if (u.searchParams.get("level") === "adset") {
      assert(!u.searchParams.get("fields")!.includes("creative_fatigued_ads"));
      return Response.json({ data: [{ account_id: "11", adset_id: "22", creative_diversity_label: "HIGH" }] });
    }
    assert.equal(u.searchParams.get("level"), "account");
    assert(!u.searchParams.has("filtering"));
    if (u.searchParams.get("fields")!.includes("creative_fatigue_summary")) return Response.json({ error: { code: 100, message: "creative_fatigue_summary is not valid for fields param" } }, { status: 400 });
    return Response.json({ data: [{ account_id: "11", creative_fatigued_ads: [{ ad_id: "88" }] }] });
  };
  try {
    const result = await new MetaReader("synthetic", "API", "v26.0").creativeInsights("11", ["22"], "2026-11-20", "2026-12-03");
    assert.equal(calls, 3);
    assert(result.accountData.creative_fatigued_ads);
    assert.equal(result.data[0].creative_fatigued_ads, undefined);
    assert.equal(result.accountWarnings.length, 1);
    assert.equal(result.warnings.length, 0);
  } finally { globalThis.fetch = native; }
});
