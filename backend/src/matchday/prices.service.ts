import { Inject, Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { CLOCK } from '../core/clock.js';
import type { Clock } from '../core/clock.js';
import { CONFIG } from '../core/config.js';
import type { AppConfig } from '../core/config.js';
import { DB } from '../core/db.js';
import type { Db } from '../core/db.js';
import { COINGECKO, type CoinGeckoApi } from './coingecko/coingecko.provider.js';
import { sessionAt, sessionFor } from './engine/schedule.js';
import type { Tick } from './engine/match.js';

/** Minutes per backfilled candle. */
const CANDLE_MINUTES = 5;

/**
 * Matchday's price feed. One server-side poller writes every pool asset's
 * price to md_price_ticks once a minute during US sessions; every match reads
 * from there, never from CoinGecko directly. It records every session, live
 * matches or not, so each one can be replayed later.
 *
 * Past sessions can also be backfilled from on-chain minute candles: on
 * non-Enterprise plans CoinGecko only keeps 5-minute coin history for a day.
 */
@Injectable()
export class MatchdayPricesService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(MatchdayPricesService.name);
  private timer?: NodeJS.Timeout;
  /** Called after each recorded tick: the match engine steps live fixtures. */
  private listeners: ((tick: Tick) => Promise<void>)[] = [];

  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(CONFIG) private readonly config: AppConfig,
    @Inject(COINGECKO) private readonly coingecko: CoinGeckoApi,
  ) {}

  onModuleInit() {
    if (!this.config.matchdayEnabled || !this.config.coingeckoApiKey || this.config.matchdayTickSeconds <= 0) return;
    this.timer = setInterval(() => void this.tickIfInSession(), this.config.matchdayTickSeconds * 1000);
  }

  onModuleDestroy() {
    clearInterval(this.timer);
  }

  onTick(listener: (tick: Tick) => Promise<void>): void {
    this.listeners.push(listener);
  }

  /** Mints of every asset in the Matchday pool. */
  private async poolMints(): Promise<string[]> {
    const rows = await this.db
      .selectFrom('xstocks')
      .select('mint')
      .where('matchday_group', 'is not', null)
      .execute();
    return rows.map((r) => r.mint);
  }

  async tickIfInSession(): Promise<Tick | null> {
    const now = this.clock.now();
    if (!sessionAt(now)) return null;
    try {
      return await this.recordTick(now);
    } catch (e) {
      this.logger.warn(`Matchday tick failed: ${String(e)}`);
      return null;
    }
  }

  /**
   * One batched CoinGecko call for the whole pool, written as one tick. The
   * time is floored to the tick interval so a retry can't double-write.
   */
  async recordTick(now = this.clock.now()): Promise<Tick> {
    const every = Math.max(1, this.config.matchdayTickSeconds) * 1000;
    const at = Math.floor(now / every) * every;
    const prices = await this.coingecko.tokenPrices(await this.poolMints(), true);
    const rows = Object.entries(prices).map(([mint, price]) => ({ mint, at: new Date(at), price_usd: price }));
    if (rows.length > 0) {
      await this.db
        .insertInto('md_price_ticks')
        .values(rows)
        .onConflict((oc) => oc.columns(['mint', 'at']).doNothing())
        .execute();
    }
    const tick = { at, prices };
    for (const listener of this.listeners) await listener(tick);
    return tick;
  }

  /**
   * Fills a past session from each asset's top Solana pool: 5-minute candles,
   * each recorded at its close. Assets without a pool are skipped. Returns the
   * number of ticks written.
   */
  async backfillSession(date: string): Promise<number> {
    const session = sessionFor(date);
    if (!session) throw new Error(`${date} is not a trading day`);
    const assets = await this.db
      .selectFrom('xstocks')
      .select(['mint', 'symbol', 'top_pool'])
      .where('matchday_group', 'is not', null)
      .where('top_pool', 'is not', null)
      .execute();

    const span = session.fulltime - session.kickoff;
    const limit = Math.ceil(span / (CANDLE_MINUTES * 60_000)) + 2;
    let written = 0;
    for (const asset of assets) {
      const candles = await this.coingecko
        .poolMinuteCandles(asset.top_pool!, {
          aggregate: CANDLE_MINUTES,
          before: session.fulltime + CANDLE_MINUTES * 60_000,
          limit,
          token: asset.mint,
        })
        .catch((e: unknown) => {
          this.logger.warn(`No candles for ${asset.symbol}: ${String(e)}`);
          return [];
        });
      const rows = candles
        .map((c) => ({ at: c.at + CANDLE_MINUTES * 60_000, price: c.close }))
        // The first close at or after kickoff is the kickoff price.
        .filter((c) => c.at >= session.kickoff && c.at <= session.fulltime && c.price > 0)
        .map((c) => ({ mint: asset.mint, at: new Date(c.at), price_usd: c.price, source: 'ohlcv' as const }));
      if (rows.length === 0) continue;
      await this.db
        .insertInto('md_price_ticks')
        .values(rows)
        .onConflict((oc) => oc.columns(['mint', 'at']).doNothing())
        .execute();
      written += rows.length;
    }
    this.logger.log(`Backfilled ${date}: ${written} ticks for ${assets.length} assets`);
    return written;
  }

  /** Stored ticks between [from] and [to], grouped by time, oldest first. */
  async ticks(from: number, to: number, mints?: readonly string[]): Promise<Tick[]> {
    let query = this.db
      .selectFrom('md_price_ticks')
      .select(['mint', 'at', 'price_usd'])
      .where('at', '>=', new Date(from))
      .where('at', '<=', new Date(to));
    if (mints) {
      if (mints.length === 0) return [];
      query = query.where('mint', 'in', [...mints]);
    }
    const rows = await query.orderBy('at').execute();
    const byTime = new Map<number, Record<string, number>>();
    for (const row of rows) {
      const at = new Date(row.at).getTime();
      const prices = byTime.get(at) ?? {};
      prices[row.mint] = row.price_usd;
      byTime.set(at, prices);
    }
    return [...byTime.entries()].map(([at, prices]) => ({ at, prices }));
  }

  /** Sessions with recorded or backfilled ticks: the replay library. */
  async recordedSessions(): Promise<{ date: string; ticks: number }[]> {
    const rows = await this.db
      .selectFrom('md_price_ticks')
      .select((eb) => [
        eb.fn.min('at').as('first'),
        eb.fn.countAll<number>().as('n'),
      ])
      .groupBy((eb) => eb.fn('date_trunc', [eb.val('day'), eb.ref('at')]))
      .execute();
    return rows
      .map((r) => ({ at: new Date(r.first as Date).getTime(), ticks: Number(r.n) }))
      .map(({ at, ticks }) => ({ date: sessionAt(at)?.date ?? new Date(at).toISOString().slice(0, 10), ticks }))
      .sort((a, b) => b.date.localeCompare(a.date));
  }
}
