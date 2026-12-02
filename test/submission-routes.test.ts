import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest';
const mocks=vi.hoisted(()=>({fetch:vi.fn(),create:vi.fn(),upload:vi.fn(),mail:vi.fn(),batch:vi.fn()}));
vi.mock('sanity:client',()=>({sanityClient:{fetch:mocks.fetch}}));
vi.mock('../src/sanity/lib/writeClient',()=>({writeClient:{fetch:mocks.fetch,create:mocks.create,assets:{upload:mocks.upload}}}));
vi.mock('../src/sanity/lib/api',()=>({getEmailSettings:vi.fn().mockResolvedValue({})}));
vi.mock('../src/lib/mailer',()=>({sendMail:mocks.mail,sendMailBatch:mocks.batch}));
import {POST as club} from '../src/pages/api/slam-club';
import {POST as tip} from '../src/pages/api/event-tip';
import {POST as edit} from '../src/pages/api/slammer-edit';
import {POST as monthly} from '../src/pages/api/monthly-contest';
import {POST as registration} from '../src/pages/api/registration';
import {POST as importPost} from '../src/pages/api/import-fb-post';
import {POST as pressSend} from '../src/pages/api/press-send';
const call=(handler:any,data:any)=>handler({request:new Request('http://localhost/api/test',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)})});
beforeEach(()=>{vi.clearAllMocks();mocks.create.mockResolvedValue({_id:'test'});mocks.mail.mockResolvedValue({});mocks.batch.mockResolvedValue(undefined);mocks.fetch.mockResolvedValue([]);});
afterEach(() => vi.unstubAllEnvs());

it('rejects malformed JSON in editorial endpoints before fetching or sending anything', async () => {
  vi.stubEnv('FB_PAGE_ACCESS_TOKEN', 'test-token');
  vi.stubEnv('PRESS_SEND_SECRET', 'test-secret');
  vi.stubEnv('PRESS_UNSUB_SECRET', 'test-secret');
  expect((await call(importPost, null)).status).toBe(400);
  expect((await call(pressSend, null)).status).toBe(400);
  expect(mocks.fetch).not.toHaveBeenCalled();
  expect(mocks.mail).not.toHaveBeenCalled();
});

describe('public submission routes with mocked persistence',()=>{
 it('stores a valid club awaiting moderation',async()=>{
  expect((await call(club,{city:'Szeged',facebookUrl:'https://facebook.com/club'})).status).toBe(200);
  expect(mocks.create).toHaveBeenCalledWith(expect.objectContaining({_type:'slamClub',approved:false,city:'Szeged'}));
 });
 it('keeps a valid event tip moderated and enforces consent',async()=>{
  const data={eventName:'Slam est',description:'Slam poetry klub',facebookUrl:'https://facebook.com/events/1'};
  expect((await call(tip,data)).status).toBe(400);expect(mocks.create).not.toHaveBeenCalled();
  expect((await call(tip,{...data,consent:true})).status).toBe(200);expect(mocks.create).toHaveBeenCalledWith(expect.objectContaining({approved:false,_type:'eventTip'}));
 });
 it('returns a real persistence failure instead of success for a club',async()=>{
  mocks.create.mockRejectedValue(new Error('offline'));
  expect((await call(club,{city:'Szeged',facebookUrl:'https://facebook.com/club'})).status).toBe(500);
 });
 it.each([null,[],{city:23}])('rejects malformed club data without throwing: %j',async input=>{expect((await call(club,input)).status).toBe(400);expect(mocks.create).not.toHaveBeenCalled();});
 it('accepts an active-only edit and stores a stable reference and server-derived name',async()=>{
  mocks.fetch.mockResolvedValue([{_id:'slammer1',name:'Valódi név'}]);
  const body=new FormData();body.set('slammerSlug','valodi');body.set('slammerName','Hamis név');body.set('activeSlammer','1');
  const response=await edit({request:new Request('http://localhost/api/slammer-edit',{method:'POST',body})} as any);
  expect(response.status).toBe(200);expect(mocks.create).toHaveBeenCalledWith(expect.objectContaining({slammer:expect.objectContaining({_type:'reference',_ref:'slammer1'}),slammerName:'Valódi név',activeRequest:true}));
 });
 it('rejects a request for a nonexistent profile before uploading or creating',async()=>{
  const body=new FormData();body.set('slammerSlug','missing');body.set('activeSlammer','1');
  expect((await edit({request:new Request('http://localhost/api/slammer-edit',{method:'POST',body})} as any)).status).toBe(400);expect(mocks.create).not.toHaveBeenCalled();expect(mocks.upload).not.toHaveBeenCalled();
 });
 it('blocks expired event registration even if the old page still shows the form',async()=>{
  mocks.fetch.mockResolvedValue({title:'Lejárt',registrationEnabled:true,registrationDeadline:'2020-01-01'});
  expect((await call(registration,{eventSlug:'lejart',name:'Teszt',email:'test@example.hu',message:'Jelentkezem'})).status).toBe(400);expect(mocks.mail).not.toHaveBeenCalled();
 });
});

