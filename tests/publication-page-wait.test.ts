import test from "node:test";
import assert from "node:assert/strict";
import { publicationQuotaResponse } from "../lib/social-publishing/quota-response";
import { MetaQuotaWait } from "../lib/meta-ads/quota";
import { MetaGraphError } from "../lib/meta-ads/graph-error";
import { AppError } from "../lib/errors";
import {
  publicationPageWait,
  readPublicationWait,
  rememberPublicationWait,
} from "../lib/creative-studio/publication-page-wait";
import { joinPendingMetaRead } from "../lib/meta-ads/pending-read";
const now = Date.UTC(2026, 11, 15),
  retryAt = new Date(now + 60000).toISOString();
const auth = { id: "authorization", revision: 2, valid: true };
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
test("shared Meta quota and pacing expose structured bounded waits without credential/provider data", () => {
  for (const reason of ["quota", "pacing"] as const) {
    const wait = publicationQuotaResponse(
      new MetaQuotaWait(new Date(retryAt), reason),
      now,
    )!;
    assert.equal(wait.code, "META_PUBLICATION_WAIT");
    assert.equal(wait.reason, reason);
    assert.equal(wait.retryAt, retryAt);
    assert.equal(wait.retryAfter, 60);
  }
  const error = new MetaGraphError(
    400,
    { error: { code: 4, message: "synthetic-secret" } },
    "synthetic-secret",
    { version: "v26.0", endpoint: "me/accounts", fields: "id,name" },
  );
  error.retryAt = new Date(retryAt);
  const wait = publicationQuotaResponse(error, now)!;
  assert.equal(wait.reason, "quota");
  assert(!JSON.stringify(wait).includes("synthetic-secret"));
  assert(!JSON.stringify(wait).includes("diagnostic"));
});
test("wait deadlines are bounded and ordinary errors are never retried as Meta pauses", () => {
  assert.equal(
    publicationQuotaResponse(new MetaQuotaWait(new Date(now - 1000)), now)
      ?.retryAfter,
    1,
  );
  assert.equal(
    publicationQuotaResponse(
      new MetaQuotaWait(new Date(now + 2 * 86400000)),
      now,
    )?.retryAfter,
    86400,
  );
  assert.equal(
    publicationQuotaResponse(new AppError("App user rate limit", 429), now),
    null,
  );
  assert.equal(publicationQuotaResponse(new Error("transport"), now), null);
  const authError = new MetaGraphError(
    400,
    { error: { code: 190, message: "expired" } },
    "synthetic",
    { version: "v26.0", endpoint: "me/accounts", fields: "id,name" },
  );
  assert.equal(publicationQuotaResponse(authError, now), null);
});
test("only explicit valid waits may schedule a catalog retry; malformed/expired waits do not", () => {
  assert.deepEqual(
    publicationPageWait(
      { code: "META_PUBLICATION_WAIT", reason: "quota", retryAt },
      now,
    ),
    { reason: "quota", retryAt },
  );
  for (const value of [
    { status: 429, retryAt },
    { code: "META_PUBLICATION_WAIT", reason: "quota", retryAt: "bad" },
    {
      code: "META_PUBLICATION_WAIT",
      reason: "quota",
      retryAt: new Date(now - 1).toISOString(),
    },
    {
      code: "META_PUBLICATION_WAIT",
      reason: "quota",
      retryAt: new Date(now + 2 * 86400000).toISOString(),
    },
  ])
    assert.equal(publicationPageWait(value, now), null);
});
test("catalog waits survive reopening but isolate actors, authorizations and revisions without storing credentials", () => {
  const s = storage();
  rememberPublicationWait(s, "owner", auth, {
    reason: "quota",
    retryAt,
    access_token: "private",
  } as any);
  assert.equal(readPublicationWait(s, "owner", auth, now)?.retryAt, retryAt);
  assert.equal(readPublicationWait(s, "other", auth, now), null);
  assert.equal(
    readPublicationWait(s, "owner", { ...auth, revision: 3 }, now),
    null,
  );
  assert.equal(
    readPublicationWait(s, "owner", { ...auth, id: "other" }, now),
    null,
  );
  assert.equal(
    readPublicationWait(s, "owner", { ...auth, valid: false }, now),
    null,
  );
  assert.equal(readPublicationWait(s, "owner", auth, now + 60001), null);
  assert(![...s.values.values()].join("").includes("private"));
  rememberPublicationWait(s, "owner", auth, null);
  assert.equal(readPublicationWait(s, "owner", auth, now), null);
});
test("restricted or malformed session storage does not break the page picker", () => {
  const s = storage();
  s.getItem = () => "{bad";
  assert.equal(readPublicationWait(s, "owner", auth, now), null);
  s.getItem = () => {
    throw Error("blocked");
  };
  s.setItem = () => {
    throw Error("blocked");
  };
  assert.equal(readPublicationWait(s, "owner", auth, now), null);
  assert.doesNotThrow(() =>
    rememberPublicationWait(s, "owner", auth, { reason: "quota", retryAt }),
  );
});
test("overlapping redacted catalog reads coalesce by authorization revision and release on rejection", async () => {
  const pending = new Map<string, Promise<string>>();
  let reads = 0;
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const read = async () => {
    reads++;
    await gate;
    return "redacted";
  };
  const one = joinPendingMetaRead(pending, "actor/auth/revision2", read),
    two = joinPendingMetaRead(pending, "actor/auth/revision2", read),
    other = joinPendingMetaRead(pending, "actor/auth/revision3", read);
  release();
  assert.deepEqual(await Promise.all([one, two, other]), [
    "redacted",
    "redacted",
    "redacted",
  ]);
  assert.equal(reads, 2);
  assert.equal(pending.size, 0);
  const error = Error("quota");
  await assert.rejects(
    joinPendingMetaRead(pending, "actor/auth/revision2", async () => {
      throw error;
    }),
    (e) => e === error,
  );
  assert.equal(
    await joinPendingMetaRead(pending, "actor/auth/revision2", read),
    "redacted",
  );
  assert.equal(reads, 3);
});

test("a fresh shared-quota snapshot avoids catalog reads and clears old waits without clearing pacing", async () => {
  const { publicationWaitFromContext } =
    await import("../lib/creative-studio/publication-page-wait");
  const wait = { reason: "quota" as const, retryAt };
  assert.deepEqual(publicationWaitFromContext(null, retryAt, now), wait);
  assert.equal(publicationWaitFromContext(wait, null, now), null);
  assert.deepEqual(publicationWaitFromContext(wait, undefined, now), wait);
  const pacing = { ...wait, reason: "pacing" as const };
  assert.deepEqual(publicationWaitFromContext(pacing, null, now), pacing);
  assert.deepEqual(publicationWaitFromContext(wait, "invalid", now), wait);
});
