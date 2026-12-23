/**
 * Y3.0 (23 Dec 2026, owner): land is $1 a square everywhere, and each person's first square is free, once.
 * The API is the source of truth (apps/api/src/lib/pricing.ts, /v1/billing/plans → landCellPriceCents,
 * freeFirstCells); every page and email says the same thing in the same words.
 */
export const LAND_CELL_PRICE_CENTS = 100;
export const FREE_FIRST_CELLS = 1;

/** The one sentence the site uses for the land price. */
export const LAND_PRICE_LINE = 'Your first square is free. After that, land is $1 a square.';
/** A shorter form for tight spaces (buttons, empty states). */
export const FIRST_SQUARE_FREE = 'Your first square is free.';

/** What a plot costs: $1 a square, minus one square for a person's first claim. */
export function landTotalCents(cells: number, firstSquareFree: boolean): number {
  return Math.max(0, cells - (firstSquareFree ? FREE_FIRST_CELLS : 0)) * LAND_CELL_PRICE_CENTS;
}

/** Worked examples for /pricing: a first plot of each size. */
export const LAND_EXAMPLES: { label: string; cells: number }[] = [
  { label: '1 square', cells: 1 },
  { label: '2×2 (4 squares)', cells: 4 },
  { label: '3×3 (9 squares)', cells: 9 },
  { label: '10×10 (100 squares)', cells: 100 },
];
