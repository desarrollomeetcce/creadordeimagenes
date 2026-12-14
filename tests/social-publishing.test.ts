import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import {
  scheduleSchema,
  validateSchedule,
} from "../lib/social-publishing/policy";
const now = Date.UTC(2026, 11, 14, 12);
const base = () =>
  scheduleSchema.parse({
    requestId: randomUUID(),
    categoryId: "c",
    authorizationId: "a",
    pageId: "123",
    platforms: ["FACEBOOK"],
    mode: "INDIVIDUAL",
    variationIds: ["v"],
    caption: "Diplomado",
    times: [new Date(now + 120000).toISOString()],
    timezone: "America/Lima",
    consent: true,
  });
test("social calendar validates every date, timezone and resource count", () => {
  assert.equal(validateSchedule(base(), now), "Diplomado");
  for (const time of [now + 59999, now + 31 * 86400000])
    assert.throws(
      () =>
        validateSchedule(
          { ...base(), times: [new Date(time).toISOString()] },
          now,
        ),
      /30 días/,
    );
  assert.throws(
    () => validateSchedule({ ...base(), timezone: "Bogus/Zone" }, now),
    /horaria/,
  );
  assert.throws(
    () => validateSchedule({ ...base(), variationIds: ["v", "v"] }, now),
    /repetidos/,
  );
  assert.throws(
    () =>
      validateSchedule({ ...base(), platforms: ["FACEBOOK", "FACEBOOK"] }, now),
    /repetidos/,
  );
  assert.throws(() => validateSchedule({ ...base(), times: [] }, now), /fecha/);
  assert.throws(() => scheduleSchema.parse({ ...base(), times: ["not-date"] }));
  assert.throws(() => scheduleSchema.parse({ ...base(), consent: false }));
  assert.throws(() =>
    scheduleSchema.parse({ ...base(), access_token: "do-not-accept" }),
  );
});
test("carousel and Instagram controls enforce supported destinations", () => {
  assert.throws(
    () => validateSchedule({ ...base(), mode: "CAROUSEL" }, now),
    /2 a 10/,
  );
  const carousel = {
    ...base(),
    mode: "CAROUSEL" as const,
    variationIds: ["a", "b"],
  };
  assert.equal(validateSchedule(carousel, now), "Diplomado");
  assert.throws(
    () =>
      validateSchedule(
        {
          ...carousel,
          variationIds: Array.from({ length: 11 }, (_, i) => String(i)),
        },
        now,
      ),
    /2 a 10/,
  );
  assert.throws(
    () => validateSchedule({ ...base(), platforms: ["INSTAGRAM"] }, now),
    /profesional/,
  );
  assert.throws(
    () => validateSchedule({ ...base(), disableInstagramComments: true }, now),
    /exclusivo/,
  );
});
test("WhatsApp is an explicit caption link and respects the final length", () => {
  assert.equal(
    validateSchedule({ ...base(), whatsapp: "51999999999" }, now),
    "Diplomado\n\nWhatsApp: https://wa.me/51999999999",
  );
  assert.throws(
    () =>
      validateSchedule(
        { ...base(), caption: "x".repeat(2190), whatsapp: "51999999999" },
        now,
      ),
    /2200/,
  );
  assert.throws(() =>
    scheduleSchema.parse({ ...base(), whatsapp: "+51 invalid" }),
  );
});
