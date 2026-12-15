import {
  configuredWhatsappUrl,
  pageActionWhatsappNumbers,
  readPageActionWhatsapp,
} from "../lib/social-publishing/page-action-whatsapp";
import { SocialGraphFailure } from "../lib/social-publishing/graph";
import { MetaQuotaWait } from "../lib/meta-ads/quota";
import test from "node:test";
import assert from "node:assert/strict";
import {
  linkedPageWhatsapp,
  verifyPageWhatsappLink,
  resolveLinkedWhatsapp,
  whatsappDiagnostic,
  normalizeWhatsapp,
  whatsappFeedAction,
  whatsappFeedFields,
  whatsappActionConfirmed,
} from "../lib/social-publishing/whatsapp";
import {
  scheduleSchema,
  validateSchedule,
} from "../lib/social-publishing/policy";
const number = "51987654321";
test("WhatsApp destination uses canonical international phone and does not construct an ad", () => {
  assert.equal(normalizeWhatsapp("+51 (987) 654-321"), number);
  for (const bad of [
    "0000000",
    "51987abc4321",
    "https://wa.me/51987654321",
    "1".repeat(16),
    "-------",
    null,
  ])
    assert.equal(normalizeWhatsapp(bad), null);
  assert.deepEqual(whatsappFeedAction(number), {
    type: "WHATSAPP_MESSAGE",
    value: { link: "https://wa.me/" + number },
  });
  assert.throws(() => whatsappFeedAction("+51 987654321"));
});
test("WhatsApp confirmation requires the native type and the exact authorized destination", () => {
  const action = whatsappFeedAction(number);
  assert(whatsappActionConfirmed(action, number));
  assert(
    whatsappActionConfirmed(
      {
        type: "WHATSAPP_MESSAGE",
        value: { link: "https://api.whatsapp.com/send?phone=" + number },
      },
      number,
    ),
  );
  assert(
    whatsappActionConfirmed(
      { type: "WHATSAPP_MESSAGE", value: { whatsapp_number: "+" + number } },
      number,
    ),
  );
  for (const bad of [
    null,
    {},
    { type: "MESSAGE_PAGE", value: action.value },
    whatsappFeedAction("51999999999"),
    { type: "WHATSAPP_MESSAGE" },
    ...[
      "https://wa.me.evil.test/" + number,
      "http://wa.me/" + number,
      "https://wa.me:444/" + number,
      "https://evil.test/?phone=" + number,
      "https://wa.me/51999999999",
    ].map((link) => ({
      type: "WHATSAPP_MESSAGE",
      value: { link, whatsapp_number: number },
    })),
  ])
    assert.equal(whatsappActionConfirmed(bad, number), false);
});
test("Native WhatsApp requires Facebook; legacy caption links remain independent", () => {
  const base = {
    requestId: "11111111-1111-4111-8111-111111111111",
    categoryId: "c",
    authorizationId: "a",
    pageId: "123",
    platforms: ["FACEBOOK"],
    mode: "INDIVIDUAL",
    variationIds: ["v"],
    caption: "Hello",
    deliveries: [{ variationId: "v", mode: "NOW" }],
    timezone: "America/Lima",
    consent: true,
  };
  const b = scheduleSchema.parse({ ...base, nativeWhatsapp: number });
  assert.equal(validateSchedule(b), "Hello");
  assert.equal(
    validateSchedule(scheduleSchema.parse({ ...base, whatsapp: number })),
    `Hello\n\nWhatsApp: https://wa.me/${number}`,
  );
  assert.equal(
    validateSchedule(
      scheduleSchema.parse({
        ...base,
        nativeWhatsapp: number,
        platforms: ["FACEBOOK", "INSTAGRAM"],
        instagramId: "456",
      }),
    ),
    "Hello",
  );
  assert.throws(
    () =>
      validateSchedule(
        scheduleSchema.parse({
          ...base,
          nativeWhatsapp: number,
          platforms: ["INSTAGRAM"],
          instagramId: "456",
        }),
      ),
    /Facebook/,
  );
  assert.throws(() =>
    scheduleSchema.parse({ ...base, nativeWhatsapp: "javascript:bad" }),
  );
  assert.equal(scheduleSchema.parse(base).nativeWhatsapp, undefined);
});

