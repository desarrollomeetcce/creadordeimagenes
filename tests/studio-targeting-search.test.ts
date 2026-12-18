import test from "node:test";
import assert from "node:assert/strict";
import { MetaReader } from "../lib/meta-ads/provider";

test("Spanish unified searches can recover real interest options, preserve pagination and charge every read", async () => {
  const original = globalThis.fetch,
    calls: URL[] = [];
  let reads = 0;
  globalThis.fetch = async (input, init) => {
    const u = new URL(String(input));
    calls.push(u);
    assert.equal(u.pathname, "/v26.0/act_123/targetingsearch");
    assert.equal(u.searchParams.get("q"), "Construcción");
    assert.equal(u.searchParams.get("locale"), "es_ES");
    assert.equal(u.searchParams.get("limit"), "20");
    assert.equal(
      new Headers(init?.headers).get("authorization"),
      "Bearer fixture-token",
    );
    assert.equal(init?.method, "GET");
    assert(!u.searchParams.has("access_token"));
    if (!u.searchParams.has("type")) return Response.json({ data: [] });
    assert.equal(u.searchParams.get("type"), "adinterest");
    assert(!u.searchParams.has("whitelisted_types"));
    if (u.searchParams.get("after") === "interest-page-2")
      return Response.json({ data: [{ id: "102", name: "Ingeniería civil" }] });
    return Response.json({
      data: [
        {
          id: "101",
          name: "Construcción",
          path: ["Intereses", "Construcción"],
        },
      ],
      paging: {
        cursors: { after: "interest-page-2" },
        next: "https://untrusted.invalid/never-follow",
      },
    });
  };
  try {
    const reader = new MetaReader("fixture-token", "API", "v26.0", undefined, {
      beforeRead: async () => {
        reads++;
      },
      limited: async () => {},
    });
    const found = await reader.campaignDirectory("123", "detailed", {
      query: "Construcción",
      country: "PE",
    });
    assert.equal(calls.length, 2);
    assert.deepEqual(found.data, [
      {
        id: "101",
        name: "Construcción",
        path: ["Intereses", "Construcción"],
        type: "interests",
      },
    ]);
    assert.equal(found.after, "studio-interest:interest-page-2");
    const next = await reader.campaignDirectory("123", "detailed", {
      query: "Construcción",
      country: "PE",
      after: found.after,
    });
    assert.deepEqual(next.data, [
      { id: "102", name: "Ingeniería civil", type: "interests" },
    ]);
    assert.equal(next.after, undefined);
    assert.equal(calls.length, 3);
    assert.equal(reads, 3);
  } finally {
    globalThis.fetch = original;
  }
});

test("Detailed searches retain other supported fields and never retry authorization failures or category browsing", async () => {
  const original = globalThis.fetch;
  let calls = 0,
    mode = "supported";
  globalThis.fetch = async () => {
    calls++;
    if (mode === "denied")
      return Response.json(
        {
          error: {
            code: 200,
            type: "OAuthException",
            message: "Permission denied",
          },
        },
        { status: 400 },
      );
    if (mode === "supported")
      return Response.json({
        data: [{ id: "202", name: "Ingeniería", type: "education_majors" }],
      });
    return Response.json({ data: [] });
  };
  try {
    const reader = new MetaReader("fixture-token", "API", "v26.0");
    const found = await reader.campaignDirectory("123", "detailed", {
      query: "Ingeniería",
      country: "PE",
    });
    assert.equal(found.data[0].type, "education_majors");
    assert.equal(calls, 1);
    mode = "browse";
    await reader.campaignDirectory("123", "detailed", {
      browse: "demographics",
    });
    assert.equal(calls, 2);
    mode = "denied";
    await assert.rejects(
      reader.campaignDirectory("123", "detailed", {
        query: "Construcción",
        country: "PE",
      }),
      /Permission denied/,
    );
    assert.equal(calls, 3);
    await assert.rejects(
      reader.campaignDirectory("123", "detailed", {
        query: "Construcción",
        after: "studio-interest:",
        country: "PE",
      }),
      /Cursor no válido/,
    );
    assert.equal(calls, 3);
  } finally {
    globalThis.fetch = original;
  }
});

