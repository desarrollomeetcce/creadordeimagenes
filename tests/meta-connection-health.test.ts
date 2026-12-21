import test from "node:test";
import assert from "node:assert/strict";
import {
  connectionQuotaHealth,
  connectionCheckMessage,
} from "../lib/meta-ads/connection-health";
const now = Date.UTC(2026, 11, 15);
const future = new Date(now + 60000).toISOString();
const past = new Date(now - 60000).toISOString();
const wait = (time: string) => ({
  progress: { status: "waiting", waitReason: "quota", nextSyncAt: time },
});
test("a shared live pause is visible even when account progress and last check look healthy", () => {
  assert.deepEqual(
    connectionQuotaHealth({ quotaBlockedUntil: future }, [], now),
    { limited: true, retryAt: future, pendingResume: false },
  );
});
test("a cleared shared pause is not resurrected by saved account deadlines or old errors", () => {
  const result = connectionQuotaHealth(
    { quotaBlockedUntil: null, lastError: "Meta limitó" },
    [wait(future)],
    now,
  );
  assert.deepEqual(result, {
    limited: false,
    retryAt: null,
    pendingResume: true,
  });
});
test("expired quota deadlines stop being presented as current limits", () => {
  assert.equal(
    connectionQuotaHealth({ quotaBlockedUntil: past }, [wait(past)], now)
      .limited,
    false,
  );
  assert.equal(
    connectionQuotaHealth({ quotaBlockedUntil: future }, [], now + 60001)
      .limited,
    false,
  );
});
test("older API responses use only valid future waits and keep the latest shared deadline", () => {
  assert.equal(
    connectionQuotaHealth({}, [wait(past), wait("invalid")], now).limited,
    false,
  );
  assert.equal(
    connectionQuotaHealth({}, [wait(past), wait(future)], now).retryAt,
    future,
  );
});
test("access confirmation never claims that performance data or all provider reads are available", () => {
  assert.match(
    connectionCheckMessage({ quotaBlockedUntil: future }),
    /pausa compartida/,
  );
  assert.match(
    connectionCheckMessage({ quotaBlockedUntil: null }),
    /no actualiza.*Rendimiento/,
  );
  assert(
    !connectionCheckMessage({}).includes(
      "Acceso confirmado con Meta. Puedes volver",
    ),
  );
});

test("performance progress uses the same live quota as Connections without altering stored schedules", async () => {
  const { syncProgress } = await import("../lib/meta-ads/sync-progress");
  const account = {
    enabled: true,
    syncedAt: new Date(now - 1000),
    nextSyncAt: new Date(future),
    syncError: null,
    syncState: { quotaUntil: future, waitReason: "quota" },
  };
  assert.equal(
    syncProgress({ ...account, connectionQuotaBlockedUntil: null }, now).status,
    "complete",
  );
  const active = syncProgress(
    {
      ...account,
      syncState: { waitReason: "pacing" },
      connectionQuotaBlockedUntil: future,
    },
    now,
  );
  assert.equal(active.status, "waiting");
  assert.equal(active.waitReason, "quota");
  assert.match(active.label, /límite de consultas/);
  assert.equal(active.nextSyncAt, future);
  const pacing = syncProgress(
    {
      ...account,
      syncState: { quotaUntil: future, waitReason: "pacing" },
      connectionQuotaBlockedUntil: null,
    },
    now,
  );
  assert.equal(pacing.status, "waiting");
  assert.equal(pacing.waitReason, "pacing");
  assert.equal(account.nextSyncAt.toISOString(), future);
});
test("progress snapshots batch the live quota read, share scope across connections and never expose credentials", async () => {
  const { withProgressState } = await import("../lib/meta-ads/progress-read");
  const { metaQuotaScope } = await import("../lib/meta-ads/quota");
  const date = new Date(Date.now() + 60000);
  const privateRows = ["one", "two"].map((id) => ({
    id,
    connectionId: id,
    transport: "API",
    appId: "123",
    metaUserId: "456",
    encryptedToken: "must-not-escape",
    disconnectedAt: null,
    verifiedAt:date,
    syncState: { phase: 0 },
  }));
  let calls = 0;
  const result = await withProgressState([{ id: "one" }, { id: "two" }], {
    $queryRaw: async () =>
      ++calls === 1
        ? privateRows
        : [{ scope: metaQuotaScope(privateRows[0], ""), blockedUntil: date }],
  } as any);
  assert.equal(calls, 2);
  assert.equal(result.length, 2);
  assert(result.every(r=>r.connectionVerifiedAt===date.toISOString()));
  assert(
    result.every((r) => r.connectionQuotaBlockedUntil === date.toISOString()),
  );
  for (const field of [
    "encryptedToken",
    "metaUserId",
    "appId",
    "must-not-escape",
  ])
    assert(!JSON.stringify(result).includes(field));
  assert.deepEqual(
    await withProgressState([], {
      $queryRaw: async () => {
        throw Error("No read expected");
      },
    } as any),
    [],
  );
});

test("saved reports stay readable when a historical manual credential cannot be decrypted", async () => {
  const { withProgressState } = await import("../lib/meta-ads/progress-read");
  let calls = 0;
  const result = await withProgressState([{ id: "one" }], {
    $queryRaw: async () => {
      calls++;
      return [
        {
          id: "one",
          connectionId: "old",
          transport: "API",
          appId: null,
          metaUserId: null,
          encryptedToken: "invalid-historical-credential",
          disconnectedAt: null,
          syncState: { quotaUntil: future },
        },
      ];
    },
  } as any);
  assert.equal(calls, 1);
  assert.equal(result[0].connectionQuotaBlockedUntil, undefined);
  assert(!JSON.stringify(result).includes("invalid-historical-credential"));
  assert.equal(
    connectionQuotaHealth({ quotaBlockedUntil: undefined }, [wait(future)], now)
      .limited,
    true,
  );
});
