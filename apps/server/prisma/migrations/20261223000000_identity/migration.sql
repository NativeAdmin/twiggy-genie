BEGIN;
ALTER TABLE "User" ADD COLUMN "isEvaluation" BOOLEAN NOT NULL DEFAULT false,
  ALTER COLUMN "passwordHash" DROP NOT NULL,
  ADD CONSTRAINT "User_login_kind" CHECK ("isEvaluation" = ("passwordHash" IS NULL));
ALTER TABLE "UserProfile" ADD COLUMN "displayName" TEXT,
  ALTER COLUMN "city" DROP NOT NULL, ALTER COLUMN "diet" DROP NOT NULL;

ALTER TABLE "Address" ADD COLUMN "city" TEXT,
  ADD COLUMN "isDefault" BOOLEAN NOT NULL DEFAULT false;
UPDATE "Address" a SET "city" = p."city" FROM "UserProfile" p WHERE a."userId" = p."userId";
ALTER TABLE "Address" ALTER COLUMN "city" SET NOT NULL;
UPDATE "Address" SET "isDefault" = true WHERE id IN (
  SELECT DISTINCT ON ("userId") id FROM "Address"
  WHERE "deletedAt" IS NULL ORDER BY "userId", "createdAt", id
);
CREATE UNIQUE INDEX "Address_one_active_default" ON "Address" ("userId")
  WHERE "isDefault" AND "deletedAt" IS NULL;
COMMIT;
