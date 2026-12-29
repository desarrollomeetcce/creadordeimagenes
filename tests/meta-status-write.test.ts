import test from "node:test";
import assert from "node:assert/strict";
import { compareMetaActivity, compareCampaignEvaluations } from "../lib/meta-ads/order";
import { metaStatusFailure } from "../lib/meta-ads/status-errors";
import { AppError } from "../lib/errors";
import { MetaQuotaWait, metaQuotaScope } from "../lib/meta-ads/quota";
import { MetaGraphError } from "../lib/meta-ads/graph-error";

test("active campaigns precede paused campaigns for CAC/state in both directions before pagination", () => {
  const rows = [
    { id: "paused", status: "PAUSED", effectiveStatus: "PAUSED", evaluation: { currency: "PEN", cac: 1, status: "CRITICAL" } },
    { id: "active-unknown", status: "ACTIVE", effectiveStatus: null, evaluation: { currency: "PEN", cac: null, status: "PENDING" } },
    { id: "active-low", status: "ACTIVE", effectiveStatus: "ACTIVE", evaluation: { currency: "PEN", cac: 8, status: "NORMAL" } },
    { id: "active-high", status: "ACTIVE", effectiveStatus: "ACTIVE", evaluation: { currency: "PEN", cac: 20, status: "CRITICAL" } },
  ];
  for (const sort of ["cac", "evaluation"] as const)
    for (const direction of [1, -1]) {
      const ordered = [...rows].sort((a,b) => compareMetaActivity(a,b) || compareCampaignEvaluations(a.evaluation,b.evaluation,sort,direction));
      assert.equal(ordered.at(-1)?.id, "paused");
      assert(ordered.slice(0, 2).every(row => row.effectiveStatus === "ACTIVE"));
      const sameActivity = rows.slice(2).sort((a,b) => compareCampaignEvaluations(a.evaluation,b.evaluation,sort,direction));
      assert.deepEqual(ordered.slice(0,2).map(row=>row.id), sameActivity.map(row=>row.id));
    }
});

test("status diagnostics preserve typed failures and never expose raw database secrets", () => {
  const log = console.error, entries: string[] = [];
  console.error = (value: string) => { entries.push(value); };
  try {
    const error = metaStatusFailure(Object.assign(new Error("postgres://private/password secret-token SQL"), { code: "P2024" }), "VALIDATION");
    assert.equal(error.status, 503);
    assert.match(error.message, /No se envió/);
    assert.match(error.message, /P2024/);
    const uncertain = metaStatusFailure(new Error("secret-token"), "WRITE");
    assert.match(uncertain.message, /antes de repetir/);
    assert(!uncertain.message.includes("No se envió"));
    assert(!JSON.stringify([error.message, uncertain.message, entries]).includes("secret-token"));
    assert(!JSON.stringify(entries).includes("postgres"));
    const denied = new AppError("Permiso revocado", 403);
    assert.equal(metaStatusFailure(denied, "VALIDATION"), denied);
  } finally { console.error = log; }
});

test("status quota messages distinguish an unsent order from a rejected write without promising an automatic retry", () => {
  const retryAt = new Date("2030-01-02T15:00:00Z");
  for (const stage of ["READ", "QUOTA", "WRITE"] as const) {
    const wait = metaStatusFailure(new MetaQuotaWait(retryAt), stage);
    assert.equal(wait.status, 429);
    assert.match(wait.message, /No se envió la orden/);
    assert.match(wait.message, /no se reintenta automáticamente/);
    assert.match(wait.message, /hora de Perú/);
    assert.doesNotMatch(wait.message, /se volverá a intentar/);
  }
  const quota = new MetaGraphError(400, { error: { code: 4, message: "limited" } }, "fixture", { version: "v26.0", endpoint: "11", fields: "status", method: "POST" });
  quota.retryAt = retryAt;
  assert.match(metaStatusFailure(quota, "WRITE").message, /Meta rechazó el cambio/);
  assert.match(metaStatusFailure(new MetaQuotaWait(retryAt, "pacing"), "READ").message, /cola de consultas/);
});

