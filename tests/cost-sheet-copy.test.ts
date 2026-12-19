import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { fixedCostRoutes } from "../lib/fixed-costs";
import { NextRequest } from "next/server";
import { db } from "../lib/db";
test("sheet duplication is explicit, replay safe and copies project metadata without credentials", async () => {
  const original = db.$transaction;
  let role = "OWNER";
  const sheets: any[] = [{ id: "source", name: "Servidores" }],
    receipts = new Map<string, any>(),
    costs: any[] = [],
    children: any[] = [];
  const tx: any = {
    $executeRaw: async () => 0,
    $queryRaw: async () => [
      { id: "owner", role, status: "APPROVED", archivedAt: null },
    ],
    fixedCostGrant: { findUnique: async () => ({ permission: "VIEW" }) },
    fixedCostSheet: {
      findUnique: async ({ where }: any) =>
        sheets.find((s) =>
          where.id ? s.id === where.id : s.name === where.name,
        ),
      create: async ({ data }: any) => {
        const row = { id: randomUUID(), ...data };
        sheets.push(row);
        return row;
      },
    },
    fixedCostSheetCopy: {
      findUnique: async ({ where }: any) => receipts.get(where.requestId),
      create: async ({ data }: any) => {
        receipts.set(data.requestId, data);
        return data;
      },
    },
    fixedCostEntry: {
      findMany: async () => [
        {
          id: "expense",
          sheetId: "source",
          seriesId: "old",
          version: 4,
          concept: "Hosting",
          amount: "100",
          currency: "PEN",
        },
      ],
      createMany: async ({ data }: any) => {
        costs.push(...data);
        return { count: data.length };
      },
    },
    fixedCostDetail: {
      findMany: async ({ select }: any) => {
        assert(!select.passwordCiphertext);
        return [
          {
            id: "project",
            parentId: "expense",
            sheetId: "source",
            version: 3,
            position: 1,
            name: "Web",
            domain: "example.test",
            description: "",
            url: "https://example.test",
            loginUrl: "",
            username: "demo",
          },
        ];
      },
      createMany: async ({ data }: any) => {
        children.push(...data);
        return { count: data.length };
      },
    },
    fixedCostOption: { upsert: async () => ({}) },
    user: { findUnique: async () => ({ name: "Fixture" }) },
    auditEvent: { create: async ({ data }: any) => data },
  };
  (db as any).$transaction = async (cb: any) => cb(tx);
  const call = async (body: any) =>
    (
      await fixedCostRoutes(
        new NextRequest(
          "http://localhost/api/fixed-costs/sheets/source/duplicate",
          { method: "POST" },
        ),
        ["fixed-costs", "sheets", "source", "duplicate"],
        { id: "owner", role },
        async () => body,
      )
    ).json();
  try {
    const request = {
      requestId: randomUUID(),
      name: "Copia",
      from: "2026-12-01",
      to: "2026-12-31",
      includeEntries: true,
    };
    const first = await call(request);
    assert.equal(first.copiedCount, 1);
    assert.equal(costs.length, 1);
    assert.equal(children.length, 1);
    assert.notEqual(costs[0].id, "expense");
    assert.equal(children[0].parentId, costs[0].id);
    assert.equal(children[0].sheetId, first.sheet.id);
    assert.equal(children[0].passwordCiphertext, undefined);
    assert.equal((await call(request)).replayed, true);
    assert.equal(costs.length, 1);
    await assert.rejects(call({ ...request, name: "Otra" }), /otros datos/);
    await call({
      ...request,
      requestId: randomUUID(),
      name: "Vacía",
      includeEntries: false,
    });
    assert.equal(costs.length, 1);
    assert.equal(children.length, 1);
    role = "USER";
    await assert.rejects(
      call({ ...request, requestId: randomUUID(), name: "No autorizada" }),
      /acceso/,
    );
  } finally {
    (db as any).$transaction = original;
  }
});