test("Empty searches stop after one fallback and skip unusable deprecated rows", async () => {
  const original = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async (input) => {
    calls++;
    const u = new URL(String(input));
    return Response.json({
      data: u.searchParams.has("type")
        ? []
        : [{ id: "999", name: "Retired", type: "politics" }],
    });
  };
  try {
    const reader = new MetaReader("fixture-token", "API", "v26.0");
    assert.deepEqual(
      (
        await reader.campaignDirectory("123", "detailed", {
          query: "Forestal",
          country: "PE",
        })
      ).data,
      [],
    );
    assert.equal(calls, 2);
  } finally {
    globalThis.fetch = original;
  }
});

test("All nested category options survive multiple local chunks and the next Meta page", async () => {
  const {
    detailedTargetingFields,
    detailedMetaRows,
    detailedGroups,
    detailedSelectionSchema,
  } = await import("../lib/creative-studio/detailed-targeting");
  const old = globalThis.fetch;
  const first = detailedTargetingFields.flatMap((type, field) =>
    Array.from({ length: 12 }, (_, i) => ({
      id:
        type === "college_years"
          ? String(2000 + i)
          : type.endsWith("statuses")
            ? String(i + 1)
            : String(100000 + field * 100 + i),
      name: `${type} ${i}`,
      type,
    })),
  );
  const forest = {
    id: "1",
    name: "Intereses y datos demográficos",
    children: [{ name: "Rama", children: first }],
  };
  assert.equal(detailedMetaRows(forest).length, first.length + 1);
  let deep: unknown = { id: "321", name: "Opción profunda", type: "interests" };
  for (let i = 0; i < 12; i++) deep = { children: [deep] };
  assert.equal(detailedMetaRows(deep)[0].id, "321");

  assert.deepEqual(
    detailedMetaRows({
      id: "201",
      name: "Real",
      type: "interests",
      path: [{ id: "999", name: "Breadcrumb" }],
      children: [{ id: "202", name: "Child" }],
    }).map((row) => row.id),
    ["201", "202"],
  );

  let reads = 0;
  globalThis.fetch = async (input) => {
    reads++;
    const u = new URL(String(input));
    assert.equal(u.searchParams.get("class"), "demographics");
    assert.equal(u.searchParams.get("type"), "adTargetingCategory");
    if (u.searchParams.get("after") === "meta-next")
      return Response.json({
        data: [{ id: "900001", name: "Última opción", type: "interests" }],
      });
    assert(!u.searchParams.has("after"));
    return Response.json({
      data: forest,
      paging: {
        cursors: { after: "meta-next" },
        next: "https://ignored.invalid/path",
      },
    });
  };
  try {
    const reader = new MetaReader("fixture-token", "API", "v26.0");
    const rows: Record<string, unknown>[] = [];
    let after: string | undefined;
    do {
      const page = await reader.campaignDirectory("123", "detailed", {
        browse: "demographics",
        country: "PE",
        after,
      });
      assert(page.data.length <= 50);
      rows.push(...page.data);
      after = page.after;
      assert(reads < 10);
    } while (after);
    assert.deepEqual(
      rows.map((r) => r.id),
      [...first.map((r) => r.id), "900001"],
    );
    assert.equal(reads, Math.ceil(first.length / 50) + 1);
    for (const row of rows)
      assert(
        detailedSelectionSchema.safeParse({
          id: row.id,
          name: row.name,
          field: row.type,
        }).success,
      );
    const groups = detailedGroups(undefined, [
      { id: "6", name: "Estudios de Meta", field: "education_statuses" },
      { id: "3", name: "Estado de Meta", field: "relationship_statuses" },
      { id: "2024", name: "Año de Meta", field: "college_years" },
      { id: "123456", name: "Ingresos de Meta", field: "income" },
    ]);
    assert.deepEqual(groups.flexible_spec, [
      {
        education_statuses: [6],
        relationship_statuses: [3],
        college_years: [2024],
        income: [{ id: "123456", name: "Ingresos de Meta" }],
      },
    ]);
    const oldMaster = process.env.AI_MASTER_KEY;
    try {
      process.env.AI_MASTER_KEY = Buffer.alloc(32, 7).toString("base64");
      const { encryptKey } = await import("../lib/crypto");
      const { verifyManualAudienceSelections } =
        await import("../lib/creative-studio/campaign-audience-selection");
      const { campaignConfigSchema, audienceTargeting } =
        await import("../lib/creative-studio/campaign-policy");
      const selected = detailedTargetingFields.map((field) =>
        rows.find((row) => row.type === field)!,
      );
      const account = {
        id: "123",
        connectionId: "fixture-connection",
        connection: { revision: 4 },
      };
      const actor = { id: "fixture-actor", role: "OWNER" };
      const proof = encryptKey(
        JSON.stringify({
          v: 1,
          actorId: actor.id,
          accountId: account.id,
          connectionId: account.connectionId,
          revision: 4,
          country: "PE",
          kind: "detailed",
          expiresAt: Date.now() + 60000,
          items: selected.map((row) => ({
            id: row.id,
            name: row.name,
            field: row.type,
          })),
        }),
        "studio:audience-selection:v1",
      );
      const config = campaignConfigSchema.parse({
        accountId: account.id,
        pageId: "2",
        country: "PE",
        dailyBudget: 10,
        body: "Información",
        headline: "Curso",
        audiences: [selected.slice(0, 20), selected.slice(20)]
          .filter((rows) => rows.length)
          .map((rows, index) => ({
            name: "Tipos de Meta " + index,
            detailedTargeting: rows.map((row) => ({
              id: row.id,
              name: "Nombre alterado",
              field: row.type,
            })),
            selectionProofs: [proof],
          })),
      });
      config.audiences = verifyManualAudienceSelections(actor, account, config);
      for (const [index, row] of selected.entries()) {
        const payload = audienceTargeting(config, Math.floor(index / 20))
          .flexible_spec![0];
        const values = payload[String(row.type)];
        assert(values.length === 1);
        if (
          [
            "education_statuses",
            "college_years",
            "relationship_statuses",
          ].includes(String(row.type))
        )
          assert.deepEqual(values, [Number(row.id)]);
        else assert.deepEqual(values, [{ id: row.id, name: row.name }]);
      }
    } finally {
      if (oldMaster === undefined) delete process.env.AI_MASTER_KEY;
      else process.env.AI_MASTER_KEY = oldMaster;
    }
    assert(
      !detailedSelectionSchema.safeParse({
        id: "9999999999999999999999",
        name: "Invalid",
        field: "education_statuses",
      }).success,
    );
  } finally {
    globalThis.fetch = old;
  }
});

