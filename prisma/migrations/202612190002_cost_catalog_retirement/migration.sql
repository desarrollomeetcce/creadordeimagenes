ALTER TABLE "FixedCostOption" ADD COLUMN "archivedAt" TIMESTAMP(3);
INSERT INTO "FixedCostOption" ("id","kind","key","name","createdAt")
SELECT md5('cost-sheet:' || "id"), 'UNIT',
 lower(regexp_replace(btrim(regexp_replace(normalize("name", NFD), U&'[\0300-\036f]', '', 'g')), '\s+', ' ', 'g')),
 "name", CURRENT_TIMESTAMP
FROM "FixedCostSheet" ORDER BY "createdAt","id"
ON CONFLICT ("kind","key") DO NOTHING;
