CREATE TABLE "FixedCostDraft" (
 "id" TEXT PRIMARY KEY,"sheetId" TEXT NOT NULL,"date" TEXT NOT NULL,"entryType" TEXT NOT NULL,
 "entry" JSONB NOT NULL,"version" INTEGER NOT NULL DEFAULT 1,"baseEntryVersion" INTEGER,
 "issue" TEXT NOT NULL,"updatedById" TEXT NOT NULL,"updatedAt" TIMESTAMP(3) NOT NULL
);
CREATE INDEX "FixedCostDraft_sheetId_date_entryType_idx" ON "FixedCostDraft"("sheetId","date","entryType");
CREATE TABLE "FixedCostDetail" (
 "id" TEXT PRIMARY KEY,"parentId" TEXT NOT NULL,"sheetId" TEXT NOT NULL,"position" INTEGER NOT NULL,
 "name" TEXT NOT NULL DEFAULT '',"domain" TEXT NOT NULL DEFAULT '',"description" TEXT NOT NULL DEFAULT '',
 "url" TEXT NOT NULL DEFAULT '',"loginUrl" TEXT NOT NULL DEFAULT '',"username" TEXT NOT NULL DEFAULT '',
 "passwordCiphertext" TEXT,"version" INTEGER NOT NULL DEFAULT 1,"updatedById" TEXT NOT NULL,"updatedAt" TIMESTAMP(3) NOT NULL
);
CREATE INDEX "FixedCostDetail_parentId_position_idx" ON "FixedCostDetail"("parentId","position");
CREATE INDEX "FixedCostDetail_sheetId_idx" ON "FixedCostDetail"("sheetId");
CREATE TABLE "FixedCostLiveIdentity" ("id" TEXT PRIMARY KEY,"createdById" TEXT NOT NULL,"createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP);
