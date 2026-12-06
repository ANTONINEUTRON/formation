import { rosterShape, SPORT_MODES } from '../../domain/sport.js';
import { MARKET_SHARES, TIERS } from '../config.js';
import { marketReturn, type PoolAsset } from './market.js';
import { formResult, formScore, rateAll, type RatingInput } from './ratings.js';
import { dailyReturns, percentile, sigma30, stdev, toRating } from './stats.js';
import { assignTiers, checkEligibility, type EligibilityInput, type TierInput } from './tiering.js';

describe('stats', () => {
  it('computes daily returns and a sample σ', () => {
    const r = dailyReturns([100, 110, 99, 0, 50]);
    expect(r).toHaveLength(2); // returns touching a zero close are skipped
    expect(r[0]).toBeCloseTo(0.1, 12);
    expect(r[1]).toBeCloseTo(-0.1, 12);
    expect(stdev([1, 2, 3, 4])).toBeCloseTo(1.2909944, 6);
    expect(stdev([5])).toBe(0);
  });

  it('uses only the last 30 returns for σ30', () => {
    const calm = Array.from({ length: 31 }, (_, i) => 100 + (i % 2));
    const wild = [10, 1000, 10, ...calm];
    expect(sigma30(wild)).toBeCloseTo(sigma30(calm), 12);
  });

  it('ranks ties in the middle and maps to 1–99', () => {
    expect(percentile([1, 2, 3, 4], 2.5)).toBe(0.5);
    expect(percentile([1, 1, 1, 1], 1)).toBe(0.5);
    expect(toRating(0)).toBe(1);
    expect(toRating(1)).toBe(99);
    expect(toRating(2)).toBe(99);
  });
});

describe('market', () => {
  it('has tier shares that sum to 1 and follow each sport’s shape', () => {
    for (const sport of SPORT_MODES) {
      const shares = MARKET_SHARES[sport];
      expect(TIERS.reduce((s, t) => s + shares[t], 0)).toBeCloseTo(1, 12);

      const shape = rosterShape(sport);
      const flex = shape.filter((p) => p.tier === null).length;
      for (const tier of TIERS) {
        const count = shape.filter((p) => p.tier === tier).length + flex / TIERS.length;
        expect(shares[tier]).toBeCloseTo(count / shape.length, 12);
      }
    }
  });

  it('averages within a tier and weights across tiers', () => {
    const pool: PoolAsset[] = [
      { id: 'b1', tier: 'blue_chip', p0: 100 },
      { id: 'b2', tier: 'blue_chip', p0: 100 },
      { id: 'm', tier: 'momentum', p0: 10 },
    ];
    const r = marketReturn(pool, { b1: 102, b2: 100, m: 11 }, { blue_chip: 0.5, balanced: 0.3, momentum: 0.2 });
    // Balanced is empty: weights rescale to 0.5/0.7 and 0.2/0.7.
    expect(r).toBeCloseTo((0.5 * 0.01 + 0.2 * 0.1) / 0.7, 12);
  });
});

describe('eligibility', () => {
  const good: EligibilityInput = {
    group: 'solana_utility',
    hasSolanaAddress: true,
    marketCapUsd: 900_000_000,
    volume24hUsd: 20_000_000,
    liquidityUsd: 5_000_000,
    historyDays: 400,
  };

  it('passes a healthy token', () => {
    expect(checkEligibility(good)).toEqual({ eligible: true, reasons: [] });
  });

  it('lists every failed rule', () => {
    const result = checkEligibility({
      ...good,
      hasSolanaAddress: false,
      volume24hUsd: 1000,
      liquidityUsd: 400_000,
      historyDays: 10,
    });
    expect(result.eligible).toBe(false);
    expect(result.reasons).toEqual(['no_solana_address', 'volume_24h', 'liquidity', 'history']);
  });

  it('judges an xStock on its underlying market cap and the lower liquidity bar', () => {
    const xstock = { ...good, group: 'xstock' as const, marketCapUsd: 3_000_000, underlyingMarketCapUsd: null, liquidityUsd: 300_000 };
    expect(checkEligibility(xstock).eligible).toBe(true);
    const wrapped = { ...good, group: 'crypto_major' as const, marketCapUsd: 3_000_000, underlyingMarketCapUsd: 1.2e12 };
    expect(checkEligibility(wrapped).eligible).toBe(true);
    expect(checkEligibility({ ...wrapped, underlyingMarketCapUsd: null }).reasons).toEqual(['market_cap']);
  });
});

