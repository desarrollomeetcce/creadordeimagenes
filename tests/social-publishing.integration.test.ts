import { checkPublicationWhatsapp } from "../lib/social-publishing/check-whatsapp";
import {
  publicationPageFolders,
  savePublicationPageFolder,
  deletePublicationPageFolder,
} from "../lib/social-publishing/page-folders";
import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import sharp from "sharp";
import { NextRequest } from "next/server";
import { db } from "../lib/db";
import { encryptKey, decryptKey } from "../lib/crypto";
import { tokenHash } from "../lib/auth";
import { store, load, remove } from "../lib/storage";
import { saveSocialAuthorization } from "../lib/social-publishing/authorization";
import {
  publishingScopes,
  type SocialMedia,
} from "../lib/social-publishing/policy";
import { publishingWhatsapp } from "../lib/social-publishing/whatsapp";
import { publishingTargets, socialGraph } from "../lib/social-publishing/graph";
import {
  preparePublications,
  listPublications,
  publicationContext,
  publicationRequest,
  changePublication,
} from "../lib/social-publishing/service";
import {
  runSocialPublications,
  cleanupSocialMedia,
  publicMediaURL,
} from "../lib/social-publishing/worker";
import { GET as mediaGET } from "../app/api/social-media/[id]/route";
import {
  beginMarketingOAuth,
  finishMarketingOAuth,
} from "../lib/meta-ads/marketing-oauth";

