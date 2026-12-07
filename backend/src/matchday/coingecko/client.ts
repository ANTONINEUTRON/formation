/**
 * The only code that calls CoinGecko. Server-side only: the key never reaches
 * a client.
 *
 * - A token bucket keeps calls under the plan's per-minute limit.
 * - 429 and 5xx responses are retried with backoff (Retry-After respected).
 * - GET responses are cached for a TTL chosen per endpoint.
 * - Every network call is reported to [onUsage], for the README's endpoint
 *   table and the admin view.
 *
 * fetch, the clock and sleep are injected so tests run without a network.
 */

export interface CoinGeckoOptions {
  apiKey: string;
  /** Pro: https://pro-api.coingecko.com/api/v3. Demo: https://api.coingecko.com/api/v3. */
  baseUrl?: string;
  callsPerMinute?: number;
  maxRetries?: number;
  fetch?: typeof fetch;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
  onUsage?: (usage: ApiUsage) => void;
}

export interface ApiUsage {
  /** The path template, e.g. /coins/{id}/market_chart. */
  endpoint: string;
  status: number;
  ms: number;
  cached: boolean;
  at: number;
}

export class CoinGeckoError extends Error {
  constructor(
    readonly endpoint: string,
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

export const DEFAULT_BASE_URL = 'https://pro-api.coingecko.com/api/v3';

const MINUTE = 60_000;

/** Cache lifetimes by kind of data. */
export const TTL = {
  live: 20_000,
  daily: 6 * 60 * MINUTE,
  list: 24 * 60 * MINUTE,
  history: 7 * 24 * 60 * MINUTE,
};

// ── Response shapes (only the fields we read) ────────────────────────────────

export interface CoinListEntry {
  id: string;
  symbol: string;
  name: string;
  platforms?: Record<string, string | null>;
}

export interface CoinMarket {
  id: string;
  symbol: string;
  name: string;
  current_price: number | null;
  market_cap: number | null;
  total_volume: number | null;
  price_change_percentage_24h?: number | null;
  image?: string;
}

export interface MarketChart {
  /** [ms, price] */
  prices: [number, number][];
  market_caps: [number, number][];
  total_volumes: [number, number][];
}

export interface OnchainPool {
  id: string;
  attributes: {
    address: string;
    name: string;
    reserve_in_usd: string | null;
    volume_usd?: { h24?: string | null };
  };
}

export interface Candle {
  /** Epoch ms of the candle's open. */
  at: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export interface OnchainToken {
  address: string;
  symbol: string;
  name: string;
  image: string | null;
  priceUsd: number;
  liquidityUsd: number;
  topPool: string;
}

/** Solana platform key in /coins/list?include_platform=true. */
export const SOLANA_PLATFORM = 'solana';

export class CoinGeckoClient {
  private readonly baseUrl: string;
  private readonly fetchImpl: typeof fetch;
  private readonly now: () => number;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly capacity: number;
  private readonly maxRetries: number;
  private tokens: number;
  private refilledAt: number;
  private readonly cache = new Map<string, { until: number; value: unknown }>();
  private readonly inflight = new Map<string, Promise<unknown>>();

  constructor(private readonly options: CoinGeckoOptions) {
    this.baseUrl = (options.baseUrl ?? DEFAULT_BASE_URL).replace(/\/+$/, '');
    this.fetchImpl = options.fetch ?? fetch;
    this.now = options.now ?? Date.now;
    this.sleep = options.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
    this.capacity = options.callsPerMinute ?? 250;
    this.maxRetries = options.maxRetries ?? 3;
    this.tokens = this.capacity;
    this.refilledAt = this.now();
  }

  /** The demo API takes a different header from the paid plans. */
  private get keyHeader(): string {
    return this.baseUrl.includes('pro-api') ? 'x-cg-pro-api-key' : 'x-cg-demo-api-key';
  }

  // ── Endpoints ─────────────────────────────────────────────────────────────

  coinsList(): Promise<CoinListEntry[]> {
    return this.get('/coins/list', '/coins/list', { include_platform: 'true' }, TTL.list);
  }

  /** Market cap, volume and price for up to 250 coins per call. */
  async markets(ids: readonly string[]): Promise<CoinMarket[]> {
    const out: CoinMarket[] = [];
    for (const chunk of chunks(ids, 250)) {
      const page = await this.get<CoinMarket[]>('/coins/markets', '/coins/markets', {
        vs_currency: 'usd',
        ids: chunk.join(','),
        per_page: '250',
        price_change_percentage: '24h,7d',
      }, TTL.daily);
      out.push(...page);
    }
    return out;
  }

  /** Daily history for σ30, form and ratings. */
  marketChart(id: string, days: number): Promise<MarketChart> {
    return this.get(`/coins/${encodeURIComponent(id)}/market_chart`, '/coins/{id}/market_chart', {
      vs_currency: 'usd',
      days: String(days),
      interval: 'daily',
    }, TTL.daily);
  }

  /** Solana DEX pools for a token, largest first. */
  async tokenPools(address: string): Promise<OnchainPool[]> {
    const body = await this.get<{ data: OnchainPool[] }>(
      `/onchain/networks/solana/tokens/${encodeURIComponent(address)}/pools`,
      '/onchain/networks/solana/tokens/{address}/pools',
      {},
      TTL.daily,
    );
    return body.data ?? [];
  }

  /**
   * Live USD prices by Solana mint, batched. Missing or null prices are left
   * out, so callers keep their last known price.
   */
  async tokenPrices(addresses: readonly string[], fresh = false): Promise<Record<string, number>> {
    const out: Record<string, number> = {};
    for (const chunk of chunks(addresses, 50)) {
      const body = await this.get<Record<string, { usd?: number | null }>>(
        '/simple/token_price/solana',
        '/simple/token_price/solana',
        { contract_addresses: chunk.join(','), vs_currencies: 'usd' },
        fresh ? 0 : TTL.live,
      );
      for (const address of chunk) {
        // Keys come back lower-cased by some versions of the API.
        const price = (body[address] ?? body[address.toLowerCase()])?.usd;
        if (typeof price === 'number' && price > 0) out[address] = price;
      }
    }
    return out;
  }

  /**
   * Price and 24h change (percent) by Solana mint, batched. Assets without
   * both are left out.
   */
  async tokenQuotes(addresses: readonly string[]): Promise<Record<string, { price: number; change24h: number }>> {
    const out: Record<string, { price: number; change24h: number }> = {};
    for (const chunk of chunks(addresses, 50)) {
      const body = await this.get<Record<string, { usd?: number | null; usd_24h_change?: number | null }>>(
        '/simple/token_price/solana',
        '/simple/token_price/solana',
        { contract_addresses: chunk.join(','), vs_currencies: 'usd', include_24hr_change: 'true' },
        TTL.live * 3,
      );
      for (const address of chunk) {
        const row = body[address] ?? body[address.toLowerCase()];
        if (typeof row?.usd === 'number' && row.usd > 0 && typeof row.usd_24h_change === 'number') {
          out[address] = { price: row.usd, change24h: row.usd_24h_change };
        }
      }
    }
    return out;
  }

  /** Live USD prices by CoinGecko id, for assets priced off-chain. */
  async simplePrices(ids: readonly string[], fresh = false): Promise<Record<string, number>> {
    const out: Record<string, number> = {};
    for (const chunk of chunks(ids, 250)) {
      const body = await this.get<Record<string, { usd?: number | null }>>(
        '/simple/price',
        '/simple/price',
        { ids: chunk.join(','), vs_currencies: 'usd' },
        fresh ? 0 : TTL.live,
      );
      for (const id of chunk) {
        const price = body[id]?.usd;
        if (typeof price === 'number' && price > 0) out[id] = price;
      }
    }
    return out;
  }

  /**
   * Minute candles for a Solana pool, oldest first: the source for replaying
   * past sessions (non-Enterprise plans only get 5-minute coin history for the
   * last day).
   */
  async poolMinuteCandles(
    pool: string,
    options: {
      aggregate?: 1 | 5 | 15;
      before?: number;
      limit?: number;
      /** Price this token of the pair (its mint); defaults to the pool's base token. */
      token?: string;
    } = {},
  ): Promise<Candle[]> {
    const params: Record<string, string> = {
      aggregate: String(options.aggregate ?? 5),
      limit: String(options.limit ?? 1000),
      currency: 'usd',
    };
    if (options.before) params.before_timestamp = String(Math.floor(options.before / 1000));
    if (options.token) params.token = options.token;
    const body = await this.get<{ data?: { attributes?: { ohlcv_list?: number[][] } } }>(
      `/onchain/networks/solana/pools/${encodeURIComponent(pool)}/ohlcv/minute`,
      '/onchain/networks/solana/pools/{pool}/ohlcv/minute',
      params,
      TTL.history,
    );
    const rows = body.data?.attributes?.ohlcv_list ?? [];
    return rows
      .map(([t, open, high, low, close, volume]) => ({ at: t * 1000, open, high, low, close, volume }))
      .sort((a, b) => a.at - b.at);
  }

  /**
   * Candles for a Solana pool at any timeframe, oldest first, with a cache
   * lifetime the caller chooses (recent windows must stay fresh).
   */
  async poolCandles(
    pool: string,
    options: { timeframe: 'minute' | 'hour' | 'day'; aggregate?: number; limit?: number; token?: string; ttl?: number },
  ): Promise<Candle[]> {
    const params: Record<string, string> = {
      aggregate: String(options.aggregate ?? 1),
      limit: String(options.limit ?? 200),
      currency: 'usd',
    };
    if (options.token) params.token = options.token;
    const body = await this.get<{ data?: { attributes?: { ohlcv_list?: number[][] } } }>(
      `/onchain/networks/solana/pools/${encodeURIComponent(pool)}/ohlcv/${options.timeframe}`,
      `/onchain/networks/solana/pools/{pool}/ohlcv/${options.timeframe}`,
      params,
      options.ttl ?? 5 * MINUTE,
    );
    return (body.data?.attributes?.ohlcv_list ?? [])
      .map(([t, open, high, low, close, volume]) => ({ at: t * 1000, open, high, low, close, volume }))
      .sort((a, b) => a.at - b.at);
  }

  /**
   * Token details by Solana mint, 30 per call: symbol, name, logo, price,
   * liquidity and the largest pool. Unknown mints are left out.
   */
  async tokensMulti(addresses: readonly string[]): Promise<OnchainToken[]> {
    const out: OnchainToken[] = [];
    for (const chunk of chunks(addresses, 30)) {
      const body = await this.get<{ data?: { attributes: Record<string, unknown>; relationships?: { top_pools?: { data?: { id: string }[] } } }[] }>(
        `/onchain/networks/solana/tokens/multi/${chunk.map(encodeURIComponent).join(',')}`,
        '/onchain/networks/solana/tokens/multi/{addresses}',
        {},
        TTL.live * 3,
      );
      for (const t of body.data ?? []) {
        const a = t.attributes;
        const price = Number(a.price_usd);
        const pool = t.relationships?.top_pools?.data?.[0]?.id?.replace(/^solana_/, '');
        if (!(price > 0) || !pool) continue;
        out.push({
          address: String(a.address),
          symbol: String(a.symbol ?? ''),
          name: String(a.name ?? ''),
          image: typeof a.image_url === 'string' && a.image_url.startsWith('http') ? a.image_url : null,
          priceUsd: price,
          liquidityUsd: Number(a.total_reserve_in_usd) || 0,
          topPool: pool,
        });
      }
    }
    return out;
  }

  /** Price history for a coin with CoinGecko's automatic granularity (5-minute for 1 day, hourly up to 90). */
  async coinPrices(id: string, days: number): Promise<[number, number][]> {
    const body = await this.get<MarketChart>(`/coins/${encodeURIComponent(id)}/market_chart`, '/coins/{id}/market_chart', {
      vs_currency: 'usd',
      days: String(days),
    }, 5 * MINUTE);
    return body.prices ?? [];
  }

  /** Total crypto market cap over time: "the market" as one number. */
  async globalMarketCap(days: number): Promise<[number, number][]> {
    const body = await this.get<{ market_cap_chart?: { market_cap?: [number, number][] } }>(
      '/global/market_cap_chart',
      '/global/market_cap_chart',
      { vs_currency: 'usd', days: String(days) },
      5 * MINUTE,
    );
    return body.market_cap_chart?.market_cap ?? [];
  }

  /** Market categories (sectors) with their 24h market-cap change. */
  async categories(): Promise<{ id: string; name: string; market_cap: number | null; market_cap_change_24h: number | null }[]> {
    return this.get('/coins/categories', '/coins/categories', { order: 'market_cap_desc' }, 10 * MINUTE);
  }

  // ── Transport ─────────────────────────────────────────────────────────────

  private async get<T>(path: string, endpoint: string, params: Record<string, string>, ttl: number): Promise<T> {
    const query = new URLSearchParams(Object.entries(params).sort(([a], [b]) => a.localeCompare(b)));
    const url = `${this.baseUrl}${path}${query.size ? `?${query}` : ''}`;

    const hit = this.cache.get(url);
    if (ttl > 0 && hit && hit.until > this.now()) {
      this.report({ endpoint, status: 200, ms: 0, cached: true, at: this.now() });
      return hit.value as T;
    }
    // Two callers asking for the same thing at once share one request.
    const pending = this.inflight.get(url);
    if (pending) return pending as Promise<T>;

    const request = this.fetchWithRetry<T>(url, endpoint).then((value) => {
      if (ttl > 0) this.cache.set(url, { until: this.now() + ttl, value });
      return value;
    });
    this.inflight.set(url, request);
    try {
      return await request;
    } finally {
      this.inflight.delete(url);
    }
  }

  private async fetchWithRetry<T>(url: string, endpoint: string): Promise<T> {
    for (let attempt = 0; ; attempt++) {
      await this.takeToken();
      const started = this.now();
      let status = 0;
      let response: Response | undefined;
      try {
        response = await this.fetchImpl(url, {
          headers: { accept: 'application/json', [this.keyHeader]: this.options.apiKey },
        });
        status = response.status;
      } catch {
        status = 0; // network error: retried like a 5xx
      }
      this.report({ endpoint, status, ms: this.now() - started, cached: false, at: started });

      if (response?.ok) return (await response.json()) as T;

      const retryable = status === 0 || status === 429 || status >= 500;
      if (!retryable || attempt >= this.maxRetries) {
        const detail = response ? await response.text().catch(() => '') : 'network error';
        throw new CoinGeckoError(endpoint, status, `CoinGecko ${endpoint} failed (${status}): ${detail.slice(0, 200)}`);
      }
      const retryAfter = Number(response?.headers.get('retry-after'));
      await this.sleep(retryAfter > 0 ? retryAfter * 1000 : 500 * 2 ** attempt);
    }
  }

  /** Waits for a token: [capacity] calls per minute, refilled continuously. */
  private async takeToken(): Promise<void> {
    for (;;) {
      const now = this.now();
      const refill = ((now - this.refilledAt) / MINUTE) * this.capacity;
      this.tokens = Math.min(this.capacity, this.tokens + refill);
      this.refilledAt = now;
      if (this.tokens >= 1) {
        this.tokens -= 1;
        return;
      }
      await this.sleep(Math.ceil(((1 - this.tokens) / this.capacity) * MINUTE));
    }
  }

  private report(usage: ApiUsage): void {
    this.options.onUsage?.(usage);
  }
}

function chunks<T>(items: readonly T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}
