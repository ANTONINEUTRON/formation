/**
 * A head-to-head match against the market (spec §4.3–4.5), for any sport.
 *
 * Both teams are scored only on market data: E(t), the team's weighted return
 * over the market since kickoff. Scoring events come from E crossing a step
 * above its last anchor; the sport decides what a crossing is worth. The final
 * E alone decides the result. The same setup and ticks always give the same
 * match: nothing here reads the clock, randomness or I/O.
 *
 * State is plain JSON so a service can persist it between ticks.
 */
import type { SportMode } from '../../domain/sport.js';
import {
  MATCH,
  SPORT_SCORING,
  THRESHOLD,
  type AssetGroup,
  type SportEvent,
  type Tier,
} from '../config.js';
import { assetReturn, marketReturn, sportShares, type PoolAsset } from './market.js';
import { mean, roundTo } from './stats.js';

export type Side = 'home' | 'away';
export const SIDES: readonly Side[] = ['home', 'away'];

export interface MatchPlayer {
  slot: number;
  assetId: string;
  symbol: string;
  tier: Tier;
  captain: boolean;
  /** Price at kickoff. */
  p0: number;
  /**
   * False when the pick doesn't count (not held at kickoff, or not eligible).
   * It then moves with the market: e = 0.
   */
  counted: boolean;
}

export interface MatchSetup {
  sport: SportMode;
  /** Epoch ms. */
  kickoff: number;
  fulltime: number;
  /** Base threshold, a fraction (see goalThreshold). */
  thr: number;
  home: MatchPlayer[];
  away: MatchPlayer[];
  /** The market's pool, frozen at kickoff. */
  pool: PoolAsset[];
}

export interface Clock {
  /** 1-based half or quarter. */
  period: number;
  /** Whole sport minutes elapsed. */
  minute: number;
  /** "59'", "Q3 04:10", "90+". */
  label: string;
}

export interface MatchEvent {
  side: Side;
  kind: string;
  label: string;
  points: number;
  assetId: string;
  symbol: string;
  at: number;
  clock: Clock;
  /** The team's E when it scored. */
  e: number;
  /** How far E moved past the anchor, in steps (0 for stoppage events). */
  steps: number;
  stoppage: boolean;
}

interface SideState {
  anchor: number;
  /** Each player's return at the last anchor, by slot order. */
  ref: number[];
  score: number;
}

export interface MatchState {
  setup: MatchSetup;
  /** Last known price per asset; a missing tick keeps the previous one. */
  prices: Record<string, number>;
  at: number;
  market: number;
  e: Record<Side, number>;
  sides: Record<Side, SideState>;
  events: MatchEvent[];
}

/** σ30 (a daily σ) scaled to the match window. */
export function sigmaForWindow(sigma30: number, group: AssetGroup, windowHours: number): number {
  const hoursPerDay = group === 'xstock' ? THRESHOLD.hoursPerDay.xstock : THRESHOLD.hoursPerDay.other;
  return sigma30 * Math.sqrt(windowHours / hoursPerDay);
}

/**
 * thr = max(min, round(0.6 · √mean(σ²) / √n)), over every player in the match.
 * n is the team size: a diversified team moves less than one player.
 */
export function goalThreshold(windowSigmas: readonly number[], teamSize: number): number {
  if (windowSigmas.length === 0 || teamSize <= 0) return THRESHOLD.min;
  const rms = Math.sqrt(mean(windowSigmas.map((s) => s * s)));
  const raw = (THRESHOLD.scale * rms) / Math.sqrt(teamSize);
  return Math.max(THRESHOLD.min, roundTo(raw, THRESHOLD.roundTo));
}

export function startMatch(setup: MatchSetup): MatchState {
  const prices: Record<string, number> = {};
  for (const a of setup.pool) prices[a.id] = a.p0;
  for (const p of [...setup.home, ...setup.away]) prices[p.assetId] ??= p.p0;
  return {
    setup,
    prices,
    at: setup.kickoff,
    market: 0,
    e: { home: 0, away: 0 },
    sides: {
      home: { anchor: 0, ref: setup.home.map(() => 0), score: 0 },
      away: { anchor: 0, ref: setup.away.map(() => 0), score: 0 },
    },
    events: [],
  };
}

export function weight(p: MatchPlayer): number {
  return p.captain ? MATCH.captainWeight : 1;
}

/** Each player's return since kickoff; an uncounted pick tracks the market. */
function playerReturns(players: readonly MatchPlayer[], prices: Record<string, number>, market: number): number[] {
  return players.map((p) => (p.counted ? assetReturn(p.p0, prices[p.assetId]) : market));
}

