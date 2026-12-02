export type SubmissionInput = {
  name?: string; email?: string; message?: string; phone?: string;
  eventSlug?: string; // esemény-jelentkezésnél: a szerver ebből keresi ki a címzettet
  website?: string; // honeypot — embernek láthatatlan, botok kitöltik
};
export type ValidationResult = { ok: true } | { ok: false; error: string };

// Több (ismételhető) URL-mező összegyűjtése és ellenőrzése — pl. a slammer-űrlapokon a
// „további YouTube-link hozzáadása" mezőkből. Az üreseket kihagyja, a többit validálja,
// levágja a hosszt, és max `max` darabot ad vissza.
export function collectValidUrls(
  values: unknown[],
  max = 8,
): { ok: true; urls: string[] } | { ok: false; error: string } {
  const urls: string[] = [];
  for (const v of values) {
    const s = String(v ?? '').trim();
    if (!s) continue;
    if (!/^https?:\/\/\S+$/i.test(s)) return { ok: false, error: 'Az egyik link nem érvényes (https://…).' };
    if (!urls.includes(s)) urls.push(s.slice(0, 500));
    if (urls.length >= max) break;
  }
  return { ok: true, urls };
}

export function validateSubmission(input: SubmissionInput): ValidationResult {
  if (!input || typeof input !== 'object' || Array.isArray(input) || Object.entries(input).some(([key, value]) => !['consent', 'availableDays', 'activeRequest', 'removeRequest', 'hasPhoto', 'hasVideos'].includes(key) && value != null && typeof value !== 'string')) return { ok: false, error: 'Hibás űrlapadat. Töltsd újra az oldalt, és próbáld újra.' };
  if (input.website && input.website.trim() !== '') return { ok: false, error: 'spam' };
  if (!input.name || input.name.trim().length < 2) return { ok: false, error: 'A név megadása kötelező.' };
  if (!input.email || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(input.email)) return { ok: false, error: 'Érvényes email cím szükséges.' };
  if (!input.message || input.message.trim().length < 5) return { ok: false, error: 'Az üzenet túl rövid.' };
  return { ok: true };
}

// Esemény-tipp beküldés: a látogató jelez egy eseményt, ami nincs a naptárban.
// Kötelező: rendezvény neve, rövid leírás, Facebook esemény link. Email opcionális.
export type EventTipInput = {
  eventName?: string;
  description?: string;
  facebookUrl?: string;
  ticketUrl?: string; // opcionális jegyvásárlási link
  email?: string; // opcionális — ha vissza akarunk jelezni
  website?: string; // honeypot
};

export function validateEventTip(input: EventTipInput): ValidationResult {
  if (!input || typeof input !== 'object' || Array.isArray(input) || Object.entries(input).some(([key, value]) => !['consent', 'availableDays', 'activeRequest', 'removeRequest', 'hasPhoto', 'hasVideos'].includes(key) && value != null && typeof value !== 'string')) return { ok: false, error: 'Hibás űrlapadat. Töltsd újra az oldalt, és próbáld újra.' };
  if (input.website && input.website.trim() !== '') return { ok: false, error: 'spam' };
  if (!input.eventName || input.eventName.trim().length < 2) return { ok: false, error: 'A rendezvény nevének megadása kötelező.' };
  if (!input.description || input.description.trim().length < 5) return { ok: false, error: 'Kérünk egy rövid leírást az eseményről.' };
  if (!input.facebookUrl || !/^https?:\/\/\S+$/i.test(input.facebookUrl.trim())) return { ok: false, error: 'Érvényes esemény-link szükséges (https://…).' };
  if (input.ticketUrl && input.ticketUrl.trim() !== '' && !/^https?:\/\/\S+$/i.test(input.ticketUrl.trim())) return { ok: false, error: 'A jegylink nem érvényes (https://…).' };
  if (input.email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(input.email)) return { ok: false, error: 'Az email cím nem érvényes.' };
  return { ok: true };
}

const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

