import test from "node:test";
import assert from "node:assert/strict";
import {
  campaignConfigSchema,
  launchPlan,
  launchSummary,
  audienceTargeting,
  validateCampaignDestination,
  campaignObjective,
  campaignDestination,
  adsetDisplayName,
} from "../lib/creative-studio/campaign-policy";
import {
  reusableCampaignSettings,
  campaignPresetSettingsSchema,
  placementSoftOptOut,
  templateForAnotherDiploma,
  whatsappConversationPayload,
} from "../lib/creative-studio/campaign-workbench-policy";
import { existingCampaignContext, mergeCampaignDirectory } from "../lib/creative-studio/campaign-existing";
import { verifyManualAudienceSelections } from "../lib/creative-studio/campaign-audience-selection";
import { encryptKey } from "../lib/crypto";
const config = (extra: any = {}) =>
  campaignConfigSchema.parse({
    accountId: "123",
    pageId: "456",
    country: "CO",
    dailyBudget: 7,
    body: "Conoce [diplomado]",
    headline: "Diplomado [diplomado] ★★★★★",
    audiences: [{ name: "A" }, { name: "B" }],
    planVersion: 2,
    ...extra,
  });
const item = {
  subproductId: "s",
  name: "Minería",
  variationIds: ["a", "b", "c", "d", "e", "f"],
};
test("Named configuration excludes operational data, budget, targeting and conversations", () => {
  const settings = reusableCampaignSettings({
    ...config({ existingCampaignId: "789", dailyBudget: 20 }),
    conversation: { name: "X", greeting: "Hola", autofill: "Info" },
    selectedImages: ["a"],
  });
  assert.deepEqual(
    Object.keys(settings).sort(),
    [
      "objective",
      "platforms",
      "placements",
      "multiAdvertiser",
      "allowExcludedPlacementSpend",
      "body",
      "headline",
      "description",
    ].sort(),
  );
  assert(
    !campaignPresetSettingsSchema.safeParse({ ...settings, dailyBudget: 20 })
      .success,
  );
  assert(
    !campaignPresetSettingsSchema.safeParse({ ...settings, country: "PE" })
      .success,
  );
  assert.equal(settings.multiAdvertiser, false);
  assert.equal(settings.allowExcludedPlacementSpend, false);
});
test("Reusing several adsets only creates the new ads, never creates or activates their parents", () => {
  const c = config({
    existingCampaignId: "789",
    existingAdsetIds: ["801", "802", "803"],
    audiences: [{ name: "Uno" }, { name: "Dos" }, { name: "Tres" }],
  });
  const plan = launchPlan([item], true, c),
    parents = plan.filter((s) => s.kind === "CAMPAIGN" || s.kind === "ADSET");
  assert.equal(parents.length, 4);
  assert(
    parents.every((s) => s.existing && s.state === "DONE" && s.receipt?.id),
  );
  assert.equal(plan.filter((s) => s.kind === "AD").length, 6);
  assert.equal(
    new Set(plan.filter((s) => s.kind === "AD").map((s) => s.image)).size,
    6,
  );
  assert(
    plan
      .filter((s) => s.kind === "ACTIVATE")
      .every((s) => !s.key.includes("campaign") && !s.key.includes("adset")),
  );
  assert.equal(launchSummary([item], c).dailyTotal, 0);
  assert(
    !campaignConfigSchema.safeParse({ ...c, existingCampaignId: undefined })
      .success,
  );
});
test("New adsets under an existing campaign preserve that parent and require independent ABO funding", async () => {
  const c = config({ existingCampaignId: "789", adsetDailyBudget: 10 });
  const plan = launchPlan([item], false, c);
  assert.equal(plan.filter((s) => s.kind === "ADSET" && !s.existing).length, 2);
  assert(plan.find((s) => s.kind === "CAMPAIGN")?.existing);
  assert.equal(launchSummary([item], c).dailyTotal, 20);
  assert.equal(adsetDisplayName(item, c, 1), "B");
  const parent = {
    id: "789",
    account_id: "123",
    objective: "OUTCOME_ENGAGEMENT",
    status: "ACTIVE",
    effective_status: "ACTIVE",
    special_ad_categories: [],
  };
  const r = { launchRequest: async () => parent } as any;
  await existingCampaignContext(r, "123", c);
  await assert.rejects(
    () =>
      existingCampaignContext(r, "123", { ...c, adsetDailyBudget: undefined }),
    /presupuesto/,
  );
  await assert.rejects(() => existingCampaignContext(r, "999", c), /cuenta/);
  const noAdsetBudget = { ...c, adsetDailyBudget: undefined };
  for (const budget of [{ daily_budget: 2000 }, { lifetime_budget: "2000" }]) {
    const budgeted = { launchRequest: async () => ({ ...parent, ...budget }) } as any;
    await existingCampaignContext(budgeted, "123", noAdsetBudget);
  }
});
test("An existing active adset keeps its parent, page and country with no additional adset budget", async () => {
  const c = config({ existingCampaignId: "789", existingAdsetIds: ["801"], audiences: [{ name: "Activo" }] });
  const campaign = { id: "789", account_id: "123", objective: "OUTCOME_ENGAGEMENT", status: "ACTIVE", effective_status: "ACTIVE", special_ad_categories: [] };
  const adset = { id: "801", account_id: "123", campaign_id: "789", status: "ACTIVE", effective_status: "ACTIVE", destination_type: "WHATSAPP", targeting: { geo_locations: { regions: [{ country: "CO" }] } }, promoted_object: { page_id: "456" } };
  const r = { launchRequest: async (_account: string, edge: string) => edge === "object" ? campaign : { "801": adset } } as any;
  assert.equal((await existingCampaignContext(r, "123", c)).existingAdset?.id, "801");
  await assert.rejects(() => existingCampaignContext(r, "123", { ...c, country: "PE" }), /país/);
  await assert.rejects(() => existingCampaignContext(r, "123", { ...c, pageId: "999" }), /página/);
  const plan = launchPlan([item], true, c);
  assert(plan.filter((step) => ["CAMPAIGN", "ADSET"].includes(step.kind)).every((step) => step.existing && step.state === "DONE"));
  assert(plan.filter((step) => step.kind === "ACTIVATE").every((step) => step.target?.startsWith("ad:")));
});
test("Real targeting fields carry manual interests, custom audiences, city, language and placement IDs", () => {
  const c = config({
    platforms: ["facebook"],
    placements: { facebook: ["story"] },
    audiences: [
      {
        name: "A",
        ageMin: 25,
        ageMax: 55,
        gender: "WOMEN",
        advantageAudience: false,
        interests: [{ id: "6001", name: "Minería" }],
        customAudiences: [{ id: "7001", name: "Clientes" }],
        excludedCustomAudiences: [{ id: "7002", name: "Excluir" }],
        locales: [6],
        locations: [
          { id: "8001", name: "Bogotá", country: "CO", kind: "cities" },
        ],
      },
    ],
  });
  const t: Record<string, any> = audienceTargeting(c, 0);
  assert.deepEqual(t.flexible_spec, [
    { interests: [{ id: "6001", name: "Minería" }] },
  ]);
  assert.deepEqual(t.facebook_positions, ["story"]);
  assert.deepEqual(t.geo_locations, { cities: [{ key: "8001" }] });
  assert.deepEqual(t.custom_audiences, [{ id: "7001" }]);
  assert.deepEqual(t.excluded_custom_audiences, [{ id: "7002" }]);
  assert.deepEqual(t.locales, [6]);
  assert.deepEqual(t.genders, [2]);
  assert.equal(t.targeting_automation.advantage_audience, 0);
  validateCampaignDestination(c);
  assert(
    Object.values(placementSoftOptOut(c)).every(
      (v) => Array.isArray(v) && v.length === 0,
    ),
  );
});
test("WhatsApp leads and welcome messages serialize actual Meta fields while keeping the headline manual", () => {
  const c = config({ objective: "LEADS_WHATSAPP" });
  assert.equal(campaignObjective(c), "OUTCOME_LEADS");
  assert.equal(campaignDestination(c), "WHATSAPP");
  const payload = JSON.parse(
    whatsappConversationPayload(
      {
        name: "Consulta",
        greeting: "Hola [diplomado]",
        autofill: "Me interesa",
      },
      (s) => s.replace("[diplomado]", "Minería"),
    ),
  );
  assert.equal(payload.type, "VISUAL_EDITOR");
  assert.equal(payload.text_format.message.text, "Hola Minería");
  assert.equal(
    payload.text_format.message.autofill_message.content,
    "Me interesa",
  );
  const next = templateForAnotherDiploma({
    headline: "OPERACIONES MINERAS",
    body: "Oferta MINERAS",
    campaignName: "MINERAS",
  });
  assert.equal(next.headline, "{diplomado}");
  assert.equal(next.campaignName, "{pais} · {diplomado}");
  assert(!next.body.includes("MINERAS"));
});
test("Manual Meta selections reject forged, expired and cross-account IDs and canonicalize returned names", () => {
  process.env.AI_MASTER_KEY =
    process.env.AI_MASTER_KEY || Buffer.alloc(32, 8).toString("base64");
  const actor = { id: "actor" } as any,
    account = { id: "123", connectionId: "conn", connection: { revision: 2 } };
  const proof = (extra: any = {}) =>
    encryptKey(
      JSON.stringify({
        v: 1,
        actorId: "actor",
        accountId: "123",
        connectionId: "conn",
        revision: 2,
        country: "CO",
        kind: "interests",
        expiresAt: Date.now() + 60000,
        items: [{ id: "6001", name: "Minería real" }],
        ...extra,
      }),
      "studio:audience-selection:v1",
    );
  const c = config({
    audiences: [
      {
        name: "A",
        interestSource: "MANUAL",
        interests: [{ id: "6001", name: "Inventado" }],
        selectionProofs: [proof()],
      },
    ],
  });
  assert.equal(
    verifyManualAudienceSelections(actor, account, c)[0].interests?.[0].name,
    "Minería real",
  );
  assert.throws(
    () => verifyManualAudienceSelections(actor, { ...account, id: "999" }, c),
    /autorización/,
  );
  assert.throws(
    () =>
      verifyManualAudienceSelections(actor, account, {
        ...c,
        audiences: [
          { ...c.audiences[0], selectionProofs: [proof({ expiresAt: 1 })] },
        ],
      }),
    /venció/,
  );
  assert.throws(
    () =>
      verifyManualAudienceSelections(actor, account, {
        ...c,
        audiences: [
          { ...c.audiences[0], interests: [{ id: "9999", name: "Fake" }] },
        ],
      }),
    /confirmados/,
  );
  assert.throws(
    () =>
      verifyManualAudienceSelections(actor, account, {
        ...c,
        audiences: [
          {
            ...c.audiences[0],
            platformPresetId: "a6cf5fde-120c-4f34-82c2-cab44b48703a",
          },
        ],
      }),
    /autorizado/,
  );
});

