import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {currentView,demoInput,isKrxSession,krxSessionsAfter,kst,lastKrxSession,pct,plain,readSiteFile,recordAge,recordStore,signedWon,storageKey,won} from '../public/site-data.js';
import {startShell} from '../public/site-shell.js';

const now=Date.parse('2026-12-24T03:00:00Z'); // 12/24(목) 12:00 KST
const area=({full=false}={})=>{const m=new Map();return {m,full,getItem:k=>m.get(k)??null,removeItem:k=>{m.delete(k);},
  setItem(k,v){if(this.full)throw Error('quota');m.set(k,String(v));}};};
// 이름만 다른 두 기록: 어느 쪽이 화면에 남았는지 구별한다.
const record=(name,{at=now}={})=>{const r=demoInput(at);delete r.demo;r.rows[0].name=name;return r;};
const nameIn=view=>view.holdings.find(h=>h.symbol==='005930').name;

const node=()=>({dataset:{},events:{},hidden:false,textContent:'',value:'',checked:false,files:[],
  addEventListener(k,fn){this.events[k]=fn;}});
function page({tab=area(),device=area(),claim}={}){
  const ids=['site-file','site-reset','site-chip','site-note','site-keep','site-keep-input','site-keep-note'];
  const ui=Object.fromEntries(ids.map(id=>[id,node()]));
  ui['site-keep-note'].textContent='기록은 이 탭에만 보관하고 서버로 보내지 않습니다';
  const doc={events:{},body:{dataset:{}},getElementById:id=>ui[id]??null,addEventListener(k,fn){this.events[k]=fn;}};
  const win={events:{},addEventListener(k,fn){this.events[k]=fn;}};
  Object.defineProperty(win,'sessionStorage',{get(){if(!tab)throw Error('blocked');return tab;}});
  Object.defineProperty(win,'localStorage',{get(){if(!device)throw Error('blocked');return device;}});
  const seen=[];
  const shell=startShell(doc,win,(view,source)=>seen.push({view,source}),{claim,clock:()=>now});
  const settle=async()=>{for(let i=0;i<6;i++)await new Promise(r=>setImmediate(r));};
  const load=async raw=>{ui['site-file'].files=[fileOf(raw)];await ui['site-file'].events.change();await settle();};
  const keep=on=>{ui['site-keep-input'].checked=on;ui['site-keep-input'].events.change();};
  return {ui,doc,win,shell,seen,load,keep,settle,tab,device,note:()=>ui['site-note'].textContent,last:()=>seen.at(-1)};
}
const fileOf=(raw,extra={})=>{const text=typeof raw==='string'?raw:JSON.stringify(raw);return {size:Buffer.byteLength(text),name:'x.json',text:async()=>text,...extra};};

test('KRX closures of 2026 and 2027 are not trading days, and the demo never trades on them',()=>{
  for(const day of ['2026-12-25','2026-12-31','2027-01-01','2026-07-17','2026-10-05','2027-02-08','2027-02-09','2027-09-15','2027-12-27','2027-12-31'])
    assert.equal(isKrxSession(day),false,day);
  for(const day of ['2026-12-24','2026-12-28','2026-12-30','2027-01-04','2027-02-10','2027-12-30'])assert.equal(isKrxSession(day),true,day);
  assert.equal(isKrxSession('2026-12-26'),false,'주말');
  assert.equal(isKrxSession('2026-02-30'),false,'없는 날짜');
  assert.equal(isKrxSession(null),false);
  const days=new Set(demoInput(Date.parse('2027-01-06T00:00:00Z')).comparison.frames.map(f=>new Date(Date.parse(f.at)+9*3600000).toISOString().slice(0,10)));
  assert.equal(days.size,18);
  for(const day of days)assert.ok(isKrxSession(day),day);
  assert.ok(days.has('2026-12-30')&&days.has('2027-01-05')&&!days.has('2026-12-25'));
  assert.equal(readSiteFile(demoInput(Date.parse('2027-01-06T00:00:00Z')),{now:Date.parse('2027-01-06T00:00:00Z')}).valued,true);
});

test('the page calendar agrees with the closures the local engine already confirmed',async()=>{
  const {readKrxOperatingCalendar}=await import('../lib/krx-market-calendar.js');
  const closed=Object.entries(await readKrxOperatingCalendar('/no-such-folder')).filter(([,v])=>v===null).map(([d])=>d);
  assert.ok(closed.length>=3);
  for(const day of closed)assert.equal(isKrxSession(day),false,day);
});