/** E: the team's weighted return over the market. */
export function teamExcess(players: readonly MatchPlayer[], returns: readonly number[], market: number): number {
  let sum = 0;
  let w = 0;
  players.forEach((p, i) => {
    sum += weight(p) * (returns[i] - market);
    w += weight(p);
  });
  return w > 0 ? sum / w : 0;
}

/** Sport time at [at]. Football runs 0–90'; the others count quarters down. */
export function clockAt(sport: SportMode, setup: Pick<MatchSetup, 'kickoff' | 'fulltime'>, at: number): Clock {
  const scoring = SPORT_SCORING[sport];
  const span = Math.max(1, setup.fulltime - setup.kickoff);
  const f = Math.min(1, Math.max(0, (at - setup.kickoff) / span));
  const elapsed = f * scoring.minutes;
  const periodLength = scoring.minutes / scoring.periods;
  const period = Math.min(scoring.periods, Math.floor(elapsed / periodLength) + 1);

  if (sport === 'football') {
    const minute = Math.min(scoring.minutes, Math.round(elapsed));
    return { period, minute, label: `${minute}'` };
  }
  const left = Math.max(0, period * periodLength - elapsed);
  const secondsLeft = Math.round(left * 60);
  const mm = String(Math.floor(secondsLeft / 60)).padStart(2, '0');
  const ss = String(secondsLeft % 60).padStart(2, '0');
  return { period, minute: Math.floor(elapsed), label: `Q${period} ${mm}:${ss}` };
}

/**
 * Advances the match to [at] with the latest [prices] (missing ones keep their
 * last value) and returns any scoring events. Mutates [state].
 */
export function stepMatch(state: MatchState, at: number, prices: Readonly<Record<string, number>>): MatchEvent[] {
  const { setup } = state;
  for (const [id, price] of Object.entries(prices)) {
    if (price > 0 && Number.isFinite(price)) state.prices[id] = price;
  }
  state.at = at;
  state.market = marketReturn(setup.pool, state.prices, sportShares(setup.sport));

  const scoring = SPORT_SCORING[setup.sport];
  const step = setup.thr * scoring.stepOfThreshold;
  const events: MatchEvent[] = [];

  for (const side of SIDES) {
    const players = setup[side];
    const returns = playerReturns(players, state.prices, state.market);
    const e = teamExcess(players, returns, state.market);
    state.e[side] = e;
    const s = state.sides[side];

    if (e - s.anchor >= step) {
      const scorer = bestMover(players, returns, s.ref);
      const sportEvent = scoring.event((e - s.anchor) / step);
      s.score += sportEvent.points;
      events.push(
        makeEvent(state, side, sportEvent, players[scorer], e, (e - s.anchor) / step, false),
      );
      s.anchor = e;
      s.ref = [...returns];
    } else if (s.anchor - e >= step) {
      // Lost ground: no event, but the next one has to be earned from here.
      s.anchor = e;
      s.ref = [...returns];
    }
  }
  state.events.push(...events);
  return events;
}

/** The counted player who did most for the team since the last anchor. */
function bestMover(players: readonly MatchPlayer[], returns: readonly number[], ref: readonly number[]): number {
  let best = -1;
  let bestValue = -Infinity;
  players.forEach((p, i) => {
    if (!p.counted) return;
    const value = weight(p) * (returns[i] - ref[i]);
    if (value > bestValue) {
      bestValue = value;
      best = i;
    }
  });
  return best === -1 ? 0 : best;
}

function makeEvent(
  state: MatchState,
  side: Side,
  sportEvent: SportEvent,
  scorer: MatchPlayer,
  e: number,
  steps: number,
  stoppage: boolean,
): MatchEvent {
  const { setup } = state;
  const clock = stoppage ? stoppageClock(setup.sport) : clockAt(setup.sport, setup, state.at);
  return {
    side,
    kind: sportEvent.kind,
    label: sportEvent.label,
    points: sportEvent.points,
    assetId: scorer.assetId,
    symbol: scorer.symbol,
    at: state.at,
    clock,
    e,
    steps,
    stoppage,
  };
}

function stoppageClock(sport: SportMode): Clock {
  const scoring = SPORT_SCORING[sport];
  if (sport === 'football') return { period: 2, minute: 90, label: "90+'" };
  return { period: scoring.periods, minute: scoring.minutes, label: `Q${scoring.periods} 00:00` };
}

export type Winner = Side | 'draw';

