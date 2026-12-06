/** Small, deterministic statistics helpers for the Matchday engine. */

/** Simple returns between consecutive closes: c[i]/c[i-1] - 1. Non-positive closes are skipped. */
export function dailyReturns(closes: readonly number[]): number[] {
  const out: number[] = [];
  for (let i = 1; i < closes.length; i++) {
    const prev = closes[i - 1];
    if (prev > 0 && closes[i] > 0) out.push(closes[i] / prev - 1);
  }
  return out;
}

export function mean(values: readonly number[]): number {
  if (values.length === 0) return 0;
  let sum = 0;
  for (const v of values) sum += v;
  return sum / values.length;
}

/** Sample standard deviation (n - 1). Zero for fewer than two values. */
export function stdev(values: readonly number[]): number {
  if (values.length < 2) return 0;
  const m = mean(values);
  let sq = 0;
  for (const v of values) sq += (v - m) ** 2;
  return Math.sqrt(sq / (values.length - 1));
}

/** σ30: the standard deviation of daily returns over the last 30 days of closes. */
export function sigma30(dailyCloses: readonly number[]): number {
  return stdev(dailyReturns(dailyCloses.slice(-31)));
}

/**
 * Where [value] sits in [population], 0–1: the share below it plus half the
 * share equal to it, so ties sit in the middle.
 */
export function percentile(population: readonly number[], value: number): number {
  if (population.length === 0) return 0.5;
  let below = 0;
  let equal = 0;
  for (const v of population) {
    if (v < value) below++;
    else if (v === value) equal++;
  }
  return (below + equal / 2) / population.length;
}

/** A 0–1 fraction as a 1–99 rating. */
export function toRating(fraction: number): number {
  const f = Math.min(1, Math.max(0, fraction));
  return Math.round(1 + f * 98);
}

/** Rounds [value] to the nearest multiple of [step]. */
export function roundTo(value: number, step: number): number {
  return Math.round(value / step) * step;
}
