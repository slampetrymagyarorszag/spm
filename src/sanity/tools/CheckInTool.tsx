import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useClient, useCurrentUser } from 'sanity';
import { Box, Button, Card, Flex, Heading, Select, Spinner, Stack, Text, TextInput } from '@sanity/ui';
import {
  ATTENDANCE_LABELS, SECTION_LABELS, SECTION_ORDER, attendanceSummary, buildAttendees, closeTargets, clubChoices, matchesSearch,
  type Attendance, type Attendee, type CheckInRow, type Section,
} from '../../lib/checkIn';
import { MONTHLY_CONTEST_QUERY, resolveMonthlyContest, type MonthlyContestDoc } from '../../lib/monthlyContestSchedule';
import { DEFAULT_CONTEST_LIMIT, DEFAULT_OPEN_MIC_LIMIT, cancelDeadline, isLateCancel, type Limits } from '../../lib/clubRoster';

const QUERY = `*[_type == "formSubmission" && kind == "havi-klub" && !(_id in path("drafts.**"))]{
  _id,kind,name,email,entryType,contextLabel,submittedAt,attendance,attendanceAt,initialStatus,promotedAt,cancelledAt,
  cancelChannel,lateCancel,penaltyReason,penaltyClub,penaltyWaivedAt,clubStartsAt,contestantLimit,openMicLimit}`;
const MAILS = '*[_type == "contestMail" && handled != true] | order(receivedAt desc)[0...50]{_id,receivedAt,fromEmail,fromName,intent,club,threadUrl}';
const CLUB_KEY = 'spm.checkin.club';

type Settings = { monthLabel?: string; startsAt?: string; contestantLimit?: number; openMicLimit?: number };
type ContestMail = { _id: string; receivedAt?: string; fromEmail?: string; fromName?: string; intent?: 'cancel' | 'register'; club?: string; threadUrl?: string };

const fmt = (iso?: string | null) => (iso ? new Date(iso).toLocaleString('hu-HU', { month: 'short', day: 'numeric', weekday: 'short', hour: '2-digit', minute: '2-digit' }) : '');
const CHANNEL: Record<string, string> = { link: 'lemondó linkkel', email: 'emailben', manual: 'kézzel rögzítve' };

/**
 * Beléptetés a havi klubon: telefonról is kezelhető névsor, szekciókra bontva (versenyzők,
 * open mic, várólisták, felfüggesztettek, lemondók). A kézi lemondás után a várólista
 * automatikusan frissül; az ellenőrizendő contest@ levelek a lap tetején látszanak.
 */
