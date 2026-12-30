import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,rm,writeFile} from 'node:fs/promises';
import {spawnSync} from 'node:child_process';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {krxLateOpen} from '../public/krx-sessions.js';
import {krxCalendarNotices,nextKrxTradingDay,readKrxOperatingCalendar} from '../lib/krx-market-calendar.js';
import {krxSessionBounds,krxSessionWindow,sessionTiming} from '../lib/krx-feed.js';
import {krxYearEndWindow} from '../public/krx-season.js';

const at=(day,clock='09:00')=>new Date(day+'T'+clock+':00+09:00');
const opening={open:'10:00',close:'15:30'};
async function folder(t,local) {
  const root=await mkdtemp(join(tmpdir(),'krx-calendar-'));
  t.after(()=>rm(root,{recursive:true,force:true}));
  if(local!==undefined)await writeFile(join(root,'calendar.json'),typeof local==='string'?local:JSON.stringify(local));
  return root;
}

test('2027 weekday public holidays are closed without a user file, and ordinary days stay open',async t=>{
  const calendar=await readKrxOperatingCalendar(await folder(t));
  for(const day of ['2026-12-25','2026-12-31','2027-01-01','2027-02-08','2027-02-09','2027-03-01','2027-05-03','2027-05-05',
    '2027-05-13','2027-07-19','2027-08-16','2027-09-14','2027-09-15','2027-09-16','2027-10-04','2027-10-11','2027-12-27'])
    assert.equal(krxSessionBounds(day,calendar),null,day);
  for(const day of ['2026-12-24','2026-12-28','2026-12-30','2027-01-04','2027-02-05','2027-02-10','2027-09-17'])
    assert.ok(krxSessionBounds(day,calendar),day);
  // 거래소가 발표한 새해 첫날 10시 개장은 파일 없이도 들어 있고, 화면 쪽 목록과 같다.
  assert.deepEqual(calendar['2027-01-04'],opening);
  assert.deepEqual(Object.fromEntries(Object.entries(calendar).filter(([,v])=>v!==null).map(([d,v])=>[d,v.open])),{...krxLateOpen});
  const first=krxSessionBounds('2027-01-04',calendar);
  assert.deepEqual([first.start,first.end],['10:00','15:30'].map(c=>Date.parse('2027-01-04T'+c+':00+09:00')));
  assert.equal(krxSessionWindow(new Date('2027-01-04T09:35:00+09:00'),calendar),null);
  assert.ok(krxSessionWindow(new Date('2027-01-04T10:32:00+09:00'),calendar));
  // 확인하지 못한 날은 휴장으로도, 특별 개장으로도 넣지 않는다.
  assert.equal(calendar['2027-12-31'],undefined);
});

test('a valid user entry wins over the built-in list and the conflict is reported',async t=>{
  const root=await folder(t,{'2026-12-31':{open:'09:00',close:'15:30'},'2027-01-04':opening,'2027-06-07':null});
  const calendar=await readKrxOperatingCalendar(root);
  assert.deepEqual(calendar['2026-12-31'],{open:'09:00',close:'15:30'});
  assert.equal(calendar['2027-06-07'],null);
  const notices=await krxCalendarNotices(root,at('2026-12-28'));
  assert.equal(notices.length,1);
  assert.match(notices[0],/2026-12-31.*휴장/);
  assert.deepEqual(await krxCalendarNotices(root,at('2027-02-01')),[]);
});

test('unreadable user entries never reopen a confirmed closure and say how to fix the file',async t=>{
  const root=await folder(t,{'2026-12-31':'휴장','2027-1-4':opening,'2027-01-05':{open:'10:00'}});
  const calendar=await readKrxOperatingCalendar(root);
  assert.equal(calendar['2026-12-31'],null);
  assert.throws(()=>krxSessionBounds('2027-01-05',calendar),/개폐장 시각/);
  const notices=(await krxCalendarNotices(root,at('2026-12-28'))).join('\n');
  assert.match(notices,/"2027-1-4".*2027-01-04/);
  assert.match(notices,/2027-01-05.*null/);
  assert.match(notices,/2026-12-31.*null/);
});