test("Large locale/custom audience lists remain pageable, and changing a local cursor's search is rejected", async () => {
  const old = globalThis.fetch;
  const data = Array.from({ length: 123 }, (_, i) => ({
    id: String(i + 1),
    name: `Option ${i + 1}`,
  }));
  globalThis.fetch = async () => Response.json({ data });
  try {
    const reader = new MetaReader("fixture-token", "API", "v26.0");
    for (const kind of [
      "locales",
      "custom_audiences",
      "interests",
      "cities",
      "regions",
    ] as const) {
      let after: string | undefined;
      const rows: Record<string, unknown>[] = [];
      do {
        const page = await reader.campaignDirectory("123", kind, {
          query: "consulta",
          country: "PE",
          after,
        });
        assert(page.data.length <= 50);
        rows.push(...page.data);
        after = page.after;
      } while (after);
      assert.deepEqual(
        rows.map((r) => r.id),
        data.map((r) => r.id),
      );
    }
    const first = await reader.campaignDirectory("123", "locales", {
      query: "español",
      country: "PE",
    });
    assert(first.after);
    await assert.rejects(
      reader.campaignDirectory("123", "locales", {
        query: "inglés",
        country: "PE",
        after: first.after,
      }),
      /búsqueda cambió/,
    );
    await assert.rejects(
      reader.campaignDirectory("999", "locales", {
        query: "español",
        country: "PE",
        after: first.after,
      }),
      /búsqueda cambió/,
    );
  } finally {
    globalThis.fetch = old;
  }
});

