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
  await context.addInitScript(({ id }: any) => localStorage.setItem(`meta-ads:preferences:v1:${id}`, JSON.stringify({ view: "cards", level: "ad" })), { id: user.id });
  page = await context.newPage();
  const errors: string[] = [], writes: string[] = [], creativeRequests: string[] = [];
  page.on("pageerror", (e: Error) => errors.push(e.message));
  page.on("request", (r: any) => {
    if (r.url().includes("/api/meta-ads/creative-insights")) creativeRequests.push(r.postData());
    else if (r.method() !== "GET") writes.push(r.url());
  });
  await page.route("**/api/meta-ads/objects/*/thumbnail?*", (route: any) => route.fulfill({ status: 200, contentType: "image/webp", body: photo }));
  await page.goto(base + "/?view=metaads", { waitUntil: "networkidle" });
  const creative = page.getByRole("button", { name: "Ver creatividad de " + adNames[0], exact: true });
  await creative.locator(".meta-creative-badge.is-high").waitFor();
  assert.equal(creativeRequests.length, 1);
  assert.equal(await page.locator(".meta-creative-compact .is-high").count(), 1);
  assert.equal(await page.locator(".meta-creative-compact .is-medium").count(), 1);
  assert.equal(await page.locator(".meta-creative-compact .is-low").count(), 1);
  await page.screenshot({ path: path.join(artifacts, "tarjetas.png") });
  await creative.click();
  const detail = page.getByRole("dialog", { name: "Creatividad · " + adNames[0], exact: true });
  await detail.waitFor();
  await detail.getByText("Cambiar composición", { exact: true }).waitFor();
  assert.match(await detail.innerText(), /conjunto/);
  assert.match(await detail.innerText(), /0\.9/);
  await page.screenshot({ path: path.join(artifacts, "detalle.png") });
  await detail.getByRole("button", { name: "Cerrar creatividad" }).click();
  await detail.waitFor({ state: "hidden" });
  assert.equal(creativeRequests.length, 1);
  await page.getByRole("button", { name: "Ver tabla", exact: true }).click();
  await page.locator(".meta-table .meta-creative-cell").first().waitFor();
  const row = page.locator(`.meta-table tr[data-object-id="${adIds[0]}"]`);
  const height = await row.evaluate((el: HTMLElement) => el.getBoundingClientRect().height);
  const compactHeight = await row.locator(".meta-creative-compact").evaluate((el: HTMLElement) => el.getBoundingClientRect().height);
  assert(compactHeight <= 24);
  const baselineHeight = await row.evaluate((el: HTMLElement) => {
    const wrapper = el.closest(".meta-table")!;
    const clone = wrapper.cloneNode(true) as HTMLElement;
    const cell = el.querySelector(".meta-creative-cell")!;
    const index = [...el.children].indexOf(cell);
    clone.querySelector("colgroup")!.removeAttribute("data-meta-creativity");
    clone.querySelectorAll("col").forEach((col, i) => {
      if (i === index) col.remove();
      else {
        const pct = col.style.width.match(/calc\(([0-9.]+)%/);
        if (pct) col.style.width = pct[1] + "%";
      }
    });
    clone.querySelectorAll("tr").forEach(tr => {
      let start = 0;
      for (const cell of [...tr.children] as HTMLTableCellElement[]) {
        const span = cell.colSpan;
        if (index >= start && index < start + span) {
          if (span > 1) cell.colSpan = span - 1; else cell.remove();
          break;
        }
        start += span;
      }
    });
    Object.assign(clone.style, { position: "fixed", left: "-9999px", top: "0", width: wrapper.getBoundingClientRect().width + "px", visibility: "hidden" });
    wrapper.parentElement!.append(clone);
    const height = clone.querySelector("tbody tr")!.getBoundingClientRect().height;
    clone.remove();
    return height;
  });
  assert(height <= baselineHeight + 1, `Creative column must not grow rows: ${height} vs ${baselineHeight}`);
  await page.screenshot({ path: path.join(artifacts, "tabla.png") });
  // Same IDs after a status-only report refresh must not refetch creativity.
  await db.metaAdObject.update({ where: { id: adIds[0] }, data: { seenAt: new Date(Date.now() + 1000) } });
  const input = page.getByRole("spinbutton", { name: "Elementos por página en Meta Ads", exact: true });
  await input.fill("50");
  const report = page.waitForResponse((r: any) => r.url().includes("/api/meta-ads/dashboard?") && new URL(r.url()).searchParams.get("limit") === "50");
  await input.locator("..").locator("..").getByRole("button", { name: "Aplicar", exact: true }).click();
  await report; await page.waitForTimeout(600);
  assert.equal(creativeRequests.length, 1);
  assert.equal(await row.evaluate((el: HTMLElement) => el.getBoundingClientRect().height), height);
  await page.getByRole("button", { name: "Actualizar creatividad desde Meta", exact: true }).first().click();
  await page.waitForResponse((r: any) => r.url().endsWith("/api/meta-ads/creative-insights"));
  await row.getByRole("button", { name: "Ver creatividad de " + adNames[0] }).locator(".meta-creative-badge.is-high").waitFor();
  assert.equal(creativeRequests.length, 2);
  await row.getByRole("button", { name: "Ver creatividad de " + adNames[0] }).click();
  await page.keyboard.press("Escape");
  await page.getByRole("tab", { name: "Conjuntos", exact: true }).first().click();
  const setCreative = page.getByRole("button", { name: "Ver creatividad de Conjunto creativo 0", exact: true });
  await setCreative.locator(".is-high").waitFor();
  await page.getByRole("tab", { name: "Campañas", exact: true }).first().click();
  const campaignCreative = page.getByRole("button", { name: "Ver creatividad de " + campaignName, exact: true });
  await campaignCreative.locator(".meta-creative-badge").filter({ hasText: "3 conj." }).waitFor();
  await campaignCreative.click();
  const campaignDetail = page.getByRole("dialog", { name: "Creatividad · " + campaignName, exact: true });
  await campaignDetail.waitFor();
  await campaignDetail.getByRole("heading", { name: /Conjunto creativo 0/ }).waitFor();
  await campaignDetail.getByRole("heading", { name: /Conjunto creativo 2/ }).waitFor();
  await campaignDetail.getByRole("heading", { name: "Fatiga creativa · toda la cuenta", exact: true }).waitFor();
  await page.screenshot({ path: path.join(artifacts, "campana.png") });
  await campaignDetail.getByRole("button", { name: "Cerrar creatividad" }).click();
  await page.getByRole("tab", { name: "Anuncios", exact: true }).first().click();
  await creative.locator(".is-high").waitFor();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole("button", { name: "Ver tarjetas", exact: true }).click();
  await creative.scrollIntoViewIfNeeded(); await creative.click();
  const bounds = await detail.boundingBox(); assert(bounds && bounds.width <= 390 && bounds.x >= 0);
  await page.screenshot({ path: path.join(artifacts, "movil.png") });
  await detail.getByRole("button", { name: "Cerrar creatividad" }).click();
  assert.deepEqual(errors, []); assert.deepEqual(writes, []);
  console.log(JSON.stringify({ artifacts, realSessionApiDatabase: true, graphBytesMocked: true, colors: true, rowHeight: height, baselineHeight, compactHeight, statusRefreshRetainsData: true, explicitRefresh: true, allThreeLevels: true, mobile: true, creativeRequests: creativeRequests.length, errors, writes }));
} catch (e) {
  if (page) { await page.screenshot({ path: path.join(artifacts, "failure.png") }); console.error((await page.locator("body").innerText()).slice(0, 2500)); }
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