test('a broken calendar file names itself, and a Windows BOM is accepted',async t=>{
  await assert.rejects(readKrxOperatingCalendar(await folder(t,'{"2027-01-04":null,}')),/JSON.*calendar\.json/);
  await assert.rejects(readKrxOperatingCalendar(await folder(t,'[]')),/calendar\.json/);
  const calendar=await readKrxOperatingCalendar(await folder(t,'\uFEFF'+JSON.stringify({'2027-01-04':opening})));
  assert.deepEqual(calendar['2027-01-04'],opening);
});

test('the first session of a year is flagged until its opening time is known',async t=>{
  const bare=await folder(t);
  // 2027년 첫날은 기본값에 있어 더 묻지 않고, 아직 모르는 2028년 첫날은 묻는다.
  for(const day of ['2026-12-24','2026-12-31','2027-01-04'])assert.deepEqual(await krxCalendarNotices(bare,at(day)),[]);
  for(const day of ['2027-12-24','2027-12-30','2028-01-03'])
    assert.match((await krxCalendarNotices(bare,at(day))).join('\n'),/2028-01-03.*"2028-01-03":\{"open":"10:00","close":"15:30"\}/);
  // 사용자가 다르게 적으면 그 값이 이기고, 읽지 못할 값은 기본값을 지우지 못한다.
  assert.deepEqual((await readKrxOperatingCalendar(await folder(t,{'2027-01-04':{open:'09:00',close:'15:30'}})))['2027-01-04'],{open:'09:00',close:'15:30'});
  assert.deepEqual((await readKrxOperatingCalendar(await folder(t,{'2027-01-04':'10시'})))['2027-01-04'],opening);
  assert.deepEqual(await krxCalendarNotices(bare,at('2026-12-04')),[]);
  assert.deepEqual(await krxCalendarNotices(bare,at('2027-01-05')),[]);
  assert.deepEqual(await krxCalendarNotices(await folder(t,{'2027-01-04':opening}),at('2026-12-31')),[]);
  // 1월 1일을 휴장으로 직접 적었다고 첫 거래일 알림까지 사라지면 안 된다.
  assert.match((await krxCalendarNotices(await folder(t,{'2028-01-01':null}),at('2027-12-31'))).join('\n'),/2028-01-03/);
  assert.match((await krxCalendarNotices(bare,at('2027-12-20'))).join('\n'),/2027-12-31/);
});

test('next trading day crosses the holiday weekend and the year boundary',async t=>{
  const calendar=await readKrxOperatingCalendar(await folder(t));
  assert.equal(nextKrxTradingDay(at('2026-12-24','16:00'),calendar),'2026-12-28');
  assert.equal(nextKrxTradingDay(at('2026-12-25'),calendar),'2026-12-28');
  assert.equal(nextKrxTradingDay(at('2026-12-28','08:00'),calendar),'2026-12-28');
  assert.equal(nextKrxTradingDay(at('2026-12-30','16:00'),calendar),'2027-01-04');
  assert.equal(nextKrxTradingDay(at('2027-02-05','16:00'),calendar),'2027-02-10');
});

test('the previous session of 2027-01-04 is 2026-12-30, the built-in 10:00 opening works, and an unrecorded one explains the fix',async t=>{
  const calendar=await readKrxOperatingCalendar(await folder(t));
  const bar=(day,clock)=>({localDateTime:day.replaceAll('-','')+clock.replace(':','')+'00',currentPrice:100,openPrice:100,highPrice:101,lowPrice:99,accumulatedTradingVolume:10});
  const rows=[bar('2026-12-30','15:00'),bar('2027-01-04','10:00')];
  t.mock.method(globalThis,'fetch',async()=>({ok:true,json:async()=>rows}));
  const now=at('2027-01-04','10:32');
  const {'2027-01-04':known,...unrecorded}=calendar;
  assert.deepEqual(known,opening);
  await assert.rejects(sessionTiming(now,unrecorded),/10:00.*09:00.*calendar\.json.*"2027-01-04":\{"open":"10:00","close":"15:30"\}/);
  const timing=await sessionTiming(now,calendar);
  assert.equal(timing.previousTradingDay,'2026-12-30');
  assert.equal(krxYearEndWindow(2026,calendar).exitDate,'2027-01-14');
});