test("Fallback interests retain every oversized page, and changed/repeated pages never claim completion", async () => {
  const old = globalThis.fetch;
  let changed = false,
    repeat = false;
  globalThis.fetch = async (input) => {
    const u = new URL(String(input));
    if (!u.searchParams.has("type")) return Response.json({ data: [] });
    const items = Array.from({ length: 105 }, (_, i) => ({
      id: String(i + 1),
      name: `Interés ${i + 1}`,
    }));
    if (changed) items.reverse();
    return Response.json({
      data: items,
      ...(repeat
        ? {
            paging: {
              cursors: { after: u.searchParams.get("after") },
              next: "https://ignored.invalid",
            },
          }
        : {}),
    });
  };
  try {
    const reader = new MetaReader("fixture-token", "API", "v26.0");
    const first = await reader.campaignDirectory("123", "detailed", {
      query: "Construcción",
      country: "PE",
    });
    assert.equal(first.data.length, 50);
    const second = await reader.campaignDirectory("123", "detailed", {
      query: "Construcción",
      country: "PE",
      after: first.after,
    });
    const last = await reader.campaignDirectory("123", "detailed", {
      query: "Construcción",
      country: "PE",
      after: second.after,
    });
    assert.equal(last.data.length, 5);
    assert.equal(last.after, undefined);
    assert.equal(
      new Set([...first.data, ...second.data, ...last.data].map((r) => r.id))
        .size,
      105,
    );
    changed = true;
    await assert.rejects(
      reader.campaignDirectory("123", "detailed", {
        query: "Construcción",
        country: "PE",
        after: first.after,
      }),
      /opciones de Meta cambiaron/,
    );
    repeat = true;
    // A short response with a repeated Meta cursor cannot produce an endless More button.
    globalThis.fetch = async () =>
      Response.json({
        data: [{ id: "1", name: "Uno" }],
        paging: {
          cursors: { after: "repeat" },
          next: "https://ignored.invalid",
        },
      });
    await assert.rejects(
      reader.campaignDirectory("123", "interests", {
        query: "consulta",
        after: "repeat",
      }),
      /Meta repitió/,
    );
  } finally {
    globalThis.fetch = old;
  }
});

test("Long Meta continuations remain usable when a subsequent response also needs local pagination", async () => {
  const original = globalThis.fetch;
  const next = "x".repeat(3000);
  let reads = 0;
  globalThis.fetch = async (input) => {
    reads++;
    const u = new URL(String(input));
    if (!u.searchParams.has("after"))
      return Response.json({
        data: [{ id: "999", name: "Primero" }],
        paging: { cursors: { after: next }, next: "https://ignored.invalid" },
      });
    assert.equal(u.searchParams.get("after"), next);
    return Response.json({
      data: Array.from({ length: 123 }, (_, i) => ({
        id: String(i + 1),
        name: `Idioma ${i + 1}`,
      })),
    });
  };
  try {
    const reader = new MetaReader("fixture-token", "API", "v26.0");
    const rows: Record<string, unknown>[] = [];
    let after: string | undefined;
    do {
      const page = await reader.campaignDirectory("123", "locales", {
        query: "idioma",
        country: "PE",
        after,
      });
      rows.push(...page.data);
      after = page.after;
      assert(!after || after.length <= 6000);
      assert(reads < 10);
    } while (after);
    assert.equal(rows.length, 124);
    assert.equal(new Set(rows.map((row) => row.id)).size, 124);
    assert.equal(reads, 4);
  } finally {
    globalThis.fetch = original;
  }
});

