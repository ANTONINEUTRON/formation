/**
 * Matchday Report: a wallet's day or week told as a football match.
 *
 * The wallet's holdings are the team, an opponent (the whole crypto market,
 * SOL, BTC...) is the other side. Both are replayed from real prices over the
 * window. The team's lead E(t) is its return minus the opponent's:
 *
 *   R(t) = Σ v_i · p_i(t)/p_i(0) / Σ v_i − 1     (v_i: start value of holding i)
 *   E(t) = R(t) − B(t)
 *
 * - Goals: each time E moves a full threshold past the last goal's level, the
 *   side it moved toward scores. The threshold comes from how much E moved
 *   over the window, so a normal day has a few goals, not dozens.
 * - Scorer: the holding that added most to the team since the last goal; a
 *   goal conceded is put down to the holding that lost most.
 * - Full time: the result always agrees with the final E. Stoppage-time goals
 *   are added if the scoreline doesn't.
 * - Every number a caption shows comes from here, so the words can't invent.
 *
 * Assumes today's balances were held through the window (no trades).
 * Pure: no server imports, so the page can replay it too.
 */

export interface ReportHolding {
  mint: string;
  symbol: string;
  /** Value now, USD. */
  usd: number;
  /** Prices on the shared grid (same length as ReportInput.at); forward-filled. */
  closes: number[];
}

export interface ReportInput {
  /** Grid timestamps, ms, oldest first. */
  at: number[];
  holdings: ReportHolding[];
  benchmark: { name: string; closes: number[] };
}

export interface ReportPlayer {
  mint: string;
  symbol: string;
  usdStart: number;
  usdEnd: number;
  /** Share of the team at kick-off. */
  weight: number;
  /** Return over the window and return over the opponent's. */
  ret: number;
  excess: number;
  goals: number;
}

export interface ReportEvent {
  minute: number;
  at: number;
  side: 'us' | 'them';
  /** Scorer for us; for them, the holding that lost the ball (most lost). */
  symbol: string;
  /** Moves since the last goal, as fractions. */
  playerMove: number;
  teamMove: number;
  benchMove: number;
  stoppage: boolean;
  score: [number, number];
}

export interface Report {
  score: [number, number];
  result: 'win' | 'draw' | 'loss';
  events: ReportEvent[];
  thr: number;
  teamReturn: number;
  benchReturn: number;
  /** Final lead over the opponent (fraction). */
  e: number;
  /** Share of the window the team was ahead (0–1). */
  possession: number;
  valueStart: number;
  valueEnd: number;
  players: ReportPlayer[];
  motm: ReportPlayer | null;
  offThePace: ReportPlayer | null;
  /** E at each grid point, for charts and the clip's momentum bar. */
  lead: number[];
}

const MIN_THR = 0.0025;
/** Total spread of E divided by this sets the threshold: about 2–5 goals on a normal day. */
const THR_DIVISOR = 2.2;
/** Final leads smaller than this are a draw. */
const DRAW_BAND = 0.0005;

const round = (x: number, step: number) => Math.round(x / step) * step;

function stdev(xs: number[]): number {
  if (xs.length < 2) return 0;
  const m = xs.reduce((a, b) => a + b, 0) / xs.length;
  return Math.sqrt(xs.reduce((a, b) => a + (b - m) ** 2, 0) / (xs.length - 1));
}

