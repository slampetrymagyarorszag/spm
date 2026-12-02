import type { APIRoute } from 'astro';
import { createHash, timingSafeEqual } from 'node:crypto';
import { sanityClient } from 'sanity:client';
import { writeClient } from '../../sanity/lib/writeClient';
import { getEmailSettings } from '../../sanity/lib/api';
import { sendMail } from '../../lib/mailer';
import { classifyMail, extractEmail, isInternalSender, personKey } from '../../lib/clubRoster';

const isPerson = (row: { email?: string; name?: string }, key: string) => personKey(row) === key;
import { activeClubs, cancelPerson, loadClub, reconcileClub, type ClubContext } from '../../lib/clubServer';
import { cancelReceiptMail } from '../../lib/clubMail';

export const prerender = false;

const envOf = (k: string): string | undefined => (import.meta.env as any)?.[k] ?? process.env[k];
const json = (body: unknown, status: number) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

type IncomingMail = { id?: unknown; from?: unknown; subject?: unknown; body?: unknown; date?: unknown; threadUrl?: unknown };

function authorized(request: Request, secret: string): boolean {
  const given = (request.headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
  const a = Buffer.from(given);
  const b = Buffer.from(secret);
  return a.length === b.length && timingSafeEqual(a, b);
}

const str = (v: unknown, max: number) => (typeof v === 'string' ? v.slice(0, max) : '');

/**
 * A contest@ címre érkezett levelek feldolgozása. A Gmailben futó Apps Script hívja néhány
 * percenként. Egyértelmű lemondásnál (biztos szöveg + a feladó egyetlen élő jelentkezése)
 * automatikusan lemond, különben a beléptető „Ellenőrizendő levelek” listájára teszi.
 * A levél szövegét nem tároljuk, csak a feladót, az időpontot és a Gmail-hivatkozást.
 */
export const POST: APIRoute = async ({ request }) => {
  const secret = envOf('CONTEST_MAIL_SECRET');
  if (!secret) return json({ ok: false, error: 'CONTEST_MAIL_SECRET nincs beállítva.' }, 503);
  if (!authorized(request, secret)) return json({ ok: false, error: 'Nincs jogosultság.' }, 401);
  if (!writeClient) return json({ ok: false, error: 'Nem elérhető.' }, 503);
  const data = await request.json().catch(() => null);
  const messages: IncomingMail[] = Array.isArray(data?.messages) ? data.messages.slice(0, 50) : [];

  try {
    const emails = await getEmailSettings(sanityClient);
    const contactEmail = emails.applicationsEmail || 'contest@slampoetry.hu';
    const clubs: ClubContext[] = [];
    for (const club of await activeClubs(writeClient)) clubs.push(await loadClub(writeClient, club));
    const results: { id: string; action: string }[] = [];

    for (const m of messages) {
      const messageId = str(m.id, 300);
      const fromEmail = extractEmail(str(m.from, 300));
      if (!messageId || !fromEmail) { results.push({ id: messageId, action: 'invalid' }); continue; }
      if (isInternalSender(fromEmail, [contactEmail])) { results.push({ id: messageId, action: 'internal' }); continue; }
      const intent = classifyMail(str(m.subject, 500), str(m.body, 20000));
      if (intent.kind === 'other') { results.push({ id: messageId, action: 'ignored' }); continue; }

      const docId = `contestMail-${createHash('sha256').update(messageId).digest('hex').slice(0, 24)}`;
      if (await writeClient.fetch<string | null>('*[_id == $id][0]._id', { id: docId })) { results.push({ id: messageId, action: 'duplicate' }); continue; }

      const fromName = str(m.from, 300).replace(/<[^>]*>/g, '').replace(/["']/g, '').trim().slice(0, 120);
      // A levelek naponta csak néhányszor érkeznek át: a lemondás a levél idejével számít,
      // így a határidő előtt írt, de később feldolgozott levél nem minősül későinek.
      const sentTime = Date.parse(str(m.date, 60));
      const sentAt = new Date(Number.isNaN(sentTime) ? Date.now() : Math.min(sentTime, Date.now()));
      const receivedAt = sentAt.toISOString();
      const matches = clubs.flatMap((ctx) => [...ctx.roster.contestants, ...ctx.roster.waitlist, ...ctx.roster.openMic]
        .filter((p) => p.email.toLowerCase() === fromEmail).map((person) => ({ ctx, person })));

      // Jelentkezésről írt, de már szerepel a listán: nincs teendő.
      if (intent.kind === 'register' && matches.length) { results.push({ id: messageId, action: 'already-registered' }); continue; }

      let action: 'auto-cancelled' | 'review' = 'review';
      let club = matches.length === 1 ? matches[0].ctx.club : undefined;
      // Automatikusan csak a még el nem kezdődött klubot mondjuk le, és csak akkor, ha az
      // illető még nincs bejelölve (egy utólagos „nem tudtam jönni” ne írja felül a távolmaradást).
      const canAuto = (ctx: ClubContext) => !ctx.startsAt || Date.parse(ctx.startsAt) > Date.now();
      // A jelentkezés előtt írt levél (például egy korábbi klubról, a jelentkezési időszakon
      // kívül érkezett lemondás) nem vonatkozhat erre a jelentkezésre.
      const writtenAfterSignup = (person: { firstSubmittedAt: string }) => !person.firstSubmittedAt || receivedAt >= person.firstSubmittedAt;
      if (intent.kind === 'cancel' && intent.confident && matches.length === 1 && canAuto(matches[0].ctx) && writtenAfterSignup(matches[0].person)
        && !matches[0].ctx.rows.some((r) => isPerson(r, matches[0].person.key) && (r.attendance === 'arrived' || r.attendance === 'noShow'))) {
        const { ctx, person } = matches[0];
        await cancelPerson(writeClient, ctx, person.key, 'email', 'lemondás emailben (automatikus)', sentAt);
        action = 'auto-cancelled';
        try {
          const mail = cancelReceiptMail({ name: person.name, club: ctx.club, viaEmail: true });
          await sendMail({ to: fromEmail, subject: mail.subject, html: mail.html, replyTo: contactEmail, idempotencyKey: `club-cancel-receipt-${docId}` });
        } catch { /* a visszaigazolás nem kötelező */ }
      }

      await writeClient.createIfNotExists({
        _id: docId, _type: 'contestMail',
        receivedAt, fromEmail, fromName: fromName && fromName.toLowerCase() !== fromEmail ? fromName : undefined,
        intent: intent.kind === 'cancel' ? 'cancel' : 'register',
        action, club,
        threadUrl: /^https:\/\/mail\.google\.com\//.test(str(m.threadUrl, 500)) ? str(m.threadUrl, 500) : undefined,
        handled: action === 'auto-cancelled',
      });
      results.push({ id: messageId, action });
    }

    // A beléptetőben kézzel rögzített lemondások után is itt kerül be a várólistás.
    for (const ctx of clubs) await reconcileClub(writeClient, ctx.club, { contactEmail }).catch(() => undefined);
    return json({ ok: true, results }, 200);
  } catch {
    return json({ ok: false, error: 'A levelek feldolgozása most nem sikerült.' }, 500);
  }
};
