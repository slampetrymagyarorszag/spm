/**
 * Címlista-import (sajtó, iskolák) tiszta logikája: CSV/TSV beolvasás, oszlopfelismerés
 * és az import terve. Külön modul, hogy a Studio-eszköz nélkül is tesztelhető legyen.
 */

export type ImportColumns = { email: number; name: number; outlet: number; tags: number };
export type ExistingContact = { _id: string; email?: string; tags?: string[]; subscribed?: boolean };
export type NewContact = { email: string; name: string; outlet?: string; tags: string[] };
export type ImportPlan = {
  create: NewContact[];
  /** Már a listán lévő címek, amelyek új címkét kapnak. */
  addTags: { _id: string; email: string; tags: string[] }[];
  /** Már a listán vannak, nincs új címkéjük. */
  unchanged: string[];
  /** Leiratkozottak: soha nem iratjuk vissza őket. */
  unsubscribed: string[];
  invalid: { row: number; value: string }[];
  duplicateInFile: string[];
};

const EMAIL_RE = /^[^\s@<>,;:()[\]]+@[^\s@<>,;:()[\]]+\.[a-z]{2,}$/i;

export function isValidEmail(value: string): boolean {
  return EMAIL_RE.test(value.trim());
}

/** A leggyakoribb elválasztó az első sorokban: tab (táblázatból másolva), pontosvessző (magyar Excel) vagy vessző. */
export function detectDelimiter(text: string): string {
  const sample = text.split(/\r?\n/).filter((l) => l.trim()).slice(0, 5).join('\n');
  const counts = ['\t', ';', ','].map((d) => [d, sample.split(d).length - 1] as const);
  counts.sort((a, b) => b[1] - a[1]);
  return counts[0][1] > 0 ? counts[0][0] : ',';
}

/** Idézőjeles mezőket is kezelő CSV/TSV-olvasó. Az üres sorokat kihagyja. */
export function parseDelimited(text: string, delimiter = detectDelimiter(text)): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  const src = text.replace(/^﻿/, '');
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (quoted) {
      if (ch === '"' && src[i + 1] === '"') { cell += '"'; i++; }
      else if (ch === '"') quoted = false;
      else cell += ch;
      continue;
    }
    if (ch === '"' && cell.trim() === '') { quoted = true; cell = ''; }
    else if (ch === delimiter) { row.push(cell.trim()); cell = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && src[i + 1] === '\n') i++;
      row.push(cell.trim());
      if (row.some((c) => c !== '')) rows.push(row);
      row = [];
      cell = '';
    } else cell += ch;
  }
  row.push(cell.trim());
  if (row.some((c) => c !== '')) rows.push(row);
  return rows;
}

const norm = (s: string) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z]/g, '');
const HEADER_HINTS: Record<keyof ImportColumns, string[]> = {
  email: ['email', 'emailcim', 'mail', 'ecim', 'emailaddress'],
  name: ['nev', 'name', 'kapcsolattarto', 'kontakt', 'contact', 'neve'],
  outlet: ['intezmeny', 'iskola', 'iskolaneve', 'intezmenyneve', 'organum', 'szerkesztoseg', 'outlet', 'szervezet', 'media', 'lap', 'ceg'],
  tags: ['cimke', 'cimkek', 'tag', 'tags', 'kategoria', 'tipus'],
};

/**
 * Van-e fejléc, és melyik oszlop mi. Fejléc nélküli listánál az email-oszlopot
 * a tartalom alapján találjuk meg.
 */
export function guessColumns(rows: string[][]): { hasHeader: boolean; columns: ImportColumns } {
  const columns: ImportColumns = { email: -1, name: -1, outlet: -1, tags: -1 };
  const first = rows[0] || [];
  const hasHeader = first.length > 0 && !first.some(isValidEmail);
  if (hasHeader) {
    // Előbb a pontos egyezés, utána a részleges; részlegesnél a név a legutolsó,
    // mert a „nev” sok fejlécben benne van (pl. „Iskola neve”).
    const taken = new Set<number>();
    const passes: [(n: string, h: string) => boolean, (keyof ImportColumns)[]][] = [
      [(n, h) => n === h, ['email', 'outlet', 'tags', 'name']],
      [(n, h) => h.length > 3 && n.includes(h), ['email', 'outlet', 'tags', 'name']],
    ];
    for (const [match, keys] of passes) {
      for (const key of keys) {
        if (columns[key] !== -1) continue;
        const i = first.findIndex((cell, idx) => !taken.has(idx) && HEADER_HINTS[key].some((h) => match(norm(cell), h)));
        if (i !== -1) { columns[key] = i; taken.add(i); }
      }
    }
  }
  if (columns.email === -1) {
    const sample = rows.slice(hasHeader ? 1 : 0, 30);
    const width = Math.max(0, ...sample.map((r) => r.length));
    let best = -1;
    let bestHits = 0;
    for (let i = 0; i < width; i++) {
      const hits = sample.filter((r) => isValidEmail(r[i] || '')).length;
      if (hits > bestHits) { best = i; bestHits = hits; }
    }
    columns.email = best;
  }
  return { hasHeader, columns };
}

/** Vesszővel vagy pontosvesszővel elválasztott címkék, kisbetűsen, ismétlés nélkül. */
export function splitTags(value: string | undefined): string[] {
  return [...new Set(String(value || '').split(/[,;|]/).map((t) => t.trim().toLowerCase()).filter(Boolean))];
}

/**
 * Az import terve: mi lesz új, mi kap új címkét, mi marad ki. A leiratkozott címeket
 * soha nem írjuk vissza; a fájlon belüli ismétlődést egyszer vesszük fel.
 */
export function buildImportPlan(input: {
  rows: string[][];
  hasHeader: boolean;
  columns: ImportColumns;
  commonTags: string[];
  existing: ExistingContact[];
}): ImportPlan {
  const plan: ImportPlan = { create: [], addTags: [], unchanged: [], unsubscribed: [], invalid: [], duplicateInFile: [] };
  const existing = new Map<string, ExistingContact>();
  for (const c of input.existing) {
    const key = String(c.email || '').trim().toLowerCase();
    if (key && !existing.has(key)) existing.set(key, c);
  }
  const seen = new Set<string>();
  const cell = (row: string[], i: number) => (i >= 0 ? String(row[i] ?? '').trim() : '');
  input.rows.forEach((row, index) => {
    if (input.hasHeader && index === 0) return;
    const rawEmail = cell(row, input.columns.email);
    const email = rawEmail.toLowerCase();
    if (!isValidEmail(email)) {
      if (row.some((c) => c.trim())) plan.invalid.push({ row: index + 1, value: rawEmail || row.join(' ').slice(0, 80) });
      return;
    }
    if (seen.has(email)) { plan.duplicateInFile.push(email); return; }
    seen.add(email);
    const tags = [...new Set([...input.commonTags, ...splitTags(cell(row, input.columns.tags))])];
    const current = existing.get(email);
    if (current) {
      if (current.subscribed === false) { plan.unsubscribed.push(email); return; }
      const missing = tags.filter((t) => !(current.tags || []).includes(t));
      if (missing.length) plan.addTags.push({ _id: current._id, email, tags: [...(current.tags || []), ...missing] });
      else plan.unchanged.push(email);
      return;
    }
    const outlet = cell(row, input.columns.outlet).slice(0, 200);
    const name = (cell(row, input.columns.name) || outlet || email).slice(0, 200);
    plan.create.push({ email, name, outlet: outlet || undefined, tags });
  });
  return plan;
}