const script=name=>fileURLToPath(new URL('../scripts/'+name,import.meta.url));
async function clock(t,iso) {
  const base=await mkdtemp(join(tmpdir(),'krx-calendar-cli-'));
  t.after(()=>rm(base,{recursive:true,force:true}));
  await mkdir(join(base,'kr'),{recursive:true});
  const preload=join(base,'clock.mjs');
  await writeFile(preload,`const RealDate=Date,at=Date.parse(${JSON.stringify(iso)});
global.Date=class extends RealDate{constructor(...a){super(...(a.length?a:[at]));}static now(){return at;}};
global.fetch=async()=>{throw Error('no external requests');};`);
  return {base,run:(name,...args)=>spawnSync(process.execPath,['--import',pathToFileURL(preload).href,script(name),...args],
    {encoding:'utf8',env:{...process.env,MARKET_DESK_DIR:base},timeout:20000})};
}

test('kr:check on a holiday says why it is closed and when the market opens next',async t=>{
  const holiday=await clock(t,'2026-12-25T10:02:00+09:00');
  const closed=JSON.parse(holiday.run('krx-check.mjs','check').stdout);
  assert.equal(closed.mode,'closed');
  assert.equal(closed.nextAt,null);
  assert.equal(closed.reason,'휴장일');
  assert.equal(closed.nextTradingDay,'2026-12-28');
  assert.equal(closed.notices,undefined,'확인할 일정이 없으면 알림도 없다');
  const nextYear=JSON.parse((await clock(t,'2027-12-27T10:02:00+09:00')).run('krx-check.mjs','check').stdout);
  assert.equal(nextYear.mode,'closed');
  assert.match(nextYear.notices.join('\n'),/2028-01-03/);
  const night=JSON.parse((await clock(t,'2026-12-28T20:00:00+09:00')).run('krx-check.mjs','check').stdout);
  assert.equal(night.reason,'정규장 시간이 아님');
  assert.equal(night.nextTradingDay,'2026-12-29');
  const opening=JSON.parse((await clock(t,'2026-12-28T09:10:00+09:00')).run('krx-check.mjs','check').stdout);
  assert.equal(opening.mode,'closed');
  assert.equal(opening.reason,'첫 30분봉이 끝나기 전');
  assert.equal(opening.nextTradingDay,'2026-12-28');
});

test('kr:schedule --day explains a bad date and a broken calendar in Korean',async t=>{
  const cli=await clock(t,'2026-12-25T10:02:00+09:00');
  const wrong=cli.run('krx-schedule.mjs','--day','20261225');
  assert.equal(wrong.status,1);
  assert.match(wrong.stderr,/--day 2026-12-31/);
  const holiday=cli.run('krx-schedule.mjs','--day');
  assert.equal(JSON.parse(holiday.stdout).calendar,'confirmed-closed');
  assert.doesNotMatch(holiday.stderr,/calendar\.json/);
  assert.match((await clock(t,'2027-12-27T10:02:00+09:00')).run('krx-schedule.mjs','--day').stderr,/2028-01-03/);
  await writeFile(join(cli.base,'kr','calendar.json'),'{oops');
  assert.match(cli.run('krx-schedule.mjs','--day').stderr,/calendar\.json/);
});

