
import { notFound } from "next/navigation";
import { ButtonLink } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { loadStudioPrintReview } from "@/modules/prints/studio-order-actions";
import { StudioPrintReview } from "@/modules/prints/studio-print-review";

export const dynamic = "force-dynamic";

export default async function StudioPrintPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const design = await loadStudioPrintReview(id);
  if (!design) notFound();

  return <div className="stack">
    <header className="page-header">
      <h1>Studio print order</h1>
      <ButtonLink href="/admin/modules/media" variant="secondary">Back to Media</ButtonLink>
    </header>
    <Card as="section" bodyClassName="stack" aria-label="Studio print order details">
      <StudioPrintReview id={id} initial={design} />
    </Card>
  </div>;
}
