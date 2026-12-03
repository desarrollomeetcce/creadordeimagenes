import test from "node:test";
import assert from "node:assert/strict";
import { campaignConfigSchema, audienceTargeting, validateCampaignDestination, imageDistribution, launchPlan } from "../lib/creative-studio/campaign-policy";
import { openAudience, hasAudienceSegmentation } from "../lib/creative-studio/open-audience";
import { verifyManualAudienceSelections } from "../lib/creative-studio/campaign-audience-selection";
import { encryptKey } from "../lib/crypto";
const config = (audiences: unknown[]) => campaignConfigSchema.parse({ accountId: "123", pageId: "456", country: "PE", dailyBudget: 8, body: "Solicita información", headline: "Diplomado", planVersion: 2, audiences });
test("Públicos abiertos: cuatro conjuntos sin intereses llegan al plan y conservan país/objetivo", () => {
  const c = config(Array.from({ length: 4 }, (_, index) => ({ name: "Conjunto " + (index + 1) })));
  validateCampaignDestination(c);
  const selected = verifyManualAudienceSelections({ id: "actor", role: "OWNER" }, { id: "123", connectionId: "conn", connection: { revision: 1 } }, c);
  assert.equal(selected.length, 4);
  for (let i = 0; i < 4; i++) {
    const target = audienceTargeting(c, i);
    assert.deepEqual(target.geo_locations, { countries: ["PE"] });
    for (const field of ["interests", "flexible_spec", "custom_audiences", "excluded_custom_audiences"]) assert(!Object.hasOwn(target, field));
  }
  const item = { subproductId: "sub", name: "Diplomado", variationIds: ["a", "b", "c", "d"] };
  assert.deepEqual(imageDistribution(item, c), [1, 1, 1, 1]);
  const plan = launchPlan([item], false, c);
  assert.equal(plan.filter(step => step.kind === "ADSET").length, 4);
  assert.equal(plan.filter(step => step.kind === "AD").length, 4);
  assert.throws(() => imageDistribution({ ...item, variationIds: ["a"] }, c), /afiches/);
  assert(!campaignConfigSchema.safeParse({ ...c, audiences: Array.from({ length: 11 }, () => c.audiences[0]) }).success);
});
test("Usar abierto limpia selección guardada/detallada sin cambiar controles ni el público original", () => {
  const original = config([{ name: "Mi conjunto", ageMin: 29, ageMax: 58, gender: "WOMEN", strictAge: true, interestSource: "AI", interests: [{ id: "11", name: "Interés" }], detailedTargeting: [{ id: "12", name: "Conducta", field: "behaviors" }], savedAudienceId: "999", customAudiences: [{ id: "21", name: "Visitantes" }], selectionProofs: ["vencido"] }]).audiences[0];
  const broad = openAudience(original);
  assert(hasAudienceSegmentation(original)); assert(!hasAudienceSegmentation(broad));
  assert.equal(broad.name, original.name); assert.equal(broad.ageMin, 29); assert.equal(broad.ageMax, 58); assert.equal(broad.gender, "WOMEN");
  assert.equal(broad.strictAge, true); assert.equal(broad.interestSource, "MANUAL"); assert.deepEqual(broad.selectionProofs, []);
  const verified = verifyManualAudienceSelections({ id: "a", role: "OWNER" }, { id: "123", connectionId: "conn", connection: { revision: 1 } }, config([{ ...broad, selectionProofs: ["vencido"] }]));
  assert.deepEqual(verified[0].selectionProofs, []);
  assert.equal(original.interests?.[0].id, "11");
});
test("Recibos no usados no bloquean: los valores elegidos aún requieren prueba vigente del mismo ámbito", () => {
  process.env.AI_MASTER_KEY ||= "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=";
  const proof = (kind: string, expiresAt: number, items: unknown[]) => encryptKey(JSON.stringify({ v: 1, actorId: "a", accountId: "123", connectionId: "conn", revision: 1, country: "PE", kind, expiresAt, items }), "studio:audience-selection:v1");
  const old = proof("interests", 1, [{ id: "11", name: "Antiguo" }]);
  const current = proof("locales", Date.now() + 60000, [{ id: "6", name: "Idioma confirmado" }]);
  const actor = { id: "a", role: "OWNER" }, account = { id: "123", connectionId: "conn", connection: { revision: 1 } };
  const c = config([{ name: "Abierto con idioma", locales: [6], selectionProofs: [old, current] }]);
  assert.deepEqual(verifyManualAudienceSelections(actor, account, c)[0].locales, [6]);
  assert.throws(() => verifyManualAudienceSelections(actor, account, config([{ ...c.audiences[0], interests: [{ id: "11", name: "No vigente" }], interestSource: "MANUAL" }])), /confirmados/);
  assert.throws(() => verifyManualAudienceSelections(actor, { ...account, id: "999" }, c), /autorización/);
});