test("Page WhatsApp verification requires page identity and explicit contact metadata", async () => {
  const page = { id: "123", access_token: "synthetic-secret" };
  const graph = (value: unknown) => ({ call: async () => value }) as any;
  assert.equal(
    await linkedPageWhatsapp(
      graph({
        id: "123",
        whatsapp_number: "+51 987 654 321",
        has_whatsapp_number: true,
      }),
      page,
    ),
    number,
  );
  for (const value of [{ id: "999", whatsapp_number: number }, { id: "123" }])
    await assert.rejects(() => linkedPageWhatsapp(graph(value), page), /Meta/);
});
test("WhatsApp diagnosis distinguishes permission refusal, unsupported metadata and real quota wait", async () => {
  const page = { id: "123", access_token: "synthetic-secret" };
  for (const code of [10, 100, 200]) {
    const graph = {
      call: async () => {
        throw new SocialGraphFailure("hidden provider data", false, code, 400);
      },
    } as any;
    await assert.rejects(
      () => linkedPageWhatsapp(graph, page),
      (e) =>
        e instanceof Error &&
        e.message.includes(String(code)) &&
        !e.message.includes("hidden provider data"),
    );
  }
  const wait = new MetaQuotaWait(new Date(Date.now() + 60000));
  await assert.rejects(
    () =>
      linkedPageWhatsapp(
        {
          call: async () => {
            throw wait;
          },
        } as any,
        page,
      ),
    (e) => e === wait,
  );
  const transport = new SocialGraphFailure("Meta no confirmó la operación.");
  await assert.rejects(
    () =>
      linkedPageWhatsapp(
        {
          call: async () => {
            throw transport;
          },
        } as any,
        page,
      ),
    (e) => e === transport,
  );
});

test("Default Page WhatsApp needs no phone and confirms only the provider native action", () => {
  assert.deepEqual(whatsappFeedAction(true), {
    type: "WHATSAPP_MESSAGE",
    value: { link: "" },
  });
  for (const action of [
    { type: "WHATSAPP_MESSAGE" },
    whatsappFeedAction(true),
    whatsappFeedAction(number),
    { type: "WHATSAPP_MESSAGE", value: { whatsapp_number: number } },
  ])
    assert(whatsappActionConfirmed(action, true));
  for (const action of [
    { type: "MESSAGE_PAGE" },
    {},
    { type: "WHATSAPP_MESSAGE", value: { app_destination: "MESSENGER" } },
    { type: "WHATSAPP_MESSAGE", value: { link: "https://evil.invalid" } },
    { type: "WHATSAPP_MESSAGE", value: { whatsapp_number: "invalid" } },
  ])
    assert.equal(whatsappActionConfirmed(action, true), false);
  const b = scheduleSchema.parse({
    requestId: "11111111-1111-4111-8111-111111111111",
    categoryId: "c",
    authorizationId: "a",
    pageId: "123",
    platforms: ["FACEBOOK"],
    mode: "INDIVIDUAL",
    variationIds: ["v"],
    caption: "Hello",
    nativeWhatsapp: true,
    deliveries: [{ variationId: "v", mode: "NOW" }],
    timezone: "America/Lima",
    consent: true,
  });
  assert.equal(validateSchedule(b), "Hello");
  assert.equal(b.nativeWhatsapp, true);
  assert.throws(() => scheduleSchema.parse({ ...b, nativeWhatsapp: false }));
});

test("Native Page feed includes the documented scalar CTA fields for single images and galleries", () => {
  const defaults = whatsappFeedFields(true);
  assert.equal(defaults.cta_type, "WHATSAPP_MESSAGE");
  assert.equal(defaults.cta_link, "");
  assert.deepEqual(defaults.call_to_action, whatsappFeedAction(true));
  const explicit = whatsappFeedFields(number);
  assert.equal(explicit.cta_link, `https://wa.me/${number}`);
  assert.throws(() => whatsappFeedFields("not-a-phone"));
});

