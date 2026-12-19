import test from "node:test";
import assert from "node:assert/strict";
import {
  AudienceLookupReads,
  AudienceLookupError,
  audienceLookupError,
} from "../lib/creative-studio/audience-lookup";
import { MetaGraphError } from "../lib/meta-ads/graph-error";
import { AppError } from "../lib/errors";
import { StudioRequestError } from "../lib/creative-studio/campaign-validation";
const denied = () =>
  new MetaGraphError(
    401,
    {
      error: {
        code: 190,
        error_subcode: 452,
        message:
          "You cannot access the app till you log in to www.facebook.com and follow the instructions given. Bearer secret-fixture-token",
      },
    },
    "secret-fixture-token",
    {
      version: "v26.0",
      endpoint: "act_123/targetingsearch",
      fields: "id,name",
      method: "GET",
    },
  );
test("targeting auth diagnostics distinguish Facebook review from expiration and quota without exposing credentials", () => {
  const e = audienceLookupError(denied()) as AudienceLookupError;
  assert.equal(e.status, 409);
  assert.equal(e.issue.action, "FACEBOOK_CHECK");
  assert(e.message.includes("190/452"));
  assert(!e.message.includes("secret-fixture"));
  const payload = new StudioRequestError(e.message, undefined, e.issue);
  assert.equal(payload.lookupIssue?.kind, "AUTH");
  assert.deepEqual(payload.fields, []);
  const expired = audienceLookupError(
    new MetaGraphError(
      400,
      { error: { code: 190, error_subcode: 463, message: "Expired token" } },
      "fixture",
      { version: "v26.0", endpoint: "search", fields: "id" },
    ),
  ) as AudienceLookupError;
  assert.equal(expired.issue.action, "RECONNECT");
  const deadline = new Date(Date.now() + 90000),
    quota = Object.assign(new AppError("quota", 429), { retryAt: deadline });
  const q = audienceLookupError(quota) as AudienceLookupError;
  assert.equal(q.issue.kind, "RATE_LIMIT");
  assert.equal(q.issue.action, "WAIT");
  assert.equal(q.issue.retryAt, deadline.toISOString());
  const permission = new AppError("Not allowed", 403);
  assert.equal(audienceLookupError(permission), permission);
  assert.equal(
    new StudioRequestError("bad", undefined, {
      kind: "AUTH",
      action: "WAIT",
      message: "wrong",
      retryAt: null,
    }).lookupIssue,
    null,
  );
});
test("targeting coalesces only identical in-flight reads and retries fresh reads after success", async () => {
  const reads = new AudienceLookupReads<number>();
  let count = 0,
    release!: () => void;
  const wait = new Promise<void>((r) => {
    release = r;
  });
  const work = async () => {
    count++;
    await wait;
    return 7;
  };
  const first = reads.run("actor-account-credential", "query", work);
  const second = reads.run("actor-account-credential", "query", work);
  const other = reads.run(
    "other-actor-account-credential",
    "query",
    async () => {
      count++;
      return 8;
    },
  );
  await Promise.resolve();
  assert.equal(count, 2);
  release();
  assert.deepEqual(await Promise.all([first, second, other]), [7, 7, 8]);
  assert.equal(
    await reads.run("actor-account-credential", "query", async () => {
      count++;
      return 9;
    }),
    9,
  );
  assert.equal(count, 3);
});
test("an explicit authorization retry reaches Meta again without a stale rejected-session cache", async () => {
  const reads = new AudienceLookupReads<number>();
  let calls = 0;
  await assert.rejects(
    reads.run("credential-v1", "query", async () => {
      calls++;
      throw denied();
    }),
    AudienceLookupError,
  );
  assert.equal(
    await reads.run("credential-v1", "query", async () => {
      calls++;
      return 4;
    }),
    4,
  );
  assert.equal(calls, 2);
  assert.equal(await reads.run("credential-v2", "query", async () => 5), 5);
});
test("quota waits remain bounded by provider policy, never become an authentication fence", async () => {
  const reads = new AudienceLookupReads<number>();
  let calls = 0;
  await assert.rejects(
    reads.run("scope", "query", async () => {
      calls++;
      throw new AppError("wait", 429);
    }),
    AudienceLookupError,
  );
  assert.equal(
    await reads.run("scope", "query", async () => {
      calls++;
      return 1;
    }),
    1,
  );
  assert.equal(calls, 2);
});
test("targeting authorization errors do not trigger optional-endpoint fallback", async () => {
  const { MetaReader } = await import("../lib/meta-ads/provider");
  const fetch = globalThis.fetch;
  let requests = 0,
    reads = 0;
  globalThis.fetch = async () => {
    requests++;
    return Response.json(
      {
        error: { code: 190, error_subcode: 452, message: "Log in to Facebook" },
      },
      { status: 401 },
    );
  };
  try {
    const reader = new MetaReader("fixture", "API", "v26.0", undefined, {
      beforeRead: async () => {
        reads++;
      },
      limited: async () => {},
    });
    await assert.rejects(
      reader.campaignDirectory("123", "detailed", {
        query: "Comercio exterior",
        country: "CO",
      }),
      (e) => e instanceof MetaGraphError && e.diagnostic.subcode === 452,
    );
    assert.equal(requests, 1);
    assert.equal(reads, 1);
  } finally {
    globalThis.fetch = fetch;
  }
});
test("targeting's minute window expires independently, while ordinary rate limits retain fifteen minutes", async () => {
  const { db } = await import("../lib/db"),
    { rateLimit } = await import("../lib/auth");
  const original = db.$transaction;
  const rows = new Map<string, any>();
  const tx: any = {
    $executeRaw: async () => 0,
    rateLimit: {
      findUnique: async ({ where }: any) => rows.get(where.key),
      upsert: async ({ where, create, update }: any) => {
        const old = rows.get(where.key);
        const row = old
          ? {
              ...old,
              ...update,
              count:
                typeof update.count === "number"
                  ? update.count
                  : old.count + update.count.increment,
            }
          : create;
        rows.set(where.key, row);
        return row;
      },
    },
  };
  (db as any).$transaction = async (cb: any) => cb(tx);
  try {
    const start = Date.now();
    await rateLimit("targeting", 2, 60000);
    await rateLimit("targeting", 2, 60000);
    assert(rows.get("targeting").expiresAt.valueOf() >= start + 60000);
    assert(rows.get("targeting").expiresAt.valueOf() < start + 61000);
    await assert.rejects(
      rateLimit("targeting", 2, 60000),
      (e) =>
        e instanceof AppError &&
        e.status === 429 &&
        (e as any).retryAt === rows.get("targeting").expiresAt,
    );
    rows.get("targeting").expiresAt = new Date(Date.now() - 1);
    await rateLimit("targeting", 2, 60000);
    assert.equal(rows.get("targeting").count, 1);
    await rateLimit("ordinary", 10);
    assert(rows.get("ordinary").expiresAt.valueOf() >= start + 900000);
    await assert.rejects(rateLimit("bad", 10, 0), /Ventana/);
  } finally {
    (db as any).$transaction = original;
  }
});
test("the audience route returns a typed recoverable auth issue and refuses stale authorization before returning options", async () => {
  const { db } = await import("../lib/db"),
    { encryptKey } = await import("../lib/crypto"),
    { randomBytes, randomUUID } = await import("node:crypto");
  const { creativeStudioRoutes } =
      await import("../lib/creative-studio/routes"),
    { NextRequest } = await import("next/server");
  const oldKey = process.env.AI_MASTER_KEY;
  process.env.AI_MASTER_KEY = randomBytes(32).toString("base64");
  const actor = { id: randomUUID(), role: "OWNER" },
    connectionId = randomUUID();
  let revision = 1,
    role = "OWNER",
    calls = 0,
    mode = "auth";
  const connection = () => ({
    id: connectionId,
    revision,
    ownerId: actor.id,
    transport: "API",
    apiVersion: "v26.0",
    authMethod: "TOKEN",
    appId: null,
    metaUserId: null,
    encryptedToken: token,
    verifiedAt: new Date(1000),
    disconnectedAt: null,
    tokenExpiresAt: null,
  });
  const token = encryptKey("fixture-provider-token", "meta:" + connectionId);
  const backups: Array<() => void> = [];
  function stub(object: any, key: string, value: any) {
    const old = object[key];
    backups.push(() => (object[key] = old));
    object[key] = value;
  }
  stub(db.user, "findUnique", async () => ({
    id: actor.id,
    role,
    status: "APPROVED",
    metaWorkspaceGrant: null,
  }));
  stub(db.user, "findFirst", async () => ({
    id: actor.id,
    role: "OWNER",
    status: "APPROVED",
  }));
  stub(db.metaWorkspaceSharing, "findUnique", async () => ({
    primaryAccountIds: ["123"],
  }));
  stub(db.metaAdAccount, "findFirst", async () => ({
    id: "123",
    connectionId,
    connection: connection(),
    grants: [],
  }));
  stub(db.metaConnection, "findUniqueOrThrow", async () => connection());
  const tx: any = {
    $executeRaw: async () => 0,
    rateLimit: { findUnique: async () => null, upsert: async () => ({}) },
    metaApiQuota: {
      upsert: async () => ({ nextReadAt: new Date(0) }),
      update: async () => ({}),
    },
  };
  stub(db, "$transaction", async (cb: any) => cb(tx));
  stub(db.metaApiQuota, "findUnique", async () => null);
  const oldFetch = globalThis.fetch;
  globalThis.fetch = async () => {
    calls++;
    if (mode === "auth")
      return Response.json(
        {
          error: {
            code: 190,
            error_subcode: 452,
            message: "Log in to Facebook",
          },
        },
        { status: 401 },
      );
    if (mode === "rotate") revision++;
    return Response.json({
      data: [{ id: "1001", name: "Comercio exterior", type: "interests" }],
    });
  };
  const request = () =>
    creativeStudioRoutes(
      new NextRequest(
        "http://localhost/api/creative-studio/audience-options/123?kind=detailed&country=CO&q=Comercio",
      ),
      ["creative-studio", "audience-options", "123"],
      actor,
      async () => ({}),
    );
  try {
    const first = await request();
    assert.equal(first.status, 409);
    assert.equal((await first.json()).lookupIssue.action, "FACEBOOK_CHECK");
    assert.equal(calls, 1);
    await request();
    assert.equal(calls, 2); // an explicit retry consults the current provider authorization
    role = "OBSERVER";
    await assert.rejects(request(), /permiso|edición|acceso|editar/i);
    assert.equal(calls, 2);
    role = "OWNER";
    mode = "rotate";
    revision++;
    await assert.rejects(request(), /conexión cambió/i);
    mode = "success";
    const fresh = await request();
    assert.equal(fresh.status, 200);
    const body = await fresh.json();
    assert.equal(body.items[0].id, "1001");
    assert.equal(typeof body.proof, "string");
  } finally {
    globalThis.fetch = oldFetch;
    for (const restore of backups.reverse()) restore();
    if (oldKey === undefined) delete process.env.AI_MASTER_KEY;
    else process.env.AI_MASTER_KEY = oldKey;
  }
});
