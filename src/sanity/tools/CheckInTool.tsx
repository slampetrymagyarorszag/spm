import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useClient, useCurrentUser } from 'sanity';
import { Box, Button, Card, Flex, Heading, Select, Spinner, Stack, Text, TextInput } from '@sanity/ui';
import {
  ATTENDANCE_LABELS, attendanceSummary, buildAttendees, closeTargets, clubChoices, matchesSearch,
  type Attendance, type Attendee, type CheckInRow,
} from '../../lib/checkIn';

const QUERY = '*[_type == "formSubmission" && kind == "havi-klub" && !(_id in path("drafts.**"))]{_id,kind,name,email,entryType,contextLabel,submittedAt,attendance,attendanceAt}';
const CLUB_KEY = 'spm.checkin.club';

/**
 * Beléptetés a havi klubon: telefonról is kezelhető névsor. Az ajtós kipipálja, ki érkezett
 * meg; a végén a többieket egy gombbal „nem jött el”-nek jelöli. A jelölés a jelentkezésen
 * tárolódik, így a következő klubnál látszik, ki maradt már távol lemondás nélkül.
 */
export function CheckInTool() {
  const client = useClient({ apiVersion: '2024-01-01' });
  const user = useCurrentUser();
  const [rows, setRows] = useState<CheckInRow[] | null>(null);
  const [current, setCurrent] = useState('');
  const [club, setClub] = useState('');
  const [search, setSearch] = useState('');
  const [busyKey, setBusyKey] = useState('');
  const [confirmClose, setConfirmClose] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const reloadTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const load = useCallback(async () => {
    try {
      const [data, monthLabel] = await Promise.all([
        client.fetch<CheckInRow[]>(QUERY, {}, { perspective: 'published' }),
        client.fetch<string | null>('*[_type == "siteSettings"][0].monthlyContest.monthLabel'),
      ]);
      setRows(data || []);
      setCurrent((monthLabel || '').trim().normalize());
      setError(null);
    } catch (e: any) {
      setError(e?.message || 'A jelentkezőket nem sikerült betölteni.');
      setRows((r) => r ?? []);
    }
  }, [client]);

  useEffect(() => { load(); }, [load]);

  // Ha két telefonról is beléptetnek, a másik jelölése is megjelenik.
  useEffect(() => {
    const sub = client
      .listen('*[_type == "formSubmission" && kind == "havi-klub"]', {}, { includeResult: false, visibility: 'query' })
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

  const attendees = useMemo(() => (club ? buildAttendees(rows || [], club) : []), [rows, club]);
  const visible = attendees.filter((a) => matchesSearch(a, search));
  const summary = attendanceSummary(attendees);
  const toClose = closeTargets(attendees);

  const setStatus = async (targets: Attendee[], status: Attendance | null) => {
    const ids = targets.flatMap((a) => a.ids);
    if (!ids.length) return;
    setBusyKey(targets.length === 1 ? targets[0].key : '*');
    setError(null);
    const at = new Date().toISOString();
    const by = user?.name || user?.email || 'ismeretlen';
    // Azonnali visszajelzés az ajtónál; hiba esetén a betöltés visszaállítja.
    setRows((prev) => (prev || []).map((r) => (ids.includes(r._id) ? { ...r, attendance: status ?? undefined, attendanceAt: status ? at : undefined } : r)));
    try {
      for (let i = 0; i < ids.length; i += 100) {
        const tx = client.transaction();
        for (const id of ids.slice(i, i + 100)) {
          tx.patch(id, (p) => (status ? p.set({ attendance: status, attendanceAt: at, attendanceBy: by }) : p.unset(['attendance', 'attendanceAt', 'attendanceBy'])));
        }
        await tx.commit({ visibility: 'sync' });
      }
    } catch (e: any) {
      setError(`Nem sikerült menteni: ${e?.message || 'ismeretlen hiba'}. Nézd meg a kapcsolatot, és próbáld újra.`);
      await load();
    } finally {
      setBusyKey('');
    }
  };

  const closeEvening = async () => {
    setConfirmClose(false);
    await setStatus(toClose, 'noShow');
  };

  if (rows === null) {
    return <Card padding={4}><Flex gap={2} align="center"><Spinner /><Text>Jelentkezők betöltése…</Text></Flex></Card>;
  }

  return (
    <Card padding={[3, 4]} style={{ minHeight: '100%' }}>
      <Stack space={4} style={{ maxWidth: 760, margin: '0 auto' }}>
        <Stack space={2}>
          <Heading size={2}>Beléptetés</Heading>
          <Text size={1} muted>Koppints a „Megérkezett” gombra, amikor valaki odaér. A végén a lap alján jelöld, ki nem jött el.</Text>
        </Stack>

        {!clubs.length ? (
          <Card padding={3} tone="caution" radius={2}><Text size={1}>Még nincs havi klubos jelentkezés.</Text></Card>
        ) : (
          <>
            <Select aria-label="Melyik havi klub" value={club} onChange={(e) => chooseClub(e.currentTarget.value)} fontSize={2}>
              {clubs.map((c) => <option key={c.label} value={c.label}>{c.label}{c.label === current ? ' (most nyitott)' : ''} · {c.count} fő</option>)}
            </Select>

            <Card padding={3} radius={2} tone="primary" style={{ position: 'sticky', top: 0, zIndex: 2 }}>
              <Stack space={3}>
                <Flex gap={3} wrap="wrap">
                  <Text size={2}><strong>{summary.arrived}</strong> / {summary.total} megérkezett</Text>
                  <Text size={1} muted>{summary.pending} várható · {summary.cancelled} lemondta · {summary.noShow} nem jött</Text>
                </Flex>
                <TextInput aria-label="Keresés név szerint" placeholder="Keresés név vagy email szerint…" value={search} onChange={(e) => setSearch(e.currentTarget.value)} fontSize={2} padding={3} />
              </Stack>
            </Card>

            {error && <Card padding={3} tone="critical" radius={2}><Text size={1}>{error}</Text></Card>}

            <Stack space={2}>
              {visible.map((a) => (
                <Card key={a.key} padding={3} radius={2} border tone={a.status === 'arrived' ? 'positive' : a.status === 'noShow' ? 'critical' : a.status === 'cancelled' ? 'caution' : 'default'}>
                  <Flex gap={3} align="center" wrap="wrap">
                    <Stack space={2} flex={1} style={{ minWidth: 180 }}>
                      <Text size={2} weight="semibold">{a.name}</Text>
                      <Text size={1} muted>
                        {[a.entryType, a.email, a.submissions > 1 ? `${a.submissions}× jelentkezett` : ''].filter(Boolean).join(' · ')}
                      </Text>
                      {a.priorNoShows > 0 && <Text size={1}>⚠️ Korábban {a.priorNoShows} klubról maradt távol lemondás nélkül.</Text>}
                      {a.sameNameElsewhere && <Text size={1}>👥 Ugyanilyen néven más emailcímmel is jelentkezett valaki; valószínűleg ugyanaz az ember. Elég az egyiket jelölni, a másik az est lezárásakor nem kap „nem jött el” jelölést.</Text>}
                      {a.status && a.status !== 'arrived' && <Text size={1}>{ATTENDANCE_LABELS[a.status]}</Text>}
                    </Stack>
                    <Flex gap={2} wrap="wrap">
                      {a.status === 'arrived' ? (
                        <Button text="✓ Itt van" tone="positive" padding={3} fontSize={2} disabled={!!busyKey} onClick={() => setStatus([a], null)} title="Koppints a visszavonáshoz" />
                      ) : (
                        <Button text="Megérkezett" tone="positive" mode={a.status ? 'ghost' : 'default'} padding={3} fontSize={2} disabled={!!busyKey} onClick={() => setStatus([a], 'arrived')} />
                      )}
                      {!a.status && <Button text="Lemondta" mode="ghost" padding={3} disabled={!!busyKey} onClick={() => setStatus([a], 'cancelled')} />}
                      {a.status && a.status !== 'arrived' && <Button text="Visszavonás" mode="ghost" padding={3} disabled={!!busyKey} onClick={() => setStatus([a], null)} />}
                    </Flex>
                  </Flex>
                </Card>
              ))}
              {!visible.length && <Text size={1} muted>Nincs találat.</Text>}
            </Stack>

            <Card padding={3} radius={2} border tone="caution">
              <Stack space={3}>
                <Text size={1}><strong>Az est végén:</strong> akik nem érkeztek meg és nem mondták le ({toClose.length} fő), „nem jött el” jelölést kapnak. Ez később visszavonható.</Text>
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
