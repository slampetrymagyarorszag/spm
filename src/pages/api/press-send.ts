import type { APIRoute } from 'astro';
import { sanityClient } from 'sanity:client';
import { createHash } from 'node:crypto';
import { sendMail, sendMailBatch } from '../../lib/mailer';
import { sanitizeHeader } from '../../lib/escape';
import {
  buildRecipients,
  chunk,
  renderPressEmailHtml,
  unsubscribeToken,
  type PressContact,
} from '../../lib/press';

export const prerender = false;

const json = (body: unknown, status: number) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

const envOf = (k: string) => (import.meta.env as any)[k] ?? process.env[k];

export const POST: APIRoute = async ({ request }) => {
  const authSecret = envOf('PRESS_SEND_SECRET');
  const unsubSecret = envOf('PRESS_UNSUB_SECRET');
  const from = envOf('PRESS_FROM') || 'Slam Poetry Magyarország <sajto@slampoetry.hu>';
  const replyTo = envOf('PRESS_REPLY_TO') || 'media@slampoetry.hu';
  const siteUrl = envOf('PUBLIC_SITE_URL') || 'https://slampoetry.hu';

  // Fail closed: titok nélkül a végpont nem küld semmit.
  if (!authSecret || !unsubSecret) {
    return json({ ok: false, error: 'A kiküldés nincs konfigurálva (PRESS_SEND_SECRET / PRESS_UNSUB_SECRET).' }, 503);
  }

  const data = await request.json().catch(() => null);
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    return json({ ok: false, error: 'Hibás kérés.' }, 400);
  }
  if (String(data.secret || '') !== String(authSecret)) {
    return json({ ok: false, error: 'Hibás kiküldési jelszó.' }, 401);
  }

  const subject = String(data.subject || '').trim();
  const body = String(data.body || '').trim();
  if (subject.length < 3) return json({ ok: false, error: 'A tárgy megadása kötelező.' }, 400);
  if (body.length < 10) return json({ ok: false, error: 'A közlemény szövege túl rövid.' }, 400);

  const tag = data.tag ? String(data.tag) : undefined;
  const testTo = data.testTo ? String(data.testTo).trim() : '';

  // TESZT-KÜLDÉS: egyetlen címre, a valódi listát nem érinti.
  if (testTo) {
    const token = unsubscribeToken(testTo, unsubSecret);
    const unsubscribeUrl = `${siteUrl}/api/press-unsubscribe?e=${encodeURIComponent(testTo)}&t=${token}`;
    try {
      await sendMail({
        from,
        to: sanitizeHeader(testTo),
        replyTo: sanitizeHeader(replyTo),
        subject: sanitizeHeader(`[TESZT] ${subject}`),
        html: renderPressEmailHtml({ subject, body, unsubscribeUrl, siteUrl }),
        headers: { 'List-Unsubscribe': `<${unsubscribeUrl}>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' },
      });
      return json({ ok: true, test: true, sent: 1 }, 200);
    } catch (e: any) {
      return json({ ok: false, error: `A teszt-levél nem ment ki: ${e?.message || 'ismeretlen hiba'}` }, 500);
    }
  }

  // ÉLES KIKÜLDÉS: a címzetteket a SZERVER olvassa a Sanityből — a kliens nem adhat meg
  // tetszőleges címlistát, így a végpontot nem lehet spam-relayként használni.
  let contacts: PressContact[] = [];
  try {
    contacts = (await sanityClient.fetch(
      '*[_type == "pressContact"]{_id, name, email, outlet, tags, subscribed}',
    )) as PressContact[];
  } catch {
    return json({ ok: false, error: 'A címlistát nem sikerült beolvasni.' }, 500);
  }

  const recipients = buildRecipients(contacts, tag);
  if (recipients.length === 0) {
    return json({ ok: false, error: 'Nincs kiküldhető címzett ezzel a szűréssel.' }, 400);
  }
  if (data.confirmCount !== recipients.length) {
    return json(
      { ok: false, error: `A címzettek száma közben megváltozott (${recipients.length}). Frissíts és próbáld újra.`, count: recipients.length },
      409,
    );
  }

  // Kötegelt küldés: 100 címenként egy hívás, így több száz iskolai cím is belefér a
  // függvény időkorlátjába. A kulcs ugyanarra a levélre és kötegre mindig ugyanaz, ezért
  // egy megszakadt kiküldés megismétlésekor a már elment köteg nem megy ki újra.
  const failed: { email: string; error: string }[] = [];
  let sent = 0;
  const campaignKey = createHash('sha256').update(JSON.stringify([subject, body, tag || ''])).digest('hex').slice(0, 24);
  for (const group of chunk(recipients, 100)) {
    const mails = group.map((r) => {
      const email = r.email!;
      const token = unsubscribeToken(email, unsubSecret);
      const unsubscribeUrl = `${siteUrl}/api/press-unsubscribe?e=${encodeURIComponent(email)}&t=${token}`;
      return {
        from,
        to: sanitizeHeader(email),
        replyTo: sanitizeHeader(replyTo),
        subject: sanitizeHeader(subject),
        html: renderPressEmailHtml({ subject, body, unsubscribeUrl, siteUrl }),
        headers: { 'List-Unsubscribe': `<${unsubscribeUrl}>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' },
      };
    });
    const groupKey = createHash('sha256').update(group.map((r) => r.email).join(',')).digest('hex').slice(0, 24);
    try {
      await sendMailBatch(mails, `press-${campaignKey}-${groupKey}`);
      sent += group.length;
    } catch (e: any) {
      const error = e?.message || 'ismeretlen hiba';
      for (const r of group) failed.push({ email: r.email!, error });
    }
    // Kímélet a szolgáltató másodpercenkénti korlátjának.
    await new Promise((res) => setTimeout(res, 600));
  }

  return json({ ok: true, sent, failed, total: recipients.length }, 200);
};
