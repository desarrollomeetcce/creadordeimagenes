import test from "node:test";
import assert from "node:assert/strict";
import { readPublicationPageSources } from "../lib/social-publishing/page-sources";
import { pagePublishingIssue } from "../lib/social-publishing/page-access";
const page = (
  id: string,
  tasks = ["CREATE_CONTENT"],
  token: string | undefined = "synthetic-page-token",
) => ({ id, name: `Page ${id}`, tasks, access_token: token });
test("publishing merges administered and assigned sources using the same reader beyond100", async () => {
  const calls: string[] = [];
  const r = await readPublicationPageSources(async (source) => {
    calls.push(source);
    return {
      data:
        source === "accounts"
          ? Array.from({ length: 100 }, (_, i) => page(String(i + 1)))
          : Array.from({ length: 54 }, (_, i) => page(String(i + 100))),
    };
  }, false);
  assert.deepEqual(calls, ["accounts", "assigned_pages"]);
  assert.equal(r.pages.length, 153);
  assert(r.pages.some((p) => p.id === "153"));
  assert.equal(r.sources[1].count, 54);
  assert.equal(
    r.complete,
    false,
    "A full batch without cursor is not claimed complete",
  );
});
test("source paging stays independent and the combined catalog is deduplicated", async () => {
  const r = await readPublicationPageSources(
    async (source, fields) => ({
      data: fields.after
        ? [page(source === "accounts" ? "2" : "3")]
        : [page("1")],
      ...(!fields.after
        ? { paging: { next: true, cursors: { after: source } } }
        : {}),
    }),
    true,
  );
  assert.equal(r.pages.length, 3);
  assert.equal(r.requests, 4);
  assert.equal(r.complete, true);
});
test("one complete publishing proof is preferred without combining incomplete grants", async () => {
  const r = await readPublicationPageSources(
    async (source) => ({
      data:
        source === "accounts"
          ? [page("1", ["ADVERTISE"]), page("2", ["CREATE_CONTENT"], "")]
          : [page("1"), page("2", ["ADVERTISE"])],
    }),
    false,
  );
  assert.equal(pagePublishingIssue(r.pages[0]), null);
  assert.equal(pagePublishingIssue(r.pages[1]), "PAGE_CREDENTIAL");
});
test("optional unsupported source is explicit; quotas, authentication and transport are never swallowed", async () => {
  const unsupported = Object.assign(Error("source not supported"), {
    graphCode: 100,
    httpStatus: 400,
  });
  const r = await readPublicationPageSources(async (source) => {
    if (source === "assigned_pages") throw unsupported;
    return { data: [page("1")] };
  }, false);
  assert.equal(r.pages.length, 1);
  assert.equal(r.complete, false);
  assert.equal(r.sources[1].available, false);
  for (const error of [
    Object.assign(Error("AUTH"), { graphCode: 190, httpStatus: 400 }),
    Object.assign(Error("quota"), { graphCode: 4, httpStatus: 429 }),
    Error("transport"),
  ]) {
    await assert.rejects(
      readPublicationPageSources(async (source) => {
        if (source === "assigned_pages") throw error;
        return { data: [page("1")] };
      }, false),
      (e) => e === error,
    );
  }
});
test("fresh selected-page authorization stops early only when content and credential are both present", async () => {
  let calls = 0;
  const first = await readPublicationPageSources(
    async () => {
      calls++;
      return { data: [page("1")] };
    },
    false,
    "1",
  );
  assert.equal(calls, 1);
  assert.equal(pagePublishingIssue(first.pages[0]), null);
  calls = 0;
  const later = await readPublicationPageSources(
    async (source) => {
      calls++;
      return {
        data: [page("1", source === "accounts" ? ["ADVERTISE"] : ["MANAGE"])],
      };
    },
    false,
    "1",
  );
  assert.equal(calls, 2);
  assert.equal(pagePublishingIssue(later.pages[0]), null);
});
test("global50 budget includes every source and never silently truncates", async () => {
  let calls = 0;
  await assert.rejects(
    readPublicationPageSources(async (source, fields) => {
      calls++;
      return source === "accounts"
        ? { data: [page("1")] }
        : {
            data: [page(String(calls))],
            paging: { next: true, cursors: { after: String(calls) } },
          };
    }, false),
    /50 consultas/,
  );
  assert.equal(calls, 50);
});

test("the assigned source uses the official pages filter when rechecking a single selected page", async () => {
  let checked = false;
  await readPublicationPageSources(
    async (source, fields) => {
      if (source === "accounts") return { data: [] };
      assert.deepEqual(fields.pages, ["123"]);
      checked = true;
      return { data: [page("123")] };
    },
    false,
    "123",
  );
  assert(checked);
});

test("a full500 batch without a continuation cursor remains explicitly incomplete", async () => {
  const r = await readPublicationPageSources(
    async (source) => ({
      data:
        source === "accounts"
          ? Array.from({ length: 500 }, (_, i) => page(String(i + 1)))
          : [],
    }),
    false,
  );
  assert.equal(r.pages.length, 500);
  assert.equal(r.complete, false);
  assert.equal(r.sources[0].complete, false);
});

test("the5000-page guard applies to the combined unique catalog across sources", async () => {
  await assert.rejects(
    readPublicationPageSources(async (source, fields) => {
      const batch = Number(fields.after ?? 0),
        base = (source === "accounts" ? 0 : 4000) + batch * 500;
      return {
        data: Array.from({ length: 500 }, (_, i) => page(String(base + i + 1))),
        ...(batch < 7
          ? { paging: { next: true, cursors: { after: String(batch + 1) } } }
          : {}),
      };
    }, false),
    /supera 5000/,
  );
});
