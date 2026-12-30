import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {krxSchedulerDayReport} from '../lib/krx-scheduler-day.js';
import {parseKrxSchedulerDay,countKrxSchedulerDay} from '../public/krx-scheduler-report.js';

const day='2026-12-04',due=Date.parse(day+'T00:32:00.000Z'),grace=13*60000;
const viewedLater=Date.parse('2027-02-01T08:00:00.000Z');
async function setup(t){
  const root=await mkdtemp(join(tmpdir(),'krx-no-receipt-clock-'));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const report=at=>krxSchedulerDayReport(root,{day,now:new Date(at),calendar:{}});
  return {root,report};
}
function forge(report,state,{all=false,minimal=false}={}){
  const slots=report.slots.map((s,i)=>(all||i===0)?
    (minimal?{at:s.at,dueAt:s.dueAt,state}:{...s,state,attempts:0,outcome:null}):s);
  return {...report,slots,summary:countKrxSchedulerDay(slots)};
}
const read=report=>parseKrxSchedulerDay(report,{now:viewedLater});
test('a recomputed summary cannot count 13 not-yet-due slots as missed or hide 13 missing slots after close',async t=>{
  const {report}=await setup(t);
  for(const [when,legit,forged] of [
    ['2026-12-03T23:59:00.000Z','upcoming','missing'],
    ['2026-12-04T08:00:00.000Z','missing','upcoming'],
  ]){
    const snapshot=await report(when);
    assert.equal(snapshot.slots.length,13);
    assert.ok(snapshot.slots.every(s=>s.state===legit));
    assert.deepEqual(read(snapshot),snapshot); // Reopening later must not advance the saved clock.
    assert.throws(()=>read(forge(snapshot,forged,{all:true})),/형식/);
  }
});
test('slot deadlines use exact generation-time boundaries even when viewed months later',async t=>{
  const {report}=await setup(t);
  for(const [offset,expected] of [[-1,'upcoming'],[0,'pending'],[grace-1,'pending'],[grace,'missing']]){
    const snapshot=await report(due+offset);
    assert.equal(read(snapshot).slots[0].state,expected);
    for(const state of ['upcoming','pending','missing'].filter(s=>s!==expected)){
      assert.throws(()=>read(forge(snapshot,state)),/형식/);
    }
    if(offset<0)for(const minimal of [false,true])assert.throws(()=>read(forge(snapshot,'unreadable',{minimal})),/형식/);
  }
});
test('an unreadable archive can be reported once due and remains unreadable past grace',async t=>{
  const {root,report}=await setup(t),folder=join(root,day,'scheduler');
  await mkdir(folder,{recursive:true});await writeFile(join(folder,'0030Z.json'),'{invalid synthetic receipt}');
  for(const offset of [-1,0,grace-1,grace,grace+1]){
    const actual=await report(due+offset),parsed=read(actual);
    assert.equal(parsed.slots[0].state,offset<0?'upcoming':'unreadable');
    assert.deepEqual(read(parsed),parsed); // Browser storage uses normalized five-key rows.
  }
});

const driver=process.env.MARKET_DESK_PLAYWRIGHT_MODULE;
test('Operations rejects contradictory day files without overwriting the last valid local report',{skip:!driver,timeout:30_000},async t=>{
  const {chromium}=await import(driver),{readFile}=await import('node:fs/promises');
  const browser=await chromium.launch({...(process.env.MARKET_DESK_CHROMIUM?{executablePath:process.env.MARKET_DESK_CHROMIUM}:{})});
  t.after(()=>browser.close());
  const page=await browser.newPage({viewport:{width:375,height:760}}),badRequests=[];
  await page.route('**/*',async route=>{
    const request=route.request(),url=new URL(request.url()),file=url.pathname==='/'?'index.html':url.pathname.slice(1);
    if(request.method()!=='GET'||url.origin!=='https://desk.test'){
      badRequests.push(request.method()+' '+url.pathname);return route.abort();
    }
    if(url.pathname.startsWith('/api/'))return route.fulfill({status:503,contentType:'application/json',body:'{}'});
    if(!/^[\w-]+\.(?:html|js|css|md)$/.test(file))return route.abort();
    const type={html:'text/html',js:'text/javascript',css:'text/css',md:'text/plain'}[file.split('.').pop()];
    return route.fulfill({contentType:type,body:await readFile(new URL('../public/'+file,import.meta.url))});
  });
  const {report}=await setup(t);
  await page.clock.setFixedTime(new Date(viewedLater));
  await page.goto('https://desk.test/?view=ops');
  const file=page.locator('#ops-health-file'),summary=page.locator('#ops-health-day-summary');
  const send=async(value,message)=>{
    await file.setInputFiles({name:'synthetic.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(value))});
    await page.waitForFunction(s=>document.querySelector('#ops-health-message').textContent.includes(s),message);
  };
  const good=await report(due-1);
  await send(good,'파일 기록을 이 브라우저에 불러왔습니다');
  const goodSummary=await summary.innerText();
  assert.match(goodSummary,/대기·예정 13/);
  // Different, later timestamps: neither existing chronology nor same-time conflict guards suffice.
  const later=await report(due+grace),bad=forge(later,'upcoming',{all:true});
  await send(bad,'일별 예약 보고서 JSON 형식이 아닙니다');
  assert.equal(await summary.innerText(),goodSummary);
  await page.reload();
  assert.equal(await summary.innerText(),goodSummary);
  assert.deepEqual(badRequests,[]);
});

test('completed planned-session reports cannot invent a KRX weekend observation',async t=>{
 const {root}=await setup(t),sunday='2026-12-27';
 const at=sunday+'T00:30:00.000Z',dueAt=sunday+'T00:32:00.000Z',generatedAt=sunday+'T06:35:00.000Z';
 const slots=[{at,dueAt,state:'completed',outcome:'rules',attempts:1}];
 const forged={version:1,kind:'krx-scheduler-day',market:'KRX',day:sunday,generatedAt,calendar:'planned-session',slots,summary:countKrxSchedulerDay(slots)};
 assert.throws(()=>parseKrxSchedulerDay(forged,{now:viewedLater}),/형식/);
 const closed=await krxSchedulerDayReport(root,{day:sunday,now:new Date(generatedAt),calendar:{[sunday]:{open:'09:00',close:'15:30'}}});
 assert.equal(closed.calendar,'confirmed-closed');assert.equal(closed.slots.length,0);
 assert.deepEqual(parseKrxSchedulerDay(closed,{now:viewedLater}),closed);
 const custom=await krxSchedulerDayReport(root,{day,now:new Date(day+'T07:35:00Z'),calendar:{[day]:{open:'10:00',close:'16:00'}}});
 assert.equal(custom.calendar,'planned-session');assert.ok(custom.slots.length>0);assert.deepEqual(parseKrxSchedulerDay(custom,{now:viewedLater}),custom);
});
