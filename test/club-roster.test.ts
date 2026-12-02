import { describe, expect, it } from 'vitest';
import {
  cancelDeadline, classifyMail, computeRoster, extractEmail, isInternalSender, isLateCancel, pendingPromotions,
  penaltyFor, statusOf, stripQuoted, type RosterRow,
} from '../src/lib/clubRoster';
import { cancelToken, cancelUrl, verifyCancelToken } from '../src/lib/clubToken';
import { cancelRule, confirmationMail, promotionMail } from '../src/lib/clubMail';
import { buildAttendees, closeTargets, type CheckInRow } from '../src/lib/checkIn';

const row = (i: number, extra: Partial<RosterRow> = {}): RosterRow => ({
  _id: `s${i}`, name: `Név ${i}`, email: `p${i}@example.hu`, entryType: 'Verseny',
  submittedAt: `2026-11-16T00:${String(i).padStart(2, '0')}:00Z`, ...extra,
});

describe('roster', () => {
  it('fills spots in submission order and puts the rest on the waitlist, separately for open mic', () => {
    const rows = [...[1, 2, 3, 4].map((i) => row(i)), row(5, { entryType: 'Open mic' }), row(6, { entryType: 'Open mic' })];
    const r = computeRoster(rows, { contest: 3, openMic: 1 });
    expect(r.contestants.map((p) => p.ids[0])).toEqual(['s1', 's2', 's3']);
    expect(r.waitlist.map((p) => p.ids[0])).toEqual(['s4']);
    expect(r.openMic.map((p) => p.ids[0])).toEqual(['s5']);
    expect(statusOf(r, 'p6@example.hu')).toEqual({ status: 'waitlist', queue: 'openmic', position: 1 });
  });

  it('moves the first waitlisted person in after a cancellation and flags them for a promotion mail', () => {
    const rows = [row(1, { attendance: 'cancelled', attendanceAt: '2026-11-20T10:00:00Z' }), row(2), row(3, { initialStatus: 'waitlist' })];
    const r = computeRoster(rows, { contest: 2 });
    expect(r.contestants.map((p) => p.ids[0])).toEqual(['s2', 's3']);
    expect(pendingPromotions(r).map((p) => p.ids[0])).toEqual(['s3']);
    expect(pendingPromotions(computeRoster([...rows.slice(0, 2), { ...rows[2], promotedAt: '2026-11-20T10:01:00Z' }], { contest: 2 }))).toEqual([]);
  });

  it('treats one email as one person and re-registration after cancelling as joining at the end', () => {
    const rows = [
      row(1, { attendance: 'cancelled', attendanceAt: '2026-11-17T00:00:00Z' }),
      row(2), row(3),
      { ...row(4), email: 'P1@example.hu', submittedAt: '2026-11-18T00:00:00Z' },
    ];
    const r = computeRoster(rows, { contest: 2 });
    expect(r.contestants.map((p) => p.ids[0])).toEqual(['s2', 's3']);
    expect(statusOf(r, 'p1@example.hu')).toEqual({ status: 'waitlist', queue: 'contest', position: 1 });
  });

  it('keeps a suspended entrant out until waived, then queues them at the end', () => {
    const rows = [row(1, { penaltyReason: 'noShow', penaltyClub: 'Novemberi klub' }), row(2), row(3)];
    let r = computeRoster(rows, { contest: 2 });
    expect(r.contestants.map((p) => p.ids[0])).toEqual(['s2', 's3']);
    expect(statusOf(r, 'p1@example.hu')).toEqual({ status: 'suspended', reason: 'noShow', club: 'Novemberi klub' });
    r = computeRoster([{ ...rows[0], penaltyWaivedAt: '2026-11-20T00:00:00Z' }, rows[1], rows[2]], { contest: 2 });
    expect(r.waitlist.map((p) => p.ids[0])).toEqual(['s1']);
  });

  it('has no waitlist without a limit', () => {
    expect(computeRoster([1, 2, 3].map((i) => row(i))).waitlist).toEqual([]);
  });
});

