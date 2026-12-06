import { Inject, Injectable, Logger } from '@nestjs/common';
import { PublicKey } from '@solana/web3.js';
import { ChainService } from '../core/chain.service.js';
import { CONFIG } from '../core/config.js';
import type { AppConfig } from '../core/config.js';
import { DB } from '../core/db.js';
import type { Db } from '../core/db.js';
import { MatchdayAssetsService } from './assets.service.js';
import { COINGECKO } from './coingecko/coingecko.provider.js';
import type { CoinGeckoApi } from './coingecko/coingecko.provider.js';
import { MARKET_SHARES } from './config.js';
import type { AssetGroup, Tier } from './config.js';
import { marketMove, pickSquad, windowThreshold, type Holding, type PlayAsset, type Squad } from './engine/moments.js';

const WSOL = 'So11111111111111111111111111111111111111112';
const POOL_TTL_MS = 60_000;
/** Moves are over the last 24 hours, so every asset class is on the same window. */
const WINDOW_HOURS = 24;
const MAX_OPPONENTS = 7;

export interface PoolAsset extends PlayAsset {
  name: string;
  price: number;
  form: string | null;
}

export interface Pool {
  day: string | null;
  assets: PoolAsset[];
  /** The market's 24h move, as a fraction. */
  market: number;
  updatedAt: string;
}

export interface Side {
  name: string;
  wallet: string;
  /** Eligible holdings found, before the squad was picked. */
  heldCount: number;
  squad: Squad;
  /** The window's goal threshold for this XI; the page plans chances from it. */
  thr: number;
}

/**
 * Play-when-you-want matches (prototype): a wallet's tokens are its players,
 * their last-24h moves against the market (CoinGecko) decide the chances.
 * Read-only: nothing is stored server-side. The server picks each squad; the
 * page plans and plays matches with the same engine module (engine/moments).
 */
@Injectable()
export class MatchdayPlayService {
  private readonly logger = new Logger(MatchdayPlayService.name);
  private pool?: { at: number; value: Pool };

  constructor(
    @Inject(CONFIG) private readonly config: AppConfig,
    @Inject(DB) private readonly db: Db,
    @Inject(COINGECKO) private readonly coingecko: CoinGeckoApi,
    private readonly assets: MatchdayAssetsService,
    private readonly chain: ChainService,
  ) {}

  /** Eligible assets with live price and 24h change, and the market's move. */
  async getPool(): Promise<Pool> {
    if (this.pool && Date.now() - this.pool.at < POOL_TTL_MS) return this.pool.value;
    const rows = (await this.assets.latest()).filter((r) => r.eligible && r.tier);
    const quotes = await this.coingecko.tokenQuotes(rows.map((r) => r.mint));
    const assets: PoolAsset[] = rows
      .filter((r) => quotes[r.mint])
      .map((r) => ({
        mint: r.mint,
        symbol: r.symbol,
        name: r.company_name,
        group: (r.matchday_group ?? 'xstock') as AssetGroup,
        tier: r.tier as Tier,
        sigma30: Number(r.sigma30 ?? 0.03),
        pac: r.pac ?? 50,
        sho: r.sho ?? 50,
        def: r.def ?? 50,
        ovr: r.ovr ?? 50,
        form: r.form_str,
        price: quotes[r.mint].price,
        change: quotes[r.mint].change24h,
      }));
    const value: Pool = {
      day: rows[0]?.day ?? null,
      assets,
      market: marketMove(assets, MARKET_SHARES.football),
      updatedAt: new Date().toISOString(),
    };
    this.pool = { at: Date.now(), value };
    return value;
  }

  /** Pool holdings worth at least the minimum, in USD. SOL counts as wSOL. */
  async holdings(wallet: string, pool: Pool): Promise<Holding[]> {
    const owner = new PublicKey(wallet);
    const [balances, lamports] = await Promise.all([
      this.chain.getBalances(wallet),
      this.chain.connection.getBalance(owner).catch(() => 0),
    ]);
    const amounts = new Map(balances);
    amounts.set(WSOL, (amounts.get(WSOL) ?? 0) + lamports / 1e9);
    const out: Holding[] = [];
    for (const a of pool.assets) {
      const usd = (amounts.get(a.mint) ?? 0) * a.price;
      if (usd >= this.config.minHoldingUsd) out.push({ mint: a.mint, usd: Math.round(usd * 100) / 100 });
    }
    return out;
  }

  async side(name: string, wallet: string, pool: Pool): Promise<Side> {
    const held = await this.holdings(wallet, pool);
    const squad = pickSquad(pool.assets, held, pool.market);
    const thr = windowThreshold(pool.assets, squad.xi, WINDOW_HOURS);
    return { name, wallet, heldCount: held.length, squad, thr };
  }

  /** Formation's seed managers, the prototype's league opponents. */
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

  /**
   * A league for [wallet]: the wallet plus up to seven opponents, each side
   * with its players and chances. Opponents whose wallet can't be read are
   * left out.
   */
  async league(wallet: string, name: string) {
    const pool = await this.getPool();
    const me = await this.side(name, wallet, pool);
    const candidates = (await this.demoManagers()).filter((m) => m.wallet !== wallet).slice(0, MAX_OPPONENTS);
    const settled = await Promise.allSettled(candidates.map((m) => this.side(m.name, m.wallet, pool)));
    const opponents = settled.flatMap((s, i) => {
      if (s.status === 'fulfilled') return [s.value];
      this.logger.warn(`Opponent ${candidates[i].name} skipped: ${String(s.reason)}`);
      return [];
    });
    return { pool: { day: pool.day, market: pool.market, updatedAt: pool.updatedAt, size: pool.assets.length }, me, opponents };
  }
}
