/**
 * Turns one day's CoinGecko data into Matchday asset rows: eligibility with
 * every failed rule, tiers, and scouting ratings. Pure, so the refresh job is
 * just fetch → build → write.
 */
import { MARKET_SHARES, TIERS, type AssetGroup, type Tier } from '../config.js';
import type { CoinListEntry, CoinMarket, MarketChart, OnchainPool } from '../coingecko/client.js';
import { SOLANA_PLATFORM } from '../coingecko/client.js';
import { rateAll, type Ratings } from '../engine/ratings.js';
import { dailyReturns, sigma30 } from '../engine/stats.js';
import { assignTiers, checkEligibility, type FailReason } from '../engine/tiering.js';

export interface PoolEntry {
  mint: string;
  symbol: string;
  group: AssetGroup;
  /** Today's catalogue tier: kept for xStocks, whose tiers come from the season formula. */
  catalogueTier: Tier;
  coingeckoId?: string | null;
  underlyingCoingeckoId?: string | null;
  tierOverride?: Tier | null;
}

export interface DayInput {
  entries: PoolEntry[];
  coinList: CoinListEntry[];
  /** /coins/markets rows for every coin and underlying id. */
  markets: CoinMarket[];
  /** Daily charts by CoinGecko id. */
  charts: Map<string, MarketChart>;
  /** Solana pools by mint, any order. */
  pools: Map<string, OnchainPool[]>;
}

export interface AssetDay {
  mint: string;
  symbol: string;
  group: AssetGroup;
  coingeckoId: string | null;
  topPool: string | null;
  priceUsd: number | null;
  marketCapUsd: number | null;
  volume24hUsd: number | null;
  liquidityUsd: number | null;
  sigma30: number | null;
  historyDays: number;
  tier: Tier;
  eligible: boolean;
  failReasons: FailReason[];
  ratings: Ratings | null;
}

/** Liquidity counts the top pools only: a long tail of dust pools isn't depth. */
const TOP_POOLS = 3;
const DAY = 86_400_000;

/** Solana mint → CoinGecko id, from /coins/list?include_platform=true. */
export function idsByMint(list: readonly CoinListEntry[]): Map<string, string> {
  const out = new Map<string, string>();
  for (const coin of list) {
    const address = coin.platforms?.[SOLANA_PLATFORM];
    if (address) out.set(address, coin.id);
  }
  return out;
}

function liquidity(pools: readonly OnchainPool[] | undefined): { usd: number | null; top: string | null } {
  if (!pools?.length) return { usd: null, top: null };
  const sized = pools
    .map((p) => ({ address: p.attributes.address, usd: Number(p.attributes.reserve_in_usd ?? 0) || 0 }))
    .sort((a, b) => b.usd - a.usd);
  const usd = sized.slice(0, TOP_POOLS).reduce((sum, p) => sum + p.usd, 0);
  return { usd, top: sized[0]?.address ?? null };
}

/** Daily closes keyed by UTC day number, oldest first. */
function closesByDay(chart: MarketChart | undefined): Map<number, number> {
  const out = new Map<number, number>();
  for (const [at, price] of chart?.prices ?? []) {
    if (price > 0) out.set(Math.floor(at / DAY), price);
  }
  return out;
}

