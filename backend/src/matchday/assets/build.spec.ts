import type { CoinMarket, MarketChart, OnchainPool } from '../coingecko/client.js';
import { buildAssetDays, idsByMint, type DayInput, type PoolEntry } from './build.js';

const DAY = 86_400_000;
const T0 = Date.UTC(2026, 10, 5);

/** 31 daily closes moving by [step] a day, with a daily volume. */
function chart(start: number, step: number, volume = 1e8, days = 31): MarketChart {
  const prices: [number, number][] = [];
  const volumes: [number, number][] = [];
  for (let i = 0; i < days; i++) {
    // Alternate up and down so σ grows with [step].
    const level = start * (1 + (i % 2 === 0 ? step : -step));
    prices.push([T0 + i * DAY, level]);
    volumes.push([T0 + i * DAY, volume]);
  }
  return { prices, market_caps: [], total_volumes: volumes };
}

function market(id: string, cap: number, volume: number, price = 1): CoinMarket {
  return { id, symbol: id, name: id, current_price: price, market_cap: cap, total_volume: volume };
}

function pools(...reserves: number[]): OnchainPool[] {
  return reserves.map((r, i) => ({
    id: `p${i}`,
    attributes: { address: `Pool${r}`, name: 'pool', reserve_in_usd: String(r) },
  }));
}

const ENTRIES: PoolEntry[] = [
  { mint: 'SOLMINT', symbol: 'SOL', group: 'crypto_major', catalogueTier: 'balanced', underlyingCoingeckoId: 'solana' },
  { mint: 'JUPMINT', symbol: 'JUP', group: 'solana_utility', catalogueTier: 'balanced' },
  { mint: 'JTOMINT', symbol: 'JTO', group: 'solana_utility', catalogueTier: 'balanced' },
  { mint: 'NVDAX', symbol: 'NVDAx', group: 'xstock', catalogueTier: 'balanced' },
  { mint: 'USDYMINT', symbol: 'USDY', group: 'rwa', catalogueTier: 'balanced', tierOverride: 'blue_chip' },
  { mint: 'THINMINT', symbol: 'THIN', group: 'solana_utility', catalogueTier: 'balanced' },
  { mint: 'GHOST', symbol: 'GHOST', group: 'solana_utility', catalogueTier: 'balanced' },
];

function input(): DayInput {
  return {
    entries: ENTRIES,
    coinList: [
      { id: 'wrapped-solana', symbol: 'sol', name: 'Wrapped SOL', platforms: { solana: 'SOLMINT' } },
      { id: 'jupiter', symbol: 'jup', name: 'Jupiter', platforms: { solana: 'JUPMINT' } },
      { id: 'jito', symbol: 'jto', name: 'Jito', platforms: { solana: 'JTOMINT' } },
      { id: 'nvidia-xstock', symbol: 'nvdax', name: 'NVIDIA xStock', platforms: { solana: 'NVDAX' } },
      { id: 'usdy', symbol: 'usdy', name: 'USDY', platforms: { solana: 'USDYMINT' } },
      { id: 'thin', symbol: 'thin', name: 'Thin', platforms: { solana: 'THINMINT' } },
      { id: 'ethereum', symbol: 'eth', name: 'Ethereum', platforms: {} },
    ],
    markets: [
      market('wrapped-solana', 5e8, 4e7, 180),
      market('solana', 9e10, 3e9, 180),
      market('jupiter', 1.5e9, 6e7),
      market('jito', 8e8, 2e7),
      market('nvidia-xstock', 2e7, 1e6, 180),
      market('usdy', 6e8, 2e6, 1.1),
      market('thin', 2e8, 3e6),
    ],
    charts: new Map([
      ['wrapped-solana', chart(180, 0.03, 4e7, 5)], // too short: falls back to solana's
      ['solana', chart(180, 0.03, 3e9)],
      ['jupiter', chart(1, 0.05, 6e7)],
      ['jito', chart(2, 0.08, 2e7)],
      ['nvidia-xstock', chart(180, 0.015, 1e6)],
      ['usdy', chart(1.1, 0.0005, 2e6)],
      ['thin', chart(1, 0.04, 3e6)],
    ]),
    pools: new Map([
      ['SOLMINT', pools(5e8, 1e8, 5e7, 1e7)],
      ['JUPMINT', pools(3e7)],
      ['JTOMINT', pools(4e6)],
      ['NVDAX', pools(2e5, 1e5)],
      ['USDYMINT', pools(3e6)],
      ['THINMINT', pools(1e5)],
    ]),
  };
}

describe('idsByMint', () => {
  it('maps Solana contract addresses to coin ids, skipping coins without one', () => {
    const ids = idsByMint(input().coinList);
    expect(ids.get('JUPMINT')).toBe('jupiter');
    expect([...ids.values()]).not.toContain('ethereum');
  });
});

describe('buildAssetDays', () => {
  const rows = new Map(buildAssetDays(input()).map((r) => [r.symbol, r]));

  it('resolves ids from the mint and sums the top three pools', () => {
    const sol = rows.get('SOL')!;
    expect(sol.coingeckoId).toBe('wrapped-solana');
    expect(sol.liquidityUsd).toBe(6.5e8);
    expect(sol.topPool).toBe('Pool500000000');
  });

  it('uses the underlying for a wrapped asset’s market cap and thin history', () => {
    const sol = rows.get('SOL')!;
    expect(sol.marketCapUsd).toBe(9e10);
    expect(sol.historyDays).toBe(30);
    expect(sol.eligible).toBe(true);
  });

  it('records every failed rule', () => {
    expect(rows.get('GHOST')).toMatchObject({ eligible: false, coingeckoId: null });
    expect(rows.get('GHOST')!.failReasons).toEqual(
      expect.arrayContaining(['no_solana_address', 'market_cap', 'volume_24h', 'liquidity', 'history']),
    );
    expect(rows.get('THIN')!.failReasons).toEqual(['liquidity']);
  });

  it('keeps the catalogue tier for xStocks and an override for RWAs', () => {
    expect(rows.get('NVDAx')).toMatchObject({ eligible: true, tier: 'balanced' });
    expect(rows.get('USDY')).toMatchObject({ eligible: true, tier: 'blue_chip' });
  });

  it('tiers crypto by volatility: the wildest plays Momentum', () => {
    expect(rows.get('JTO')!.tier).toBe('momentum');
    expect(rows.get('SOL')!.tier).not.toBe('momentum');
  });

  it('rates eligible assets only, with a five-day form string', () => {
    expect(rows.get('GHOST')!.ratings).toBeNull();
    const jup = rows.get('JUP')!.ratings!;
    expect(jup.formString).toMatch(/^[WDL]{5}$/);
    expect(jup.ovr).toBeGreaterThanOrEqual(1);
    expect(jup.ovr).toBeLessThanOrEqual(99);
  });
});
