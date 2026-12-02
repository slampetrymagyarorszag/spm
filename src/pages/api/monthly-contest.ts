import type { APIRoute } from 'astro';
import { sanityClient } from 'sanity:client';
import { getEmailSettings } from '../../sanity/lib/api';
import { validateMonthlyContest } from '../../lib/validation';
import { sendMail } from '../../lib/mailer';
import { escapeHtml as esc, sanitizeHeader } from '../../lib/escape';
import { writeClient } from '../../sanity/lib/writeClient';
import { penaltyFor, personKey, statusOf, type EntryStatus, type PenaltyRow } from '../../lib/clubRoster';
import { cancelUrl } from '../../lib/clubToken';
import { clubEnv, currentLimits, loadClub } from '../../lib/clubServer';
import { confirmationMail } from '../../lib/clubMail';
import { MONTHLY_CONTEST_QUERY, resolveMonthlyContest, type MonthlyContestDoc } from '../../lib/monthlyContestSchedule';

export const prerender = false;

const json = (body: unknown, status: number) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

export const POST: APIRoute = async ({ request }) => {
  try {
  const data = await request.json().catch(() => ({}));
  const result = validateMonthlyContest(data);
  if (!result.ok) {
    if (result.error === 'spam') return json({ ok: true }, 200);
    return json({ ok: false, error: result.error }, 400);
  }

  // A szerver ellenőrzi, hogy a jelentkezés tényleg nyitva van-e, és innen veszi a
  // hónap-címkét is (a kliens nem hamisíthatja).
  const mc = resolveMonthlyContest(await sanityClient.fetch<MonthlyContestDoc | null>(MONTHLY_CONTEST_QUERY)).current;
  if (!mc || mc.enabled !== true) {
    return json({ ok: false, error: 'A jelentkezés jelenleg nem elérhető.' }, 400);
  }
  const now = Date.now();
  if (mc.opensAt && now < Date.parse(mc.opensAt)) {
    return json({ ok: false, error: 'A jelentkezés még nem nyílt meg.' }, 400);
  }
  if (mc.closesAt && now >= Date.parse(mc.closesAt)) {
    return json({ ok: false, error: 'A jelentkezési időszak lezárult.' }, 400);
  }

  if (data.expectedMonth !== undefined && data.expectedMonth !== (mc.monthLabel ?? '')) {
    return json({ ok: false, error: 'Időközben másik klub jelentkezése nyílt meg. Frissítsd az oldalt a folytatáshoz.' }, 409);
  }

  const emails = await getEmailSettings(sanityClient);
  const to = emails.applicationsEmail ?? import.meta.env.CONTACT_EMAIL ?? process.env.CONTACT_EMAIL ?? 'contest@slampoetry.hu';
  const monthLabel = mc.monthLabel || 'Havi klub';
  const typeLabel = data.entryType === 'openmic' ? 'Open mic' : 'Verseny';

  if (!writeClient) return json({ok:false,error:'A jelentkezés rögzítése most nem elérhető. Próbáld újra később.'},503);
  const name = String(data.name || '').slice(0, 200);
  const email = String(data.email || '').slice(0, 200);
  const limits = currentLimits(mc);
  // Az előző klubon késve lemondta vagy nem jött el: erre a klubestre nem nevezhet.
  let penalty: ReturnType<typeof penaltyFor> = null;
  try {
    const history = await writeClient.fetch<PenaltyRow[]>(
      '*[_type == "formSubmission" && kind == "havi-klub" && lower(email) == $email && (attendance == "noShow" || lateCancel == true)]{contextLabel,entryType,attendance,attendanceAt,lateCancel}',
      { email: email.trim().toLowerCase() },
    );
    penalty = penaltyFor(Array.isArray(history) ? history : [], monthLabel);
  } catch { /* az előzmény hiánya nem akadályozhatja a jelentkezést */ }
  // A CMS-napló az elsődleges nyilvántartás, az email értesítés.
  let created: { _id: string } | undefined;
  try {
    created = await writeClient.create({
      _type: 'formSubmission', kind: 'havi-klub', submittedAt: new Date().toISOString(),
      name,
      email,
      entryType: typeLabel,
      contextLabel: monthLabel,
      ...(mc.startsAt ? { clubStartsAt: mc.startsAt } : {}),
      contestantLimit: limits.contest,
      openMicLimit: limits.openMic,
      ...(penalty ? { penaltyReason: penalty.reason, penaltyClub: penalty.club } : {}),
    });
  } catch { return json({ok:false,error:'A jelentkezés mentése sikertelen. Próbáld újra később.'},503); }

  // Bekerült vagy várólistás? A mentés után a teljes névsorból számoljuk, így két
  // egyszerre érkező jelentkezés is a valós sorrendet kapja.
  let status: EntryStatus = penalty
    ? { status: 'suspended', reason: penalty.reason, club: penalty.club }
    : { status: typeLabel === 'Open mic' ? 'openmic' : 'contestant' };
  try {
    const ctx = await loadClub(writeClient, monthLabel);
    status = statusOf(ctx.roster, personKey({ email, name })) ?? status;
    if (created?._id && status.status !== 'cancelled') {
      await writeClient.patch(created._id).set({ initialStatus: status.status }).commit();
    }
  } catch { /* a státusz kiírása nem akadályozhatja a jelentkezést */ }
  const statusLabel = status.status === 'waitlist' ? `Várólista (${status.queue === 'openmic' ? 'open mic' : 'verseny'}), ${status.position}. hely`
    : status.status === 'suspended' ? `Felfüggesztve: az előző klubon (${status.club || '?'}) ${status.reason === 'noShow' ? 'nem jött el' : 'késve mondta le'}`
    : status.status === 'openmic' ? 'Open mic' : 'Versenyző';

  const html = `<h2>Havi klub jelentkezés — ${esc(monthLabel)}</h2>
    <p><strong>Név / művésznév:</strong> ${esc(name)}</p>
    <p><strong>Email:</strong> ${esc(email)}</p>
    <p><strong>Jelentkezés típusa:</strong> ${typeLabel}</p>
    <p><strong>Státusz:</strong> ${esc(statusLabel)}</p>
    <p><strong>Melyik klub:</strong> ${esc(monthLabel)}</p>`;

  // Visszaigazolás a jelentkezőnek, lemondó linkkel. A válasza a contest@ címre megy.
  try {
    const { siteUrl, cancelSecret, from } = clubEnv();
    const mail = confirmationMail({
      name, club: monthLabel, status, startsAt: mc.startsAt, contactEmail: to,
      cancelLink: created?._id && cancelSecret && status.status !== 'suspended' ? cancelUrl(siteUrl, created._id, cancelSecret) : undefined,
    });
    await sendMail({ from, to: email, subject: sanitizeHeader(mail.subject), html: mail.html, replyTo: to, idempotencyKey: created?._id ? `club-confirm-${created._id}` : undefined });
  } catch { /* a visszaigazolás nem kötelező */ }

  try {
    await sendMail({
      to,
      subject: sanitizeHeader(`Havi klub jelentkezés (${typeLabel}) — ${monthLabel}`),
      html,
      replyTo: sanitizeHeader(email),
    });
    return json({ ok: true, status: status.status, position: status.status === 'waitlist' ? status.position : undefined }, 200);
  } catch (e) {
    return json({ ok: true, status: status.status }, 200); // A naplóban rögzítve van; ne kérjünk ismételt beküldést egy emailhiba miatt.
  }
  } catch { return json({ok:false,error:'A jelentkezés most nem elérhető. Próbáld újra később.'},503); }
};
