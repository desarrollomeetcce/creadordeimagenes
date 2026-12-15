CREATE TABLE "SocialPageFolder" (
 "id" TEXT PRIMARY KEY,"actorId" TEXT NOT NULL REFERENCES "User"("id") ON DELETE CASCADE,"connectionId" TEXT NOT NULL REFERENCES "MetaConnection"("id") ON DELETE CASCADE,"name" TEXT NOT NULL,
 "pageIds" JSONB NOT NULL,"revision" INTEGER NOT NULL DEFAULT 1,
 "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,"updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
 CONSTRAINT "SocialPageFolder_pages_check" CHECK (jsonb_typeof("pageIds")='array' AND jsonb_array_length("pageIds") BETWEEN 1 AND 30),
 UNIQUE("actorId","connectionId","name")
);
CREATE INDEX "SocialPageFolder_scope_idx" ON "SocialPageFolder"("actorId","connectionId");
