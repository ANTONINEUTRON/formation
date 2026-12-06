import { MARKET_SHARES, PLAY } from '../config.js';
import {
  chanceQuality,
  freshSubs,
  marketMove,
  pickSquad,
  planTeam,
  playStars,
  ROLES,
  shooterFor,
  simulate,
  substitute,
  subBlocked,
  swapBeforeKickoff,
  XI,
  type PlayAsset,
} from './moments.js';

function asset(symbol: string, tier: PlayAsset['tier'], change: number, extra: Partial<PlayAsset> = {}): PlayAsset {
  return { mint: `${symbol}-mint`, symbol, group: 'solana_utility', tier, sigma30: 0.04, pac: 50, sho: 50, def: 50, ovr: 50, change, ...extra };
}

const POOL: PlayAsset[] = [
  asset('MCDx', 'blue_chip', 0.2, { group: 'xstock' }),
  asset('USDY', 'blue_chip', 0.01, { group: 'rwa', def: 90 }),
  asset('SOL', 'balanced', 3),
  asset('AAPLx', 'balanced', -0.5, { group: 'xstock' }),
  asset('JUP', 'momentum', 6, { sho: 80 }),
  asset('NVDAx', 'momentum', -2, { group: 'xstock' }),
  asset('DRIFT', 'momentum', 1),
  asset('BONK', 'momentum', 12, { group: 'meme' }),
  asset('WIF', 'momentum', 9, { group: 'meme' }),
  asset('POPCAT', 'momentum', 7, { group: 'meme' }),
  asset('PENGU', 'momentum', 5, { group: 'meme' }),
];
const held = (...pairs: [string, number][]) => pairs.map(([s, usd]) => ({ mint: `${s}-mint`, usd }));
const symbols = (players: { symbol: string }[]) => players.map((p) => p.symbol);

describe('marketMove', () => {
  it('averages within tiers, weights by the sport’s shares, and leaves memecoins out', () => {
    const m = marketMove(POOL, MARKET_SHARES.basketball);
    const expected = 0.2 * ((0.2 + 0.01) / 2) + 0.4 * ((3 - 0.5) / 2) + 0.4 * ((6 - 2 + 1) / 3);
    expect(m).toBeCloseTo(expected / 100, 12);
  });
});

describe('pickSquad', () => {
  it('fields eleven in 4-4-2, right tiers first, then fillers, and captains the biggest holding', () => {
    const { xi, bench } = pickSquad(POOL, held(['SOL', 500], ['JUP', 900], ['MCDx', 50], ['AAPLx', 20]), 0);
    expect(xi).toHaveLength(XI);
    expect(ROLES).toEqual(['GK', 'DEF', 'DEF', 'DEF', 'DEF', 'MID', 'MID', 'MID', 'MID', 'FWD', 'FWD']);
    expect(symbols(xi)).toEqual(['MCDx', 'MKT', 'MKT', 'MKT', 'MKT', 'SOL', 'AAPLx', 'MKT', 'MKT', 'JUP', 'MKT']);
    expect(xi.filter((p) => p.captain).map((p) => p.symbol)).toEqual(['JUP']);
    expect(bench).toEqual([]);
  });

  it('plays a held asset out of position before using a filler, and benches the rest', () => {
    const many = held(...POOL.filter((a) => a.group !== 'meme').map((a, i): [string, number] => [a.symbol, 100 + i]));
    const { xi } = pickSquad(POOL, held(['JUP', 900], ['NVDAx', 100], ['DRIFT', 50]), 0);
    expect(symbols(xi.filter((p) => p.mint))).toEqual(['DRIFT', 'JUP', 'NVDAx']);
    expect(xi[0].symbol).toBe('DRIFT');
    expect(pickSquad(POOL, many, 0).xi.filter((p) => p.mint).length).toBe(7);
  });

  it('starts at most two memecoins, only up front, and names at most three in the squad', () => {
    const { xi, bench } = pickSquad(POOL, held(['BONK', 900], ['WIF', 800], ['POPCAT', 700], ['PENGU', 600], ['SOL', 10]), 0);
    const memeSlots = xi.map((p, i) => (p.meme ? ROLES[i] : null)).filter(Boolean);
    expect(memeSlots).toEqual(['FWD', 'FWD']);
    expect(symbols(bench)).toEqual(['POPCAT']);
    expect([...xi, ...bench].some((p) => p.symbol === 'PENGU')).toBe(false);
  });

  it('ignores holdings that are not in the pool', () => {
    const { xi } = pickSquad(POOL, [{ mint: 'SCAM-mint', usd: 10_000 }], 0.01);
    expect(xi.every((p) => p.symbol === 'MKT' && p.e === 0 && !p.captain)).toBe(true);
  });
});

