/**
 * A havi klub névsorának szerveroldali műveletei: lemondás rögzítése és a várólista
 * frissítése (felszabadult helyről levél). Minden művelet ismételhető: ha kétszer fut,
 * sem kap senki kétszer levelet, és senki nem kerül be kétszer.
 */
import type { SanityClient } from '@sanity/client';
import { sendMail } from './mailer';
import {
  DEFAULT_CONTEST_LIMIT, DEFAULT_OPEN_MIC_LIMIT, cancelDeadline, computeRoster, isLateCancel,
  pendingPromotions, personKey, type Limits, type Roster, type RosterRow,
} from './clubRoster';
import { cancelUrl } from './clubToken';
import { promotionMail } from './clubMail';
import { MONTHLY_CONTEST_QUERY, resolveMonthlyContest, type MonthlyContestDoc } from './monthlyContestSchedule';

const envOf = (k: string): string | undefined => (import.meta.env as any)?.[k] ?? process.env[k];

export const clubEnv = () => ({
  siteUrl: envOf('PUBLIC_SITE_URL') || 'https://slampoetry.hu',
  // Külön kulcs ajánlott; ha nincs, a sajtólista leiratkozó kulcsát használjuk.
  cancelSecret: envOf('CLUB_CANCEL_SECRET') || envOf('PRESS_UNSUB_SECRET') || '',
  // A jelentkezőknek szóló levelek a contest@ címről mennek, a válasz is oda érkezik.
  from: envOf('CLUB_MAIL_FROM') || 'Slam Poetry Magyarország <contest@slampoetry.hu>',
});

export type ClubRow = RosterRow & { _rev?: string; contextLabel?: string; clubStartsAt?: string; contestantLimit?: number; openMicLimit?: number };
export type ClubContext = { club: string; rows: ClubRow[]; startsAt: string | null; limits: Limits; roster: Roster };
export type ClubSettings = { monthLabel?: string; startsAt?: string; contestantLimit?: number; openMicLimit?: number };

const ROW_FIELDS = '_id,_rev,name,email,entryType,submittedAt,attendance,attendanceAt,initialStatus,promotedAt,cancelledAt,lateCancel,penaltyReason,penaltyClub,penaltyWaivedAt,contextLabel,clubStartsAt,contestantLimit,openMicLimit';
/** Az éppen érvényes havi klub beállításai (az ütemezett váltást is figyelembe véve). */
export async function currentClubSettings(client: SanityClient, now = Date.now()): Promise<ClubSettings | null> {
  return resolveMonthlyContest(await client.fetch<MonthlyContestDoc | null>(MONTHLY_CONTEST_QUERY), now).current;
}

/** Az aktuális klub létszáma; ha nincs megadva, a szabályzat szerinti 16 + 6 hely. */
export const currentLimits = (s?: ClubSettings | null): { contest: number; openMic: number } => ({
  contest: s?.contestantLimit ?? DEFAULT_CONTEST_LIMIT,
  openMic: s?.openMicLimit ?? DEFAULT_OPEN_MIC_LIMIT,
});

/**
 * Az aktuális klubnál a beállítások az irányadók (így a létszám menet közben is módosítható);
 * régebbi klubnál a jelentkezéskor eltárolt értékek (ha nincs ilyen, nincs korlát).
 */
export async function loadClub(client: SanityClient, club: string): Promise<ClubContext> {
  const [rows, settings] = await Promise.all([
    client.fetch<ClubRow[]>(`*[_type == "formSubmission" && kind == "havi-klub" && contextLabel == $club && !(_id in path("drafts.**"))]{${ROW_FIELDS}}`, { club }),
    currentClubSettings(client),
  ]);
  const list = Array.isArray(rows) ? rows : [];
  const isCurrent = (settings?.monthLabel || '').trim() === club.trim();
  const latest = [...list].sort((a, b) => (b.submittedAt || '').localeCompare(a.submittedAt || ''));
  const stored = <K extends keyof ClubRow>(k: K) => latest.find((r) => r[k] != null)?.[k];
  const startsAt = (isCurrent && settings?.startsAt) || (stored('clubStartsAt') as string | undefined) || null;
  const limits: Limits = isCurrent ? currentLimits(settings) : { contest: stored('contestantLimit'), openMic: stored('openMicLimit') };
  return { club, rows: list, startsAt, limits, roster: computeRoster(list, limits) };
}

export type CancelChannel = 'link' | 'email' | 'manual';

