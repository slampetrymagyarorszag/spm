/**
 * Havi klub beléptetése: a jelentkezésekből (formSubmission) ajtónál használható névsor.
 * Ugyanaz az ember többször is beküldhette a jelentkezést; ezeket egy főként kezeljük,
 * de az eredeti beküldések mind megmaradnak, és mindegyik megkapja a részvételi állapotot.
 */

import { computeRoster, type Limits, type RosterRow } from './clubRoster';

export type Attendance = 'arrived' | 'cancelled' | 'noShow';
export type CheckInRow = RosterRow & {
  kind?: string;
  contextLabel?: string;
  attendance?: Attendance;
  cancelChannel?: 'link' | 'email' | 'manual';
  clubStartsAt?: string;
  contestantLimit?: number;
  openMicLimit?: number;
};
export type Section = 'contest' | 'openmic' | 'waitlist' | 'openmicWaitlist' | 'suspended' | 'cancelled';
export const SECTION_LABELS: Record<Section, string> = {
  contest: 'Versenyzők',
  openmic: 'Open mic',
  waitlist: 'Várólista — verseny',
  openmicWaitlist: 'Várólista — open mic',
  suspended: 'Felfüggesztve (az előző klub miatt)',
  cancelled: 'Lemondták',
};
export const SECTION_ORDER: Section[] = ['contest', 'openmic', 'waitlist', 'openmicWaitlist', 'suspended', 'cancelled'];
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
  /** Hány KORÁBBI havi klubon mondta le a határidő után. */
  priorLateCancels: number;
  section: Section;
  /** Várólistán hányadik. */
  position?: number;
  lateCancel?: boolean;
  cancelChannel?: CheckInRow['cancelChannel'];
  penaltyReason?: RosterRow['penaltyReason'];
  penaltyClub?: string;
  promotedAt?: string;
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

/**
 * Az adott klub névsora, egy ember egy sorban. A szekció (versenyző, várólista stb.) a
 * jelentkezési sorrendből és a létszámból jön, ugyanúgy, mint a szerveren.
 */
export function buildAttendees(rows: CheckInRow[], club: string, limits: Limits = {}): Attendee[] {
  const clubRows = rows.filter((r) => r.kind === 'havi-klub' && clubLabel(r) === club);
  const people = new Map<string, Attendee>();
  for (const r of [...clubRows].sort((a, b) => (a.submittedAt || '').localeCompare(b.submittedAt || ''))) {
    const key = personKey(r);
    const p = people.get(key) ?? {
      key, name: '', email: String(r.email || '').trim(), entryType: '', ids: [], submissions: 0,
      firstSubmittedAt: r.submittedAt, priorNoShows: 0, priorLateCancels: 0, sameNameElsewhere: false, section: 'contest' as Section,
    };
    p.ids.push(r._id);
    p.submissions++;
    // A legutóbbi beküldés neve és típusa a mérvadó (pl. javította a nevét).
    if (r.name?.trim()) p.name = r.name.trim();
    if (r.entryType?.trim()) p.entryType = r.entryType.trim();
    if (r.attendance && (!p.statusAt || (r.attendanceAt || '') >= p.statusAt)) {
      p.status = r.attendance;
      p.statusAt = r.attendanceAt || '';
      p.lateCancel = r.attendance === 'cancelled' ? r.lateCancel : undefined;
      p.cancelChannel = r.attendance === 'cancelled' ? r.cancelChannel : undefined;
    } else if (!r.attendance && p.status === 'cancelled' && (r.submittedAt || '') > (p.statusAt || '')) {
      // Lemondás után újra jelentkezett.
      p.status = undefined; p.statusAt = r.submittedAt; p.lateCancel = undefined; p.cancelChannel = undefined;
    }
    if (r.penaltyReason) { p.penaltyReason = r.penaltyReason; p.penaltyClub = r.penaltyClub; }
    if (r.promotedAt) p.promotedAt = r.promotedAt;
    people.set(key, p);
  }
  const prior = priorNoShowCounts(rows, club);
  const priorLate = priorLateCancelCounts(rows, club);
  const roster = computeRoster(clubRows, limits);
  const sectionOf = new Map<string, { section: Section; position?: number }>();
  roster.contestants.forEach((x) => sectionOf.set(x.key, { section: 'contest' }));
  roster.openMic.forEach((x) => sectionOf.set(x.key, { section: 'openmic' }));
  roster.waitlist.forEach((x, i) => sectionOf.set(x.key, { section: 'waitlist', position: i + 1 }));
  roster.openMicWaitlist.forEach((x, i) => sectionOf.set(x.key, { section: 'openmicWaitlist', position: i + 1 }));
  roster.suspended.forEach((x) => sectionOf.set(x.key, { section: 'suspended' }));
  roster.cancelled.forEach((x) => sectionOf.set(x.key, { section: 'cancelled' }));
  const list = [...people.values()].map((p) => ({
    ...p, ...(sectionOf.get(p.key) ?? { section: 'contest' as Section }),
    name: p.name || p.email || 'Névtelen', priorNoShows: prior.get(p.key) ?? 0, priorLateCancels: priorLate.get(p.key) ?? 0,
  }));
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

/** Személyenként: hány MÁSIK havi klubon mondta le a határidő után. */
export function priorLateCancelCounts(rows: CheckInRow[], excludeClub: string): Map<string, number> {
  const clubsByPerson = new Map<string, Set<string>>();
  for (const r of rows) {
    if (r.kind !== 'havi-klub' || r.attendance !== 'cancelled' || r.lateCancel !== true) continue;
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
 * Az est lezárásakor „nem jött el” jelölést kapók: akiknek helyük volt (versenyző vagy
 * open mic), nincs állapotuk, és nincs jelölt azonos nevű párjuk sem (a más emailcímmel
 * jelentkezett ugyanazon ember miatt). A várólistásokat és a felfüggesztetteket nem jelöljük.
 */
export function closeTargets(attendees: Attendee[]): Attendee[] {
  const handledNames = new Set(attendees.filter((a) => a.status).map((a) => nameKey(a.name)));
  return attendees.filter((a) => (a.section === 'contest' || a.section === 'openmic') && !a.status && !handledNames.has(nameKey(a.name)));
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
