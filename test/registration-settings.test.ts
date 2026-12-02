import {expect,it,vi} from 'vitest';
import {saveRegistrationSettings} from '../src/sanity/lib/registrationSettings';
it('updates only registration fields on both published settings and an existing draft, with revision guards',async()=>{
 const calls:any[]=[];const tx:any={patch:(id:string,fn:any)=>{const record:any={id};const p:any={ifRevisionId:(rev:string)=>{record.rev=rev;return p},setIfMissing:()=>p,set:(fields:any)=>{record.fields=fields;return p},unset:()=>p};fn(p);calls.push(record);return tx},commit:vi.fn().mockResolvedValue({})};
 const client:any={createIfNotExists:vi.fn(),getDocuments:vi.fn().mockResolvedValue([{_id:'siteSettings',_rev:'p1'},{_id:'drafts.siteSettings',_rev:'d1'}]),transaction:()=>tx};
 await saveRegistrationSettings(client,{_rev:'p1',monthlyContest:{enabled:true,monthLabel:'December'}});
 expect(calls.map(c=>[c.id,c.rev])).toEqual([['siteSettings','p1'],['drafts.siteSettings','d1']]);
 expect(calls[0].fields['monthlyContest.monthLabel']).toBe('December');expect(calls[0].fields.home).toBeUndefined();expect(tx.commit).toHaveBeenCalledOnce();
});
it('does not touch existing settings before the revision check', async () => {
  const tx = { patch: vi.fn().mockReturnThis(), commit: vi.fn() };
  const client: any = {
    createIfNotExists: vi.fn(),
    getDocuments: vi.fn().mockResolvedValue([{ _id: 'siteSettings', _rev: 'p1' }]),
    transaction: () => tx,
  };
  await saveRegistrationSettings(client, { _rev: 'p1', monthlyContest: { enabled: false } });
  expect(client.createIfNotExists).not.toHaveBeenCalled();
  expect(tx.commit).toHaveBeenCalledOnce();
});
it('creates missing settings before saving', async () => {
  const tx = { patch: vi.fn().mockReturnThis(), commit: vi.fn() };
  const client: any = {
    createIfNotExists: vi.fn(),
    getDocuments: vi.fn().mockResolvedValueOnce([null, null]).mockResolvedValueOnce([{ _id: 'siteSettings', _rev: 'new' }]),
    transaction: () => tx,
  };
  await saveRegistrationSettings(client, { monthlyContest: { enabled: false } });
  expect(client.createIfNotExists).toHaveBeenCalledOnce();
  expect(tx.commit).toHaveBeenCalledOnce();
});
it('rejects stale settings and invalid time windows before writing',async()=>{
 const client:any={createIfNotExists:vi.fn(),getDocuments:vi.fn().mockResolvedValue([{_id:'siteSettings',_rev:'new'}]),transaction:vi.fn()};
 await expect(saveRegistrationSettings(client,{_rev:'old'})).rejects.toThrow(/Más is/);expect(client.transaction).not.toHaveBeenCalled();
 await expect(saveRegistrationSettings(client,{monthlyContest:{opensAt:'2026-12-02',closesAt:'2026-12-01'}})).rejects.toThrow(/zárás/);
});