export interface PlayerResult {
  side: Side;
  slot: number;
  assetId: string;
  symbol: string;
  captain: boolean;
  counted: boolean;
  /** Return since kickoff, and over the market. */
  r: number;
  e: number;
}

export interface MatchResult {
  winner: Winner;
  score: Record<Side, number>;
  e: Record<Side, number>;
  market: number;
  motm: PlayerResult | null;
  stars: Record<Side, 1 | 2 | 3>;
  leaguePoints: Record<Side, number>;
  /** Every event, stoppage ones included, in order. */
  events: MatchEvent[];
  players: PlayerResult[];
}

/**
 * Full time. The final E decides; then the scoreboard is made to agree with
 * it: stoppage events go to the winner until it leads, and a drawn match gets
 * late equalisers until level.
 */
export function fullTime(state: MatchState): MatchResult {
  const { setup } = state;
  const scoring = SPORT_SCORING[setup.sport];
  const players: PlayerResult[] = [];
  for (const side of SIDES) {
    const list = setup[side];
    const returns = playerReturns(list, state.prices, state.market);
    list.forEach((p, i) =>
      players.push({
        side,
        slot: p.slot,
        assetId: p.assetId,
        symbol: p.symbol,
        captain: p.captain,
        counted: p.counted,
        r: returns[i],
        e: returns[i] - state.market,
      }),
    );
  }

  const winner = decideWinner(state.e.home, state.e.away, setup.sport);
  const score = { home: state.sides.home.score, away: state.sides.away.score };
  const events = [...state.events];
  const best = (side: Side) => bestPlayer(players.filter((p) => p.side === side));

  const addStoppage = (side: Side) => {
    const scorer = best(side);
    const pick = setup[side].find((p) => p.slot === scorer?.slot) ?? setup[side][0];
    score[side] += scoring.stoppage.points;
    events.push(makeEvent(state, side, scoring.stoppage, pick, state.e[side], 0, true));
  };

  if (winner === 'draw') {
    // DECISION: a drawn match ends level on the scoreboard too.
    while (score.home !== score.away) addStoppage(score.home < score.away ? 'home' : 'away');
  } else {
    const loser: Side = winner === 'home' ? 'away' : 'home';
    while (score[winner] <= score[loser]) addStoppage(winner);
  }

  const stars = {
    home: starsFor(state.e.home, setup.thr),
    away: starsFor(state.e.away, setup.thr),
  };
  const { win, draw, loss } = MATCH.leaguePoints;
  const leaguePoints =
    winner === 'draw'
      ? { home: draw, away: draw }
      : winner === 'home'
        ? { home: win, away: loss }
        : { home: loss, away: win };

  return {
    winner,
    score,
    e: { ...state.e },
    market: state.market,
    motm: bestPlayer(players),
    stars,
    leaguePoints,
    events,
    players,
  };
}

/**
 * Higher E wins. In football, E equal to [MATCH.drawDecimals] places is a
 * draw; basketball and American football have no draws, so there the
 * unrounded E decides (an exact tie is still a draw).
 */
export function decideWinner(home: number, away: number, sport: SportMode = 'football'): Winner {
  if (sport === 'football') {
    const scale = 10 ** MATCH.drawDecimals;
    const h = Math.round(home * scale);
    const a = Math.round(away * scale);
    if (h === a) return 'draw';
    return h > a ? 'home' : 'away';
  }
  if (home === away) return 'draw';
  return home > away ? 'home' : 'away';
}

/** Highest e among counted players; ties go to the earlier side, then slot. */
function bestPlayer(players: readonly PlayerResult[]): PlayerResult | null {
  let best: PlayerResult | null = null;
  for (const p of players) {
    if (!p.counted) continue;
    if (!best || p.e > best.e) best = p;
  }
  return best;
}

export function starsFor(e: number, thr: number): 1 | 2 | 3 {
  if (e >= 2 * thr) return 3;
  if (e >= 0) return 2;
  return 1;
}

export interface Tick {
  at: number;
  prices: Record<string, number>;
}

/** Plays a whole match from stored ticks: what replays and batch checks use. */
export function playMatch(setup: MatchSetup, ticks: readonly Tick[]): MatchResult {
  const state = startMatch(structuredClone(setup));
  const ordered = [...ticks].sort((a, b) => a.at - b.at);
  for (const tick of ordered) {
    if (tick.at < setup.kickoff || tick.at > setup.fulltime) continue;
    stepMatch(state, tick.at, tick.prices);
  }
  return fullTime(state);
}
