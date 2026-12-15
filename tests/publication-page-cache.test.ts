import test from "node:test";
import assert from "node:assert/strict";
import {
  readPublicationPages,
  rememberPublicationPages,
} from "../lib/creative-studio/publication-page-cache";
const auth = { id: "app-authorization", revision: 2, valid: true };
const targets = {
  pages: [
    {
      id: "123",
      name: "Cámara México",
      instagramId: "456",
      instagramName: "camara.mx",
      access_token: "must-never-persist",
    },
  ],
  canDisableInstagramComments: true,
};
function storage() {
  const values = new Map<string, string>();
  return {
    values,
    getItem: (k: string) => values.get(k) ?? null,
    setItem: (k: string, v: string) => {
      values.set(k, v);
    },
  };
}
test("page cache restores the selected page without tokens and isolates actor and authorization revision", () => {
  const s = storage();
  rememberPublicationPages(s, "owner", auth, targets, "123");
  const cached = readPublicationPages(s, "owner", auth)!;
  assert.equal(cached.pageId, "123");
  assert.equal(cached.targets.pages[0].name, "Cámara México");
  assert(![...s.values.values()].join("").includes("must-never-persist"));
  assert(!("access_token" in cached.targets.pages[0]));
  assert.equal(readPublicationPages(s, "other", auth), null);
  assert.equal(
    readPublicationPages(s, "owner", { ...auth, revision: 3 }),
    null,
  );
  assert.equal(
    readPublicationPages(s, "owner", { ...auth, id: "another-app" }),
    null,
  );
  assert.equal(
    readPublicationPages(s, "owner", { ...auth, valid: false }),
    null,
  );
});
test("unavailable or malformed browser storage does not break page selection", () => {
  const s = storage();
  s.getItem = () => "{invalid";
  assert.equal(readPublicationPages(s, "owner", auth), null);
  s.getItem = () =>
    JSON.stringify({ targets: { pages: [{ id: "../private", name: "bad" }] } });
  assert.equal(readPublicationPages(s, "owner", auth), null);
  s.getItem = () => {
    throw Error("blocked");
  };
  assert.equal(readPublicationPages(s, "owner", auth), null);
  s.setItem = () => {
    throw Error("quota");
  };
  assert.doesNotThrow(() =>
    rememberPublicationPages(s, "owner", auth, targets, "123"),
  );
});
test("a selected page outside cached choices is discarded and invalid authorizations are not saved", () => {
  const s = storage();
  rememberPublicationPages(s, "owner", auth, targets, "999");
  assert.equal(readPublicationPages(s, "owner", auth)?.pageId, "");
  const empty = storage();
  rememberPublicationPages(
    empty,
    "owner",
    { ...auth, valid: false },
    targets,
    "123",
  );
  assert.equal(empty.values.size, 0);
});
test("diagnostics cache strips credentials, retains reasons, and invalidates old filtered catalogs", () => {
  const s = storage();
  s.setItem(
    `studio-publication-pages:v3:owner:${auth.id}:${auth.revision}`,
    JSON.stringify({ targets, pageId: "123" }),
  );
  assert.equal(readPublicationPages(s, "owner", auth), null);
  rememberPublicationPages(
    s,
    "owner",
    auth,
    {
      ...targets,
      applicationId: "789",
      inspectedPageCount: 3,
      unavailablePages: [
        {
          id: "901",
          name: "Advertising only",
          reason: "CONTENT_PERMISSION",
          access_token: "private-page-token",
        },
        { id: "902", name: "Missing credential", reason: "PAGE_CREDENTIAL" },
        { id: "bad-id", name: "Bad", reason: "CONTENT_PERMISSION" },
      ] as any,
    },
    "123",
  );
  const restored = readPublicationPages(s, "owner", auth)!;
  assert.equal(restored.targets.applicationId, "789");
  assert.equal(restored.targets.inspectedPageCount, 3);
  assert.deepEqual(restored.targets.unavailablePages, [
    { id: "901", name: "Advertising only", reason: "CONTENT_PERMISSION" },
    { id: "902", name: "Missing credential", reason: "PAGE_CREDENTIAL" },
  ]);
  assert(!JSON.stringify(restored).includes("private-page-token"));
  assert(
    !s
      .getItem(`studio-publication-pages:v4:owner:${auth.id}:${auth.revision}`)!
      .includes("private-page-token"),
  );
});

test("v4 cache retains only public source coverage and invalidates the former100-page snapshot", () => {
  const s = storage();
  s.setItem(
    `studio-publication-pages:v3:owner:${auth.id}:${auth.revision}`,
    JSON.stringify({ targets, pageId: "123" }),
  );
  assert.equal(readPublicationPages(s, "owner", auth), null);
  rememberPublicationPages(
    s,
    "owner",
    auth,
    {
      ...targets,
      catalogueComplete: false,
      sourceStatus: [
        {
          source: "accounts",
          count: 153,
          complete: true,
          available: true,
          access_token: "source-secret",
        },
        {
          source: "assigned_pages",
          count: 0,
          complete: false,
          available: false,
        },
      ],
    } as any,
    "123",
  );
  const cached = readPublicationPages(s, "owner", auth)!;
  assert.equal(cached.targets.catalogueComplete, false);
  assert.equal(cached.targets.sourceStatus?.[0].count, 153);
  assert(!JSON.stringify(cached).includes("source-secret"));
  assert(
    !s
      .getItem(`studio-publication-pages:v4:owner:${auth.id}:${auth.revision}`)!
      .includes("source-secret"),
  );
});
