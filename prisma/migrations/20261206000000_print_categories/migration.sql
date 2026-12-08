CREATE TABLE "PrintCategory" (
    "id" TEXT NOT NULL,
    "siteId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "nameKey" TEXT NOT NULL,
    CONSTRAINT "PrintCategory_pkey" PRIMARY KEY ("id")
);

ALTER TABLE "PrintArtwork" ADD COLUMN "categoryId" TEXT;
CREATE UNIQUE INDEX "PrintCategory_siteId_id_key" ON "PrintCategory"("siteId", "id");
CREATE UNIQUE INDEX "PrintCategory_siteId_nameKey_key" ON "PrintCategory"("siteId", "nameKey");
CREATE INDEX "PrintArtwork_siteId_categoryId_idx" ON "PrintArtwork"("siteId", "categoryId");
ALTER TABLE "PrintCategory" ADD CONSTRAINT "PrintCategory_siteId_fkey"
    FOREIGN KEY ("siteId") REFERENCES "Site"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "PrintArtwork" ADD CONSTRAINT "PrintArtwork_siteId_categoryId_fkey"
    FOREIGN KEY ("siteId", "categoryId") REFERENCES "PrintCategory"("siteId", "id") ON DELETE NO ACTION ON UPDATE CASCADE;
