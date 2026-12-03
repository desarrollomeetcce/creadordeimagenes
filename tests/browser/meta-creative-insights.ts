import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { Prisma } from "@prisma/client";
import sharp from "sharp";
import { localDay } from "../../lib/meta-ads/analytics";
import { encryptKey } from "../../lib/crypto";
import { db } from "../../lib/db";
const base = process.env.EDITOR_BASE_URL ?? "http://127.0.0.1:3192";
assert(["localhost", "127.0.0.1"].includes(new URL(base).hostname));
assert(
  process.env.DATABASE_URL?.includes("library_organization_test") &&
    process.env.DATABASE_URL.includes("/workspace/work/pgdata"),
);
const imported = await import(
  process.env.PLAYWRIGHT_MODULE_PATH ?? "playwright"
);
const { chromium } = imported.default ?? imported;
const tag = "browser-artwork-" + randomUUID(),
  suffix = tag.slice(-6),
  listName = "Lista QA " + suffix,
  peopleName = "Equipo QA " + suffix,
  advisorName = "Asesor QA " + suffix,
  tableName = "Hoja QA " + suffix,
  aliasName = "Diplomado QA " + suffix,
  campaignName = "Campaña QA " + suffix,
  raw = randomUUID(),
  sessionId = createHash("sha256").update(raw).digest("hex");
const owner = await db.user.create({
  data: {
    name: tag,
    email: tag + "-owner@example.test",
    role: "OWNER",
    status: "APPROVED",
    passwordHash: "synthetic",
  },
});
const user = await db.user.create({
  data: {
    name: "Administrador QA",
    email: tag + "@example.test",
    role: "SUPERADMIN",
    status: "APPROVED",
    passwordHash: "synthetic",
  },
});
const list = await db.metaEffectivenessSheet.create({
  data: { name: listName, kind: "INVENTORY" },
});
const people = await db.metaEffectivenessSheet.create({
  data: { name: peopleName, kind: "ADVISORS" },
});
const advisor = await db.metaAdvisor.create({
  data: { name: advisorName, sheetId: people.id },
});
const table = await db.metaAliasTable.create({
  data: { name: tableName, defaultCountry: "PE", defaultCurrency: "PEN" },
});
const alias = await db.metaAlias.create({
  data: { name: aliasName, inventorySheetId: list.id, tableId: table.id },
});
const connection = await db.metaConnection.create({
  data: {
    name: tag,
    ownerId: owner.id,
    transport: "API",
    encryptedToken: "synthetic-invalid-no-provider-access",
    verifiedAt: new Date(),
  },
});
const accountId = Date.now() + "91",
  objectId = Date.now() + "92";