test("actual status pipeline uses one write connection, preserves provider deadlines after rollback and never retries a POST", async (t) => {
  const { db } = await import("../lib/db"),
    { encryptKey } = await import("../lib/crypto"),
    { setMetaStatus } = await import("../lib/meta-ads/manage");
  const backups: Array<() => void> = [];
  const stub = (object: any, key: string, value: any) => {
    const old = object[key]; backups.push(() => { object[key] = old; }); object[key] = value;
  };
  const originalKey = process.env.AI_MASTER_KEY, originalFetch = globalThis.fetch;
  process.env.AI_MASTER_KEY = Buffer.alloc(32, 29).toString("base64");
  const owner = { id: "owner", role: "OWNER", status: "APPROVED", name: "QA owner" };
  const connection = { id: "conn", ownerId: owner.id, revision: 2, transport: "API", apiVersion: "v26.0", verifiedAt: new Date(), disconnectedAt: null, tokenExpiresAt: null, authMethod: "MANUAL", appId: null, metaUserId: null, encryptedToken: encryptKey("synthetic-status-token", "meta:conn") };
  let object: any, inWrite = false, writes = 0, reads = 0, mode = "success", audit = 0, revoked = false;
  let lastAudit: any;
  const quotas = new Map<string, any>();
  const quotaModel = {
    findUnique: async ({ where }: any) => quotas.get(where.scope) ?? null,
    upsert: async ({ where, create, update }: any) => {
      const previous = quotas.get(where.scope);
      const row = previous ? { ...previous, ...update } : { blockedUntil: null, failures: 0, lastLimitedAt: null, nextReadAt: new Date(0), ...create };
      quotas.set(where.scope, row); return row;
    },
    update: async ({ where, data }: any) => {
      const row = { ...quotas.get(where.scope), ...data }; quotas.set(where.scope,row); return row;
    },
  };
  const tx: any = {
    $executeRaw: async (parts: TemplateStringsArray) => { if (parts.join("").includes("884411")) inWrite = true; return 0; },
    user: { findFirst: async () => revoked ? null : owner, findUnique: async () => owner },
    rateLimit: { findUnique: async () => null, upsert: async () => ({}) },
    metaApiQuota: {
      ...quotaModel,
      findUnique: async (query: any) => mode === "new-pause" && inWrite
        ? { blockedUntil: new Date(Date.now()+60000) }
        : quotaModel.findUnique(query),
    },
    metaAdObject: {
      findFirst: async () => object,
      update: async ({ data }: any) => { if (mode === "local-failure") throw Object.assign(new Error("private SQL"),{code:"P2028"}); Object.assign(object,data); return object; },
      updateMany: async () => ({ count: 0 }),
    },
    auditEvent: { create: async ({data}: any) => { audit++; lastAudit = data; return {}; } },
  };
  stub(db.user, "findUnique", async () => owner);
  stub(db.user, "findFirst", async () => owner);
  stub(db.metaWorkspaceSharing, "findUnique", async () => ({}));
  stub(db.metaConnection, "findUniqueOrThrow", async () => connection);
  stub(db.metaAdObject, "findUnique", async () => object);
  stub(db.metaApiQuota, "findUnique", async (query: any) => {
    assert(!inWrite, "write must not acquire another database connection");
    return quotaModel.findUnique(query);
  });
  stub(db, "$transaction", async (fn: any) => {
    assert(!inWrite, "nested transaction would exhaust the pool under contention");
    const snapshot = object && { ...object };
    try { return await fn(tx); }
    catch (error) { if(snapshot) object = snapshot; throw error; }
    finally { inWrite = false; }
  });
  globalThis.fetch = async (input, init) => {
    if (init?.method === "POST") {
      assert(inWrite); writes++;
      if (mode === "quota") return Response.json({ error: { code: 4, message: "too many calls" } }, { status: 429, headers: { "retry-after": "3600" } });
      if (mode === "lost-receipt") throw new Error("uncertain network result");
      return Response.json({ success: true });
    }
    assert(!inWrite);
    reads++;
    const url = new URL(String(input));
    assert.equal(url.pathname, "/v26.0/11");
    assert.equal(url.searchParams.get("fields"), "id,account_id,status,effective_status");
    return Response.json({ id: "11", account_id: mode === "foreign" ? "999" : "1", status: mode === "already-paused" ? "PAUSED" : mode === "already-active" ? "ACTIVE" : mode === "unknown-status" ? "ARCHIVED" : object.status, effective_status: object.status });
  };
  const reset = () => {
    quotas.clear(); writes = audit = reads = 0; revoked = false; lastAudit = null;
    object = { id: "11", accountId: "1", level: "campaign", status: "ACTIVE", effectiveStatus: "ACTIVE", aliasId: null, aliasCountry: null, account: { connectionId: "conn" } };
  };
  try {
    await t.test("pause and activation return a confirmed receipt without nested pool acquisition", async () => {
      reset(); mode = "success";
      const paused = await setMetaStatus(owner,"11","PAUSED","ACTIVE");
      assert.equal(paused.status,"PAUSED"); assert.equal(object.status,"PAUSED");
      quotas.clear();
      const active = await setMetaStatus(owner,"11","ACTIVE","PAUSED");
      assert.equal(active.status,"ACTIVE"); assert.equal(active.effectiveStatus,null);
      assert.equal(writes,2); assert.equal(audit,2);
    });
    await t.test("Meta quota response is saved after rollback and blocks another attempt", async () => {
      reset(); mode = "quota";
      await assert.rejects(setMetaStatus(owner,"11","PAUSED","ACTIVE"),(error:any)=>error.status===429);
      assert.equal(writes,1); assert.equal(object.status,"ACTIVE"); assert.equal(audit,0);
      assert([...quotas.values()].some(row => row.blockedUntil?.valueOf() > Date.now()+3500000));
      await assert.rejects(setMetaStatus(owner,"11","PAUSED","ACTIVE"),(error:any)=>error.status===429);
      assert.equal(writes,1);
    });
    await t.test("an already-applied remote pause reconciles the local copy without repeating its POST", async () => {
      reset(); mode = "already-paused";
      const ack = await setMetaStatus(owner,"11","PAUSED","ACTIVE");
      assert.equal(ack.status,"PAUSED"); assert.equal(object.status,"PAUSED");
      assert.equal(reads,1); assert.equal(writes,0); assert.equal(audit,1);
      assert.equal(lastAudit.action,"META_ESTADO_VERIFICADO");
    });
    await t.test("an already-applied activation is verified without another billable state change", async () => {
      reset(); mode = "already-active"; object.status = "PAUSED";
      const ack = await setMetaStatus(owner,"11","ACTIVE","PAUSED");
      assert.equal(ack.status,"ACTIVE"); assert.equal(object.status,"ACTIVE");
      assert.equal(reads,1); assert.equal(writes,0); assert.equal(lastAudit.action,"META_ESTADO_VERIFICADO");
    });
    await t.test("an unrelated remote state is a conflict, never a write or a fabricated confirmation", async () => {
      reset(); mode = "unknown-status";
      await assert.rejects(setMetaStatus(owner,"11","PAUSED","ACTIVE"), (error:any) => error.status===409);
      assert.equal(writes,0); assert.equal(audit,0); assert.equal(object.status,"ACTIVE");
    });
    await t.test("an existing provider hold sends no GET or POST and preserves the previous state", async () => {
      reset(); mode = "success";
      const scope = metaQuotaScope(connection,"synthetic-status-token");
      quotas.set(scope,{blockedUntil:new Date(Date.now()+60000),nextReadAt:new Date(0)});
      await assert.rejects(setMetaStatus(owner,"11","PAUSED","ACTIVE"), (error:any) => error.status===429 && /No se envió la orden/.test(error.message) && /no se reintenta automáticamente/.test(error.message));
      assert.equal(reads,0); assert.equal(writes,0); assert.equal(object.status,"ACTIVE"); assert.equal(audit,0);
    });
    await t.test("a matching target from another account cannot reconcile or write", async () => {
      reset(); mode = "foreign";
      await assert.rejects(setMetaStatus(owner,"11","PAUSED","ACTIVE"),/otra cuenta/);
      assert.equal(writes,0); assert.equal(audit,0); assert.equal(object.status,"ACTIVE");
    });
    await t.test("lost receipt and failed local save never retry the external mutation", async () => {
      for (mode of ["lost-receipt","local-failure"]) {
        reset();
        await assert.rejects(setMetaStatus(owner,"11","PAUSED","ACTIVE"),(error:any)=>error.status===503 && /repetir|repitas|volver a intentarlo/.test(error.message));
        assert.equal(writes,1); assert.equal(object.status,"ACTIVE"); assert.equal(audit,0);
      }
    });
    await t.test("permission revocation during preflight prevents every external write", async () => {
      reset(); mode = "success"; revoked = true;
      await assert.rejects(setMetaStatus(owner,"11","PAUSED","ACTIVE"),(error:any)=>error.status===403);
      assert.equal(writes,0);
    });
    await t.test("a shared provider pause arriving after reservation still prevents the POST", async () => {
      reset(); mode = "new-pause";
      await assert.rejects(setMetaStatus(owner,"11","PAUSED","ACTIVE"),(error:any)=>error.status===429);
      assert.equal(writes,0); assert.equal(object.status,"ACTIVE");
    });
  } finally {
    globalThis.fetch = originalFetch;
    if(originalKey === undefined) delete process.env.AI_MASTER_KEY; else process.env.AI_MASTER_KEY = originalKey;
    for(const restore of backups.reverse()) restore();
  }
});
