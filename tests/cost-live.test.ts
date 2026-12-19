import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import {
  costLiveRoute,
  liveCostSchema,
  serializeCostEntry,
} from "../lib/cost-live";
const schema = () => liveCostSchema();
const base = () =>
  schema().parse({
    project: "",
    unit: "",
    sheetId: "sheet",
    date: "2026-12-19",
    kind: "FIXED",
    concept: "",
    unitPrice: "",
    amount: "0.00",
    bonus: "0.00",
    conversionRate: null,
    currency: "PEN",
    paid: false,
  });
test("live costs share incomplete drafts, merge different cells, fence conflicts and never recreate removed rows", async () => {
  const rows = new Map<string, any>(),
    drafts = new Map<string, any>(),
    identities = new Set<string>();
  const tx: any = {
    fixedCostEntry: {
      findUnique: async ({ where }: any) => rows.get(where.id) ?? null,
      create: async ({ data }: any) => {
        const row = { ...data };
        rows.set(data.id, row);
        return row;
      },
      update: async ({ where, data }: any) => {
        const row = { ...rows.get(where.id), ...data };
        rows.set(where.id, row);
        return row;
      },
    },
    fixedCostDraft: {
      findUnique: async ({ where }: any) => drafts.get(where.id) ?? null,
      upsert: async ({ where, create, update }: any) => {
        const row = drafts.has(where.id)
          ? { ...drafts.get(where.id), ...update }
          : create;
        drafts.set(where.id, row);
        return row;
      },
      delete: async ({ where }: any) => drafts.delete(where.id),
    },
    fixedCostLiveIdentity: {
      findUnique: async ({ where }: any) =>
        identities.has(where.id) ? { id: where.id } : null,
      create: async ({ data }: any) => {
        identities.add(data.id);
        return data;
      },
    },
    fixedCostSheet: { findUnique: async () => ({ id: "sheet" }) },
    fixedCostOption: { findUnique: async () => null },
    fixedCostDetail: { count: async () => 0 },
    user: { findUnique: async () => ({ name: "Fixture" }) },
    auditEvent: { create: async ({ data }: any) => data },
  };
  const id = randomUUID(),
    initial = base();
  const save = async (
    entry: any,
    baseline: any,
    actor = "one",
    existing = false,
  ) =>
    (
      (await costLiveRoute(tx, { id: actor }, "POST", ["live"], async () => ({
        rows: [
          {
            key: id,
            ...(existing ? { id } : { requestId: id }),
            entry,
            base: baseline,
          },
        ],
      }))) as any
    ).rows[0].row;
  const draft = await save({ ...initial, concept: "Hostinger" }, initial);
  assert(draft.isDraft);
  assert.equal(rows.size, 0);
  assert.equal(drafts.size, 1);
  const confirmed = await save(
    {
      ...draft,
      unitPrice: "10.00",
      id: undefined,
      version: undefined,
      isDraft: undefined,
      draftIssue: undefined,
    },
    initial,
  ).catch(() => null);
  // DTOs never contain view metadata; submit only entry fields.
  assert.equal(confirmed, null);
  const clean = schema().parse(drafts.get(id).entry);
  const first = await save({ ...clean, unitPrice: "10.00" }, clean);
  assert.equal(first.isDraft, undefined);
  assert.equal(rows.size, 1);
  assert.equal(drafts.size, 0);
  const baseline = schema().parse(serializeCostEntry(rows.get(id)));
  await save(
    { ...baseline, concept: "Hostinger compartido" },
    baseline,
    "one",
    true,
  );
  await save(
    { ...baseline, notes: "Dominio de compañera" },
    baseline,
    "two",
    true,
  );
  assert.equal(rows.get(id).concept, "Hostinger compartido");
  assert.equal(rows.get(id).notes, "Dominio de compañera");
  await assert.rejects(
    save({ ...baseline, concept: "Sobrescribir" }, baseline, "two", true),
    /Otra persona/,
  );
  const current = schema().parse(serializeCostEntry(rows.get(id)));
  await save({ ...current, unitPrice: "" }, current, "one", true);
  assert.equal(rows.get(id).amount, "10.00");
  assert.equal(drafts.size, 1);
  const incomplete = schema().parse(drafts.get(id).entry);
  await save({ ...incomplete, unitPrice: "12.00" }, incomplete, "two", true);
  assert.equal(rows.get(id).amount, "12.00");
  assert.equal(rows.size, 1);
  assert.equal(drafts.size, 0);
  rows.delete(id);
  await assert.rejects(
    save({ ...current, unitPrice: "20" }, current, "one", true),
    /retirada/,
  );
  await assert.rejects(save(current, initial), /retirada/);
  assert.equal(rows.size, 0);
});