describe('deadline: 2 days before the club night, 20:00 Budapest time', () => {
  it('handles winter and summer time', () => {
    expect(cancelDeadline('2026-12-02T18:00:00Z')).toBe('2026-11-30T19:00:00.000Z');
    expect(cancelDeadline('2026-06-03T17:00:00Z')).toBe('2026-06-01T18:00:00.000Z');
    expect(cancelDeadline('2026-03-31T17:00:00Z')).toBe('2026-03-29T18:00:00.000Z');
    expect(cancelDeadline(undefined)).toBeNull();
  });
  it('flags a cancellation after the deadline only', () => {
    expect(isLateCancel('2026-11-30T18:59:00Z', '2026-12-02T18:00:00Z')).toBe(false);
    expect(isLateCancel('2026-11-30T19:00:01Z', '2026-12-02T18:00:00Z')).toBe(true);
    expect(isLateCancel('2026-11-30T19:00:01Z', null)).toBeUndefined();
  });
  it('names the concrete deadline in the rule text', () => {
    expect(cancelRule('2026-12-02T18:00:00Z')).toContain('november 30., hétfő 20:00-ig');
    expect(cancelRule(null)).toContain('2 nappal');
  });
});

describe('penalty for the next club night', () => {
  const now = new Date('2026-12-10T00:00:00Z');
  it('applies after a no-show or a late cancel at another recent club, for open mic too', () => {
    expect(penaltyFor([{ contextLabel: 'Decemberi klub', entryType: 'Open mic', attendance: 'noShow', attendanceAt: '2026-12-02T22:00:00Z' }], 'Januári klub', now))
      .toEqual({ reason: 'noShow', club: 'Decemberi klub' });
    expect(penaltyFor([{ contextLabel: 'Decemberi klub', attendance: 'cancelled', lateCancel: true, attendanceAt: '2026-12-01T10:00:00Z' }], 'Januári klub', now)?.reason).toBe('lateCancel');
  });
  it('ignores timely cancels, the same club and old history', () => {
    expect(penaltyFor([{ contextLabel: 'Decemberi klub', attendance: 'cancelled', lateCancel: false, attendanceAt: '2026-11-28T10:00:00Z' }], 'Januári klub', now)).toBeNull();
    expect(penaltyFor([{ contextLabel: 'Januári klub', attendance: 'noShow', attendanceAt: '2026-12-02T22:00:00Z' }], 'Januári klub', now)).toBeNull();
    expect(penaltyFor([{ contextLabel: 'Szeptemberi klub', attendance: 'noShow', attendanceAt: '2026-09-23T22:00:00Z' }], 'Januári klub', now)).toBeNull();
  });
});

describe('cancel link', () => {
  it('is bound to the submission and secret', () => {
    const t = cancelToken('sub1', 'secret');
    expect(verifyCancelToken('sub1', t, 'secret')).toBe(true);
    expect(verifyCancelToken('sub2', t, 'secret')).toBe(false);
    expect(verifyCancelToken('sub1', t, 'other')).toBe(false);
    expect(verifyCancelToken('sub1', 'x', 'secret')).toBe(false);
    expect(cancelUrl('https://slampoetry.hu', 'sub1', 'secret')).toBe(`https://slampoetry.hu/api/club-cancel?id=sub1&t=${t}`);
  });
});