/** Az ember összes jelentkezését lemondottnak jelöli az adott klubon. */
export async function cancelPerson(client: SanityClient, ctx: ClubContext, key: string, channel: CancelChannel, by: string, now = new Date()) {
  const rows = ctx.rows.filter((r) => personKey(r) === key);
  if (!rows.length) return { cancelled: false as const, lateCancel: undefined };
  const at = now.toISOString();
  // Késői lemondás csak annál számít, akinek helye volt; aki várólistán állt, vagy már a
  // határidő után került be a várólistáról, nem büntethető érte.
  const person = [...ctx.roster.contestants, ...ctx.roster.openMic].find((p) => p.key === key);
  const deadline = cancelDeadline(ctx.startsAt);
  const promotedLate = !!(person?.promotedAt && deadline && person.promotedAt >= deadline);
  const late = isLateCancel(now, ctx.startsAt);
  const lateCancel = late === undefined ? undefined : late && !!person && !promotedLate;
  const tx = client.transaction();
  for (const r of rows) {
    tx.patch(r._id, (p) => {
      const set: Record<string, unknown> = { attendance: 'cancelled', attendanceAt: at, attendanceBy: by, cancelledAt: at, cancelChannel: channel };
      if (lateCancel !== undefined) set.lateCancel = lateCancel;
      return p.set(set);
    });
  }
  await tx.commit({ visibility: 'sync' });
  for (const r of rows) Object.assign(r, { attendance: 'cancelled', attendanceAt: at, cancelledAt: at, lateCancel });
  ctx.roster = computeRoster(ctx.rows, ctx.limits);
  return { cancelled: true as const, lateCancel };
}

/**
 * Akik a várólistáról bekerültek, levelet kapnak. Előbb jelöljük meg őket (revízióhoz
 * kötve), és csak utána küldünk: két párhuzamos futásból így csak az egyik küld.
 */
export async function reconcileClub(client: SanityClient, club: string, opts: { contactEmail: string; now?: Date }) {
  const now = opts.now ?? new Date();
  const ctx = await loadClub(client, club);
  if (ctx.startsAt && Date.parse(ctx.startsAt) <= now.getTime()) return { club, promoted: [] as string[] };
  const { siteUrl, cancelSecret, from } = clubEnv();
  const promoted: string[] = [];
  for (const person of pendingPromotions(ctx.roster)) {
    const rows = ctx.rows.filter((r) => person.ids.includes(r._id));
    const at = now.toISOString();
    try {
      const tx = client.transaction();
      for (const r of rows) tx.patch(r._id, (p) => (r._rev ? p.ifRevisionId(r._rev) : p).set({ promotedAt: at }));
      await tx.commit({ visibility: 'sync' });
    } catch {
      continue; // Közben más is módosította: a következő futás újra megnézi.
    }
    if (!person.email) { promoted.push(person.name); continue; }
    const mail = promotionMail({
      name: person.name, club, openMic: person.openMic, startsAt: ctx.startsAt, contactEmail: opts.contactEmail,
      cancelLink: cancelSecret ? cancelUrl(siteUrl, person.ids[0], cancelSecret) : undefined,
    });
    try {
      await sendMail({ from, to: person.email, subject: mail.subject, html: mail.html, replyTo: opts.contactEmail, idempotencyKey: `club-promo-${person.ids[0]}` });
      promoted.push(person.name);
    } catch {
      // A levél nem ment ki: a jelölést visszavesszük, hogy a következő futás újrapróbálja.
      const undo = client.transaction();
      for (const r of rows) undo.patch(r._id, (p) => p.unset(['promotedAt']));
      await undo.commit().catch(() => undefined);
    }
  }
  return { club, promoted };
}

/** Azok a klubok, amelyeknél még számít a várólista: az aktuális, és amelyik még nem kezdődött el. */
export async function activeClubs(client: SanityClient, now = new Date()): Promise<string[]> {
  const [current, upcoming] = await Promise.all([
    currentClubSettings(client, now.getTime()).then((s) => s?.monthLabel ?? null),
    client.fetch<string[]>('array::unique(*[_type == "formSubmission" && kind == "havi-klub" && clubStartsAt > $now].contextLabel)', { now: now.toISOString() }),
  ]);
  return [...new Set([typeof current === 'string' ? current.trim() : '', ...(Array.isArray(upcoming) ? upcoming : [])].filter(Boolean))];
}
