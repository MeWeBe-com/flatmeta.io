import { config } from '../config.js';
import { CITIES } from '../data/cities.js';
import { countryAt, haversineKm, nearestCity } from './geo.js';
import { type Rect, cellToLngLat, rectCells, rectCenter, rectHeight, rectWidth } from './grid.js';

export type Tier = 'S' | 'A' | 'B' | 'C' | 'O';
export const TIER_ORDER: Tier[] = ['S', 'A', 'B', 'C', 'O'];

/**
 * Y3.0 (23 Dec 2026, owner): land is $1 per square everywhere, and each person's first square is free, once.
 * Zones (tiers) still exist for labels, leaderboards and the map, but no longer change the price.
 */
export const LAND_CELL_PRICE_CENTS = 100;
/** Squares each person gets free, once (not organisations). */
export const FREE_FIRST_CELLS = 1;

export const DEFAULT_TIERS: { tier: Tier; label: string; priceCents: number; description: string }[] = [
  { tier: 'S', label: 'Icon', priceCents: 2500, description: 'The heart of a world-icon city' },
  { tier: 'A', label: 'Prime', priceCents: 900, description: 'Central areas of major cities' },
  { tier: 'B', label: 'City', priceCents: 400, description: 'Greater metro areas' },
  { tier: 'C', label: 'Land', priceCents: 200, description: 'Everywhere else on land' },
  { tier: 'O', label: 'Ocean', priceCents: 100, description: 'Open water' },
];

export const TIER_RADIUS_KM = { S: 2.5, A: 8, B: 25 } as const;

export const PLANS = {
  free: { aiCredits: 3, maxPlots: 3, maxSide: 10, discount: 0 },
  plus: { aiCredits: 30, maxPlots: 10, maxSide: 10, discount: 0 },
  business: { aiCredits: 100, maxPlots: 25, maxSide: 20, discount: 0 },
  brand: { aiCredits: 500, maxPlots: 100, maxSide: 20, discount: 0 },
  enterprise: { aiCredits: 2000, maxPlots: 1000, maxSide: 20, discount: 0 },
} as const;
export type PlanKey = keyof typeof PLANS;

export const UPGRADES = {
  spotlight: { label: 'Spotlight (7 days)', priceCents: 900, days: 7 },
  beacon: { label: 'Beacon (24 hours)', priceCents: 300, days: 1 },
  credits: { label: 'AI Design Pack (+25 designs)', priceCents: 500, credits: 25 },
} as const;
export type UpgradeKind = keyof typeof UPGRADES;

export const LANDMARK_PRICE_CENTS = 99000;
/** GL3b: the price of claiming a reserved company plot right now (0 = a free claim; see COMPANY_CLAIM_PRICE_CENTS). */
export const claimPriceCents = () => config.COMPANY_CLAIM_PRICE_CENTS;
/** The free first plot is a single square (Y3.0); a bigger first plot pays for every square but one. */
export const HOMESTEAD_MAX_CELLS = FREE_FIRST_CELLS;

export const SUBSCRIPTION_PRICES = {
  plus: { month: 500, year: 4800 },
  business: { month: 2900, year: 29000 },
  brand: { month: 24900, year: 249000 },
} as const;

export function tierAt(lat: number, lng: number): Tier {
  for (const c of CITIES) {
    if (c.tier !== 'S' || Math.abs(c.lat - lat) > 0.1 || Math.abs(c.lng - lng) > 0.15) continue;
    if (haversineKm(lat, lng, c.lat, c.lng) <= TIER_RADIUS_KM.S) return 'S';
  }
  const near = nearestCity(lat, lng, TIER_RADIUS_KM.B);
  if (near) return near.km <= TIER_RADIUS_KM.A ? 'A' : 'B';
  return countryAt(lat, lng) ? 'C' : 'O';
}

/** Highest tier among the plot's corners and centre. */
export function tierOfRect(r: Rect): Tier {
  const pts = [
    cellToLngLat(r.minGx, r.minGy),
    cellToLngLat(r.maxGx + 1, r.minGy),
    cellToLngLat(r.minGx, r.maxGy + 1),
    cellToLngLat(r.maxGx + 1, r.maxGy + 1),
    rectCenter(r),
  ];
  let best: Tier = 'O';
  for (const p of pts) {
    const t = tierAt(p.lat, p.lng);
    if (TIER_ORDER.indexOf(t) < TIER_ORDER.indexOf(best)) best = t;
  }
  return best;
}

export interface QuoteInput {
  rect: Rect;
  plan: PlanKey;
  /** The person has not used their free first square yet (always false for an organisation). */
  homesteadAvailable: boolean;
}

export interface Quote {
  cells: number;
  width: number;
  height: number;
  tier: Tier;
  unitCents: number;
  subtotalCents: number;
  discountCents: number;
  totalCents: number;
  /** The person's free first square applies to this plot (the plot may still cost $1 per other square). */
  homesteadEligible: boolean;
  /** Squares of this plot that are free (0 or 1). */
  freeCells: number;
  /** Nothing to pay: the whole plot is covered (a single first square, bonus squares or the launch allowance). */
  free: boolean;
  tooLarge: boolean;
  maxSide: number;
}

/** $1 a square; the first square of a person's first plot is free. 1 square → free, 2×2 → $3, 3×3 → $8. */
export function landTotalCents(cells: number, firstSquareFree: boolean): number {
  return Math.max(0, cells - (firstSquareFree ? FREE_FIRST_CELLS : 0)) * LAND_CELL_PRICE_CENTS;
}

export function quote({ rect, plan, homesteadAvailable }: QuoteInput): Quote {
  const cells = rectCells(rect);
  const tier = tierOfRect(rect);
  const unitCents = LAND_CELL_PRICE_CENTS;
  const subtotalCents = cells * unitCents;
  const freeCells = homesteadAvailable ? Math.min(FREE_FIRST_CELLS, cells) : 0;
  const totalCents = landTotalCents(cells, freeCells > 0);
  const maxSide = PLANS[plan].maxSide;
  return {
    cells,
    width: rectWidth(rect),
    height: rectHeight(rect),
    tier,
    unitCents,
    subtotalCents,
    discountCents: subtotalCents - totalCents,
    totalCents,
    homesteadEligible: freeCells > 0,
    freeCells,
    free: totalCents === 0,
    tooLarge: rectWidth(rect) > maxSide || rectHeight(rect) > maxSide,
    maxSide,
  };
}

export const formatUsd = (cents: number) => `$${(cents / 100).toFixed(cents % 100 === 0 ? 0 : 2)}`;