test('the last finished session and the age of a record skip closures',()=>{
  assert.equal(lastKrxSession(Date.parse('2026-12-24T06:29:00Z')),'2026-12-23','15:30 전에는 전 거래일');
  assert.equal(lastKrxSession(Date.parse('2026-12-24T06:30:00Z')),'2026-12-24');
  assert.equal(lastKrxSession(Date.parse('2026-12-27T03:00:00Z')),'2026-12-24','성탄절과 주말을 건너뛴다');
  assert.equal(lastKrxSession(Date.parse('2027-01-03T03:00:00Z')),'2026-12-30');
  assert.equal(krxSessionsAfter('2026-12-24','2026-12-30'),3);
  const at=v=>({valuationAt:v});
  assert.deepEqual(recordAge(at('2026-12-24T06:30:00Z'),Date.parse('2026-12-27T03:00:00Z')),{day:'2026-12-24',days:3,sessions:0,stale:false});
  assert.deepEqual(recordAge(at('2026-12-21T06:30:00Z'),now),{day:'2026-12-21',days:3,sessions:2,stale:true});
  assert.equal(recordAge({valuationAt:null,checkedAt:null},now),null);
});

test('a date outside this year carries its year, and shared number formats use one minus sign without a signed zero',()=>{
  assert.equal(kst('2026-12-23T06:30:00Z',{now}),'12. 23. 15:30');
  assert.equal(kst('2026-12-23T06:30:00Z',{now:Date.parse('2027-01-04T01:00:00Z')}),'2026. 12. 23. 15:30');
  // 연도 경계는 한국시간으로 본다: UTC로는 아직 2026년이다.
  assert.equal(kst('2026-12-31T15:30:00Z',{now:Date.parse('2027-01-01T01:00:00Z')}),'1. 1. 00:30');
  assert.equal(kst('2026-12-23T06:30:00Z',{date:false,now:Date.parse('2027-01-04T01:00:00Z')}),'15:30');
  assert.equal(kst('nope'),'—');
  assert.equal(won(-1200),'−1,200원');
  assert.equal(won(-.2),'0원');
  assert.equal(plain(-1.25,1),'−1.3');
  assert.equal(plain(-.001,1),'0.0');
  assert.equal(pct(-.00001),'0.00%');
  assert.equal(pct(.00001),'0.00%');
  assert.equal(pct(-.0123),'−1.23%');
  assert.equal(signedWon(-3),'−3원');
});

test('a result without a paper account shows blanks instead of a made-up zero profit, and says why',async()=>{
  const raw=record('삼성전자');delete raw.comparison;
  const view=readSiteFile(raw,{now});
  assert.equal(view.capital,null);
  assert.equal(view.realized,null);
  assert.equal(view.unrealized,null);
  const p=page();await p.load(raw);
  assert.match(p.note(),/모의 계좌 기록이 없/);
  assert.doesNotMatch(p.note(),/공통 평가 시점/);
});

test('fills after the last shared close stay out of the pre-cost profit of that close',()=>{
  const day='2026-12-23',s='005930',bar=i=>new Date(Date.parse(day+'T00:00:00Z')+i*1800000).toISOString();
  const q=(open,close)=>({[s]:{open,close,openVolume:1e7,halted:false,corporateAction:false}});
  const checkedAt=bar(3);
  const raw={version:1,market:'KRX',state:'complete',checkedAt,
    rows:[{symbol:s,name:'삼성전자',route:'skip',currentBps:800,quoteAt:checkedAt,reason:'유지',invalidate:'근거 변경'}],
    comparison:{symbols:[s],initialWeights:{[s]:2000},initialKrw:50000000,feeBps:10,slippageBps:10,sellTaxBps:{[s]:15},participationBps:100,
      frames:[{at:bar(0),quotes:q(50000,50500),ai:{[s]:1000},decidedAt:bar(1)},{at:bar(1),quotes:{[s]:{halted:false,corporateAction:false}}},{at:bar(2),quotes:q(50400,null)}]}};
  raw.comparison.frames[0].decidedAt=new Date(Date.parse(bar(1))+60000).toISOString();
  const view=readSiteFile(raw,{now});
  assert.equal(view.valued,true);
  assert.equal(view.valuationAt,bar(1));
  assert.equal(view.fills.length,2,'초기 매수와 평가 뒤 매도');
  const first=view.fills[0];
  assert.equal(view.preCostPnl,view.pnl+first.fee+first.tax+first.slippage);
  assert.equal(view.fillsAfterMark,1);
});

