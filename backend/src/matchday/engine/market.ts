/**
 * "The market": a tier-weighted, equal-weight index of the whole eligible pool,
 * snapshotted at kickoff (spec §4.2). Each tier's weight is its share of the
 * sport's default team, so the market is the average balanced team of that
 * sport.
 */
import { MARKET_SHARES, TIERS, type Tier } from '../config.js';
import type { SportMode } from '../../domain/sport.js';

export interface PoolAsset {
  id: string;
  tier: Tier;
  /** Price at kickoff. */
  p0: number;
}

/** Return since kickoff; 0 when either price is missing or not positive. */
export function assetReturn(p0: number, price: number | undefined): number {
  if (!(p0 > 0) || price === undefined || !(price > 0)) return 0;
  return price / p0 - 1;
}

/**
 * I(t) = Σ share_tier · mean(r over that tier's pool). A tier with no assets
 * drops out and the others are scaled up, so the weights still sum to 1.
 */
export function marketReturn(
  pool: readonly PoolAsset[],
  prices: Readonly<Record<string, number>>,
  shares: Record<Tier, number>,
): number {
  let weighted = 0;
  let weight = 0;
  for (const tier of TIERS) {
    const members = pool.filter((a) => a.tier === tier);
    if (members.length === 0 || shares[tier] <= 0) continue;
    let sum = 0;
    for (const a of members) sum += assetReturn(a.p0, prices[a.id]);
    weighted += shares[tier] * (sum / members.length);
    weight += shares[tier];
  }
  return weight > 0 ? weighted / weight : 0;
}

export function sportShares(sport: SportMode): Record<Tier, number> {
  return MARKET_SHARES[sport];
}