test("isolated PostgreSQL social scheduling and provider receipts", async (t) => {
  assert.match(
    process.env.DATABASE_URL ?? "",
    /\/social_publishing_qa$/,
    "Requires disposable QA DB",
  );
  process.env.STORAGE_PATH = "/tmp/social-publishing-test-assets";
  process.env.APP_ORIGIN = "https://generator.example.invalid";
  const originalFetch = globalThis.fetch;
  const users = await Promise.all(
    ["OWNER", "ADMIN", "ADVISOR", "USER"].map((role, i) =>
      db.user.create({
        data: {
          email: `social-${randomUUID()}@example.invalid`,
          name: `Social QA ${i}`,
          passwordHash: "synthetic",
          role: role as any,
          status: "APPROVED",
        },
      }),
    ),
  );
  const [owner, editor, advisor, outsider] = users;
  const project = await db.project.create({
    data: {
      name: "Social QA",
      ownerId: owner.id,
      members: { create: { userId: editor.id, permission: "EDIT" } },
    },
  });
  const category = await db.category.create({
    data: { name: "QA category", projectId: project.id },
  });
  const sub = await db.subproduct.create({
    data: { name: "Diplomado QA", categoryId: category.id },
  });
  await db.metaWorkspaceGrant.createMany({
    data: [editor, advisor, outsider].map((u) => ({
      userId: u.id,
      grantedById: owner.id,
      permission: "EDIT",
    })),
  });
  const connection = await db.metaConnection.create({
    data: {
      ownerId: owner.id,
      name: "Social QA",
      transport: "API",
      apiVersion: "v26.0",
      appId: "111",
      encryptedToken: "advertising-token-unchanged",
    },
  });
  await db.metaConnection.update({
    where: { id: connection.id },
    data: {
      encryptedAppSecret: encryptKey(
        "synthetic-secret",
        "meta-app:" + connection.id,
      ),
    },
  });
  await saveSocialAuthorization(
    owner,
    connection.id,
    1,
    "synthetic-social-token",
    "123",
    [...publishingScopes],
    new Date(Date.now() + 86400000),
  );
  await saveSocialAuthorization(
    editor,
    connection.id,
    1,
    "synthetic-editor-token",
    "124",
    [...publishingScopes],
    null,
  );
  const auth = (await publicationContext(owner)).authorizations[0];
  const variations = [] as any[];
  for (let i = 0; i < 3; i++) {
    const bytes = await sharp({
      create: {
        width: 320,
        height: 480,
        channels: 3,
        background: i ? "#5533aa" : "#24aa77",
      },
    })
      .png()
      .toBuffer();
    const path = await store(bytes),
      job = await db.generationJob.create({
        data: {
          actorId: owner.id,
          projectId: project.id,
          subproductId: sub.id,
          idempotencyKey: randomUUID(),
          snapshot: {},
          reservedMicros: 0n,
          status: "COMPLETED",
        },
      });
    variations.push(
      await db.variation.create({
        data: {
          subproductId: sub.id,
          jobId: job.id,
          path,
          model: "own-resource",
          mediaType: i === 2 ? "VIDEO" : "IMAGE",
          mime: i === 2 ? "video/mp4" : "image/png",
          expiresAt: new Date(Date.now() + 86400000),
        },
      }),
    );
  }
  let paged = false;
  let counter = 1000,
    behavior = "ok",
    pending = false,
    disableFailure = false,
    videoPending = false,
    revocation = false;
  const calls: { method: string; edge: string; body: Record<string, any> }[] =
    [];
  let linkedWhatsapp = "51987654321",
    contactResult:
      | "confirmed"
      | "emptyLink"
      | "missing"
      | "rejected"
      | "unknown"
      | "readDenied" = "confirmed",
    contactReadCount = 0,
    multiPages = false,
    numberReadDenied = false;
  const pagePhones: Record<string, string> = {
      "321": "51987654321",
      "322": "57987654321",
      "323": "52987654321",
    },
    remotePage = new Map<string, string>();
  let configuredPageAction = false;
  let pageActionReads = 0;
  globalThis.fetch = async (raw, init) => {
    const url = new URL(String(raw));
    assert.equal(url.hostname, "graph.facebook.com", "No real service request");
    const edge = url.pathname.replace(/^\/v\d+\.0\//, "");
    const method = init?.method ?? "GET";
    if (edge === "oauth/access_token")
      return Response.json({
        access_token: "synthetic-social-token-updated",
        token_type: "bearer",
        expires_in: 86400,
      });
    if (edge === "me") return Response.json({ id: "123" });
    if (edge === "me/permissions")
      return Response.json({
        data: publishingScopes.map((permission) => ({
          permission,
          status: "granted",
        })),
      });
    assert.match(
      new Headers(init?.headers).get("authorization") ?? "",
      /^Bearer synthetic-/,
    );
    const body = Object.fromEntries(
      init?.body instanceof FormData || init?.body instanceof URLSearchParams
        ? init.body.entries()
        : [],
    );
    calls.push({ method, edge, body });
    if (edge === "me/assigned_pages") return Response.json({ data: [] });
    if (edge === "me/accounts") {
      if (paged) {
        const start = Number(url.searchParams.get("after") ?? 0);
        return Response.json({
          data: Array.from({ length: Math.min(25, 125 - start) }, (_, i) => ({
            id: String(10001 + start + i),
            name: `Página ${start + i + 1}`,
            tasks: ["CREATE_CONTENT"],
            access_token: "synthetic-page-token",
          })),
          ...(start + 25 < 125
            ? {
                paging: {
                  next: "https://graph.facebook.com/ignored",
                  cursors: { after: String(start + 25) },
                },
              }
            : {}),
        });
      }
      if (revocation)
        await db.metaWorkspaceGrant.update({
          where: { userId: editor.id },
          data: { permission: "VIEW" },
        });
      return Response.json({
        data: [
          ...(multiPages
            ? ["322", "323"].map((id) => ({
                id,
                name: `QA Page ${id}`,
                tasks: ["CREATE_CONTENT"],
                access_token: "synthetic-page-token",
                instagram_business_account: {
                  id: "ig" + id,
                  username: "qa" + id,
                },
              }))
            : []),
          {
            id: "321",
            name: "QA Page",
            tasks: ["CREATE_CONTENT"],
            access_token: "synthetic-page-token",
            instagram_business_account: { id: "456", username: "qa" },
          },
        ],
      });
    }
    if (
      ["321", "322", "323"].includes(edge) &&
      url.searchParams.get("fields") === "id,whatsapp_number"
    ) {
      contactReadCount++;
      assert.equal(
        new Headers(init?.headers).get("authorization"),
        "Bearer synthetic-social-token",
      );
      if (numberReadDenied)
        return Response.json(
          { error: { code: 10, message: "denied" } },
          { status: 403 },
        );
      return Response.json({
        id: edge,
        whatsapp_number: multiPages ? pagePhones[edge] : linkedWhatsapp,
        has_whatsapp_number: multiPages ? true : !!linkedWhatsapp,
      });
    }
    if (url.searchParams.get("fields") === "call_to_action") {
      if (contactResult === "readDenied")
        return Response.json(
          { error: { code: 10, message: "denied" } },
          { status: 403 },
        );
      return Response.json(
        contactResult === "confirmed" || contactResult === "emptyLink"
          ? {
              call_to_action: {
                type: "WHATSAPP_MESSAGE",
                value:
                  contactResult === "emptyLink"
                    ? { link: "" }
                    : remotePage.has(edge) || linkedWhatsapp
                      ? {
                          link: `https://wa.me/${remotePage.has(edge) ? pagePhones[remotePage.get(edge)!] : linkedWhatsapp}`,
                        }
                      : { app_destination: "WHATSAPP" },
              },
            }
          : {},
      );
    }
    if (method === "POST" && edge === "321/feed" && body.call_to_action) {
      if (contactResult === "rejected")
        return Response.json(
          { error: { code: 100, message: "not supported" } },
          { status: 400 },
        );
      if (contactResult === "unknown") throw Error("synthetic missing receipt");
    }
    if (edge.endsWith("/call_to_actions")) {
      pageActionReads++;
      return Response.json({
        data: configuredPageAction
          ? [
              {
                id: "999",
                status: "ACTIVE",
                type: "MESSAGE",
                from: { id: edge.split("/")[0] },
                web_url: "https://wa.me/57999111222",
              },
            ]
          : [],
      });
    }
    if (method === "POST") {
      if (behavior === "network") throw Error("simulated lost response");
      if (behavior === "reject")
        return Response.json(
          { error: { code: 100, message: "invalid" } },
          { status: 400 },
        );
      if (behavior === "quota")
        return Response.json(
          { error: { code: 4, message: "limited" } },
          { status: 429, headers: { "retry-after": "60" } },
        );
      if (disableFailure && body.comment_enabled === "false")
        return Response.json(
          { error: { code: 10, message: "denied" } },
          { status: 403 },
        );
      const receipt =
        edge.endsWith("/photos") && body.published === "true"
          ? { post_id: `321_${++counter}` }
          : { id: String(++counter) };
      if (multiPages && edge.endsWith("/feed") && "id" in receipt)
        remotePage.set(receipt.id!, edge.split("/")[0]);
      return Response.json(receipt);
    }
    if (url.searchParams.get("fields") === "status_code")
      return Response.json({
        status_code: pending ? "IN_PROGRESS" : "FINISHED",
      });
    if (url.searchParams.get("fields")?.startsWith("status,"))
      return Response.json({
        status: { video_status: videoPending ? "processing" : "ready" },
        permalink_url: `https://www.facebook.com/${edge}`,
      });
    if (url.searchParams.get("fields")?.startsWith("is_published"))
      return Response.json({
        is_published: true,
        permalink_url: `https://www.facebook.com/${edge}`,
      });
    return Response.json({
      permalink: `https://www.instagram.com/p/${edge}/`,
      is_comment_enabled: false,
    });
  };
  const input = (extra: Record<string, unknown> = {}) => ({
    requestId: randomUUID(),
    categoryId: category.id,
    authorizationId: auth.id,
    pageId: "321",
    platforms: ["FACEBOOK"],
    mode: "INDIVIDUAL",
    variationIds: [variations[0].id],
    caption: "Texto QA",
    times: [new Date(Date.now() + 300000).toISOString()],
    timezone: "America/Lima",
    consent: true,
    ...extra,
  });
  async function posts(batchId: string) {
    return db.$queryRaw<
      any[]
    >`SELECT * FROM "SocialPublication" WHERE "batchId"=${batchId} ORDER BY platform`;
  }
  async function makeDue(id: string) {
    await db.$executeRaw`UPDATE "SocialPublication" SET "scheduledAt"=NOW()-INTERVAL '1 minute',"nextAttemptAt"=NOW()-INTERVAL '1 second' WHERE "batchId"=${id}`;
  }
  async function clearPacing() {
    await db.metaApiQuota.deleteMany();
  }
  async function work(id: string) {
    await clearPacing();
    await makeDue(id);
    await runSocialPublications();
    return (await posts(id))[0];
  }
  const writes = () => calls.filter((c) => c.method === "POST");
  try {
    await t.test(
      "scoped destinations redact tokens and publishing authorization leaves Ads intact",
      async () => {
        const targets = await publishingTargets(owner, auth.id);
        assert.equal(targets.pages[0].instagramId, "456");
        assert(!JSON.stringify(targets).includes("token"));
        assert.equal(
          (
            await db.metaConnection.findUniqueOrThrow({
              where: { id: connection.id },
            })
          ).encryptedToken,
          "advertising-token-unchanged",
        );
        await assert.rejects(
          () => publicationContext(advisor),
          /edición|estudio/,
        );
        await assert.rejects(
          () => listPublications(outsider, category.id),
          /acceso/,
        );
        await assert.rejects(
          () => publishingTargets(editor, auth.id),
          /Autoriza/,
        );
        const g = await socialGraph(owner, auth.id);
        await assert.rejects(
          () => g.call("POST", "https://evil.invalid"),
          /permitido/,
        );
      },
    );

    await t.test(
      "all authorized pages beyond the former 100 limit are returned; publishing stops at its chosen page",
      async () => {
        paged = true;
        try {
          await clearPacing();
          const before = calls.length;
          const result = await publishingTargets(owner, auth.id);
          assert.equal(result.pages.length, 125);
          assert.equal(result.pages.at(-1)?.id, "10125");
          assert.equal(calls.length - before, 6);
          assert(!JSON.stringify(result).includes("synthetic-page-token"));
          await clearPacing();
          const g = await socialGraph(owner, auth.id),
            first = calls.length;
          const subset = await g.pages("10002");
          assert(subset.some((p) => p.id === "10002"));
          assert.equal(calls.length - first, 1);
        } finally {
          paged = false;
        }
      },
    );
    let batch: any;
    await t.test(
      "future scheduling, idempotency, retained copy and scoped public delivery",
      async () => {
        const body = input();
        batch = await preparePublications(owner, body);
        assert.equal(batch.status, "READY");
        assert.equal((await preparePublications(owner, body)).id, batch.id);
        await assert.rejects(
          () => preparePublications(owner, { ...body, caption: "changed" }),
          /otros datos/,
        );
        assert.equal(writes().length, 0);
        assert.equal((await posts(batch.id)).length, 1);
        assert.equal(await runSocialPublications(), false);
        const [m] = await db.$queryRaw<
          SocialMedia[]
        >`SELECT * FROM "SocialPublicationMedia" WHERE "batchId"=${batch.id}`;
        assert.notEqual(m.path, variations[0].path);
        const info = await sharp(await load(m.path)).metadata();
        assert.equal(info.format, "jpeg");
        assert.equal(info.height, 1350);
        assert.equal(info.width, 1080);
        const url = publicMediaURL(m);
        const valid = await mediaGET(new Request(url), {
          params: Promise.resolve({ id: m.id }),
        });
        assert.equal(valid.status, 200);
        assert.equal(
          (
            await mediaGET(
              new Request(url.replace(/token=.*/, "token=" + "x".repeat(43))),
              { params: Promise.resolve({ id: m.id }) },
            )
          ).status,
          404,
        );
        assert.equal(
          (await publicationRequest(owner, body.requestId)).status,
          "READY",
        );
        await assert.rejects(
          () => publicationRequest(editor, body.requestId),
          /encontrada/,
        );
      },
    );
    await t.test(
      "concurrent workers publish a Facebook image once and confirm receipt",
      async () => {
        await clearPacing();
        await makeDue(batch.id);
        await Promise.all([runSocialPublications(), runSocialPublications()]);
        const [p] = await posts(batch.id);
        assert.equal(p.status, "PUBLISHED");
        assert.match(p.permalink, /facebook/);
        assert(Number.isFinite(Date.parse(p.steps.publicationConfirmedAt)));
        assert.equal(writes().length, 1);
        assert.equal(writes()[0].body.published, "true");
        assert.equal((await posts(batch.id)).length, 1);
      },
    );
    await t.test(
      "Immediate and delayed jobs preserve keyed captions, selection and idempotent receipts",
      async () => {
        await clearPacing();
        const ids = [variations[1].id, variations[0].id];
        const body = input({
          variationIds: ids,
          times: [],
          deliveries: [
            { variationId: ids[0], mode: "NOW" },
            { variationId: ids[1], mode: "DELAY", delayMinutes: 120 },
          ],
          captionMode: "PER_RESOURCE",
          resourceCaptions: [
            { variationId: ids[1], caption: "Later caption" },
            { variationId: ids[0], caption: "Immediate caption" },
          ],
        });
        const started = Date.now(),
          b = await preparePublications(owner, body);
        let saved = await posts(b.id);
        assert.equal(saved.length, 2);
        const first = saved.find((p) => p.caption === "Immediate caption"),
          later = saved.find((p) => p.caption === "Later caption");
        assert(first && later);
        const snapshots = await db.$queryRaw<
          any[]
        >`SELECT id,"sourceId" FROM "SocialPublicationMedia" WHERE "batchId"=${b.id}`;
        const source = (id: string) =>
          snapshots.find((m) => m.id === id)?.sourceId;
        assert.deepEqual(first.mediaIds.map(source), [ids[0]]);
        assert.deepEqual(later.mediaIds.map(source), [ids[1]]);
        assert(
          first.scheduledAt.valueOf() >= started &&
            first.scheduledAt.valueOf() <= Date.now(),
        );
        assert.equal(
          later.scheduledAt.valueOf() - first.scheduledAt.valueOf(),
          7200000,
        );
        assert.equal((await preparePublications(owner, body)).id, b.id);
        assert.equal((await posts(b.id)).length, 2);
        await clearPacing();
        await runSocialPublications();
        saved = await posts(b.id);
        assert.equal(saved.find((p) => p.id === first.id).status, "PUBLISHED");
        assert.equal(saved.find((p) => p.id === later.id).status, "SCHEDULED");
        const listed = await listPublications(owner, category.id);
        assert(listed.find((p) => p.id === first.id).publicationConfirmedAt);
        await changePublication(owner, later.id, {
          revision: later.revision,
          action: "cancel",
        });
      },
    );
    await t.test(
      "Facebook image album attaches uploaded images in selected order",
      async () => {
        const b = await preparePublications(
          owner,
          input({
            mode: "CAROUSEL",
            variationIds: variations.slice(0, 2).map((v) => v.id),
          }),
        );
        const before = writes().length;
        assert.equal((await work(b.id)).status, "PUBLISHED");
        const w = writes().slice(before);
        assert.deepEqual(
          w.map((c) => c.edge),
          ["321/photos", "321/photos", "321/feed"],
        );
        assert.equal(w[0].body.published, "false");
        assert.equal(JSON.parse(w[2].body.attached_media).length, 2);
      },
    );
    await t.test(
      "Facebook video processing resumes by receipt without a second upload",
      async () => {
        videoPending = true;
        const b = await preparePublications(
            owner,
            input({ variationIds: [variations[2].id] }),
          ),
          before = writes().length;
        let p = await work(b.id);
        assert.equal(p.status, "SCHEDULED");
        assert(p.remoteId);
        videoPending = false;
        p = await work(b.id);
        assert.equal(p.status, "PUBLISHED");
        assert.equal(writes().length - before, 1);
        assert.equal(writes().at(-1)?.edge, "321/videos");
      },
    );
    await t.test(
      "Instagram carousel resumes containers and flags unconfirmed comment control",
      async () => {
        pending = true;
        const b = await preparePublications(
          owner,
          input({
            mode: "CAROUSEL",
            variationIds: variations.slice(0, 2).map((v) => v.id),
            platforms: ["INSTAGRAM"],
            instagramId: "456",
            disableInstagramComments: true,
          }),
        );
        const before = writes().length;
        let p = await work(b.id);
        assert.equal(p.status, "SCHEDULED");
        assert.equal(writes().length - before, 2);
        pending = false;
        disableFailure = true;
        p = await work(b.id);
        assert.equal(p.status, "PUBLISHED_WARNING");
        assert(Number.isFinite(Date.parse(p.steps.publicationConfirmedAt)));
        assert(p.remoteId);
        const w = writes().slice(before);
        assert.equal(w.filter((c) => c.edge === "456/media_publish").length, 1);
        assert.equal(
          w.filter((c) => c.body.is_carousel_item === "true").length,
          2,
        );
        assert.equal(
          w.find((c) => c.body.media_type === "CAROUSEL")?.body.children !==
            undefined,
          true,
        );
        disableFailure = false;
      },
    );
    await t.test(
      "Instagram single image and Reel have independent confirmed jobs",
      async () => {
        for (const v of [variations[0], variations[2]]) {
          const b = await preparePublications(
            owner,
            input({
              variationIds: [v.id],
              platforms: ["INSTAGRAM"],
              instagramId: "456",
            }),
          );
          assert.equal((await work(b.id)).status, "PUBLISHED");
        }
        assert(
          writes().some(
            (c) => c.body.media_type === "REELS" && c.body.video_url,
          ),
        );
      },
    );
    await t.test(
      "a known processing timeout can be retried with a fresh processing window",
      async () => {
        pending = true;
        const b = await preparePublications(
          owner,
          input({ platforms: ["INSTAGRAM"], instagramId: "456" }),
        );
        let p = await work(b.id);
        assert.equal(p.status, "SCHEDULED");
        await db.$executeRaw`UPDATE "SocialPublication" SET steps=jsonb_set(steps,'{processingStartedAt}',to_jsonb((NOW()-INTERVAL '3 hours')::text)) WHERE id=${p.id}`;
        p = await work(b.id);
        assert.equal(p.status, "FAILED");
        pending = false;
        await changePublication(owner, p.id, {
          revision: p.revision,
          action: "retry",
        });
        p = await work(b.id);
        assert.equal(p.status, "PUBLISHED");
      },
    );
    await t.test(
      "lost provider response is uncertain and cannot be retried automatically or manually",
      async () => {
        const b = await preparePublications(owner, input());
        behavior = "network";
        const p = await work(b.id);
        assert.equal(p.status, "UNCERTAIN");
        behavior = "ok";
        const before = writes().length;
        await clearPacing();
        assert.equal(await runSocialPublications(), false);
        assert.equal(writes().length, before);
        await assert.rejects(
          () =>
            changePublication(owner, p.id, {
              revision: p.revision,
              action: "retry",
            }),
          /incierto/,
        );
      },
    );
    await t.test(
      "known refusal permits explicit revision-checked retry",
      async () => {
        const b = await preparePublications(owner, input());
        behavior = "reject";
        let p = await work(b.id);
        assert.equal(p.status, "FAILED");
        behavior = "ok";
        await assert.rejects(
          () =>
            changePublication(owner, p.id, {
              revision: p.revision - 1,
              action: "retry",
            }),
          /cambió/,
        );
        await changePublication(owner, p.id, {
          revision: p.revision,
          action: "retry",
        });
        p = await work(b.id);
        assert.equal(p.status, "PUBLISHED");
      },
    );
    await t.test(
      "permission revocation during the page read prevents final publication",
      async () => {
        const a = (await publicationContext(editor)).authorizations[0];
        const b = await preparePublications(
          editor,
          input({ authorizationId: a.id }),
        );
        revocation = true;
        const before = writes().length;
        const p = await work(b.id);
        revocation = false;
        assert.equal(p.status, "FAILED");
        assert.equal(writes().length, before);
        await db.metaWorkspaceGrant.update({
          where: { userId: editor.id },
          data: { permission: "EDIT" },
        });
      },
    );
    await t.test(
      "quota preserves schedule and a cancelled job does not publish",
      async () => {
        const b = await preparePublications(owner, input());
        behavior = "quota";
        let p = await work(b.id);
        assert.equal(p.status, "SCHEDULED");
        assert.equal(p.remoteId, null);
        behavior = "ok";
        await changePublication(owner, p.id, {
          revision: p.revision,
          action: "cancel",
        });
        await makeDue(b.id);
        assert.equal(await runSocialPublications(), false);
        await assert.rejects(
          () =>
            changePublication(owner, p.id, {
              revision: p.revision,
              action: "cancel",
            }),
          /cambió/,
        );
        await clearPacing();
      },
    );
    await t.test(
      "stale execution becomes uncertain, expired copies disappear without deleting originals",
      async () => {
        const b = await preparePublications(owner, input());
        await db.$executeRaw`UPDATE "SocialPublication" SET status='PUBLISHING',"leaseAt"=NOW()-INTERVAL '21 minutes',"leaseToken"='old' WHERE "batchId"=${b.id}`;
        await runSocialPublications();
        assert.equal((await posts(b.id))[0].status, "UNCERTAIN");
        const [m] = await db.$queryRaw<
          SocialMedia[]
        >`SELECT * FROM "SocialPublicationMedia" WHERE "batchId"=${b.id}`;
        await db.$executeRaw`UPDATE "SocialPublicationMedia" SET "expiresAt"=NOW()-INTERVAL '1 second' WHERE id=${m.id}`;
        assert.equal(
          (
            await mediaGET(new Request(publicMediaURL(m)), {
              params: Promise.resolve({ id: m.id }),
            })
          ).status,
          404,
        );
        assert.equal(await cleanupSocialMedia(), 1);
        assert((await load(variations[0].path)).length > 0);
      },
    );
    await t.test(
      "Text-link alternative revalidates the same Page number before preparation and publication",
      async () => {
        await db.rateLimit.deleteMany({
          where: { key: "social:prepare:" + owner.id },
        });
        await clearPacing();
        const before = writes().length;
        await assert.rejects(
          () => preparePublications(owner, input({ whatsapp: "57999111222" })),
          /no coincide/,
        );
        assert.equal(writes().length, before);
        await clearPacing();
        const b = await preparePublications(
          owner,
          input({ whatsapp: linkedWhatsapp }),
        );
        linkedWhatsapp = "57999111222";
        const stopped = await work(b.id);
        assert.equal(stopped.status, "FAILED");
        assert.equal(writes().length, before);
        assert.match(stopped.error, /no coincide/);
        linkedWhatsapp = "51987654321";
        await clearPacing();
        const valid = await preparePublications(
          owner,
          input({ whatsapp: linkedWhatsapp }),
        );
        const posted = await work(valid.id);
        assert.equal(posted.status, "PUBLISHED");
        assert.match(posted.caption, /WhatsApp: https:\/\/wa.me\/51987654321/);
      },
    );
    await t.test(
      "WhatsApp contact is scoped to current page and publication payload, not ads",
      async () => {
        await clearPacing();
        const readsBefore = contactReadCount;
        const c = await publishingWhatsapp(owner, auth.id, "321");
        assert.equal(c.number, linkedWhatsapp);
        assert(!JSON.stringify(c).includes("token"));
        await assert.rejects(
          () => publishingWhatsapp(editor, auth.id, "321"),
          /Autoriza/,
        );
        await assert.rejects(
          () => publishingWhatsapp(owner, auth.id, "999"),
          /autorizada/,
        );
        const before = writes().length;
        const b = await preparePublications(
          owner,
          input({ nativeWhatsapp: linkedWhatsapp }),
        );
        const p = await work(b.id),
          w = writes().slice(before);
        assert.equal(p.status, "PUBLISHED");
        assert.equal(p.steps.whatsappStatus, "CONFIRMED");
        assert(p.steps.publicationConfirmedAt);
        assert.deepEqual(
          w.map((c) => c.edge),
          ["321/photos", "321/feed"],
        );
        assert.equal(w[0].body.published, "false");
        assert.equal(w[1].body.cta_type, "WHATSAPP_MESSAGE");
        assert.equal(p.steps.whatsappRequest.format, "PAGE_FEED_CTA_V5");
        assert(!JSON.stringify(p.steps.whatsappRequest).includes("token"));
        assert.equal(w[1].body.cta_link, `https://wa.me/${linkedWhatsapp}`);
        assert.deepEqual(JSON.parse(String(w[1].body.call_to_action)), {
          type: "WHATSAPP_MESSAGE",
          value: { link: `https://wa.me/${linkedWhatsapp}` },
        });
        const listed = (await listPublications(owner, category.id)).find(
          (row) => row.id === p.id,
        );
        assert.equal(listed.whatsappRequested, true);
        assert.equal(listed.whatsappStatus, "CONFIRMED");
        assert.equal(
          contactReadCount,
          readsBefore + 1,
          "Only explicit diagnostic reads phone metadata",
        );
      },
    );
    await t.test(
      "Observed empty-link WhatsApp confirms Page-default posts without republishing, not explicit phones",
      async () => {
        contactResult = "emptyLink";
        await db.rateLimit.deleteMany({
          where: { key: "social:prepare:" + owner.id },
        });
        await clearPacing();
        const b = await preparePublications(
          owner,
          input({ nativeWhatsapp: true }),
        );
        const p = await work(b.id);
        assert.equal(p.status, "PUBLISHED");
        assert.equal(p.steps.whatsappDiagnostic.result, "CONFIRMED");
        assert.equal(p.steps.whatsappDiagnostic.number, null);
        const before = writes().length;
        await clearPacing();
        const check = await checkPublicationWhatsapp(owner, p.id);
        assert.equal(check.whatsappStatus, "CONFIRMED");
        assert.equal(writes().length, before);
        await clearPacing();
        const explicit = await preparePublications(
          owner,
          input({ nativeWhatsapp: linkedWhatsapp }),
        );
        const strict = await work(explicit.id);
        assert.equal(strict.status, "PUBLISHED_WARNING");
        assert.equal(strict.steps.whatsappStatus, "UNCONFIRMED");
        contactResult = "confirmed";
      },
    );
    await t.test(
      "Missing or inaccessible Page phone metadata does not block the native request",
      async () => {
        await db.rateLimit.deleteMany({
          where: { key: "social:prepare:" + owner.id },
        });
        for (const denied of [false, true]) {
          linkedWhatsapp = "";
          numberReadDenied = denied;
          await clearPacing();
          await assert.rejects(
            () => publishingWhatsapp(owner, auth.id, "321"),
            denied ? /código 10/ : /no devolvió/,
          );
          const reads = contactReadCount,
            before = writes().length;
          await clearPacing();
          const b = await preparePublications(
            owner,
            input({ nativeWhatsapp: true }),
          );
          const p = await work(b.id);
          assert.equal(p.status, "PUBLISHED");
          assert.equal(p.steps.whatsappStatus, "CONFIRMED");
          assert.equal(contactReadCount, reads);
          const feed = writes()
            .slice(before)
            .find((c) => c.edge === "321/feed");
          assert(feed);
          assert.deepEqual(JSON.parse(String(feed.body.call_to_action)), {
            type: "WHATSAPP_MESSAGE",
            value: { link: "" },
          });
        }
        linkedWhatsapp = "51987654321";
        numberReadDenied = false;
        await clearPacing();
        const before = writes().length;
        await assert.rejects(
          () =>
            preparePublications(
              owner,
              input({ nativeWhatsapp: true, variationIds: [variations[2].id] }),
            ),
          /videos/,
        );
        assert.equal(writes().length, before);
      },
    );
    await t.test(
      "WhatsApp explicit rejection and missing receipt never fall back to a plain or duplicate post",
      async () => {
        for (const behavior of ["rejected", "unknown"] as const) {
          await db.rateLimit.deleteMany({
            where: { key: "social:prepare:" + owner.id },
          });
          contactResult = behavior;
          await clearPacing();
          const b = await preparePublications(
              owner,
              input({ nativeWhatsapp: linkedWhatsapp }),
            ),
            before = writes().length;
          const p = await work(b.id);
          assert.equal(
            p.status,
            behavior === "rejected" ? "FAILED" : "UNCERTAIN",
          );
          assert.equal(p.remoteId, null);
          assert.equal(
            writes()
              .slice(before)
              .filter((c) => c.edge === "321/feed").length,
            1,
          );
          await clearPacing();
          await runSocialPublications();
          assert.equal(
            writes()
              .slice(before)
              .filter((c) => c.edge === "321/feed").length,
            1,
          );
        }
        contactResult = "confirmed";
      },
    );
    await t.test(
      "Published receipt survives an unconfirmed or inaccessible WhatsApp button",
      async () => {
        for (const result of ["missing", "readDenied"] as const) {
          await db.rateLimit.deleteMany({
            where: { key: "social:prepare:" + owner.id },
          });
          contactResult = result;
          await clearPacing();
          const b = await preparePublications(
              owner,
              input({ nativeWhatsapp: linkedWhatsapp }),
            ),
            before = writes().length;
          const p = await work(b.id);
          assert.equal(p.status, "PUBLISHED_WARNING");
          assert.equal(p.steps.whatsappStatus, "UNCONFIRMED");
          assert(p.steps.publicationConfirmedAt);
          assert(p.permalink);
          assert.match(p.error, /WhatsApp/);
          await clearPacing();
          await runSocialPublications();
          assert.equal(
            writes()
              .slice(before)
              .filter((c) => c.edge === "321/feed").length,
            1,
          );
        }
        contactResult = "confirmed";
      },
    );
    await t.test(
      "Page folders are private, revision checked, and never grant publication permission",
      async () => {
        const id = randomUUID(),
          f = {
            id,
            name: "Colombia",
            pageIds: ["321", "322", "323"],
            revision: 0,
          };
        let rows = await savePublicationPageFolder(owner, auth.id, f);
        assert.equal(rows[0].id, id);
        await assert.rejects(
          () => savePublicationPageFolder(editor, auth.id, f),
          /Autoriza/,
        );
        const editorAuth = (await publicationContext(editor)).authorizations[0];
        assert.deepEqual(
          await publicationPageFolders(editor, editorAuth.id),
          [],
        );
        await assert.rejects(
          () =>
            savePublicationPageFolder(editor, editorAuth.id, {
              ...f,
              revision: 1,
            }),
          /cambió/,
        );
        await assert.rejects(
          () =>
            deletePublicationPageFolder(editor, editorAuth.id, id, {
              revision: 1,
            }),
          /cambió/,
        );
        await assert.rejects(
          () =>
            savePublicationPageFolder(owner, auth.id, {
              ...f,
              pageIds: ["321", "321"],
              revision: 1,
            }),
          /repetidas/,
        );
        rows = await savePublicationPageFolder(owner, auth.id, {
          ...f,
          name: "Latinoamérica",
          revision: 1,
        });
        assert.equal(rows[0].revision, 2);
        await assert.rejects(
          () =>
            savePublicationPageFolder(owner, auth.id, { ...f, revision: 1 }),
          /cambió/,
        );
        await assert.rejects(
          () =>
            deletePublicationPageFolder(owner, auth.id, id, { revision: 1 }),
          /cambió/,
        );
        assert.deepEqual(
          await deletePublicationPageFolder(owner, auth.id, id, {
            revision: 2,
          }),
          [],
        );
      },
    );
    await t.test(
      "Three resources across three Pages create nine scoped jobs and only three snapshots",
      async () => {
        await db.rateLimit.deleteMany({
          where: { key: "social:prepare:" + owner.id },
        });
        multiPages = true;
        await clearPacing();
        const body = input({
          variationIds: variations.map((v) => v.id),
          destinations: [
            { pageId: "321" },
            { pageId: "322" },
            { pageId: "323" },
          ],
          times: [],
          deliveries: variations.map((v) => ({
            variationId: v.id,
            mode: "NOW",
          })),
        });
        const b = await preparePublications(owner, body),
          saved = await posts(b.id);
        assert.equal(b.count, 9);
        assert.equal(saved.length, 9);
        for (const id of ["321", "322", "323"])
          assert.equal(saved.filter((p) => p.pageId === id).length, 3);
        const media = await db.$queryRaw<
          any[]
        >`SELECT * FROM "SocialPublicationMedia" WHERE "batchId"=${b.id}`;
        assert.equal(media.length, 3);
        assert.equal((await preparePublications(owner, body)).id, b.id);
        assert.equal((await posts(b.id)).length, 9);
        const history = await listPublications(owner, category.id);
        assert.equal(
          history.find((p) => p.id === saved.find((p) => p.pageId === "322").id)
            .pageName,
          "QA Page 322",
        );
        for (const p of saved)
          await changePublication(owner, p.id, {
            revision: p.revision,
            action: "cancel",
          });
        await clearPacing();
        const before = writes().length;
        await assert.rejects(
          () =>
            preparePublications(
              owner,
              input({ destinations: [{ pageId: "321" }, { pageId: "999" }] }),
            ),
          /999/,
        );
        assert.equal(writes().length, before);
        multiPages = false;
      },
    );
    await t.test(
      "Each Page uses its own default WhatsApp and shows its own optional number",
      async () => {
        await db.rateLimit.deleteMany({
          where: { key: "social:prepare:" + owner.id },
        });
        multiPages = true;
        for (const id of ["321", "322", "323"]) {
          await clearPacing();
          assert.equal(
            (await publishingWhatsapp(owner, auth.id, id)).number,
            pagePhones[id],
          );
        }
        await clearPacing();
        const reads = contactReadCount,
          before = writes().length;
        const b = await preparePublications(
          owner,
          input({
            nativeWhatsapp: true,
            destinations: [
              { pageId: "321" },
              { pageId: "322" },
              { pageId: "323" },
            ],
          }),
        );
        await makeDue(b.id);
        for (let i = 0; i < 3; i++) {
          await clearPacing();
          await runSocialPublications();
        }
        const result = await posts(b.id);
        assert.equal(result.length, 3);
        assert(
          result.every(
            (p) =>
              p.status === "PUBLISHED" &&
              p.steps.whatsappStatus === "CONFIRMED",
          ),
        );
        assert.equal(contactReadCount, reads);
        const feed = writes()
          .slice(before)
          .filter((c) => c.edge.endsWith("/feed"));
        assert.equal(feed.length, 3);
        assert.deepEqual(
          new Set(feed.map((c) => c.edge)),
          new Set(["321/feed", "322/feed", "323/feed"]),
        );
        assert(
          feed.every(
            (c) =>
              c.body.cta_link === "" &&
              JSON.parse(String(c.body.call_to_action)).value.link === "",
          ),
        );
        multiPages = false;
        remotePage.clear();
      },
    );
    await t.test(
      "Single image and gallery request Page-default WhatsApp without looking up phone metadata",
      async () => {
        for (const mode of ["INDIVIDUAL", "CAROUSEL"] as const) {
          await db.rateLimit.deleteMany({
            where: { key: "social:prepare:" + owner.id },
          });
          await clearPacing();
          const reads = contactReadCount,
            before = writes().length;
          const b = await preparePublications(
            owner,
            input({
              nativeWhatsapp: true,
              mode,
              variationIds:
                mode === "CAROUSEL"
                  ? variations.slice(0, 2).map((v) => v.id)
                  : [variations[0].id],
            }),
          );
          const p = await work(b.id),
            feed = writes()
              .slice(before)
              .filter((c) => c.edge === "321/feed");
          assert.equal(p.status, "PUBLISHED");
          assert.equal(feed.length, 1);
          assert.equal(feed[0].body.cta_type, "WHATSAPP_MESSAGE");
          assert.equal(feed[0].body.cta_link, "");
          assert.deepEqual(JSON.parse(String(feed[0].body.call_to_action)), {
            type: "WHATSAPP_MESSAGE",
            value: { link: "" },
          });
          assert.equal(p.steps.whatsappNumberSource, "PAGE_DEFAULT");
          assert.equal(p.steps.whatsappLinkedNumber, undefined);
          assert.equal(
            JSON.parse(String(feed[0].body.attached_media)).length,
            mode === "CAROUSEL" ? 2 : 1,
          );
          assert.equal(contactReadCount, reads);
        }
      },
    );
    await t.test(
      "Existing publication WhatsApp can be checked with remote reads only and scoped ownership",
      async () => {
        await db.rateLimit.deleteMany({
          where: { key: "social:prepare:" + owner.id },
        });
        await clearPacing();
        const b = await preparePublications(
          owner,
          input({ nativeWhatsapp: true }),
        );
        const p = await work(b.id);
        assert.equal(p.status, "PUBLISHED");
        const before = writes().length;
        contactResult = "missing";
        await clearPacing();
        const missing = await checkPublicationWhatsapp(owner, p.id);
        assert.equal(missing.whatsappStatus, "UNCONFIRMED");
        assert.equal(missing.diagnostic.result, "NO_ACTION");
        assert(missing.permalink?.includes("/posts/"));
        assert.equal(writes().length, before);
        await assert.rejects(
          () => checkPublicationWhatsapp(editor, p.id),
          /no encontrada/,
        );
        contactResult = "readDenied";
        await clearPacing();
        const denied = await checkPublicationWhatsapp(owner, p.id);
        assert.equal(denied.diagnostic.graphCode, 10);
        assert.equal(denied.diagnostic.result, "READ_REFUSED");
        contactResult = "confirmed";
        await clearPacing();
        const found = await checkPublicationWhatsapp(owner, p.id);
        assert.equal(found.whatsappStatus, "CONFIRMED");
        assert.equal(writes().length, before);
        await db.$executeRaw`UPDATE "SocialPublication" SET permalink='https://www.facebook.com/photo/?fbid=1564335565809048' WHERE id=${p.id}`;
        const history = (await listPublications(owner, category.id)).find(
          (row) => row.id === p.id,
        );
        assert(history.permalink.includes("/posts/"));
        assert(
          history.whatsappDiagnostic.scopes.includes("pages_manage_posts"),
        );
      },
    );
    await t.test(
      "Configured Page action resolves a linked WhatsApp without declaring the post button confirmed",
      async () => {
        await db.rateLimit.deleteMany({
          where: { key: "social:prepare:" + owner.id },
        });
        await clearPacing();
        linkedWhatsapp = "";
        configuredPageAction = true;
        contactResult = "missing";
        const metadata = await publishingWhatsapp(owner, auth.id, "321", true);
        assert.equal(metadata.number, "57999111222");
        assert.equal(metadata.contact?.source, "PAGE_ACTION");
        await clearPacing();
        const b = await preparePublications(
            owner,
            input({ nativeWhatsapp: true }),
          ),
          before = writes().length;
        const p = await work(b.id);
        assert.equal(p.status, "PUBLISHED_WARNING");
        assert.equal(p.steps.whatsappStatus, "UNCONFIRMED");
        assert.equal(p.steps.whatsappLinkedNumber, undefined);
        const feed = writes()
          .slice(before)
          .find((c) => c.edge === "321/feed");
        assert(feed);
        assert.equal(feed.body.cta_link, "");
        await clearPacing();
        const beforeCheck = writes().length;
        const checked = await checkPublicationWhatsapp(owner, p.id);
        assert.equal(checked.diagnostic.pageContact?.source, "PAGE_ACTION");
        assert.equal(checked.diagnostic.result, "NO_ACTION");
        assert.equal(writes().length, beforeCheck);
        assert(pageActionReads > 0);
        const g = await socialGraph(owner, auth.id);
        await assert.rejects(
          () => g.call("POST", "321/call_to_actions"),
          /lectura/,
        );
        linkedWhatsapp = "51987654321";
        configuredPageAction = false;
        contactResult = "confirmed";
      },
    );
    await t.test(
      "OAuth publishing asks dedicated scopes with an authenticated session",
      async () => {
        const token = "social-session-test";
        await db.session.create({
          data: {
            id: tokenHash(token),
            userId: owner.id,
            expiresAt: new Date(Date.now() + 3600000),
          },
        });
        const r = await beginMarketingOAuth(
          new NextRequest(
            "https://generator.example.invalid/api/meta-ads/connections/x/publishing-oauth",
            {
              method: "POST",
              headers: {
                origin: "https://generator.example.invalid",
                cookie: `session=${token}`,
              },
            },
          ),
          owner,
          connection.id,
          true,
          false,
          true,
        );
        assert.equal(r.status, 200);
        const url = new URL((await r.json()).url);
        assert.match(url.searchParams.get("scope") ?? "", /pages_manage_posts/);
        assert.match(
          url.searchParams.get("scope") ?? "",
          /instagram_content_publish/,
        );
        assert(!url.searchParams.get("scope")?.includes("ads_management"));
        const cookie = r.cookies.get("meta_marketing_oauth")!.value;
        const callback = new URL(
          "https://generator.example.invalid/api/meta/marketing/oauth/callback",
        );
        callback.searchParams.set("code", "synthetic-code");
        callback.searchParams.set("state", url.searchParams.get("state")!);
        const finished = await finishMarketingOAuth(
          new NextRequest(callback, {
            headers: {
              cookie: `session=${token}; meta_marketing_oauth=${cookie}`,
            },
          }),
        );
        assert.equal(finished.status, 303, await finished.clone().text());
        assert.match(finished.headers.get("location")!, /view=projects/);
        const [saved] = await db.$queryRaw<
          any[]
        >`SELECT * FROM "SocialMetaAuthorization" WHERE id=${auth.id}`;
        assert.equal(saved.revision, 2);
        assert.equal(
          decryptKey(
            saved.encryptedToken,
            `social-meta:${connection.id}:${owner.id}`,
          ),
          "synthetic-social-token-updated",
        );
        assert.notEqual(
          (
            await finishMarketingOAuth(
              new NextRequest(callback, {
                headers: {
                  cookie: `session=${token}; meta_marketing_oauth=${cookie}`,
                },
              }),
            )
          ).status,
          303,
          "OAuth state cannot be replayed",
        );
        assert.equal(
          (
            await db.metaConnection.findUniqueOrThrow({
              where: { id: connection.id },
            })
          ).encryptedToken,
          "advertising-token-unchanged",
        );
      },
    );
  } finally {
    globalThis.fetch = originalFetch;
    const media = await db.$queryRaw<
      SocialMedia[]
    >`SELECT m.* FROM "SocialPublicationMedia" m JOIN "SocialPublicationBatch" b ON b.id=m."batchId" WHERE b."categoryId"=${category.id}`;
    for (const m of media) await remove(m.path).catch(() => {});
    for (const v of variations) await remove(v.path).catch(() => {});
    await db.$executeRaw`DELETE FROM "SocialPublicationBatch" WHERE "categoryId"=${category.id}`;
    await db.$executeRaw`DELETE FROM "SocialMetaAuthorization" WHERE "connectionId"=${connection.id}`;
    await db.metaOAuthState.deleteMany({
      where: { connectionId: connection.id },
    });
    await db.session.deleteMany({
      where: { userId: { in: users.map((u) => u.id) } },
    });
    await db.metaApiQuota.deleteMany();
    await db.metaConnection.delete({ where: { id: connection.id } });
    await db.variation.deleteMany({ where: { subproductId: sub.id } });
    await db.generationJob.deleteMany({ where: { projectId: project.id } });
    await db.subproduct.delete({ where: { id: sub.id } });
    await db.category.delete({ where: { id: category.id } });
    await db.projectMember.deleteMany({ where: { projectId: project.id } });
    await db.project.delete({ where: { id: project.id } });
    await db.metaWorkspaceGrant.deleteMany({
      where: { userId: { in: users.map((u) => u.id) } },
    });
    await db.auditEvent.deleteMany({
      where: { actorId: { in: users.map((u) => u.id) } },
    });
    await db.user.deleteMany({ where: { id: { in: users.map((u) => u.id) } } });
    await db.$disconnect();
  }
});
