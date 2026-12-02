/**
 * Havi klub névsora: ki versenyez, ki open mices, ki várólistás, ki mondta le, kit
 * függesztettünk fel. Tiszta logika (nincs Sanity- vagy levélküldés), hogy tesztelhető
 * legyen (a Studio böngészőben is betölti, ezért nincs benne Node-specifikus kód); a jelentkezés, a lemondó link, a levélfeldolgozás és a beléptető is ezt használja.
 *
 * A klub szabályai (a Facebook-esemény leírása szerint): jelentkezési sorrendben lehet
 * bekerülni (verseny 16, open mic 6 hely); lemondani a klub előtt 2 nappal 20:00-ig lehet;
 * aki ezután mondja le, vagy lemondás nélkül nem jön el, a következő klubestre nem nevezhet.
 */
export type Queue = 'contest' | 'openmic';
export type PenaltyReason = 'lateCancel' | 'noShow';

export type RosterRow = {
  _id: string;
  name?: string;
  email?: string;
  entryType?: string;
  submittedAt?: string;
  attendance?: 'arrived' | 'cancelled' | 'noShow';
  attendanceAt?: string;
  initialStatus?: 'contestant' | 'waitlist' | 'openmic' | 'suspended';
  promotedAt?: string;
  cancelledAt?: string;
  lateCancel?: boolean;
  /** Az előző klubon késve mondta le vagy nem jött el: ezt a jelentkezését felfüggesztettük. */
  penaltyReason?: PenaltyReason;
  penaltyClub?: string;
  /** A szervező mégis beengedte; ekkor a sor végére kerül. */
  penaltyWaivedAt?: string;
};

export type RosterPerson = {
  key: string;
  name: string;
  email: string;
  ids: string[];
  firstSubmittedAt: string;
  openMic: boolean;
  cancelled: boolean;
  /** Akinek a jelentkezéskor várólistás státuszt írtunk ki. */
  wasWaitlisted: boolean;
  promotedAt?: string;
  penaltyReason?: PenaltyReason;
  penaltyClub?: string;
  penaltyWaived: boolean;
};

export type Limits = { contest?: unknown; openMic?: unknown };

export type Roster = {
  contestants: RosterPerson[];
  /** Sorrendben: az első kerül be, ha felszabadul egy hely. */
  waitlist: RosterPerson[];
  openMic: RosterPerson[];
  openMicWaitlist: RosterPerson[];
  cancelled: RosterPerson[];
  /** Felfüggesztett jelentkezések (az előző klub miatt). */
  suspended: RosterPerson[];
  limit: number | null;
  openMicLimit: number | null;
};

export const DAY_MS = 24 * 60 * 60 * 1000;
export const DEFAULT_CONTEST_LIMIT = 16;
export const DEFAULT_OPEN_MIC_LIMIT = 6;

export const personKey = (row: { email?: string; name?: string }) => {
  const email = String(row.email || '').trim().toLowerCase();
  return email || `nev:${String(row.name || '').trim().toLowerCase()}`;
};

export const isOpenMic = (entryType?: string) => /open\s*mic/i.test(String(entryType || ''));

/** Pozitív egész vagy null (= nincs létszámkorlát, nincs várólista). */
export function normalizeLimit(value: unknown): number | null {
  const n = typeof value === 'string' ? Number(value.trim()) : value;
  return typeof n === 'number' && Number.isInteger(n) && n > 0 ? n : null;
}

/** Egy ember egy sorban; a legutóbbi beküldés neve és típusa a mérvadó. */
export function groupPeople(rows: RosterRow[]): RosterPerson[] {
  const people = new Map<string, RosterPerson & { statusAt: string }>();
  for (const r of [...rows].sort((a, b) => (a.submittedAt || '').localeCompare(b.submittedAt || ''))) {
    const key = personKey(r);
    const p = people.get(key) ?? {
      key, name: '', email: String(r.email || '').trim(), ids: [], firstSubmittedAt: r.submittedAt || '',
      openMic: false, cancelled: false, wasWaitlisted: false, penaltyWaived: false, statusAt: '',
    };
    p.ids.push(r._id);
    if (r.name?.trim()) p.name = r.name.trim();
    if (r.entryType?.trim()) p.openMic = isOpenMic(r.entryType);
    if (r.initialStatus === 'waitlist') p.wasWaitlisted = true;
    if (r.promotedAt && (!p.promotedAt || r.promotedAt < p.promotedAt)) p.promotedAt = r.promotedAt;
    if (r.penaltyReason) { p.penaltyReason = r.penaltyReason; p.penaltyClub = r.penaltyClub; }
    if (r.penaltyWaivedAt) {
      p.penaltyWaived = true;
      if (r.penaltyWaivedAt > p.firstSubmittedAt) p.firstSubmittedAt = r.penaltyWaivedAt;
    }
    // Az utolsó részvételi jelölés dönt (pl. lemondta, majd visszavonták).
    const at = r.attendanceAt || r.cancelledAt || '';
    if (r.attendance && at >= p.statusAt) { p.cancelled = r.attendance === 'cancelled'; p.statusAt = at; }
    // Lemondás után újra jelentkezett: újra aktív, de a sor végére kerül.
    else if (!r.attendance && p.cancelled && (r.submittedAt || '') > p.statusAt) {
      p.cancelled = false;
      p.firstSubmittedAt = r.submittedAt || '';
      p.statusAt = r.submittedAt || '';
    }
    people.set(key, p);
  }
  return [...people.values()].map(({ statusAt, ...p }) => ({ ...p, name: p.name || p.email || 'Névtelen' }));
}

