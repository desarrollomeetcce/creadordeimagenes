import test from "node:test";
import assert from "node:assert/strict";
import { discoverCampaignPages } from "../lib/creative-studio/pages";
import { MetaGraphError } from "../lib/meta-ads/graph-error";

test("campaign pages merge all directories even when promote_pages is nonempty", async () => {
  const calls: string[] = [];
  const r = await discoverCampaignPages(async (edge) => {
    calls.push(edge);
    if (edge === "promote_pages")
      return {
        data: [
          { id: "1", name: "Primary", picture: { data: { url: "primary" } } },
        ],
      };
    if (edge === "pages")
      return {
        data: [
          { id: "2", name: "Administered" },
          { id: "1", name: "Duplicate", whatsapp_number: "+51999999999" },
        ],
      };
    return { data: [{ id: "3", name: "Assigned" }] };
  });
  assert.deepEqual(calls, ["promote_pages", "pages", "assigned_pages"]);
  assert.deepEqual(
    r.data.map((p) => p.id),
    ["1", "2", "3"],
  );
  assert.equal(r.data[0].name, "Primary");
  assert.equal(r.data[0].whatsapp_number, "+51999999999");
  assert.equal(r.paging, undefined);
});

test("campaign pages continue beyond four batches and never follow provider next URLs", async () => {
  const calls: { edge: string; after?: string }[] = [];
  const r = await discoverCampaignPages(async (edge, after) => {
    calls.push({ edge, after });
    if (edge !== "promote_pages") return { data: [] };
    const batch = Number(after ?? "0");
    return {
      data: Array.from({ length: 100 }, (_, i) => ({
        id: String(1000 + batch * 100 + i),
        name: "Page",
      })),
      ...(batch < 4
        ? {
            paging: {
              next: "https://untrusted.invalid/not-followed",
              cursors: { after: String(batch + 1) },
            },
          }
        : {}),
    };
  });
  assert.equal(r.data.length, 500);
  assert.equal(r.data.at(-1).id, "1499");
  assert.deepEqual(
    calls.filter((c) => c.edge === "promote_pages").map((c) => c.after),
    [undefined, "1", "2", "3", "4"],
  );
  assert.equal(calls.length, 7);
  assert.equal(r.paging, undefined);
});

test("system assigned pages are included despite an incompatible user directory", async () => {
  const r = await discoverCampaignPages(async (edge) => {
    if (edge === "pages")
      throw Object.assign(Error("unsupported directory"), { status: 403 });
    return { data: [{ id: edge === "promote_pages" ? "1" : "2", name: edge }] };
  });
  assert.deepEqual(
    r.data.map((p) => p.id),
    ["1", "2"],
  );
});

test("unavailable optional directories retain successful pages and report partial coverage", async () => {
  const r = await discoverCampaignPages(async (edge) => {
    if (edge === "pages")
      throw Object.assign(Error("connection unavailable"), { status: 503 });
    return { data: edge === "promote_pages" ? [{ id: "1" }] : [] };
  });
  assert.equal(r.data.length, 1);
  assert.equal(r.paging?.next, true);
});

test("repeated cursors and the shared read budget never claim complete coverage", async () => {
  let calls = 0;
  const repeated = await discoverCampaignPages(async (edge) => {
    calls++;
    return edge === "promote_pages"
      ? {
          data: [{ id: "1" }],
          paging: { next: true, cursors: { after: "same" } },
        }
      : { data: [] };
  });
  assert.equal(calls, 4);
  assert.equal(repeated.data.length, 1);
  assert.equal(repeated.paging?.next, true);
  calls = 0;
  const bounded = await discoverCampaignPages(async () => {
    calls++;
    return {
      data: [{ id: String(calls) }],
      paging: { next: true, cursors: { after: String(calls) } },
    };
  });
  assert.equal(calls, 50);
  assert.equal(bounded.data.length, 50);
  assert.equal(bounded.paging?.next, true);
});

test("quota and expired credential errors stop reads instead of trying other sources", async () => {
  for (const code of [4, 190]) {
    let calls = 0;
    const error = new MetaGraphError(
      400,
      { error: { code, message: "Synthetic rejection" } },
      "synthetic",
      { version: "v26.0", endpoint: "me/accounts", fields: "id,name" },
    );
    await assert.rejects(() =>
      discoverCampaignPages(async (edge) => {
        calls++;
        if (edge === "promote_pages") return { data: [{ id: "1" }] };
        throw error;
      }),
    );
    assert.equal(calls, 2);
  }
});

