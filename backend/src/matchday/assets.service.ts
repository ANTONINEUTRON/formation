import { Inject, Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { sql } from 'kysely';
import { CLOCK } from '../core/clock.js';
import type { Clock } from '../core/clock.js';
import { CONFIG } from '../core/config.js';
import type { AppConfig } from '../core/config.js';
import { DB } from '../core/db.js';
import type { Db } from '../core/db.js';
import { XStocksService } from '../xstocks/xstocks.service.js';
import { buildAssetDays, type AssetDay, type PoolEntry } from './assets/build.js';
import { SEED_ASSETS, type SeedAsset } from './assets.seed.js';
import type { MarketChart, OnchainPool } from './coingecko/client.js';
import { COINGECKO, type CoinGeckoApi } from './coingecko/coingecko.provider.js';
import type { AssetGroup } from './config.js';
import { etDate } from './engine/schedule.js';

/** Days of daily history to fetch: 30 returns need 31 closes. */
const HISTORY_DAYS = 31;

/**
 * The Matchday asset pool, refreshed daily from CoinGecko (spec §3):
 * eligibility with reasons, tiers, ratings, liquidity and the top Solana pool.
 *
 * Allowlisted assets are listed in the shared catalogue, so they can be
 * drafted into a Manager's team like any stock.
 */
@Injectable()
export class MatchdayAssetsService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(MatchdayAssetsService.name);
  private timer?: NodeJS.Timeout;
  private running?: Promise<AssetDay[]>;

  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(CONFIG) private readonly config: AppConfig,
    @Inject(COINGECKO) private readonly coingecko: CoinGeckoApi,
    private readonly xstocks: XStocksService,
  ) {}

  onModuleInit() {
    if (!this.config.matchdayEnabled || !this.config.coingeckoApiKey || this.config.matchdayRefreshHourUtc < 0) return;
    // Check every 10 minutes whether today's refresh is due.
    this.timer = setInterval(() => void this.refreshIfDue(), 10 * 60_000);
    void this.refreshIfDue();
  }

  onModuleDestroy() {
    clearInterval(this.timer);
  }

  /** Runs the refresh once a day, after the configured UTC hour. */
  async refreshIfDue(): Promise<void> {
    const now = this.clock.now();
    if (new Date(now).getUTCHours() < this.config.matchdayRefreshHourUtc) return;
    const day = etDate(now);
    const done = await this.db
      .selectFrom('md_asset_daily')
      .select('mint')
      .where('day', '=', day)
      .limit(1)
      .executeTakeFirst();
    if (done) return;
    try {
      await this.refresh();
    } catch (e) {
      this.logger.error(`Matchday asset refresh failed: ${String(e)}`);
    }
  }

  /** Lists allowlisted assets in the catalogue and tags the pool's groups. */
  async syncCatalogue(seed: readonly SeedAsset[] = SEED_ASSETS): Promise<void> {
    for (const asset of seed) {
      if (!asset.mint) {
        await this.db
          .updateTable('xstocks')
          .set({ matchday_group: asset.group })
          .where('symbol', '=', asset.symbol)
          .execute();
        continue;
      }
      await this.db
        .insertInto('xstocks')
        .values({
          mint: asset.mint,
          symbol: asset.symbol,
          company_name: asset.name ?? asset.symbol,
          // Placeholder until the first refresh tiers it.
          tier: asset.tierOverride ?? 'balanced',
          tier_source: 'coingecko',
          decimals: asset.decimals ?? 6,
          asset_class: asset.group === 'rwa' ? 'treasury' : 'crypto',
          issuer: asset.group === 'rwa' ? 'rwa' : 'native',
          matchday_group: asset.group,
        })
        .onConflict((oc) => oc.column('mint').doUpdateSet({ matchday_group: asset.group }))
        .execute();
    }
    // Every tokenized stock not tagged otherwise plays as an xStock.
    await this.db
      .updateTable('xstocks')
      .set({ matchday_group: 'xstock' })
      .where('matchday_group', 'is', null)
      .where('issuer', 'in', ['xstocks', 'backpack'])
      .execute();
    this.xstocks.invalidate();
  }

  /** Fetches today's data, builds the rows and writes them. */
  refresh(): Promise<AssetDay[]> {
    this.running ??= this.doRefresh().finally(() => (this.running = undefined));
    return this.running;
  }

  private async doRefresh(): Promise<AssetDay[]> {
    const started = this.clock.now();
    await this.syncCatalogue();
    const catalogue = await this.db
      .selectFrom('xstocks')
      .select(['mint', 'symbol', 'tier', 'coingecko_id', 'matchday_group'])
      .where('matchday_group', 'is not', null)
      .execute();
    const seedBySymbol = new Map(SEED_ASSETS.map((s) => [s.symbol, s]));
    const entries: PoolEntry[] = catalogue.map((row) => {
      const seed = seedBySymbol.get(row.symbol);
      return {
        mint: row.mint,
        symbol: row.symbol,
        group: row.matchday_group as AssetGroup,
        catalogueTier: row.tier,
        coingeckoId: row.coingecko_id,
        underlyingCoingeckoId: seed?.underlyingCoingeckoId ?? null,
        tierOverride: seed?.tierOverride ?? null,
      };
    });

    const coinList = await this.coingecko.coinsList();
    const resolved = new Map<string, string>();
    for (const coin of coinList) {
      const address = coin.platforms?.solana;
      if (address) resolved.set(address, coin.id);
    }
    const ids = new Set<string>();
    for (const e of entries) {
      const id = e.coingeckoId ?? resolved.get(e.mint);
      if (id) ids.add(id);
      if (e.underlyingCoingeckoId) ids.add(e.underlyingCoingeckoId);
    }

    const markets = await this.coingecko.markets([...ids]);
    const charts = new Map<string, MarketChart>();
    for (const id of ids) {
      const chart = await this.coingecko.marketChart(id, HISTORY_DAYS).catch((e: unknown) => {
        this.logger.warn(`No history for ${id}: ${String(e)}`);
        return null;
      });
      if (chart) charts.set(id, chart);
    }
    const pools = new Map<string, OnchainPool[]>();
    for (const e of entries) {
      const found = await this.coingecko.tokenPools(e.mint).catch((err: unknown) => {
        this.logger.warn(`No pools for ${e.symbol}: ${String(err)}`);
        return null;
      });
      if (found) pools.set(e.mint, found);
    }

    const rows = buildAssetDays({ entries, coinList, markets, charts, pools });
    await this.write(rows, etDate(started));
    this.logger.log(
      `Matchday assets: ${rows.filter((r) => r.eligible).length}/${rows.length} eligible ` +
        `in ${Math.round((this.clock.now() - started) / 1000)}s`,
    );
    return rows;
  }

  private async write(rows: AssetDay[], day: string): Promise<void> {
    if (rows.length === 0) return;
    await this.db.transaction().execute(async (trx) => {
      await trx
        .insertInto('md_asset_daily')
        .values(
          rows.map((r) => ({
            mint: r.mint,
            day,
            price_usd: r.priceUsd,
            market_cap_usd: r.marketCapUsd,
            volume_24h_usd: r.volume24hUsd,
            liquidity_usd: r.liquidityUsd,
            sigma30: r.sigma30,
            history_days: r.historyDays,
            tier: r.tier,
            eligible: r.eligible,
            fail_reasons: r.failReasons,
            pac: r.ratings?.pac ?? null,
            sho: r.ratings?.sho ?? null,
            def: r.ratings?.def ?? null,
            form: r.ratings?.form ?? null,
            form_str: r.ratings?.formString ?? null,
            ovr: r.ratings?.ovr ?? null,
          })),
        )
        .onConflict((oc) =>
          oc.columns(['mint', 'day']).doUpdateSet((eb) => ({
            price_usd: eb.ref('excluded.price_usd'),
            market_cap_usd: eb.ref('excluded.market_cap_usd'),
            volume_24h_usd: eb.ref('excluded.volume_24h_usd'),
            liquidity_usd: eb.ref('excluded.liquidity_usd'),
            sigma30: eb.ref('excluded.sigma30'),
            history_days: eb.ref('excluded.history_days'),
            tier: eb.ref('excluded.tier'),
            eligible: eb.ref('excluded.eligible'),
            fail_reasons: eb.ref('excluded.fail_reasons'),
            pac: eb.ref('excluded.pac'),
            sho: eb.ref('excluded.sho'),
            def: eb.ref('excluded.def'),
            form: eb.ref('excluded.form'),
            form_str: eb.ref('excluded.form_str'),
            ovr: eb.ref('excluded.ovr'),
          })),
        )
        .execute();

      for (const r of rows) {
        await trx
          .updateTable('xstocks')
          .set({ coingecko_id: r.coingeckoId, top_pool: r.topPool })
          .where('mint', '=', r.mint)
          .execute();
        // Only Matchday's own listings take its tier (stocks keep the season
        // formula's), and never one set by hand.
        if (r.group !== 'xstock') {
          await trx
            .updateTable('xstocks')
            .set({ tier: r.tier })
            .where('mint', '=', r.mint)
            .where('tier_source', '=', 'coingecko')
            .execute();
        }
      }
    });
    this.xstocks.invalidate();
  }

  /** The pool as of the latest refresh on or before [day]. */
  async latest(day?: string) {
    // pg reads `date` as a JS Date; days are compared and returned as text.
    const target =
      day ??
      (
        await this.db
          .selectFrom('md_asset_daily')
          .select(sql<string | null>`max(day)::text`.as('day'))
          .executeTakeFirst()
      )?.day;
    if (!target) return [];
    return this.db
      .selectFrom('md_asset_daily as d')
      .innerJoin('xstocks as x', 'x.mint', 'd.mint')
      .select([
        'd.mint', 'x.symbol', 'x.company_name', 'x.matchday_group', 'x.coingecko_id', 'x.top_pool',
        sql<string>`d.day::text`.as('day'), 'd.price_usd', 'd.market_cap_usd', 'd.volume_24h_usd', 'd.liquidity_usd', 'd.sigma30',
        'd.tier', 'd.eligible', 'd.fail_reasons', 'd.pac', 'd.sho', 'd.def', 'd.form', 'd.form_str', 'd.ovr',
      ])
      .where('d.day', '=', target)
      .orderBy('x.symbol')
      .execute();
  }
}
