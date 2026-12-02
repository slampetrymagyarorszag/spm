import { useMemo, useState } from 'react';
import { useClient } from 'sanity';
import { Box, Button, Card, Flex, Heading, Label, Select, Spinner, Stack, Text, TextArea, TextInput } from '@sanity/ui';
import {
  buildImportPlan, detectDelimiter, guessColumns, parseDelimited, splitTags,
  type ExistingContact, type ImportColumns, type ImportPlan,
} from '../../lib/contactImport';

const BATCH = 100;

/** Magyar Excel gyakran Windows-1250 kódolással ment CSV-t; ha nem érvényes UTF-8, azzal olvassuk. */
async function readFileText(file: File): Promise<string> {
  const buf = await file.arrayBuffer();
  try { return new TextDecoder('utf-8', { fatal: true }).decode(buf); }
  catch { return new TextDecoder('windows-1250').decode(buf); }
}

/** Címből képzett, stabil azonosító: ugyanaz a cím kétszeri importnál sem lesz duplikátum. */
async function contactId(email: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(email));
  return 'pressContact-' + [...new Uint8Array(digest)].slice(0, 12).map((b) => b.toString(16).padStart(2, '0')).join('');
}

const FIELD_LABELS: { key: keyof ImportColumns; label: string; required?: boolean }[] = [
  { key: 'email', label: 'Email (kötelező)', required: true },
  { key: 'name', label: 'Név / kapcsolattartó' },
  { key: 'outlet', label: 'Intézmény / orgánum' },
  { key: 'tags', label: 'Címkék oszlopa' },
];

