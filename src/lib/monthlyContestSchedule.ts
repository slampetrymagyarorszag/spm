// Havi klub ütemezése: az aktuális klub mellett előre felvehető a következő klubok sora.
// A váltás futásidőben történik (nincs időzített feladat): amint az aktuális klub jelentkezése
// lezárult és a következő ütemezett klub nyitási ideje elérkezett, az lesz az aktuális.

export type MonthlyContest = {
  _key?: string;
  enabled?: boolean;
  monthLabel?: string;
  buttonLabel?: string;
  intro?: string;
  opensAt?: string;
  closesAt?: string;
  startsAt?: string;
  contestantLimit?: number;
  openMicLimit?: number;
};

export type MonthlyContestDoc = {
  monthlyContest?: MonthlyContest | null;
  upcomingMonthlyContests?: MonthlyContest[] | null;
  /** Régi, egyelemes „következő klub” mező; mentéskor átkerül az ütemezett sorba. */
  nextMonthlyContest?: MonthlyContest | null;
};

export const MONTHLY_CONTEST_QUERY = '*[_id == "siteSettings"][0]{monthlyContest,upcomingMonthlyContests,nextMonthlyContest}';

const time = (value?: string) => (value ? Date.parse(value) : NaN);
const label = (m?: MonthlyContest | null) => (m?.monthLabel || '').trim();

/** Fut-e még az adott klub jelentkezése (bekapcsolt és nem zárult le). */
export function contestInUse(m?: MonthlyContest | null, now = Date.now()) {
  return !!m?.enabled && (!m.closesAt || time(m.closesAt) > now);
}

/** Az ütemezett klubok nyitás szerint rendezve; a nyitási idő nélküli tételek nem ütemezhetők. */
export function contestQueue(doc?: MonthlyContestDoc | null): MonthlyContest[] {
  const list = [...(doc?.upcomingMonthlyContests || [])];
  const legacy = doc?.nextMonthlyContest;
  if (label(legacy) && !list.some((m) => label(m) === label(legacy))) list.push(legacy!);
  return list
    .filter((m) => label(m) && Number.isFinite(time(m.opensAt)))
    .sort((a, b) => time(a.opensAt) - time(b.opensAt));
}

/** Az éppen érvényes klub és a még hátralévő ütemezett klubok. */
export function resolveMonthlyContest(doc?: MonthlyContestDoc | null, now = Date.now()) {
  let current: MonthlyContest | null = doc?.monthlyContest ?? null;
  const queue = contestQueue(doc);
  let used = 0;
  while (used < queue.length && time(queue[used].opensAt) <= now && !contestInUse(current, now)) {
    const { _key, ...next } = queue[used];
    current = { ...next, enabled: true };
    used += 1;
  }
  return { current, upcoming: queue.slice(used), promoted: used > 0 };
}

/**
 * A nyilvános gombhoz: ha az aktuális klub lezárult, már a következő ütemezett klubot adjuk,
 * a gomb pedig a böngészőben a nyitási időpontban jelenik meg.
 */
export function publicMonthlyContest(doc?: MonthlyContestDoc | null, now = Date.now()): MonthlyContest | null {
  const { current, upcoming } = resolveMonthlyContest(doc, now);
  if (contestInUse(current, now) || !upcoming.length) return current;
  const { _key, ...next } = upcoming[0];
  return { ...next, enabled: true };
}