test("Interest lookup uses Meta targetingsearch with bounded search, bearer authorization and no writes", async () => {
  const { MetaReader } = await import("../lib/meta-ads/provider");
  const old = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async (input, init) => {
    calls++;
    const u = new URL(String(input));
    assert.equal(u.pathname, "/v26.0/act_123/targetingsearch");
    assert.equal(u.searchParams.get("type"), "adinterest");
    assert.equal(u.searchParams.get("q"), "minería");
    assert.equal(u.searchParams.get("limit"), "20");
    assert(!u.searchParams.has("access_token"));
    assert.equal(
      new Headers(init?.headers).get("Authorization"),
      "Bearer synthetic-only",
    );
    assert.equal(init?.method, "GET");
    return Response.json({
      data: [{ id: "6001", name: "Minería" }],
      paging: {
        cursors: { after: "next" },
        next: "https://graph.facebook.com/next",
      },
    });
  };
  try {
    const reader = new MetaReader("synthetic-only", "API", "v26.0");
    assert.equal(
      (
        await reader.campaignDirectory("123", "interests", {
          query: "minería",
          country: "CO",
        })
      ).data[0].id,
      "6001",
    );
    await assert.rejects(() =>
      reader.campaignDirectory("123", "interests", { query: "x" }),
    );
    assert.equal(calls, 1);
  } finally {
    globalThis.fetch = old;
  }
});
test("Existing ad sets are listed on the selected campaign edge, independent of the search term", async (t) => {
  const { MetaReader } = await import("../lib/meta-ads/provider");
  const calls: URL[] = [];
  const fetchAdsets: typeof fetch = async (input, init) => {
    const url = new URL(String(input));
    calls.push(url);
    assert.equal(url.pathname, "/v26.0/810/adsets");
    assert.equal(init?.method, "GET");
    assert.deepEqual(JSON.parse(url.searchParams.get("effective_status")!), ["ACTIVE"]);
    assert.equal(url.searchParams.has("filtering"), false);
    assert.equal(url.searchParams.has("q"), false);
    return Response.json({
      data: [{ id: "910", name: "Intereses México", campaign_id: "810", status: "ACTIVE", effective_status: "ACTIVE" }],
      paging: { cursors: { after: "next" }, next: "https://graph.facebook.com/next" },
    });
  };
  t.mock.method(globalThis, "fetch", fetchAdsets);
  const reader = new MetaReader("synthetic-only", "API", "v26.0");
  const first = await reader.campaignDirectory("123", "adsets", { campaignId: "810", query: "SISTEMA" });
  assert.equal(first.data[0].id, "910");
  assert.equal(first.after, "next");
  await reader.campaignDirectory("123", "adsets", { campaignId: "810", after: first.after });
  assert.equal(calls[1].searchParams.get("after"), "next");
});
test("Campaign search finds active and paused names, including saved matches absent from Meta search", async () => {
  const { MetaReader } = await import("../lib/meta-ads/provider");
  const original = globalThis.fetch;
  const active = { id: "810", name: "Perú · Donasys", objective: "OUTCOME_ENGAGEMENT", status: "ACTIVE", effective_status: "ACTIVE" };
  const paused = { ...active, id: "811", status: "PAUSED", effective_status: "PAUSED" };
  globalThis.fetch = async (input, init) => {
    const url = new URL(String(input));
    assert.equal(url.pathname, "/v26.0/act_123/campaigns");
    assert.equal(init?.method, "GET");
    assert.deepEqual(JSON.parse(url.searchParams.get("filtering")!), [
      { field: "name", operator: "CONTAIN", value: "DONASYS" },
    ]);
    return Response.json({ data: [active, paused] });
  };
  try {
    const result = await new MetaReader("synthetic-only", "API", "v26.0").campaignDirectory("123", "campaigns", { query: "DONASYS" });
    const saved = [
      { ...paused, effectiveStatus: "ACTIVE" },
      { ...active, id: "812", name: "Donasys Analítica", effectiveStatus: "ACTIVE" },
      { ...paused, id: "813", name: "Otro asesor", effectiveStatus: "PAUSED" },
    ];
    assert.deepEqual(mergeCampaignDirectory(result.data, saved, "DONASYS").map(({ id, state, saved }) => ({ id, state, saved })), [
      { id: "812", state: "ACTIVE", saved: true },
      { id: "810", state: "ACTIVE", saved: false },
      { id: "811", state: "PAUSED", saved: false },
    ]);
    assert.equal(mergeCampaignDirectory([], saved, "DONASYS").length, 2);
  } finally {
    globalThis.fetch = original;
  }
});
test("Campaign text generation honors the explicit output allowance instead of truncating multiple audiences", async () => {
  const { adapter } = await import("../lib/providers");
  const old = globalThis.fetch;
  let cap = 0;
  globalThis.fetch = async (_input, init) => {
    cap = JSON.parse(String(init?.body)).max_output_tokens;
    return Response.json({
      output: [{ content: [{ type: "output_text", text: "{}" }] }],
      usage: { input_tokens: 1, output_tokens: 1 },
    });
  };
  try {
    await adapter("openai").direct(
      "synthetic-only",
      "gpt-5-mini",
      "QA",
      false,
      undefined,
      "low",
      4500,
    );
    assert.equal(cap, 4500);
  } finally {
    globalThis.fetch = old;
  }
});

