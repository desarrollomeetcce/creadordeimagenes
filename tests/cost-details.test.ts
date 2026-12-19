import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID, randomBytes } from "node:crypto";
import { costDetailRoute } from "../lib/cost-details";

test("child projects merge independent edits, protect credentials and never create financial rows", async () => {
  process.env.AI_MASTER_KEY = randomBytes(32).toString("base64");
  const rows = new Map<string, any>();
  const logs: unknown[] = [];
  const tx: any = {
    fixedCostEntry: {
      findUnique: async () => ({ id: "hosting", sheetId: "sheet" }),
    },
    fixedCostDetail: {
      findUnique: async ({ where }: any) => rows.get(where.id),
      aggregate: async () => ({
        _count: { _all: rows.size },
        _max: { position: rows.size },
      }),
      create: async ({ data }: any) => {
        const row = {
          name: "",
          domain: "",
          description: "",
          url: "",
          loginUrl: "",
          username: "",
          version: 1,
          ...data,
        };
        rows.set(row.id, row);
        return row;
      },
      update: async ({ where, data }: any) => {
        const row = {
          ...rows.get(where.id),
          ...data,
          version: rows.get(where.id).version + 1,
        };
        rows.set(row.id, row);
        return row;
      },
      delete: async ({ where }: any) => rows.delete(where.id),
    },
    user: { findUnique: async () => ({ name: "Fixture" }) },
    auditEvent: {
      create: async ({ data }: any) => {
        logs.push(data);
        return data;
      },
    },
  };
  const rights: { owner: boolean; sheetIds: string[] | null } = {
    owner: true,
    sheetIds: null,
  };
  const call = (method: string, p: string[], body: any, scope = rights) =>
    costDetailRoute(
      tx,
      { id: "editor" },
      scope,
      method,
      ["details", ...p],
      async () => body,
    ) as Promise<any>;
  const id = randomUUID();
  const created = (await call("POST", [], { id, parentId: "hosting" })).row;
  assert.equal(rows.size, 1);
  assert.equal(
    (await call("POST", [], { id, parentId: "hosting" })).row.id,
    id,
  );
  assert.equal(rows.size, 1);
  const base = {
    name: "",
    domain: "",
    description: "",
    url: "",
    loginUrl: "",
    username: "",
  };
  await call("PATCH", [id], { base, entry: { ...base, name: "Proyecto A" } });
  await call("PATCH", [id], {
    base,
    entry: { ...base, domain: "example.test" },
  });
  assert.equal(rows.get(id).name, "Proyecto A");
  assert.equal(rows.get(id).domain, "example.test");
  await assert.rejects(
    call("PATCH", [id], { base, entry: { ...base, name: "Otro" } }),
    /Otra persona/,
  );
  await assert.rejects(
    call("PATCH", [id], {
      base,
      entry: { ...base, url: "https://user:password@example.test" },
    }),
    /sin contraseñas/,
  );
  await assert.rejects(
    call(
      "POST",
      [id, "password"],
      { version: 3 },
      { owner: false, sheetIds: null },
    ),
    /Solo el propietario/,
  );
  const saved = await call("POST", [id, "password"], {
    version: 3,
    value: "fake-fixture-secret",
  });
  assert.equal(saved.row.hasPassword, true);
  assert.equal(saved.row.passwordCiphertext, undefined);
  assert(!rows.get(id).passwordCiphertext.includes("fake-fixture-secret"));
  assert.equal(
    (await call("POST", [id, "password"], { version: 4 })).password,
    "fake-fixture-secret",
  );
  assert(!JSON.stringify(logs).includes("fake-fixture-secret"));
  await assert.rejects(
    call("DELETE", [id], { version: 4 }, { owner: false, sheetIds: null }),
    /Solo el propietario/,
  );
  await assert.rejects(
    call(
      "POST",
      [],
      { id: randomUUID(), parentId: "hosting" },
      { owner: false, sheetIds: ["other"] },
    ),
    /No tienes acceso/,
  );
  await call("DELETE", [id], { version: 4 });
  assert.equal(rows.size, 0);
  assert.equal(created.parentId, "hosting");
});