describe('tiering', () => {
  const pool: TierInput[] = Array.from({ length: 10 }, (_, i) => ({
    id: `a${i}`,
    group: 'solana_utility',
    sigma30: 0.01 * (i + 1),
    marketCapUsd: 50e9,
  }));

  it('puts the most volatile 30% in Momentum and the calm, large ones in Blue chip', () => {
    const tiers = assignTiers(pool);
    expect(['a9', 'a8', 'a7'].map((id) => tiers.get(id))).toEqual(['momentum', 'momentum', 'momentum']);
    expect(['a0', 'a1', 'a2'].map((id) => tiers.get(id))).toEqual(['blue_chip', 'blue_chip', 'blue_chip']);
    expect(tiers.get('a5')).toBe('balanced');
  });

  it('needs size or an RWA for Blue chip, and lets an override win', () => {
    const small = pool.map((a) => ({ ...a, marketCapUsd: 1e9 }));
    small[1] = { ...small[1], group: 'rwa' };
    small[2] = { ...small[2], tierOverride: 'momentum' };
    const tiers = assignTiers(small);
    expect(tiers.get('a0')).toBe('balanced');
    expect(tiers.get('a1')).toBe('blue_chip');
    expect(tiers.get('a2')).toBe('momentum');
  });

  it('does not depend on input order', () => {
    const byId = (m: Map<string, string>) => [...m].sort(([a], [b]) => a.localeCompare(b));
    expect(byId(assignTiers([...pool].reverse()))).toEqual(byId(assignTiers(pool)));
  });
});

describe('ratings', () => {
  it('scores form W/D/L against a quarter σ band', () => {
    expect(formResult(0.006, 0.02)).toBe('W');
    expect(formResult(0.004, 0.02)).toBe('D');
    expect(formResult(-0.006, 0.02)).toBe('L');
    expect(formScore(['W', 'W', 'W', 'W', 'W'])).toBe(99);
    expect(formScore(['L', 'L', 'L', 'L', 'L'])).toBe(1);
  });

  it('rates the pool relatively and stays within 1–99', () => {
    const pool: RatingInput[] = Array.from({ length: 6 }, (_, i) => ({
      id: `a${i}`,
      tier: i < 2 ? 'blue_chip' : i < 4 ? 'balanced' : 'momentum',
      return7d: (i - 3) / 100,
      volume24hUsd: 1e6 * (i + 1),
      avgVolume7dUsd: 1e6,
      sigma30: 0.01 * (i + 1),
      lastFiveExcess: [0.01, -0.01, 0, 0.02, 0.01],
    }));
    const ratings = rateAll(pool);
    const calm = ratings.get('a0')!;
    const wild = ratings.get('a5')!;
    expect(calm.def).toBeGreaterThan(wild.def);
    expect(wild.pac).toBeGreaterThan(calm.pac);
    expect(wild.sho).toBeGreaterThan(calm.sho);
    for (const r of ratings.values()) {
      for (const v of [r.pac, r.sho, r.def, r.form, r.ovr]) {
        expect(v).toBeGreaterThanOrEqual(1);
        expect(v).toBeLessThanOrEqual(99);
      }
      expect(r.formString).toMatch(/^[WDL]{5}$/);
    }
  });
});

describe('memecoins', () => {
  const base = { hasSolanaAddress: true, volume24hUsd: 10_000_000, liquidityUsd: 5_000_000, historyDays: 30 };

  it('need an established market cap, volume and liquidity', () => {
    expect(checkEligibility({ ...base, group: 'meme', marketCapUsd: 2_000_000_000 }).eligible).toBe(true);
    expect(checkEligibility({ ...base, group: 'meme', marketCapUsd: 100_000_000 }).reasons).toEqual(['market_cap']);
    expect(checkEligibility({ ...base, group: 'solana_utility', marketCapUsd: 100_000_000 }).eligible).toBe(true);
    expect(
      checkEligibility({ ...base, group: 'meme', marketCapUsd: 2_000_000_000, volume24hUsd: 1_000_000, liquidityUsd: 1_000_000 }).reasons,
    ).toEqual(['volume_24h', 'liquidity']);
  });

  it('always play Momentum and take no place in the ranking', () => {
    const calm = (id: string, sigma30: number) => ({ id, group: 'solana_utility' as const, sigma30, marketCapUsd: 1e9 });
    const pool = [calm('a', 0.01), calm('b', 0.02), calm('c', 0.03), { id: 'bonk', group: 'meme' as const, sigma30: 0.005, marketCapUsd: 2e9 }];
    const tiers = assignTiers(pool);
    expect(tiers.get('bonk')).toBe('momentum');
    expect(tiers.get('c')).toBe('momentum');
  });
});