test("Unified detailed targeting preserves Meta field types, OR grouping and proof-bound identities", () => {
  process.env.AI_MASTER_KEY =
    process.env.AI_MASTER_KEY || Buffer.alloc(32, 8).toString("base64");
  const actor = { id: "actor" } as any,
    account = { id: "123", connectionId: "conn", connection: { revision: 2 } };
  const selected = [
    { id: "10", name: "Parents", field: "family_statuses" },
    { id: "20", name: "Water treatment", field: "interests" },
    { id: "30", name: "Engaged shoppers", field: "behaviors" },
  ];
  const proof = encryptKey(
    JSON.stringify({
      v: 1,
      actorId: "actor",
      accountId: "123",
      connectionId: "conn",
      revision: 2,
      country: "CO",
      kind: "detailed",
      expiresAt: Date.now() + 60000,
      items: selected,
    }),
    "studio:audience-selection:v1",
  );
  const c = config({
    audiences: [
      { name: "A", detailedTargeting: selected, selectionProofs: [proof] },
    ],
  });
  const verified = verifyManualAudienceSelections(actor, account, c);
  assert.deepEqual(verified[0].detailedTargeting, selected);
  const target = audienceTargeting({ ...c, audiences: verified }, 0) as any;
  assert.deepEqual(target.flexible_spec, [
    {
      family_statuses: [{ id: "10", name: "Parents" }],
      interests: [{ id: "20", name: "Water treatment" }],
      behaviors: [{ id: "30", name: "Engaged shoppers" }],
    },
  ]);
  assert.throws(
    () =>
      verifyManualAudienceSelections(actor, account, {
        ...c,
        audiences: [
          {
            ...c.audiences[0],
            detailedTargeting: [
              { id: "10", name: "Parents", field: "interests" },
            ],
          },
        ],
      }),
    /confirmada por Meta/,
  );
  assert.throws(
    () => validateCampaignDestination({ ...c, specialCategory: "EMPLOYMENT" }),
    /categorías especiales/,
  );
  assert(
    !campaignConfigSchema.safeParse({
      ...c,
      audiences: [
        {
          ...c.audiences[0],
          detailedTargeting: [{ id: "10", name: "Fake", field: "politics" }],
        },
      ],
    }).success,
  );
});
test("Unified search and category browse use documented read-only Meta endpoints with bounded results", async () => {
  const { MetaReader } = await import("../lib/meta-ads/provider");
  const old = globalThis.fetch;
  const calls: URL[] = [];
  globalThis.fetch = async (input, init) => {
    const u = new URL(String(input));
    calls.push(u);
    assert.equal(init?.method, "GET");
    assert(!u.searchParams.has("access_token"));
    assert.equal(u.searchParams.get("limit"), "20");
    return Response.json({ data: u.searchParams.has("whitelisted_types") ? [{ id: "101", name: "Tratamiento de aguas", type: "interests" }] : [] });
  };
  try {
    const reader = new MetaReader("synthetic-only", "API", "v26.0");
    await reader.campaignDirectory("123", "detailed", {
      query: "tratamiento de aguas",
      country: "CO",
    });
    assert.equal(calls[0].pathname, "/v26.0/act_123/targetingsearch");
    assert(
      JSON.parse(calls[0].searchParams.get("whitelisted_types")!).includes(
        "family_statuses",
      ),
    );
    assert.deepEqual(JSON.parse(calls[0].searchParams.get("countries")!), [
      "CO",
    ]);
    assert(!calls[0].searchParams.has("type"));
    await reader.campaignDirectory("123", "detailed", {
      browse: "demographics",
      after: "cursor",
    });
    assert.equal(calls[1].pathname, "/v26.0/search");
    assert.equal(calls[1].searchParams.get("type"), "adTargetingCategory");
    assert.equal(calls[1].searchParams.get("class"), "demographics");
    assert.equal(calls[1].searchParams.get("after"), "cursor");
    assert(!calls[1].searchParams.has("q"));
    await assert.rejects(() =>
      reader.campaignDirectory("123", "detailed", { query: "a" }),
    );
    assert.equal(calls.length, 2);
  } finally {
    globalThis.fetch = old;
  }
});

