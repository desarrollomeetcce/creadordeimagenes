import test from "node:test";
import assert from "node:assert/strict";
import { pagePublishingIssue } from "../lib/social-publishing/page-access";
import { readPublicationPageCatalog } from "../lib/social-publishing/page-catalog";
const page = (id: string, task = "PROFILE_PLUS_CREATE_CONTENT") => ({
  id,
  name: `Page ${id}`,
  tasks: [task],
  access_token: "synthetic-secret",
});
test("legacy and new-page-experience content/admin tasks authorize publication", () => {
  for (const task of [
    "CREATE_CONTENT",
    "MANAGE",
    "PROFILE_PLUS_CREATE_CONTENT",
    "PROFILE_PLUS_FULL_CONTROL",
    "PROFILE_PLUS_MANAGE",
  ])
    assert.equal(pagePublishingIssue(page("123", task)), null, task);
});
test("advertising, messaging, creative management and unknown capabilities do not authorize publication", () => {
  for (const task of [
    "ADVERTISE",
    "PROFILE_PLUS_ADVERTISE",
    "MESSAGING",
    "PROFILE_PLUS_CREATIVE_MANAGEMENT",
    "PROFILE_PLUS_FACEBOOK_ACCESS",
    "FUTURE_UNKNOWN",
  ])
    assert.equal(
      pagePublishingIssue(page("123", task)),
      "CONTENT_PERMISSION",
      task,
    );
  assert.equal(
    pagePublishingIssue({ tasks: null, access_token: "token" }),
    "CONTENT_PERMISSION",
  );
  for (const token of [undefined, "", " ", 123])
    assert.equal(
      pagePublishingIssue({ tasks: ["MANAGE"], access_token: token }),
      "PAGE_CREDENTIAL",
    );
});
test("catalog reads beyond100 and retains excluded pages for diagnostics without granting content access", async () => {
  const calls: Record<string, unknown>[] = [];
  const result = await readPublicationPageCatalog(async (fields) => {
    calls.push(fields);
    return fields.after
      ? {
          data: [
            page("101"),
            page("102", "ADVERTISE"),
            { id: "103", name: "Missing token", tasks: ["MANAGE"] },
            page("1"),
          ],
        }
      : {
          data: Array.from({ length: 100 }, (_, i) => page(String(i + 1))),
          paging: {
            next: "untrusted-url-not-followed",
            cursors: { after: "next-cursor" },
          },
        };
  }, false);
  assert.equal(result.length, 103);
  assert.equal(calls.length, 2);
  assert.equal(calls[1].after, "next-cursor");
  assert.equal(result.filter((p) => !pagePublishingIssue(p)).length, 101);
  assert(!String(calls[0].fields).includes("instagram_business_account"));
});
test("selected page stops early while rejected selections remain rejected", async () => {
  let calls = 0;
  const result = await readPublicationPageCatalog(
    async (fields) => {
      calls++;
      assert(String(fields.fields).includes("instagram_business_account"));
      return {
        data: [page("123", "ADVERTISE")],
        paging: { next: "next", cursors: { after: "cursor" } },
      };
    },
    true,
    "123",
  );
  assert.equal(calls, 1);
  assert.equal(pagePublishingIssue(result[0]), "CONTENT_PERMISSION");
});
test("invalid catalogs and cursor cycles fail instead of claiming completeness", async () => {
  await assert.rejects(
    readPublicationPageCatalog(async () => ({ data: null }), false),
    /listado válido/,
  );
  await assert.rejects(
    readPublicationPageCatalog(
      async () => ({
        data: [],
        paging: { next: "next", cursors: { after: "same" } },
      }),
      false,
    ),
    /cursor inválido o repetido/,
  );
  await assert.rejects(
    readPublicationPageCatalog(
      async () => ({ data: [], paging: { next: "next" } }),
      false,
    ),
    /cursor inválido o repetido/,
  );
});
test("catalog budget and provider errors stay explicit; no partial success or credential switching", async () => {
  let calls = 0;
  await assert.rejects(
    readPublicationPageCatalog(
      async () => ({
        data: [],
        paging: { next: "next", cursors: { after: String(++calls) } },
      }),
      false,
    ),
    /50 consultas/,
  );
  assert.equal(calls, 50);
  const denied = Error("AUTH");
  calls = 0;
  await assert.rejects(
    readPublicationPageCatalog(async () => {
      calls++;
      throw denied;
    }, false),
    (error) => error === denied,
  );
  assert.equal(calls, 1);
});

test("a full100 batch with cursor but no next URL continues rather than truncating", async () => {
  const cursors: unknown[] = [];
  const result = await readPublicationPageCatalog(async (fields) => {
    cursors.push(fields.after);
    return fields.after
      ? { data: Array.from({ length: 53 }, (_, i) => page(String(i + 101))) }
      : {
          data: Array.from({ length: 100 }, (_, i) => page(String(i + 1))),
          paging: { cursors: { after: "cursor-without-next" } },
        };
  }, false);
  assert.equal(result.length, 153);
  assert.deepEqual(cursors, [undefined, "cursor-without-next"]);
});
test("an exactly-full final batch probes its cursor once and stops on an empty response", async () => {
  let calls = 0;
  const result = await readPublicationPageCatalog(async (fields) => {
    calls++;
    return fields.after
      ? { data: [] }
      : {
          data: Array.from({ length: 100 }, (_, i) => page(String(i + 1))),
          paging: { cursors: { after: "final" } },
        };
  }, false);
  assert.equal(result.length, 100);
  assert.equal(calls, 2);
});

test("publishing asks for500 and continues when Meta returns a full500 batch without next", async () => {
  const calls: Record<string, unknown>[] = [];
  const result = await readPublicationPageCatalog(async (fields) => {
    calls.push(fields);
    assert.equal(fields.limit, 500);
    return fields.after
      ? { data: [page("501")] }
      : {
          data: Array.from({ length: 500 }, (_, i) => page(String(i + 1))),
          paging: { cursors: { after: "after500" } },
        };
  }, false);
  assert.equal(result.length, 501);
  assert.equal(calls.length, 2);
  assert.equal(calls[1].after, "after500");
});
test("publishing catalogs over5000 fail explicitly rather than creating an unusable cache", async () => {
  let calls = 0;
  await assert.rejects(
    readPublicationPageCatalog(async () => {
      const base = calls++ * 500;
      return {
        data: Array.from({ length: 500 }, (_, i) => page(String(base + i + 1))),
        paging: { next: true, cursors: { after: String(calls) } },
      };
    }, false),
    /supera 5000/,
  );
  assert.equal(calls, 11);
});
