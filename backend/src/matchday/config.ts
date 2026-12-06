/**
 * Every tunable number in Matchday leagues (the Long Tail hackathon feature).
 *
 * Kept free of Nest and of the database so the engine that reads it stays
 * portable. Returns and thresholds are fractions: 0.0005 = 0.05%.
 */
import type { SportMode } from '../domain/sport.js';

export type Tier = 'blue_chip' | 'balanced' | 'momentum';
export const TIERS: readonly Tier[] = ['blue_chip', 'balanced', 'momentum'];

/** Asset groups in the pool. Only xStocks trade on US hours. */
export type AssetGroup = 'crypto_major' | 'solana_utility' | 'xstock' | 'rwa' | 'meme';
export const ASSET_GROUPS: readonly AssetGroup[] = ['crypto_major', 'solana_utility', 'xstock', 'rwa', 'meme'];

export const ELIGIBILITY = {
  minMarketCapUsd: 50_000_000,
  minVolume24hUsd: 250_000,
  /** Sum of the top Solana DEX pools. */
  minLiquidityUsd: { crypto: 500_000, xstockOrRwa: 250_000 },
  minHistoryDays: 30,
  /**
   * Memecoins must be established, not just listed: a much larger market cap,
   * volume and on-chain liquidity than other tokens. They always play
   * Momentum and are left out of "the market".
   */
  meme: { minMarketCapUsd: 500_000_000, minVolume24hUsd: 5_000_000, minLiquidityUsd: 2_000_000 },
};

/**
 * Play-when-you-want matches: standard football, eleven a side with
 * substitutes (IFAB Law 3).
 */
export const PLAY = {
  /** The default Formation shape (domain/sport.ts DEFAULT_FORMATION). */
  formation: { def: 4, mid: 4, fwd: 2 },
  /** Named substitutes. */
  bench: 7,
  /** Substitutions per match, made in at most three stoppages; half-time is a free window. */
  maxSubs: 5,
  subWindows: 3,
  /** Portfolio balance: at most this many memecoins start, and in the whole squad. */
  memeStartMax: 2,
  memeSquadMax: 3,
  /** Quality lost by a player out of position (tier differs from the role's). */
  outOfPosition: 0.1,
  /** Each keeper DEF point above 50 takes this off the other side's chances. */
  keeperPerDef: 1 / 250,
  minChances: 2,
  maxChances: 6,
  baseChances: 3,
  /** Simulated sides score chances at least this good. */
  simConvert: 0.5,
  /** Which line a chance falls to, out of 10: forwards most, defenders least. */
  lineWeights: { FWD: 6, MID: 3, DEF: 1 },
};

export const TIERING = {
  /** The most volatile share of the pool plays Momentum. */
  momentumShare: 0.3,
  /** Blue chip needs σ30 at or below this percentile of the pool... */
  blueChipMaxPercentile: 0.35,
  /** ...and a market cap this large, or group = RWA. */
  blueChipMinMarketCapUsd: 10_000_000_000,
};

/**
 * Each tier's weight in "the market" for a sport: its share of that sport's
 * default shape (`rosterShape` in domain/sport.ts), FLEX split evenly. So the
 * market is the average balanced team of that sport.
 */
export const MARKET_SHARES: Record<SportMode, Record<Tier, number>> = {
  // 4-4-2: GK + 4 DEF, 4 MID, 2 FWD.
  football: { blue_chip: 5 / 11, balanced: 4 / 11, momentum: 2 / 11 },
  // PG SG momentum, SF PF balanced, C blue chip.
  basketball: { blue_chip: 1 / 5, balanced: 2 / 5, momentum: 2 / 5 },
  // TE K blue chip, QB RB RB balanced, 3 WR momentum, FLEX a third of each.
  american_football: {
    blue_chip: (2 + 1 / 3) / 9,
    balanced: (3 + 1 / 3) / 9,
    momentum: (3 + 1 / 3) / 9,
  },
};

export const THRESHOLD = {
  /** thr = max(min, round(scale · √mean(σ²) / √n)). */
  scale: 0.6,
  min: 0.0005,
  /** Rounded to the nearest 0.05%. */
  roundTo: 0.0005,
  /** Hours of trading in one σ30 "day". DECISION: crypto and RWAs trade 24/7. */
  hoursPerDay: { xstock: 6.5, other: 24 } as const,
};

/** One scoring event a crossing can become. */
export interface SportEvent {
  kind: string;
  label: string;
  points: number;
}

export interface SportScoring {
  /** Crossing step as a multiple of thr. Calibrated by scripts/calibrate. */
  stepOfThreshold: number;
  /** The event for a crossing of [stepsJumped] steps (always >= 1). */
  event(stepsJumped: number): SportEvent;
  /** Added to the winner at full time until it leads on the scoreboard. */
  stoppage: SportEvent;
  /** Game length in sport minutes and the number of periods. */
  minutes: number;
  periods: number;
}

const GOAL: SportEvent = { kind: 'goal', label: 'GOAL!', points: 1 };
const TWO: SportEvent = { kind: 'two', label: '2 POINTS', points: 2 };
const THREE: SportEvent = { kind: 'three', label: '3-POINTER!', points: 3 };
const TD: SportEvent = { kind: 'touchdown', label: 'TOUCHDOWN!', points: 7 };
const FG: SportEvent = { kind: 'field_goal', label: 'FIELD GOAL', points: 3 };

/** A jump this many steps or more is the bigger event. */
export const BIG_JUMP_STEPS = 1.5;

export const SPORT_SCORING: Record<SportMode, SportScoring> = {
  football: {
    stepOfThreshold: 1,
    event: () => GOAL,
    stoppage: { ...GOAL, kind: 'stoppage_goal' },
    minutes: 90,
    periods: 2,
  },
  basketball: {
    // DECISION: placeholder until calibrated against recorded sessions
    // (target: a median of 90–110 points a team).
    stepOfThreshold: 0.05,
    event: (steps) => (steps >= BIG_JUMP_STEPS ? THREE : TWO),
    stoppage: { ...TWO, kind: 'buzzer_beater', label: 'BUZZER-BEATER!' },
    minutes: 48,
    periods: 4,
  },
  american_football: {
    // DECISION: placeholder until calibrated (target: 17–30 points a team).
    stepOfThreshold: 0.35,
    event: (steps) => (steps >= BIG_JUMP_STEPS ? TD : FG),
    stoppage: { ...FG, kind: 'winning_field_goal', label: 'GAME-WINNING FIELD GOAL!' },
    minutes: 60,
    periods: 4,
  },
};

export const MATCH = {
  captainWeight: 2,
  /** Final E equal to this many decimal places is a draw. */
  drawDecimals: 4,
  leaguePoints: { win: 3, draw: 1, loss: 0 },
  predictionPoints: { winner: 20 },
};

/** A US trading session in ET; daylight saving moves it in UTC. */
export const SESSION = {
  open: { hour: 9, minute: 30 },
  close: { hour: 16, minute: 0 },
};

/** NYSE full-day closures, ET dates. Extend each year. */
export const US_MARKET_HOLIDAYS: readonly string[] = [
  '2026-01-01', '2026-01-19', '2026-02-16', '2026-04-03', '2026-05-25', '2026-06-19',
  '2026-07-03', '2026-09-07', '2026-11-26', '2026-12-25',
  '2027-01-01', '2027-01-18', '2027-02-15', '2027-03-26', '2027-05-31', '2027-06-18',
  '2027-07-05', '2027-09-06', '2027-11-25', '2027-12-24',
];

export const LEAGUE = { minMembers: 2, maxMembers: 10 };
