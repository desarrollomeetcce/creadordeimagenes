import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import sharp from "sharp";
import { db } from "../lib/db";
import { metaThumbnail } from "../lib/meta-ads/thumbnail";
test("Miniatura ampliable:720px, caché compartida y autorización vigente incluso después de descargar", async () => {
  assert(
    process.env.DATABASE_URL?.includes("library_organization_test") &&
      process.env.DATABASE_URL.includes("/workspace/work/pgdata"),
  );
  const tag = "image-hover-" + randomUUID(),
    native = globalThis.fetch;
  const users = await Promise.all(
    ["OWNER", "USER"].map((role, i) =>
      db.user.create({
        data: {
          name: tag,
          email: `${tag}-${i}@example.test`,
          role: role as "OWNER" | "USER",
          status: "APPROVED",
          passwordHash: "synthetic",
        },
      }),
    ),
  );
  const [owner, viewer] = users;
  const connection = await db.metaConnection.create({
      data: { ownerId: owner.id, name: tag, transport: "API" },
    }),
    accountId = Date.now() + "71",
    id = Date.now() + "72";
  await db.metaAdAccount.create({
    data: {
      id: accountId,
      name: tag,
      currency: "PEN",
      timezone: "America/Lima",
      connectionId: connection.id,
    },
  });
  await db.metaAdObject.create({
    data: {
      id,
      accountId,
      name: tag,
      level: "ad",
      thumbnailUrl: "https://synthetic.fbcdn.net/" + tag,
    },
  });
  await db.metaAccountGrant.create({ data: { accountId, userId: viewer.id } });
  const bytes = await sharp({
    create: { width: 1200, height: 800, channels: 3, background: "#3388bb" },
  })
    .jpeg()
    .toBuffer();
  let reads = 0,
    revoke = false;
  globalThis.fetch = async (input) => {
    assert.match(String(input), /^https:\/\/synthetic\.fbcdn\.net\//);
    reads++;
    if (revoke)
      await db.metaAccountGrant.deleteMany({
        where: { accountId, userId: viewer.id },
      });
    return new Response(new Uint8Array(bytes), {
      headers: { "Content-Type": "image/jpeg" },
    });
  };
  try {
    const first = await metaThumbnail(viewer, id);
    assert.equal(first.headers.get("cache-control"), "private, no-store");
    const metadata = await sharp(
      Buffer.from(await first.arrayBuffer()),
    ).metadata();
    assert.equal(metadata.width, 720);
    assert.equal(metadata.height, 480);
    await metaThumbnail(viewer, id);
    assert.equal(reads, 1);
    await db.metaAccountGrant.deleteMany({
      where: { accountId, userId: viewer.id },
    });
    await assert.rejects(
      metaThumbnail(viewer, id),
      /Cuenta publicitaria no disponible/,
    );
    assert.equal(reads, 1);
    await db.metaAccountGrant.create({
      data: { accountId, userId: viewer.id },
    });
    await db.metaAdObject.update({
      where: { id },
      data: { thumbnailUrl: "https://synthetic.fbcdn.net/" + tag + "?v=2" },
    });
    revoke = true;
    await assert.rejects(
      metaThumbnail(viewer, id),
      /Cuenta publicitaria no disponible/,
    );
    assert.equal(reads, 2);
  } finally {
    globalThis.fetch = native;
    await db.metaAdAccount.delete({ where: { id: accountId } });
    await db.metaConnection.delete({ where: { id: connection.id } });
    await db.user.deleteMany({ where: { id: { in: users.map((u) => u.id) } } });
    await db.$disconnect();
  }
});