test("Linked phone uses minimal Page fields with the organic user credential, not a Page flag", async () => {
  const calls: any[] = [];
  const g = {
    call: async (...args: any[]) => {
      calls.push(args);
      return {
        id: "123",
        whatsapp_number: "+" + number,
        has_whatsapp_number: false,
      };
    },
  } as any;
  assert.equal(
    await linkedPageWhatsapp(g, {
      id: "123",
      access_token: "do-not-use-page-token",
    }),
    number,
  );
  assert.deepEqual(calls, [["GET", "123", { fields: "id,whatsapp_number" }]]);
  assert.equal(
    await resolveLinkedWhatsapp({ call: async () => ({ id: "123" }) } as any, {
      id: "123",
    }),
    null,
  );
  const quota = new MetaQuotaWait(new Date(Date.now() + 60000));
  await assert.rejects(
    () =>
      resolveLinkedWhatsapp(
        {
          call: async () => {
            throw quota;
          },
        } as any,
        { id: "123" },
      ),
    (e) => e === quota,
  );
  const authError = new SocialGraphFailure("Meta rechazó", false, 190, 400);
  await assert.rejects(
    () =>
      resolveLinkedWhatsapp(
        {
          call: async () => {
            throw authError;
          },
        } as any,
        { id: "123" },
      ),
    (e) => e === authError,
  );
});
test("Button diagnostics expose safe result/type/destination without raw provider data", () => {
  assert.equal(whatsappDiagnostic(null, true).result, "NO_ACTION");
  const d = whatsappDiagnostic(
    {
      type: "MESSAGE_PAGE",
      value: { link: `https://wa.me/${number}?access_token=secret` },
      access_token: "secret",
    },
    true,
  );
  assert.equal(d.result, "DIFFERENT_ACTION");
  assert.equal(d.observedType, "MESSAGE_PAGE");
  assert.equal(d.number, number);
  assert(!JSON.stringify(d).includes("secret"));
  assert.equal(
    whatsappDiagnostic(whatsappFeedAction(number), number).result,
    "CONFIRMED",
  );
});

test("Configured action accepts only active WhatsApp links from the same Page, without guessing generic phone numbers", () => {
  assert.equal(
    configuredWhatsappUrl("https://wa.me/57999111222?text=hello"),
    "57999111222",
  );
  assert.equal(
    configuredWhatsappUrl("whatsapp://send?phone=%2B57999111222"),
    "57999111222",
  );
  for (const url of [
    "https://wa.me.evil.invalid/57999111222",
    "tel:+57999111222",
    "http://wa.me/57999111222",
    "https://evil.invalid/send?phone=57999111222",
  ])
    assert.equal(configuredWhatsappUrl(url), null);
  const row = {
    status: "ACTIVE",
    type: "MESSAGE",
    from: { id: "123" },
    web_url: "https://wa.me/57999111222",
  };
  assert.deepEqual(pageActionWhatsappNumbers([row], "123"), ["57999111222"]);
  assert.deepEqual(
    pageActionWhatsappNumbers(
      [
        { ...row, from: { id: "456" } },
        { ...row, status: "INACTIVE" },
        { status: "ACTIVE", intl_number_with_plus: "+57999111222" },
      ],
      "123",
    ),
    [],
  );
  assert.throws(() => pageActionWhatsappNumbers({}, "123"));
});
test("Action reads reject ambiguity/truncation and preserve auth/quota without any remote write", async () => {
  const row = { status: "ACTIVE", web_url: "https://wa.me/57999111222" },
    calls: any[] = [];
  const graph = (result: any) =>
    ({
      call: async (...args: any[]) => {
        calls.push(args);
        return result;
      },
    }) as any;
  assert.equal(
    (
      await readPageActionWhatsapp(graph({ data: [row] }), {
        id: "123",
        access_token: "synthetic",
      })
    ).number,
    "57999111222",
  );
  assert.equal(calls[0][0], "GET");
  assert.equal(calls[0][1], "123/call_to_actions");
  assert.equal(
    (
      await readPageActionWhatsapp(
        graph({
          data: [row, { ...row, web_url: "https://wa.me/51999111222" }],
        }),
        { id: "123" },
      )
    ).state,
    "AMBIGUOUS",
  );
  assert.equal(
    (
      await readPageActionWhatsapp(
        graph({ data: [row], paging: { next: "unused" } }),
        { id: "123" },
      )
    ).state,
    "INCOMPLETE",
  );
  for (const error of [
    new MetaQuotaWait(new Date(Date.now() + 60000)),
    new SocialGraphFailure("Meta rechazó", false, 190, 400),
  ])
    await assert.rejects(
      () =>
        readPageActionWhatsapp(
          {
            call: async () => {
              throw error;
            },
          } as any,
          { id: "123" },
        ),
      (e) => e === error,
    );
  assert.equal(
    (
      await readPageActionWhatsapp(
        {
          call: async () => {
            throw new SocialGraphFailure("Meta rechazó", false, 10, 403);
          },
        } as any,
        { id: "123" },
      )
    ).state,
    "READ_REFUSED",
  );
});