/**
 * Jelentkezési sorrend: az első `limit` le nem mondott jelentkező bekerül, a többi
 * várólistán van. Lemondáskor így automatikusan a várólista eleje lép be.
 */
export function computeRoster(rows: RosterRow[], limits: Limits = {}): Roster {
  const limit = normalizeLimit(limits.contest);
  const openMicLimit = normalizeLimit(limits.openMic);
  const people = groupPeople(rows).sort((a, b) => a.firstSubmittedAt.localeCompare(b.firstSubmittedAt));
  const active = people.filter((p) => !p.cancelled);
  const blocked = (p: RosterPerson) => !!p.penaltyReason && !p.penaltyWaived;
  const split = (list: RosterPerson[], max: number | null) => (max === null ? [list, []] : [list.slice(0, max), list.slice(max)]);
  const [contestants, waitlist] = split(active.filter((p) => !p.openMic && !blocked(p)), limit);
  const [openMic, openMicWaitlist] = split(active.filter((p) => p.openMic && !blocked(p)), openMicLimit);
  return {
    contestants, waitlist, openMic, openMicWaitlist,
    cancelled: people.filter((p) => p.cancelled),
    suspended: active.filter(blocked),
    limit, openMicLimit,
  };
}

export type EntryStatus =
  | { status: 'contestant' }
  | { status: 'openmic' }
  | { status: 'waitlist'; queue: Queue; position: number }
  | { status: 'cancelled' }
  | { status: 'suspended'; reason: PenaltyReason; club?: string };

export function statusOf(roster: Roster, key: string): EntryStatus | null {
  if (roster.contestants.some((p) => p.key === key)) return { status: 'contestant' };
  if (roster.openMic.some((p) => p.key === key)) return { status: 'openmic' };
  const w = roster.waitlist.findIndex((p) => p.key === key);
  if (w !== -1) return { status: 'waitlist', queue: 'contest', position: w + 1 };
  const o = roster.openMicWaitlist.findIndex((p) => p.key === key);
  if (o !== -1) return { status: 'waitlist', queue: 'openmic', position: o + 1 };
  const s = roster.suspended.find((p) => p.key === key);
  if (s) return { status: 'suspended', reason: s.penaltyReason!, club: s.penaltyClub };
  if (roster.cancelled.some((p) => p.key === key)) return { status: 'cancelled' };
  return null;
}

/** Akinek van helye (versenyző vagy open mices). */
export const hasSpot = (roster: Roster, key: string) => [...roster.contestants, ...roster.openMic].some((p) => p.key === key);

/** Akik várólistáról bekerültek, de még nem kaptak róla levelet. */
export function pendingPromotions(roster: Roster): RosterPerson[] {
  return [...roster.contestants, ...roster.openMic].filter((p) => p.wasWaitlisted && !p.promotedAt);
}

// ---- Határidő --------------------------------------------------------------------------

const TZ = 'Europe/Budapest';

/** Az adott pillanat budapesti idő szerinti eltérése az UTC-től, percben. */
function budapestOffsetMinutes(utcMs: number): number {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-GB', {
    timeZone: TZ, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
  }).formatToParts(new Date(utcMs)).map((x) => [x.type, x.value]));
  const asUtc = Date.UTC(+parts.year, +parts.month - 1, +parts.day, +parts.hour, +parts.minute);
  return Math.round((asUtc - Math.floor(utcMs / 60000) * 60000) / 60000);
}

/** A lemondás határideje: a klub napja előtt 2 nappal, budapesti idő szerint 20:00. */
export function cancelDeadline(startsAt?: string | null): string | null {
  const start = startsAt ? Date.parse(startsAt) : NaN;
  if (Number.isNaN(start)) return null;
  const day = new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(start));
  const [y, m, d] = day.split('-').map(Number);
  const wall = Date.UTC(y, m - 1, d - 2, 20, 0);
  // A nyári/téli időszámítás miatt az eltérést a kapott pillanatra újraszámoljuk.
  let utc = wall - budapestOffsetMinutes(wall) * 60000;
  utc = wall - budapestOffsetMinutes(utc) * 60000;
  return new Date(utc).toISOString();
}

/** A határidő utáni lemondás. Kezdési idő nélkül nem dönthető el. */
export function isLateCancel(cancelledAt: string | Date, startsAt?: string | null): boolean | undefined {
  const deadline = cancelDeadline(startsAt);
  const at = typeof cancelledAt === 'string' ? Date.parse(cancelledAt) : cancelledAt.getTime();
  if (!deadline || Number.isNaN(at)) return undefined;
  return at > Date.parse(deadline);
}

