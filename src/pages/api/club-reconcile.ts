import type { APIRoute } from 'astro';
import { sanityClient } from 'sanity:client';
import { writeClient } from '../../sanity/lib/writeClient';
import { getEmailSettings } from '../../sanity/lib/api';
import { activeClubs, reconcileClub } from '../../lib/clubServer';

export const prerender = false;

const json = (body: unknown, status: number) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

/**
 * A várólista frissítése (pl. a beléptetőben rögzített kézi lemondás után). Nem vár
 * bemenetet, és csak azt teszi, ami a névsor alapján amúgy is esedékes, ezért nem kell
 * hozzá bejelentkezés: ismételt hívásra sem küld senkinek kétszer levelet.
 */
export const POST: APIRoute = async () => {
  if (!writeClient) return json({ ok: false, error: 'Nem elérhető.' }, 503);
  try {
    const emails = await getEmailSettings(sanityClient);
    const contactEmail = emails.applicationsEmail || 'contest@slampoetry.hu';
    const results = [];
    for (const club of await activeClubs(writeClient)) results.push(await reconcileClub(writeClient, club, { contactEmail }));
    return json({ ok: true, promoted: results.reduce((n, r) => n + r.promoted.length, 0) }, 200);
  } catch {
    return json({ ok: false, error: 'A várólista frissítése most nem sikerült.' }, 500);
  }
};