// Slammer-önjelentkezés: a látogató kéri, hogy felkerüljön a slammer-listára.
// Kötelező: név, művésznév, leírás, YouTube link. (A fotót a multipart törzs viszi.)
export type SlammerApplicationInput = {
  realName?: string;
  stageName?: string;
  description?: string;
  youtubeUrl?: string;
  email?: string; // opcionális
  consent?: unknown; // a moderációs nyilatkozat elfogadása (kötelező)
  website?: string; // honeypot
};

export function validateSlammerApplication(input: SlammerApplicationInput): ValidationResult {
  if (!input || typeof input !== 'object' || Array.isArray(input) || Object.entries(input).some(([key, value]) => !['consent', 'availableDays', 'activeRequest', 'removeRequest', 'hasPhoto', 'hasVideos'].includes(key) && value != null && typeof value !== 'string')) return { ok: false, error: 'Hibás űrlapadat. Töltsd újra az oldalt, és próbáld újra.' };
  if (input.website && String(input.website).trim() !== '') return { ok: false, error: 'spam' };
  if (!input.realName || input.realName.trim().length < 2) return { ok: false, error: 'A neved megadása kötelező.' };
  // Művésznév opcionális — ha nincs, a valódi név lesz a megjelenített név.
  if (!input.description || input.description.trim().length < 10) return { ok: false, error: 'Kérünk egy rövid bemutatkozást (legalább pár szó).' };
  // YouTube link opcionális — de ha megadják, legyen érvényes URL.
  if (input.youtubeUrl && input.youtubeUrl.trim() !== '' && !/^https?:\/\/\S+$/i.test(input.youtubeUrl.trim())) return { ok: false, error: 'A YouTube link nem érvényes (https://…).' };
  if (input.email && !EMAIL_RE.test(input.email)) return { ok: false, error: 'Az email cím nem érvényes.' };
  if (!isConsented(input.consent)) return { ok: false, error: 'A beküldéshez el kell fogadnod a moderációs feltételeket.' };
  return { ok: true };
}

// Országos bajnokság jelentkezés: név, email, művésznév kötelező; eredmények és a
// „melyik nap nem megfelelő" opcionális.
export type ChampionshipInput = {
  name?: string;
  email?: string;
  stageName?: string;
  achievements?: string;
  unavailableDay?: string;
  /** Mely előválogató napok felelnek meg (több is választható). */
  availableDays?: unknown;
  /** Szabad szöveges megjegyzés a szervezőknek. */
  note?: string;
  consent?: unknown;
  eventSlug?: string;
  website?: string;
};

/**
 * Az előválogató napok alapértelmezése, ha a Studióban nincs megadva.
 * Új bajnokságnál elég a Studióban átírni (Oldal beállítások → Választható előválogató napok),
 * nem kell kódot módosítani.
 */
export const DEFAULT_CHAMPIONSHIP_DAYS = [
  '2026.09.25. péntek',
  '2026.09.26. szombat',
  '2026.09.27. vasárnap',
];

/**
 * A beküldött napokat a megengedett listára szűri: kanonikus alakra hozza (a Studióban
 * megadott írásmódra), kis-nagybetűtől függetlenül deduplikál, és az ismeretlen napokat
 * eldobja — így a CSV-exportba csak tiszta, összehasonlítható értékek kerülnek.
 * A visszaadott sorrend a MEGENGEDETT lista sorrendje, nem a beküldésé.
 */
export function normalizeAvailableDays(input: unknown, allowed: string[]): string[] {
  const raw = Array.isArray(input) ? input : typeof input === 'string' && input ? [input] : [];
  const picked = new Set(raw.map((d) => String(d ?? '').trim().toLowerCase()).filter(Boolean));
  return allowed.map((d) => d.trim()).filter((d) => picked.has(d.toLowerCase()));
}

export type ChampionshipOptions = {
  /** Ha igaz, legalább egy megfelelő napot meg kell jelölni (a felugró CTA-űrlap ilyen). */
  requireDays?: boolean;
  allowedDays?: string[];
};