it('schedules several upcoming clubs and migrates the old single draft field', async () => {
  const december = { enabled: true, monthLabel: '2026. decemberi klub', closesAt: '2026-12-02T18:00:00Z' };
  const january = { _key: 'jan', monthLabel: '2027. januári klub', opensAt: '2026-12-20T23:00:00Z', closesAt: '2027-01-06T18:00:00Z' };
  const february = { monthLabel: '2027. februári klub', opensAt: '2027-01-17T23:00:00Z', closesAt: '2027-02-03T18:00:00Z' };
  const patch = {
    ifRevisionId: vi.fn().mockReturnThis(),
    setIfMissing: vi.fn().mockReturnThis(),
    set: vi.fn().mockReturnThis(),
    unset: vi.fn().mockReturnThis(),
  };
  const tx = { patch: vi.fn((_id, update) => update(patch)), commit: vi.fn() };
  const client: any = {
    createIfNotExists: vi.fn(),
    getDocuments: vi.fn().mockResolvedValue([{ _id: 'siteSettings', _rev: 'p1', monthlyContest: december }]),
    transaction: () => tx,
  };

  await saveRegistrationSettings(client, { _rev: 'p1', monthlyContest: december, upcomingMonthlyContests: [february, january] });
  const fields = patch.set.mock.calls[0][0];
  expect(fields['monthlyContest.closesAt']).toBe(december.closesAt);
  expect(fields.upcomingMonthlyContests.map((m: any) => m.monthLabel)).toEqual([january.monthLabel, february.monthLabel]);
  expect(fields.upcomingMonthlyContests[0]).toMatchObject({ _key: 'jan', _type: 'scheduledMonthlyContest' });
  expect(fields.upcomingMonthlyContests[1]._key).toBeTruthy();
  expect(patch.unset).toHaveBeenCalledWith(expect.arrayContaining(['nextMonthlyContest']));
});

it('rejects incomplete or overlapping schedules before writing', async () => {
  const client: any = { createIfNotExists: vi.fn(), getDocuments: vi.fn(), transaction: vi.fn() };
  const december = { enabled: true, monthLabel: '2026. decemberi klub', closesAt: '2026-12-02T18:00:00Z' };
  const january = { monthLabel: '2027. januári klub', opensAt: '2026-12-20T23:00:00Z', closesAt: '2027-01-06T18:00:00Z' };
  await expect(saveRegistrationSettings(client, { monthlyContest: december, upcomingMonthlyContests: [{ monthLabel: '2027. januári klub', opensAt: january.opensAt }] })).rejects.toThrow(/nyitását és zárását/);
  await expect(saveRegistrationSettings(client, { monthlyContest: december, upcomingMonthlyContests: [january, { ...january }] })).rejects.toThrow(/már szerepel/);
  await expect(saveRegistrationSettings(client, { monthlyContest: december, upcomingMonthlyContests: [january, { monthLabel: 'Február', opensAt: '2027-01-01T00:00:00Z', closesAt: '2027-02-03T18:00:00Z' }] })).rejects.toThrow(/zárása előtt/);
  await expect(saveRegistrationSettings(client, { monthlyContest: { enabled: true, monthLabel: 'December' }, upcomingMonthlyContests: [january] })).rejects.toThrow(/zárási időt/);
  expect(client.getDocuments).not.toHaveBeenCalled();
});

it('requires the published club to close before activating its successor', async () => {
  const upcomingMonthlyContests = [{ monthLabel: '2027. januári klub' }];
  const patch = {
    ifRevisionId: vi.fn().mockReturnThis(),
    setIfMissing: vi.fn().mockReturnThis(),
    set: vi.fn().mockReturnThis(),
    unset: vi.fn().mockReturnThis(),
  };
  const tx = { patch: vi.fn((_id, update) => update(patch)), commit: vi.fn() };
  const client: any = {
    createIfNotExists: vi.fn(),
    getDocuments: vi.fn()
      .mockResolvedValueOnce([{ _id: 'siteSettings', _rev: 'p1', monthlyContest: { enabled: true } }])
      .mockResolvedValueOnce([{ _id: 'siteSettings', _rev: 'p1', monthlyContest: { enabled: true, closesAt: '2020-01-01' } }]),
    transaction: () => tx,
  };

  await expect(saveRegistrationSettings(client, { _rev: 'p1', upcomingMonthlyContests }, true)).rejects.toThrow(/zárd le/);
  expect(tx.commit).not.toHaveBeenCalled();
  await saveRegistrationSettings(client, { _rev: 'p1', upcomingMonthlyContests }, true);
  expect(patch.set).toHaveBeenCalledWith(expect.objectContaining({
    'monthlyContest.enabled': true,
    'monthlyContest.monthLabel': upcomingMonthlyContests[0].monthLabel,
  }));
  expect(patch.unset).toHaveBeenCalledWith(expect.arrayContaining(['nextMonthlyContest', 'upcomingMonthlyContests']));
  expect(tx.commit).toHaveBeenCalledOnce();
});