describe('durable registration logging',()=>{
 const input={name:'Teszt',email:'test@example.hu',entryType:'verseny'};
 it('does not accept monthly registration if CMS logging fails',async()=>{
  mocks.fetch.mockResolvedValue({monthlyContest:{enabled:true,monthLabel:'Teszt klub'}});mocks.create.mockRejectedValue(new Error('offline'));
  expect((await call(monthly,input)).status).toBe(503);expect(mocks.mail).not.toHaveBeenCalled();
 });
 it('returns success for a stored entrant even when notification fails, preventing a duplicate retry',async()=>{
  mocks.fetch.mockResolvedValue({monthlyContest:{enabled:true,monthLabel:'Teszt klub'}});mocks.mail.mockRejectedValue(new Error('mail offline'));
  expect((await call(monthly,input)).status).toBe(200);expect(mocks.create).toHaveBeenCalledOnce();
 });
 it('rejects a closed monthly registration without storing it',async()=>{
  mocks.fetch.mockResolvedValue({monthlyContest:{enabled:true,closesAt:'2020-01-01'}});
  expect((await call(monthly,input)).status).toBe(400);expect(mocks.create).not.toHaveBeenCalled();
 });
 it('rejects a form left open from the previous monthly club',async()=>{
  mocks.fetch.mockResolvedValue({monthlyContest:{enabled:true,monthLabel:'2027. januári klub'}});
  expect((await call(monthly,{...input,expectedMonth:'2026. decemberi klub'})).status).toBe(409);
  expect(mocks.create).not.toHaveBeenCalled();
 });
 it('returns an actionable service error when CMS lookup is unavailable',async()=>{
  mocks.fetch.mockRejectedValue(new Error('unavailable'));
  expect((await call(monthly,input)).status).toBe(503);
 });
 it('does not accept championship registration if CMS logging fails',async()=>{
  mocks.fetch.mockResolvedValue({title:'Bajnokság',registrationEnabled:true,championshipRegistration:true});mocks.create.mockRejectedValue(new Error('offline'));
  expect((await call(registration,{eventSlug:'teszt',kind:'championship',name:'Teszt',stageName:'Teszt',email:'test@example.hu',consent:true})).status).toBe(503);expect(mocks.mail).not.toHaveBeenCalled();
 });
});
it('accepts a video-only edit without a bio or new photo',async()=>{
 mocks.fetch.mockResolvedValue([{_id:'slammer1',name:'Teszt'}]);
 const body=new FormData();body.set('slammerSlug','teszt');body.append('videoLink','https://youtu.be/abc12345678');
 expect((await edit({request:new Request('http://localhost/api/slammer-edit',{method:'POST',body})} as any)).status).toBe(200);
 expect(mocks.create).toHaveBeenCalledWith(expect.objectContaining({videoLinks:['https://youtu.be/abc12345678']}));
});

