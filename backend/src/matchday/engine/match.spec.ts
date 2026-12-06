import { SPORT_SCORING } from '../config.js';
import {
  clockAt,
  decideWinner,
  fullTime,
  goalThreshold,
  playMatch,
  sigmaForWindow,
  startMatch,
  starsFor,
  stepMatch,
  teamExcess,
  type MatchPlayer,
  type MatchSetup,
  type Tick,
} from './match.js';
import type { PoolAsset } from './market.js';

const KICKOFF = Date.UTC(2026, 11, 7, 14, 30);
const FULLTIME = Date.UTC(2026, 11, 7, 21, 0);
const MIN = 60_000;

function player(assetId: string, extra: Partial<MatchPlayer> = {}): MatchPlayer {
  return { slot: 0, assetId, symbol: assetId, tier: 'balanced', captain: false, p0: 100, counted: true, ...extra };
}

/** A flat market: three pool assets, one per tier, that never move unless told to. */
const POOL: PoolAsset[] = [
  { id: 'MB', tier: 'blue_chip', p0: 100 },
  { id: 'MM', tier: 'balanced', p0: 100 },
  { id: 'MX', tier: 'momentum', p0: 100 },
];

function setup(home: MatchPlayer[], away: MatchPlayer[], extra: Partial<MatchSetup> = {}): MatchSetup {
  return {
    sport: 'football',
    kickoff: KICKOFF,
    fulltime: FULLTIME,
    thr: 0.01,
    home: home.map((p, i) => ({ ...p, slot: i })),
    away: away.map((p, i) => ({ ...p, slot: i })),
    pool: POOL,
    ...extra,
  };
}

/** Prices for a whole-market move of [m] plus per-asset levels. */
function prices(m: number, levels: Record<string, number>): Record<string, number> {
  return { MB: 100 * (1 + m), MM: 100 * (1 + m), MX: 100 * (1 + m), ...levels };
}

/** Deterministic PRNG (mulberry32) so random-walk tests are repeatable. */
function rng(seed: number): () => number {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function randomTicks(ids: string[], seed: number, count = 390): Tick[] {
  const rand = rng(seed);
  const level: Record<string, number> = Object.fromEntries(ids.map((id) => [id, 100]));
  const ticks: Tick[] = [];
  for (let i = 1; i <= count; i++) {
    for (const id of ids) level[id] *= 1 + (rand() - 0.5) * 0.004;
    ticks.push({ at: KICKOFF + i * MIN, prices: { ...level } });
  }
  return ticks;
}

describe('team excess', () => {
  it('counts the captain double', () => {
    const players = [player('A', { captain: true }), player('B')];
    expect(teamExcess(players, [0.01, 0], 0)).toBeCloseTo(0.02 / 3, 12);
    const swapped = [player('A'), player('B', { captain: true })];
    expect(teamExcess(swapped, [0.01, 0], 0)).toBeCloseTo(0.01 / 3, 12);
  });

  it('is positive for a player who falls less than the market', () => {
    const state = startMatch(setup([player('H')], [player('A')]));
    stepMatch(state, KICKOFF + MIN, prices(-0.02, { H: 99, A: 97 }));
    expect(state.market).toBeCloseTo(-0.02, 12);
    expect(state.e.home).toBeCloseTo(0.01, 12);
    expect(state.e.away).toBeCloseTo(-0.01, 12);
  });

  it('lets an uncounted pick move with the market', () => {
    const state = startMatch(setup([player('H', { counted: false })], [player('A')]));
    stepMatch(state, KICKOFF + MIN, prices(0.03, { H: 150, A: 103 }));
    expect(state.e.home).toBe(0);
  });

  it('keeps the last price when a tick misses an asset', () => {
    const state = startMatch(setup([player('H')], [player('A')]));
    stepMatch(state, KICKOFF + MIN, prices(0, { H: 101, A: 100 }));
    stepMatch(state, KICKOFF + 2 * MIN, { MB: 100, MM: 100, MX: 100, A: 100 });
    expect(state.e.home).toBeCloseTo(0.01, 12);
  });
});

describe('scoring', () => {
  it('scores a goal when E clears the threshold, credited to the best mover', () => {
    const state = startMatch(setup([player('H1'), player('H2')], [player('A')]));
    const events = stepMatch(state, KICKOFF + 39 * MIN, prices(0, { H1: 102.5, H2: 100, A: 100 }));
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ side: 'home', kind: 'goal', points: 1, assetId: 'H1' });
    expect(events[0].clock.label).toBe("9'");
    expect(state.sides.home.score).toBe(1);
  });

  it('needs a fresh step after a goal, and resets the anchor on lost ground', () => {
    const state = startMatch(setup([player('H')], [player('A')]));
    stepMatch(state, KICKOFF + MIN, prices(0, { H: 101, A: 100 })); // goal at +1%
    expect(stepMatch(state, KICKOFF + 2 * MIN, prices(0, { H: 101.9, A: 100 }))).toHaveLength(0);
    stepMatch(state, KICKOFF + 3 * MIN, prices(0, { H: 99.9, A: 100 })); // fell 1.1%: re-anchor
    expect(state.sides.home.anchor).toBeCloseTo(-0.001, 12);
    const events = stepMatch(state, KICKOFF + 4 * MIN, prices(0, { H: 100.95, A: 100 }));
    expect(events).toHaveLength(1);
    expect(state.sides.home.score).toBe(2);
  });

  it('turns basketball crossings into 2s and 3s', () => {
    const s = setup([player('H')], [player('A')], { sport: 'basketball' });
    const step = s.thr * SPORT_SCORING.basketball.stepOfThreshold;
    const state = startMatch(s);
    const two = stepMatch(state, KICKOFF + MIN, prices(0, { H: 100 * (1 + step * 1.2), A: 100 }));
    expect(two[0]).toMatchObject({ kind: 'two', points: 2 });
    const three = stepMatch(state, KICKOFF + 2 * MIN, prices(0, { H: 100 * (1 + step * 3.2), A: 100 }));
    expect(three[0]).toMatchObject({ kind: 'three', points: 3 });
    expect(state.sides.home.score).toBe(5);
  });

  it('turns American football crossings into field goals and touchdowns', () => {
    const s = setup([player('H')], [player('A')], { sport: 'american_football' });
    const step = s.thr * SPORT_SCORING.american_football.stepOfThreshold;
    const state = startMatch(s);
    const fg = stepMatch(state, KICKOFF + MIN, prices(0, { H: 100 * (1 + step * 1.1), A: 100 }));
    expect(fg[0]).toMatchObject({ kind: 'field_goal', points: 3 });
    const td = stepMatch(state, KICKOFF + 2 * MIN, prices(0, { H: 100 * (1 + step * 2.7), A: 100 }));
    expect(td[0]).toMatchObject({ kind: 'touchdown', points: 7 });
  });
});

