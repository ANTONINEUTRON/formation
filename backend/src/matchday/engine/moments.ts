/**
 * Play-when-you-want matches: a wallet's tokens are the players, and how they
 * did against the market decides the chances the Manager gets to play.
 *
 * Standard football: eleven a side in Formation's 4-4-2 (GK and defenders
 * Blue chip, midfield Balanced, forwards Momentum), seven named substitutes,
 * five substitutions in at most three stoppages plus half-time.
 *
 * - Squad: the largest held assets fill the positions of their tier, then any
 *   position out of position (a quality penalty), then "the market" (e = 0).
 *   Memecoins only play up front, and at most two start: a balanced portfolio
 *   fields a better team.
 * - Chances: the starting XI's move over the market sets how many. Each falls
 *   to a line (mostly forwards); the best player in that line at that moment
 *   takes it, so substitutions change who shoots.
 * - Quality comes from the shooter's move over the market and SHO; it sets the
 *   defenders in the way, the distance and the keeper's speed. A keeper's DEF
 *   takes a little off the other side's chances.
 * - The Manager's swipe decides their own chances; simulated sides score
 *   chances of quality [PLAY.simConvert] or better.
 *
 * Pure and deterministic, with no server imports: the play page loads this
 * module as is, so the browser and the server share one set of rules.
 */
import { MATCH, PLAY } from '../config.js';
import type { AssetGroup, Tier } from '../config.js';
import { goalThreshold, sigmaForWindow } from './match.js';

export type Role = 'GK' | 'DEF' | 'MID' | 'FWD';
export type Line = 'DEF' | 'MID' | 'FWD';

export const ROLE_TIER: Record<Role, Tier> = { GK: 'blue_chip', DEF: 'blue_chip', MID: 'balanced', FWD: 'momentum' };

/** The XI's roles in slot order: GK, defenders, midfielders, forwards. */
export const ROLES: readonly Role[] = [
  'GK',
  ...Array<Role>(PLAY.formation.def).fill('DEF'),
  ...Array<Role>(PLAY.formation.mid).fill('MID'),
  ...Array<Role>(PLAY.formation.fwd).fill('FWD'),
];
export const XI = ROLES.length;

export interface PlayAsset {
  mint: string;
  symbol: string;
  group: AssetGroup;
  tier: Tier;
  sigma30: number;
  pac: number;
  sho: number;
  def: number;
  ovr: number;
  /** Percent move over the window, e.g. 2.4 = +2.4%. */
  change: number;
}

export interface Holding {
  mint: string;
  usd: number;
}

export interface PlayPlayer {
  /** The mint, or `mkt-<n>` for a market filler. */
  id: string;
  mint: string | null;
  symbol: string;
  tier: Tier;
  meme: boolean;
  captain: boolean;
  usd: number;
  pac: number;
  sho: number;
  def: number;
  ovr: number;
  /** Move over the window and over the market, as fractions. */
  r: number;
  e: number;
}

export interface Squad {
  /** Eleven players; xi[i] plays ROLES[i]. */
  xi: PlayPlayer[];
  bench: PlayPlayer[];
}

export interface Chance {
  minute: number;
  line: Line;
}

export interface ChanceShape {
  defenders: 0 | 1 | 2;
  /** 0–1: how far out the shot is taken. */
  distance: number;
  /** 0–1: how fast the keeper reacts. */
  keeper: number;
}

export interface TeamPlan {
  /** Weighted move over the market of the starting XI (fraction). */
  e: number;
  thr: number;
  chances: Chance[];
}

const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));

/** The market's move over the window, equal-weighted within tiers. Memecoins are not part of it. */
export function marketMove(pool: readonly PlayAsset[], shares: Record<Tier, number>): number {
  let weighted = 0;
  let weight = 0;
  for (const tier of Object.keys(shares) as Tier[]) {
    const members = pool.filter((a) => a.tier === tier && a.group !== 'meme');
    if (!members.length) continue;
    weighted += shares[tier] * (members.reduce((s, a) => s + a.change / 100, 0) / members.length);
    weight += shares[tier];
  }
  return weight ? weighted / weight : 0;
}

function filler(n: number, market: number, tier: Tier): PlayPlayer {
  return { id: `mkt-${n}`, mint: null, symbol: 'MKT', tier, meme: false, captain: false, usd: 0, pac: 50, sho: 40, def: 45, ovr: 45, r: market, e: 0 };
}

/** Whether [p] may play [role]: memecoins only up front. */
export const canPlay = (p: PlayPlayer, role: Role): boolean => !p.meme || role === 'FWD';

export const outOfPosition = (p: PlayPlayer, role: Role): boolean => p.mint !== null && p.tier !== ROLE_TIER[role];

const memesIn = (players: readonly PlayPlayer[]) => players.filter((p) => p.meme).length;

/**
 * Picks the squad from the wallet's holdings: positions of the right tier
 * first (largest holding first), then anyone who can play there, then market
 * fillers. The next seven holdings are the bench. The biggest holding in the
 * XI is captain.
 */
