import { CoinGeckoClient, CoinGeckoError, TTL, type ApiUsage } from './client.js';

interface Call {
  url: URL;
  headers: Record<string, string>;
}

/** A fake fetch answering from a queue of responses, plus a fake clock. */
function harness(responses: (Response | Error)[], options: { callsPerMinute?: number; baseUrl?: string } = {}) {
  let now = 1_000_000;
  const calls: Call[] = [];
  const sleeps: number[] = [];
  const usage: ApiUsage[] = [];
  const queue = [...responses];
  const client = new CoinGeckoClient({
    apiKey: 'test-key',
    baseUrl: options.baseUrl,
    callsPerMinute: options.callsPerMinute,
    fetch: (async (input: string | URL, init?: RequestInit) => {
      calls.push({ url: new URL(String(input)), headers: init?.headers as Record<string, string> });
      const next = queue.shift() ?? json({});
      if (next instanceof Error) throw next;
      return next;
    }) as typeof fetch,
    now: () => now,
    sleep: async (ms) => {
      sleeps.push(ms);
      now += ms;
    },
    onUsage: (u) => usage.push(u),
  });
  return { client, calls, sleeps, usage, advance: (ms: number) => (now += ms) };
}

function json(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });
}

describe('CoinGeckoClient', () => {
  it('sends the pro key header and sorted query params', async () => {
    const { client, calls } = harness([json([])]);
    await client.markets(['solana', 'jupiter-exchange-solana']);
    const { url, headers } = calls[0];
    expect(url.origin + url.pathname).toBe('https://pro-api.coingecko.com/api/v3/coins/markets');
    expect(url.searchParams.get('ids')).toBe('solana,jupiter-exchange-solana');
    expect(url.searchParams.get('vs_currency')).toBe('usd');
    expect(headers['x-cg-pro-api-key']).toBe('test-key');
  });

  it('uses the demo header against the public API', async () => {
    const { client, calls } = harness([json([])], { baseUrl: 'https://api.coingecko.com/api/v3/' });
    await client.coinsList();
    expect(calls[0].headers['x-cg-demo-api-key']).toBe('test-key');
    expect(calls[0].url.searchParams.get('include_platform')).toBe('true');
  });

  it('caches by URL until the TTL runs out, and logs cache hits', async () => {
    const { client, calls, usage, advance } = harness([json({ solana: { usd: 180 } }), json({ solana: { usd: 181 } })]);
    expect(await client.simplePrices(['solana'])).toEqual({ solana: 180 });
    expect(await client.simplePrices(['solana'])).toEqual({ solana: 180 });
    expect(calls).toHaveLength(1);
    expect(usage.map((u) => u.cached)).toEqual([false, true]);
    advance(TTL.live + 1);
    expect(await client.simplePrices(['solana'])).toEqual({ solana: 181 });
    expect(calls).toHaveLength(2);
  });

  it('bypasses the cache for fresh live prices', async () => {
    const { client, calls } = harness([json({ solana: { usd: 1 } }), json({ solana: { usd: 2 } })]);
    await client.simplePrices(['solana'], true);
    expect(await client.simplePrices(['solana'], true)).toEqual({ solana: 2 });
    expect(calls).toHaveLength(2);
  });

  it('shares one request between concurrent callers', async () => {
    const { client, calls } = harness([json({ solana: { usd: 5 } })]);
    const [a, b] = await Promise.all([client.simplePrices(['solana']), client.simplePrices(['solana'])]);
    expect(a).toEqual(b);
    expect(calls).toHaveLength(1);
  });

  it('retries 429 after Retry-After and 5xx with backoff', async () => {
    const { client, calls, sleeps } = harness([
      json({ error: 'rate' }, 429, { 'retry-after': '3' }),
      json({}, 503),
      new Error('socket hang up'),
      json([{ id: 'solana' }]),
    ]);
    expect(await client.markets(['solana'])).toEqual([{ id: 'solana' }]);
    expect(calls).toHaveLength(4);
    expect(sleeps).toEqual([3000, 1000, 2000]);
  });

  it('gives up after the retries, and never retries a 4xx', async () => {
    const failing = harness([json({}, 500), json({}, 500), json({}, 500), json({}, 500)]);
    await expect(failing.client.marketChart('solana', 30)).rejects.toBeInstanceOf(CoinGeckoError);
    expect(failing.calls).toHaveLength(4);

    const notFound = harness([json({ error: 'coin not found' }, 404)]);
    await expect(notFound.client.marketChart('nope', 30)).rejects.toMatchObject({ status: 404 });
    expect(notFound.calls).toHaveLength(1);
  });

  it('keeps under the per-minute limit', async () => {
    const { client, sleeps } = harness([], { callsPerMinute: 2 });
    await client.marketChart('a', 30);
    await client.marketChart('b', 30);
    expect(sleeps).toEqual([]);
    await client.marketChart('c', 30);
    expect(sleeps).toEqual([30_000]);
  });

  it('batches token prices and drops missing or null ones', async () => {
    const mints = Array.from({ length: 60 }, (_, i) => `Mint${i}`);
    const { client, calls } = harness([
      json({ mint0: { usd: 1.5 }, Mint1: { usd: null } }),
      json({ Mint59: { usd: 2 } }),
    ]);
    const prices = await client.tokenPrices(mints);
    expect(calls).toHaveLength(2);
    expect(calls[0].url.searchParams.get('contract_addresses')?.split(',')).toHaveLength(50);
    expect(prices).toEqual({ Mint0: 1.5, Mint59: 2 });
  });

  it('logs the path template, not the id, for the usage table', async () => {
    const { client, usage } = harness([json({ data: [] })]);
    await client.tokenPools('So11111111111111111111111111111111111111112');
    expect(usage[0].endpoint).toBe('/onchain/networks/solana/tokens/{address}/pools');
  });

  it('turns OHLCV rows into candles, oldest first, in ms', async () => {
    const { client, calls } = harness([
      json({ data: { attributes: { ohlcv_list: [[1765211400, 2, 3, 1, 2.5, 10], [1765211100, 1, 2, 1, 2, 5]] } } }),
    ]);
    const candles = await client.poolMinuteCandles('Pool1', { before: 1765212000_000 });
    expect(calls[0].url.searchParams.get('before_timestamp')).toBe('1765212000');
    expect(calls[0].url.searchParams.get('aggregate')).toBe('5');
    expect(candles.map((c) => c.at)).toEqual([1765211100_000, 1765211400_000]);
    expect(candles[1]).toMatchObject({ open: 2, high: 3, low: 1, close: 2.5, volume: 10 });
  });
});
