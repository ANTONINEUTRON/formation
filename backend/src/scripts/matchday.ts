/**
 * Runs Matchday's CoinGecko jobs by hand against DATABASE_URL.
 *
 *   npm run matchday -- refresh             # today's eligibility, tiers and ratings
 *   npm run matchday -- tick                # record one live price tick now
 *   npm run matchday -- backfill 2026-12-04 # fill a past session from pool candles
 *   npm run matchday -- sessions            # list recorded sessions (the replay library)
 *   npm run matchday -- usage               # CoinGecko calls by endpoint
 *
 * Needs COINGECKO_API_KEY. The server runs refresh and tick by itself.
 */
import { sql } from 'kysely';
import { systemClock } from '../core/clock.js';
import { loadConfig } from '../core/config.js';
import { createDb } from '../core/db.js';
import { MatchdayAssetsService } from '../matchday/assets.service.js';
import { CoinGeckoClient } from '../matchday/coingecko/client.js';
import { UsageLog } from '../matchday/coingecko/coingecko.provider.js';
import { MatchdayPricesService } from '../matchday/prices.service.js';
import type { XStocksService } from '../xstocks/xstocks.service.js';

try {
  process.loadEnvFile(process.env.ENV_FILE ?? '.env');
} catch {
  // No .env file; use the real environment.
}

const config = loadConfig();
const url = process.env.DATABASE_URL;
if (!url) {
  console.error('DATABASE_URL is required');
  process.exit(1);
}
const [command, arg] = process.argv.slice(2);
const db = createDb(url);
const log = new UsageLog(db, 60_000);

const needsKey = ['refresh', 'tick', 'backfill'].includes(command ?? '');
if (needsKey && !config.coingeckoApiKey) {
  console.error('COINGECKO_API_KEY is required');
  process.exit(1);
}
const coingecko = new CoinGeckoClient({
  apiKey: config.coingeckoApiKey,
  baseUrl: config.coingeckoBaseUrl,
  callsPerMinute: config.coingeckoCallsPerMinute,
  onUsage: (u) => log.add(u),
});
const catalogue = { invalidate: () => {} } as unknown as XStocksService;
const assets = new MatchdayAssetsService(db, systemClock, config, coingecko, catalogue);
const prices = new MatchdayPricesService(db, systemClock, config, coingecko);

const pct = (x: number | null) => (x === null ? '-' : `${(x * 100).toFixed(2)}%`);
const usd = (x: number | null) => (x === null ? '-' : `$${Intl.NumberFormat('en', { notation: 'compact' }).format(x)}`);

switch (command) {
  case 'refresh': {
    await assets.refresh();
    const rows = await assets.latest();
    console.log('symbol     group           tier       σ30     mcap     vol24h   liq      OVR form   why out');
    for (const r of rows) {
      console.log(
        [
          r.symbol.padEnd(10),
          String(r.matchday_group).padEnd(15),
          r.tier.padEnd(10),
          pct(r.sigma30).padStart(7),
          usd(r.market_cap_usd).padStart(8),
          usd(r.volume_24h_usd).padStart(8),
          usd(r.liquidity_usd).padStart(8),
          String(r.ovr ?? '-').padStart(3),
          (r.form_str ?? '-').padEnd(6),
          r.eligible ? '' : r.fail_reasons.join(', '),
        ].join(' '),
      );
    }
    const eligible = rows.filter((r) => r.eligible);
    console.log(`\n${eligible.length} of ${rows.length} eligible on ${rows[0]?.day ?? '-'}.`);
    for (const group of ['crypto_major', 'solana_utility', 'xstock', 'rwa']) {
      console.log(`  ${group}: ${eligible.filter((r) => r.matchday_group === group).length}`);
    }
    break;
  }
  case 'tick': {
    const tick = await prices.recordTick();
    console.log(`Recorded ${Object.keys(tick.prices).length} prices at ${new Date(tick.at).toISOString()}.`);
    break;
  }
  case 'backfill': {
    if (!arg) throw new Error('Usage: npm run matchday -- backfill YYYY-MM-DD');
    console.log(`Wrote ${await prices.backfillSession(arg)} ticks.`);
    break;
  }
  case 'sessions': {
    for (const s of await prices.recordedSessions()) console.log(`${s.date}  ${s.ticks} ticks`);
    break;
  }
  case 'usage': {
    const rows = await db
      .selectFrom('md_api_usage')
      .select([
        'endpoint',
        sql<number>`count(*) filter (where not cached)`.as('calls'),
        sql<number>`count(*) filter (where cached)`.as('cached'),
        sql<number>`count(*) filter (where status >= 400 or status = 0)`.as('errors'),
      ])
      .groupBy('endpoint')
      .orderBy('endpoint')
      .execute();
    console.log('endpoint                                              calls  cached  errors');
    for (const r of rows) {
      console.log(`${r.endpoint.padEnd(53)} ${String(r.calls).padStart(5)} ${String(r.cached).padStart(7)} ${String(r.errors).padStart(7)}`);
    }
    break;
  }
  default:
    console.error('Usage: npm run matchday -- refresh | tick | backfill YYYY-MM-DD | sessions | usage');
    process.exitCode = 1;
}

await log.flush();
await db.destroy();
