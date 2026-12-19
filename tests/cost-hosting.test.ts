import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { hostingSchema, monthlyHostingCost } from "../lib/cost-hosting";
import { hostingRoute } from "../lib/fixed-cost-hosting";
import { decryptKey } from "../lib/crypto";
const business = {
  id: randomUUID(),
  name: "Negocio",
  url: "https://example.test",
  accessUrl: "https://example.test/admin",
};
const entry = () => ({
  id: randomUUID(),
  version: null,
  sheetId: "sheet",
  provider: "Proveedor",
  server: "Servidor 1",
  createdOn: "2026-01-01",
  expiresOn: "2027-01-01",
  price: "120.00",
  currency: "USD",
  cadence: "ANNUAL",
  projects: [business],
});
test("hosting has exact monthly equivalents, bounded real dates and safe URLs", () => {
  assert.equal(monthlyHostingCost("120.00", "ANNUAL"), "10.00");
  assert.equal(monthlyHostingCost("100.00", "SEMIANNUAL"), "16.67");
  assert.equal(monthlyHostingCost("1.01", "MONTHLY"), "1.01");
  for (const patch of [
    { price: "1.001" },
    { price: "-1" },
    { createdOn: "2026-02-30" },
    { expiresOn: "2025-01-01" },
    { cadence: "WEEKLY" },
    { projects: [{ ...business, url: "javascript:alert(1)" }] },
    { projects: [{ ...business, url: "https://user:secret@example.test" }] },
    { projects: [business, business] },
  ])
    assert.equal(
      hostingSchema.safeParse({ ...entry(), ...patch }).success,
      false,
    );
});
test("hosting route keeps secrets out of lists, preserves them on metadata edits, checks revision and credentials ownership", async () => {
  const old = process.env.AI_MASTER_KEY;
  process.env.AI_MASTER_KEY = Buffer.alloc(32, 17).toString("base64");
  let stored: any,
    retired = false;
  const events: any[] = [];
  const tx: any = {
    user: { findUnique: async () => ({ name: "Fixture Owner" }) },
    auditEvent: { create: async ({ data }: any) => events.push(data) },
    fixedCostSheet: { findUnique: async () => ({ id: "sheet" }) },
    fixedCostOption: {
      findMany: async () =>
        retired ? [] : [{ key: "negocio", name: "Negocio" }],
    },
    fixedCostHosting: {
      findUnique: async ({ where }: any) =>
        stored?.id === where.id ? stored : null,
      findMany: async () => (stored ? [stored] : []),
      create: async ({ data }: any) => (stored = { ...data, version: 1 }),
      update: async ({ data }: any) =>
        (stored = { ...stored, ...data, version: stored.version + 1 }),
    },
    activity: { create: async ({ data }: any) => events.push(data) },
  };
  const owner = { owner: true, canEdit: true, sheetIds: null },
    editor = { owner: false, canEdit: true, sheetIds: null };
  const call = (
    method: string,
    parts: string[],
    b?: unknown,
    rights = owner,
    q = new URLSearchParams(),
  ) =>
    hostingRoute(tx, rights, { id: "owner" }, method, parts, q, async () => b);
  try {
    const hosting = entry();
    const access = {
      server: {
        url: "https://example.test/panel",
        username: "root-test",
        password: "fixture-secret",
      },
      projects: [
        {
          id: business.id,
          username: "project-user",
          password: "project-secret",
        },
      ],
    };
    await call("POST", ["servers"], { hosting, access });
    assert(
      stored.accessCiphertext &&
        !stored.accessCiphertext.includes("fixture-secret"),
    );
    assert.equal(
      JSON.parse(
        decryptKey(stored.accessCiphertext, `cost-hosting:${hosting.id}`),
      ).server.password,
      "fixture-secret",
    );
    const list = JSON.stringify(await call("GET", ["servers"]));
    assert(
      !list.includes("Ciphertext") &&
        !list.includes("fixture-secret") &&
        !list.includes("root-test"),
    );
    assert.equal(JSON.stringify(events).includes("secret"), false);
    await assert.rejects(
      call("POST", ["servers", hosting.id, "access"], { version: 1 }, editor),
      /propietario/,
    );
    await assert.rejects(
      call(
        "POST",
        ["servers"],
        { hosting: { ...hosting, version: 1 }, access },
        editor,
      ),
      /propietario/,
    );
    await call(
      "POST",
      ["servers"],
      { hosting: { ...hosting, version: 1, provider: "Editado" } },
      editor,
    );
    const shown: any = await call("POST", ["servers", hosting.id, "access"], {
      version: 2,
    });
    assert.equal(shown.access.server.password, "fixture-secret");
    await assert.rejects(
      call("POST", ["servers"], { hosting: { ...hosting, version: 1 } }),
      /otra ventana/,
    );
    await assert.rejects(
      call(
        "GET",
        ["servers"],
        undefined,
        { owner: false, canEdit: false, sheetIds: ["other"] } as any,
        new URLSearchParams({ sheet: "sheet" }),
      ),
      /acceso/,
    );
    retired = true;
    await assert.rejects(
      call("POST", ["servers"], { hosting: entry() }),
      /Registra primero/,
    );
    await call("POST", ["servers"], {
      hosting: { ...hosting, version: 2 },
      access: null,
    });
    assert.equal(stored.accessCiphertext, null);
  } finally {
    if (old === undefined) delete process.env.AI_MASTER_KEY;
    else process.env.AI_MASTER_KEY = old;
  }
});