test('profit bookkeeping holds through a partial sale, a full exit and a later re-entry',async()=>{
  const {costBasis}=await import('../public/site-data.js');
  const f=(side,units,gross,fee=0,tax=0)=>({symbol:'005930',side,units,price:gross/units,gross,fee,tax,slippage:0});
  const row=costBasis([f('buy',3,100,1),f('sell',1,40,1,1),f('sell',2,60,1,1),f('buy',7,700,7),f('sell',2,240,2,1)]).get('005930');
  assert.equal(row.units,5);
  assert.ok(Math.abs(row.basis-5*101)<1e-6,'전량 매도 뒤에는 새 매수 원가만 남는다');
  // 전체 현금 흐름 + 남은 원가 = 실현손익
  const cash=-101+38+58-707+237;
  assert.ok(Math.abs(row.realized-(cash+row.basis))<1e-6);
});

test('the record store keeps one copy: this tab by default, this device only when asked, and off deletes it at once',()=>{
  const tab=area(),device=area(),store=recordStore(tab,device);
  assert.equal(store.place(),null);
  assert.equal(store.keep(true),false,'보관할 기록이 없으면 켜지지 않는다');
  store.setItem(storageKey,'A');
  assert.equal(store.place(),'tab');assert.equal(device.m.size,0);
  assert.equal(store.keep(true),true);
  assert.equal(store.place(),'device');assert.equal(tab.m.size,0);
  assert.equal(recordStore(area(),device).getItem(storageKey),'A','새 탭에서도 보인다');
  store.setItem(storageKey,'B');
  assert.equal(device.getItem(storageKey),'B');assert.equal(tab.m.size,0);
  store.keep(false);
  assert.equal(device.m.size,0);assert.equal(store.place(),'tab');assert.equal(store.getItem(storageKey),'B');
  store.keep(true);store.removeItem(storageKey);
  assert.equal(store.getItem(storageKey),null);assert.equal(device.m.size,0);
  store.setItem('market-desk:engine-plan','p');
  assert.equal(tab.getItem('market-desk:engine-plan'),'p','다른 파일은 늘 탭에만');
  assert.throws(()=>recordStore(null,null).setItem('market-desk:engine-plan','p'));
});

test('a full or blocked store never leaves an older record behind',()=>{
  const tab=area(),device=area(),store=recordStore(tab,device);
  store.setItem(storageKey,'old');store.keep(true);
  device.full=true;store.setItem(storageKey,'new');
  assert.equal(store.place(),'tab');assert.equal(device.m.size,0,'기기에 옛 기록이 남지 않는다');
  tab.full=true;store.setItem(storageKey,'newer');
  assert.equal(store.place(),'memory');assert.equal(tab.getItem(storageKey),null);assert.equal(store.getItem(storageKey),'newer');
  device.full=true;assert.equal(store.keep(true),false);assert.equal(store.place(),'memory');
  const blocked=recordStore(null,null);blocked.setItem(storageKey,'x');
  assert.equal(blocked.place(),'memory');
});

test('a selected damaged device copy is dropped, but an existing private tab never touches an unselected device copy',()=>{
  const tab=area(),device=area();
  device.setItem(storageKey,'{broken');
  const p=page({tab,device});
  assert.equal(p.last().source,'demo');assert.equal(device.m.size,0);
  assert.match(p.note(),/읽을 수 없어 지웠/);
  device.setItem(storageKey,JSON.stringify({version:1,market:'US'}));
  tab.setItem(storageKey,JSON.stringify(record('탭 기록')));
  const got=currentView(recordStore(tab,device),{now});
  assert.equal(got.source,'file');assert.equal(got.dropped,false);assert.equal(nameIn(got.view),'탭 기록');
  assert.deepEqual(JSON.parse(device.getItem(storageKey)),{version:1,market:'US'});
});

