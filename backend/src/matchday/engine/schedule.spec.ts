import { nextSessions, sessionAt, sessionFor } from './schedule.js';

describe('schedule', () => {
  it('runs a winter session 14:30–21:00 UTC', () => {
    const s = sessionFor('2026-12-07');
    expect(s).not.toBeNull();
    expect(new Date(s!.kickoff).toISOString()).toBe('2026-12-07T14:30:00.000Z');
    expect(new Date(s!.fulltime).toISOString()).toBe('2026-12-07T21:00:00.000Z');
  });

  it('follows daylight saving in summer', () => {
    expect(new Date(sessionFor('2027-06-01')!.kickoff).toISOString()).toBe('2027-06-01T13:30:00.000Z');
  });

  it('skips weekends and US market holidays', () => {
    expect(sessionFor('2026-12-05')).toBeNull(); // Saturday
    expect(sessionFor('2026-12-25')).toBeNull(); // Christmas
    const from = Date.UTC(2026, 11, 23, 22, 0); // Wed after the close
    expect(nextSessions(from, 3).map((s) => s.date)).toEqual(['2026-12-24', '2026-12-28', '2026-12-29']);
  });

  it('does not count a session already in play as next', () => {
    const inPlay = Date.UTC(2026, 11, 7, 16, 0);
    expect(sessionAt(inPlay)?.date).toBe('2026-12-07');
    expect(nextSessions(inPlay, 1)[0].date).toBe('2026-12-08');
    expect(sessionAt(Date.UTC(2026, 11, 7, 21, 0))).toBeNull();
  });
});
