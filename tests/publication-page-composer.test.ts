import {
  facebookFeedPermalink,
  facebookPhotoLink,
  facebookPublicationPermalink,
} from "../lib/social-publishing/facebook-post";
import test from "node:test";
import assert from "node:assert/strict";
import {
  scheduleSchema,
  publicationScheduleTimes,
  publicationCaptions,
  validateSchedule,
} from "../lib/social-publishing/policy";
import {
  publicationHistoryState,
  publicationHistoryDelay,
} from "../lib/creative-studio/publication-history";
const now = Date.UTC(2026, 11, 15, 12);
const input = () =>
  scheduleSchema.parse({
    requestId: "11111111-1111-4111-8111-111111111111",
    categoryId: "c",
    authorizationId: "a",
    pageId: "123",
    platforms: ["FACEBOOK"],
    mode: "INDIVIDUAL",
    variationIds: ["b", "a"],
    caption: "Common",
    deliveries: [
      { variationId: "a", mode: "DELAY", delayMinutes: 60 },
      { variationId: "b", mode: "NOW" },
    ],
    timezone: "America/Lima",
    consent: true,
  });
test("Immediate and relative schedules resolve on server in resource order without changing raw commands", () => {
  const b = input(),
    raw = JSON.stringify(b);
  assert.deepEqual(publicationScheduleTimes(b, now), [
    new Date(now).toISOString(),
    new Date(now + 3600000).toISOString(),
  ]);
  assert.deepEqual(publicationScheduleTimes(b, now + 5000), [
    new Date(now + 5000).toISOString(),
    new Date(now + 3605000).toISOString(),
  ]);
  assert.equal(JSON.stringify(b), raw);
  assert.equal(validateSchedule(b, now), "Common");
});
test("Delivery mapping rejects missing, duplicated, foreign, ambiguous and invalid times", () => {
  const b = input();
  for (const deliveries of [
    [b.deliveries![0]],
    [b.deliveries![0], b.deliveries![0]],
    [{ variationId: "x", mode: "NOW" as const }, b.deliveries![0]],
  ])
    assert.throws(() => publicationScheduleTimes({ ...b, deliveries }, now));
  assert.throws(() =>
    publicationScheduleTimes(
      { ...b, times: [new Date(now).toISOString()] },
      now,
    ),
  );
  for (const at of [now - 1, now + 59999, now + 31 * 86400000])
    assert.throws(() =>
      publicationScheduleTimes(
        {
          ...b,
          deliveries: [
            { variationId: "a", mode: "AT", at: new Date(at).toISOString() },
            { variationId: "b", mode: "NOW" },
          ],
        },
        now,
      ),
    );
  assert.throws(() =>
    scheduleSchema.parse({
      ...b,
      deliveries: [{ variationId: "a", mode: "DELAY", delayMinutes: 0 }],
    }),
  );
});
test("Independent captions follow IDs; blank captions and common/carousel compatibility are preserved", () => {
  const b = input();
  const c = {
    ...b,
    captionMode: "PER_RESOURCE" as const,
    resourceCaptions: [
      { variationId: "a", caption: "A" },
      { variationId: "b", caption: "" },
    ],
  };
  assert.deepEqual(publicationCaptions(c), ["", "A"]);
  assert.deepEqual(publicationCaptions({ ...c, variationIds: ["a", "b"] }), [
    "A",
    "",
  ]);
  assert.throws(() => publicationCaptions({ ...c, variationIds: ["a"] }));
  assert.throws(() =>
    publicationCaptions({
      ...c,
      resourceCaptions: [c.resourceCaptions[0], c.resourceCaptions[0]],
    }),
  );
  assert.throws(() => publicationCaptions({ ...c, mode: "CAROUSEL" }));
  assert.throws(() => publicationCaptions({ ...c, captionMode: "COMMON" }));
  assert.deepEqual(publicationCaptions(b), ["Common", "Common"]);
  assert.deepEqual(
    publicationScheduleTimes(
      {
        ...b,
        mode: "CAROUSEL",
        deliveries: [{ variationId: "b", mode: "NOW" }],
      },
      now,
    ),
    [new Date(now).toISOString()],
  );
  assert.throws(() =>
    publicationCaptions({
      ...b,
      caption: "x".repeat(2200),
      whatsapp: "51987654321",
    }),
  );
  const legacy = scheduleSchema.parse({
    ...b,
    deliveries: undefined,
    times: [
      new Date(now + 120000).toISOString(),
      new Date(now + 180000).toISOString(),
    ],
  });
  assert.equal(legacy.captionMode, undefined);
  assert.equal(legacy.resourceCaptions, undefined);
  assert.equal(validateSchedule(legacy, now), "Common");
});
test("History distinguishes receipt from confirmed publication, and only pending work polls", () => {
  const row = {
    id: "p",
    status: "SCHEDULED",
    scheduledAt: new Date(now + 3600000).toISOString(),
  };
  assert.equal(publicationHistoryState(row, now).label, "Programada");
  assert.equal(publicationHistoryDelay([row], now), 60000);
  assert.equal(
    publicationHistoryState(
      { ...row, scheduledAt: new Date(now).toISOString() },
      now,
    ).label,
    "Pendiente de procesamiento",
  );
  assert.equal(
    publicationHistoryDelay([{ ...row, status: "PUBLISHING" }], now),
    5000,
  );
  assert.equal(
    publicationHistoryState({ ...row, remoteId: "123" }, now).label,
    "Meta está procesando",
  );
  assert.equal(
    publicationHistoryState(
      { ...row, status: "PUBLISHED_WARNING", remoteId: "123" },
      now,
    ).confirmed,
    false,
  );
  assert.equal(
    publicationHistoryState(
      {
        ...row,
        status: "PUBLISHED_WARNING",
        publicationConfirmedAt: "invalid",
      },
      now,
    ).confirmed,
    false,
  );
  assert.equal(
    publicationHistoryState(
      {
        ...row,
        status: "PUBLISHED_WARNING",
        publicationConfirmedAt: new Date(now).toISOString(),
      },
      now,
    ).confirmed,
    true,
  );
  assert.equal(
    publicationHistoryState({ ...row, status: "PUBLISHED" }, now).label,
    "Publicada",
  );
  assert.equal(
    publicationHistoryDelay([{ ...row, status: "PUBLISHED" }], now),
    null,
  );
});