test('the notice and footer always name where the record really is',async()=>{
  const p=page();
  assert.equal(p.ui['site-keep'].hidden,true,'예시에는 보관 선택이 없다');
  await p.load(record('하나'));
  assert.equal(p.last().source,'file');
  assert.equal(p.ui['site-keep'].hidden,false);assert.equal(p.ui['site-keep-input'].checked,false);
  assert.match(p.note(),/이 탭에만 보관/);assert.match(p.ui['site-keep-note'].textContent,/이 탭에만/);
  p.keep(true);
  assert.match(p.note(),/이 기기에 계속 보관/);assert.doesNotMatch(p.note(),/이 탭에만/);
  assert.match(p.ui['site-keep-note'].textContent,/이 기기에만/);
  p.keep(false);
  assert.equal(p.device.m.size,0);assert.match(p.note(),/이 탭에만 보관/);
  p.keep(true);p.ui['site-reset'].events.click();
  assert.equal(p.device.m.size+p.tab.m.size,0);assert.equal(p.last().source,'demo');assert.equal(p.ui['site-keep'].hidden,true);
});

test('with storage blocked the loaded record is shown on this screen instead of falling back to the demo',async()=>{
  const p=page({tab:null,device:null});
  await p.load(record('막힘'));
  assert.equal(p.last().source,'file');assert.equal(nameIn(p.last().view),'막힘');
  assert.match(p.note(),/새로고침하면 사라/);assert.doesNotMatch(p.note(),/이 탭에만 보관/);
  assert.equal(p.ui['site-keep'].hidden,true);
  const full=page({device:area({full:true})});
  await full.load(record('가득'));full.keep(true);
  assert.equal(full.ui['site-keep-input'].checked,false);assert.match(full.note(),/이 기기에 보관하지 못/);
  assert.match(full.note(),/이 탭에만 보관/);
});

test('another tab changing the device copy refreshes this one, unrelated keys do not',async()=>{
  const device=area(),a=page({device}),b=page({device});
  await a.load(record('공유'));a.keep(true);
  b.win.events.storage({key:storageKey});
  assert.equal(nameIn(b.last().view),'공유');assert.match(b.note(),/이 기기에 계속 보관/);assert.equal(b.ui['site-keep-input'].checked,true);
  const count=b.seen.length;b.win.events.storage({key:'something-else'});assert.equal(b.seen.length,count);
  a.keep(false);b.win.events.storage({key:storageKey});
  assert.equal(b.last().source,'demo');
  b.win.events.pageshow({persisted:true});assert.equal(b.seen.length,count+2,'뒤로 가기로 돌아오면 다시 읽는다');
});

test('an old record says how many days and sessions behind it is',async()=>{
  const p=page();
  await p.load(record('오래됨',{at:Date.parse('2026-12-22T03:00:00Z')})); // 마지막 봉 12/21
  assert.match(p.note(),/3일 전 기록/);assert.match(p.note(),/거래일이 2일/);
  assert.equal(p.ui['site-note'].dataset.tone,'stale');
  await p.load(record('어제'));
  assert.doesNotMatch(p.note(),/일 전 기록/);
});

test('a file stamped later than this device clock points at the clock, not at the record',async()=>{
  const p=page();await p.load(record('미래',{at:now+3*86400000}));
  assert.match(p.note(),/지금보다 뒤.*날짜와 시각/);assert.equal(p.ui['site-note'].dataset.tone,'error');
});

test('of two files picked in a row the last pick wins, and the same file can be picked again',async()=>{
  const p=page();
  let release;const slow=fileOf(record('느린 파일'));const text=slow.text;
  slow.text=()=>new Promise(r=>{release=()=>r(text());});
  const input=p.ui['site-file'];
  input.value='C:/slow.json';input.files=[slow];const first=input.events.change();
  assert.equal(input.value,'','바로 비워야 같은 파일을 다시 골라도 change가 온다');
  await p.load(record('나중 파일'));
  release();await first;await p.settle();
  assert.equal(nameIn(p.last().view),'나중 파일');
  // 읽는 중에 예시로 되돌리면 늦게 끝난 파일이 다시 덮지 않는다
  input.files=[slow];const again=input.events.change();p.ui['site-reset'].events.click();release();await again;await p.settle();
  assert.equal(p.last().source,'demo');
});

