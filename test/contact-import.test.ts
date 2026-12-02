import { describe, it, expect } from 'vitest';
import { buildImportPlan, detectDelimiter, guessColumns, parseDelimited, splitTags } from '../src/lib/contactImport';

describe('CSV beolvasás', () => {
  it('felismeri a magyar Excel pontosvesszőjét és a bemásolt táblázat tabját', () => {
    expect(detectDelimiter('email;név\na@b.hu;Anna')).toBe(';');
    expect(detectDelimiter('email\tnév\na@b.hu\tAnna')).toBe('\t');
    expect(detectDelimiter('email,név\na@b.hu,Anna')).toBe(',');
  });
  it('kezeli az idézőjelet, a BOM-ot, a CRLF-et és az üres sort', () => {
    const rows = parseDelimited('﻿email;iskola\r\n"x@y.hu";"Példa; Gimnázium ""Arany"""\r\n\r\nz@y.hu;Másik\r\n', ';');
    expect(rows).toEqual([['email', 'iskola'], ['x@y.hu', 'Példa; Gimnázium "Arany"'], ['z@y.hu', 'Másik']]);
  });
});

describe('oszlopfelismerés', () => {
  it('fejléc alapján, ékezettől függetlenül', () => {
    const g = guessColumns([['Iskola neve', 'Kapcsolattartó', 'E-mail cím', 'Címkék']]);
    expect(g.hasHeader).toBe(true);
    expect(g.columns).toEqual({ outlet: 0, name: 1, email: 2, tags: 3 });
  });
  it('fejléc nélkül a tartalomból találja meg az email-oszlopot', () => {
    const g = guessColumns([['Példa Gimn.', 'titkarsag@pelda.hu'], ['Másik Iskola', 'info@masik.hu']]);
    expect(g.hasHeader).toBe(false);
    expect(g.columns.email).toBe(1);
  });
});

describe('importterv', () => {
  const rows = [
    ['email', 'név', 'iskola', 'címke'],
    ['UJ@iskola.hu', '', 'Új Gimnázium', 'budapest'],
    ['uj@iskola.hu', 'Dupla', '', ''],
    ['regi@lap.hu', 'Régi', '', ''],
    ['leiratkozott@lap.hu', 'X', '', ''],
    ['nem-email', 'Hibás', '', ''],
    ['', '', '', ''],
  ];
  const plan = buildImportPlan({
    rows, hasHeader: true, columns: { email: 0, name: 1, outlet: 2, tags: 3 }, commonTags: ['iskola'],
    existing: [
      { _id: 'c1', email: 'Regi@lap.hu', tags: ['sajto'] },
      { _id: 'c2', email: 'leiratkozott@lap.hu', subscribed: false },
    ],
  });
  it('új címet kisbetűsítve vesz fel, név híján az intézmény nevével', () => {
    expect(plan.create).toEqual([{ email: 'uj@iskola.hu', name: 'Új Gimnázium', outlet: 'Új Gimnázium', tags: ['iskola', 'budapest'] }]);
  });
  it('a fájlon belüli ismétlődést egyszer veszi fel', () => {
    expect(plan.duplicateInFile).toEqual(['uj@iskola.hu']);
  });
  it('meglévő címhez csak a hiányzó címkét adja, duplikátum nélkül', () => {
    expect(plan.addTags).toEqual([{ _id: 'c1', email: 'regi@lap.hu', tags: ['sajto', 'iskola'] }]);
  });
  it('leiratkozottat nem ír vissza, hibás sort jelez, üres sort kihagy', () => {
    expect(plan.unsubscribed).toEqual(['leiratkozott@lap.hu']);
    expect(plan.invalid).toEqual([{ row: 6, value: 'nem-email' }]);
  });
  it('címkék szétválasztása', () => {
    expect(splitTags('Iskola, budapest; iskola')).toEqual(['iskola', 'budapest']);
  });
});
