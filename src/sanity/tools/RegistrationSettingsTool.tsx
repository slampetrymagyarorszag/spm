import { monthlyContestInUse, saveRegistrationSettings, type MonthlyContestSettings } from '../lib/registrationSettings';
import { resolveMonthlyContest } from '../../lib/monthlyContestSchedule';
import { useCallback, useEffect, useState } from 'react';
import { DEFAULT_CONTEST_LIMIT, DEFAULT_OPEN_MIC_LIMIT, cancelDeadline } from '../../lib/clubRoster';
import { useClient } from 'sanity';
import { Box, Button, Card, Flex, Heading, Spinner, Stack, Text, TextInput, TextArea } from '@sanity/ui';

type Settings = {
  _rev?: string;
  championshipCtaEnabled?: boolean;
  championshipCtaLabel?: string;
  championshipCtaUrl?: string;
  championshipCtaIntro?: string;
  championshipDays?: string[];
  championshipCtaFrom?: string;
  championshipCtaTo?: string;
  monthlyContest?: MonthlyContestSettings;
  upcomingMonthlyContests?: MonthlyContestSettings[];
  nextMonthlyContest?: MonthlyContestSettings | null;
};

const toLocal = (value?: string) => {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  const local = new Date(date.getTime() - date.getTimezoneOffset() * 60000);
  return local.toISOString().slice(0, 16);
};
const toIso = (value: string) => {
  if (!value) return undefined;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? undefined : date.toISOString();
};
const inputStyle = { width: '100%', boxSizing: 'border-box' as const, padding: '10px', borderRadius: 4, border: '1px solid var(--card-border-color)', background: 'var(--card-bg-color)', color: 'inherit' };
const newKey = () => Math.random().toString(36).slice(2, 12);
const monthNames = ['januári', 'februári', 'márciusi', 'áprilisi', 'májusi', 'júniusi', 'júliusi', 'augusztusi', 'szeptemberi', 'októberi', 'novemberi', 'decemberi'];