test('every wrong file gets a Korean next step and leaves the current record alone',async()=>{
  const p=page();await p.load(record('그대로'));
  const shown=p.seen.length;
  const cases=[
    ['not json at all',/market-desk-result\.json/],
    ['null',/market-desk-result\.json/],
    ['[]',/market-desk-result\.json/],
    [{kind:'krx-agent-review-plan'},/검토 계획.*엔진 화면/],
    [{rounds:[]},/감사.*엔진 화면/],
    [{kind:'market-desk-office-replay'},/관측 기록.*엔진 화면/],
    [{kind:'krx-auto-health'},/점검 상태.*market-desk-result\.json/],
    [{market:'KRX',fillPriceBasis:{},fills:[]},/체결 기록.*market-desk-result\.json/],
    [{version:1,market:'US'},/한국 주식/],
  ];
  for(const [raw,want] of cases){
    await p.load(raw);
    assert.match(p.note(),want,JSON.stringify(raw));assert.equal(p.ui['site-note'].dataset.tone,'error');
    assert.doesNotMatch(p.note(),/undefined|Cannot|null/);
  }
  p.ui['site-file'].files=[fileOf('{}',{size:5*1024*1024})];await p.ui['site-file'].events.change();
  assert.match(p.note(),/5\.0MB.*4MB 이하/);
  p.ui['site-file'].files=[fileOf('',{size:0})];await p.ui['site-file'].events.change();
  assert.match(p.note(),/빈 파일/);
  p.ui['site-file'].files=[{size:10,text:async()=>{throw Error('gone');}}];await p.ui['site-file'].events.change();await p.settle();
  assert.match(p.note(),/읽지 못/);
  assert.equal(p.seen.length,shown,'화면은 그대로');
});

test('dropping files: one at a time, and the drop outline always clears',async()=>{
  const p=page();let stopped=0;
  const drop=files=>p.doc.events.drop({dataTransfer:{files,types:['Files']},preventDefault(){stopped++;}});
  p.doc.events.dragover({dataTransfer:{types:['Files']},preventDefault(){}});
  assert.equal(p.doc.body.dataset.drop,'on');
  drop([]);assert.equal(p.doc.body.dataset.drop,undefined);
  drop([fileOf(record('a')),fileOf(record('b'))]);
  assert.match(p.note(),/하나씩/);assert.equal(p.last().source,'demo');
  drop([fileOf(record('끌기'))]);await p.settle();
  assert.equal(nameIn(p.last().view),'끌기');assert.equal(stopped,3);
});

test('a page that has no keep switch or footer slot still works',async()=>{
  const ids=['site-file','site-reset','site-chip','site-note'],ui=Object.fromEntries(ids.map(id=>[id,node()]));
  const tab=area();let last;
  startShell({body:{dataset:{}},getElementById:id=>ui[id]??null,addEventListener(){}},{sessionStorage:tab,localStorage:area(),addEventListener(){}},(v,s)=>{last=s;});
  assert.equal(last,'demo');
});

test('small text and focus colors on the paper background reach the contrast they need',async()=>{
  const css=await readFile(new URL('../public/site.css',import.meta.url),'utf8');
  const v=name=>css.match(new RegExp('--s-'+name+':(#[0-9a-f]{6})'))[1];
  const lum=h=>{const c=[1,3,5].map(i=>parseInt(h.slice(i,i+2),16)/255).map(x=>x<=.04045?x/12.92:((x+.055)/1.055)**2.4);return .2126*c[0]+.7152*c[1]+.0722*c[2];};
  const ratio=(a,b)=>{const [x,y]=[lum(a),lum(b)].sort((p,q)=>q-p);return (x+.05)/(y+.05);};
  for(const text of ['mute','ink-2','orange-ink','up','down'])for(const bg of ['paper','paper-2','card'])
    assert.ok(ratio(v(text),v(bg))>=4.5,`${text} on ${bg}: ${ratio(v(text),v(bg)).toFixed(2)}`);
  assert.ok(ratio(v('orange'),v('paper'))>=3,'초점 테두리');
});

