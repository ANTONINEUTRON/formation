import type {
  Candle,
  CoinListEntry,
  CoinMarket,
  MarketChart,
  OnchainPool,
} from '../../src/matchday/coingecko/client.js';
import type { CoinGeckoApi } from '../../src/matchday/coingecko/coingecko.provider.js';

const DAY = 86_400_000;

export interface FakeCoin {
  id: string;
  mint: string;
  marketCap: number;
  volume: number;
  price: number;
  /** Daily move size: bigger means more volatile. */
  swing: number;
  poolUsd: number;
}

/**
 * Scripted CoinGecko. Every coin gets 31 daily closes alternating by its
 * swing, one pool, and a price per mint the test can move.
 */
export class FakeCoinGecko implements CoinGeckoApi {
  coins: FakeCoin[] = [];
  /** Underlying-only coins (bitcoin, solana...): market data, no mint. */
  underlyings: Omit<FakeCoin, 'mint' | 'poolUsd'>[] = [];
  prices: Record<string, number> = {};
  candles: Record<string, Candle[]> = {};
  calls: string[] = [];
  historyEnd = Date.UTC(2026, 11, 6);

  async coinsList(): Promise<CoinListEntry[]> {
    this.calls.push('coinsList');
    return this.coins.map((c) => ({ id: c.id, symbol: c.id, name: c.id, platforms: { solana: c.mint } }));
  }

  async markets(ids: readonly string[]): Promise<CoinMarket[]> {
    this.calls.push('markets');
    return [...this.coins, ...this.underlyings]
      .filter((c) => ids.includes(c.id))
      .map((c) => ({
        id: c.id,
        symbol: c.id,
        name: c.id,
        current_price: c.price,
        market_cap: c.marketCap,
        total_volume: c.volume,
      }));
  }

  async marketChart(id: string): Promise<MarketChart> {
    this.calls.push(`marketChart:${id}`);
    const coin = [...this.coins, ...this.underlyings].find((c) => c.id === id);
    if (!coin) throw new Error(`unknown coin ${id}`);
    const prices: [number, number][] = [];
    const volumes: [number, number][] = [];
    for (let i = 30; i >= 0; i--) {
      const at = this.historyEnd - i * DAY;
      prices.push([at, coin.price * (1 + (i % 2 ? coin.swing : -coin.swing))]);
      volumes.push([at, coin.volume]);
    }
    return { prices, market_caps: [], total_volumes: volumes };
  }

  async tokenPools(address: string): Promise<OnchainPool[]> {
    this.calls.push(`tokenPools:${address}`);
    const coin = this.coins.find((c) => c.mint === address);
    if (!coin) return [];
    return [{ id: `pool-${coin.id}`, attributes: { address: `pool-${coin.id}`, name: coin.id, reserve_in_usd: String(coin.poolUsd) } }];
  }

  async tokenPrices(addresses: readonly string[]): Promise<Record<string, number>> {
    this.calls.push('tokenPrices');
    const out: Record<string, number> = {};
    for (const a of addresses) if (this.prices[a] !== undefined) out[a] = this.prices[a];
    return out;
  }

  async tokenQuotes(addresses: readonly string[]): Promise<Record<string, { price: number; change24h: number }>> {
    const out: Record<string, { price: number; change24h: number }> = {};
    for (const a of addresses) if (this.prices[a] !== undefined) out[a] = { price: this.prices[a], change24h: 0 };
    return out;
  }

  async simplePrices(): Promise<Record<string, number>> {
    return {};
  }

  async poolCandles(pool: string): Promise<Candle[]> {
    this.calls.push(`candles:${pool}`);
    return this.candles[pool] ?? [];
  }

  /** Benchmark series by coin id (or 'global' for the total market). */
  series: Record<string, [number, number][]> = {};

  async coinPrices(id: string): Promise<[number, number][]> {
    return this.series[id] ?? [];
  }

  async globalMarketCap(): Promise<[number, number][]> {
    return this.series.global ?? [];
  }

  tokens: import('../../src/matchday/coingecko/client.js').OnchainToken[] = [];

  async tokensMulti(addresses: readonly string[]) {
    return this.tokens.filter((t) => addresses.includes(t.address));
  }

  async categories(): Promise<{ id: string; name: string; market_cap: number | null; market_cap_change_24h: number | null }[]> {
    return [];
  }

  async poolMinuteCandles(pool: string): Promise<Candle[]> {
    this.calls.push(`candles:${pool}`);
    return this.candles[pool] ?? [];
  }
}