describe('contest@ mail classification', () => {
  it('recognises clear cancellations', () => {
    expect(classifyMail('Lemondás', 'Sziasztok, sajnos nem tudok eljönni szerdán.')).toEqual({ kind: 'cancel', confident: true });
    expect(classifyMail('Re: Havi klub', 'Szia! Le kell mondanom a jelentkezésem, beteg lettem.')).toEqual({ kind: 'cancel', confident: true });
    expect(classifyMail('', 'Mégsem jövök, bocsi')).toEqual({ kind: 'cancel', confident: true });
  });
  it('sends uncertain or questioning mails to review', () => {
    expect(classifyMail('', 'Lehet, hogy nem tudok eljönni, holnap szólok.')).toEqual({ kind: 'cancel', confident: false });
    expect(classifyMail('', 'Hogyan tudom lemondani a jelentkezést?')).toEqual({ kind: 'cancel', confident: false });
  });
  it('ignores the quoted part of a reply', () => {
    const body = 'Köszi, ott leszek!\n\n2026. nov. 20. 10:00 Slam Poetry <contest@slampoetry.hu> írta:\n> Ha nem tudsz jönni, mondd le.';
    expect(stripQuoted(body)).toBe('Köszi, ott leszek!');
    expect(classifyMail('Re: Bekerültél', body).kind).toBe('other');
  });
  it('detects email registrations and internal senders', () => {
    expect(classifyMail('Jelentkezés', 'Szeretnék jelentkezni a decemberi versenyre.').kind).toBe('register');
    expect(isInternalSender('Bali@SlamPoetry.hu')).toBe(true);
    expect(isInternalSender('slampoetrybudapest@gmail.com')).toBe(true);
    expect(isInternalSender('valaki@gmail.com')).toBe(false);
    expect(extractEmail('Kovács Géza <Geza@Example.hu>')).toBe('geza@example.hu');
  });
});

describe('participant mails', () => {
  const base = { name: 'Géza', club: '2026. decemberi klub', startsAt: '2026-12-02T18:00:00Z', contactEmail: 'contest@slampoetry.hu', cancelLink: 'https://slampoetry.hu/api/club-cancel?id=a&t=b' };
  it('confirms a spot with the deadline and the cancel button', () => {
    const m = confirmationMail({ ...base, status: { status: 'contestant' } });
    expect(m.subject).toContain('Bekerültél a versenyzők közé');
    expect(m.html).toContain('november 30., hétfő 20:00-ig');
    expect(m.html).toContain('Lemondom a jelentkezésemet');
    expect(m.html).toContain('a következő klubestre nem nevezhet');
  });
  it('tells the waitlist position and the suspension reason', () => {
    expect(confirmationMail({ ...base, status: { status: 'waitlist', queue: 'contest', position: 2 } }).subject).toContain('verseny, 2. hely');
    const s = confirmationMail({ ...base, cancelLink: undefined, status: { status: 'suspended', reason: 'lateCancel', club: 'Novemberi klub' } });
    expect(s.html).toContain('Novemberi klub');
    expect(s.html).not.toContain('Lemondom');
  });
  it('announces a promotion with the right queue and escapes names', () => {
    const m = promotionMail({ ...base, name: '<b>X</b>', openMic: true });
    expect(m.html).toContain('bekerültél az open micre');
    expect(m.html).not.toContain('<b>X</b>');
  });
});

describe('check-in sections', () => {
  const r = (i: number, extra: Partial<CheckInRow> = {}): CheckInRow => ({ ...row(i), kind: 'havi-klub', contextLabel: 'Klub', ...extra });
  it('splits people into spots and waitlist and never marks the waitlist as no-show', () => {
    const attendees = buildAttendees([r(1), r(2), r(3), r(4, { attendance: 'cancelled', attendanceAt: '2026-12-01T20:00:00Z', lateCancel: true })], 'Klub', { contest: 2 });
    const by = Object.fromEntries(attendees.map((a) => [a.email, a]));
    expect(by['p1@example.hu'].section).toBe('contest');
    expect(by['p3@example.hu']).toMatchObject({ section: 'waitlist', position: 1 });
    expect(by['p4@example.hu']).toMatchObject({ section: 'cancelled', lateCancel: true });
    expect(closeTargets(attendees).map((a) => a.email).sort()).toEqual(['p1@example.hu', 'p2@example.hu']);
  });
});
