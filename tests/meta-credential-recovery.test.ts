import test from "node:test";
import assert from "node:assert/strict";
import { authorizationWasRechecked } from "../lib/meta-ads/realtime-policy";
import {
  MetaGraphError,
  requiresMetaReconnect,
} from "../lib/meta-ads/graph-error";
import { AppError } from "../lib/errors";
import { campaignPageIssue } from "../lib/creative-studio/page-errors";
test("only a successful connection check after the rejection releases a saved authorization hold", () => {
  const state = {
    authorizationRequired: true,
    authorizationSource: "META" as const,
    authorizationRejectedAt: "2026-12-19T10:00:00Z",
    nextAt: "2026-12-19T10:01:00Z",
  };
  assert(!authorizationWasRechecked(state, null));
  assert(!authorizationWasRechecked(state, "bad"));
  assert(!authorizationWasRechecked(state, "2026-12-19T09:59:59Z"));
  assert(!authorizationWasRechecked(state, "2026-12-19T10:00:00Z"));
  assert(authorizationWasRechecked(state, new Date("2026-12-19T10:00:01Z")));
  assert(
    !authorizationWasRechecked(
      { ...state, authorizationRequired: false },
      "2026-12-19T10:00:01Z",
    ),
  );
  const legacy = {
    authorizationRequired: true,
    authorizationSource: "META" as const,
    nextAt: state.nextAt,
  };
  assert(!authorizationWasRechecked(legacy, "2026-12-19T10:00:01Z"));
  assert(authorizationWasRechecked(legacy, "2026-12-19T10:02:00Z"));
  assert(
    !authorizationWasRechecked(
      { authorizationRequired: true, authorizationSource: "META" },
      "2026-12-19T10:02:00Z",
    ),
  );
});
test("page failures identify Facebook review, local expiry and permission/quota separately without secrets", () => {
  const graph = new MetaGraphError(
    401,
    {
      error: {
        code: 190,
        error_subcode: 452,
        message: "secret-token https://example.test/private",
      },
    },
    "secret-token",
    { version: "v26.0", endpoint: "me/accounts", fields: "id,name" },
  );
  const issue = campaignPageIssue(graph);
  assert.equal(issue.kind, "AUTH");
  assert.equal((issue as any).action, "FACEBOOK_CHECK");
  assert.equal((issue as any).diagnostic.subcode, 452);
  assert(!JSON.stringify(issue).includes("secret-token"));
  assert(!JSON.stringify(issue).includes("example.test"));
  const expired = new AppError(
    "El token de Facebook caducó. Pulsa Conectar con Facebook para renovar la autorización.",
    409,
  );
  assert(requiresMetaReconnect(expired));
  assert.equal(campaignPageIssue(expired).kind, "AUTH");
  assert(
    !requiresMetaReconnect(new AppError("Inicia sesión para continuar.", 401)),
  );
  assert(!requiresMetaReconnect(new AppError("La conexión cambió.", 409)));
  assert.equal(
    campaignPageIssue(new AppError("Quota", 429)).kind,
    "RATE_LIMIT",
  );
  assert.equal(
    campaignPageIssue(new AppError("Denied", 403)).kind,
    "PERMISSION",
  );
  assert.equal(
    campaignPageIssue(new AppError("Network", 503)).kind,
    "UNAVAILABLE",
  );
});
test("page directory returns structured local expiry, fences stale rejections and retains transient cached metadata only", async () => {
  const { db } = await import("../lib/db"),
    { campaignPageDirectory } =
      await import("../lib/creative-studio/page-directory");
  const a = {
    id: "recovery-account",
    connectionId: "connection",
    connection: { revision: 7, tokenExpiresAt: null },
  };
  let current = 7,
    disconnected = false,
    deletions = 0,
    stored: any = {
      connectionId: a.connectionId,
      credentialRevision: 7,
      fetchedAt: new Date(),
      pages: [{ id: "123", name: "Page", picture: "", whatsapp: "" }],
      partial: false,
    };
  const backups: Array<() => void> = [];
  const stub = (object: any, key: string, value: any) => {
    const old = object[key];
    backups.push(() => (object[key] = old));
    object[key] = value;
  };
  stub(db.creativeMetaPageDirectory, "findUnique", async () => stored);
  stub(db.creativeMetaPageDirectory, "deleteMany", async () => {
    deletions++;
    return { count: 1 };
  });
  stub(db.metaAdAccount, "findUnique", async () => ({
    connectionId: a.connectionId,
    connection: {
      revision: current,
      disconnectedAt: disconnected ? new Date() : null,
    },
  }));
  try {
    const transient = await campaignPageDirectory(
      a,
      async () => {
        throw new AppError("Network", 503);
      },
      true,
    );
    assert.equal(transient.pages[0].id, "123");
    assert.equal(transient.pageCached, true);
    assert.equal(deletions, 0);
    const expired = await campaignPageDirectory(
      a,
      async () => {
        throw new AppError("El token de Facebook caducó.", 409);
      },
      true,
    );
    assert.equal(expired.pageIssue?.kind, "AUTH");
    assert.equal(expired.pages.length, 0);
    assert.equal(deletions, 1);
    await assert.rejects(
      campaignPageDirectory(
        a,
        async () => {
          throw new AppError("La conexión cambió.", 409);
        },
        true,
      ),
      /conexión cambió/,
    );
    const denied = () =>
      new MetaGraphError(
        401,
        { error: { code: 190, error_subcode: 452, message: "Review" } },
        "fixture",
        { version: "v26.0", endpoint: "me/accounts", fields: "id,name" },
      );
    await assert.rejects(
      campaignPageDirectory(
        a,
        async () => {
          current = 8;
          throw denied();
        },
        true,
      ),
      /conexión cambió/,
    );
    assert.equal(
      deletions,
      1,
      "old rejection must not delete or describe the newer credential's directory",
    );
    current = 7;
    disconnected = true;
    await assert.rejects(
      campaignPageDirectory(
        a,
        async () => {
          throw denied();
        },
        true,
      ),
      /conexión cambió/,
    );
    assert.equal(deletions, 1);
  } finally {
    for (const restore of backups.reverse()) restore();
  }
});
test("expired page credentials retain recovery metadata for the same authorized connection without exposing its token", async () => {
  const { db } = await import("../lib/db"),
    { launchResources } = await import("../lib/creative-studio/campaigns");
  const c = {
    id: "meta-expired-test",
    name: "Conexión seleccionada",
    appId: "12345",
    authMethod: "MANUAL",
    transport: "API",
    ownerId: "owner",
    revision: 2,
    verifiedAt: new Date(),
    tokenExpiresAt: new Date(Date.now() - 1000),
    disconnectedAt: null,
    encryptedToken: "must-not-expose-credential",
    encryptedAppSecret: null,
    loginConfigId: null,
  };
  const a = {
    id: "987",
    connectionId: c.id,
    connection: c,
    grants: [],
    currency: "PEN",
  };
  const backups: Array<() => void> = [];
  const stub = (object: any, key: string, value: any) => {
    const old = object[key];
    backups.push(() => (object[key] = old));
    object[key] = value;
  };
  stub(db.user, "findUnique", async () => ({
    role: "OWNER",
    status: "APPROVED",
    metaWorkspaceGrant: null,
  }));
  stub(db.user, "findFirst", async () => ({
    role: "OWNER",
    status: "APPROVED",
  }));
  stub(db.metaWorkspaceSharing, "findUnique", async () => ({
    primaryAccountIds: [a.id],
  }));
  stub(db.metaAdAccount, "findFirst", async () => a);
  stub(db.metaAdAccount, "findUnique", async () => a);
  stub(db.metaConnection, "findUniqueOrThrow", async () => c);
  stub(db.creativeMetaPageDirectory, "findUnique", async () => null);
  stub(db.creativeMetaPageDirectory, "deleteMany", async () => ({ count: 0 }));
  const fetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async () => {
    calls++;
    throw Error("No provider request expected for an expired local credential");
  };
  try {
    const result = await launchResources(
      { id: "owner", role: "OWNER" },
      a.id,
      "pages",
      true,
    );
    assert.equal(result.pageIssue?.kind, "AUTH");
    assert.equal(result.connectionId, c.id);
    assert.equal(result.pageConnection.name, c.name);
    assert.equal(result.pageConnection.appId, c.appId);
    assert(!JSON.stringify(result).includes(c.encryptedToken));
    assert.equal(calls, 0);
    assert.equal(result.pages.length, 0);
  } finally {
    globalThis.fetch = fetch;
    for (const restore of backups.reverse()) restore();
  }
});
test("full synchronization and progress also require a new verification before retrying an old authorization failure", async () => {
  const { syncAuthorizationNeedsReconnect } =
      await import("../lib/meta-ads/credential-recovery"),
    { syncProgress } = await import("../lib/meta-ads/sync-progress");
  const account = {
    enabled: true,
    syncedAt: null,
    nextSyncAt: null,
    syncError: "Meta Graph HTTP 401 · código 190",
    syncState: {
      phase: 0,
      authorizationRejectedAt: "2026-12-19T10:00:00Z",
      after: "retained-cursor",
    },
    connection: { verifiedAt: new Date("2026-12-19T09:00:00Z") },
  };
  assert(syncAuthorizationNeedsReconnect(account));
  assert(syncProgress(account).authorizationRequired);
  const verified = {
    ...account,
    connection: { verifiedAt: new Date("2026-12-19T10:00:01Z") },
  };
  assert(!syncAuthorizationNeedsReconnect(verified));
  assert(!syncProgress(verified).authorizationRequired);
  assert.match(syncProgress(verified).label, /pendiente de una nueva lectura/);
  assert.equal(verified.syncError, account.syncError);
  assert.equal(verified.syncState.after, "retained-cursor");
  assert(
    syncAuthorizationNeedsReconnect({
      ...verified,
      connectionVerifiedAt: null,
    }),
  );
  assert(
    syncAuthorizationNeedsReconnect({ ...verified, syncState: { phase: 0 } }),
  );
  assert(
    !syncAuthorizationNeedsReconnect({
      ...verified,
      syncState: { lastAttempt: { at: "2026-12-19T10:00:00Z" } },
    }),
  );
  assert(
    syncAuthorizationNeedsReconnect({
      ...verified,
      syncState: { authorizationRejectedAt: "2026-12-19T10:00:02Z" },
    }),
  );
  assert(
    !syncAuthorizationNeedsReconnect({
      ...verified,
      syncError: "Meta limitó las consultas · código 4",
    }),
  );
});
test("an in-flight read after new verification remains waiting and does not reassert the old authorization failure", async () => {
  const { db } = await import("../lib/db"),
    { refreshVisibleMeta } = await import("../lib/meta-ads/realtime-refresh");
  const state = {
    revision: 4,
    authorizationRequired: true,
    authorizationSource: "META",
    authorizationRejectedAt: "2026-12-19T10:00:00Z",
    leaseUntil: new Date(Date.now() + 120000).toISOString(),
    nextAt: new Date(Date.now() + 60000).toISOString(),
    error: "Old credential rejection",
  };
  const account: any = {
    id: "123",
    connectionId: "conn",
    enabled: true,
    timezone: "America/Lima",
    grants: [],
    realtimeState: state,
    connection: {
      id: "conn",
      transport: "API",
      revision: 4,
      verifiedAt: new Date("2026-12-19T10:00:01Z"),
      disconnectedAt: null,
      encryptedToken: null,
    },
  };
  const user = { role: "OWNER", status: "APPROVED", metaWorkspaceGrant: null };
  const backups: Array<() => void> = [];
  const stub = (object: any, key: string, value: any) => {
    const old = object[key];
    backups.push(() => (object[key] = old));
    object[key] = value;
  };
  stub(db.user, "findUnique", async () => user);
  stub(db.metaWorkspaceSharing, "findUnique", async () => ({}));
  stub(db.metaAdAccount, "findFirst", async () => account);
  stub(db.metaAdAccount, "findUniqueOrThrow", async () => account);
  stub(db.metaAdObject, "findMany", async () => []);
  const tx: any = {
    $executeRaw: async () => 0,
    user: { findUnique: async () => user },
    metaWorkspaceSharing: { findUnique: async () => ({}) },
    metaAdAccount: {
      findUniqueOrThrow: async () => account,
      update: async () => {
        throw Error("active lease must not be replaced");
      },
    },
  };
  stub(db, "$transaction", async (cb: any) => cb(tx));
  const fetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async () => {
    calls++;
    throw Error("No provider read during a live lease");
  };
  try {
    const result = await refreshVisibleMeta(
      { id: "owner", role: "OWNER" },
      "123",
      { objects: [], catalogueLevel: "campaign", manual: true },
    );
    assert.equal(result.waiting, true);
    assert.equal(result.authorizationRequired, false);
    assert.match(result.error!, /esperando una nueva lectura/);
    assert.equal(calls, 0);
    assert.equal(account.realtimeState, state);
  } finally {
    globalThis.fetch = fetch;
    for (const restore of backups.reverse()) restore();
  }
});
