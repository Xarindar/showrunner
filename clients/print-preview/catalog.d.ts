export const PRINT_PRODUCTS: { id: string; name: string; description: string; finishes: string[] }[];
export function printProduct(option?: { product?: string }): typeof PRINT_PRODUCTS[number];
export function printFinishLabel(finish: string): string;
export function printDimensions(size?: string): { width: number; height: number };
export function printMoney(cents: number): string;
export const MAX_PRINT_CART_ITEMS: number;