export function validateChampionship(
  input: ChampionshipInput,
  opts: ChampionshipOptions = {},
): ValidationResult {
  if (!input || typeof input !== 'object' || Array.isArray(input) || Object.entries(input).some(([key, value]) => !['consent', 'availableDays', 'activeRequest', 'removeRequest', 'hasPhoto', 'hasVideos'].includes(key) && value != null && typeof value !== 'string')) return { ok: false, error: 'Hibás űrlapadat. Töltsd újra az oldalt, és próbáld újra.' };
  if (input.website && String(input.website).trim() !== '') return { ok: false, error: 'spam' };
  if (!input.name || input.name.trim().length < 2) return { ok: false, error: 'A név megadása kötelező.' };
  if (!input.email || !EMAIL_RE.test(input.email)) return { ok: false, error: 'Érvényes email cím szükséges.' };
  if (!input.stageName || input.stageName.trim().length < 2) return { ok: false, error: 'A művésznév megadása kötelező.' };
  if (opts.requireDays) {
    const days = normalizeAvailableDays(input.availableDays, opts.allowedDays ?? DEFAULT_CHAMPIONSHIP_DAYS);
    if (days.length === 0) return { ok: false, error: 'Jelöld meg, melyik nap(ok) felelnek meg neked.' };
  }
  if (!isConsented(input.consent)) return { ok: false, error: 'Kérjük, fogadd el a jelentkezés feltételeit.' };
  return { ok: true };
}

// Havi klub jelentkezés: név/művésznév, email, és típus (verseny / open mic).
export type MonthlyContestInput = {
  name?: string;
  email?: string;
  entryType?: string; // 'verseny' | 'openmic'
  website?: string;
};

export function validateMonthlyContest(input: MonthlyContestInput): ValidationResult {
  if (!input || typeof input !== 'object' || Array.isArray(input) || Object.entries(input).some(([key, value]) => !['consent', 'availableDays', 'activeRequest', 'removeRequest', 'hasPhoto', 'hasVideos'].includes(key) && value != null && typeof value !== 'string')) return { ok: false, error: 'Hibás űrlapadat. Töltsd újra az oldalt, és próbáld újra.' };
  if (input.website && String(input.website).trim() !== '') return { ok: false, error: 'spam' };
  if (!input.name || input.name.trim().length < 2) return { ok: false, error: 'A neved / művészneved megadása kötelező.' };
  if (!input.email || !EMAIL_RE.test(input.email)) return { ok: false, error: 'Érvényes email cím szükséges.' };
  if (input.entryType !== 'verseny' && input.entryType !== 'openmic') return { ok: false, error: 'Válaszd ki, versenyre vagy open mic-ra jelentkezel.' };
  return { ok: true };
}

// Klub beküldés: város + Facebook (vagy más) link kötelező.
export type SlamClubInput = {
  city?: string;
  name?: string;
  facebookUrl?: string;
  email?: string;
  website?: string;
};
export function validateSlamClub(input: SlamClubInput): ValidationResult {
  if (!input || typeof input !== 'object' || Array.isArray(input) || Object.entries(input).some(([key, value]) => !['consent', 'availableDays', 'activeRequest', 'removeRequest', 'hasPhoto', 'hasVideos'].includes(key) && value != null && typeof value !== 'string')) return { ok: false, error: 'Hibás űrlapadat. Töltsd újra az oldalt, és próbáld újra.' };
  if (input.website && String(input.website).trim() !== '') return { ok: false, error: 'spam' };
  if (!input.city || input.city.trim().length < 2) return { ok: false, error: 'A város megadása kötelező.' };
  if (!input.facebookUrl || !/^https?:\/\/\S+$/i.test(input.facebookUrl.trim())) return { ok: false, error: 'Érvényes link szükséges (https://…).' };
  if (input.email && !EMAIL_RE.test(input.email)) return { ok: false, error: 'Az email cím nem érvényes.' };
  return { ok: true };
}

