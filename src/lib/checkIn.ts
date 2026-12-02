/**
 * Havi klub beléptetése: a jelentkezésekből (formSubmission) ajtónál használható névsor.
 * Ugyanaz az ember többször is beküldhette a jelentkezést; ezeket egy főként kezeljük,
 * de az eredeti beküldések mind megmaradnak, és mindegyik megkapja a részvételi állapotot.
 */

export type Attendance = 'arrived' | 'cancelled' | 'noShow';
export type CheckInRow = {
  _id: string;
  kind?: string;
  name?: string;
  email?: string;
  entryType?: string;
  contextLabel?: string;
  submittedAt?: string;
  attendance?: Attendance;
  attendanceAt?: string;
};
export type Attendee = {
  key: string;
  name: string;
  email: string;
  entryType: string;
  ids: string[];
  submissions: number;
  firstSubmittedAt?: string;
  status?: Attendance;
  statusAt?: string;
  /** Hány KORÁBBI havi klubról maradt távol lemondás nélkül. */
  priorNoShows: number;
  /** Ugyanilyen nevű, de más emailcímű sor is van: valószínűleg ugyanaz az ember. */
  sameNameElsewhere: boolean;
};

export const ATTENDANCE_LABELS: Record<Attendance, string> = {
  arrived: 'Megérkezett',
  cancelled: 'Lemondta',
  noShow: 'Nem jött el (nem mondta le)',
};

export const clubLabel = (row: { contextLabel?: string }) => row.contextLabel?.trim().normalize() || '';
const personKey = (row: CheckInRow) => {
  const email = String(row.email || '').trim().toLowerCase();
  return email || `nev:${String(row.name || '').trim().toLowerCase()}`;
};

/** Választható klubok, a legutóbbi jelentkezés szerint csökkenő sorrendben. */
export function clubChoices(rows: CheckInRow[]): { label: string; count: number; lastAt: string }[] {
  const map = new Map<string, { count: number; people: Set<string>; lastAt: string }>();
  for (const r of rows) {
    if (r.kind !== 'havi-klub') continue;
    const label = clubLabel(r);
    if (!label) continue;
    const entry = map.get(label) ?? { count: 0, people: new Set<string>(), lastAt: '' };
    entry.people.add(personKey(r));
    entry.count = entry.people.size;
    if ((r.submittedAt || '') > entry.lastAt) entry.lastAt = r.submittedAt || '';
    map.set(label, entry);
  }
  return [...map.entries()]
    .map(([label, v]) => ({ label, count: v.count, lastAt: v.lastAt }))
    .sort((a, b) => b.lastAt.localeCompare(a.lastAt));
}

/** Az adott klub névsora, egy ember egy sorban, név szerint rendezve. */
export function buildAttendees(rows: CheckInRow[], club: string): Attendee[] {
  const clubRows = rows.filter((r) => r.kind === 'havi-klub' && clubLabel(r) === club);
  const people = new Map<string, Attendee>();
  for (const r of [...clubRows].sort((a, b) => (a.submittedAt || '').localeCompare(b.submittedAt || ''))) {
    const key = personKey(r);
    const p = people.get(key) ?? {
      key, name: '', email: String(r.email || '').trim(), entryType: '', ids: [], submissions: 0,
      firstSubmittedAt: r.submittedAt, priorNoShows: 0, sameNameElsewhere: false,
    };
    p.ids.push(r._id);
    p.submissions++;
    // A legutóbbi beküldés neve és típusa a mérvadó (pl. javította a nevét).
    if (r.name?.trim()) p.name = r.name.trim();
    if (r.entryType?.trim()) p.entryType = r.entryType.trim();
    if (r.attendance && (!p.statusAt || (r.attendanceAt || '') >= p.statusAt)) {
      p.status = r.attendance;
      p.statusAt = r.attendanceAt || '';
    }
    people.set(key, p);
  }
  const prior = priorNoShowCounts(rows, club);
  const list = [...people.values()].map((p) => ({ ...p, name: p.name || p.email || 'Névtelen', priorNoShows: prior.get(p.key) ?? 0 }));
  const byName = new Map<string, number>();
  for (const p of list) byName.set(nameKey(p.name), (byName.get(nameKey(p.name)) ?? 0) + 1);
  return list
    .map((p) => ({ ...p, sameNameElsewhere: (byName.get(nameKey(p.name)) ?? 0) > 1 }))
    .sort((a, b) => a.name.localeCompare(b.name, 'hu'));
}

/** Személyenként: hány MÁSIK havi klubon jelölték „nem jött el”-nek. */
export function priorNoShowCounts(rows: CheckInRow[], excludeClub: string): Map<string, number> {
  const clubsByPerson = new Map<string, Set<string>>();
  for (const r of rows) {
    if (r.kind !== 'havi-klub' || r.attendance !== 'noShow') continue;
    const club = clubLabel(r);
    if (!club || club === excludeClub) continue;
    const key = personKey(r);
    const set = clubsByPerson.get(key) ?? new Set<string>();
    set.add(club);
    clubsByPerson.set(key, set);
  }
  return new Map([...clubsByPerson.entries()].map(([k, v]) => [k, v.size]));
}

const nameKey = (n: string) => n.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, ' ').trim();

/**
 * Az est lezárásakor „nem jött el” jelölést kapók: akiknek nincs állapotuk, és nincs
 * jelölt azonos nevű párjuk sem (a más emailcímmel jelentkezett ugyanazon ember miatt).
 */
export function closeTargets(attendees: Attendee[]): Attendee[] {
  const handledNames = new Set(attendees.filter((a) => a.status).map((a) => nameKey(a.name)));
  return attendees.filter((a) => !a.status && !handledNames.has(nameKey(a.name)));
}

export function attendanceSummary(attendees: Attendee[]) {
  const count = (s?: Attendance) => attendees.filter((a) => a.status === s).length;
  return {
    total: attendees.length,
    arrived: count('arrived'),
    cancelled: count('cancelled'),
    noShow: count('noShow'),
    pending: count(undefined),
  };
}

/** Kereső: név vagy email részlete, ékezettől és kis-nagybetűtől függetlenül. */
export function matchesSearch(a: Attendee, query: string): boolean {
  const fold = (s: string) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
  const q = fold(query.trim());
  return !q || fold(`${a.name} ${a.email}`).includes(q);
}