export function ContactImportTool() {
  const client = useClient({ apiVersion: '2024-01-01' });
  const [text, setText] = useState('');
  const [fileName, setFileName] = useState('');
  const [columns, setColumns] = useState<ImportColumns | null>(null);
  const [hasHeader, setHasHeader] = useState(true);
  const [commonTags, setCommonTags] = useState('');
  const [source, setSource] = useState('');
  const [existing, setExisting] = useState<ExistingContact[] | null>(null);
  const [busy, setBusy] = useState<'' | 'check' | 'import'>('');
  const [progress, setProgress] = useState('');
  const [msg, setMsg] = useState<{ tone: 'positive' | 'critical' | 'caution'; text: string } | null>(null);

  const rows = useMemo(() => (text.trim() ? parseDelimited(text, detectDelimiter(text)) : []), [text]);
  const header = hasHeader ? rows[0] || [] : [];
  const width = Math.max(0, ...rows.slice(0, 30).map((r) => r.length));
  const plan: ImportPlan | null = useMemo(() => {
    if (!columns || !existing || columns.email < 0) return null;
    return buildImportPlan({ rows, hasHeader, columns, commonTags: splitTags(commonTags), existing });
  }, [rows, hasHeader, columns, commonTags, existing]);

  const loadText = (value: string) => {
    setText(value);
    setExisting(null);
    setMsg(null);
    const parsed = value.trim() ? parseDelimited(value, detectDelimiter(value)) : [];
    const guess = guessColumns(parsed);
    setHasHeader(guess.hasHeader);
    setColumns(parsed.length ? guess.columns : null);
  };

  const onFile = async (file?: File | null) => {
    if (!file) return;
    setFileName(file.name);
    loadText(await readFileText(file));
  };

  const check = async () => {
    setBusy('check');
    setMsg(null);
    try {
      const data = await client.fetch<ExistingContact[]>('*[_type == "pressContact" && !(_id in path("drafts.**"))]{_id,email,tags,subscribed}');
      setExisting(data || []);
    } catch {
      setMsg({ tone: 'critical', text: 'A meglévő címlistát nem sikerült betölteni. Próbáld újra.' });
    } finally { setBusy(''); }
  };

  const runImport = async () => {
    if (!plan) return;
    setBusy('import');
    setMsg(null);
    let created = 0;
    let tagged = 0;
    try {
      const now = new Date().toISOString().slice(0, 10);
      const sourceText = `${source.trim()} (import: ${now}${fileName ? `, ${fileName}` : ''})`.slice(0, 300);
      for (let i = 0; i < plan.create.length; i += BATCH) {
        const tx = client.transaction();
        for (const c of plan.create.slice(i, i + BATCH)) {
          tx.createIfNotExists({ _id: await contactId(c.email), _type: 'pressContact', name: c.name, email: c.email, outlet: c.outlet, tags: c.tags, subscribed: true, source: sourceText });
        }
        await tx.commit({ visibility: 'async' });
        created += Math.min(BATCH, plan.create.length - i);
        setProgress(`Új címek: ${created} / ${plan.create.length}`);
      }
      for (let i = 0; i < plan.addTags.length; i += BATCH) {
        const tx = client.transaction();
        for (const c of plan.addTags.slice(i, i + BATCH)) tx.patch(c._id, (p) => p.set({ tags: c.tags }));
        await tx.commit({ visibility: 'async' });
        tagged += Math.min(BATCH, plan.addTags.length - i);
        setProgress(`Címkézés: ${tagged} / ${plan.addTags.length}`);
      }
      setMsg({ tone: 'positive', text: `Kész: ${created} új cím felkerült, ${tagged} meglévő cím új címkét kapott. A küldőben a címke szerint szűrhetsz.` });
      setExisting(null);
    } catch (e: any) {
      setMsg({ tone: 'critical', text: `Az import megszakadt (${created} új cím és ${tagged} címkézés már mentve). ${e?.message || ''} Ellenőrzés után újraindíthatod: a már felvett címek nem duplázódnak.` });
      setExisting(null);
    } finally { setBusy(''); setProgress(''); }
  };

  const canCheck = rows.length > 0 && !!columns && columns.email >= 0;
  const canImport = !!plan && (plan.create.length > 0 || plan.addTags.length > 0) && source.trim().length >= 3;

  return (
    <Card padding={4} style={{ minHeight: '100%', fontFamily: 'system-ui, -apple-system, sans-serif' }}>
      <Stack space={4} style={{ maxWidth: 900 }}>
        <Stack space={2}>
          <Heading size={2}>Címlista importálása</Heading>
          <Text muted size={1}>
            Tölts fel egy CSV-fájlt, vagy másold be a táblázatot (Excelből vagy Google Táblázatból közvetlenül is).
            A meglévő címek nem duplázódnak, a leiratkozottakat nem írjuk vissza. Az iskolákat például „iskola” címkével
            vedd fel, így a küldőben csak nekik mehet levél.
          </Text>
        </Stack>

        <Card padding={3} border radius={2}>
          <Stack space={3}>
            <Label size={1}>1. Fájl vagy bemásolt táblázat</Label>
            <input type="file" accept=".csv,.tsv,.txt,text/csv,text/plain" onChange={(e) => onFile(e.currentTarget.files?.[0])} />
            <TextArea aria-label="Bemásolt táblázat" rows={6} value={text} placeholder={'email;név;iskola\nigazgato@pelda-iskola.hu;Kiss Anna;Példa Gimnázium'} onChange={(e) => { setFileName(''); loadText(e.currentTarget.value); }} />
            {rows.length > 0 && <Text size={1} muted>{rows.length} sor beolvasva{fileName ? ` (${fileName})` : ''}.</Text>}
          </Stack>
        </Card>

        {columns && (
          <Card padding={3} border radius={2}>
            <Stack space={3}>
              <Label size={1}>2. Melyik oszlop mi?</Label>
              <label style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: 14 }}>
                <input type="checkbox" checked={hasHeader} onChange={(e) => { setHasHeader(e.currentTarget.checked); setExisting(null); }} />
                Az első sor fejléc (nem cím)
              </label>
              <Flex gap={3} wrap="wrap">
                {FIELD_LABELS.map((f) => (
                  <Box key={f.key} style={{ minWidth: 190, flex: '1 1 190px' }}>
                    <Text size={1} muted>{f.label}</Text>
                    <Box marginTop={2}>
                      <Select aria-label={f.label} value={String(columns[f.key])} onChange={(e) => { setColumns({ ...columns, [f.key]: Number(e.currentTarget.value) }); setExisting(null); }}>
                        {!f.required && <option value="-1">— nincs —</option>}
                        {f.required && columns.email < 0 && <option value="-1">Válassz oszlopot</option>}
                        {Array.from({ length: width }, (_, i) => (
                          <option key={i} value={i}>{`${i + 1}. oszlop${header[i] ? `: ${header[i]}` : rows[0]?.[i] ? ` (pl. ${rows[0][i].slice(0, 30)})` : ''}`}</option>
                        ))}
                      </Select>
                    </Box>
                  </Box>
                ))}
              </Flex>
              <Flex gap={3} wrap="wrap">
                <Box style={{ flex: '1 1 260px' }}>
                  <Text size={1} muted>Közös címke minden címhez (vesszővel több is)</Text>
                  <Box marginTop={2}><TextInput aria-label="Közös címke" value={commonTags} placeholder="pl. iskola, budapest" onChange={(e) => setCommonTags(e.currentTarget.value)} /></Box>
                </Box>
                <Box style={{ flex: '1 1 260px' }}>
                  <Text size={1} muted>Honnan vannak a címek? (kötelező, adatvédelmi okból)</Text>
                  <Box marginTop={2}><TextInput aria-label="A címek forrása" value={source} placeholder="pl. iskolák nyilvános címei, Bernadett gyűjtése" onChange={(e) => setSource(e.currentTarget.value)} /></Box>
                </Box>
              </Flex>
              <Box><Button text={busy === 'check' ? 'Ellenőrzés…' : 'Ellenőrzés a meglévő listával'} mode="ghost" disabled={!canCheck || busy !== ''} onClick={check} /></Box>
            </Stack>
          </Card>
        )}

        {plan && (
          <Card padding={3} border radius={2} tone="primary">
            <Stack space={3}>
              <Label size={1}>3. Előnézet</Label>
              <Text size={1}>
                <strong>{plan.create.length}</strong> új cím · <strong>{plan.addTags.length}</strong> meglévő kap új címkét · {plan.unchanged.length} már rajta van ·{' '}
                {plan.unsubscribed.length} leiratkozott (kimarad) · {plan.duplicateInFile.length} ismétlődés a fájlban · {plan.invalid.length} hibás sor
              </Text>
              {plan.create.length > 0 && (
                <div style={{ overflowX: 'auto' }}>
                  <table style={{ borderCollapse: 'collapse', fontSize: 13, width: '100%' }}>
                    <thead><tr>{['Email', 'Név', 'Intézmény', 'Címkék'].map((h) => <th key={h} style={{ textAlign: 'left', padding: '4px 8px', borderBottom: '1px solid #ccc' }}>{h}</th>)}</tr></thead>
                    <tbody>
                      {plan.create.slice(0, 8).map((c) => (
                        <tr key={c.email}>{[c.email, c.name, c.outlet || '', c.tags.join(', ')].map((v, i) => <td key={i} style={{ padding: '4px 8px', borderBottom: '1px solid #eee' }}>{v}</td>)}</tr>
                      ))}
                    </tbody>
                  </table>
                  {plan.create.length > 8 && <Text size={1} muted>… és még {plan.create.length - 8}.</Text>}
                </div>
              )}
              {plan.invalid.length > 0 && (
                <Card padding={2} tone="caution" radius={2}>
                  <Text size={1}>Hibás vagy cím nélküli sorok (kimaradnak): {plan.invalid.slice(0, 10).map((r) => `${r.row}. sor „${r.value}”`).join(', ')}{plan.invalid.length > 10 ? ' …' : ''}</Text>
                </Card>
              )}
              {!source.trim() && <Text size={1} muted>Az importhoz add meg, honnan vannak a címek.</Text>}
              <Flex gap={3} align="center">
                <Button tone="positive" text={busy === 'import' ? 'Importálás…' : `Importálás (${plan.create.length + plan.addTags.length} változás)`} disabled={!canImport || busy !== ''} onClick={runImport} />
                {busy === 'import' && <Flex gap={2} align="center"><Spinner /><Text size={1}>{progress}</Text></Flex>}
              </Flex>
            </Stack>
          </Card>
        )}

        {msg && <Card padding={3} radius={2} tone={msg.tone}><Text size={1}>{msg.text}</Text></Card>}
      </Stack>
    </Card>
  );
}
