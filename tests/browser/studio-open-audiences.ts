import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { Prisma } from "@prisma/client";
import { db } from "../../lib/db";
const base = process.env.EDITOR_BASE_URL ?? "http://127.0.0.1:3196";
assert(["localhost", "127.0.0.1"].includes(new URL(base).hostname));
assert(process.env.DATABASE_URL?.includes("library_organization_test") && process.env.DATABASE_URL.includes("/workspace/work/pgdata"));
const imported = await import(process.env.PLAYWRIGHT_MODULE_PATH ?? "playwright");
const { chromium } = imported.default ?? imported;
const tag = "open-audience-" + randomUUID();
const owner = await db.user.create({ data: { name: "Administrador QA", email: tag + "@example.test", role: "OWNER", status: "APPROVED", passwordHash: "synthetic" } });
const raw = randomUUID(), sessionId = createHash("sha256").update(raw).digest("hex");
await db.session.create({ data: { id: sessionId, userId: owner.id, expiresAt: new Date(Date.now() + 3600000) } });
const connection = await db.metaConnection.create({ data: { ownerId: owner.id, name: tag, transport: "API", verifiedAt: new Date(), encryptedToken: "synthetic-no-provider" } });
const accountId = Date.now() + "73";
await db.metaAdAccount.create({ data: { id: accountId, connectionId: connection.id, name: "Cuenta de prueba", currency: "PEN", timezone: "America/Lima" } });
const previous = await db.metaWorkspaceSharing.findUnique({ where: { id: "global" } });
await db.metaWorkspaceSharing.upsert({ where: { id: "global" }, create: { id: "global", primaryAccountIds: [accountId] }, update: { primaryAccountIds: [accountId] } });
const project = await db.project.create({ data: { name: "Proyecto QA", ownerId: owner.id, studio: { country: "PE" } } });
const category = await db.category.create({ data: { projectId: project.id, name: "PERÚ QA", studio: { country: "PE" } } });
const sub = await db.subproduct.create({ data: { categoryId: category.id, name: "Gestión de restaurantes QA", studio: { campaignTemplates: { PE: {
  accountId, pageId: "999001", country: "PE", dailyBudget: 8, body: "Solicita información", headline: "Gestión de restaurantes", audiences: [
    { name: "Conjunto principal", ageMin: 24, ageMax: 60, gender: "ALL", strictAge: true, interestSource: "MANUAL", interests: [{ id: "12345", name: "Interés de prueba" }], selectionProofs: ["synthetic-expired"] },
    { name: "Segundo conjunto", ageMin: 29, ageMax: 65, gender: "ALL", strictAge: false },
  ],
} } } } });
const artifacts = await mkdtemp(path.join(tmpdir(), "studio-open-audiences-"));
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH ?? "/usr/bin/chromium", headless: true, args: ["--no-sandbox"] });
let page: any;
try {
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  await context.addCookies([{ name: "session", value: raw, url: base, httpOnly: true, sameSite: "Strict" }]);
  page = await context.newPage();
  const errors: string[] = [], posts: string[] = [], forbidden: string[] = [], audienceReads: string[] = [];
  page.on("pageerror", (e: Error) => errors.push(e.message));
  page.on("request", (r: any) => {
    if (r.method() !== "GET") posts.push(new URL(r.url()).pathname);
    if (/audience-options|audience-presets|part=audiences/.test(r.url())) audienceReads.push(r.url());
    if (/campaign-suggestion|\/generate|\/publish|\/launches/.test(r.url()) && r.method() !== "GET") forbidden.push(r.url());
  });
  await page.route("**/api/creative-studio/account-resources/*", (route: any) => route.fulfill({ status: 200, json: { pages: [{ id: "999001", name: "Página QA" }], audiences: [] } }));
  await page.goto(base + `/?view=projects&project=${project.id}&category=${category.id}&subproduct=${sub.id}`, { waitUntil: "networkidle" });
  const campaign = page.locator(".studio-campaign");
  await campaign.waitFor();
  const stage = campaign.locator('[data-campaign-field="audiences"]');
  await stage.locator(":scope > summary").click();
  const tabs = stage.getByRole("tablist", { name: "Conjuntos de anuncios", exact: true });
  await tabs.getByRole("tab").first().waitFor();
  const readsBefore = audienceReads.length;
  await campaign.getByRole("button", { name: "Usar público abierto 1", exact: true }).click();
  assert.equal(await campaign.getByRole("button", { name: /Interés de prueba/ }).count(), 0);
  const firstName = campaign.getByRole("textbox", { name: "Nombre del conjunto 1", exact: true });
  await firstName.fill("Principal abierto");
  assert.equal(await campaign.getByRole("spinbutton", { name: "Edad mínima del público 1", exact: true }).inputValue(), "24");
  const heightTwo = await stage.evaluate((el: HTMLElement) => el.getBoundingClientRect().height);
  await tabs.getByRole("tab", { name: "Editar conjunto 2", exact: true }).click();
  await campaign.getByRole("spinbutton", { name: "Edad mínima del público 2", exact: true }).fill("37");
  await tabs.getByRole("tab", { name: "Editar conjunto 1", exact: true }).click();
  assert.equal(await firstName.inputValue(), "Principal abierto");
  const add = stage.getByRole("button", { name: "Agregar conjunto de anuncios", exact: true });
  const horizontalBefore = await campaign.evaluate((el: HTMLElement) => el.scrollLeft);
  await add.click();
  await campaign.getByRole("textbox", { name: "Nombre del conjunto 3", exact: true }).fill("Tercer conjunto abierto");
  await add.click();
  await campaign.getByRole("textbox", { name: "Nombre del conjunto 4", exact: true }).fill("Cuarto conjunto abierto");
  assert.equal(await tabs.getByRole("tab").count(), 4);
  assert.equal(await stage.locator('[role="tabpanel"]:visible').count(), 1);
  assert(await stage.evaluate((el: HTMLElement) => el.scrollWidth <= el.clientWidth + 2), "Audience stage must fit the campaign column");
  await tabs.getByRole("tab", { name: "Editar conjunto 1", exact: true }).click();
  const heightFour = await stage.evaluate((el: HTMLElement) => el.getBoundingClientRect().height);
  assert(heightFour <= heightTwo + 2, `Adding sets must not stack panels: ${heightTwo} -> ${heightFour}`);
  assert.equal(await campaign.evaluate((el: HTMLElement) => el.scrollLeft), horizontalBefore, "Adding a tab must not pan the campaign form sideways");
  await tabs.getByRole("tab", { name: "Editar conjunto 4", exact: true }).click();
  await page.screenshot({ path: path.join(artifacts, "cuatro-conjuntos.png") });
  // A validation link opens the correct hidden panel and focuses its precise control.
  await campaign.getByRole("textbox", { name: "Nombre del conjunto 4", exact: true }).fill("");
  await tabs.getByRole("tab", { name: "Editar conjunto 1", exact: true }).click();
  const problem = campaign.locator(".studio-validation-summary").getByRole("button", { name: /Público 4.*nombre del conjunto/ });
  await problem.click();
  assert.equal(await tabs.getByRole("tab", { name: "Editar conjunto 4", exact: true }).getAttribute("aria-selected"), "true");
  const fourth = campaign.getByRole("textbox", { name: "Nombre del conjunto 4", exact: true });
  await fourth.fill("Cuarto conjunto abierto");
  for (let i = 4; i < 10; i++) await add.click();
  assert.equal(await tabs.getByRole("tab").count(), 10); assert(await add.isDisabled());
  await tabs.getByRole("tab", { name: "Editar conjunto 10", exact: true }).focus();
  await page.keyboard.press("Home");
  assert.equal(await tabs.getByRole("tab", { name: "Editar conjunto 1", exact: true }).getAttribute("aria-selected"), "true");
  assert.equal(await firstName.inputValue(), "Principal abierto");
  assert.equal(audienceReads.length, readsBefore, "Switching/adding/open do not query targeting or invoke AI");
  await page.setViewportSize({ width: 390, height: 844 });
  const mobileTab = page.getByRole("button", { name: "03 Campaña", exact: true });
  if (await mobileTab.isVisible()) await mobileTab.click();
  await tabs.getByRole("tab", { name: "Editar conjunto 1", exact: true }).click();
  assert.equal(await stage.locator('[role="tabpanel"]:visible').count(), 1);
  await page.screenshot({ path: path.join(artifacts, "movil.png") });
  assert.deepEqual(errors, []); assert.deepEqual(forbidden, []);
  console.log(JSON.stringify({ artifacts, realSessionApiDatabase: true, targetingReadsMocked: true, openAudience: true, thirdAndFourth: true, maxTen: true, stateRetained: true, keyboard: true, errorRevealsPanel: true, heightTwo, heightFour, audienceReadsDuringEdits: audienceReads.length - readsBefore, errors, posts, forbidden }));
} catch (e) {
  if (page) { await page.screenshot({ path: path.join(artifacts, "failure.png") }); console.error((await page.locator("body").innerText()).slice(0, 4000)); }
  throw e;
} finally {
  await browser.close();
  await db.session.deleteMany({ where: { userId: owner.id } });
  await db.subproduct.delete({ where: { id: sub.id } });
  await db.category.delete({ where: { id: category.id } });
  await db.project.delete({ where: { id: project.id } });
  await db.metaAdAccount.delete({ where: { id: accountId } });
  await db.metaConnection.delete({ where: { id: connection.id } });
  await db.auditEvent.deleteMany({ where: { actorId: owner.id } });
  await db.user.delete({ where: { id: owner.id } });
  if (previous) await db.metaWorkspaceSharing.update({ where: { id: "global" }, data: { primaryAccountIds: previous.primaryAccountIds ?? Prisma.DbNull } });
  else await db.metaWorkspaceSharing.delete({ where: { id: "global" } });
  await db.$disconnect();
}
