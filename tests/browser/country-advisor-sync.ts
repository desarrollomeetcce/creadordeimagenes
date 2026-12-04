import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { db } from "../../lib/db";
import { localDay, shiftDay } from "../../lib/meta-ads/analytics";
const base = process.env.EDITOR_BASE_URL ?? "http://127.0.0.1:3196";
assert(["127.0.0.1", "localhost"].includes(new URL(base).hostname));
assert(
  process.env.DATABASE_URL?.includes("library_organization_test") &&
    process.env.DATABASE_URL.includes("/workspace/work/pgdata"),
);
const imported = await import(
  process.env.PLAYWRIGHT_MODULE_PATH ?? "playwright"
);
const { chromium } = imported.default ?? imported;
const tag = randomUUID(),
  day = shiftDay(localDay("America/Lima"), -1);
const users = await Promise.all(
  ["OWNER", "SUPERADMIN"].map((role, i) =>
    db.user.create({
      data: {
        email: `country-ui-${i}-${tag}@example.test`,
        name: `QA ${role}`,
        role: role as any,
        status: "APPROVED",
        passwordHash: "synthetic",
      },
    }),
  ),
);
const [owner, editor] = users;
const inventory = await db.metaEffectivenessSheet.create({
    data: { name: "QA Inventario " + tag, kind: "INVENTORY" },
  }),
  people = await db.metaEffectivenessSheet.create({
    data: { name: "QA Equipo " + tag, kind: "ADVISORS" },
  });
const advisors = await Promise.all(
  ["Alpha", "Beta"].map((name) =>
    db.metaAdvisor.create({
      data: { name: `QA ${name} ${tag}`, sheetId: people.id },
    }),
  ),
);
const table = await db.metaAliasTable.create({
  data: {
    name: "QA Ventas " + tag,
    defaultCountry: "HN",
    defaultCurrency: "PEN",
  },
});
const alias = await db.metaAlias.create({
  data: {
    tableId: table.id,
    inventorySheetId: inventory.id,
    name: "QA Diplomado " + tag,
  },
});
await db.metaEffectivenessRow.create({
  data: {
    aliasId: alias.id,
    country: "HN",
    currency: "",
    displayCurrency: "PEN",
    days: { create: { day, sales: 3, salesOverridden: true } },
  },
});
await db.metaEffectivenessState.createMany({
  data: [
    { aliasId: alias.id, country: "HN", active: true },
    { aliasId: alias.id, country: "PY", active: false },
  ],
});
await db.effectivenessGrant.createMany({
  data: ["TABLE:" + table.id, "TAB:" + inventory.id, "TAB:" + people.id].map(
    (scope) => ({
      userId: editor.id,
      grantedById: owner.id,
      scope,
      permission: "EDIT",
    }),
  ),
});
await db.metaWorkspaceGrant.create({
  data: { userId: editor.id, grantedById: owner.id, permission: "EDIT" },
});
const connection = await db.metaConnection.create({
    data: { ownerId: owner.id, name: tag, transport: "API" },
  }),
  accountId = Date.now() + "61",
  objectId = Date.now() + "62";
await db.metaAdAccount.create({
  data: {
    id: accountId,
    connectionId: connection.id,
    name: tag,
    currency: "PEN",
    timezone: "America/Lima",
    enabled: false,
  },
});
await db.metaAdObject.create({
  data: {
    id: objectId,
    accountId,
    level: "campaign",
    name: tag,
    aliasId: alias.id,
    aliasCountry: "HN",
    status: "ACTIVE",
    effectiveStatus: "ACTIVE",
  },
});
const artifacts = await mkdtemp(path.join(tmpdir(), "country-advisor-sync-"));
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH ?? "/usr/bin/chromium",
  headless: true,
  args: ["--no-sandbox"],
});
let page: any;
const errors: string[] = [],
  httpErrors: string[] = [],
  writes: string[] = [];
