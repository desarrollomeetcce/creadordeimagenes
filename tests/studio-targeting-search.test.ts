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