test("Explicit interest/behavior categories classify untyped children from the requested namespace, never their names", async () => {
  const original = globalThis.fetch;
  globalThis.fetch = async () =>
    Response.json({
      data: [
        {
          id: "101",
          name: "Categoría",
          children: [
            { id: "102", name: "Opción" },
            { id: "103", name: "No compatible", type: "politics" },
          ],
        },
      ],
    });
  try {
    const reader = new MetaReader("fixture-token", "API", "v26.0");
    for (const browse of ["interests", "behaviors"] as const) {
      const page = await reader.campaignDirectory("123", "detailed", {
        browse,
        country: "PE",
      });
      assert.deepEqual(
        page.data.map((row) => [row.id, row.type]),
        [
          ["101", browse],
          ["102", browse],
        ],
      );
    }
    const demographics = await reader.campaignDirectory("123", "detailed", {
      browse: "demographics",
      country: "PE",
    });
    assert.equal(demographics.data.length, 0);
  } finally {
    globalThis.fetch = original;
  }
});

test("Targeting offset/next-only pagination is rebuilt on the authorized endpoint, never followed as a URL", async () => {
  const original = globalThis.fetch;
  let reads = 0,
    mode = "offset";
  globalThis.fetch = async (input, init) => {
    reads++;
    const u = new URL(String(input));
    assert.equal(u.hostname, "graph.facebook.com");
    assert.equal(u.pathname, "/v26.0/act_123/targetingsearch");
    assert.equal(init?.method, "GET");
    if (mode === "missing")
      return Response.json({
        data: [],
        paging: { next: "https://untrusted.invalid/no-continuation" },
      });
    if (mode === "after") {
      if (u.searchParams.get("after") === "last")
        return Response.json({ data: [{ id: "3", name: "Último" }] });
      return Response.json({
        data: [{ id: "2", name: "Segundo" }],
        paging: {
          next: "https://untrusted.invalid/not-our-account?after=last&access_token=never-copy",
        },
      });
    }
    assert(!u.searchParams.has("after"));
    if (u.searchParams.get("offset") === "20")
      return Response.json({ data: [{ id: "2", name: "Segundo" }] });
    return Response.json({
      data: [{ id: "1", name: "Primero" }],
      paging: {
        next: "https://untrusted.invalid/not-our-account?offset=20&type=forged&access_token=never-copy",
      },
    });
  };
  try {
    const reader = new MetaReader("fixture-token", "API", "v26.0");
    const first = await reader.campaignDirectory("123", "interests", {
      query: "consulta",
      country: "PE",
    });
    assert.equal(first.after, "studio-offset:20");
    const last = await reader.campaignDirectory("123", "interests", {
      query: "consulta",
      country: "PE",
      after: first.after,
    });
    assert.equal(last.data[0].id, "2");
    assert.equal(last.after, undefined);
    mode = "after";
    const next = await reader.campaignDirectory("123", "interests", {
      query: "consulta",
      country: "PE",
    });
    assert.equal(next.after, "last");
    assert.equal(
      (
        await reader.campaignDirectory("123", "interests", {
          query: "consulta",
          country: "PE",
          after: next.after,
        })
      ).data[0].id,
      "3",
    );
    mode = "missing";
    await assert.rejects(
      reader.campaignDirectory("123", "interests", {
        query: "consulta",
        country: "PE",
      }),
      /continuación utilizable/,
    );
    assert.equal(reads, 5);
  } finally {
    globalThis.fetch = original;
  }
});