test('kr:season keeps planning the open year-end window after New Year',async t=>{
  const listings=[...Array.from({length:200},(_,i)=>({market:'KOSPI',symbol:String(100000+i*10),name:'대형'+i,group:'ST',blocked:null,entryBlock:null,basePrice:50000,previousVolume:100000,marketCapEok:100000-i})),
    ...Array.from({length:120},(_,i)=>({market:'KOSDAQ',symbol:String(300000+i*10),name:'소형'+i,group:'ST',blocked:null,entryBlock:null,basePrice:5000,previousVolume:200000,marketCapEok:500-i}))];
  const plan=async(iso,...args)=>{
    const cli=await clock(t,iso);
    await writeFile(join(cli.base,'kr','universe.json'),JSON.stringify({dates:{},listings}));
    return JSON.parse(cli.run('krx-season.mjs','--amount','15000000',...args).stdout);
  };
  const before=await plan('2026-12-28T10:00:00+09:00'),after=await plan('2027-01-04T10:00:00+09:00');
  assert.equal(after.exDate,'2026-12-29');
  assert.deepEqual(after.picks,before.picks);
  assert.equal((await plan('2027-01-14T10:00:00+09:00')).exDate,'2026-12-29');
  assert.equal((await plan('2027-01-15T10:00:00+09:00')).exDate.slice(0,4),'2027');
  assert.equal((await plan('2027-01-04T10:00:00+09:00','--year','2027')).exDate.slice(0,4),'2027');
  assert.match((await plan('2026-12-28T10:00:00+09:00','--year=2026')).reason,/사용법/);
});

test('an expired or missing quote-source record says what stopped the check without exposing its reference',async t=>{
  const record=validThrough=>JSON.stringify({version:1,provider:'naver-stock',scope:'automated-quotes-and-news-analysis',
    authorizationRef:'synthetic-private-ref',validThrough,claudeUseApproved:false});
  const check=async(iso,body)=>{
    const cli=await clock(t,iso);
    if(body)await writeFile(join(cli.base,'kr','feed-access.json'),body);
    const run=cli.run('krx-check.mjs','check');
    assert.doesNotMatch(run.stdout+run.stderr,/synthetic-private-ref/);
    return {run,data:JSON.parse(run.stdout||run.stderr.split('\n').find(line=>line.startsWith('{')))};
  };
  const missing=await check('2026-12-28T10:02:00+09:00');
  assert.equal(missing.data.mode,'feed-blocked');
  assert.match(missing.data.reason,/feed-access\.json/);
  const expired=await check('2027-01-05T10:02:00+09:00',record('2026-12-31'));
  assert.equal(expired.data.mode,'feed-blocked');
  assert.match(expired.data.reason,/2026-12-31에 끝나/);
  assert.match((await check('2026-12-28T10:02:00+09:00','{"version":1}')).data.reason,/형식/);
  const soon=await check('2026-12-28T10:02:00+09:00',record('2026-12-31'));
  assert.equal(soon.run.status,1); // 가짜 네트워크라 시세 점검은 실패한다.
  assert.match(soon.data.notices.join('\n'),/2026-12-31.*끝나요/);
});

test('KIS calendar keeps confirmed closures and uses only the overlap with a special session',async t=>{
  const early={open:'09:00',close:'15:30'},short={open:'10:30',close:'15:00'};
  const orders=local=>folder(t,local).then(root=>readKrxOperatingCalendar(root,{forOrders:true}));
  const c=await orders({'2026-12-31':early,'2027-01-04':early,'2027-02-08':early});
  assert.equal(c['2026-12-31'],null);
  assert.equal(c['2027-02-08'],null);
  assert.deepEqual(c['2027-01-04'],{open:'10:00',close:'15:30'});
  assert.deepEqual((await orders({'2027-01-04':short}))['2027-01-04'],short);
  assert.equal((await orders({'2027-01-04':null}))['2027-01-04'],null);
  await assert.rejects(orders({'2027-01-04':{open:'08:00'}}),/특별 개장/);
});
