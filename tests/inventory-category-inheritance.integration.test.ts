import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { db } from "../lib/db";
import { authorizeFinancialRequest } from "../lib/meta-ads/financial-access";
import { saveInventoryCategories } from "../lib/meta-ads/inventory-categories";

test("inherits only category definitions and links, reusing existing categories under current permissions", async () => {
  assert.equal(new URL(process.env.DATABASE_URL!).pathname, "/generator_inventory_inheritance_qa");
  const tag = randomUUID();
  const user = (role: "OWNER" | "USER", suffix: string) => db.user.create({ data: {
    email: `${tag}-${suffix}@example.test`, name: "Prueba", passwordHash: "fixture-only", role, status: "APPROVED",
  } });
  try {
    const [owner, editor, reader] = await Promise.all([user("OWNER", "owner"), user("USER", "editor"), user("USER", "reader")]);
    const [source, target, unavailable] = await Promise.all([
      db.metaEffectivenessSheet.create({ data: { name: `Origen ${tag}`, kind: "INVENTORY" } }),
      db.metaEffectivenessSheet.create({ data: { name: `Destino ${tag}`, kind: "INVENTORY" } }),
      db.metaEffectivenessSheet.create({ data: { name: `Archivado ${tag}`, kind: "INVENTORY", archivedAt: new Date() } }),
    ]);
    const add = (sheetId: string, kind: string, name: string) =>
      db.metaInventoryCategory.create({ data: { sheetId, kind, name, key: name } });
    const [primary, secondary, existing] = await Promise.all([
      add(source.id, "PRIMARY", "Sistemas"), add(source.id, "SECONDARY", "Calidad"), add(target.id, "PRIMARY", "Sistemas"),
    ]);
    const item = await db.metaInventoryItem.create({ data: { sheetId: source.id, name: "Diplomado de origen" } });
    await db.metaInventoryItemCategory.create({ data: { itemId: item.id, categoryId: primary.id } });
    await db.metaInventoryCategoryRelation.create({ data: { primaryId: primary.id, secondaryId: secondary.id } });
    await db.effectivenessGrant.createMany({ data: [
      { scope: `TAB:${target.id}`, userId: editor.id, grantedById: owner.id, permission: "EDIT" },
      { scope: `TAB:${source.id}`, userId: reader.id, grantedById: owner.id, permission: "VIEW" },
      { scope: `TAB:${target.id}`, userId: reader.id, grantedById: owner.id, permission: "VIEW" },
    ] });
    const input = { listId: target.id, action: "INHERIT" as const, revision: target.categoryRevision, sourceListId: source.id };
    const authorize = (actor: typeof editor) => authorizeFinancialRequest(actor, "inventory/categories", "POST", new URLSearchParams(), input, `TAB:${target.id}`);
    await assert.rejects(authorize(reader), /solo lectura/);
    const actor = await authorize(editor);
    await assert.rejects(saveInventoryCategories(actor, { ...input, sourceListId: unavailable.id }), /origen/);
    const imported = await saveInventoryCategories(actor, input);
    assert.equal(imported.categories.length, 2);
    const copied = imported.categories.find((category) => category.name === "Calidad");
    assert.equal(copied?.kind, "SECONDARY");
    assert.notEqual(copied?.id, secondary.id);
    assert.deepEqual(imported.relations, [{ primaryId: existing.id, secondaryId: copied?.id }]);
    assert.deepEqual(imported.items, []);
    assert.deepEqual(imported.assignments, {});
    assert.equal(await db.metaInventoryItemCategory.count({ where: { itemId: item.id } }), 1);
    await assert.rejects(saveInventoryCategories(actor, input), /cambiaron/);
    const repeated = await saveInventoryCategories(actor, { ...input, revision: imported.revision });
    assert.equal(repeated.revision, imported.revision);
    assert.equal(repeated.categories.length, 2);
    assert.equal(repeated.relations.length, 1);
  } finally {
    await db.$disconnect();
  }
});