test("Multiple destinations preserve explicit audience and reject ambiguous or oversized requests", () => {
  const b = input();
  const multi = scheduleSchema.parse({
    ...b,
    destinations: [{ pageId: b.pageId }, { pageId: "456" }, { pageId: "789" }],
  });
  assert.equal(validateSchedule(multi, now), "Common");
  assert.throws(
    () =>
      validateSchedule(
        { ...multi, destinations: [{ pageId: "123" }, { pageId: "123" }] },
        now,
      ),
    /repetidas/,
  );
  assert.throws(
    () =>
      validateSchedule({ ...multi, destinations: [{ pageId: "456" }] }, now),
    /principal/,
  );
  assert.throws(
    () =>
      validateSchedule(
        { ...multi, platforms: ["INSTAGRAM"], instagramId: "9" },
        now,
      ),
    /principal|Instagram/,
  );
  const ig = {
    ...multi,
    instagramId: "9",
    platforms: ["FACEBOOK", "INSTAGRAM"] as ("FACEBOOK" | "INSTAGRAM")[],
    destinations: [
      { pageId: "123", instagramId: "9" },
      { pageId: "456", instagramId: "9" },
    ],
  };
  assert.throws(() => validateSchedule(ig, now), /distinto/);
  assert.equal(
    validateSchedule(
      {
        ...ig,
        destinations: [
          { pageId: "123", instagramId: "9" },
          { pageId: "456", instagramId: "10" },
        ],
      },
      now,
    ),
    "Common",
  );
  const huge = {
    ...multi,
    variationIds: Array.from({ length: 30 }, (_, i) => "v" + i),
    destinations: Array.from({ length: 11 }, (_, i) => ({
      pageId: i ? "1" + i : "123",
    })),
  };
  assert.throws(() => validateSchedule(huge, now), /300/);
  assert.throws(() =>
    scheduleSchema.parse({
      ...b,
      destinations: Array.from({ length: 31 }, (_, i) => ({
        pageId: String(i),
      })),
    }),
  );
});

test("Confirmed post never hides a requested but missing WhatsApp action", () => {
  const row = {
    id: "p",
    status: "PUBLISHED",
    scheduledAt: new Date(now).toISOString(),
    whatsappRequested: true,
  };
  assert.equal(
    publicationHistoryState(row).label,
    "Publicada · WhatsApp sin confirmar",
  );
  assert.equal(publicationHistoryState(row).tone, "warning");
  assert.equal(publicationHistoryState(row).confirmed, true);
  assert.equal(
    publicationHistoryState({ ...row, whatsappStatus: "CONFIRMED" }).label,
    "Publicada",
  );
  assert.equal(
    publicationHistoryState({
      ...row,
      status: "PUBLISHED_WARNING",
      publicationConfirmedAt: new Date(now).toISOString(),
    }).label,
    "Publicada · WhatsApp sin confirmar",
  );
});

test("WhatsApp link opens the parent feed publication instead of the photo viewer", () => {
  const photo =
      "https://www.facebook.com/photo/?fbid=1564335565809048&set=a.430275952548354",
    page = "131865884050281",
    post = page + "_1564335652475706";
  assert(facebookPhotoLink(photo));
  assert.equal(
    facebookFeedPermalink(page, post),
    `https://www.facebook.com/${page}/posts/1564335652475706`,
  );
  assert.equal(
    facebookPublicationPermalink(page, post, photo, true),
    facebookFeedPermalink(page, post),
  );
  assert.equal(facebookPublicationPermalink(page, post, photo, false), photo);
  assert.equal(facebookFeedPermalink(page, "javascript:invalid"), null);
  assert.equal(facebookPhotoLink("https://evil.invalid/photo/"), false);
});
