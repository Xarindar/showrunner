CREATE TABLE "PrintProductPreview" (
  "key" TEXT PRIMARY KEY,
  "artworkId" TEXT NOT NULL REFERENCES "PrintArtwork"("id") ON DELETE CASCADE,
  "familyKey" TEXT NOT NULL,
  "moulding" TEXT NOT NULL,
  "imageUrl" TEXT NOT NULL,
  "label" TEXT,
  "updatedAt" TIMESTAMP(3) NOT NULL
);
CREATE INDEX "PrintProductPreview_artworkId_familyKey_idx" ON "PrintProductPreview"("artworkId", "familyKey");