export type PenaltyRow = { contextLabel?: string; entryType?: string; attendance?: string; attendanceAt?: string; lateCancel?: boolean };

/**
 * Felfüggesztés oka: a jelentkező egy MÁSIK klubon a határidő után mondta le, vagy
 * lemondás nélkül nem jött el, és ez az elmúlt `windowDays` napban történt (havi klubnál
 * ez az előző klubestet jelenti).
 */
export function penaltyFor(rows: PenaltyRow[], club: string, now = new Date(), windowDays = 40): { reason: PenaltyReason; club: string } | null {
  const since = now.getTime() - windowDays * DAY_MS;
  const hits = rows
    .filter((r) => (r.contextLabel || '').trim() !== club.trim())
    .filter((r) => r.attendance === 'noShow' || (r.attendance === 'cancelled' && r.lateCancel === true))
    .filter((r) => Date.parse(r.attendanceAt || '') >= since)
    .sort((a, b) => (b.attendanceAt || '').localeCompare(a.attendanceAt || ''));
  if (!hits.length) return null;
  return { reason: hits[0].attendance === 'noShow' ? 'noShow' : 'lateCancel', club: (hits[0].contextLabel || '').trim() };
}

// ---- contest@ levelek felismerése ------------------------------------------------------

/** Az idézett (korábbi) levélrész levágása, hogy csak az új szöveget nézzük. */
export function stripQuoted(body: string): string {
  const lines = String(body || '').replace(/\r\n?/g, '\n').split('\n');
  const out: string[] = [];
  for (const line of lines) {
    const t = line.trim();
    if (/^(On .+wrote:|.+ írta:?|-{2,}\s*(Original Message|Eredeti üzenet|Forwarded message|Továbbított üzenet)\s*-{2,}|Feladó:|From:\s)/i.test(t)) break;
    if (t.startsWith('>')) continue;
    out.push(line);
  }
  return out.join('\n').trim();
}

const fold = (s: string) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/\s+/g, ' ');

const CANCEL_PATTERNS = [
  /lemond/, /\ble (kell|kene|szeretnem|szeretnenk|akarom|tudom|fogom) mond/, /visszalep/, /visszavon/, /torol(jetek|jel|ni|j)/, /vegyetek le/, /huzzatok ki/,
  /nem (fogok |tudok |tudnek |tudunk |fogunk |tudtam |tudtunk )?(el ?)?(jonni|menni|ott lenni|resztvenni|reszt venni|fellepni|indulni|versenyezni)/,
  /nem jovok/, /nem leszek ott/, /megsem (jovok|tudok|indulok|megyek)/, /kenytelen vagyok kihagyni/, /ki kell hagynom/,
  /\bcancel/, /can'?t (make it|come|attend)/, /won'?t be able to/,
];
const UNSURE_PATTERNS = [
  /\blehet(,| hogy)/, /\btalan\b/, /nem biztos/, /\besetleg\b/, /meg nem tudom/, /\bha nem\b/, /\bha megsem\b/,
  /hogyan (tudom|lehet) lemond/, /le lehet(-e)? mondani/, /lemondhato/, /\bmaybe\b/, /not sure/,
];
const REGISTER_PATTERNS = [
  /jelentkez(ni|nek|em|nem|tem|ek)/, /szeretnek (indulni|fellepni|versenyezni|jelentkezni|olvasni)/, /\bopen ?mic/, /\bsign ?up/, /\bregist/,
];

export type MailIntent = { kind: 'cancel'; confident: boolean } | { kind: 'register' } | { kind: 'other' };

export function classifyMail(subject: string, body: string): MailIntent {
  const text = fold(`${subject || ''}\n${stripQuoted(body)}`).replace(/\b(re|fw|fwd|valasz|tov):/g, ' ');
  if (CANCEL_PATTERNS.some((re) => re.test(text))) {
    return { kind: 'cancel', confident: !UNSURE_PATTERNS.some((re) => re.test(text)) && !text.includes('?') };
  }
  if (REGISTER_PATTERNS.some((re) => re.test(text))) return { kind: 'register' };
  return { kind: 'other' };
}

/** Saját (szervezői vagy rendszer-) címekről jövő levelek nem lemondások. */
export function isInternalSender(email: string, extra: string[] = []): boolean {
  const e = email.trim().toLowerCase();
  return e.endsWith('@slampoetry.hu') || e === 'slampoetrybudapest@gmail.com' || e.includes('blyworx') || extra.map((x) => x.trim().toLowerCase()).includes(e);
}

export function extractEmail(from: string): string {
  const m = String(from || '').match(/<([^<>\s]+@[^<>\s]+)>/) || String(from || '').match(/([^\s<>"',;]+@[^\s<>"',;]+)/);
  return (m ? m[1] : '').trim().toLowerCase();
}