// Slammer-önszerkesztő kérés a profiloldalról: bio/link módosítás, új fotó, vagy
// „ne szerepeljek" jelzés. Legalább az egyik értelmes mező kell. Email opcionális.
export type SlammerEditInput = {
  slammerSlug?: string;
  bioChange?: string;
  linksChange?: string;
  facebookLink?: string;
  instagramLink?: string;
  removeRequest?: unknown;
  email?: string;
  website?: string; // honeypot
  activeRequest?: unknown;
  hasVideos?: boolean;
  hasPhoto?: boolean; // a szerver tölti ki, ha van feltöltött fájl
};

export function validateSlammerEdit(input: SlammerEditInput): ValidationResult {
  if (!input || typeof input !== 'object' || Array.isArray(input) || Object.entries(input).some(([key, value]) => !['consent', 'availableDays', 'activeRequest', 'removeRequest', 'hasPhoto', 'hasVideos'].includes(key) && value != null && typeof value !== 'string')) return { ok: false, error: 'Hibás űrlapadat. Töltsd újra az oldalt, és próbáld újra.' };
  if (input.website && String(input.website).trim() !== '') return { ok: false, error: 'spam' };
  if (!input.slammerSlug || input.slammerSlug.trim().length < 1) return { ok: false, error: 'Hiányzó slammer-azonosító.' };
  const remove = isConsented(input.removeRequest);
  const hasContent =
    remove ||
    !!input.hasPhoto ||
    !!input.hasVideos ||
    isConsented(input.activeRequest) ||
    (input.bioChange && input.bioChange.trim().length >= 3) ||
    (input.linksChange && input.linksChange.trim().length >= 3) ||
    !!input.facebookLink?.trim() ||
    !!input.instagramLink?.trim();
  if (!hasContent) return { ok: false, error: 'Írd le, mit módosítanál, tölts fel képet, vagy jelöld a kérést.' };
  if (input.email && !EMAIL_RE.test(input.email)) return { ok: false, error: 'Az email cím nem érvényes.' };
  return { ok: true };
}

/**
 * Közösségi profil linkje a profiljavító űrlapról. Elfogadjuk a séma nélküli címet
 * („instagram.com/nev”) és Instagramnál a @felhasználónevet is; a profilra csak
 * https://facebook.com vagy https://instagram.com alatti cím kerülhet.
 */
export function normalizeSocialLink(value: unknown, platform: 'facebook' | 'instagram'): { ok: true; url: string } | { ok: false; error: string } {
  let raw = String(value ?? '').trim();
  if (!raw) return { ok: true, url: '' };
  const label = platform === 'facebook' ? 'Facebook' : 'Instagram';
  const art = platform === 'facebook' ? 'a' : 'az';
  if (platform === 'instagram' && /^@?[A-Za-z0-9._]{1,30}$/.test(raw) && !raw.includes('.com')) raw = `https://instagram.com/${raw.replace(/^@/, '')}`;
  if (!/^https?:\/\//i.test(raw)) raw = `https://${raw}`;
  let url: URL;
  try { url = new URL(raw); } catch { return { ok: false, error: `${art === 'a' ? 'A' : 'Az'} ${label}-link nem érvényes.` }; }
  const host = url.hostname.toLowerCase();
  const hosts = platform === 'facebook' ? ['facebook.com', 'fb.com'] : ['instagram.com'];
  if (!hosts.some((h) => host === h || host.endsWith(`.${h}`)) || url.pathname.length < 2) {
    return { ok: false, error: `${art === 'a' ? 'A' : 'Az'} ${label}-mezőbe ${art} ${label}-profilod linkjét írd (pl. https://${hosts[0]}/neved).` };
  }
  url.protocol = 'https:';
  if (host === 'fb.com' || host.endsWith('.fb.com')) url.hostname = 'facebook.com';
  url.hash = '';
  return { ok: true, url: url.toString().slice(0, 300) };
}

// A jelölőnégyzet sokféleképp érkezhet (true, "true", "on", "1") — egységesítjük.
export function isConsented(v: unknown): boolean {
  return v === true || v === 'true' || v === 'on' || v === '1' || v === 1;
}
