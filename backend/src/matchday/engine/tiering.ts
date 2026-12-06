/**
 * Which assets can play, and in which tier (spec §3.2–3.3).
 *
 * Eligibility returns every failed rule, not just the first, so the admin view
 * can show why an asset is out. Tiering ranks the eligible pool by σ30.
 */
import { ELIGIBILITY, TIERING, type AssetGroup, type Tier } from '../config.js';
import { percentile } from './stats.js';

export interface EligibilityInput {
  group: AssetGroup;
  hasSolanaAddress: boolean;
  /** The token's own market cap; may be null or tiny for wrapped assets and xStocks. */
  marketCapUsd: number | null;
  /** The underlying asset's market cap (BTC for wrapped BTC, NVDA for NVDAx). */
  underlyingMarketCapUsd?: number | null;
  volume24hUsd: number | null;
  /** Sum of the top Solana DEX pools. */
  liquidityUsd: number | null;
  historyDays: number;
}

export type FailReason =
  | 'no_solana_address'
  | 'market_cap'
  | 'volume_24h'
  | 'liquidity'
  | 'history';

export interface Eligibility {
  eligible: boolean;
  reasons: FailReason[];
}

/**
 * Checks the spec's rules. Stablecoins never reach here: the allowlist keeps
 * them out. Memecoins on the allowlist face stricter limits.
 */
export function checkEligibility(
  input: EligibilityInput,
  limits = ELIGIBILITY,
): Eligibility {
  const reasons: FailReason[] = [];
  if (!input.hasSolanaAddress) reasons.push('no_solana_address');

  // Wrapped assets and xStocks are judged on what they track when their own
  // figure isn't meaningful.
  // DECISION: CoinGecko has no market cap for the stock behind an xStock, and
  // the catalogue only lists large US companies, so xStocks skip this rule.
  const ownCap = input.marketCapUsd ?? 0;
  const cap = Math.max(ownCap, input.underlyingMarketCapUsd ?? 0);
  const meme = input.group === 'meme';
  const minCap = meme ? limits.meme.minMarketCapUsd : limits.minMarketCapUsd;
  if (input.group !== 'xstock' && cap < minCap) reasons.push('market_cap');

  const minVolume = meme ? limits.meme.minVolume24hUsd : limits.minVolume24hUsd;
  if ((input.volume24hUsd ?? 0) < minVolume) reasons.push('volume_24h');

  const minLiquidity = meme
    ? limits.meme.minLiquidityUsd
    : input.group === 'xstock' || input.group === 'rwa'
      ? limits.minLiquidityUsd.xstockOrRwa
      : limits.minLiquidityUsd.crypto;
  if ((input.liquidityUsd ?? 0) < minLiquidity) reasons.push('liquidity');

  if (input.historyDays < limits.minHistoryDays) reasons.push('history');

  return { eligible: reasons.length === 0, reasons };
}

export interface TierInput {
  id: string;
  group: AssetGroup;
  sigma30: number;
  /** The larger of its own and its underlying's market cap. */
  marketCapUsd: number;
  tierOverride?: Tier | null;
}

/**
 * Tiers for an eligible pool:
 * - Momentum: the most volatile [momentumShare] by σ30;
 * - Blue chip: σ30 at or below the [blueChipMaxPercentile] and large, or an RWA;
 * - Balanced: everything else.
 * An override always wins. Ties in σ30 break on id, so the result never
 * depends on input order.
 */
export function assignTiers(all: readonly TierInput[], rules = TIERING): Map<string, Tier> {
  // Memecoins always play Momentum and don't take places in the ranking.
  const tiers = new Map<string, Tier>();
  for (const a of all) if (a.group === 'meme') tiers.set(a.id, 'momentum');
  const pool = all.filter((a) => a.group !== 'meme');
  const sigmas = pool.map((a) => a.sigma30);
  const byVolatility = [...pool].sort((a, b) => b.sigma30 - a.sigma30 || a.id.localeCompare(b.id));
  const momentumCount = Math.round(pool.length * rules.momentumShare);
  const momentum = new Set(byVolatility.slice(0, momentumCount).map((a) => a.id));

  for (const asset of pool) {
    let tier: Tier;
    if (momentum.has(asset.id)) {
      tier = 'momentum';
    } else if (
      percentile(sigmas, asset.sigma30) <= rules.blueChipMaxPercentile &&
      (asset.group === 'rwa' || asset.marketCapUsd >= rules.blueChipMinMarketCapUsd)
    ) {
      tier = 'blue_chip';
    } else {
      tier = 'balanced';
    }
    tiers.set(asset.id, asset.tierOverride ?? tier);
  }
  return tiers;
}