await db.metaAdAccount.create({
  data: {
    id: accountId,
    name: "Cuenta QA",
    connectionId: connection.id,
    enabled: true,
    currency: "PEN",
    timezone: "America/Lima",
  },
});
await db.metaAdObject.create({
  data: {
    id: objectId,
    name: campaignName,
    level: "campaign",
    accountId,
    status: "ACTIVE",
    effectiveStatus: "ACTIVE",
    aliasId: alias.id,
    aliasCountry: "PE",
  },
});
const adIds = [objectId + "1", objectId + "2", objectId + "3"];
const adNames = [
  "Anuncio con imagen QA",
  "Anuncio sin imagen QA",
  "Anuncio pendiente QA",
];
await db.metaAdObject.createMany({
  data: adIds.map((id, i) => ({
    id,
    name: adNames[i],
    accountId,
    level: "ad",
    campaignId: objectId,
    status: "ACTIVE",
    effectiveStatus: "ACTIVE",
    thumbnailUrl: i === 1 ? null : "https://synthetic.fbcdn.net/" + id,
  })),
});
const photo = await sharp(
  Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="720" height="960"><rect width="720" height="960" fill="#204f51"/><circle cx="510" cy="300" r="210" fill="#e7bda3"/><path d="M0 800Q360 350 720 750V960H0Z" fill="#775aae"/><text x="40" y="150" fill="white" font-size="42">PUBLICIDAD · DEMO</text><text x="40" y="850" fill="white" font-size="52">Tu próxima idea</text></svg>`,
  ),
)
  .resize(540, 720)
  .webp()
  .toBuffer();
await db.metaWorkspaceGrant.create({
  data: { userId: user.id, grantedById: owner.id, permission: "VIEW" },
});
await db.effectivenessGrant.createMany({
  data: [
    {
      userId: user.id,
      grantedById: owner.id,
      scope: "ALL",
      permission: "VIEW",
    },
    {
      userId: user.id,
      grantedById: owner.id,
      scope: "TAB:" + list.id,
      permission: "EDIT",
    },
  ],
});
await db.session.create({
  data: {
    id: sessionId,
    userId: user.id,
    expiresAt: new Date(Date.now() + 3600000),
  },
});
const previous = await db.metaWorkspaceSharing.findUnique({
  where: { id: "global" },
});
await db.metaWorkspaceSharing.upsert({
  where: { id: "global" },
  create: {
    id: "global",
    pinnedAccountIds: [accountId],
    primaryAccountIds: [accountId],
  },
  update: { pinnedAccountIds: [accountId], primaryAccountIds: [accountId] },
});
await db.metaConnection.update({ where: { id: connection.id }, data: { encryptedToken: encryptKey("synthetic-creative-browser", "meta:" + connection.id) } });
const setIds = adIds.map((_, i) => objectId + "8" + i);
await db.metaAdObject.createMany({ data: setIds.map((id, i) => ({ id, accountId, campaignId: objectId, name: "Conjunto creativo " + i, level: "adset", status: "ACTIVE", effectiveStatus: "ACTIVE" })) });
for (let i = 0; i < adIds.length; i++) await db.metaAdObject.update({ where: { id: adIds[i] }, data: { adsetId: setIds[i] } });
const artifacts = await mkdtemp(
  path.join(tmpdir(), "meta-creative-insights-"),
);
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH ?? "/usr/bin/chromium",
  headless: true,
  args: ["--no-sandbox"],
});
let page: any;
try {
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  await context.addCookies([{ name: "session", value: raw, url: base, httpOnly: true, sameSite: "Strict" }]);
  await context.addInitScript(({ id }: any) => localStorage.setItem(`meta-ads:preferences:v1:${id}`, JSON.stringify({ view: "table", level: "campaign" })), { id: user.id });
  page = await context.newPage();
  const errors: string[] = [], writes: string[] = [], creativeReads: string[] = [];
  page.on("pageerror", (e: Error) => errors.push(e.message));
  page.on("request", (r: any) => {
    if (r.url().includes("/api/meta-ads/creative-insights")) creativeReads.push(r.url());
    if (r.method() !== "GET") writes.push(r.url());
  });
  await page.route("**/api/meta-ads/objects/*/thumbnail?*", (route: any) => route.fulfill({ status: 200, contentType: "image/webp", body: photo }));
  await page.goto(base + "/?view=metaads", { waitUntil: "networkidle" });
  await page.locator(`tr[data-object-id="${objectId}"]`).waitFor();
  const evaluation = page.locator(".meta-fixed-table-head th").filter({ hasText: "Evaluación · estado" });
  await evaluation.waitFor();
  const bounds = await evaluation.boundingBox();
  assert(bounds && bounds.x >= 0 && bounds.x + bounds.width <= 1440, "CAC evaluation remains inside the viewport");
  assert.equal(await page.getByRole("button", { name: /Ver creatividad de/ }).count(), 0);
  assert.equal(await page.locator("colgroup[data-meta-creativity]").count(), 0);
  await page.screenshot({ path: path.join(artifacts, "cac-restaurado.png") });
  for (const level of ["Conjuntos", "Anuncios"]) {
    await page.getByRole("tab", { name: level, exact: true }).first().click();
    await page.waitForResponse((r: any) => r.url().includes("/api/meta-ads/dashboard?"));
    assert.equal(await page.getByRole("button", { name: /Ver creatividad de/ }).count(), 0);
  }
  await page.getByRole("button", { name: "Ver tarjetas", exact: true }).click();
  await page.getByRole("heading", { name: adNames[0], exact: true }).waitFor();
  assert.deepEqual(creativeReads, []); assert.deepEqual(writes, []); assert.deepEqual(errors, []);
  console.log(JSON.stringify({ artifacts, realSessionApiDatabase: true, cacVisibleInViewport: true, allThreeLevels: true, creativeReads: 0, errors, writes }));
} catch (e) {
  if (page) { await page.screenshot({ path: path.join(artifacts, "failure.png") }); console.error((await page.locator("body").innerText()).slice(0, 2200)); }
  throw e;
} finally {
  await browser.close();
  await db.session.deleteMany({ where: { userId: user.id } });
  await db.metaAdAccount.delete({ where: { id: accountId } });
  await db.metaConnection.delete({ where: { id: connection.id } });
  await db.metaEffectivenessRow.deleteMany({ where: { aliasId: alias.id } });
  await db.metaAlias.delete({ where: { id: alias.id } });
  await db.metaAliasTable.delete({ where: { id: table.id } });
  await db.metaAdvisor.delete({ where: { id: advisor.id } });
  await db.metaEffectivenessSheet.deleteMany({
    where: { id: { in: [list.id, people.id] } },
  });
  await db.metaWorkspaceGrant.deleteMany({ where: { userId: user.id } });
  await db.effectivenessGrant.deleteMany({ where: { userId: user.id } });
  await db.auditEvent.deleteMany({ where: { actorId: user.id } });
  await db.user.deleteMany({ where: { id: { in: [owner.id, user.id] } } });
  if (previous)
    await db.metaWorkspaceSharing.update({
      where: { id: "global" },
      data: {
        pinnedAccountIds: previous.pinnedAccountIds ?? Prisma.DbNull,
        primaryAccountIds: previous.primaryAccountIds ?? Prisma.DbNull,
      },
    });
  else await db.metaWorkspaceSharing.delete({ where: { id: "global" } });
  await db.$disconnect();
}
