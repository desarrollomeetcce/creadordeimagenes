import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { db } from "../lib/db";
import { encryptKey } from "../lib/crypto";
import { readCreativeInsights } from "../lib/meta-ads/creative-insights";
import { metaQuotaScope } from "../lib/meta-ads/quota";
test("Creatividad: fuente Meta autorizada, conjuntos compartidos, redacción y revocación en vuelo", async () => {
  assert(process.env.DATABASE_URL?.includes("library_organization_test") && process.env.DATABASE_URL.includes("/workspace/work/pgdata"));
  const tag = randomUUID(), native = globalThis.fetch;
  const [owner, viewer] = await Promise.all(["OWNER", "USER"].map((role, i) => db.user.create({ data: { name: tag, email: tag + i + "@example.test", role: role as any, status: "APPROVED", passwordHash: "synthetic" } })));
  const connection = await db.metaConnection.create({ data: { ownerId: owner.id, name: tag, transport: "API", apiVersion: "v26.0", verifiedAt: new Date() } });
  const token = "synthetic-creative-token-" + tag;
  await db.metaConnection.update({ where: { id: connection.id }, data: { encryptedToken: encryptKey(token, "meta:" + connection.id) } });
  const accountId = String(Date.now()) + "75", campaignId = accountId + "0", setId = accountId + "1", ad1 = accountId + "2", ad2 = accountId + "3", missing = accountId + "4";
  const account = await db.metaAdAccount.create({ data: { id: accountId, name: tag, connectionId: connection.id, currency: "PEN", timezone: "America/Lima" } });
  await db.metaAccountGrant.create({ data: { accountId, userId: viewer.id } });
  await db.metaAdObject.createMany({ data: [
    { id: campaignId, accountId, level: "campaign", name: tag },
    { id: setId, accountId, level: "adset", name: tag, campaignId },
    { id: ad1, accountId, level: "ad", name: tag, adsetId: setId },
    { id: ad2, accountId, level: "ad", name: tag, adsetId: setId },
    { id: missing, accountId, level: "ad", name: tag },
  ] });
  const scope = metaQuotaScope(connection, token);
  const quotaWhere = { scope: { in: [scope, "provider:" + scope, "recovery:" + scope] } };
  const clearQuota = () => db.metaApiQuota.deleteMany({ where: quotaWhere });
  let calls = 0, action = "normal";
  globalThis.fetch = async (input, init) => {
    calls++;
    const u = new URL(String(input));
    assert.equal(u.hostname, "graph.facebook.com"); assert.equal(init?.method ?? "GET", "GET");
    assert(!u.searchParams.has("time_increment"));
    if (u.searchParams.get("level") === "account") {
      assert(!u.searchParams.has("filtering"));
      return Response.json({ data: [{ account_id: accountId, creative_fatigued_ads: [{ ad_id: ad1, message: "Revisar otro concepto" }] }] });
    }
    assert.deepEqual(JSON.parse(u.searchParams.get("filtering")!)[0].value, [setId]);
    if (action === "revoke") await db.metaAccountGrant.deleteMany({ where: { userId: viewer.id } });
    if (action === "rotate") await db.metaConnection.update({ where: { id: connection.id }, data: { revision: { increment: 1 } } });
    if (action === "permission") return Response.json({ error: { code: 200, message: "Missing ads_read; access_token=" + token } }, { status: 403 });
    return Response.json({ data: [{ account_id: accountId, adset_id: setId, creative_diversity_label: "MEDIUM", creative_diversity_score: 0, creative_diversity_data: [{ title: "Cambiar composición", secret: token, access_token: token, examples: ["Fotografía del proceso", "Formato gráfico"] }], creative_fatigue_summary: [{ message: "Probar otro concepto" }] }] });
  };
  try {
    const response = await readCreativeInsights(viewer, { accountId, objectIds: [ad1, ad2, setId] });
    assert.equal(calls, 2); assert.equal(response.items.length, 3);
    assert(response.accountObservation?.values.creative_fatigued_ads);
    assert(!Object.hasOwn(response.items[0].observation!.values, "creative_fatigue_summary"));
    for (const row of response.items) { assert.equal(row.adsetId, setId); assert.equal(row.observation?.values.creative_diversity_score, 0); assert.equal(row.observation?.values.creative_diversity_label, "MEDIUM"); }
    assert(!JSON.stringify(response).includes(token));
    assert(JSON.stringify(response).includes("Cambiar composición"));
    const noParent = await readCreativeInsights(viewer, { accountId, objectIds: [missing] });
    assert.match(noParent.items[0].error!, /conjuntos? identificados?/); assert.equal(calls, 2);
    await assert.rejects(readCreativeInsights(viewer, { accountId, objectIds: ["99999999"] }), /no disponible/); assert.equal(calls, 2);
    await clearQuota();
    const campaign = await readCreativeInsights(viewer, { accountId, objectIds: [campaignId], includeAccount: false });
    assert.equal(campaign.items[0].observation, null);
    assert.equal(campaign.items[0].totalChildren, 1);
    assert.equal(campaign.items[0].children?.[0].adsetId, setId);
    assert.equal(campaign.items[0].children?.[0].values.creative_diversity_label, "MEDIUM");
    await clearQuota(); action = "permission";
    const denied = await readCreativeInsights(viewer, { accountId, objectIds: [ad1] });
    assert.match(denied.items[0].error!, /ads_read/); assert(!JSON.stringify(denied).includes(token)); assert.equal(denied.items[0].observation, null);
    await clearQuota(); action = "rotate";
    const rotated = await readCreativeInsights(viewer, { accountId, objectIds: [ad1] });
    assert.match(rotated.items[0].error!, /conexión cambió/); assert.equal(rotated.items[0].observation, null);
    await clearQuota(); action = "revoke";
    await assert.rejects(readCreativeInsights(viewer, { accountId, objectIds: [ad1] }), /no disponible/);
    const count = calls;
    await assert.rejects(readCreativeInsights(viewer, { accountId, objectIds: [ad1] }), /no disponible/); assert.equal(calls, count);
  } finally {
    globalThis.fetch = native;
    await db.metaAdAccount.delete({ where: { id: account.id } });
    await db.metaConnection.delete({ where: { id: connection.id } });
    await db.user.deleteMany({ where: { id: { in: [owner.id, viewer.id] } } });
    await clearQuota();
    await db.$disconnect();
  }
});
