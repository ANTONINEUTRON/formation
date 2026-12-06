/**
 * Matchday sessions: one US trading session (9:30am–4pm ET) on each weekday
 * the market is open. Each session is the next matchday of every league.
 */
import { etDay, etTime } from '../../domain/calendar.js';
import { SESSION, US_MARKET_HOLIDAYS } from '../config.js';

const DAY = 86_400_000;

export interface Session {
  /** ET calendar date, YYYY-MM-DD. */
  date: string;
  kickoff: number;
  fulltime: number;
}

function isoDate(day: number): string {
  return new Date(day * DAY).toISOString().slice(0, 10);
}

/** True when [day] (ET, days since epoch) is a weekday the market is open. */
function isTradingDay(day: number, holidays: ReadonlySet<string>): boolean {
  const weekday = (day + 4) % 7; // 0 = Sunday; the epoch was a Thursday
  return weekday >= 1 && weekday <= 5 && !holidays.has(isoDate(day));
}

function sessionOn(day: number): Session {
  return {
    date: isoDate(day),
    kickoff: etTime(day, SESSION.open).getTime(),
    fulltime: etTime(day, SESSION.close).getTime(),
  };
}

/** The session on ET date [date], or null if the market is closed. */
export function sessionFor(date: string, holidays: readonly string[] = US_MARKET_HOLIDAYS): Session | null {
  const [y, m, d] = date.split('-').map(Number);
  const day = Math.floor(Date.UTC(y, m - 1, d) / DAY);
  return isTradingDay(day, new Set(holidays)) ? sessionOn(day) : null;
}

/**
 * The next [count] sessions whose kickoff is at or after [from]. A session
 * already in play at [from] is not included.
 */
export function nextSessions(
  from: number,
  count: number,
  holidays: readonly string[] = US_MARKET_HOLIDAYS,
): Session[] {
  const closed = new Set(holidays);
  const out: Session[] = [];
  for (let day = etDay(from); out.length < count; day++) {
    if (!isTradingDay(day, closed)) continue;
    const s = sessionOn(day);
    if (s.kickoff >= from) out.push(s);
  }
  return out;
}

/** The ET calendar date of [at], YYYY-MM-DD. */
export function etDate(at: number): string {
  return isoDate(etDay(at));
}

/** The session in play at [at], if any. */
export function sessionAt(at: number, holidays: readonly string[] = US_MARKET_HOLIDAYS): Session | null {
  const day = etDay(at);
  if (!isTradingDay(day, new Set(holidays))) return null;
  const s = sessionOn(day);
  return at >= s.kickoff && at < s.fulltime ? s : null;
}
