/**
 * Finds real wallets worth seeding the ladder with: people who already hold a
 * little xStocks *and* a little Backpack Securities stock, on chain.
 *
 *   npm run holders:find                                  # default band, prints 13
 *   npm run holders:find -- --max-usd 500 --limit 20
 *   npm run holders:find -- --db SUPABASE_DATABASE_URL     # the catalogue to trust
 *   npm run holders:find -- --active-days 0 --out all.json
 *
 * Read-only: it never writes to the database. The picks are pasted into a
 * migration, so the addresses stay traceable to this script the way
 * `scripts/seed-xstock-holders.sql` records where its wallets came from.
 *
 * Why the strange order of operations: paging a popular mint is expensive
 * (AAPLx has more than 30,000 token accounts), while a Backpack mint ranges
 * from a few hundred accounts to a few thousand, so the search starts from
 * Backpack holders and then reads each candidate's whole portfolio once.
 *
 * By default it looks only at holders of the names the app curates
 * (`XSTOCKS_SEED`). The long tail of tokenized tickers is mostly airdrop
 * collateral: wallets holding $1 of every one of them, which make a leaderboard
 * look farmed rather than played.
 *
 * Everything the app can show is fair game: mints come from the `xstocks` table
 * plus Backpack's own asset list, and are kept only when Jupiter prices them,
 * which is the same rule the catalogue uses. Amounts are valued with the same
 * Jupiter endpoint the scoring tick uses.
 */
import { PublicKey } from '@solana/web3.js';
import { createDb } from '../core/db.js';
import { loadConfig } from '../core/config.js';
import type { StockIssuer } from '../core/db-types.js';
import { pickSeedWallets } from '../domain/seed-candidates.js';
import type { Candidate, HoldingRow, WalletPortfolio } from '../domain/seed-candidates.js';
import { XSTOCKS_SEED } from '../xstocks/xstocks.seed.js';
import { writeFileSync } from 'node:fs';

try {
  process.loadEnvFile();
} catch {
  // No .env file; use the real environment.
}

// ── arguments ───────────────────────────────────────────────────────────────

const argv = process.argv.slice(2);
const flag = (name: string, fallback: number): number => {
  const at = argv.indexOf(`--${name}`);
  if (at === -1) return fallback;
  const value = Number(argv[at + 1]);
  return Number.isFinite(value) ? value : fallback;
};
const text = (name: string, fallback: string): string => {
  const at = argv.indexOf(`--${name}`);
  return at === -1 || argv[at + 1] === undefined ? fallback : argv[at + 1];
};
const enabled = (name: string): boolean => !argv.includes(`--no-${name}`);

const OPTIONS = {
  minUsd: flag('min-usd', 15),
  maxUsd: flag('max-usd', 400),
  minStocks: flag('min-stocks', 2),
  /** More stocks than this in one wallet reads as an airdrop farm, not a manager. */
  maxStocks: flag('max-stocks', 12),
  /** A position smaller than this is a sprinkle, even though the app would show it. */
  minPositionUsd: flag('min-position-usd', 3),
  /** Wallets whose last transaction is older than this are skipped. 0 turns it off. */
  activeDays: flag('active-days', 90),
  /** How many Backpack mints to page for holders. */
  backpackMints: flag('backpack-mints', 30),
  /** How many of those holders get a full portfolio read. */
  maxOwners: flag('max-owners', 2500),
  /** How many finalists to print. */
  limit: flag('limit', 13),
  /** Restrict Backpack holders to the stocks the app curates (XSTOCKS_SEED). */
  curated: enabled('curated'),
  /** How much of a basket two picks may share. */
  maxOverlap: flag('overlap', 0.6),
  out: text('out', 'holders-candidates.json'),
};

const config = loadConfig(process.env);
const MIN_HOLDING_USD = config.minHoldingUsd;
const PRICE_BATCH = 50;
const DAS_PAGE = 1000;
const CONCURRENCY = 6;

// ── rpc ─────────────────────────────────────────────────────────────────────

interface TokenAccount {
  address: string;
  mint: string;
  owner: string;
  amount: number;
}

