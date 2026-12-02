import { describe, expect, it } from 'vitest';
import { publicMonthlyContest, resolveMonthlyContest } from '../src/lib/monthlyContestSchedule';

const december = { enabled: true, monthLabel: '2026. decemberi klub', opensAt: '2026-11-15T23:00:00Z', closesAt: '2026-12-02T18:00:00Z' };
const january = { _key: 'jan', monthLabel: '2027. januári klub', opensAt: '2026-12-20T23:00:00Z', closesAt: '2027-01-06T18:00:00Z' };
const february = { _key: 'feb', monthLabel: '2027. februári klub', opensAt: '2027-01-17T23:00:00Z', closesAt: '2027-02-03T18:00:00Z' };
const doc = { monthlyContest: december, upcomingMonthlyContests: [february, january] };
const at = (iso: string) => Date.parse(iso);

describe('monthly contest schedule', () => {
  it('keeps the current club until its successor opens, so check-in still works on the club night', () => {
    const r = resolveMonthlyContest(doc, at('2026-12-02T20:00:00Z'));
    expect(r.current?.monthLabel).toBe(december.monthLabel);
    expect(r.upcoming.map((m) => m.monthLabel)).toEqual([january.monthLabel, february.monthLabel]);
    expect(r.promoted).toBe(false);
  });

  it('switches to the next club at its opening time and enables it', () => {
    const r = resolveMonthlyContest(doc, at('2026-12-20T23:00:00Z'));
    expect(r.current).toMatchObject({ monthLabel: january.monthLabel, enabled: true });
    expect(r.current).not.toHaveProperty('_key');
    expect(r.upcoming.map((m) => m.monthLabel)).toEqual([february.monthLabel]);
    expect(r.promoted).toBe(true);
  });

  it('skips several due clubs in one go', () => {
    expect(resolveMonthlyContest(doc, at('2027-01-20T00:00:00Z')).current?.monthLabel).toBe(february.monthLabel);
  });

  it('does not replace a club whose registration is still running', () => {
    const open = { ...december, closesAt: undefined };
    expect(resolveMonthlyContest({ ...doc, monthlyContest: open }, at('2027-01-20T00:00:00Z')).current?.monthLabel).toBe(december.monthLabel);
  });

  it('treats the old single next-club draft as a scheduled club', () => {
    const r = resolveMonthlyContest({ monthlyContest: december, nextMonthlyContest: january }, at('2026-12-21T10:00:00Z'));
    expect(r.current?.monthLabel).toBe(january.monthLabel);
  });

  it('shows the next scheduled club on the public button once the current one is closed', () => {
    expect(publicMonthlyContest(doc, at('2026-12-10T00:00:00Z'))).toMatchObject({ monthLabel: january.monthLabel, enabled: true, opensAt: january.opensAt });
    expect(publicMonthlyContest(doc, at('2026-11-20T00:00:00Z'))?.monthLabel).toBe(december.monthLabel);
  });
});
