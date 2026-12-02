import { describe, it, expect } from 'vitest';
import { attendanceSummary, buildAttendees, closeTargets, clubChoices, matchesSearch, type CheckInRow } from '../src/lib/checkIn';

const rows: CheckInRow[] = [
  { _id: 'a1', kind: 'havi-klub', contextLabel: 'Decemberi klub', name: 'Kiss Anna', email: 'anna@x.hu', entryType: 'Verseny', submittedAt: '2026-12-01T10:00:00Z' },
  { _id: 'a2', kind: 'havi-klub', contextLabel: 'Decemberi klub', name: 'Kiss Anna Mária', email: 'ANNA@x.hu', entryType: 'Verseny', submittedAt: '2026-12-01T11:00:00Z', attendance: 'arrived', attendanceAt: '2026-12-10T19:00:00Z' },
  { _id: 'b1', kind: 'havi-klub', contextLabel: 'Decemberi klub', name: 'Ábel Béla', email: 'bela@x.hu', entryType: 'Open mic', submittedAt: '2026-12-02T10:00:00Z' },
  { _id: 'b0', kind: 'havi-klub', contextLabel: 'Novemberi klub', name: 'Ábel Béla', email: 'bela@x.hu', submittedAt: '2026-11-02T10:00:00Z', attendance: 'noShow' },
  { _id: 'b00', kind: 'havi-klub', contextLabel: 'Októberi klub', name: 'Ábel Béla', email: 'bela@x.hu', submittedAt: '2026-10-02T10:00:00Z', attendance: 'noShow' },
  { _id: 'c1', kind: 'bajnoksag', contextLabel: 'Decemberi klub', name: 'Bajnoki', email: 'c@x.hu' },
];

describe('beléptetés', () => {
  it('a klubok listája a legfrissebb jelentkezés szerint, fő szerinti számmal', () => {
    expect(clubChoices(rows).map((c) => [c.label, c.count])).toEqual([['Decemberi klub', 2], ['Novemberi klub', 1], ['Októberi klub', 1]]);
  });
  it('az ismételt jelentkezés egy fő, a legutóbbi névvel és mindkét azonosítóval', () => {
    const list = buildAttendees(rows, 'Decemberi klub');
    expect(list.map((a) => a.name)).toEqual(['Ábel Béla', 'Kiss Anna Mária']);
    const anna = list[1];
    expect(anna.ids).toEqual(['a1', 'a2']);
    expect(anna.submissions).toBe(2);
    expect(anna.status).toBe('arrived');
  });
  it('jelzi a korábbi klubokról való lemondás nélküli távolmaradást', () => {
    const bela = buildAttendees(rows, 'Decemberi klub')[0];
    expect(bela.priorNoShows).toBe(2);
    expect(buildAttendees(rows, 'Novemberi klub')[0].priorNoShows).toBe(1);
  });
  it('összesítés és ékezetfüggetlen keresés', () => {
    const list = buildAttendees(rows, 'Decemberi klub');
    expect(attendanceSummary(list)).toEqual({ total: 2, arrived: 1, cancelled: 0, noShow: 0, pending: 1 });
    expect(matchesSearch(list[0], 'abel')).toBe(true);
    expect(matchesSearch(list[0], 'anna')).toBe(false);
  });
  it('jelzi, ha ugyanaz a név más emailcímmel is szerepel', () => {
    const list = buildAttendees([...rows,
      { _id: 'g1', kind: 'havi-klub', contextLabel: 'Decemberi klub', name: 'Kovács Géza', email: 'g@freemail.hu' },
      { _id: 'g2', kind: 'havi-klub', contextLabel: 'Decemberi klub', name: 'kovacs  geza', email: 'g@gmail.com' },
    ], 'Decemberi klub');
    expect(list.filter((a) => a.sameNameElsewhere).map((a) => a.email).sort()).toEqual(['g@freemail.hu', 'g@gmail.com']);
    expect(list.find((a) => a.name === 'Ábel Béla')?.sameNameElsewhere).toBe(false);
    // Ha az egyik Kovács Géza megérkezett, a másik sor nem kap „nem jött el” jelölést.
    const marked = list.map((a) => (a.email === 'g@gmail.com' ? { ...a, status: 'arrived' as const } : a));
    expect(closeTargets(marked).map((a) => a.name)).toEqual(['Ábel Béla']);
  });
});