test('header and footer are the same on all three pages, with four menu items and the keep switch',async()=>{
  const pages={'home.html':'/','detail.html':'/detail.html','upgrade.html':'/upgrade.html'};
  for(const [file,current] of Object.entries(pages)){
    const html=await readFile(new URL('../public/'+file,import.meta.url),'utf8');
    const menu=html.match(/<nav class="site-nav"[^>]*>(.*?)<\/nav>/s)[1];
    assert.deepEqual([...menu.matchAll(/<a href="([^"]+)"[^>]*>([^<]+)</g)].map(m=>[m[1],m[2]]),
      [['/','대시보드'],['/detail.html','상세항목'],['/stocks.html','종목 검색'],['/upgrade.html','엔진']],file);
    assert.equal(menu.match(/href="([^"]+)" aria-current="page"/)[1],current,file);
    assert.match(html,/<label class="site-keep" id="site-keep" hidden><input type="checkbox" id="site-keep-input">/,file);
    assert.match(html,/id="site-keep-note"/,file);
  }
  const css=await readFile(new URL('../public/site.css',import.meta.url),'utf8');
  assert.match(css,/\.site-nav a\{[^}]*min-height:44px/);
  assert.match(css,/@media print/);
  assert.match(css,/prefers-reduced-motion:reduce/);
});

test('dashboard file importer accepts the same BOM JSON as the Desktop and operations screens',async()=>{
  const p=page(),raw=record('UTF16 fixture');
  const content=Buffer.from(JSON.stringify(raw),'utf16le');
  p.ui['site-file'].files=[new File([Buffer.from([0xff,0xfe]),content],'result.json')];
  await p.ui['site-file'].events.change();await p.settle();
  assert.equal(nameIn(p.last().view),'UTF16 fixture');
  assert.equal(p.last().source,'file');
});

test('readable but unwritable device copy cannot hide a newly imported tab file or resurrect after reset',async()=>{
  const tab=area(),device=area();device.setItem(storageKey,JSON.stringify(record('기기 예전')));
  device.full=true;device.removeItem=()=>{throw Error('blocked deletion');};
  const p=page({tab,device});
  assert.equal(nameIn(p.last().view),'기기 예전');
  await p.load(record('새 파일'));
  assert.equal(nameIn(p.last().view),'새 파일');assert.equal(p.shell.storage.place(),'tab');
  assert.match(p.note(),/이전 보관 기록.*브라우저 설정/);
  assert.equal(nameIn(currentView(recordStore(tab,device),{now}).view),'새 파일','same-tab navigation must not restore old device file');
  assert.equal(JSON.parse(device.getItem(storageKey)).rows[0].name,'기기 예전','blocked deletion is not falsely claimed');
  p.ui['site-reset'].events.click();assert.equal(p.last().source,'demo');assert.match(p.note(),/지우지 못/);
  assert.equal(currentView(recordStore(tab,device),{now}).source,'demo','reset hides the old device file for this tab');
});
test('memory recovery and another tab retaining a file does not replace the newer local import',()=>{
  const tab=area({full:true}),device=area(),local=recordStore(tab,device);
  local.setItem(storageKey,'memory-first');assert.equal(local.place(),'memory');
  device.setItem(storageKey,'other-tab');
  tab.full=false;local.setItem(storageKey,'new-file');
  assert.equal(local.place(),'tab');assert.equal(local.getItem(storageKey),'new-file');
  assert.equal(recordStore(tab,device).getItem(storageKey),'new-file');
  assert.equal(device.getItem(storageKey),'other-tab','do not remove another tab record');
  assert.match(local.warning(),/이전 보관 기록/);
});
test('a damaged undeletable device copy permits a valid tab record without claiming deletion',()=>{
  const tab=area(),device=area();device.setItem(storageKey,'{broken');device.removeItem=()=>{throw Error('blocked deletion');};
  tab.setItem(storageKey,JSON.stringify(record('정상 탭')));
  const p=page({tab,device});assert.equal(nameIn(p.last().view),'정상 탭');assert.match(p.note(),/숨겼/);
  assert.equal(nameIn(currentView(recordStore(tab,device),{now}).view),'정상 탭');
});