export function pickSquad(pool: readonly PlayAsset[], holdings: readonly Holding[], market: number): Squad {
  const byMint = new Map(pool.map((a) => [a.mint, a]));
  const players: PlayPlayer[] = holdings
    .filter((h) => byMint.has(h.mint))
    .sort((a, b) => b.usd - a.usd || a.mint.localeCompare(b.mint))
    .map((h) => {
      const a = byMint.get(h.mint)!;
      const r = a.change / 100;
      return {
        id: a.mint, mint: a.mint, symbol: a.symbol, tier: a.tier, meme: a.group === 'meme', captain: false,
        usd: h.usd, pac: a.pac, sho: a.sho, def: a.def, ovr: a.ovr, r, e: r - market,
      };
    });
  // The squad's memecoin quota keeps the smaller ones out altogether.
  let memes = 0;
  const squad = players.filter((p) => !p.meme || ++memes <= PLAY.memeSquadMax);

  const used = new Set<string>();
  const xi: (PlayPlayer | undefined)[] = Array(XI).fill(undefined);
  const take = (slot: number, pred: (p: PlayPlayer) => boolean) => {
    const role = ROLES[slot];
    const p = squad.find(
      (x) => !used.has(x.id) && canPlay(x, role) && pred(x) && (!x.meme || memesIn(xi.filter((y): y is PlayPlayer => !!y)) < PLAY.memeStartMax),
    );
    if (p) {
      used.add(p.id);
      xi[slot] = p;
    }
  };
  for (let i = 0; i < XI; i++) take(i, (p) => p.tier === ROLE_TIER[ROLES[i]]);
  for (let i = 0; i < XI; i++) if (!xi[i]) take(i, () => true);
  let n = 0;
  const filled = xi.map((p, i) => p ?? filler(n++, market, ROLE_TIER[ROLES[i]]));

  const captain = filled.filter((p) => p.mint).sort((a, b) => b.usd - a.usd)[0];
  if (captain) captain.captain = true;
  const bench = squad.filter((p) => !used.has(p.id)).slice(0, PLAY.bench);
  return { xi: filled, bench };
}

/** The window's goal threshold, from the XI's volatility. */
export function windowThreshold(pool: readonly PlayAsset[], xi: readonly PlayPlayer[], windowHours: number): number {
  const byMint = new Map(pool.map((a) => [a.mint, a]));
  const sigmas = xi
    .map((p) => (p.mint ? byMint.get(p.mint) : undefined))
    .filter((a): a is PlayAsset => !!a)
    .map((a) => sigmaForWindow(a.sigma30, a.group, windowHours));
  return goalThreshold(sigmas, XI);
}

/** Captain counts double; fillers count as level with the market. */
export function teamE(xi: readonly PlayPlayer[]): number {
  let sum = 0;
  let w = 0;
  for (const p of xi) {
    const weight = p.captain ? MATCH.captainWeight : 1;
    sum += weight * p.e;
    w += weight;
  }
  return w ? sum / w : 0;
}

/**
 * 0.05–0.95: how good a chance [p] makes playing [role]. A single player's
 * move is judged on the per-player scale (thr·√11), not the team's.
 */
export function chanceQuality(p: PlayPlayer, role: Role, thr: number): number {
  const fromMove = clamp(0.5 + p.e / (4 * thr * Math.sqrt(XI)), 0, 1);
  const q = 0.75 * fromMove + 0.25 * (p.sho / 99) - (outOfPosition(p, role) ? PLAY.outOfPosition : 0);
  return Math.round(clamp(q, 0.05, 0.95) * 100) / 100;
}

export function chanceShape(quality: number): ChanceShape {
  return {
    defenders: quality >= 0.7 ? 0 : quality >= 0.4 ? 1 : 2,
    distance: Math.round((1 - quality) * 100) / 100,
    keeper: Math.round((0.35 + 0.6 * (1 - quality)) * 100) / 100,
  };
}

/** The slot in [xi] that takes a chance falling to [line]: its best chance-maker. */
export function shooterFor(xi: readonly PlayPlayer[], line: Line, thr: number): number {
  let best = -1;
  let bestQ = -1;
  ROLES.forEach((role, slot) => {
    if (role !== line) return;
    const q = chanceQuality(xi[slot], role, thr);
    if (q > bestQ) [best, bestQ] = [slot, q];
  });
  return best;
}

/** What the keeper takes off the other side's chances (negative for a weak one). */
export const keeperBonus = (xi: readonly PlayPlayer[]): number => (xi[0].def - 50) * PLAY.keeperPerDef;

function hash(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  return h >>> 0;
}

