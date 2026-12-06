/**
 * Matchday asset allowlist (spec §3.1). No memecoins, no pure stablecoins.
 *
 * CoinGecko ids are resolved from the mint by the daily refresh
 * (coins/list?include_platform=true); a mint CoinGecko does not know fails
 * eligibility with no_solana_address. underlyingCoingeckoId gives a wrapped
 * asset the market cap and history of what it tracks. An entry without a mint
 * tags an existing catalogue row by symbol (GLDx). xStocks already in the
 * catalogue join the pool as group xstock without being listed here.
 *
 * DECISION: a typed module rather than JSON, so nest build needs no asset copy.
 */
import type { AssetGroup, Tier } from './config.js';

export interface SeedAsset {
  symbol: string;
  name?: string;
  mint?: string;
  decimals?: number;
  group: AssetGroup;
  underlyingCoingeckoId?: string;
  tierOverride?: Tier;
}

export const SEED_ASSETS: readonly SeedAsset[] = [
  { symbol: 'SOL', name: 'Solana', mint: 'So11111111111111111111111111111111111111112', decimals: 9, group: 'crypto_major', underlyingCoingeckoId: 'solana' },
  { symbol: 'cbBTC', name: 'Bitcoin (Coinbase Wrapped)', mint: 'cbbtcf3aa214zXHbiAZQwf4122FBYbraNdFqgw4iMij', decimals: 8, group: 'crypto_major', underlyingCoingeckoId: 'bitcoin' },
  { symbol: 'WETH', name: 'Ether (Wormhole)', mint: '7vfCXTUXx5WJV5JADk17DUJ4ksgau7utNKj4b963voxs', decimals: 8, group: 'crypto_major', underlyingCoingeckoId: 'ethereum' },
  { symbol: 'JUP', name: 'Jupiter', mint: 'JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN', decimals: 6, group: 'solana_utility' },
  { symbol: 'JTO', name: 'Jito', mint: 'jtojtomepa8beP8AuQc6eXt5FriJwfFMwQx2v2f9mCL', decimals: 9, group: 'solana_utility' },
  { symbol: 'PYTH', name: 'Pyth Network', mint: 'HZ1JovNiVvGrGNiiYvEozEVgZ58xaU3RKwX8eACQBCt3', decimals: 6, group: 'solana_utility' },
  { symbol: 'RAY', name: 'Raydium', mint: '4k3Dyjzvzp8eMZWUXbBCjEvwSkkk59S5iCNLY3QrkX6R', decimals: 6, group: 'solana_utility' },
  { symbol: 'RENDER', name: 'Render', mint: 'rndrizKT3MK1iimdxRdWabcF7Zg7AR5T4nud4EkHBof', decimals: 8, group: 'solana_utility' },
  { symbol: 'HNT', name: 'Helium', mint: 'hntyVP6YFm1Hg25TN9WGLqM12b8TQmcknKrdu1oxWux', decimals: 8, group: 'solana_utility' },
  { symbol: 'W', name: 'Wormhole', mint: '85VBFQZC9TZkfaptBWjvUw7YbZjy52A6mjtPGjstQAmQ', decimals: 6, group: 'solana_utility' },
  { symbol: 'ORCA', name: 'Orca', mint: 'orcaEKTdK7LKz57vaAYr9QeNsVEPfiu6QeMU1kektZE', decimals: 6, group: 'solana_utility' },
  { symbol: 'KMNO', name: 'Kamino', mint: 'KMNo3nJsBXfcpJTVhZcXLW7RmTwTt4GVFE7suUBo9sS', decimals: 6, group: 'solana_utility' },
  { symbol: 'DRIFT', name: 'Drift', mint: 'DriFtupJYLTosbwoN8koMbEYSx54aFAVLddWsbksjwg7', decimals: 6, group: 'solana_utility' },
  { symbol: 'USDY', name: 'Ondo US Dollar Yield (T-bills)', mint: 'A1KLoBrKBde8Ty9qtNQUtq3C2ortoC3u7twggz7sEto6', decimals: 6, group: 'rwa', tierOverride: 'blue_chip' },
  { symbol: 'GLDx', group: 'rwa' },
];