export function RegistrationSettingsTool() {
  const client = useClient({ apiVersion: '2024-01-01' });
  const [data, setData] = useState<Settings | null>(null);
  const [now, setNow] = useState(Date.now);
  const [savedMonthly, setSavedMonthly] = useState<MonthlyContestSettings>();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [promotedNote, setPromotedNote] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(async () => {
    setError(null);
    try {
      const settings = await client.fetch<Settings | null>('*[_id == "siteSettings"][0]{_rev,championshipCtaEnabled,championshipCtaLabel,championshipCtaUrl,championshipCtaIntro,championshipDays,championshipCtaFrom,championshipCtaTo,monthlyContest,upcomingMonthlyContests,nextMonthlyContest}', {}, {perspective: 'raw'});
      // A nyitási idő nélküli tételek (régi piszkozat) is látsszanak, hogy pótolni lehessen.
      const raw = [...(settings?.upcomingMonthlyContests || [])];
      const legacy = settings?.nextMonthlyContest;
      if (legacy?.monthLabel?.trim() && !raw.some((m) => m.monthLabel?.trim() === legacy.monthLabel?.trim())) raw.push(legacy);
      const resolved = resolveMonthlyContest({ monthlyContest: settings?.monthlyContest, upcomingMonthlyContests: raw });
      const unscheduled = raw.filter((m) => !m.opensAt);
      const current = resolved.current || undefined;
      const upcoming = [...resolved.upcoming, ...unscheduled].map((m) => ({ ...m, _key: m._key || newKey() }));
      const { nextMonthlyContest: _legacy, ...rest } = settings || {};
      setData({ ...rest, monthlyContest: current, upcomingMonthlyContests: upcoming });
      setSavedMonthly(current);
      setPromotedNote(resolved.promoted && current?.monthLabel
        ? `A(z) ${current.monthLabel} jelentkezése az ütemezés szerint automatikusan átvette az aktuális helyet. Mentéskor ez rögzül.`
        : null);
    } catch (e: any) { setError(e?.message || 'Nem sikerült betölteni a beállításokat.'); }
  }, [client]);
  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    const deadlines = [
      data?.monthlyContest?.opensAt, data?.monthlyContest?.closesAt, savedMonthly?.closesAt,
      data?.championshipCtaFrom, data?.championshipCtaTo,
    ].filter((date): date is string => !!date).map(Date.parse);
    const upcoming = deadlines.filter((time) => time > now);
    if (!upcoming.length) return;
    const timer = setTimeout(() => setNow(Date.now()), Math.max(0, Math.min(2147483647, Math.min(...upcoming) - Date.now())));
    return () => clearTimeout(timer);
  }, [data, savedMonthly, now]);

  const change = (patch: Partial<Settings>) => { setData((old) => ({ ...(old || {}), ...patch })); setMessage(null); };
  const changeMonthly = (patch: Partial<NonNullable<Settings['monthlyContest']>>) => {
    setData((old) => ({ ...(old || {}), monthlyContest: { ...(old?.monthlyContest || {}), ...patch } }));
    setMessage(null);
  };
  const changeUpcoming = (key: string | undefined, patch: Partial<MonthlyContestSettings>) => {
    setData((old) => ({ ...old, upcomingMonthlyContests: (old?.upcomingMonthlyContests || []).map((m) => m._key === key ? { ...m, ...patch } : m) }));
    setMessage(null);
  };
  const removeUpcoming = (key: string | undefined) => {
    setData((old) => ({ ...old, upcomingMonthlyContests: (old?.upcomingMonthlyContests || []).filter((m) => m._key !== key) }));
    setMessage(null);
  };
  const field = (label: string, value: string | undefined, onChange: (value: string) => void, hint?: string) => <Stack space={2}>
    <Text size={1} weight="semibold">{label}</Text>
    <TextInput aria-label={label} value={value || ''} onChange={(e) => onChange(e.currentTarget.value)} />
    {hint && <Text size={1} muted>{hint}</Text>}
  </Stack>;
  const dateField = (label: string, value: string | undefined, onChange: (value: string | undefined) => void, hint = 'Üresen hagyva nincs időzítés.') => <Stack space={2}>
    <Text size={1} weight="semibold">{label}</Text>
    <input aria-label={label} type="datetime-local" style={inputStyle} value={toLocal(value)} onChange={(e) => onChange(toIso(e.currentTarget.value))} />
    <Text size={1} muted>{hint}</Text>
  </Stack>;
  const numberField = (label: string, value: number | undefined, fallback: number, onChange: (value: number | undefined) => void) => <Stack space={2}>
    <Text size={1} weight="semibold">{label}</Text>
    <TextInput aria-label={label} inputMode="numeric" placeholder={String(fallback)} value={value == null ? '' : String(value)}
      onChange={(e) => { const v = e.currentTarget.value.trim(); onChange(v === '' ? undefined : Number(v)); }} />
    <Text size={1} muted>Üresen hagyva {fallback}.</Text>
  </Stack>;
  // A klubest kezdete és a helyek száma: ebből számol a várólista és a lemondási határidő.
  const clubFields = (m: MonthlyContestSettings | null | undefined, onChange: (patch: Partial<MonthlyContestSettings>) => void, prefix = 'Klubest') => {
    const deadline = cancelDeadline(m?.startsAt);
    return <Stack space={3}>
      {dateField(`${prefix} kezdete`, m?.startsAt, (value) => onChange({ startsAt: value }),
        deadline ? `Lemondási határidő: ${new Date(deadline).toLocaleString('hu-HU', { month: 'long', day: 'numeric', weekday: 'long', hour: '2-digit', minute: '2-digit' })} (2 nappal előtte, 20:00).` : 'Ebből számoljuk a lemondási határidőt (2 nappal előtte, 20:00) és a késői lemondást.')}
      <Flex gap={3} wrap="wrap">
        <Box flex={1} style={{ minWidth: 160 }}>{numberField('Versenyzői helyek', m?.contestantLimit, DEFAULT_CONTEST_LIMIT, (value) => onChange({ contestantLimit: value }))}</Box>
        <Box flex={1} style={{ minWidth: 160 }}>{numberField('Open mic helyek', m?.openMicLimit, DEFAULT_OPEN_MIC_LIMIT, (value) => onChange({ openMicLimit: value }))}</Box>
      </Flex>
    </Stack>;
  };
  const currentState = (enabled?: boolean, from?: string, to?: string) => {
    if (!enabled) return 'Kikapcsolva';
    if (from && new Date(from).getTime() > now) return 'Időzítve — még nem nyílt meg';
    if (to && new Date(to).getTime() <= now) return 'Lezárult';
    return 'Aktív az aktuális beállítások szerint';
  };
  // Új ütemezett klub a sor végére: a megnevezés az utolsó klub utáni hónap.
  const addUpcoming = () => {
    const list = data?.upcomingMonthlyContests || [];
    const last = list[list.length - 1] || data?.monthlyContest || {};
    const match = last.monthLabel?.match(/^(\d{4})\.\s*(.+?)\s+klub$/i);
    const index = match ? monthNames.findIndex((name) => name === match[2].toLowerCase()) : -1;
    const nextIndex = (index + 1) % 12;
    const nextYear = match ? Number(match[1]) + (nextIndex === 0 ? 1 : 0) : undefined;
    const item: MonthlyContestSettings = {
      _key: newKey(),
      buttonLabel: last.buttonLabel || data?.monthlyContest?.buttonLabel,
      monthLabel: index >= 0 && nextYear ? `${nextYear}. ${monthNames[nextIndex]} klub` : '',
    };
    setData((old) => ({ ...old, upcomingMonthlyContests: [...(old?.upcomingMonthlyContests || []), item] }));
    setError(null);
    setMessage('Új klub került az ütemezés végére. Add meg a jelentkezés nyitását, zárását és a klubest kezdetét, majd mentsd a beállításokat.');
  };

  const save = async (activateNext = false) => {
    if (!data) return;
    setBusy(true); setError(null); setMessage(null);
    try {
      await saveRegistrationSettings(client, data, activateNext);
      await load();
      setMessage(activateNext
        ? 'A legközelebbi ütemezett klub mostantól az aktuális klub. A jelentkezés a beállított nyitástól érhető el.'
        : 'A beállítások mentve. A nyilvános oldal néhány percen belül frissül.');
    } catch (e: any) { setError(e?.message || 'Nem sikerült menteni.'); }
    finally { setBusy(false); }
  };

  return <Card padding={4} style={{ minHeight: '100%' }}>
    <Stack space={5} style={{ maxWidth: 850 }}>
      <Stack space={2}>
        <Heading size={2}>Jelentkezések beállításai</Heading>
        <Text size={1} muted>Itt állíthatod be a főoldali jelentkezések időpontjait. A következő havi klubokat előre ütemezheted: a nyitási időpontjukban automatikusan átveszik az aktuális helyet.</Text>
        <Text size={1} muted>Az időpontokat a böngésződ időzónájában látod ({Intl.DateTimeFormat().resolvedOptions().timeZone}).</Text>
      </Stack>
      {error && <Card padding={3} radius={2} tone="critical"><Text>{error}</Text></Card>}
      {message && <Card padding={3} radius={2} tone="positive"><Text>{message}</Text></Card>}
      {promotedNote && <Card padding={3} radius={2} tone="caution"><Text>{promotedNote}</Text></Card>}
      {!data && !error ? <Flex gap={2} align="center"><Spinner /><Text>Betöltés…</Text></Flex> : data ? <>
        <Card padding={4} radius={2} border><Stack space={4}>
          <Heading size={1}>Aktuális havi klub</Heading>
          <Text size={1} muted>{currentState(data.monthlyContest?.enabled, data.monthlyContest?.opensAt, data.monthlyContest?.closesAt)}</Text>
          <label><input type="checkbox" checked={!!data.monthlyContest?.enabled} onChange={(e) => changeMonthly({ enabled: e.currentTarget.checked })} /> Jelentkezési gomb bekapcsolva</label>
          {field('Melyik havi klub', data.monthlyContest?.monthLabel, (value) => changeMonthly({ monthLabel: value }), 'Például: 2026. októberi klub. Ez alapján lehet később külön exportálni.')}
          {field('Gomb felirata', data.monthlyContest?.buttonLabel, (value) => changeMonthly({ buttonLabel: value }))}
          <Flex gap={3} wrap="wrap"><Box flex={1} style={{ minWidth: 220 }}>{dateField('Jelentkezés nyitása', data.monthlyContest?.opensAt, (value) => changeMonthly({ opensAt: value }), 'Bekapcsolt jelentkezésnél üresen hagyva rögtön megnyílik.')}</Box><Box flex={1} style={{ minWidth: 220 }}>{dateField('Jelentkezés zárása', data.monthlyContest?.closesAt, (value) => changeMonthly({ closesAt: value }), 'Ettől az időponttól a gomb eltűnik, és a rendszer lezárja az űrlapot. Üresen hagyva kézzel zárhatod le.')}</Box></Flex>
          <Stack space={2}><Text size={1} weight="semibold">Rövid szöveg az űrlapban</Text><TextArea value={data.monthlyContest?.intro || ''} onChange={(e) => changeMonthly({ intro: e.currentTarget.value })} /></Stack>
          {clubFields(data.monthlyContest, changeMonthly)}
        </Stack></Card>
        <Card padding={4} radius={2} border><Stack space={4}>
          <Heading size={1}>Ütemezett havi klubok</Heading>
          <Text size={1} muted>Minden klubhoz add meg a jelentkezés nyitását és zárását. Amikor az előző klub jelentkezése lezárult és elérkezik a következő nyitása, az oldal magától átvált rá: a gomb megjelenik, a jelentkezések és a beléptető már ehhez a klubhoz tartoznak. Az ütemezést a Jelentkezési beállítások mentése gombbal mentheted.</Text>
          {(data.upcomingMonthlyContests || []).map((m, index) => <Card key={m._key} padding={3} radius={2} border tone={index === 0 ? 'primary' : 'default'}><Stack space={4}>
            <Flex align="center" justify="space-between" gap={3} wrap="wrap">
              <Text weight="semibold">{m.monthLabel || 'Új klub'}{m.opensAt ? ` — nyitás: ${new Date(m.opensAt).toLocaleString('hu-HU', { month: 'long', day: 'numeric', weekday: 'long', hour: '2-digit', minute: '2-digit' })}` : ' — nincs nyitási időpont'}</Text>
              <Button text="Eltávolítás" mode="bleed" tone="critical" disabled={busy} onClick={() => removeUpcoming(m._key)} />
            </Flex>
            {field('Klub megnevezése', m.monthLabel, (value) => changeUpcoming(m._key, { monthLabel: value }), 'Például: 2027. márciusi klub. Ez alapján lehet később külön exportálni.')}
            {field('Gomb felirata', m.buttonLabel, (value) => changeUpcoming(m._key, { buttonLabel: value }))}
            <Flex gap={3} wrap="wrap">
              <Box flex={1} style={{ minWidth: 220 }}>{dateField('Jelentkezés nyitása', m.opensAt, (value) => changeUpcoming(m._key, { opensAt: value }), 'Ettől kezdve ez lesz az aktuális klub (ha az előző már lezárult).')}</Box>
              <Box flex={1} style={{ minWidth: 220 }}>{dateField('Jelentkezés zárása', m.closesAt, (value) => changeUpcoming(m._key, { closesAt: value }), 'Ettől az időponttól a gomb eltűnik, és a rendszer lezárja az űrlapot.')}</Box>
            </Flex>
            <Stack space={2}><Text size={1} weight="semibold">Rövid szöveg az űrlapban</Text><TextArea aria-label={`Rövid szöveg: ${m.monthLabel || 'új klub'}`} value={m.intro || ''} onChange={(e) => changeUpcoming(m._key, { intro: e.currentTarget.value })} /></Stack>
            {clubFields(m, (patch) => changeUpcoming(m._key, patch))}
            {index === 0 && <Box><Button text="Váltás most erre a klubra" mode="ghost" disabled={busy || monthlyContestInUse(savedMonthly)} onClick={() => save(true)} /></Box>}
          </Stack></Card>)}
          <Box><Button text="Következő havi klub hozzáadása" mode="ghost" disabled={busy} onClick={addUpcoming} /></Box>
        </Stack></Card>
        <Card padding={4} radius={2} border><Stack space={4}>
          <Heading size={1}>Országos bajnokság</Heading>
          <Text size={1} muted>{currentState(data.championshipCtaEnabled, data.championshipCtaFrom, data.championshipCtaTo)}</Text>
          <label><input type="checkbox" checked={!!data.championshipCtaEnabled} onChange={(e) => change({ championshipCtaEnabled: e.currentTarget.checked })} /> Jelentkezési gomb bekapcsolva</label>
          {field('Gomb felirata', data.championshipCtaLabel, (value) => change({ championshipCtaLabel: value }))}
          <Flex gap={3} wrap="wrap"><Box flex={1} style={{ minWidth: 220 }}>{dateField('Nyitás', data.championshipCtaFrom, (value) => change({ championshipCtaFrom: value }))}</Box><Box flex={1} style={{ minWidth: 220 }}>{dateField('Zárás', data.championshipCtaTo, (value) => change({ championshipCtaTo: value }))}</Box></Flex>
          <Stack space={2}><Text size={1} weight="semibold">Választható előválogató napok — soronként egy</Text><TextArea rows={3} value={(data.championshipDays || []).join('\n')} onChange={(e) => change({ championshipDays: e.currentTarget.value.split('\n').map((line) => line.trim()) })} /></Stack>
          <Stack space={2}><Text size={1} weight="semibold">Rövid szöveg az űrlapban</Text><TextArea value={data.championshipCtaIntro || ''} onChange={(e) => change({ championshipCtaIntro: e.currentTarget.value })} /></Stack>
          {field('Másik cél-URL — általában maradjon üres', data.championshipCtaUrl, (value) => change({ championshipCtaUrl: value }), 'Ha kitöltöd, a gomb a jelentkezési űrlap helyett erre a címre visz.')}
        </Stack></Card>
        <Button text={busy ? 'Mentés…' : 'Jelentkezési beállítások mentése'} tone="primary" disabled={busy} onClick={() => save()} />
      </> : null}
    </Stack>
  </Card>;
}