try {
  for (let index = 0; index < users.length; index++) {
    const user = users[index],
      raw = randomUUID();
    await db.session.create({
      data: {
        id: createHash("sha256").update(raw).digest("hex"),
        userId: user.id,
        expiresAt: new Date(Date.now() + 3600000),
      },
    });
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
    if (index === 0) {
      const response = await context.request.patch(
        base + "/api/meta-ads/financial/effectiveness/identity",
        {
          headers: {
            Origin: base,
            "X-Effectiveness-Document": "TABLE:" + table.id,
          },
          data: {
            aliasId: alias.id,
            fromCountry: "HN",
            fromCurrency: "PEN",
            country: "PY",
            currency: "PEN",
            revision: 0,
          },
        },
      );
      assert.equal(response.status(), 200, await response.text());
      const object = await db.metaAdObject.findUniqueOrThrow({
        where: { id: objectId },
      });
      assert.equal(object.aliasCountry, "PY");
      assert.equal(object.status, "ACTIVE");
      assert.equal(
        (
          await db.metaEffectivenessState.findUniqueOrThrow({
            where: { aliasId_country: { aliasId: alias.id, country: "PY" } },
          })
        ).active,
        true,
      );
    }
    page = await context.newPage();
    let candidateReads = 0;
    page.on("pageerror", (e: Error) => errors.push(e.message));
    page.on("response", (r: any) => {
      if (r.status() >= 400) httpErrors.push(r.status() + " " + r.url());
    });
    page.on("dialog", (d: any) => d.accept());
    page.on("request", (r: any) => {
      if (r.url().includes("/objects/inventory-candidates?")) candidateReads++;
      if (r.method() !== "GET") writes.push(r.url());
    });
    await page.goto(
      base +
        "/?" +
        new URLSearchParams({
          view: "products",
          workbookSheet: table.id,
          workbookKind: "TABLE",
        }),
      { waitUntil: "networkidle" },
    );
    const trigger = page.locator(".inventory-meta-sync > button").first();
    await trigger.waitFor();
    await trigger.click();
    const panel = page.locator(".meta-alias-popover:popover-open");
    const advisorField = panel.getByRole("button", {
      name: "Asesor del inventario",
      exact: true,
    });
    await page.waitForFunction(() => {
      const el = document.querySelector(
        '.meta-alias-popover:popover-open button[aria-label="Asesor del inventario"]',
      );
      return el && !el.hasAttribute("disabled");
    });
    const initialReads = candidateReads;
    assert.equal(initialReads, 1);
    await advisorField.click();
    await page
      .getByRole("option", {
        name: advisors[index].name + " · " + people.name,
        exact: true,
      })
      .click();
    assert.match(
      await advisorField.innerText(),
      new RegExp(index === 0 ? "Alpha" : "Beta"),
    );
    await panel
      .getByRole("button", { name: "Moneda del inventario", exact: true })
      .click();
    await page.getByRole("option", { name: "PEN", exact: true }).click();
    assert.match(
      await advisorField.innerText(),
      new RegExp(index === 0 ? "Alpha" : "Beta"),
    );
    assert.equal(
      candidateReads,
      initialReads,
      "Opening nested selectors cannot reload/reset the parent form",
    );
    await page.screenshot({
      path: path.join(
        artifacts,
        index === 0 ? "propietario-asesor.png" : "editor-asesor.png",
      ),
    });
    const saved = page.waitForResponse(
      (r: any) =>
        r.url().includes("/objects/alias") && r.request().method() === "PATCH",
    );
    await panel
      .getByRole("button", { name: "Guardar sincronización", exact: true })
      .click();
    const response = await saved;
    assert.equal(response.status(), 200, await response.text());
    assert.equal(
      (await db.metaAdObject.findUniqueOrThrow({ where: { id: objectId } }))
        .status,
      "ACTIVE",
    );
    assert.equal(
      (
        await db.metaEffectivenessDay.findFirstOrThrow({
          where: { row: { aliasId: alias.id, country: "PY" }, day },
        })
      ).sales,
      3,
    );
    await context.close();
  }
  assert.deepEqual(errors, []);
  assert.deepEqual(httpErrors, []);
  assert(
    writes.every((u) => u.endsWith("/objects/alias")),
    "Only the requested internal association may be saved; no delivery writes",
  );
  console.log(
    JSON.stringify({
      artifacts,
      realSessionApiDatabase: true,
      rowCountry: "HN→PY",
      campaignRemainsActive: true,
      ownerAdvisor: true,
      sharedEditorAdvisor: true,
      nestedSelectorsStable: true,
      originalSales: 3,
      errors,
      writes,
    }),
  );
} catch (e) {
  if (page && !page.isClosed()) {
    await page.screenshot({ path: path.join(artifacts, "failure.png") });
    console.error((await page.locator("body").innerText()).slice(0, 2500));
  }
  throw e;
} finally {
  await browser.close();
  await db.session.deleteMany({
    where: { userId: { in: users.map((u) => u.id) } },
  });
  await db.metaAdAccount.delete({ where: { id: accountId } });
  await db.metaConnection.delete({ where: { id: connection.id } });
  await db.metaEffectivenessRow.deleteMany({ where: { aliasId: alias.id } });
  await db.metaAdvisorAssignment.deleteMany({ where: { aliasId: alias.id } });
  await db.metaAlias.delete({ where: { id: alias.id } });
  await db.metaAliasTable.delete({ where: { id: table.id } });
  await db.metaEffectivenessSheet.delete({ where: { id: inventory.id } });
  await db.metaAdvisor.deleteMany({ where: { sheetId: people.id } });
  await db.metaEffectivenessSheet.delete({ where: { id: people.id } });
  await db.auditEvent.deleteMany({
    where: { actorId: { in: users.map((u) => u.id) } },
  });
  await db.metaWorkspaceGrant.deleteMany({ where: { grantedById: owner.id } });
  await db.effectivenessGrant.deleteMany({ where: { grantedById: owner.id } });
  await db.user.deleteMany({ where: { id: { in: users.map((u) => u.id) } } });
  await db.$disconnect();
}
