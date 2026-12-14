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
