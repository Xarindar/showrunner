ALTER TABLE "ServiceLibraryItem" ADD COLUMN "mediaAssetId" TEXT, ADD COLUMN "imageFraming" JSONB;
ALTER TABLE "ServiceLibraryItem" ADD CONSTRAINT "ServiceLibraryItem_mediaAssetId_fkey" FOREIGN KEY ("mediaAssetId") REFERENCES "MediaAsset"("id") ON DELETE SET NULL ON UPDATE CASCADE;