/** JSON-RPC with backoff, because a one-off run pages thousands of times. */
async function rpc<T>(method: string, params: unknown): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    let res: Response;
    try {
      res = await fetch(config.rpcUrl, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
      });
    } catch (e) {
      if (attempt >= 4) throw e;
      await sleep(500 * attempt);
      continue;
    }
    if (res.status === 429 && attempt < 6) {
      await sleep(1000 * attempt);
      continue;
    }
    const body = (await res.json()) as { result?: T; error?: { message?: string } };
    if (body.error) {
      if (attempt >= 4) throw new Error(`${method}: ${body.error.message ?? 'failed'}`);
      await sleep(500 * attempt);
      continue;
    }
    if (body.result === undefined) throw new Error(`${method}: empty response`);
    return body.result;
  }
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Helius' DAS read of token accounts, by mint or by owner, page by page. */
async function tokenAccounts(query: { mint?: string; owner?: string }): Promise<TokenAccount[]> {
  const accounts: TokenAccount[] = [];
  for (let page = 1; page <= 100; page++) {
    let rows: TokenAccount[];
    try {
      const result = await rpc<{ token_accounts?: TokenAccount[] }>('getTokenAccounts', {
        ...query,
        page,
        limit: DAS_PAGE,
      });
      rows = result.token_accounts ?? [];
    } catch (e) {
      // DAS indexes per mint and occasionally answers "internal error" for one
      // wallet in a run of thousands. Skipping it costs one candidate.
      console.warn(`  ! ${JSON.stringify(query)}: ${String(e)}`);
      break;
    }
    accounts.push(...rows);
    if (rows.length < DAS_PAGE) break;
  }
  return accounts;
}

/** Unix seconds of the wallet's most recent transaction, or null if it has none. */
async function lastActivity(wallet: string): Promise<number | null> {
  const [latest] = await rpc<{ blockTime?: number | null }[]>('getSignaturesForAddress', [
    wallet,
    { limit: 1 },
  ]);
  return latest?.blockTime ?? null;
}

// ── prices ──────────────────────────────────────────────────────────────────

async function jupiterPrices(mints: string[]): Promise<Map<string, number>> {
  const prices = new Map<string, number>();
  for (let i = 0; i < mints.length; i += PRICE_BATCH) {
    const batch = mints.slice(i, i + PRICE_BATCH);
    if (i > 0) await sleep(300);
    const body = await jupiterPriceBatch(batch);
    for (const mint of batch) {
      const price = body[mint]?.usdPrice;
      if (typeof price === 'number' && price > 0) prices.set(mint, price);
    }
  }
  return prices;
}

/** One price request, retried: the price API throttles a burst of batches. */
async function jupiterPriceBatch(
  batch: string[],
  attempt = 1,
): Promise<Record<string, { usdPrice?: number } | null>> {
  const res = await fetch(`${config.jupiterApiUrl}/price/v3?ids=${batch.join(',')}`, {
    headers: config.jupiterHeaders,
  });
  if (res.status === 429 && attempt < 5) {
    await sleep(1500 * attempt);
    return jupiterPriceBatch(batch, attempt + 1);
  }
  if (!res.ok) {
    console.warn(`Jupiter price batch failed: ${res.status}`);
    return {};
  }
  return (await res.json()) as Record<string, { usdPrice?: number } | null>;
}

// ── catalogue ───────────────────────────────────────────────────────────────

interface Stock {
  mint: string;
  symbol: string;
  decimals: number;
  issuer: StockIssuer;
}

interface BackpackAsset {
  symbol?: string;
  displayName?: string;
  tokens?: { blockchain?: string; contractAddress?: string; nativeDecimals?: number }[];
}

/**
 * Backpack Securities' listed stocks: every `.US` asset with a Solana mint.
 *
 * Read straight from Backpack rather than the database, because the issuer
 * column only exists after migration 027 and a seeded catalogue can lag the
 * live listing.
 */
