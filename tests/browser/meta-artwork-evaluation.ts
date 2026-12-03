import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { Prisma } from "@prisma/client";
import sharp from "sharp";
import { localDay } from "../../lib/meta-ads/analytics";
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
const artifacts = await mkdtemp(
  path.join(tmpdir(), "meta-artwork-evaluation-"),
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
    ({ id, today }: any) => {
      localStorage.setItem(
        `meta-ads:preferences:v1:${id}`,
        JSON.stringify({
          calendar: "custom",
          since: today,
          until: today,
          analysisPeriod: "today",
          view: "cards",
          level: "ad",
        }),
      );
    },
    { id: user.id, today: localDay("America/Lima") },
  );
  page = await context.newPage();
  const errors: string[] = [],
    writes: string[] = [];
  page.on("pageerror", (e: Error) => errors.push(e.message));
  page.on("request", (r: any) => {
    console.log("request", r.method(), new URL(r.url()).pathname);
    if (r.method() !== "GET" && !r.url().includes("/api/meta-ads/creative-insights")) writes.push(r.url());
  });
  const reads: Record<string, number> = {};
  let broken = true;
  await page.route(
    "**/api/meta-ads/objects/*/thumbnail?*",
    async (route: any) => {
      const id = new URL(route.request().url()).pathname.split("/").at(-2)!;
      reads[id] = (reads[id] ?? 0) + 1;
      if (id === adIds[2] && broken)
        await route.fulfill({
          status: 404,
          json: { error: "Imagen de prueba no disponible" },
        });
      else
        await route.fulfill({
          status: 200,
          contentType: "image/webp",
          body: photo,
        });
    },
  );
  const evaluationQueries: string[] = [];
  page.on("request", (r: any) => {
    if (r.url().includes("/api/meta-ads/dashboard?"))
      evaluationQueries.push(r.url());
  });
  await page.goto(base + "/?view=metaads", { waitUntil: "networkidle" });
  const trigger = page.getByRole("button", {
    name: "Ampliar imagen de " + adNames[0],
    exact: true,
  });
  await trigger.waitFor();
  await trigger.scrollIntoViewIfNeeded();
  await trigger.hover();
  const preview = page.locator(".meta-ad-image-preview:popover-open");
  await preview.waitFor();
  assert.equal(
    await preview.locator("img").getAttribute("src"),
    await trigger.locator("img").getAttribute("src"),
  );
  assert.equal(reads[adIds[0]], 1);
  await page.screenshot({ path: path.join(artifacts, "anuncio-ampliado.png") });
  await page.mouse.move(3, 3);
  await preview.waitFor({ state: "hidden" });
  await trigger.hover();
  await preview.waitFor();
  assert.equal(reads[adIds[0]], 1);
  await preview.getByRole("button", { name: "Cerrar imagen ampliada" }).click();
  await preview.waitFor({ state: "hidden" });
  await trigger.focus();
  await preview.waitFor();
  await page.keyboard.press("Escape");
  await preview.waitFor({ state: "hidden" });
  const stableImage = await trigger.locator("img").getAttribute("src");
  const seenAt = new Date(Date.now() + 1000);
  await db.metaAdObject.update({ where: { id: adIds[0] }, data: { seenAt } });
  async function changePageSize(value: string) {
    const response = page.waitForResponse(
      (r: any) =>
        r.url().includes("/api/meta-ads/dashboard?") &&
        new URL(r.url()).searchParams.get("limit") === value,
    );
    const input = page.getByRole("spinbutton", {
      name: "Elementos por página en Meta Ads",
      exact: true,
    });
    await input.fill(value);
    await input
      .locator("..")
      .locator("..")
      .getByRole("button", { name: "Aplicar", exact: true })
      .click();
    return (await response).json();
  }
  const refreshed = await changePageSize("50");
  assert.equal(
    refreshed.items.find((a: any) => a.id === adIds[0]).seenAt,
    seenAt.toISOString(),
  );
  assert.equal(await trigger.locator("img").getAttribute("src"), stableImage);
  assert.equal(
    reads[adIds[0]],
    1,
    "Status refresh must retain the loaded artwork",
  );
  await db.metaAdObject.update({
    where: { id: adIds[0] },
    data: {
      thumbnailUrl: "https://synthetic.fbcdn.net/" + adIds[0] + "?revision=2",
    },
  });
  await changePageSize("25");
  // Applying pagination moves focus to the footer. Bring the changed artwork
  // back into view so its visibility-based loader can run.
  await page
    .getByRole("heading", { name: adNames[0], exact: true })
    .scrollIntoViewIfNeeded();
  await page.waitForFunction(
    ({ name, old }: any) => {
      const img = document.querySelector(
        `button[aria-label="Ampliar imagen de ${name}"] img`,
      ) as HTMLImageElement | null;
      return img?.src && img.src !== old;
    },
    { name: adNames[0], old: stableImage },
    { timeout: 15000 },
  );
  assert.equal(reads[adIds[0]], 2, "Changed artwork must load its new source");
  assert.equal(reads[adIds[1]] ?? 0, 0);
  const missing = page.getByRole("status", {
    name: "Imagen de " + adNames[1] + ": no disponible",
    exact: true,
  });
  await missing.scrollIntoViewIfNeeded();
  await missing.waitFor();
  const failed = page.getByRole("status", {
    name: "Imagen de " + adNames[2] + ": no disponible",
    exact: true,
  });
  await page
    .getByRole("heading", { name: adNames[2], exact: true })
    .scrollIntoViewIfNeeded();
  await failed.waitFor();
  broken = false;
  await failed.getByRole("button", { name: "Volver a cargar" }).click();
  await page
    .getByRole("button", {
      name: "Ampliar imagen de " + adNames[2],
      exact: true,
    })
    .waitFor();
  assert.equal(reads[adIds[2]], 2);
  await page.setViewportSize({ width: 390, height: 844 });
  await trigger.scrollIntoViewIfNeeded();
  await trigger.hover();
  await preview.waitFor();
  const bounds = await preview.boundingBox();
  assert(
    bounds.x >= 0 &&
      bounds.x + bounds.width <= 390 &&
      bounds.y >= 0 &&
      bounds.y + bounds.height <= 844,
  );
  await page.screenshot({
    path: path.join(artifacts, "anuncio-ampliado-movil.png"),
  });
  await page.keyboard.press("Escape");
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.getByRole("tab", { name: "Campañas", exact: true }).click();
  await page.getByRole("button", { name: "Ver tabla", exact: true }).click();
  const evaluation = page.getByRole("button", {
    name: "Ver evaluación de " + campaignName,
    exact: true,
  });
  await evaluation.waitFor();
  assert.match(await evaluation.innerText(), /Últimos 14 días/);
  assert.equal(
    new URL(evaluationQueries.at(-1)!).searchParams.get("analysisPeriod"),
    "custom",
  );
  assert.equal(
    new URL(evaluationQueries.at(-1)!).searchParams.get("evaluationPeriod"),
    "14",
  );
  await page.screenshot({
    path: path.join(artifacts, "evaluacion-14-dias.png"),
  });
  await page
    .getByRole("group", { name: "Ordenar evaluación" })
    .getByRole("button", { name: "Estado", exact: true })
    .click();
  const menu = page.getByRole("dialog", {
    name: "Filtrar y ordenar por estado",
    exact: true,
  });
  await menu.getByRole("button", { name: /Evaluar por fecha/ }).click();
  const dates = page.getByRole("dialog", {
    name: "Evaluar por fecha",
    exact: true,
  });
  await dates.getByRole("button", { name: "Hoy", exact: true }).click();
  await dates.getByRole("button", { name: "Actualizar", exact: true }).click();
  await page.waitForFunction(() =>
    document.body.innerText.includes("Solo hoy"),
  );
  assert.equal(
    new URL(evaluationQueries.at(-1)!).searchParams.get("evaluationPeriod"),
    "selected",
  );
  await page.keyboard.press("Escape");
  await page.screenshot({
    path: path.join(artifacts, "evaluacion-solo-hoy.png"),
  });
  assert.deepEqual(errors, []);
  assert.deepEqual(writes, []);
  console.log(
    JSON.stringify({
      artifacts,
      realSession: true,
      hoverClose: true,
      closeButton: true,
      escape: true,
      oneImageRequestPerSource: true,
      stableAcrossStatusRefresh: true,
      sourceReplacementReloads: true,
      missingVisible: true,
      retry: true,
      mobileBounds: true,
      default14IndependentOfCalendar: true,
      explicitToday: true,
      errors,
      writes,
      reads,
    }),
  );
} catch (e) {
  if (page) {
    await page.screenshot({ path: path.join(artifacts, "failure.png") });
    console.error((await page.locator("body").innerText()).slice(0, 4500));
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
