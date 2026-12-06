/**
 * Scouting-card ratings, 1–99 (spec §4.7). Cosmetic only: nothing in a match
 * reads them. Each is a percentile within the eligible pool, except FORM,
 * which scores the last five sessions against the market.
 */
import type { Tier } from '../config.js';
import { percentile, toRating } from './stats.js';

export interface RatingInput {
  id: string;
  tier: Tier;
  /** 7-day return, a fraction. */
  return7d: number;
  volume24hUsd: number;
  /** Average daily volume over the last 7 days. */
  avgVolume7dUsd: number;
  sigma30: number;
  /** Return over the market for each of the last five sessions, oldest first. */
  lastFiveExcess: number[];
}

export type FormResult = 'W' | 'D' | 'L';

export interface Ratings {
  pac: number;
  sho: number;
  def: number;
  form: number;
  /** e.g. "WWDLW", oldest first. */
  formString: string;
  ovr: number;
}

const OVR_WEIGHTS: Record<Tier, { def: number; form: number; pac: number; sho: number }> = {
  blue_chip: { def: 0.4, form: 0.3, pac: 0.15, sho: 0.15 },
  balanced: { def: 0.25, form: 0.25, pac: 0.25, sho: 0.25 },
  momentum: { pac: 0.35, sho: 0.35, form: 0.2, def: 0.1 },
};

/** W beats the market by more than a quarter of a daily σ, L trails it by as much. */
export function formResult(excess: number, sigmaDaily: number): FormResult {
  const band = 0.25 * sigmaDaily;
  if (excess > band) return 'W';
  if (excess < -band) return 'L';
  return 'D';
}

/** W=3, D=1, L=0 over five sessions, scaled to 1–99. */
export function formScore(results: readonly FormResult[]): number {
  if (results.length === 0) return toRating(0.5);
  const points = results.reduce((sum, r) => sum + (r === 'W' ? 3 : r === 'D' ? 1 : 0), 0);
  return toRating(points / (3 * results.length));
}

/** Ratings for the whole pool at once, since every rating but FORM is relative. */
export function rateAll(pool: readonly RatingInput[]): Map<string, Ratings> {
  const pace = pool.map((a) => a.return7d);
  const shooting = pool.map(volumeSurge);
  const steadiness = pool.map((a) => a.sigma30);

  const out = new Map<string, Ratings>();
  for (const a of pool) {
    const pac = toRating(percentile(pace, a.return7d));
    const sho = toRating(percentile(shooting, volumeSurge(a)));
    const def = toRating(1 - percentile(steadiness, a.sigma30));
    const results = a.lastFiveExcess.slice(-5).map((e) => formResult(e, a.sigma30));
    const form = formScore(results);
    const w = OVR_WEIGHTS[a.tier];
    const ovr = Math.round(w.def * def + w.form * form + w.pac * pac + w.sho * sho);
    out.set(a.id, { pac, sho, def, form, formString: results.join(''), ovr });
  }
  return out;
}

function volumeSurge(a: RatingInput): number {
  return a.avgVolume7dUsd > 0 ? a.volume24hUsd / a.avgVolume7dUsd : 0;
}
