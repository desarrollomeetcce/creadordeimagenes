import test from "node:test";
import assert from "node:assert/strict";
import { readSocialGraphResponse } from "../lib/social-publishing/graph-response";
import {
  publishingScopes,
  requiredPageScopes,
} from "../lib/social-publishing/policy";
test("500-page catalog responses larger than the old500KB limit are read completely", async () => {
  const data = Array.from({ length: 500 }, (_, i) => ({
    id: String(i + 1),
    name: `Page ${i}`,
    tasks: ["CREATE_CONTENT"],
    access_token: "synthetic-" + "x".repeat(1400),
  }));
  const json = JSON.stringify({ data });
  assert(json.length > 500000 && json.length < 2000000);
  for (const edge of ["me/accounts", "me/assigned_pages"]) {
    const result = await readSocialGraphResponse(
      new Response(json),
      "GET",
      edge,
    );
    assert.equal(result.data.length, 500);
    assert.equal(result.data.at(-1).id, "500");
  }
});
test("catalog byte limits remain bounded and other reads/writes keep their previous caps", async () => {
  await assert.rejects(
    readSocialGraphResponse(
      new Response("x".repeat(2000001)),
      "GET",
      "me/accounts",
    ),
  );
  for (const [method, edge] of [
    ["GET", "123"],
    ["POST", "123/feed"],
    ["POST", "me/accounts"],
  ] as const)
    await assert.rejects(
      readSocialGraphResponse(new Response("x".repeat(500001)), method, edge),
    );
});
test("business directory access is requested optionally without requiring broad messaging/content scopes", () => {
  assert(publishingScopes.includes("business_management"));
  assert.deepEqual(requiredPageScopes, [
    "pages_show_list",
    "pages_read_engagement",
    "pages_manage_posts",
  ]);
  assert(
    !publishingScopes.some((scope) =>
      [
        "pages_messaging",
        "whatsapp_business_messaging",
        "facebook_branded_content_ads_brand",
      ].includes(scope),
    ),
  );
});
