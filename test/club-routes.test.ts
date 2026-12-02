import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({
  rows: [] as any[],
  settings: { enabled: true, monthLabel: 'Decemberi klub', startsAt: '2099-12-02T18:00:00Z', contestantLimit: 2, openMicLimit: 6 } as any,
  patches: [] as { id: string; set?: any; unset?: string[] }[],
  created: [] as any[],
  mail: vi.fn(),
}));

function builder(id: string) {
  const rec: { id: string; set?: any; unset?: string[] } = { id };
  const b: any = {
    ifRevisionId: () => b,
    setIfMissing: () => b,
    set: (v: any) => { rec.set = { ...(rec.set || {}), ...v }; return b; },
    unset: (v: string[]) => { rec.unset = v; return b; },
    commit: async () => { apply(rec); return {}; },
  };
  return { b, rec };
}
function apply(rec: { id: string; set?: any; unset?: string[] }) {
  state.patches.push(rec);
  const r = state.rows.find((x) => x._id === rec.id);
  if (r) { Object.assign(r, rec.set || {}); for (const k of rec.unset || []) delete r[k]; }
}

const fetchMock = vi.hoisted(() => vi.fn());
fetchMock.mockImplementation(async (q: string, params: any = {}) => {
  if (q.includes('upcomingMonthlyContests')) return { monthlyContest: state.settings };
  if (q.includes('array::unique')) return [];
  if (q.includes('contextLabel == $club')) return state.rows.filter((r) => r.contextLabel === params.club);
  if (q.includes('_id == $id][0]{')) return state.rows.find((r) => r._id === params.id) ?? null;
  if (q.includes('_id == $id][0]._id')) return state.created.find((d) => d._id === params.id)?._id ?? null;
  if (q.includes('lower(email) == $email')) return state.rows.filter((r) => r.email.toLowerCase() === params.email && (r.attendance === 'noShow' || r.lateCancel === true));
  return [];
});

vi.mock('sanity:client', () => ({ sanityClient: { fetch: fetchMock } }));
vi.mock('../src/sanity/lib/api', () => ({ getEmailSettings: vi.fn().mockResolvedValue({ applicationsEmail: 'contest@slampoetry.hu' }) }));
vi.mock('../src/lib/mailer', () => ({ sendMail: state.mail, sendMailBatch: vi.fn() }));
vi.mock('../src/sanity/lib/writeClient', () => ({
  writeClient: {
    fetch: fetchMock,
    create: async (doc: any) => { const d = { _id: `new${state.rows.length + 1}`, ...doc }; state.rows.push(d); return d; },
    createIfNotExists: async (doc: any) => { state.created.push(doc); return doc; },
    patch: (id: string) => builder(id).b,
    transaction: () => {
      const recs: any[] = [];
      const tx: any = {
        patch: (id: string, fn: (p: any) => any) => { const { b, rec } = builder(id); fn(b); recs.push(rec); return tx; },
        commit: async () => { recs.forEach(apply); return {}; },
      };
      return tx;
    },
  },
}));

import { POST as monthly } from '../src/pages/api/monthly-contest';
import { GET as cancelGet, POST as cancelPost } from '../src/pages/api/club-cancel';
import { POST as contestMail } from '../src/pages/api/contest-mail';
import { cancelToken } from '../src/lib/clubToken';

const json = (data: any) => ({ request: new Request('http://localhost/api/x', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) }) }) as any;
const sub = (i: number, extra: any = {}) => ({
  _id: `s${i}`, _type: 'formSubmission', kind: 'havi-klub', contextLabel: 'Decemberi klub', name: `Név ${i}`, email: `p${i}@example.hu`,
  entryType: 'Verseny', submittedAt: `2026-11-16T00:0${i}:00Z`, ...extra,
});

beforeEach(() => {
  state.rows = []; state.patches = []; state.created = [];
  state.mail.mockReset(); state.mail.mockResolvedValue({});
  vi.stubEnv('CLUB_CANCEL_SECRET', 'club-secret');
  vi.stubEnv('CONTEST_MAIL_SECRET', 'mail-secret');
});
afterEach(() => vi.unstubAllEnvs());

