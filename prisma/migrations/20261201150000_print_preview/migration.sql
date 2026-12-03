-- CreateTable
CREATE TABLE "PrintArtwork" (
    "id" TEXT NOT NULL,
    "siteId" TEXT NOT NULL,
    "mediaAssetId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "published" BOOLEAN NOT NULL DEFAULT false,
    "options" JSONB NOT NULL,
    "revision" INTEGER NOT NULL DEFAULT 1,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PrintArtwork_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WhccConnection" (
    "siteId" TEXT NOT NULL,
    "encryptedKey" TEXT NOT NULL,
    "mocked" BOOLEAN NOT NULL DEFAULT false,
    "revision" INTEGER NOT NULL DEFAULT 1,
    "verifiedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "WhccConnection_pkey" PRIMARY KEY ("siteId")
);

-- CreateTable
CREATE TABLE "GalleryPrintPlan" (
    "galleryId" TEXT NOT NULL,
    "siteId" TEXT NOT NULL,
    "packageLabel" TEXT NOT NULL,
    "options" JSONB NOT NULL,
    "allowances" JSONB NOT NULL,
    "selections" JSONB NOT NULL DEFAULT '[]',
    "revision" INTEGER NOT NULL DEFAULT 1,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "GalleryPrintPlan_pkey" PRIMARY KEY ("galleryId")
);

-- CreateIndex
CREATE UNIQUE INDEX "PrintArtwork_siteId_mediaAssetId_key" ON "PrintArtwork"("siteId", "mediaAssetId");

-- CreateIndex
CREATE INDEX "GalleryPrintPlan_siteId_idx" ON "GalleryPrintPlan"("siteId");

-- AddForeignKey
ALTER TABLE "PrintArtwork" ADD CONSTRAINT "PrintArtwork_siteId_fkey" FOREIGN KEY ("siteId") REFERENCES "Site"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PrintArtwork" ADD CONSTRAINT "PrintArtwork_mediaAssetId_fkey" FOREIGN KEY ("mediaAssetId") REFERENCES "MediaAsset"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WhccConnection" ADD CONSTRAINT "WhccConnection_siteId_fkey" FOREIGN KEY ("siteId") REFERENCES "Site"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GalleryPrintPlan" ADD CONSTRAINT "GalleryPrintPlan_galleryId_fkey" FOREIGN KEY ("galleryId") REFERENCES "PortfolioGallery"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GalleryPrintPlan" ADD CONSTRAINT "GalleryPrintPlan_siteId_fkey" FOREIGN KEY ("siteId") REFERENCES "Site"("id") ON DELETE CASCADE ON UPDATE CASCADE;