export function CheckInTool() {
  const client = useClient({ apiVersion: '2024-01-01' });
  const user = useCurrentUser();
  const [rows, setRows] = useState<CheckInRow[] | null>(null);
  const [settings, setSettings] = useState<Settings>({});
  const [mails, setMails] = useState<ContestMail[]>([]);
  const [club, setClub] = useState('');
  const [search, setSearch] = useState('');
  const [busyKey, setBusyKey] = useState('');
  const [confirmClose, setConfirmClose] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const reloadTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const current = (settings.monthLabel || '').trim().normalize();
  const by = user?.name || user?.email || 'ismeretlen';

  const load = useCallback(async () => {
    try {
      const [data, s, m] = await Promise.all([
        client.fetch<CheckInRow[]>(QUERY, {}, { perspective: 'published' }),
        client.fetch<MonthlyContestDoc | null>(MONTHLY_CONTEST_QUERY).then((doc) => resolveMonthlyContest(doc).current),
        client.fetch<ContestMail[]>(MAILS),
      ]);
      setRows(data || []);
      setSettings(s || {});
      setMails(m || []);
      setError(null);
    } catch (e: any) {
      setError(e?.message || 'A jelentkezőket nem sikerült betölteni.');
      setRows((r) => r ?? []);
    }
  }, [client]);

  useEffect(() => { load(); }, [load]);

  // Ha két telefonról is beléptetnek, vagy közben lemond valaki, az is megjelenik.
  useEffect(() => {
    const sub = client
      .listen('*[(_type == "formSubmission" && kind == "havi-klub") || _type == "contestMail"]', {}, { includeResult: false, visibility: 'query' })
      .subscribe(() => {
        if (reloadTimer.current) clearTimeout(reloadTimer.current);
        reloadTimer.current = setTimeout(load, 600);
      });
    return () => { sub.unsubscribe(); if (reloadTimer.current) clearTimeout(reloadTimer.current); };
  }, [client, load]);

  const clubs = useMemo(() => clubChoices(rows || []), [rows]);

  // Alapértelmezés: a legutóbb választott klub, különben az éppen nyitott havi klub, különben a legfrissebb.
  useEffect(() => {
    if (club || !clubs.length) return;
    let saved = '';
    try { saved = localStorage.getItem(CLUB_KEY) || ''; } catch { /* privát mód */ }
    const pick = [saved, current].find((l) => l && clubs.some((c) => c.label === l)) || clubs[0].label;
    setClub(pick);
  }, [clubs, club, current]);

  const chooseClub = (label: string) => {
    setClub(label);
    setConfirmClose(false);
    try { localStorage.setItem(CLUB_KEY, label); } catch { /* privát mód */ }
  };

  // Ugyanaz a létszám- és időpontszabály, mint a szerveren (clubServer.loadClub).
  const clubRows = useMemo(() => (rows || []).filter((r) => (r.contextLabel || '').trim().normalize() === club), [rows, club]);
  const latest = (k: keyof CheckInRow) => [...clubRows].sort((a, b) => (b.submittedAt || '').localeCompare(a.submittedAt || '')).find((r) => r[k] != null)?.[k];
  const isCurrent = !!club && club === current;
  const limits: Limits = isCurrent
    ? { contest: settings.contestantLimit ?? DEFAULT_CONTEST_LIMIT, openMic: settings.openMicLimit ?? DEFAULT_OPEN_MIC_LIMIT }
    : { contest: latest('contestantLimit'), openMic: latest('openMicLimit') };
  const startsAt = (isCurrent && settings.startsAt) || (latest('clubStartsAt') as string | undefined) || null;
  const deadline = cancelDeadline(startsAt);

  const attendees = useMemo(() => (club ? buildAttendees(rows || [], club, limits) : []),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [rows, club, limits.contest, limits.openMic]);
  const visible = attendees.filter((a) => matchesSearch(a, search));
  const summary = attendanceSummary(attendees.filter((a) => a.section === 'contest' || a.section === 'openmic' || a.status === 'arrived'));
  const toClose = closeTargets(attendees);
  const reviewMails = mails.filter((m) => !m.club || m.club === club);

  const refreshWaitlist = async () => {
    try {
      const res = await fetch('/api/club-reconcile', { method: 'POST' });
      const json = await res.json().catch(() => ({}));
      if (json?.promoted) setNote(`${json.promoted} várólistás bekerült, és emailt kapott.`);
    } catch { /* a contest-levelek feldolgozása is frissíti néhány percen belül */ }
  };

  const patchPeople = async (targets: Attendee[], set: Record<string, unknown> | null, unset: string[] = []) => {
    const ids = targets.flatMap((a) => a.ids);
    if (!ids.length) return false;
    setBusyKey(targets.length === 1 ? targets[0].key : '*');
    setError(null);
    try {
      for (let i = 0; i < ids.length; i += 100) {
        const tx = client.transaction();
        for (const id of ids.slice(i, i + 100)) tx.patch(id, (p) => { let q = p; if (set) q = q.set(set); if (unset.length) q = q.unset(unset); return q; });
        await tx.commit({ visibility: 'sync' });
      }
      return true;
    } catch (e: any) {
      setError(`Nem sikerült menteni: ${e?.message || 'ismeretlen hiba'}. Nézd meg a kapcsolatot, és próbáld újra.`);
      return false;
    } finally {
      await load();
      setBusyKey('');
    }
  };

  const setStatus = async (targets: Attendee[], status: Attendance | null) => {
    const at = new Date().toISOString();
    const ids = targets.flatMap((a) => a.ids);
    // Azonnali visszajelzés az ajtónál; hiba esetén a betöltés visszaállítja.
    setRows((prev) => (prev || []).map((r) => (ids.includes(r._id) ? { ...r, attendance: status ?? undefined, attendanceAt: status ? at : undefined } : r)));
    if (status) return patchPeople(targets, { attendance: status, attendanceAt: at, attendanceBy: by });
    const wasCancelled = targets.some((a) => a.status === 'cancelled');
    const ok = await patchPeople(targets, null, ['attendance', 'attendanceAt', 'attendanceBy', 'cancelledAt', 'cancelChannel', 'lateCancel']);
    if (ok && wasCancelled) await refreshWaitlist();
    return ok;
  };

  const cancelManually = async (a: Attendee) => {
    const now = new Date();
    const late = isLateCancel(now, startsAt);
    const hadSpot = a.section === 'contest' || a.section === 'openmic';
    const promotedLate = !!(a.promotedAt && deadline && a.promotedAt >= deadline);
    const set: Record<string, unknown> = { attendance: 'cancelled', attendanceAt: now.toISOString(), attendanceBy: by, cancelledAt: now.toISOString(), cancelChannel: 'manual' };
    if (late !== undefined) set.lateCancel = late && hadSpot && !promotedLate;
    if (await patchPeople([a], set)) await refreshWaitlist();
  };

  const waivePenalty = async (a: Attendee) => {
    if (await patchPeople([a], { penaltyWaivedAt: new Date().toISOString() })) await refreshWaitlist();
  };

  const markMailHandled = async (m: ContestMail) => {
    setMails((list) => list.filter((x) => x._id !== m._id));
    try { await client.patch(m._id).set({ handled: true, handledBy: by }).commit(); } catch { await load(); }
  };

  const closeEvening = async () => {
    setConfirmClose(false);
    await setStatus(toClose, 'noShow');
  };

  if (rows === null) {
    return <Card padding={4}><Flex gap={2} align="center"><Spinner /><Text>Jelentkezők betöltése…</Text></Flex></Card>;
  }

  const sectionList = (section: Section) => {
    const list = visible.filter((a) => a.section === section);
    return section === 'waitlist' || section === 'openmicWaitlist' ? list.sort((x, y) => (x.position ?? 0) - (y.position ?? 0)) : list;
  };
  const counts = (section: Section) => attendees.filter((a) => a.section === section).length;
  const limitText = (section: Section) =>
    section === 'contest' && limits.contest ? ` · ${counts('contest')}/${limits.contest}` : section === 'openmic' && limits.openMic ? ` · ${counts('openmic')}/${limits.openMic}` : ` · ${counts(section)}`;

  const personCard = (a: Attendee) => (
    <Card key={a.key} padding={3} radius={2} border tone={a.status === 'arrived' ? 'positive' : a.status === 'noShow' ? 'critical' : a.status === 'cancelled' ? 'caution' : 'default'}>
      <Flex gap={3} align="center" wrap="wrap">
        <Stack space={2} flex={1} style={{ minWidth: 180 }}>
          <Text size={2} weight="semibold">{a.position ? `${a.position}. ` : ''}{a.name}</Text>
          <Text size={1} muted>
            {[a.entryType, a.email, a.submissions > 1 ? `${a.submissions}× jelentkezett` : '', a.promotedAt ? `várólistáról bekerült ${fmt(a.promotedAt)}` : ''].filter(Boolean).join(' · ')}
          </Text>
          {a.status === 'cancelled' && (
            <Text size={1}>
              {a.lateCancel ? '⏰ Határidő után mondta le' : 'Lemondta'}{a.statusAt ? ` · ${fmt(a.statusAt)}` : ''}{a.cancelChannel ? ` · ${CHANNEL[a.cancelChannel]}` : ''}
              {a.lateCancel ? ' — a következő klubestre nem nevezhet.' : ''}
            </Text>
          )}
          {a.section === 'suspended' && (
            <Text size={1}>⛔ Az előző klubon ({a.penaltyClub || '?'}) {a.penaltyReason === 'noShow' ? 'nem jött el' : 'határidő után mondta le'}, ezért erre a klubestre nem nevezhet.</Text>
          )}
          {(a.priorNoShows > 0 || a.priorLateCancels > 0) && (
            <Text size={1}>⚠️ Korábban: {[a.priorNoShows ? `${a.priorNoShows}× nem jött el` : '', a.priorLateCancels ? `${a.priorLateCancels}× határidő után mondta le` : ''].filter(Boolean).join(', ')}.</Text>
          )}
          {a.sameNameElsewhere && <Text size={1}>👥 Ugyanilyen néven más emailcímmel is jelentkezett valaki; valószínűleg ugyanaz az ember. Elég az egyiket jelölni, a másik az est lezárásakor nem kap „nem jött el” jelölést.</Text>}
          {a.status === 'noShow' && <Text size={1}>{ATTENDANCE_LABELS.noShow}</Text>}
        </Stack>
        <Flex gap={2} wrap="wrap">
          {a.section === 'suspended' ? (
            <Button text="Mégis nevezhet" mode="ghost" padding={3} disabled={!!busyKey} onClick={() => waivePenalty(a)} title="A várólista végére kerül" />
          ) : a.status === 'arrived' ? (
            <Button text="✓ Itt van" tone="positive" padding={3} fontSize={2} disabled={!!busyKey} onClick={() => setStatus([a], null)} title="Koppints a visszavonáshoz" />
          ) : a.status !== 'cancelled' ? (
            <Button text="Megérkezett" tone="positive" mode={a.status ? 'ghost' : 'default'} padding={3} fontSize={2} disabled={!!busyKey} onClick={() => setStatus([a], 'arrived')} />
          ) : null}
          {!a.status && a.section !== 'suspended' && <Button text="Lemondta" mode="ghost" padding={3} disabled={!!busyKey} onClick={() => cancelManually(a)} />}
          {a.status && a.status !== 'arrived' && <Button text="Visszavonás" mode="ghost" padding={3} disabled={!!busyKey} onClick={() => setStatus([a], null)} />}
        </Flex>
      </Flex>
    </Card>
  );

  return (
    <Card padding={[3, 4]} style={{ minHeight: '100%' }}>
      <Stack space={4} style={{ maxWidth: 760, margin: '0 auto' }}>
        <Stack space={2}>
          <Heading size={2}>Beléptetés</Heading>
          <Text size={1} muted>Koppints a „Megérkezett” gombra, amikor valaki odaér. Aki kezdésig nem regisztrál, annak a helyére a várólista következője léphet be. A végén a lap alján jelöld, ki nem jött el.</Text>
        </Stack>

        {reviewMails.length > 0 && (
          <Card padding={3} radius={2} border tone="caution">
            <Stack space={3}>
              <Text size={1} weight="semibold">📩 Ellenőrizendő levelek a contest@ címről ({reviewMails.length})</Text>
              <Text size={1} muted>Lemondásnak vagy jelentkezésnek tűnnek, de nem lehetett egyértelműen rögzíteni őket. Nyisd meg a levelet, intézd el a névsorban, majd jelöld elintézettnek.</Text>
              {reviewMails.map((m) => {
                const match = attendees.find((a) => a.email.toLowerCase() === (m.fromEmail || '').toLowerCase() && !a.status);
                return (
                  <Card key={m._id} padding={2} radius={2} border>
                    <Flex gap={2} align="center" wrap="wrap">
                      <Stack space={2} flex={1} style={{ minWidth: 180 }}>
                        <Text size={1} weight="semibold">{m.intent === 'cancel' ? 'Lemondás?' : 'Jelentkezés emailben?'} · {m.fromName || m.fromEmail}</Text>
                        <Text size={1} muted>{[m.fromName ? m.fromEmail : '', fmt(m.receivedAt), match ? `a névsorban: ${match.name}` : 'nincs a névsorban'].filter(Boolean).join(' · ')}</Text>
                      </Stack>
                      {m.threadUrl && <Button as="a" href={m.threadUrl} target="_blank" rel="noreferrer" text="Levél" mode="ghost" />}
                      {m.intent === 'cancel' && match && <Button text="Lemondás rögzítése" tone="caution" disabled={!!busyKey} onClick={async () => { await cancelManually(match); await markMailHandled(m); }} />}
                      <Button text="Elintézve" mode="ghost" onClick={() => markMailHandled(m)} />
                    </Flex>
                  </Card>
                );
              })}
            </Stack>
          </Card>
        )}

        {!clubs.length ? (
          <Card padding={3} tone="caution" radius={2}><Text size={1}>Még nincs havi klubos jelentkezés.</Text></Card>
        ) : (
          <>
            <Select aria-label="Melyik havi klub" value={club} onChange={(e) => chooseClub(e.currentTarget.value)} fontSize={2}>
              {clubs.map((c) => <option key={c.label} value={c.label}>{c.label}{c.label === current ? ' (most nyitott)' : ''} · {c.count} fő</option>)}
            </Select>
            {deadline && <Text size={1} muted>Kezdés: {fmt(startsAt)} · lemondási határidő: {fmt(deadline)}</Text>}

            <Card padding={3} radius={2} tone="primary" style={{ position: 'sticky', top: 0, zIndex: 2 }}>
              <Stack space={3}>
                <Flex gap={3} wrap="wrap">
                  <Text size={2}><strong>{summary.arrived}</strong> / {summary.total} megérkezett</Text>
                  <Text size={1} muted>{summary.pending} várható · {counts('waitlist') + counts('openmicWaitlist')} várólistán · {counts('cancelled')} lemondta · {summary.noShow} nem jött</Text>
                </Flex>
                <TextInput aria-label="Keresés név szerint" placeholder="Keresés név vagy email szerint…" value={search} onChange={(e) => setSearch(e.currentTarget.value)} fontSize={2} padding={3} />
              </Stack>
            </Card>

            {error && <Card padding={3} tone="critical" radius={2}><Text size={1}>{error}</Text></Card>}
            {note && <Card padding={3} tone="positive" radius={2}><Text size={1}>{note}</Text></Card>}

            {SECTION_ORDER.map((section) => {
              const list = sectionList(section);
              if (!list.length && section !== 'contest') return null;
              return (
                <Stack key={section} space={2}>
                  <Text size={1} weight="semibold">{SECTION_LABELS[section]}{limitText(section)}</Text>
                  {list.map(personCard)}
                  {!list.length && <Text size={1} muted>Nincs találat.</Text>}
                </Stack>
              );
            })}

            <Card padding={3} radius={2} border tone="caution">
              <Stack space={3}>
                <Text size={1}><strong>Az est végén:</strong> akiknek helyük volt, de nem érkeztek meg és nem mondták le ({toClose.length} fő), „nem jött el” jelölést kapnak; ők a következő klubestre nem nevezhetnek. A várólistásokat nem jelöljük. Ez később visszavonható.</Text>
                {!confirmClose ? (
                  <Box><Button text="Est lezárása…" tone="caution" disabled={!toClose.length || !!busyKey} onClick={() => setConfirmClose(true)} /></Box>
                ) : (
                  <Flex gap={2} wrap="wrap">
                    <Button text={`Igen, ${toClose.length} fő nem jött el`} tone="critical" disabled={!!busyKey} onClick={closeEvening} />
                    <Button text="Mégse" mode="ghost" onClick={() => setConfirmClose(false)} />
                  </Flex>
                )}
              </Stack>
            </Card>
          </>
        )}
      </Stack>
    </Card>
  );
}