describe('full time', () => {
  /** Away scores early then fades; home ends higher on E without scoring. */
  function upsetState(sport: MatchSetup['sport'] = 'football') {
    const s = setup([player('H')], [player('A')], { sport });
    const step = s.thr * SPORT_SCORING[sport].stepOfThreshold;
    const state = startMatch(s);
    stepMatch(state, KICKOFF + MIN, prices(0, { H: 100, A: 100 * (1 + step * 1.05) }));
    stepMatch(state, KICKOFF + 2 * MIN, prices(0, { H: 100 * (1 + step * 0.5), A: 100 * (1 + step * 0.2) }));
    return state;
  }

  it('gives the winner stoppage goals until it leads', () => {
    const result = fullTime(upsetState());
    expect(result.winner).toBe('home');
    expect(result.score).toEqual({ home: 2, away: 1 });
    const stoppage = result.events.filter((e) => e.stoppage);
    expect(stoppage).toHaveLength(2);
    expect(stoppage.every((e) => e.side === 'home' && e.clock.label === "90+'")).toBe(true);
    expect(result.leaguePoints).toEqual({ home: 3, away: 0 });
  });

  it('applies the stoppage rule in each sport’s units', () => {
    const basketball = fullTime(upsetState('basketball'));
    expect(basketball.winner).toBe('home');
    expect(basketball.score.home).toBeGreaterThan(basketball.score.away);
    expect(basketball.events.filter((e) => e.stoppage).every((e) => e.kind === 'buzzer_beater')).toBe(true);

    const gridiron = fullTime(upsetState('american_football'));
    expect(gridiron.score.home).toBeGreaterThan(gridiron.score.away);
    expect(gridiron.events.filter((e) => e.stoppage).every((e) => e.kind === 'winning_field_goal')).toBe(true);
  });

  it('draws when E is equal to 4 decimal places, and levels the scoreboard', () => {
    const state = startMatch(setup([player('H')], [player('A')]));
    stepMatch(state, KICKOFF + MIN, prices(0, { H: 101.1, A: 100 })); // home goal
    stepMatch(state, KICKOFF + 2 * MIN, prices(0, { H: 100.5, A: 100.50001 }));
    const result = fullTime(state);
    expect(result.winner).toBe('draw');
    expect(result.score.home).toBe(result.score.away);
    expect(result.leaguePoints).toEqual({ home: 1, away: 1 });
  });

  it('picks the man of the match from either team by e, never an uncounted pick', () => {
    const state = startMatch(
      setup([player('H1'), player('H2', { counted: false })], [player('A1'), player('A2')]),
    );
    stepMatch(state, KICKOFF + MIN, prices(0, { H1: 100.2, H2: 200, A1: 100.1, A2: 100.4 }));
    expect(fullTime(state).motm?.assetId).toBe('A2');
  });

  it('rates the team with stars against the threshold', () => {
    expect(starsFor(0.02, 0.01)).toBe(3);
    expect(starsFor(0.019, 0.01)).toBe(2);
    expect(starsFor(0, 0.01)).toBe(2);
    expect(starsFor(-0.0001, 0.01)).toBe(1);
  });
});