async function backpackStocks(): Promise<Stock[]> {
  const base = config.backpackApiUrl.replace(/\/$/, '');
  if (!base) return [];
  const res = await fetch(`${base}/api/v1/assets`);
  if (!res.ok) throw new Error(`Backpack assets failed: ${res.status}`);
  const body = (await res.json()) as unknown;
  if (!Array.isArray(body)) throw new Error('Backpack assets did not return a list');

  const byMint = new Map<string, Stock>();
  for (const asset of body as BackpackAsset[]) {
    if (typeof asset.symbol !== 'string' || !asset.symbol.endsWith('.US')) continue;
    const token = asset.tokens?.find(
      (t) =>
        t.blockchain === 'Solana' &&
        typeof t.contractAddress === 'string' &&
        t.contractAddress.length > 30 &&
        Number.isInteger(t.nativeDecimals),
    );
    if (!token?.contractAddress || token.nativeDecimals === undefined) continue;
    if (byMint.has(token.contractAddress)) continue;
    byMint.set(token.contractAddress, {
      mint: token.contractAddress,
      symbol: asset.symbol.slice(0, -'.US'.length),
      decimals: token.nativeDecimals,
      issuer: 'backpack',
    });
  }
  return [...byMint.values()];
}

// ── run ─────────────────────────────────────────────────────────────────────

async function main(): Promise<void> {
  const dbVar = text('db', 'DATABASE_URL');
  const url = process.env[dbVar];
  if (!url) {
    console.error(`${dbVar} is required (it provides the xStocks catalogue and current users)`);
    process.exit(1);
  }

  const db = createDb(url);
  let listed: { mint: string; symbol: string; decimals: number }[];
  let known: Set<string>;
  try {
    listed = await db.selectFrom('xstocks').select(['mint', 'symbol', 'decimals']).execute();
    const users = await db.selectFrom('users').select('wallet_address').execute();
    known = new Set(users.flatMap((u) => (u.wallet_address ? [u.wallet_address] : [])));
  } finally {
    await db.destroy();
  }

  const backpack = await backpackStocks();
  const backpackMints = new Set(backpack.map((s) => s.mint));

  // Any database row that Backpack also lists is its stock, not an xStock.
  const xstocks: Stock[] = listed
    .filter((row) => !backpackMints.has(row.mint))
    .map((row) => ({ ...row, issuer: 'xstocks' as const }));

  const prices = await jupiterPrices([...xstocks, ...backpack].map((s) => s.mint));
  const priced = (s: Stock) => prices.has(s.mint);
  const universe = new Map<string, Stock & { priceUsd: number }>();
  for (const stock of [...xstocks, ...backpack]) {
    const price = prices.get(stock.mint);
    if (price !== undefined) universe.set(stock.mint, { ...stock, priceUsd: price });
  }

  console.log(
    `${universe.size} priced stocks: ${xstocks.filter(priced).length} xStocks, ` +
      `${backpack.filter(priced).length} Backpack. ${known.size} wallets already have an account.`,
  );

  // Holders of the names the app actually curates: a wallet holding AAPL is a
  // stock investor, a wallet holding $1 of every long tail ticker is farming.
  const curated = new Set(XSTOCKS_SEED.map((s) => s.symbol.replace(/x$/, '')));
  const mainstream = backpack.filter((s) => !OPTIONS.curated || curated.has(s.symbol));
  console.log(
    `${mainstream.length} Backpack stocks match the curated league ` +
      `(${OPTIONS.curated ? 'pass --no-curated to widen' : 'curated filter off'})`,
  );

  // 1. Who holds a Backpack stock of a size that counts, and how much of it.
  const seenOnBackpack = new Map<string, { stocks: number; usd: number }>();
  const mintList = mainstream
    .filter(priced)
    .sort((a, b) => a.symbol.localeCompare(b.symbol))
    .slice(0, OPTIONS.backpackMints);

  for (const [index, stock] of mintList.entries()) {
    const price = prices.get(stock.mint) ?? 0;
    const accounts = await tokenAccounts({ mint: stock.mint });
    for (const account of accounts) {
      const valueUsd = (account.amount / 10 ** stock.decimals) * price;
      if (valueUsd < MIN_HOLDING_USD - 1e-6) continue;
      const entry = seenOnBackpack.get(account.owner) ?? { stocks: 0, usd: 0 };
      entry.stocks += 1;
      entry.usd += valueUsd;
      seenOnBackpack.set(account.owner, entry);
    }
    console.log(
      `  [${index + 1}/${mintList.length}] ${stock.symbol}: ${accounts.length} accounts, ` +
        `${seenOnBackpack.size} wallets so far`,
    );
  }

  // 2. The most promising of them get a full portfolio read: the size of the
  // Backpack position, not how many tickers, because a $1 holder of everything
  // is a farm wallet and a $60 holder of one stock is a person.
  const candidates = [...seenOnBackpack.entries()]
    .filter(([wallet]) => !known.has(wallet))
    .sort((a, b) => b[1].usd - a[1].usd || b[1].stocks - a[1].stocks || a[0].localeCompare(b[0]))
    .slice(0, OPTIONS.maxOwners);
  console.log(`${candidates.length} wallets to read in full`);

  const portfolios: WalletPortfolio[] = [];
  await pool(candidates, CONCURRENCY, async ([wallet]) => {
    if (!isOnCurve(wallet)) return;
    const accounts = await tokenAccounts({ owner: wallet });
    const holdings: HoldingRow[] = [];
    for (const account of accounts) {
      const stock = universe.get(account.mint);
      if (!stock) continue;
      holdings.push({
        mint: stock.mint,
        symbol: stock.symbol,
        issuer: stock.issuer,
        valueUsd: (account.amount / 10 ** stock.decimals) * stock.priceUsd,
      });
    }
    portfolios.push({ wallet, holdings });
  });

  // 3. Filters, then a liveness check on what survives.
  const inBand = pickSeedWallets(portfolios, {
    minUsd: OPTIONS.minUsd,
    maxUsd: OPTIONS.maxUsd,
    minStocks: OPTIONS.minStocks,
    maxStocks: OPTIONS.maxStocks,
    minHoldingUsd: Math.max(MIN_HOLDING_USD, OPTIONS.minPositionUsd),
    maxOverlap: OPTIONS.maxOverlap,
  });
  console.log(
    `${inBand.length} portfolios hold both issuers, ${OPTIONS.minStocks}-${OPTIONS.maxStocks} stocks ` +
      `inside the $${OPTIONS.minUsd}-$${OPTIONS.maxUsd} band`,
  );

  const cutoff = OPTIONS.activeDays > 0 ? Date.now() / 1000 - OPTIONS.activeDays * 86_400 : 0;
  const finalists: Candidate[] = [];
  await pool(inBand, CONCURRENCY, async (candidate) => {
    if (cutoff > 0) {
      try {
        const last = await lastActivity(candidate.wallet);
        if (last === null || last < cutoff) return;
      } catch {
        return;
      }
    }
    finalists.push(candidate);
  });
  finalists.sort(
    (a, b) =>
      b.holdings.length - a.holdings.length ||
      b.totalUsd - a.totalUsd ||
      a.wallet.localeCompare(b.wallet),
  );

  const shortlist = finalists.slice(0, OPTIONS.limit);
  printTable(shortlist);
  writeFileSync(OPTIONS.out, `${JSON.stringify(finalists, null, 2)}\n`);
  console.log(`\n${finalists.length} finalists written to ${OPTIONS.out}`);
  console.log(
    'Paste the picks into the next migration (see migrations/029_retail_seed_holders.sql), ' +
      'with a handle and a one-line bio each.',
  );
}