test("empty successful directories stay empty and denied directories keep their explanation", async () => {
  assert.deepEqual(
    (await discoverCampaignPages(async () => ({ data: [] }))).data,
    [],
  );
  const denied = Object.assign(Error("No access"), { status: 403 });
  await assert.rejects(
    () =>
      discoverCampaignPages(async () => {
        throw denied;
      }),
    (e) => e === denied,
  );
});

test("invalid IDs are ignored and malformed data does not masquerade as a full directory", async () => {
  const r = await discoverCampaignPages(async (edge) => {
    if (edge === "pages") return { data: "not-an-array" };
    return {
      data: edge === "promote_pages" ? [{ id: "1" }, { id: "../private" }] : [],
    };
  });
  assert.deepEqual(
    r.data.map((p) => p.id),
    ["1"],
  );
  assert.equal(r.paging?.next, true);
});

test("preparation stops on fresh evidence for the selected page instead of reading every directory", async () => {
  let calls = 0;
  const result = await discoverCampaignPages(async () => {
    calls++;
    return {
      data: [{ id: "321" }],
      paging: { next: true, cursors: { after: "unneeded" } },
    };
  }, "321");
  assert.equal(calls, 1);
  assert(result.data.some((p) => p.id === "321"));
});
test("selected-page verification searches later sources and never substitutes cached authorization", async () => {
  const calls: string[] = [];
  const result = await discoverCampaignPages(async (edge) => {
    calls.push(edge);
    return { data: [{ id: edge === "pages" ? "321" : "1" }] };
  }, "321");
  assert.deepEqual(calls, ["promote_pages", "pages"]);
  assert(result.data.some((p) => p.id === "321"));
  const absent = await discoverCampaignPages(async () => ({ data: [] }), "321");
  assert.equal(absent.data.length, 0);
});
test("metadata rejection is tried once per source, retaining cursors and all pages", async () => {
  const calls: { edge: string; after?: string; fields?: string }[] = [];
  const { campaignPageMetadataReader } =
    await import("../lib/creative-studio/pages");
  const read = campaignPageMetadataReader(async (edge, after, fields) => {
    calls.push({ edge, after, fields });
    if (fields)
      throw new MetaGraphError(
        400,
        { error: { code: 100, message: "Unsupported field" } },
        "synthetic",
        { version: "v26.0", endpoint: edge, fields },
      );
    if (edge !== "promote_pages") return { data: [] };
    const i = Number(after ?? 0);
    return {
      data: [{ id: String(i + 1) }],
      ...(i < 4
        ? { paging: { next: true, cursors: { after: String(i + 1) } } }
        : {}),
    };
  });
  const result = await discoverCampaignPages(read);
  assert.equal(result.data.length, 5);
  assert.equal(
    calls.filter((c) => c.edge === "promote_pages" && !!c.fields).length,
    1,
  );
  assert.deepEqual(
    calls
      .filter((c) => c.edge === "promote_pages" && !c.fields)
      .map((c) => c.after),
    [undefined, "1", "2", "3", "4"],
  );
});
test("metadata fallback never retries quota, expired tokens or transport errors", async () => {
  const { campaignPageMetadataReader } =
    await import("../lib/creative-studio/pages");
  for (const code of [4, 190]) {
    let calls = 0;
    const error = new MetaGraphError(
      400,
      { error: { code, message: "Synthetic failure" } },
      "synthetic",
      { version: "v26.0", endpoint: "pages", fields: "id,name" },
    );
    const read = campaignPageMetadataReader(async () => {
      calls++;
      throw error;
    });
    await assert.rejects(
      () => read("pages"),
      (e) => e === error,
    );
    assert.equal(calls, 1);
  }
});
test("the metadata fallback is included in the global50 provider request budget", async () => {
  const { campaignPageMetadataReader } =
    await import("../lib/creative-studio/pages");
  let calls = 0;
  const result = await discoverCampaignPages(
    campaignPageMetadataReader(async (edge, after, fields) => {
      calls++;
      if (fields)
        throw new MetaGraphError(
          400,
          { error: { code: 100, message: "Unsupported field" } },
          "synthetic",
          { version: "v26.0", endpoint: edge, fields },
        );
      return {
        data: [{ id: String(calls) }],
        paging: { next: true, cursors: { after: String(calls) } },
      };
    }),
  );
  assert.equal(calls, 50);
  assert.equal(result.paging?.next, true);
});
