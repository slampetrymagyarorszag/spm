/**
 * A havi klub jelentkezőinek szóló levelek szövege: visszaigazolás, felszabadult hely,
 * rögzített lemondás. Csak szöveget állít elő; a küldés az API-végpontok dolga.
 */
import { escapeHtml as esc } from './escape';
import { cancelDeadline, type EntryStatus } from './clubRoster';

const wrap = (inner: string) => `<div style="font-family:Inter,Arial,sans-serif;font-size:15px;line-height:1.6;color:#17171c;max-width:560px">${inner}
<p style="margin-top:28px;color:#6b6b76;font-size:13px">Slam Poetry Magyarország · havi klub<br>Kérdésed van? Válaszolj erre a levélre.</p></div>`;

const button = (href: string, label: string) =>
  `<p style="margin:22px 0"><a href="${esc(href)}" style="display:inline-block;background:#17171c;color:#fff;text-decoration:none;padding:11px 20px;border-radius:8px">${esc(label)}</a></p>`;

const fmt = (iso: string, opts: Intl.DateTimeFormatOptions) => new Date(iso).toLocaleString('hu-HU', { timeZone: 'Europe/Budapest', ...opts });

/** Pl. „december 2., szerda 20:00”. */
export function formatStart(startsAt?: string | null): string {
  if (!startsAt || Number.isNaN(Date.parse(startsAt))) return '';
  return `${fmt(startsAt, { month: 'long', day: 'numeric' })}, ${fmt(startsAt, { weekday: 'long' })} ${fmt(startsAt, { hour: '2-digit', minute: '2-digit' })}`;
}

/** A lemondási szabály (a klub szabályzata szerint), konkrét határidővel, ha ismert a kezdés. */
export function cancelRule(startsAt?: string | null): string {
  const deadline = cancelDeadline(startsAt);
  const until = deadline ? `${formatStart(deadline)}-ig (a klub előtt 2 nappal, este 8-ig)` : 'a klub előtt 2 nappal, este 8-ig';
  return `Ha mégsem tudsz jönni, kérjük, mondd le ${until}, hogy a várólistáról más bekerülhessen. Aki ezután mondja le, vagy kezdésig nem regisztrál személyesen a stábasztalnál, az a következő klubestre nem nevezhet.`;
}

const PENALTY_TEXT: Record<'lateCancel' | 'noShow', string> = {
  lateCancel: 'a határidő után mondtad le a részvételt',
  noShow: 'lemondás nélkül nem jöttél el',
};

export function confirmationMail(input: { name: string; club: string; status: EntryStatus; startsAt?: string | null; cancelLink?: string; contactEmail: string }) {
  const { name, club, status, startsAt, cancelLink, contactEmail } = input;
  const when = formatStart(startsAt);
  const intro = `<p>Szia ${esc(name)}!</p>
<p>Köszönjük, megkaptuk a jelentkezésedet: <strong>${esc(club)}</strong>${when ? `, ${esc(when)}` : ''}.</p>`;

  if (status.status === 'suspended') {
    const headline = 'Erre a klubestre most nem nevezhetsz';
    return {
      subject: `Jelentkezésed – ${club}`,
      html: wrap(`<h2 style="font-size:20px;margin:0 0 12px">${esc(headline)}</h2>${intro}
<p>Az előző klubon${status.club ? ` (${esc(status.club)})` : ''} ${esc(PENALTY_TEXT[status.reason])}, ezért a szabályzatunk szerint erre a klubestre nem nevezhetsz. Nézőként szeretettel várunk, a következő havi klubra pedig újra jelentkezhetsz.</p>
<p>Ha szerinted ez tévedés, válaszolj erre a levélre.</p>`),
    };
  }

  let headline: string;
  let detail: string;
  if (status.status === 'waitlist') {
    const where = status.queue === 'openmic' ? 'open mic' : 'verseny';
    headline = `Várólistára kerültél (${where}, ${status.position}. hely)`;
    detail = `A ${status.queue === 'openmic' ? 'open mices' : 'versenyzői'} helyek már beteltek. Ha valaki lemondja, a várólista sorrendjében lépnek be a következők, és erről azonnal emailt küldünk.`;
  } else if (status.status === 'openmic') {
    headline = 'Bekerültél az open micre';
    detail = 'Várunk! Kezdés előtt regisztrálj személyesen a stábasztalnál.';
  } else {
    headline = 'Bekerültél a versenyzők közé';
    detail = 'Várunk! Kezdés előtt regisztrálj személyesen a stábasztalnál.';
  }
  const rule = cancelRule(startsAt);
  const cancelPart = cancelLink
    ? `<p>${esc(rule)}</p>${button(cancelLink, 'Lemondom a jelentkezésemet')}<p style="color:#6b6b76;font-size:13px">A gomb egy megerősítő oldalt nyit meg; a lemondás csak ott, egy újabb kattintással történik meg.</p>`
    : `<p>${esc(rule)} Lemondani a ${esc(contactEmail)} címen tudsz.</p>`;
  return {
    subject: `${headline} – ${club}`,
    html: wrap(`<h2 style="font-size:20px;margin:0 0 12px">${esc(headline)}</h2>${intro}
<p>${esc(detail)}</p>
${cancelPart}`),
  };
}

export function promotionMail(input: { name: string; club: string; openMic?: boolean; startsAt?: string | null; cancelLink?: string; contactEmail: string }) {
  const when = formatStart(input.startsAt);
  const where = input.openMic ? 'az open micre' : 'a versenyzők közé';
  return {
    subject: `Felszabadult egy hely, bekerültél – ${input.club}`,
    html: wrap(`<h2 style="font-size:20px;margin:0 0 12px">Lemondás történt, bekerültél ${where}</h2>
<p>Szia ${esc(input.name)}!</p>
<p>Valaki lemondta a helyét, így a várólistáról bekerültél ${where}: <strong>${esc(input.club)}</strong>${when ? `, ${esc(when)}` : ''}. Kezdés előtt regisztrálj személyesen a stábasztalnál.</p>
${input.cancelLink
    ? `<p>Ha már nem tudsz jönni, kérjük, mondd le most, hogy a következő várólistás bekerülhessen.</p>${button(input.cancelLink, 'Mégsem tudok jönni')}`
    : `<p>Ha már nem tudsz jönni, írj a ${esc(input.contactEmail)} címre, hogy a következő várólistás bekerülhessen.</p>`}`),
  };
}

export function cancelReceiptMail(input: { name: string; club: string; viaEmail: boolean }) {
  return {
    subject: `Lemondás rögzítve – ${input.club}`,
    html: wrap(`<p>Szia ${esc(input.name)}!</p>
<p>Rögzítettük, hogy lemondtad a jelentkezésedet: <strong>${esc(input.club)}</strong>. Köszönjük, hogy szóltál; a helyedre a várólistáról léphet be valaki.</p>
${input.viaEmail ? '<p>A leveledből automatikusan rögzítettük. Ha félreértettük, és mégis jönnél, válaszolj erre a levélre.</p>' : ''}`),
  };
}
