// Display families from https://www.whcc.com/developer/products/.
// Studio offers are separate from WHCC account/catalog validation.
export const PRINT_PRODUCTS = [
  { id: 'photo-print', name: 'Photo print', description: 'A classic photographic print.', finishes: ['Lustre', 'Deep Matte', 'Pearl'] },
  { id: 'framed-print', name: 'Framed print', description: 'Finished, framed, and ready for your wall.', finishes: ['Black frame', 'Walnut frame'] },
  { id: 'canvas-wrap', name: 'Canvas wrap', description: 'Your photograph with depth and a soft canvas surface.', finishes: ['Canvas'] },
  { id: 'metal-print', name: 'Metal print', description: 'A clean edge and a contemporary metal surface.', finishes: ['White base', 'Clear base'] },
  { id: 'fine-art-print', name: 'Fine art print', description: 'An archival print on fine art paper.', finishes: ['Matte'] },
  { id: 'wood-print', name: 'Wood print', description: 'A warm presentation on maple wood.', finishes: ['Maple'] },
];
export const printProduct = option => PRINT_PRODUCTS.find(product => product.id === (option?.product || 'photo-print')) || (option?.product?.startsWith("whcc-") ? { id: option.product, name: option.productName || option.product.slice(5), description: "", finishes: [option.finish] } : PRINT_PRODUCTS[0]);
const paperLabels = new Map([['pearl', 'High Gloss'], ['lustre', 'Semi-Gloss'], ['deep matte', 'Matte'], ['matte', 'Matte']]);
export const printFinishLabel = finish => paperLabels.get(finish?.trim().toLowerCase()) || finish;
export function printDimensions(size = '8×10') {
  const [width, height] = size.split(/[×x]/).map(Number);
  return width > 0 && height > 0 ? { width, height } : { width: 8, height: 10 };
}
export const printMoney = cents => new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(cents / 100);
export const MAX_PRINT_QUANTITY = 10000;