test("Category dictionaries use explicit Meta field keys and never infer demographics from names", async () => {
  const { detailedMetaRows } =
    await import("../lib/creative-studio/detailed-targeting");
  assert.deepEqual(
    detailedMetaRows({
      family_statuses: [{ id: "1", name: "Padres" }],
      unknown: [{ id: "2", name: "Padres (revista)" }],
    }),
    [
      { id: "1", name: "Padres", type: "family_statuses" },
      { id: "2", name: "Padres (revista)" },
    ],
  );
  assert.equal(
    detailedMetaRows(
      Array.from({ length: 100 }, (_, i) => ({
        id: String(i),
        name: "N",
        type: "interests",
      })),
    ).length,
    100,
  );
});

test("Campaign and ad configurations keep operational data and each other's scope out", async()=>{
  const {campaignConfigurationSettings,adConfigurationSettings,campaignConfigurationSettingsSchema,adConfigurationSettingsSchema,configurationMatches}=await import("../lib/creative-studio/campaign-configuration-settings");
  const form={...config({multiAdvertiser:true}),campaignName:"[pais] · [diplomado]",conversation:{name:"Info",greeting:"Hola",autofill:"Más información"}};
  const campaign=campaignConfigurationSettings(form),ad=adConfigurationSettings(form);
  assert.equal(campaign.adsetCount,2);assert.equal(campaign.campaignName,form.campaignName);
  for(const field of ["dailyBudget","country","accountId","pageId","body","headline","description","conversation","audiences","distribution","multiAdvertiser"])assert(!(field in campaign));
  assert.equal(ad.multiAdvertiser,true);assert.deepEqual(ad.conversation,form.conversation);
  for(const field of ["dailyBudget","country","accountId","pageId","campaignName","objective","platforms","placements","adsetCount","audiences","distribution"])assert(!(field in ad));
  assert.equal(campaignConfigurationSettingsSchema.safeParse({...campaign,dailyBudget:7}).success,false);
  assert.equal(adConfigurationSettingsSchema.safeParse({...ad,platforms:["facebook"]}).success,false);
  assert(configurationMatches("campaign",campaign,{...form,dailyBudget:99,country:"PE",body:"Other"}));
  assert(!configurationMatches("campaign",campaign,{...form,campaignName:"Changed"}));
  assert(!configurationMatches("ad",ad,{...form,body:"Changed"}));
  assert.equal(campaignConfigSchema.parse(form).multiAdvertiser,true);
});

test("Historical combined configurations remain available as two scopes without rewriting",async()=>{
  const {configurationDirectory}=await import("../lib/creative-studio/campaign-configuration-settings");
  const studio={campaignPresets:[{id:"00000000-0000-4000-8000-000000000001",name:"Old",revision:1,settings:reusableCampaignSettings(config())}],unchanged:"keep"};
  const before=JSON.stringify(studio),directory=configurationDirectory(studio);
  assert.equal(directory.campaignConfigurations.length,1);assert.equal(directory.adConfigurations.length,1);
  assert.equal(directory.campaignConfigurations[0].settings.body,undefined);
  assert.equal(directory.adConfigurations[0].settings.objective,undefined);
  assert.equal(JSON.stringify(studio),before);
});
