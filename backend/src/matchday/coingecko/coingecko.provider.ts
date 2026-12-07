import type { Provider } from '@nestjs/common';
import { Logger } from '@nestjs/common';
import { CONFIG } from '../../core/config.js';
import type { AppConfig } from '../../core/config.js';
import { DB } from '../../core/db.js';
import type { Db } from '../../core/db.js';
import { CoinGeckoClient, type ApiUsage } from './client.js';

/** Injection token for the CoinGecko client, so tests can swap in a fake. */
export const COINGECKO = Symbol('COINGECKO');

/** What Matchday needs from CoinGecko. */
export type CoinGeckoApi = Pick<
  CoinGeckoClient,
  | 'coinsList'
  | 'markets'
  | 'marketChart'
  | 'tokenPools'
  | 'tokenPrices'
  | 'tokenQuotes'
  | 'simplePrices'
  | 'poolMinuteCandles'
  | 'poolCandles'
  | 'coinPrices'
  | 'globalMarketCap'
  | 'categories'
  | 'tokensMulti'
>;

/**
 * Buffers usage rows and writes them in one insert every few seconds, so
 * logging never slows a request down. Failures to log are dropped.
 */
export class UsageLog {
  private buffer: ApiUsage[] = [];
  private timer?: NodeJS.Timeout;

  constructor(
    private readonly db: Db,
    private readonly everyMs = 5_000,
  ) {}

  add(usage: ApiUsage): void {
    this.buffer.push(usage);
    this.timer ??= setTimeout(() => void this.flush(), this.everyMs);
  }

  async flush(): Promise<void> {
    clearTimeout(this.timer);
    this.timer = undefined;
    const rows = this.buffer.splice(0);
    if (rows.length === 0) return;
    await this.db
      .insertInto('md_api_usage')
      .values(rows.map((u) => ({ endpoint: u.endpoint, status: u.status, ms: Math.round(u.ms), cached: u.cached, at: new Date(u.at) })))
      .execute()
      .catch((e: unknown) => new Logger('CoinGecko').warn(`Usage log dropped: ${String(e)}`));
  }
}

export const coingeckoProvider: Provider = {
  provide: COINGECKO,
  useFactory: (config: AppConfig, db: Db): CoinGeckoApi => {
    const log = new UsageLog(db);
    return new CoinGeckoClient({
      apiKey: config.coingeckoApiKey,
      baseUrl: config.coingeckoBaseUrl,
      callsPerMinute: config.coingeckoCallsPerMinute,
      onUsage: (u) => log.add(u),
    });
  },
  inject: [CONFIG, DB],
};
