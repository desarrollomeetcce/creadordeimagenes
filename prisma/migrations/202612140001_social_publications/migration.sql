CREATE TABLE "SocialMetaAuthorization" (
 "id" TEXT PRIMARY KEY,"actorId" TEXT NOT NULL,"connectionId" TEXT NOT NULL,"connectionRevision" INTEGER NOT NULL,
 "revision" INTEGER NOT NULL DEFAULT 1,"encryptedToken" TEXT NOT NULL,"metaUserId" TEXT NOT NULL,"scopes" JSONB NOT NULL,
 "expiresAt" TIMESTAMP(3),"createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,"updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
 UNIQUE("actorId","connectionId")
);
CREATE TABLE "SocialPublicationBatch" (
 "id" TEXT PRIMARY KEY,"actorId" TEXT NOT NULL,"categoryId" TEXT NOT NULL,"requestId" TEXT NOT NULL UNIQUE,"requestHash" TEXT NOT NULL,
 "authorizationId" TEXT NOT NULL,"status" TEXT NOT NULL DEFAULT 'PREPARING',"config" JSONB NOT NULL,"error" TEXT,
 "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,"updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
 CONSTRAINT "SocialPublicationBatch_status_check" CHECK ("status" IN ('PREPARING','READY','FAILED'))
);
CREATE TABLE "SocialPublicationMedia" (
 "id" TEXT PRIMARY KEY,"batchId" TEXT NOT NULL REFERENCES "SocialPublicationBatch"("id") ON DELETE CASCADE,
 "sourceId" TEXT NOT NULL,"path" TEXT NOT NULL,"mime" TEXT NOT NULL,"mediaType" TEXT NOT NULL,"size" INTEGER NOT NULL,
 "tokenHash" TEXT NOT NULL,"encryptedToken" TEXT NOT NULL,"expiresAt" TIMESTAMP(3) NOT NULL,"createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE "SocialPublication" (
 "id" TEXT PRIMARY KEY,"batchId" TEXT NOT NULL REFERENCES "SocialPublicationBatch"("id") ON DELETE CASCADE,
 "actorId" TEXT NOT NULL,"platform" TEXT NOT NULL,"pageId" TEXT NOT NULL,"instagramId" TEXT,"caption" TEXT NOT NULL,
 "mediaIds" JSONB NOT NULL,"commentsDisabled" BOOLEAN NOT NULL DEFAULT false,"authorizationRevision" INTEGER NOT NULL,
 "scheduledAt" TIMESTAMP(3) NOT NULL,"nextAttemptAt" TIMESTAMP(3) NOT NULL,"status" TEXT NOT NULL DEFAULT 'SCHEDULED',
 "revision" INTEGER NOT NULL DEFAULT 1,"leaseToken" TEXT,"leaseAt" TIMESTAMP(3),"steps" JSONB NOT NULL DEFAULT '{}',
 "remoteId" TEXT,"permalink" TEXT,"error" TEXT,"createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,"updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
 CONSTRAINT "SocialPublication_platform_check" CHECK ("platform" IN ('FACEBOOK','INSTAGRAM')),
 CONSTRAINT "SocialPublication_status_check" CHECK ("status" IN ('SCHEDULED','PUBLISHING','PUBLISHED','PUBLISHED_WARNING','FAILED','UNCERTAIN','CANCELLED'))
);
CREATE INDEX "SocialPublication_due_idx" ON "SocialPublication"("status","nextAttemptAt");
CREATE INDEX "SocialPublication_batch_idx" ON "SocialPublication"("batchId","createdAt");
CREATE INDEX "SocialPublicationBatch_scope_idx" ON "SocialPublicationBatch"("actorId","categoryId","createdAt");
CREATE INDEX "SocialPublicationMedia_expiry_idx" ON "SocialPublicationMedia"("expiresAt");
CREATE INDEX "SocialPublicationBatch_category_idx" ON "SocialPublicationBatch"("categoryId","createdAt");
