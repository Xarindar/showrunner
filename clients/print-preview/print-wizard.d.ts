import type { ReactElement } from "react";
export type PreviewOption = { id: string; size: string; finish: string; priceCents: number; product?: string; productName?: string; dynamic?: true };
export type PreviewPhoto = { id: string; title: string; alt?: string; checkoutUrl?: string; imageUrl: string; options: PreviewOption[] };
export type PreviewRow = { itemId: string; optionId: string; quantity: number; kind: "included" | "extra" };
export function PrintMockup(props: { photo: PreviewPhoto; product?: string; size?: string; finish?: string; miniature?: boolean; view?: 'room' | 'product' }): ReactElement;
export function PrintWizard(props: {
  openEditor?: (artwork: string, offer: string) => Promise<void>;
  renderProduct?: (artwork: string, option: string, signal: AbortSignal) => Promise<{ imageUrl: string; moulding?: string }>;
  configureProduct?: (artwork: string, offer: string, choices: Record<string, string>, signal: AbortSignal, changed: string) => Promise<{
    id: string; size: string; finish: string; priceCents: number | null; ready: boolean;
    mouldingPreviews?: Record<string, { imageUrl: string; moulding?: string | null }>;
    fields: { key: string; name: string; required: boolean; value: string; values: { id: string; name: string }[]; parent?: string; fixed?: boolean }[];
    labels: { key: string; name: string; value: string }[]; selections: Record<string, string>;
  }>;
  photos: PreviewPhoto[]; rows?: PreviewRow[]; allowances?: { optionId: string; remaining: number }[];
  onAdd?: (itemId: string, optionId: string, kind: "included" | "extra") => boolean;
  onRemove?: (index: number) => void; onSave?: () => void | Promise<void>; onReload?: () => void | Promise<void>;
  saving?: boolean; error?: string; notice?: string; privateGallery?: boolean; packageLabel?: string;
  onExit?: () => void; homeHref?: string;
  cartHref?: string; cartCount?: number;
}): ReactElement;
