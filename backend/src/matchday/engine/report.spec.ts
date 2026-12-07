import { alignToGrid, buildReport, type ReportInput } from './report.js';

const N = 49;
const at = Array.from({ length: N }, (_, i) => 1_000 + i * 900_000);
/** A price path from a list of percentage moves applied at evenly spaced points. */
function path(start: number, f: (t: number) => number): number[] {
  return at.map((_, t) => start * (1 + f(t / (N - 1))));
}

function input(over: Partial<ReportInput> = {}): ReportInput {
  return {
    at,
    holdings: [
      { mint: 'sol', symbol: 'SOL', usd: 600, closes: path(100, (x) => 0.06 * x) },
      { mint: 'jup', symbol: 'JUP', usd: 300, closes: path(1, (x) => -0.02 * x) },
      { mint: 'bonk', symbol: 'BONK', usd: 100, closes: path(0.00002, (x) => 0.1 * Math.sin(x * Math.PI)) },
    ],
    benchmark: { name: 'The market', closes: path(1e12, (x) => 0.01 * x) },
    ...over,
  };
}

describe('buildReport', () => {
  it('scores the wallet against the opponent and agrees with the final lead', () => {
    const r = buildReport(input());
    expect(r.e).toBeCloseTo(r.teamReturn - r.benchReturn, 12);
    expect(r.e).toBeGreaterThan(0);
    expect(r.result).toBe('win');
    expect(r.score[0]).toBeGreaterThan(r.score[1]);
    expect(r.events.at(-1)!.score).toEqual(r.score);
    expect(r.benchReturn).toBeCloseTo(0.01, 9);
  });

  it('values holdings at kick-off from today’s value and their moves', () => {
    const r = buildReport(input());
    const sol = r.players.find((p) => p.symbol === 'SOL')!;
    expect(sol.usdStart).toBeCloseTo(600 / 1.06, 9);
    expect(r.valueEnd).toBeCloseTo(1000, 9);
    expect(r.players.reduce((s, p) => s + p.weight, 0)).toBeCloseTo(1, 12);
    expect(r.motm?.symbol).toBe('SOL');
    expect(r.offThePace?.symbol).toBe('JUP');
  });

  it('credits goals to whoever added most since the last one, and keeps minutes in order', () => {
    const r = buildReport(input());
    for (const ev of r.events.filter((x) => x.side === 'us' && !x.stoppage)) expect(['SOL', 'BONK']).toContain(ev.symbol);
    const minutes = r.events.map((x) => x.minute);
    expect(minutes).toEqual([...minutes].sort((a, b) => a - b));
    expect(minutes.every((m) => m >= 1 && m <= 90)).toBe(true);
    expect(r.players.find((p) => p.symbol === 'SOL')!.goals).toBeGreaterThan(0);
  });

  it('loses when the opponent does better, with goals conceded put on the biggest loser', () => {
    const r = buildReport(input({ benchmark: { name: 'SOL', closes: path(1, (x) => 0.12 * x) } }));
    expect(r.result).toBe('loss');
    expect(r.score[1]).toBeGreaterThan(r.score[0]);
    expect(r.events.filter((x) => x.side === 'them').map((x) => x.symbol)).toContain('JUP');
  });

  it('calls a level finish a draw and evens the score', () => {
    const flat = (v: number) => path(v, () => 0);
    const r = buildReport(input({
      holdings: [{ mint: 'a', symbol: 'A', usd: 100, closes: path(1, (x) => 0.05 * Math.sin(x * Math.PI * 2)) }],
      benchmark: { name: 'Flat', closes: flat(1) },
    }));
    expect(r.result).toBe('draw');
    expect(r.score[0]).toBe(r.score[1]);
  });

  it('measures possession as the share of time ahead', () => {
    const r = buildReport(input());
    expect(r.possession).toBeGreaterThan(0.5);
    expect(r.lead).toHaveLength(N);
  });

  it('refuses a window with no usable history', () => {
    expect(() => buildReport(input({ holdings: [{ mint: 'x', symbol: 'X', usd: 5, closes: [1] }] }))).toThrow(/history/);
  });
});

describe('alignToGrid', () => {
  it('carries prices forward and the first one back', () => {
    expect(alignToGrid([0, 10, 20, 30], [[12, 2], [25, 3]])).toEqual([2, 2, 2, 3]);
    expect(alignToGrid([0, 10], [])).toBeNull();
  });
});