test('private tab records remain private when another tab opts in to shared device storage',()=>{
 const ta=area(),tb=area(),device=area(),A=recordStore(ta,device),B=recordStore(tb,device);
 A.setItem(storageKey,'A-private');B.setItem(storageKey,'B-private');assert.equal(A.place(),'tab');assert.equal(B.place(),'tab');
 assert.equal(B.keep(true),true);assert.equal(B.place(),'device');
 assert.equal(A.place(),'tab');assert.equal(A.getItem(storageKey),'A-private');
 assert.equal(recordStore(ta,device).getItem(storageKey),'A-private');assert.equal(recordStore(area(),device).getItem(storageKey),'B-private');
 A.setItem(storageKey,'A-new-private');assert.equal(A.place(),'tab');assert.equal(device.getItem(storageKey),'B-private');assert.equal(B.getItem(storageKey),'B-private');
 assert.equal(A.keep(false),true);assert.equal(B.getItem(storageKey),'B-private');
 assert.equal(A.removeItem(storageKey),true);assert.equal(A.getItem(storageKey),null);
 assert.equal(recordStore(ta,device).getItem(storageKey),null);assert.equal(B.getItem(storageKey),'B-private');
 // Existing pre-marker tab records are private as well.
 const legacy=area();legacy.setItem(storageKey,'legacy-private');assert.equal(recordStore(legacy,device).getItem(storageKey),'legacy-private');
});
test('dashboard tabs display their own files and do not convert them to device storage on another tab retention',async()=>{
 const device=area(),a=page({device}),b=page({device});
 await a.load(record('가상 A 탭'));await b.load(record('가상 B 탭'));
 b.keep(true);a.win.events.storage({key:storageKey});
 assert.equal(nameIn(a.last().view),'가상 A 탭');assert.equal(a.ui['site-keep-input'].checked,false);
 await a.load(record('가상 A 교체'));assert.equal(nameIn(a.last().view),'가상 A 교체');
 b.win.events.storage({key:storageKey});assert.equal(nameIn(b.last().view),'가상 B 탭');
 a.ui['site-reset'].events.click();assert.equal(a.last().source,'demo');assert.equal(nameIn(b.last().view),'가상 B 탭');
 assert.equal(JSON.parse(device.getItem(storageKey)).rows[0].name,'가상 B 탭');
});

const scopeDriver=process.env.MARKET_DESK_PLAYWRIGHT_MODULE;
test('real Chromium separate tabs preserve tab ownership during successful shared device changes',{skip:!scopeDriver,timeout:60000},async t=>{
 const {chromium}=await import(scopeDriver),browser=await chromium.launch({...process.env.MARKET_DESK_CHROMIUM&&{executablePath:process.env.MARKET_DESK_CHROMIUM}});
 t.after(()=>browser.close());const ctx=await browser.newContext(),a=await ctx.newPage(),b=await ctx.newPage(),errors=[];
 for(const p of [a,b])p.on('pageerror',e=>errors.push(e.message));
 await ctx.route('**/*',async r=>{
   const u=new URL(r.request().url());if(u.origin!=='https://desk.test')return r.abort();
   if(u.pathname==='/')return r.fulfill({contentType:'text/html',body:'<!doctype html><title>Storage fixture</title>'});
   if(!/^[\/a-z0-9-]+\.js$/.test(u.pathname))return r.fulfill({status:404,body:''});
   const body=await readFile(new URL('../public'+u.pathname,import.meta.url)).catch(()=>null);
   return body?r.fulfill({contentType:'text/javascript',body}):r.fulfill({status:404,body:''});
 });
 const open=async p=>{await p.goto('https://desk.test/');await p.evaluate(async()=>{
   const mod=await import('/site-data.js');window.key=mod.storageKey;window.recordStore=()=>mod.recordStore(sessionStorage,localStorage);window.localRecord=window.recordStore();
   window.lastShared=null;window.addEventListener('storage',e=>{if(e.key===window.key)window.lastShared=e.newValue;});
 });};
 await open(a);await open(b);
 await a.evaluate(()=>localRecord.setItem(key,'A private'));
 await b.evaluate(()=>{localRecord.setItem(key,'B private');localRecord.keep(true);});
 await a.waitForFunction(()=>window.lastShared==='B private');
 assert.deepEqual(await a.evaluate(()=>[localRecord.place(),localRecord.getItem(key)]),['tab','A private']);
 await open(a);assert.deepEqual(await a.evaluate(()=>[localRecord.place(),localRecord.getItem(key)]),['tab','A private']);
 await a.evaluate(()=>localRecord.setItem(key,'A newer'));
 assert.deepEqual(await b.evaluate(()=>[localRecord.place(),localRecord.getItem(key)]),['device','B private']);
 await a.evaluate(()=>localRecord.removeItem(key));assert.equal(await a.evaluate(()=>localRecord.getItem(key)),null);
 await open(a);assert.equal(await a.evaluate(()=>localRecord.getItem(key)),null);
 assert.equal(await b.evaluate(()=>localRecord.getItem(key)),'B private');assert.deepEqual(errors,[]);await ctx.close();
});