describe('monthly registration', () => {
  it('confirms a spot from contest@ with a signed cancel link', async () => {
    const res = await monthly(json({ name: 'Géza', email: 'geza@example.hu', entryType: 'verseny', consent: true }));
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ ok: true, status: 'contestant' });
    const confirm = state.mail.mock.calls.map((c) => c[0]).find((m) => m.to === 'geza@example.hu');
    expect(confirm.from).toContain('contest@slampoetry.hu');
    expect(confirm.html).toContain(`/api/club-cancel?id=new1&amp;t=${cancelToken('new1', 'club-secret')}`);
    expect(state.rows[0]).toMatchObject({ initialStatus: 'contestant', contestantLimit: 2, clubStartsAt: '2099-12-02T18:00:00Z' });
  });

  it('puts the entrant on the waitlist when spots are full', async () => {
    state.rows.push(sub(1), sub(2));
    const res = await monthly(json({ name: 'Harmadik', email: 'h@example.hu', entryType: 'verseny', consent: true }));
    expect(await res.json()).toMatchObject({ status: 'waitlist', position: 1 });
    expect(state.rows[2].initialStatus).toBe('waitlist');
  });

  it('suspends someone who did not show up at the previous club', async () => {
    state.rows.push(sub(9, { contextLabel: 'Novemberi klub', email: 'late@example.hu', attendance: 'noShow', attendanceAt: new Date(Date.now() - 5 * 864e5).toISOString() }));
    const res = await monthly(json({ name: 'Késő', email: 'late@example.hu', entryType: 'verseny', consent: true }));
    expect(await res.json()).toMatchObject({ status: 'suspended' });
    expect(state.rows.at(-1)).toMatchObject({ penaltyReason: 'noShow', penaltyClub: 'Novemberi klub' });
    const mail = state.mail.mock.calls.map((c) => c[0]).find((m) => m.to === 'late@example.hu');
    expect(mail.html).not.toContain('club-cancel');
  });
});

describe('cancel link', () => {
  const url = (id: string, t = cancelToken(id, 'club-secret')) => `http://localhost/api/club-cancel?id=${id}&t=${t}`;
  it('only shows a confirmation page on GET, so link scanners cannot cancel', async () => {
    state.rows.push(sub(1), sub(2), sub(3, { initialStatus: 'waitlist' }));
    const res = await cancelGet({ request: new Request(url('s1')) } as any);
    expect(res.status).toBe(200);
    expect(await res.text()).toContain('Igen, lemondom');
    expect(state.patches).toEqual([]);
  });

  it('cancels on POST and promotes the first waitlisted person with an email', async () => {
    state.rows.push(sub(1), sub(2), sub(3, { initialStatus: 'waitlist' }));
    const res = await cancelPost({ request: new Request(url('s1'), { method: 'POST' }) } as any);
    expect(res.status).toBe(200);
    expect(state.rows[0]).toMatchObject({ attendance: 'cancelled', cancelChannel: 'link', lateCancel: false });
    expect(state.rows[2].promotedAt).toBeTruthy();
    const promo = state.mail.mock.calls.map((c) => c[0]).find((m) => m.to === 'p3@example.hu');
    expect(promo.subject).toContain('Felszabadult egy hely');
  });

  it('rejects a forged token', async () => {
    state.rows.push(sub(1));
    const res = await cancelPost({ request: new Request(url('s1', '0'.repeat(32)), { method: 'POST' }) } as any);
    expect(res.status).toBe(400);
    expect(state.patches).toEqual([]);
  });
});