test("real Page-default WhatsApp readback may expose an empty link without a phone", () => {
  const action = { type: "WHATSAPP_MESSAGE", value: { link: "" } };
  assert.equal(whatsappActionConfirmed(action, true), true);
  assert.equal(whatsappActionConfirmed(action, number, true), true);
  assert.equal(whatsappActionConfirmed(action, number), false);
  assert.equal(whatsappDiagnostic(action, number, true).result, "CONFIRMED");
  assert.equal(
    whatsappDiagnostic(action, number).result,
    "DESTINATION_NOT_CONFIRMED",
  );
  for (const bad of [
    null,
    { type: "MESSAGE_PAGE", value: { link: "" } },
    { type: "WHATSAPP_MESSAGE", value: { link: " " } },
    {
      type: "WHATSAPP_MESSAGE",
      value: { link: "", app_destination: "MESSENGER" },
    },
    {
      type: "WHATSAPP_MESSAGE",
      value: { link: "", whatsapp_number: "invalid" },
    },
  ])
    assert.equal(whatsappActionConfirmed(bad, number, true), false);
});

test("Text link requires the same Page linked-number field and never falls back to generic buttons", async () => {
  const calls: string[] = [];
  let returned: any = { id: "123", whatsapp_number: number };
  const g = {
    call: async (_method: string, edge: string) => {
      calls.push(edge);
      return returned;
    },
  } as any;
  await verifyPageWhatsappLink(g, { id: "123" }, number);
  await assert.rejects(
    () => verifyPageWhatsappLink(g, { id: "123" }, "57999111222"),
    /no coincide/,
  );
  returned = { id: "123" };
  await assert.rejects(
    () => verifyPageWhatsappLink(g, { id: "123" }, number),
    /no devolvió/,
  );
  assert.deepEqual(calls, ["123", "123", "123"]);
});

test("Text link cannot mix Page destinations or native-button intent", () => {
  const base = {
    requestId: "11111111-1111-4111-8111-111111111111",
    categoryId: "c",
    authorizationId: "a",
    pageId: "123",
    platforms: ["FACEBOOK"],
    mode: "INDIVIDUAL",
    variationIds: ["v"],
    deliveries: [{ variationId: "v", mode: "NOW" }],
    timezone: "UTC",
    consent: true,
    whatsapp: number,
    caption: "Mensaje",
  };
  assert.throws(
    () =>
      validateSchedule(scheduleSchema.parse({ ...base, nativeWhatsapp: true })),
    /separado/,
  );
  assert.throws(
    () =>
      validateSchedule(
        scheduleSchema.parse({
          ...base,
          destinations: [{ pageId: "123" }, { pageId: "456" }],
        }),
      ),
    /una sola página/,
  );
});