describe('chances', () => {
  const market = 0.01;
  const thr = 0.002;
  const winners = pickSquad(POOL, held(['JUP', 900], ['SOL', 500], ['MCDx', 50], ['USDY', 40]), market);
  const losers = pickSquad(POOL, held(['NVDAx', 900], ['AAPLx', 500], ['USDY', 50]), market);

  it('gives a team that beat the market more chances', () => {
    const good = planTeam(winners.xi, thr);
    const bad = planTeam(losers.xi, thr);
    expect(good.e).toBeGreaterThan(0);
    expect(bad.e).toBeLessThan(0);
    expect(good.chances.length).toBeGreaterThan(bad.chances.length);
  });

  it('keeps chances in bounds, in minute order, mostly for forwards, and repeatable', () => {
    for (const { xi } of [winners, losers]) {
      const plan = planTeam(xi, thr, 'seed');
      expect(plan.chances.length).toBeGreaterThanOrEqual(PLAY.minChances);
      expect(plan.chances.length).toBeLessThanOrEqual(PLAY.maxChances);
      const minutes = plan.chances.map((c) => c.minute);
      expect(minutes).toEqual([...minutes].sort((a, b) => a - b));
      expect(minutes.every((m) => m >= 1 && m <= 90)).toBe(true);
      expect(planTeam(xi, thr, 'seed')).toEqual(plan);
    }
    const lines = Array.from({ length: 40 }, (_, i) => planTeam(winners.xi, thr, `s${i}`).chances.map((c) => c.line)).flat();
    expect(lines.filter((l) => l === 'FWD').length).toBeGreaterThan(lines.filter((l) => l === 'DEF').length);
  });

  it('gives the chance to the best player in the line, penalising out of position', () => {
    expect(winners.xi[shooterFor(winners.xi, 'FWD', thr)].symbol).toBe('JUP');
    const sol = winners.xi.find((p) => p.symbol === 'SOL')!;
    expect(chanceQuality(sol, 'GK', thr)).toBeCloseTo(chanceQuality(sol, 'MID', thr) - PLAY.outOfPosition, 6);
  });

  it('lets a strong keeper keep the score down in simulations', () => {
    const a = { xi: winners.xi, plan: planTeam(winners.xi, thr, 'a') };
    const b = { xi: losers.xi, plan: planTeam(losers.xi, thr, 'b') };
    const [ga] = simulate(a, b);
    const weakKeeper = { ...b, xi: b.xi.map((p, i) => (i === 0 ? { ...p, def: 10 } : p)) };
    expect(simulate(a, weakKeeper)[0]).toBeGreaterThanOrEqual(ga);
  });
});

describe('substitutions', () => {
  // Twenty assets: a full XI, a full bench, and two memecoins in the squad.
  const extra = Array.from({ length: 13 }, (_, i) => asset(`X${i}`, (['blue_chip', 'balanced', 'momentum'] as const)[i % 3], i - 6));
  const big = [...POOL, ...extra];
  const squad = pickSquad(big, held(...big.map((a, i): [string, number] => [a.symbol, 2000 - i * 10])), 0);

  it('names a full bench of seven', () => {
    expect(squad.xi.every((p) => p.mint)).toBe(true);
    expect(squad.bench).toHaveLength(PLAY.bench);
  });
  const window = { halfTime: false, windowOpen: false };

  it('swaps a bench player on and the starter off, who cannot come back', () => {
    const fwd = ROLES.indexOf('FWD') + 1;
    const benchI = squad.bench.findIndex((p) => !p.meme);
    const out = squad.xi[fwd];
    const { squad: next, state } = substitute(squad, freshSubs(), fwd, benchI, window);
    expect(next.xi[fwd].id).toBe(squad.bench[benchI].id);
    expect(state).toEqual({ used: 1, windows: 1, off: [out.id] });
    expect(next.bench[benchI].id).toBe(out.id);
    expect(subBlocked(next, state, fwd, benchI, window)).toMatch(/already come off/);
  });

  it('limits substitutions to five and stoppages to three, with half-time free', () => {
    const state = { used: 2, windows: 3, off: [] };
    expect(subBlocked(squad, state, 10, 0, window)).toMatch(/stoppages/);
    expect(subBlocked(squad, state, 10, 0, { halfTime: true, windowOpen: false })).toBeNull();
    expect(subBlocked(squad, { used: 5, windows: 0, off: [] }, 10, 0, window)).toMatch(/5 substitutions/);
  });

  it('keeps memecoins up front and at most two on the pitch', () => {
    const memeI = squad.bench.findIndex((p) => p.meme);
    expect(memeI).toBeGreaterThanOrEqual(0);
    expect(subBlocked(squad, freshSubs(), 0, memeI, window)).toMatch(/up front/);
    // Bigger holdings start up front; memecoins wait on the bench (three named at most).
    expect(squad.bench.filter((p) => p.meme)).toHaveLength(PLAY.memeSquadMax);
    expect(subBlocked(squad, freshSubs(), 9, memeI, window)).toBeNull();
    expect(subBlocked(squad, freshSubs(), 5, memeI, window)).toMatch(/up front/);
    expect(() => swapBeforeKickoff(squad, 0, memeI)).toThrow(/up front/);
  });

  it('moves the armband when the captain is dropped before kick-off', () => {
    const capSlot = squad.xi.findIndex((p) => p.captain);
    const benchI = squad.bench.findIndex((p) => !p.meme);
    const next = swapBeforeKickoff(squad, capSlot, benchI);
    expect(next.xi.filter((p) => p.captain)).toHaveLength(1);
    expect(next.bench.some((p) => p.captain)).toBe(false);
  });

  it('rates results with stars', () => {
    expect(playStars(3, 1)).toBe(3);
    expect(playStars(2, 1)).toBe(2);
    expect(playStars(1, 1)).toBe(1);
    expect(playStars(0, 2)).toBe(0);
  });
});