export function buildReport(input: ReportInput): Report {
  const n = input.at.length;
  if (n < 2) throw new Error('Not enough price history for this window');
  const held = input.holdings.filter((h) => h.closes.length === n && h.closes[0] > 0 && h.closes[n - 1] > 0);
  if (!held.length) throw new Error('None of these holdings have price history for this window');
  const bench = input.benchmark.closes;

  // Start values: today's value scaled back by each price move.
  const start = held.map((h) => h.usd * (h.closes[0] / h.closes[n - 1]));
  const total0 = start.reduce((a, b) => a + b, 0);
  const R = input.at.map((_, t) => held.reduce((s, h, i) => s + start[i] * (h.closes[t] / h.closes[0]), 0) / total0 - 1);
  const B = bench.map((b) => b / bench[0] - 1);
  const E = R.map((r, t) => r - B[t]);

  const steps = E.slice(1).map((x, t) => x - E[t]);
  const spread = stdev(steps) * Math.sqrt(steps.length);
  const thr = Math.max(MIN_THR, round(spread / THR_DIVISOR, 0.0005));

  const contribution = (i: number, from: number, to: number) => (start[i] / total0) * (held[i].closes[to] / held[i].closes[0] - held[i].closes[from] / held[i].closes[0]);
  const playerMove = (i: number, from: number, to: number) => held[i].closes[to] / held[i].closes[from] - 1;
  const goals = new Map<string, number>();
  const events: ReportEvent[] = [];
  const score: [number, number] = [0, 0];
  let anchor = 0;
  let lastT = 0;
  const minuteAt = (t: number) => Math.max(1, Math.min(90, Math.round((t / (n - 1)) * 90)));

  const addEvent = (side: 'us' | 'them', t: number, stoppage: boolean) => {
    const from = Math.min(lastT, t - 1 >= 0 ? t - 1 : 0);
    const order = held.map((_, i) => i).sort((a, b) => contribution(b, from, t) - contribution(a, from, t));
    const i = side === 'us' ? order[0] : order[order.length - 1];
    score[side === 'us' ? 0 : 1]++;
    if (side === 'us') goals.set(held[i].mint, (goals.get(held[i].mint) ?? 0) + 1);
    events.push({
      minute: stoppage ? 90 : minuteAt(t),
      at: input.at[t],
      side,
      symbol: held[i].symbol,
      playerMove: playerMove(i, from, t),
      teamMove: (1 + R[t]) / (1 + R[from]) - 1,
      benchMove: (1 + B[t]) / (1 + B[from]) - 1,
      stoppage,
      score: [score[0], score[1]],
    });
    lastT = t;
  };

  for (let t = 1; t < n; t++) {
    while (E[t] - anchor >= thr) { anchor += thr; addEvent('us', t, false); }
    while (anchor - E[t] >= thr) { anchor -= thr; addEvent('them', t, false); }
  }

  // Full time: the scoreline must agree with the final lead.
  const e = E[n - 1];
  const want = Math.abs(e) < DRAW_BAND ? 'draw' : e > 0 ? 'win' : 'loss';
  const last = n - 1;
  if (want === 'win') while (score[0] <= score[1]) addEvent('us', last, true);
  if (want === 'loss') while (score[1] <= score[0]) addEvent('them', last, true);
  if (want === 'draw') while (score[0] !== score[1]) addEvent(score[0] < score[1] ? 'us' : 'them', last, true);

  const players: ReportPlayer[] = held.map((h, i) => {
    const ret = h.closes[last] / h.closes[0] - 1;
    return {
      mint: h.mint,
      symbol: h.symbol,
      usdStart: start[i],
      usdEnd: h.usd,
      weight: start[i] / total0,
      ret,
      excess: ret - B[last],
      goals: goals.get(h.mint) ?? 0,
    };
  }).sort((a, b) => b.usdEnd - a.usdEnd);
  const byExcess = [...players].sort((a, b) => b.excess - a.excess);

  return {
    score,
    result: want,
    events,
    thr,
    teamReturn: R[last],
    benchReturn: B[last],
    e,
    possession: E.slice(1).filter((x) => x > 0).length / (n - 1),
    valueStart: total0,
    valueEnd: held.reduce((s, h) => s + h.usd, 0),
    players,
    motm: byExcess[0] ?? null,
    offThePace: byExcess.length > 1 ? byExcess[byExcess.length - 1] : null,
    lead: E,
  };
}

/** Puts candle closes on a shared grid, carrying the last known price forward (and the first one back). */
export function alignToGrid(grid: readonly number[], points: readonly [number, number][]): number[] | null {
  if (!points.length) return null;
  const sorted = [...points].sort((a, b) => a[0] - b[0]);
  const out: number[] = [];
  let j = 0;
  let last = sorted[0][1];
  for (const t of grid) {
    while (j < sorted.length && sorted[j][0] <= t) last = sorted[j++][1];
    out.push(last);
  }
  return out;
}
