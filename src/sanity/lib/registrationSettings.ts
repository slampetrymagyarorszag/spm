import type { SanityClient } from '@sanity/client';
import { contestInUse, type MonthlyContest } from '../../lib/monthlyContestSchedule';
export type MonthlyContestSettings = MonthlyContest;

export function monthlyContestInUse(monthly?: MonthlyContestSettings | null) {
  return contestInUse(monthly);
}

const clubName = (m: MonthlyContestSettings) => m.monthLabel?.trim() || 'a következő klub';
const newKey = () => Math.random().toString(36).slice(2, 12);
const byOpening = (a: MonthlyContestSettings, b: MonthlyContestSettings) => Date.parse(a.opensAt!) - Date.parse(b.opensAt!);

function checkLimits(m: MonthlyContestSettings, owner = '') {
  for (const [label, value] of [['versenyzői helyek', m.contestantLimit], ['open mic helyek', m.openMicLimit]] as const) {
    if (value != null && !(Number.isInteger(value) && value > 0)) throw new Error(`${owner}A ${label} száma pozitív egész legyen.`);
  }
}

/** Az ütemezett klubok: mindegyiknek kell név, nyitás és zárás, és az időszakok nem fedhetik egymást. */
export function checkSchedule(current: MonthlyContestSettings | null | undefined, upcoming: MonthlyContestSettings[]) {
  const seen = new Set([current?.monthLabel?.trim()].filter(Boolean));
  for (const m of upcoming) {
    const owner = `${clubName(m)}: `;
    if (!m.monthLabel?.trim()) throw new Error('Minden ütemezett klubnak adj megnevezést.');
    if (seen.has(m.monthLabel.trim())) throw new Error(`${owner}ez a megnevezés már szerepel. Minden klubnak külön neve legyen.`);
    seen.add(m.monthLabel.trim());
    if (!m.opensAt || !m.closesAt) throw new Error(`${owner}az ütemezett klubhoz add meg a jelentkezés nyitását és zárását is.`);
    if (m.opensAt >= m.closesAt) throw new Error(`${owner}a zárásnak a nyitás után kell lennie.`);
    checkLimits(m, owner);
  }
  const sorted = [...upcoming].sort(byOpening);
  if (sorted.length && current?.enabled && !current.closesAt) {
    throw new Error('Ütemezett klubok mellett az aktuális klubnak is adj zárási időt, különben a következő nem indul el.');
  }
  let previous = current?.closesAt ? current : undefined;
  for (const m of sorted) {
    if (previous?.closesAt && Date.parse(m.opensAt!) < Date.parse(previous.closesAt)) {
      throw new Error(`${clubName(m)}: a jelentkezés nem nyílhat meg a(z) ${clubName(previous)} zárása előtt.`);
    }
    previous = m;
  }
  return sorted;
}

export async function saveRegistrationSettings(client: SanityClient, data: any, activateNext = false) {
  let upcoming: MonthlyContestSettings[] = (data.upcomingMonthlyContests || []).map(({ enabled: _enabled, ...m }: MonthlyContestSettings) => m);
  let monthly: MonthlyContestSettings = data.monthlyContest || {};
  if (activateNext) {
    const [next, ...rest] = [...upcoming].sort((a, b) => (a.opensAt || '').localeCompare(b.opensAt || ''));
    if (!next?.monthLabel?.trim()) throw new Error('A váltáshoz add meg a következő klub megnevezését.');
    if (next.opensAt && next.closesAt && next.opensAt >= next.closesAt) throw new Error('A következő havi klub zárásának a nyitás után kell lennie.');
    if (next.closesAt && Date.parse(next.closesAt) <= Date.now()) throw new Error('A következő klub zárási ideje már elmúlt.');
    const { _key, ...promoted } = next;
    monthly = { ...promoted, enabled: true };
    upcoming = rest;
  }
  if (monthly.enabled && !monthly.monthLabel?.trim()) throw new Error('A havi klub megnevezése kötelező, ha be van kapcsolva.');
  if (data.championshipCtaFrom && data.championshipCtaTo && data.championshipCtaFrom >= data.championshipCtaTo) throw new Error('A bajnoki zárásnak a nyitás után kell lennie.');
  if (monthly.opensAt && monthly.closesAt && monthly.opensAt >= monthly.closesAt) throw new Error('A havi klub zárásának a nyitás után kell lennie.');
  checkLimits(monthly);
  const schedule = checkSchedule(monthly, upcoming).map((m) => ({
    ...Object.fromEntries(Object.entries(m).filter(([, value]) => value != null && value !== '')),
    _type: 'scheduledMonthlyContest',
    _key: m._key || newKey(),
  }));
  // A createIfNotExists meglévő dokumentumon is új revíziót ad, ezért csak hiányzó beállításnál
  // fut; különben a revízióellenőrzés minden mentést „Más is módosította” hibával utasítana el.
  let [published,draft] = await client.getDocuments(['siteSettings','drafts.siteSettings']);
  if (!published) {
    await client.createIfNotExists({_id:'siteSettings',_type:'siteSettings'});
    [published,draft] = await client.getDocuments(['siteSettings','drafts.siteSettings']);
  }
  if (!published) throw new Error('Nem található a beállítás. Próbáld újra.');
  if (data._rev && data._rev !== published._rev) throw new Error('Más is módosította a beállításokat. Töltsd újra a felületet, és ellenőrizd az időpontokat.');
  if (activateNext && monthlyContestInUse(published.monthlyContest as MonthlyContestSettings | undefined)) {
    throw new Error('A váltás előtt zárd le az aktuális jelentkezést, és mentsd a beállításait.');
  }
  const set: Record<string,any> = {
    championshipCtaEnabled:!!data.championshipCtaEnabled,
    championshipCtaLabel:data.championshipCtaLabel || 'Jelentkezem az országos bajnokságra',
    championshipDays:(data.championshipDays || []).map((s:string)=>s.trim()).filter(Boolean),
    'monthlyContest.enabled':!!monthly.enabled,'monthlyContest.monthLabel':monthly.monthLabel || '',
    'monthlyContest.buttonLabel':monthly.buttonLabel || 'Jelentkezem a havi versenyre',
  };
  // A régi, egyelemes „következő klub” mező tartalma ilyenkor már az ütemezett sorban van.
  const unset:string[]=['nextMonthlyContest'];
  if (schedule.length) set.upcomingMonthlyContests = schedule; else unset.push('upcomingMonthlyContests');
  for (const [path,value] of Object.entries({championshipCtaUrl:data.championshipCtaUrl,championshipCtaIntro:data.championshipCtaIntro,championshipCtaFrom:data.championshipCtaFrom,championshipCtaTo:data.championshipCtaTo,'monthlyContest.intro':monthly.intro,'monthlyContest.opensAt':monthly.opensAt,'monthlyContest.closesAt':monthly.closesAt,'monthlyContest.startsAt':monthly.startsAt,'monthlyContest.contestantLimit':monthly.contestantLimit,'monthlyContest.openMicLimit':monthly.openMicLimit})) {
    if (value) set[path]=value; else unset.push(path);
  }
  const tx=client.transaction();
  for (const doc of [published,draft].filter(Boolean)) tx.patch(doc!._id,p=>p.ifRevisionId(doc!._rev).setIfMissing({monthlyContest:{_type:'object'}}).set(set).unset(unset));
  return tx.commit();
}