/** The chances a starting XI earns: how many from its move over the market, when, and to which line. */
export function planTeam(xi: readonly PlayPlayer[], thr: number, seed = ''): TeamPlan {
  const e = teamE(xi);
  const count = clamp(PLAY.baseChances + Math.round(e / thr), PLAY.minChances, PLAY.maxChances);
  const { FWD, MID } = PLAY.lineWeights;
  let h = hash(seed + xi.map((p) => p.id).join());
  const chances: Chance[] = [];
  for (let i = 0; i < count; i++) {
    h = Math.imul(h ^ (h >>> 15), 2246822507) >>> 0;
    const roll = h % 10;
    const spread = 90 / (count + 1);
    const jitter = (h >>> 8) % 7 - 3;
    chances.push({
      minute: clamp(Math.round((i + 1) * spread + jitter), 1, 90),
      line: roll < FWD ? 'FWD' : roll < FWD + MID ? 'MID' : 'DEF',
    });
  }
  chances.sort((a, b) => a.minute - b.minute);
  return { e, thr, chances };
}

/** A whole match between two simulated sides (no swipes): good-enough chances go in. */
export function simulate(home: { xi: PlayPlayer[]; plan: TeamPlan }, away: { xi: PlayPlayer[]; plan: TeamPlan }): [number, number] {
  const goals = (att: typeof home, def: typeof home) =>
    att.plan.chances.filter((c) => {
      const slot = shooterFor(att.xi, c.line, att.plan.thr);
      return chanceQuality(att.xi[slot], ROLES[slot], att.plan.thr) - keeperBonus(def.xi) >= PLAY.simConvert;
    }).length;
  return [goals(home, away), goals(away, home)];
}

// ── Substitutions ───────────────────────────────────────────────────────────

export interface SubState {
  used: number;
  /** Stoppages used outside half-time. */
  windows: number;
  /** Ids of players who have come off: they can't come back on. */
  off: string[];
}

export const freshSubs = (): SubState => ({ used: 0, windows: 0, off: [] });

/** Why a substitution isn't allowed, or null if it is. */
export function subBlocked(
  squad: Squad,
  state: SubState,
  slot: number,
  benchIndex: number,
  opts: { halfTime: boolean; windowOpen: boolean },
): string | null {
  const on = squad.bench[benchIndex];
  if (!on) return 'No such substitute';
  if (state.used >= PLAY.maxSubs) return `All ${PLAY.maxSubs} substitutions used`;
  if (!opts.halfTime && !opts.windowOpen && state.windows >= PLAY.subWindows) return `All ${PLAY.subWindows} stoppages used`;
  if (state.off.includes(on.id)) return `${on.symbol} has already come off`;
  if (!canPlay(on, ROLES[slot])) return 'Memecoins only play up front';
  const after = squad.xi.map((p, i) => (i === slot ? on : p));
  if (memesIn(after) > PLAY.memeStartMax) return `At most ${PLAY.memeStartMax} memecoins on the pitch`;
  return null;
}

/**
 * Makes a substitution, returning the new squad and state. [windowOpen] is
 * true for the second and later changes in the same stoppage, which don't use
 * another window.
 */
export function substitute(
  squad: Squad,
  state: SubState,
  slot: number,
  benchIndex: number,
  opts: { halfTime: boolean; windowOpen: boolean },
): { squad: Squad; state: SubState } {
  const reason = subBlocked(squad, state, slot, benchIndex, opts);
  if (reason) throw new Error(reason);
  const off = squad.xi[slot];
  const on = squad.bench[benchIndex];
  return {
    squad: {
      xi: squad.xi.map((p, i) => (i === slot ? on : p)),
      // The player who comes off sits on the bench, unable to return.
      bench: squad.bench.map((p, i) => (i === benchIndex ? off : p)),
    },
    state: {
      used: state.used + 1,
      windows: state.windows + (opts.halfTime || opts.windowOpen ? 0 : 1),
      off: off.mint ? [...state.off, off.id] : state.off,
    },
  };
}

/** Before kick-off: any swap between the XI and the bench, within the memecoin rules. */
export function swapBeforeKickoff(squad: Squad, slot: number, benchIndex: number): Squad {
  const on = squad.bench[benchIndex];
  if (!on) throw new Error('No such substitute');
  if (!canPlay(on, ROLES[slot])) throw new Error('Memecoins only play up front');
  const xi = squad.xi.map((p, i) => (i === slot ? on : p));
  if (memesIn(xi) > PLAY.memeStartMax) throw new Error(`At most ${PLAY.memeStartMax} memecoins can start`);
  const bench = squad.bench.map((p, i) => (i === benchIndex ? squad.xi[slot] : p));
  // The armband goes to the biggest holding in the new XI.
  const captain = xi.filter((p) => p.mint).sort((x, y) => y.usd - x.usd)[0];
  return {
    xi: xi.map((p) => ({ ...p, captain: p === captain })),
    bench: bench.map((p) => ({ ...p, captain: false })),
  };
}

/** Stars for a played match: a win by two or more is three. */
export function playStars(goalsFor: number, goalsAgainst: number): 0 | 1 | 2 | 3 {
  if (goalsFor - goalsAgainst >= 2) return 3;
  if (goalsFor > goalsAgainst) return 2;
  if (goalsFor === goalsAgainst) return 1;
  return 0;
}