describe('decideWinner', () => {
  it('draws football on equal E to 4 places', () => {
    expect(decideWinner(0.01234, 0.01231)).toBe('draw');
    expect(decideWinner(0.0124, 0.0123)).toBe('home');
  });

  it('has no rounded draws in basketball or American football', () => {
    expect(decideWinner(0.01234, 0.01231, 'basketball')).toBe('home');
    expect(decideWinner(0.01231, 0.01234, 'american_football')).toBe('away');
    expect(decideWinner(0.01, 0.01, 'basketball')).toBe('draw');
  });
});

describe('threshold', () => {
  it('never goes below 0.05%', () => {
    expect(goalThreshold([0.0001, 0.0002], 11)).toBe(0.0005);
    expect(goalThreshold([], 5)).toBe(0.0005);
  });

  it('rounds to 0.05% and shrinks with team size', () => {
    const sigmas = Array(10).fill(0.02);
    const five = goalThreshold(sigmas, 5);
    const eleven = goalThreshold(sigmas, 11);
    expect(five / 0.0005).toBeCloseTo(Math.round(five / 0.0005), 9);
    expect(five).toBeCloseTo(0.0055, 12); // 0.6 · 0.02 / √5 = 0.00537
    expect(eleven).toBeLessThan(five);
  });

  it('scales σ30 by trading hours: 6.5 for xStocks, 24 for the rest', () => {
    expect(sigmaForWindow(0.02, 'xstock', 6.5)).toBeCloseTo(0.02, 12);
    expect(sigmaForWindow(0.04, 'crypto_major', 6.5)).toBeCloseTo(0.04 * Math.sqrt(6.5 / 24), 12);
  });
});

describe('clock', () => {
  const window = { kickoff: KICKOFF, fulltime: FULLTIME };
  const at = (f: number) => KICKOFF + f * (FULLTIME - KICKOFF);

  it('maps a session onto 90 minutes in football', () => {
    expect(clockAt('football', window, at(0)).label).toBe("0'");
    expect(clockAt('football', window, at(0.5))).toMatchObject({ minute: 45, period: 2 });
    expect(clockAt('football', window, at(1)).label).toBe("90'");
    expect(clockAt('football', window, at(2)).label).toBe("90'");
  });

  it('counts quarters down in basketball and American football', () => {
    expect(clockAt('basketball', window, at(0)).label).toBe('Q1 12:00');
    expect(clockAt('basketball', window, at(0.375)).label).toBe('Q2 06:00');
    expect(clockAt('american_football', window, at(0.99)).label).toBe('Q4 00:36');
  });
});

describe('determinism', () => {
  const ids = ['H1', 'H2', 'H3', 'A1', 'A2', 'A3', 'MB', 'MM', 'MX'];
  const s = setup(
    [player('H1', { captain: true }), player('H2'), player('H3')],
    [player('A1'), player('A2', { captain: true }), player('A3')],
    { thr: 0.002 },
  );

  it('gives the same result for the same ticks, whatever their order', () => {
    const ticks = randomTicks(ids, 42);
    const first = playMatch(s, ticks);
    const again = playMatch(s, ticks);
    const shuffled = playMatch(s, [...ticks].reverse());
    expect(again).toEqual(first);
    expect(shuffled).toEqual(first);
    expect(first.events.length).toBeGreaterThan(0);
  });

  it('matches a tick-by-tick live run', () => {
    const ticks = randomTicks(ids, 7);
    const live = startMatch(structuredClone(s));
    for (const t of ticks) stepMatch(live, t.at, t.prices);
    expect(fullTime(live)).toEqual(playMatch(s, ticks));
  });

  it('ignores ticks outside kickoff to full time', () => {
    const ticks = randomTicks(ids, 9);
    const noisy = [...ticks, { at: KICKOFF - MIN, prices: { H1: 1 } }, { at: FULLTIME + MIN, prices: { A1: 1 } }];
    expect(playMatch(s, noisy)).toEqual(playMatch(s, ticks));
  });

  it('always ends with the winner ahead on the scoreboard', () => {
    for (let seed = 1; seed <= 50; seed++) {
      const r = playMatch(s, randomTicks(ids, seed));
      if (r.winner === 'draw') expect(r.score.home).toBe(r.score.away);
      else expect(r.score[r.winner]).toBeGreaterThan(r.score[r.winner === 'home' ? 'away' : 'home']);
    }
  });
});
