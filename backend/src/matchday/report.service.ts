import { Inject, Injectable, Logger } from '@nestjs/common';
import { PublicKey } from '@solana/web3.js';
import { ChainService } from '../core/chain.service.js';
import { CONFIG } from '../core/config.js';
import type { AppConfig } from '../core/config.js';
import { DB } from '../core/db.js';
import type { Db } from '../core/db.js';
import { COINGECKO } from './coingecko/coingecko.provider.js';
import type { CoinGeckoApi } from './coingecko/coingecko.provider.js';
import type { OnchainToken } from './coingecko/client.js';
import { alignToGrid, buildReport, type Report } from './engine/report.js';

const WSOL = 'So11111111111111111111111111111111111111112';
/** The XI: the eleven largest holdings play; the rest are listed. */
const TEAM_SIZE = 11;
/** Tokens with less pool liquidity than this are left out: their prices aren't reliable. */
const MIN_LIQUIDITY_USD = 10_000;

export type ReportWindow = '1d' | '7d';
export type Opponent = 'market' | 'sol' | 'btc' | 'eth';

const WINDOWS: Record<ReportWindow, { days: number; stepMs: number; timeframe: 'minute' | 'hour'; aggregate: number; limit: number }> = {
  '1d': { days: 1, stepMs: 15 * 60_000, timeframe: 'minute', aggregate: 15, limit: 110 },
  '7d': { days: 7, stepMs: 60 * 60_000, timeframe: 'hour', aggregate: 1, limit: 180 },
};

export const OPPONENTS: Record<Opponent, { name: string; coin?: string }> = {
  market: { name: 'The Market' },
  sol: { name: 'Solana', coin: 'solana' },
  btc: { name: 'Bitcoin', coin: 'bitcoin' },
  eth: { name: 'Ethereum', coin: 'ethereum' },
};

/** Sectors for the "around the leagues" round-up (CoinGecko category ids). */
const LEAGUES = [
  'solana-ecosystem', 'meme-token', 'artificial-intelligence', 'real-world-assets-rwa',
  'decentralized-finance-defi', 'layer-1', 'tokenized-stock', 'gaming',
];

export interface WalletReport {
  wallet: string;
  window: ReportWindow;
  opponent: { id: Opponent; name: string };
  from: string;
  to: string;
  report: Report;
  team: { mint: string; symbol: string; name: string; image: string | null }[];
  /** Holdings that didn't make the XI or had no usable history. */
  others: { symbol: string; usd: number; reason: 'bench' | 'no_history' }[];
  leagues: { name: string; change24h: number }[];
}

/**
 * Builds a wallet's Matchday Report from CoinGecko prices: holdings and their
 * candles from the on-chain API, the opponent from coin or global market
 * charts. Read-only.
 */
@Injectable()
export class MatchdayReportService {
  private readonly logger = new Logger(MatchdayReportService.name);

  constructor(
    @Inject(CONFIG) private readonly config: AppConfig,
    @Inject(DB) private readonly db: Db,
    @Inject(COINGECKO) private readonly coingecko: CoinGeckoApi,
    private readonly chain: ChainService,
  ) {}

  /** Formation's seed managers: sample wallets for the report page. */
  async demoManagers(): Promise<{ name: string; wallet: string }[]> {
    const rows = await this.db
      .selectFrom('users')
      .select(['username', 'wallet_address'])
      .where('is_seed', '=', true)
      .where('suspended_at', 'is', null)
      .orderBy('username')
      .limit(40)
      .execute();
    return rows.map((r) => ({ name: r.username, wallet: r.wallet_address }));
  }

  /** Priced holdings worth at least the minimum, largest first. SOL counts as wSOL. */
  async holdings(wallet: string): Promise<{ token: OnchainToken; usd: number }[]> {
    const [balances, lamports] = await Promise.all([
      this.chain.getBalances(wallet),
      this.chain.connection.getBalance(new PublicKey(wallet)).catch(() => 0),
    ]);
    const amounts = new Map([...balances].filter(([, a]) => a > 0));
    amounts.set(WSOL, (amounts.get(WSOL) ?? 0) + lamports / 1e9);
    const tokens = await this.coingecko.tokensMulti([...amounts.keys()]);
    return tokens
      .filter((t) => t.liquidityUsd >= MIN_LIQUIDITY_USD)
      .map((token) => ({ token, usd: (amounts.get(token.address) ?? 0) * token.priceUsd }))
      .filter((h) => h.usd >= this.config.minHoldingUsd)
      .sort((a, b) => b.usd - a.usd);
  }

  async report(wallet: string, window: ReportWindow, opponent: Opponent, now = Date.now()): Promise<WalletReport> {
    const w = WINDOWS[window];
    const end = Math.floor(now / w.stepMs) * w.stepMs;
    const grid = Array.from({ length: Math.round((w.days * 86_400_000) / w.stepMs) + 1 }, (_, i) => end - w.days * 86_400_000 + i * w.stepMs);

    const all = await this.holdings(wallet);
    if (!all.length) throw new Error('No priced tokens in this wallet');
    const team = all.slice(0, TEAM_SIZE);
    const others: WalletReport['others'] = all.slice(TEAM_SIZE).map((h) => ({ symbol: h.token.symbol, usd: h.usd, reason: 'bench' }));

    const [series, benchPoints, categories] = await Promise.all([
      Promise.all(team.map(async ({ token }) => {
        const candles = await this.coingecko
          .poolCandles(token.topPool, { timeframe: w.timeframe, aggregate: w.aggregate, limit: w.limit, token: token.address })
          .catch((e: unknown) => { this.logger.warn(`No candles for ${token.symbol}: ${String(e)}`); return []; });
        // Candles are stamped at their open; a close belongs to the end of the candle.
        return alignToGrid(grid, candles.map((c) => [c.at + w.stepMs, c.close]));
      })),
      OPPONENTS[opponent].coin ? this.coingecko.coinPrices(OPPONENTS[opponent].coin!, w.days) : this.coingecko.globalMarketCap(w.days),
      window === '1d' ? this.coingecko.categories().catch(() => []) : Promise.resolve([]),
    ]);
    const bench = alignToGrid(grid, benchPoints);
    if (!bench) throw new Error(`No price history for ${OPPONENTS[opponent].name}`);

    const players = team.flatMap((h, i) => {
      const closes = series[i];
      if (!closes) { others.push({ symbol: h.token.symbol, usd: h.usd, reason: 'no_history' }); return []; }
      return [{ mint: h.token.address, symbol: h.token.symbol, usd: h.usd, closes }];
    });
    const report = buildReport({ at: grid, holdings: players, benchmark: { name: OPPONENTS[opponent].name, closes: bench } });

    return {
      wallet,
      window,
      opponent: { id: opponent, name: OPPONENTS[opponent].name },
      from: new Date(grid[0]).toISOString(),
      to: new Date(grid[grid.length - 1]).toISOString(),
      report,
      team: team.filter((h) => players.some((p) => p.mint === h.token.address)).map((h) => ({ mint: h.token.address, symbol: h.token.symbol, name: h.token.name, image: h.token.image })),
      others,
      leagues: categories
        .filter((c) => LEAGUES.includes(c.id) && typeof c.market_cap_change_24h === 'number')
        .map((c) => ({ name: c.name, change24h: c.market_cap_change_24h! }))
        .sort((a, b) => b.change24h - a.change24h),
    };
  }
}
