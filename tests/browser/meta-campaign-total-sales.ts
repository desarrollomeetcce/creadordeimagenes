import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { Prisma } from "@prisma/client";
import sharp from "sharp";
import { localDay, shiftDay } from "../../lib/meta-ads/analytics";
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
const tag = "browser-total-sales-" + randomUUID(),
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
await db.metaConnection.update({
  where: { id: connection.id },
  data: {
    encryptedToken: encryptKey(
      "synthetic-creative-browser",
      "meta:" + connection.id,
    ),
  },
});
const setIds = adIds.map((_, i) => objectId + "8" + i);
await db.metaAdObject.createMany({
  data: setIds.map((id, i) => ({
    id,
    accountId,
    campaignId: objectId,
    name: "Conjunto creativo " + i,
    level: "adset",
    status: "ACTIVE",
    effectiveStatus: "ACTIVE",
  })),
});
for (let i = 0; i < adIds.length; i++)
  await db.metaAdObject.update({
    where: { id: adIds[i] },
    data: { adsetId: setIds[i] },
  });
const today = localDay("America/Lima"),
  first = shiftDay(today, -13);
const secondId = objectId + "99";
await db.metaAdAccount.update({
  where: { id: accountId },
  data: { syncedAt: new Date(), metric: "MESSAGES", historyFrom: first },
});
await db.metaAdObject.create({
  data: {
    id: secondId,
    accountId,
    level: "campaign",
    name: "Otra campaña mismo diplomado",
    status: "ACTIVE",
    effectiveStatus: "ACTIVE",
    aliasId: alias.id,
    aliasCountry: "PE",
  },
});
await db.metaEffectivenessRow.create({
  data: {
    aliasId: alias.id,
    country: "PE",
    currency: "",
    days: {
      create: Array.from({ length: 14 }, (_, i) => ({
        day: shiftDay(first, i),
        sales: i === 0 || i === 13 ? 1 : 0,
        salesOverridden: true,
      })),
    },
  },
});
await db.metaAdDaily.createMany({
  data: [objectId, secondId].flatMap((id) =>
    Array.from({ length: 14 }, (_, i) => ({
      objectId: id,
      accountId,
      day: shiftDay(first, i),
      scope: "7d_click,1d_view|impression",
      spend: id === objectId ? 10 : 5,
      actions: { "onsite_conversion.messaging_conversation_started_7d": 20 },
    })),
  ),
});
const artifacts = await mkdtemp(
  path.join(tmpdir(), "meta-campaign-total-sales-"),
);
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH ?? "/usr/bin/chromium",
  headless: true,
  args: ["--no-sandbox"],
});
let page: any;
try {
  const context = await browser.newContext({
    viewport: { width: 1440, height: 1000 },
  });
  await context.addCookies([
    {
      name: "session",
      value: raw,
      url: base,
      httpOnly: true,
      sameSite: "Strict",
    },
  ]);
  await context.addInitScript(
    ({ id }: any) =>
      localStorage.setItem(
        `meta-ads:preferences:v1:${id}`,
        JSON.stringify({ view: "table", level: "campaign" }),
      ),
    { id: user.id },
  );
  page = await context.newPage();
  const errors: string[] = [],
    writes: string[] = [],
    creativeReads: string[] = [];
  page.on("pageerror", (e: Error) => errors.push(e.message));
  page.on("request", (r: any) => {
    if (r.url().includes("/api/meta-ads/creative-insights"))
      creativeReads.push(r.url());
    if (r.method() !== "GET") writes.push(r.url());
  });
  await page.route("**/api/meta-ads/objects/*/thumbnail?*", (route: any) =>
    route.fulfill({ status: 200, contentType: "image/webp", body: photo }),
  );
  await page.goto(base + "/?view=metaads", { waitUntil: "networkidle" });
  await page.locator(`tr[data-object-id="${objectId}"]`).waitFor();
  const row = page.locator(`tr[data-object-id="${objectId}"]`);
  assert.match(
    await row.locator("button.meta-campaign-evaluation").innerText(),
    /CAC S\/\s*70\.00/,
  );
  assert.match(
    await row.locator("button.meta-campaign-evaluation").innerText(),
    /Crítico/,
  );
  assert.match(
    await row.locator("button.meta-campaign-evaluation").innerText(),
    /Últimos 14 días/,
  );
  assert(!(await row.innerText()).includes("compartidas"));
  assert.match(
    await row.locator(".meta-sale-count").first().getAttribute("title"),
    /todos los asesores/,
  );
  const response = await context.request.get(
    base +
      `/api/meta-ads/dashboard?accounts=${accountId}&level=campaign&summary=1&analysisPeriod=14`,
  );
  assert(response.ok());
  const data = await response.json();
  assert.equal(data.summary.sales.total, 2);
  const sales = data.items.find((o: any) => o.id === objectId).periods["14"]
    .sales;
  assert.equal(sales.sharedCampaigns, 2);
  assert.equal(sales.sales, 2);
  assert.equal(sales.cac, 70);
  assert.equal(sales.status, "CRITICAL");
  assert.equal(
    data.items.find((o: any) => o.id === secondId).periods["14"].sales.cac,
    35,
  );
  await page.screenshot({
    path: path.join(artifacts, "ventas-totales-cac.png"),
  });
  await row
    .getByRole("button", {
      name: `Ver evaluación de ${campaignName}`,
      exact: true,
    })
    .click();
  const dialog = page.locator("dialog[open]").last();
  await dialog.waitFor();
  await dialog.locator(".meta-campaign-selected-sales").waitFor();
  assert.match(
    await dialog.locator(".meta-campaign-selected-sales").innerText(),
    /2 ventas totales/,
  );
  assert.match(
    await dialog.locator(".meta-campaign-selected-sales").innerText(),
    /CAC S\/\s*70\.00/,
  );
  assert(!(await dialog.innerText()).includes("Ventas compartidas"));
  await page.screenshot({ path: path.join(artifacts, "detalle-cac.png") });
  await page.keyboard.press("Escape");
  for (const level of ["adset", "ad"]) {
    const r = await context.request.get(
      base + `/api/meta-ads/dashboard?accounts=${accountId}&level=${level}`,
    );
    assert(r.ok());
    assert((await r.json()).items.every((o: any) => !o.periods["14"].sales));
  }
  assert.deepEqual(creativeReads, []);
  assert.deepEqual(writes, []);
  assert.deepEqual(errors, []);
  console.log(
    JSON.stringify({
      artifacts,
      realSessionApiDatabase: true,
      totalSales: 2,
      cac: 70,
      status: "CRITICAL",
      sharedCampaigns: 2,
      summaryDeduplicated: true,
      adSalesNotAttributed: true,
      errors,
      writes,
    }),
  );
} catch (e) {
  if (page) {
    await page.screenshot({ path: path.join(artifacts, "failure.png") });
    console.error((await page.locator("body").innerText()).slice(0, 2200));
  }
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
