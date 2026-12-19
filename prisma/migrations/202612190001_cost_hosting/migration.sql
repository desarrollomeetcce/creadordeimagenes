CREATE TABLE "FixedCostHosting" (
 "id" TEXT PRIMARY KEY, "sheetId" TEXT NOT NULL REFERENCES "FixedCostSheet"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
 "provider" TEXT NOT NULL, "server" TEXT NOT NULL, "createdOn" TEXT NOT NULL, "expiresOn" TEXT NOT NULL,
 "price" DECIMAL(14,2) NOT NULL, "currency" TEXT NOT NULL, "cadence" TEXT NOT NULL, "projects" JSONB NOT NULL,
 "accessCiphertext" TEXT, "version" INTEGER NOT NULL DEFAULT 1, "createdById" TEXT NOT NULL, "updatedById" TEXT NOT NULL,
 "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updatedAt" TIMESTAMP(3) NOT NULL
);
CREATE INDEX "FixedCostHosting_sheetId_expiresOn_idx" ON "FixedCostHosting"("sheetId","expiresOn");