export function buildAssetDays(input: DayInput): AssetDay[] {
  const resolved = idsByMint(input.coinList);
  const markets = new Map(input.markets.map((m) => [m.id, m]));

  // First pass: raw figures and eligibility.
  const rows = input.entries.map((entry) => {
    const coingeckoId = entry.coingeckoId ?? resolved.get(entry.mint) ?? null;
    const own = coingeckoId ? markets.get(coingeckoId) : undefined;
    const underlying = entry.underlyingCoingeckoId ? markets.get(entry.underlyingCoingeckoId) : undefined;
    // A wrapped token's own chart can be thin; fall back to what it tracks.
    const ownChart = coingeckoId ? input.charts.get(coingeckoId) : undefined;
    const underlyingChart = entry.underlyingCoingeckoId ? input.charts.get(entry.underlyingCoingeckoId) : undefined;
    const chart = (ownChart?.prices.length ?? 0) >= 31 || !underlyingChart ? ownChart : underlyingChart;
    const closes = [...closesByDay(chart).values()];
    const { usd: liquidityUsd, top } = liquidity(input.pools.get(entry.mint));
    const historyDays = Math.max(0, closes.length - 1);

    const eligibility = checkEligibility({
      group: entry.group,
      hasSolanaAddress: coingeckoId !== null,
      marketCapUsd: own?.market_cap ?? null,
      underlyingMarketCapUsd: underlying?.market_cap ?? null,
      volume24hUsd: own?.total_volume ?? null,
      liquidityUsd,
      historyDays,
    });

    return {
      entry,
      coingeckoId,
      topPool: top,
      priceUsd: own?.current_price ?? underlying?.current_price ?? null,
      marketCapUsd: Math.max(own?.market_cap ?? 0, underlying?.market_cap ?? 0) || null,
      volume24hUsd: own?.total_volume ?? null,
      liquidityUsd,
      sigma30: closes.length >= 2 ? sigma30(closes) : null,
      historyDays,
      byDay: closesByDay(chart),
      ...eligibility,
    };
  });

  // Tiers rank the eligible pool. xStocks keep their catalogue tier.
  const eligible = rows.filter((r) => r.eligible && r.sigma30 !== null);
  // Memecoins play but are not part of the market.
  const marketPool = eligible.filter((r) => r.entry.group !== 'meme');
  const ranked = assignTiers(
    eligible.map((r) => ({
      id: r.entry.mint,
      group: r.entry.group,
      sigma30: r.sigma30 ?? 0,
      marketCapUsd: r.marketCapUsd ?? 0,
      tierOverride: r.entry.tierOverride,
    })),
  );
  const tierOf = (r: (typeof rows)[number]): Tier =>
    r.entry.tierOverride ??
    (r.entry.group === 'xstock' ? r.entry.catalogueTier : (ranked.get(r.entry.mint) ?? r.entry.catalogueTier));

  // Form needs the market's daily return: the football-weighted tier average
  // of the eligible pool (DECISION: one market for scouting, whatever the sport).
  const marketByDay = new Map<number, number>();
  const days = new Set(marketPool.flatMap((r) => [...r.byDay.keys()]));
  for (const day of days) {
    let weighted = 0;
    let weight = 0;
    for (const tier of TIERS) {
      const moves = marketPool
        .filter((r) => tierOf(r) === tier)
        .map((r) => dayReturn(r.byDay, day))
        .filter((m): m is number => m !== null);
      if (moves.length === 0) continue;
      weighted += MARKET_SHARES.football[tier] * (moves.reduce((a, b) => a + b, 0) / moves.length);
      weight += MARKET_SHARES.football[tier];
    }
    if (weight > 0) marketByDay.set(day, weighted / weight);
  }

  const ratings = rateAll(
    eligible.map((r) => {
      const closes = [...r.byDay.values()];
      const recent = [...r.byDay.keys()].slice(-5);
      return {
        id: r.entry.mint,
        tier: tierOf(r),
        return7d: closes.length >= 8 ? closes[closes.length - 1] / closes[closes.length - 8] - 1 : 0,
        volume24hUsd: r.volume24hUsd ?? 0,
        avgVolume7dUsd: averageVolume(input.charts.get(r.coingeckoId ?? '')) ?? r.volume24hUsd ?? 0,
        sigma30: r.sigma30 ?? 0,
        lastFiveExcess: recent
          .map((day) => {
            const own = dayReturn(r.byDay, day);
            const market = marketByDay.get(day);
            return own === null || market === undefined ? null : own - market;
          })
          .filter((e): e is number => e !== null),
      };
    }),
  );

  return rows.map((r) => ({
    mint: r.entry.mint,
    symbol: r.entry.symbol,
    group: r.entry.group,
    coingeckoId: r.coingeckoId,
    topPool: r.topPool,
    priceUsd: r.priceUsd,
    marketCapUsd: r.marketCapUsd,
    volume24hUsd: r.volume24hUsd,
    liquidityUsd: r.liquidityUsd,
    sigma30: r.sigma30,
    historyDays: r.historyDays,
    tier: tierOf(r),
    eligible: r.eligible,
    failReasons: r.reasons,
    ratings: ratings.get(r.entry.mint) ?? null,
  }));
}

/** The close-to-close return into [day], or null without both closes. */
function dayReturn(byDay: Map<number, number>, day: number): number | null {
  const prev = byDay.get(day - 1);
  const close = byDay.get(day);
  if (!prev || !close) return null;
  return dailyReturns([prev, close])[0] ?? null;
}

/** Mean daily volume over the last 7 days of a chart. */
function averageVolume(chart: MarketChart | undefined): number | null {
  const last = (chart?.total_volumes ?? []).slice(-8, -1).map(([, v]) => v).filter((v) => v > 0);
  return last.length ? last.reduce((a, b) => a + b, 0) / last.length : null;
}
