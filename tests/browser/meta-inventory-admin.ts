import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { Prisma } from "@prisma/client";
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
const tag = "browser-admin-" + randomUUID(),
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
  },
});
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
const artifacts = await mkdtemp(path.join(tmpdir(), "meta-inventory-admin-"));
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
  page = await context.newPage();
  const errors: string[] = [],
    writes: string[] = [];
  page.on("pageerror", (e: Error) => errors.push(e.message));
  page.on("request", (r: any) => {
    console.log("request", r.method(), new URL(r.url()).pathname);
    if (r.method() !== "GET") writes.push(r.url());
  });
  let fail = true;
  await page.route("**/api/meta-ads/alias-catalog", async (route: any) => {
    if (fail) {
      await route.fulfill({
        status: 503,
        json: { error: "No se pudieron cargar las opciones de prueba." },
      });
    } else await route.continue();
  });
  await page.goto(base + "/?view=metaads", { waitUntil: "networkidle" });
  await page.getByRole("tab", { name: "Campañas", exact: true }).click();
  await page
    .getByRole("button", {
      name: "Sin inventario de " + campaignName,
      exact: true,
    })
    .first()
    .click();
  const panel = page.locator(".meta-alias-popover:popover-open");
  await panel
    .getByRole("button", { name: "Reintentar opciones de inventario" })
    .waitFor();
  assert.equal(
    await panel
      .getByRole("button", { name: "Tabla de inventario", exact: true })
      .isDisabled(),
    true,
  );
  fail = false;
  await panel
    .getByRole("button", { name: "Reintentar opciones de inventario" })
    .click();
  await panel
    .getByRole("button", { name: "Lista de inventario", exact: true })
    .waitFor();
  await page.waitForFunction(
    () =>
      !document
        .querySelector(
          '.meta-alias-popover:popover-open button[aria-label="Lista de inventario"]',
        )
        ?.hasAttribute("disabled"),
  );
  for (const [label, option] of [
    ["Lista de inventario", listName],
    ["Tabla de inventario", tableName],
    ["Inventario de " + campaignName, aliasName],
    ["País del inventario", "PE · Perú"],
    ["Asesor del inventario", advisorName + " · " + peopleName],
  ]) {
    await panel.getByRole("button", { name: label, exact: true }).click();
    await page.getByRole("option", { name: option, exact: true }).click();
  }
  await panel
    .getByRole("button", { name: "Moneda del inventario", exact: true })
    .click();
  await page.getByRole("option", { name: "PEN", exact: true }).click();
  await page.screenshot({
    path: path.join(artifacts, "superadministrador-sincronizacion.png"),
  });
  const saved = page.waitForResponse(
    (r: any) =>
      r.url().includes(`/objects/${objectId}/alias`) &&
      r.request().method() === "PATCH",
  );
  await panel
    .getByRole("button", { name: "Guardar inventario y país", exact: true })
    .click();
  assert.equal((await saved).status(), 200);
  const row = await db.metaEffectivenessRow.findUniqueOrThrow({
    where: {
      aliasId_country_currency: {
        aliasId: alias.id,
        country: "PE",
        currency: "",
      },
    },
  });
  assert.equal(row.advisorId, advisor.id);
  assert.equal(row.displayCurrency, "PEN");
  const object = await db.metaAdObject.findUniqueOrThrow({
    where: { id: objectId },
  });
  assert.equal(object.aliasId, alias.id);
  assert.equal(object.status, "ACTIVE");
  assert.deepEqual(errors, []);
  assert(
    writes.every((p) => p.endsWith(`/objects/${objectId}/alias`)),
    "No other writes or provider sync allowed",
  );
  console.log(
    JSON.stringify({
      artifacts,
      realSession: true,
      role: user.role,
      inventoryEdit: true,
      metaEdit: false,
      retry: true,
      selectors: true,
      saved: true,
      errors,
      writes,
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
