import { sql } from 'kysely';
import { loadConfig } from '../../src/core/config.js';
import { createDb, type Db } from '../../src/core/db.js';
import { MatchdayAssetsService } from '../../src/matchday/assets.service.js';
import { SEED_ASSETS } from '../../src/matchday/assets.seed.js';
import { MatchdayPricesService } from '../../src/matchday/prices.service.js';
import { migrate } from '../../src/scripts/migrate.js';
import type { XStocksService } from '../../src/xstocks/xstocks.service.js';
import { FakeCoinGecko } from '../fakes/coingecko.js';
import { FakeClock } from '../fakes/fakes.js';

const SEED_MINTS = SEED_ASSETS.flatMap((a) => (a.mint ? [a.mint] : []));
const STOCK = { mint: 'NVDAx-md-test', symbol: 'NVDAx-md', company_name: 'NVIDIA xStock', tier: 'balanced' as const };

describe('Matchday assets and prices', () => {
  let db: Db;
  let clock: FakeClock;
  let coingecko: FakeCoinGecko;
  let assets: MatchdayAssetsService;
  let prices: MatchdayPricesService;
  const xstocks = { invalidate: () => undefined } as unknown as XStocksService;

  beforeAll(async () => {
    try {
      process.loadEnvFile();
    } catch {
      // No .env: use the real environment.
    }
    const url = process.env.TEST_DATABASE_URL;
    if (!url) throw new Error('TEST_DATABASE_URL is required to run integration tests');
    await migrate(url);
    db = createDb(url);
  });

  afterAll(async () => {
    await cleanup();
    await db.destroy();
  });

  async function cleanup() {
    await sql`truncate table md_price_ticks, md_api_usage, md_asset_daily`.execute(db);
    await db.deleteFrom('xstocks').where('mint', 'in', [...SEED_MINTS, STOCK.mint]).execute();
    await db.updateTable('xstocks').set({ matchday_group: null, coingecko_id: null, top_pool: null }).execute();
  }

  beforeEach(async () => {
    await cleanup();
    await db.insertInto('xstocks').values({ ...STOCK, decimals: 8 }).execute();
    clock = new FakeClock(Date.UTC(2026, 11, 7, 13, 30)); // Mon 7 Dec, before the open
    coingecko = new FakeCoinGecko();
    const config = { ...loadConfig({}), coingeckoApiKey: 'test', matchdayTickSeconds: 60 };
    assets = new MatchdayAssetsService(db, clock, config, coingecko, xstocks);
    prices = new MatchdayPricesService(db, clock, config, coingecko);

    const coin = (id: string, mint: string, swing: number, extra: Partial<(typeof coingecko.coins)[number]> = {}) => ({
      id, mint, swing, marketCap: 2e9, volume: 5e7, price: 10, poolUsd: 5e6, ...extra,
    });
    coingecko.coins = [
      coin('wrapped-solana', SEED_MINTS[0], 0.03, { marketCap: 1e8 }),
      coin('jupiter', 'JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN', 0.05),
      coin('jito', 'jtojtomepa8beP8AuQc6eXt5FriJwfFMwQx2v2f9mCL', 0.09),
      coin('pyth', 'HZ1JovNiVvGrGNiiYvEozEVgZ58xaU3RKwX8eACQBCt3', 0.06, { poolUsd: 1e5 }), // too thin
      coin('nvidia-xstock', STOCK.mint, 0.02, { marketCap: 1e7, volume: 1e6, poolUsd: 4e5 }),
    ];
    coingecko.underlyings = [{ id: 'solana', marketCap: 9e10, volume: 3e9, price: 180, swing: 0.03 }];
  });

  it('lists the allowlist in the catalogue as draftable, CoinGecko-tiered assets', async () => {
    await assets.syncCatalogue();
    const jup = await db.selectFrom('xstocks').selectAll().where('symbol', '=', 'JUP').executeTakeFirstOrThrow();
    expect(jup).toMatchObject({ issuer: 'native', asset_class: 'crypto', tier_source: 'coingecko', matchday_group: 'solana_utility' });
    const usdy = await db.selectFrom('xstocks').selectAll().where('symbol', '=', 'USDY').executeTakeFirstOrThrow();
    expect(usdy).toMatchObject({ issuer: 'rwa', asset_class: 'treasury', tier: 'blue_chip' });
    const stock = await db.selectFrom('xstocks').selectAll().where('mint', '=', STOCK.mint).executeTakeFirstOrThrow();
    expect(stock.matchday_group).toBe('xstock');
  });

  it('writes a day of eligibility, tiers and ratings, with reasons for the rest', async () => {
    const rows = await assets.refresh();
    expect(rows.length).toBeGreaterThan(5);

    const latest = new Map((await assets.latest()).map((r) => [r.symbol, r]));
    expect(latest.get('JUP')).toMatchObject({ eligible: true, day: '2026-12-07' });
    expect(latest.get('JUP')!.ovr).toBeGreaterThan(0);
    expect(latest.get('PYTH')).toMatchObject({ eligible: false, fail_reasons: ['liquidity'] });
    // Unknown to the fake CoinGecko: no Solana address.
    expect(latest.get('RAY')!.fail_reasons).toContain('no_solana_address');
    // Wrapped SOL is judged on Solana's market cap.
    expect(latest.get('SOL')).toMatchObject({ eligible: true, market_cap_usd: 9e10 });
    // The stock keeps its catalogue tier; the wildest crypto plays Momentum.
    expect(latest.get('NVDAx-md')).toMatchObject({ eligible: true, tier: 'balanced' });
    expect(latest.get('JTO')!.tier).toBe('momentum');

    const jto = await db.selectFrom('xstocks').select(['tier', 'coingecko_id', 'top_pool']).where('symbol', '=', 'JTO').executeTakeFirstOrThrow();
    expect(jto).toEqual({ tier: 'momentum', coingecko_id: 'jito', top_pool: 'pool-jito' });
  });

  it('refreshes once per ET day, only after the configured hour', async () => {
    clock.set(Date.UTC(2026, 11, 7, 12, 0));
    await assets.refreshIfDue();
    expect(coingecko.calls).toHaveLength(0);
    clock.set(Date.UTC(2026, 11, 7, 13, 5));
    await assets.refreshIfDue();
    const first = coingecko.calls.length;
    expect(first).toBeGreaterThan(0);
    await assets.refreshIfDue();
    expect(coingecko.calls).toHaveLength(first);
  });

  it('records one batched tick a minute, only during a session', async () => {
    await assets.syncCatalogue();
    coingecko.prices = { JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN: 0.81, [STOCK.mint]: 180.5 };
    expect(await prices.tickIfInSession()).toBeNull(); // 13:30 UTC: before the 9:30 ET open

    clock.set(Date.UTC(2026, 11, 7, 14, 31, 17));
    const heard: number[] = [];
    prices.onTick(async (t) => void heard.push(t.at));
    const tick = await prices.tickIfInSession();
    expect(tick?.at).toBe(Date.UTC(2026, 11, 7, 14, 31));
    expect(heard).toEqual([tick!.at]);
    expect(coingecko.calls.filter((c) => c === 'tokenPrices')).toHaveLength(1);

    await prices.recordTick(clock.now()); // a retry in the same minute writes nothing new
    const stored = await prices.ticks(Date.UTC(2026, 11, 7, 14, 30), Date.UTC(2026, 11, 7, 21, 0));
    expect(stored).toEqual([{ at: tick!.at, prices: coingecko.prices }]);
  });

  it('backfills a past session from 5-minute pool candles', async () => {
    await assets.refresh();
    const open = Date.UTC(2026, 11, 4, 14, 30); // Fri 4 Dec
    coingecko.candles['pool-jupiter'] = [-5, 0, 5, 385, 400].map((m, i) => ({
      at: open + m * 60_000, open: 1, high: 1, low: 1, close: 0.8 + i / 100, volume: 1,
    }));
    const written = await prices.backfillSession('2026-12-04');
    // Closes at 14:30, 14:35, 14:40 and 21:00 fall in the session; 21:15 doesn't.
    expect(written).toBe(4);
    const ticks = await prices.ticks(open, open + 7 * 3_600_000);
    expect(ticks.map((t) => (t.at - open) / 60_000)).toEqual([0, 5, 10, 390]);
    await expect(prices.backfillSession('2026-12-05')).rejects.toThrow('not a trading day');
  });
});
