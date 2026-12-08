import { PrintArtworkEditPage } from "@/modules/prints/artwork-page";

export const dynamic = "force-dynamic";

export default async function ContentPrintPhotoPage({ params }: { params: Promise<{ photoId: string }> }) {
  return <PrintArtworkEditPage photoId={(await params).photoId} />;
}