describe('press list sending in batches',()=>{
 it('sends 150 subscribed contacts in two batches with stable idempotency keys and skips the unsubscribed',async()=>{
  vi.stubEnv('PRESS_SEND_SECRET','s');vi.stubEnv('PRESS_UNSUB_SECRET','u');
  const contacts=[...Array.from({length:150},(_,i)=>({email:`iskola${i}@pelda.hu`,tags:['iskola']})),{email:'ki@pelda.hu',tags:['iskola'],subscribed:false},{email:'sajto@lap.hu',tags:['sajto']}];
  mocks.fetch.mockResolvedValue(contacts);
  const payload={secret:'s',subject:'Slam az iskolában',body:'Hosszabb levélszöveg itt.',tag:'iskola',confirmCount:150};
  const res=await call(pressSend,payload);const json=await res.json();
  expect(res.status).toBe(200);expect(json).toMatchObject({ok:true,sent:150,failed:[]});
  expect(mocks.batch).toHaveBeenCalledTimes(2);
  expect(mocks.batch.mock.calls[0][0]).toHaveLength(100);expect(mocks.batch.mock.calls[1][0]).toHaveLength(50);
  const all=mocks.batch.mock.calls.flatMap((c:any)=>c[0].map((m:any)=>m.to));
  expect(all).not.toContain('ki@pelda.hu');expect(all).not.toContain('sajto@lap.hu');
  expect(mocks.batch.mock.calls[0][0][0].headers['List-Unsubscribe']).toContain('/api/press-unsubscribe?e=iskola0%40pelda.hu');
  const keys=mocks.batch.mock.calls.map((c:any)=>c[1]);
  mocks.batch.mockClear();await call(pressSend,payload);
  expect(mocks.batch.mock.calls.map((c:any)=>c[1])).toEqual(keys);
  expect(new Set(keys).size).toBe(2);
 },10000);
 it('reports a failed batch without claiming it was sent',async()=>{
  vi.stubEnv('PRESS_SEND_SECRET','s');vi.stubEnv('PRESS_UNSUB_SECRET','u');
  mocks.fetch.mockResolvedValue([{email:'a@pelda.hu'},{email:'b@pelda.hu'}]);
  mocks.batch.mockRejectedValue(new Error('rate limit'));
  const json=await (await call(pressSend,{secret:'s',subject:'Tárgy',body:'Levélszöveg itt.',confirmCount:2})).json();
  expect(json.sent).toBe(0);expect(json.failed.map((f:any)=>f.email)).toEqual(['a@pelda.hu','b@pelda.hu']);
 });
});

describe('profile edit social links',()=>{
 const send=(fields:Record<string,string>)=>{const body=new FormData();body.set('slammerSlug','teszt');for(const [k,v] of Object.entries(fields))body.set(k,v);return edit({request:new Request('http://localhost/api/slammer-edit',{method:'POST',body})} as any);};
 it('stores normalized Facebook and Instagram links as separate fields',async()=>{
  mocks.fetch.mockResolvedValue([{_id:'slammer1',name:'Teszt',social:{facebook:'https://facebook.com/regi'}}]);
  expect((await send({facebookLink:'facebook.com/uj',instagramLink:'@teszt_slam'})).status).toBe(200);
  expect(mocks.create).toHaveBeenCalledWith(expect.objectContaining({facebookLink:'https://facebook.com/uj',instagramLink:'https://instagram.com/teszt_slam',linksChange:'Facebook: https://facebook.com/uj\nInstagram: https://instagram.com/teszt_slam'}));
 });
 it('rejects a non-Instagram link in the Instagram field',async()=>{
  mocks.fetch.mockResolvedValue([{_id:'slammer1',name:'Teszt'}]);
  const res=await send({instagramLink:'https://tiktok.com/@teszt'});
  expect(res.status).toBe(400);expect(mocks.create).not.toHaveBeenCalled();
 });
 it('does not create an empty request when the link is already on the profile',async()=>{
  mocks.fetch.mockResolvedValue([{_id:'slammer1',name:'Teszt',social:{instagram:'https://instagram.com/teszt/'}}]);
  expect((await send({instagramLink:'https://www.instagram.com/teszt'})).status).toBe(400);expect(mocks.create).not.toHaveBeenCalled();
 });
});
