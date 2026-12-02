import type { APIRoute } from 'astro';
import { sanityClient } from 'sanity:client';
import { writeClient } from '../../sanity/lib/writeClient';
import { getEmailSettings } from '../../sanity/lib/api';
import { escapeHtml as esc } from '../../lib/escape';
import { cancelDeadline, hasSpot, personKey } from '../../lib/clubRoster';
import { verifyCancelToken } from '../../lib/clubToken';
import { cancelPerson, clubEnv, loadClub, reconcileClub } from '../../lib/clubServer';
import { formatStart } from '../../lib/clubMail';

export const prerender = false;

function page(title: string, body: string, status = 200): Response {
  const html = `<!doctype html>
<html lang="hu"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>${esc(title)} — Slam Poetry Magyarország</title></head>
<body style="margin:0;font-family:Inter,Arial,sans-serif;background:#f6f6f9;color:#17171c">
  <div style="max-width:520px;margin:12vh auto;padding:32px;background:#fff;border-radius:16px;border:1px solid #e4e4e7">
    <h1 style="font-size:22px;margin:0 0 12px">${esc(title)}</h1>
    ${body}
    <p style="margin-top:24px"><a href="https://slampoetry.hu" style="color:#b13bd6">Vissza a slampoetry.hu-ra</a></p>
  </div>
</body></html>`;
  return new Response(html, { status, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' } });
}
const p = (text: string) => `<p style="line-height:1.6;margin:0 0 14px">${esc(text)}</p>`;

async function findSubmission(id: string) {
  return writeClient!.fetch<{ _id: string; name?: string; email?: string; contextLabel?: string } | null>(
    '*[_type == "formSubmission" && kind == "havi-klub" && _id == $id][0]{_id,name,email,contextLabel}', { id },
  );
}

/**
 * GET: megerősítő oldal (a levelezők linkellenőrzői megnyithatják a linket, ettől még
 * semmi nem történik). POST: a tényleges lemondás, utána a várólista frissítése.
 */
async function handle(request: Request, confirm: boolean): Promise<Response> {
  const url = new URL(request.url);
  let id = url.searchParams.get('id') || '';
  let token = url.searchParams.get('t') || '';
  if (confirm) {
    const form = await request.formData().catch(() => null);
    id = String(form?.get('id') ?? id);
    token = String(form?.get('t') ?? token);
  }
  const { cancelSecret } = clubEnv();
  if (!cancelSecret || !writeClient) return page('Átmeneti hiba', p('A lemondást most nem tudjuk rögzíteni. Írj a contest@slampoetry.hu címre.'), 503);
  if (!verifyCancelToken(id, token, cancelSecret)) return page('Érvénytelen link', p('Ez a lemondó link érvénytelen vagy hiányos. Írj a contest@slampoetry.hu címre.'), 400);

  try {
    const sub = await findSubmission(id);
    if (!sub?.contextLabel) return page('Nem található', p('Ezt a jelentkezést nem találjuk. Ha le szeretnéd mondani, írj a contest@slampoetry.hu címre.'), 404);
    const ctx = await loadClub(writeClient, sub.contextLabel);
    const key = personKey(sub);
    const already = ctx.roster.cancelled.some((x) => x.key === key);
    const started = ctx.startsAt ? Date.parse(ctx.startsAt) <= Date.now() : false;
    const when = formatStart(ctx.startsAt);

    if (already) return page('Már lemondtad', p(`A jelentkezésed (${sub.contextLabel}) már le van mondva. Köszönjük, hogy szóltál.`));
    if (started) return page('A klub már elkezdődött', p('Ezt a jelentkezést már nem lehet a linkkel lemondani. Írj a contest@slampoetry.hu címre.'), 410);

    const deadline = cancelDeadline(ctx.startsAt);
    const hadSpot = hasSpot(ctx.roster, key);
    const lateNote = !hadSpot
      ? 'Várólistán vagy, így a lemondásnak nincs következménye.'
      : deadline && Date.now() > Date.parse(deadline)
        ? `A lemondási határidő (${formatStart(deadline)}) már lejárt. A szabályzat szerint aki ezután mondja le, a következő klubestre nem nevezhet; ettől függetlenül köszönjük, ha szólsz, mert így más bekerülhet a helyedre.`
        : `A helyedre a várólistáról léphet be valaki.${deadline ? ` A határidőig (${formatStart(deadline)}) lemondva ennek nincs következménye.` : ''}`;
    if (!confirm) {
      return page('Biztosan lemondod?', `${p(`${sub.name || 'Jelentkező'}, a jelentkezésedet mondod le: ${sub.contextLabel}${when ? `, ${when}` : ''}.`)}
${p(lateNote)}
<form method="post" action="/api/club-cancel">
  <input type="hidden" name="id" value="${esc(id)}"><input type="hidden" name="t" value="${esc(token)}">
  <button type="submit" style="font:inherit;background:#17171c;color:#fff;border:0;border-radius:8px;padding:11px 20px;cursor:pointer">Igen, lemondom</button>
</form>`);
    }

    await cancelPerson(writeClient, ctx, key, 'link', 'önlemondás (link)');
    try {
      const emails = await getEmailSettings(sanityClient);
      await reconcileClub(writeClient, sub.contextLabel, { contactEmail: emails.applicationsEmail || 'contest@slampoetry.hu' });
    } catch { /* a várólistát a következő futás is frissíti */ }
    return page('Lemondtad', p(`Rögzítettük, hogy nem jössz: ${sub.contextLabel}. Köszönjük, hogy szóltál!`));
  } catch {
    return page('Átmeneti hiba', p('A lemondást most nem tudtuk rögzíteni. Próbáld újra később, vagy írj a contest@slampoetry.hu címre.'), 500);
  }
}

export const GET: APIRoute = ({ request }) => handle(request, false);
export const POST: APIRoute = ({ request }) => handle(request, true);