describe('contest@ mail ingest', () => {
  const call = (messages: any[], secret = 'mail-secret') => contestMail({
    request: new Request('http://localhost/api/contest-mail', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${secret}` }, body: JSON.stringify({ messages }) }),
  } as any);

  it('requires the shared secret', async () => {
    expect((await call([], 'wrong')).status).toBe(401);
  });

  it('auto-cancels a clear cancellation from a registered sender and promotes the waitlist', async () => {
    state.rows.push(sub(1), sub(2), sub(3, { initialStatus: 'waitlist' }));
    const res = await call([{ id: 'm1', from: 'Név 1 <P1@example.hu>', subject: 'Lemondás', body: 'Sajnos nem tudok eljönni.', date: '2026-11-20T10:00:00Z', threadUrl: 'https://mail.google.com/mail/u/0/#all/abc' }]);
    expect((await res.json()).results).toEqual([{ id: 'm1', action: 'auto-cancelled' }]);
    expect(state.rows[0]).toMatchObject({ attendance: 'cancelled', cancelChannel: 'email' });
    expect(state.created[0]).toMatchObject({ _type: 'contestMail', fromEmail: 'p1@example.hu', action: 'auto-cancelled', handled: true });
    expect(state.created[0]).not.toHaveProperty('body');
    expect(state.mail.mock.calls.map((c) => c[0].to)).toEqual(expect.arrayContaining(['p1@example.hu', 'p3@example.hu']));
  });

  it('queues uncertain or unknown senders for review and skips internal mail', async () => {
    state.rows.push(sub(1));
    const res = await call([
      { id: 'm2', from: 'p1@example.hu', subject: '', body: 'Lehet, hogy nem tudok eljönni.' },
      { id: 'm3', from: 'idegen@example.hu', subject: 'Lemondás', body: 'Nem tudok eljönni.' },
      { id: 'm4', from: 'Bali <bali@slampoetry.hu>', subject: 'Re: lemondás', body: 'Rendben, lemondtuk.' },
      { id: 'm5', from: 'p1@example.hu', subject: 'Kérdés', body: 'Hánykor kezdődik?' },
    ]);
    expect((await res.json()).results.map((r: any) => r.action)).toEqual(['review', 'review', 'internal', 'ignored']);
    expect(state.rows[0].attendance).toBeUndefined();
  });
});

describe('contest@ mail processed after the cancellation deadline', () => {
  it('judges lateness by when the mail was sent, not when it was processed', async () => {
    const startsAt = new Date(Date.now() + 24 * 3600 * 1000).toISOString();
    state.settings = { ...state.settings, startsAt };
    state.rows.push(sub(1), sub(2));
    const early = new Date(Date.now() - 5 * 24 * 3600 * 1000).toISOString();
    const res = await contestMail({
      request: new Request('http://localhost/api/contest-mail', { method: 'POST', headers: { Authorization: 'Bearer mail-secret' }, body: JSON.stringify({ messages: [
        { id: 'm10', from: 'p1@example.hu', subject: 'Lemondás', body: 'Sajnos nem tudok eljönni.', date: early },
        { id: 'm11', from: 'p2@example.hu', subject: 'Lemondás', body: 'Sajnos nem tudok eljönni.' },
      ] }) }),
    } as any);
    expect((await res.json()).results.map((r: any) => r.action)).toEqual(['auto-cancelled', 'auto-cancelled']);
    expect(state.rows[0]).toMatchObject({ attendance: 'cancelled', lateCancel: false, cancelledAt: early });
    expect(state.rows[1]).toMatchObject({ attendance: 'cancelled', lateCancel: true });
    state.settings = { ...state.settings, startsAt: '2099-12-02T18:00:00Z' };
  });
});

describe('contest@ mail written before the registration', () => {
  it('sends an older cancellation to review instead of cancelling the new registration', async () => {
    state.rows.push(sub(1));
    const before = new Date(Date.parse(state.rows[0].submittedAt) - 3600 * 1000).toISOString();
    const res = await contestMail({
      request: new Request('http://localhost/api/contest-mail', { method: 'POST', headers: { Authorization: 'Bearer mail-secret' }, body: JSON.stringify({ messages: [{ id: 'm12', from: 'p1@example.hu', subject: 'Lemondás', body: 'Sajnos nem tudok eljönni.', date: before }] }) }),
    } as any);
    expect((await res.json()).results).toEqual([{ id: 'm12', action: 'review' }]);
    expect(state.rows[0].attendance).toBeUndefined();
  });
});

describe('contest@ mail after the club night', () => {
  it('does not turn a no-show into a cancellation', async () => {
    state.settings = { ...state.settings, startsAt: '2020-01-01T18:00:00Z' };
    state.rows.push(sub(1, { attendance: 'noShow', attendanceAt: '2020-01-01T22:00:00Z' }));
    const res = await contestMail({
      request: new Request('http://localhost/api/contest-mail', { method: 'POST', headers: { Authorization: 'Bearer mail-secret' }, body: JSON.stringify({ messages: [{ id: 'm9', from: 'p1@example.hu', subject: '', body: 'Bocsi, nem tudtam eljönni.' }] }) }),
    } as any);
    expect((await res.json()).results).toEqual([{ id: 'm9', action: 'review' }]);
    expect(state.rows[0].attendance).toBe('noShow');
    state.settings = { ...state.settings, startsAt: '2099-12-02T18:00:00Z' };
  });
});