function isOnCurve(wallet: string): boolean {
  try {
    return PublicKey.isOnCurve(new PublicKey(wallet).toBytes());
  } catch {
    return false;
  }
}

/** Runs [work] over [items] with at most [width] in flight. */
async function pool<T>(items: T[], width: number, work: (item: T) => Promise<void>): Promise<void> {
  let next = 0;
  const workers = Array.from({ length: Math.min(width, items.length) }, async () => {
    for (;;) {
      const index = next++;
      if (index >= items.length) return;
      await work(items[index]!);
    }
  });
  await Promise.all(workers);
}

function printTable(candidates: Candidate[]): void {
  if (candidates.length === 0) {
    console.log('\nNo wallet fits. Try a wider band: --min-usd 1 --max-usd 1000.');
    return;
  }
  console.log('\n #  wallet                                        stocks  total   x  b  holdings');
  candidates.forEach((c, i) => {
    const x = c.holdings.filter((h) => h.issuer === 'xstocks').length;
    const b = c.holdings.filter((h) => h.issuer === 'backpack').length;
    const symbols = c.holdings
      .slice(0, 5)
      .map((h) => h.symbol)
      .join(' ');
    console.log(
      `${String(i + 1).padStart(2)}  ${c.wallet.padEnd(44)}  ${String(c.holdings.length).padStart(4)}  ` +
        `${c.totalUsd.toFixed(2).padStart(7)}  ${String(x).padStart(2)} ${String(b).padStart(2)}  ${symbols}`,
    );
  });
}

await main();
