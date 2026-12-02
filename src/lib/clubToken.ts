/** A havi klub lemondó linkjének aláírása (csak szerveren használható). */
import { createHmac, timingSafeEqual } from 'node:crypto';

/** A jelentkezés azonosítójához kötött aláírás; a linkből így nem lehet mást lemondani. */
export function cancelToken(submissionId: string, secret: string): string {
  return createHmac('sha256', secret).update(`club-cancel:${submissionId}`).digest('hex').slice(0, 32);
}

export function verifyCancelToken(submissionId: string, token: string, secret: string): boolean {
  if (!submissionId || !/^[a-f0-9]{32}$/.test(token)) return false;
  return timingSafeEqual(Buffer.from(cancelToken(submissionId, secret)), Buffer.from(token));
}

export function cancelUrl(siteUrl: string, submissionId: string, secret: string): string {
  const u = new URL('/api/club-cancel', siteUrl);
  u.searchParams.set('id', submissionId);
  u.searchParams.set('t', cancelToken(submissionId, secret));
  return u.toString();
}
