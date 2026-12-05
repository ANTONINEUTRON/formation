import type { StockIssuer } from '../core/db-types.js';

export interface HoldingRow {
  mint: string;
  symbol: string;
  issuer: StockIssuer;
  valueUsd: number;
}

export interface WalletPortfolio {
  wallet: string;
  holdings: HoldingRow[];
}

export interface Candidate {
  wallet: string;
  holdings: HoldingRow[];
  totalUsd: number;
}

export interface Filters {
  minUsd: number;
  maxUsd: number;
  minStocks: number;
  maxStocks: number;
  minHoldingUsd: number;
  /**
   * How much of their basket two wallets may share before one is dropped.
   *
   * Airdrop campaigns hand the same handful of stocks to hundreds of wallets,
   * so without this the ladder fills with thirty copies of one portfolio.
   */
  maxOverlap: number;
}

/**
 * Keeps the portfolios worth showing as a manager: a little of both issuers,
 * between [Filters.minStocks] and [Filters.maxStocks] stocks that are each
 * worth carrying (the app hides anything under `MIN_HOLDING_USD`), a total
 * inside the retail band, and no near-duplicate of a wallet already kept.
 *
 * Ordered by size, so the first rows are the richest squads, and stable: same
 * input, same order.
 */
export function pickSeedWallets(wallets: WalletPortfolio[], filters: Filters): Candidate[] {
  const seen = new Set<string>();
  const eligible: Candidate[] = [];

  for (const { wallet, holdings } of wallets) {
    if (seen.has(wallet)) continue;
    seen.add(wallet);

    const counted = holdings
      .filter((h) => h.valueUsd >= filters.minHoldingUsd - 1e-6)
      .sort((a, b) => b.valueUsd - a.valueUsd);
    if (counted.length < filters.minStocks || counted.length > filters.maxStocks) continue;
    if (!counted.some((h) => h.issuer === 'backpack')) continue;
    if (!counted.some((h) => h.issuer === 'xstocks')) continue;

    const totalUsd = counted.reduce((sum, h) => sum + h.valueUsd, 0);
    if (totalUsd < filters.minUsd || totalUsd > filters.maxUsd) continue;

    eligible.push({ wallet, holdings: counted, totalUsd });
  }

  eligible.sort(
    (a, b) =>
      b.totalUsd - a.totalUsd ||
      a.holdings.length - b.holdings.length ||
      a.wallet.localeCompare(b.wallet),
  );

  const kept: Candidate[] = [];
  for (const candidate of eligible) {
    if (kept.some((other) => overlap(other, candidate) >= filters.maxOverlap)) continue;
    kept.push(candidate);
  }
  return kept;
}

/** Share of the two baskets' combined stocks that they have in common. */
function overlap(a: Candidate, b: Candidate): number {
  const mints = new Set(a.holdings.map((h) => h.mint));
  const shared = b.holdings.filter((h) => mints.has(h.mint)).length;
  return shared / (a.holdings.length + b.holdings.length - shared);
}
