import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {legacyDesk} from './fixtures/legacy-desk-dom.js';
import {demoInput,storageKey} from '../public/site-data.js';
import {forgetSharedFile,readSharedFile,sharedFileKey} from '../public/desktop-file-import.js';
import {createDeskRuntime} from '../public/navigation.js';

const read=name=>readFile(new URL('../public/'+name,import.meta.url),'utf8');
const settle=()=>new Promise(resolve=>setImmediate(resolve));
// 새 사이트가 보관하는 모양과 같은 가공 결과 파일(예시 표시는 뺀다).
const record=()=>{const {demo,...input}=demoInput();return input;};
function memory(entries={}){
  const map=new Map(Object.entries(entries));
  return {map,writes:0,getItem(key){return map.get(key)??null;},removeItem(key){map.delete(key);},setItem(){this.writes++;}};
}
let run=0;
async function desk(t,{session=memory(),local=memory(),view='overview',status=async()=>({ok:true,json:async()=>({mode:'setup',market:'KRX'})})}={}){
  const doc=legacyDesk(await read('index.html')),calls=[],ticks=[],win={events:{},sessionStorage:session,localStorage:local,devicePixelRatio:1,
    addEventListener(type,fn){(this.events[type]??=[]).push(fn);}};
  for(const panel of doc.querySelectorAll('[data-desk-view]'))panel.hidden=panel.dataset.deskView!==view;
  const before={document:globalThis.document,window:globalThis.window,fetch:globalThis.fetch,ResizeObserver:globalThis.ResizeObserver,setInterval:globalThis.setInterval};
  Object.assign(globalThis,{document:doc,window:win,fetch:async(...args)=>{calls.push(args);return status();},
    ResizeObserver:class{observe(){}disconnect(){}},setInterval(fn,ms){ticks.push([fn,ms]);return 0;}});
  t.after(()=>{for(const [key,value] of Object.entries(before))if(value===undefined)delete globalThis[key];else globalThis[key]=value;});
  await import('../public/app.js?legacy='+(++run));
  await settle();await settle();
  const at=id=>doc.getElementById(id);
  return {doc,win,session,local,calls,at,text:id=>at(id).textContent,minute:async()=>{await ticks.find(([,ms])=>ms===60000)[0]();await settle();},
    choose:async value=>{const raw=JSON.stringify(value);at('desktop-file').files=[{size:raw.length,text:async()=>raw}];
      await at('desktop-file').dispatch('change');await settle();}};
}

test('the old desk always shows the way back to the new dashboard and starts without placeholder flicker',async()=>{
  const html=await read('index.html'),css=await read('style.css');
  assert.match(html,/<header[\s\S]*<a class="desk-home" href="\/">새 대시보드<\/a>[\s\S]*<\/header>/);
  assert.match(html,/<footer class="bottom"><a href="\/">새 대시보드로 돌아가기<\/a>/);
  assert.doesNotMatch(html,/--:--:--/);
  assert.match(html,/id="mode" class="mode" role="status"><\/span>/);
  assert.match(css,/\.clock\[data-pending\]\{visibility:hidden\}/);
  assert.match(css,/\.performance\[data-empty=pending\]>\*/);
});

test('without a record every operational screen shows one prompt whose button opens the file picker',async t=>{
  const page=await desk(t);
  assert.equal(page.at('performance').dataset.empty,'true');
  assert.equal(page.at('performance-empty').hidden,false);
  assert.equal(page.at('portfolio').dataset.empty,'true');
  assert.equal(page.at('comparison-results').children.length,1);
  assert.equal(page.at('latest-decision').dataset.empty,'true');
  assert.equal(page.doc.querySelector('.usage-grid').hidden,true);
  assert.equal(page.at('desk-clock').hasAttribute('data-pending'),false);
  assert.match(page.text('clock'),/^\d\d:\d\d:\d\d$/);
  assert.equal(page.text('mode'),'기록 없음');
  let opened=0;page.at('desktop-file').addEventListener('click',()=>{opened++;});
  for(const view of ['overview','comparison','portfolio'])page.doc.querySelector(`[data-desk-view="${view}"] [data-import-file]`).click();
  assert.equal(opened,3);
  // 실패 이유는 다른 화면이 아니라 누른 자리에 나온다.
  await page.choose({market:'US'});
  assert.match(page.at('performance-empty').querySelector('[data-import-feedback]').textContent,/형식과 점검 시각을 확인하세요/);
  assert.equal(page.at('performance').dataset.empty,'true');
  // 평가 기록이 없는 파일은 판단만 보여 주고, 평가액이 왜 비었는지 말한다.
  const {comparison,...plain}=record();
  await page.choose(plain);
  assert.match(page.text('performance-empty-title'),/평가액 기록이 없어요/);
  assert.equal(page.at('portfolio').dataset.empty,'false');
  assert.equal(page.at('latest-decision').dataset.empty,'false');
  page.doc.querySelector('[data-desk-view="overview"] [data-import-file]').click();
  await page.choose(record());
  assert.equal(page.at('performance').dataset.empty,'false');
  assert.equal(page.at('performance-empty').hidden,true);
  // 노드끼리는 assert.ok로 비교한다(실패할 때 DOM 전체를 출력하지 않도록).
  assert.ok(page.doc.activeElement===page.doc.querySelector('[data-desk-view="overview"] [data-view-heading]'),'focus moves to the heading');
  assert.match(page.text('holdings'),/삼성전자 \(005930\)/);
  assert.match(page.text('xray-bars'),/SK하이닉스000660/);
  assert.doesNotMatch(page.text('xray')+page.text('performance')+page.text('comparison-results')+page.text('fills'),/-[\d₩]/);
  assert.equal(page.session.writes,0);
});

test('a file opened on the new site carries over in the same tab through the same validator and clears from both',async t=>{
  assert.equal(sharedFileKey,storageKey);
  const page=await desk(t,{session:memory({[storageKey]:JSON.stringify(record())})});
  assert.equal(page.at('performance').dataset.empty,'false');
  assert.notEqual(page.text('equity'),'—');
  assert.equal(page.text('mode'),'터미널 기록');
  assert.match(page.text('desktop-file-scope'),/새 대시보드에서 연 파일/);
  assert.equal(page.session.writes,0);
  page.at('desktop-clear').click();
  await settle();
  assert.equal(page.session.map.has(storageKey),false);
  assert.equal(page.at('performance').dataset.empty,'true');
  assert.match(page.text('import-feedback'),/지웠습니다\. 새 대시보드도 예시 데이터로/);
});

test('coming back with the browser Back button follows what the new site holds, but keeps a file picked here',async t=>{
  const page=await desk(t),back=()=>page.win.events.pageshow.forEach(fn=>fn({persisted:true}));
  assert.equal(page.at('performance').dataset.empty,'true');
  page.session.map.set(storageKey,JSON.stringify(record()));
  page.win.events.pageshow.forEach(fn=>fn({persisted:false}));
  assert.equal(page.at('performance').dataset.empty,'true');
  back();assert.equal(page.at('performance').dataset.empty,'false');
  page.session.map.delete(storageKey);
  back();assert.equal(page.at('performance').dataset.empty,'true');
  await page.choose(record());
  back();assert.equal(page.at('performance').dataset.empty,'false');
  assert.match(page.text('desktop-file-scope'),/새로고침하거나 닫으면/);
});

test('a file the new site keeps on this device also carries over and clears from both',async t=>{
  const page=await desk(t,{local:memory({[storageKey]:JSON.stringify(record())})});
  assert.equal(page.at('performance').dataset.empty,'false');
  assert.match(page.text('desktop-file-scope'),/이 기기에 계속 보관/);
  assert.doesNotMatch(page.text('desktop-file-scope'),/닫으면 사라집니다/);
  assert.equal(page.local.writes+page.session.writes,0);
  page.at('desktop-clear').click();await settle();
  assert.equal(page.local.map.has(storageKey),false);
  assert.match(page.text('import-feedback'),/새 대시보드도 예시 데이터로/);
});

test('closing a file picked here leaves the record the new site holds',async t=>{
  const page=await desk(t,{local:memory({[storageKey]:JSON.stringify(record())})});
  await page.choose(record());
  assert.match(page.text('desktop-file-scope'),/새로고침하거나 닫으면/);
  page.at('desktop-clear').click();await settle();
  assert.equal(page.at('performance').dataset.empty,'true');
  assert.equal(page.local.map.has(storageKey),true);
  assert.doesNotMatch(page.text('import-feedback'),/새 대시보드도/);
});

test('a valuation that turns 30 minutes old while the screen stays open is relabelled',async t=>{
  const input=record(),at=Date.parse(input.checkedAt);
  t.mock.timers.enable({apis:['Date'],now:at+60000});
  const page=await desk(t,{session:memory({[storageKey]:JSON.stringify(input)})});
  assert.equal(page.text('valuation-label'),'최근 모의 평가액');
  const drawn=page.doc.mutations;
  t.mock.timers.setTime(at+20*60000);await page.minute();
  assert.equal(page.doc.mutations,drawn);
  t.mock.timers.setTime(at+31*60000);await page.minute();
  assert.equal(page.text('valuation-label'),'이전 모의 평가액');
});

test('examples, rejected records and blocked storage never appear as my record',()=>{
  const from=text=>()=>memory({[storageKey]:text});
  assert.equal(readSharedFile(()=>memory()),null);
  assert.equal(readSharedFile(from(JSON.stringify(demoInput()))),null);
  assert.equal(readSharedFile(()=>{throw Error('blocked');}),null);
  assert.equal(forgetSharedFile(()=>{throw Error('blocked');}),false);
  assert.deepEqual(readSharedFile(from('{broken')),{parsed:null});
  assert.deepEqual(readSharedFile(from(JSON.stringify({...record(),market:'US'}))),{parsed:null});
  const oversized=record();oversized.rows[0]={...oversized.rows[0],currentBps:12000,targetBps:12000};oversized.comparison.initialWeights['005930']=12000;
  assert.deepEqual(readSharedFile(from(JSON.stringify(oversized))),{parsed:null});
  assert.ok(readSharedFile(from(JSON.stringify(record()))).parsed.state.comparison);
});

test('an unchanged minute neither redraws the screen nor asks the server again; a hung status check ends',async t=>{
  const page=await desk(t);
  assert.equal(page.calls.length,1);
  assert.ok(page.calls[0][1].signal instanceof AbortSignal);
  const drawn=page.doc.mutations;
  await page.minute();await page.minute();
  assert.equal(page.doc.mutations,drawn);
  assert.equal(page.calls.length,1);
});

test('a failed status check says so and is retried',async t=>{
  let ok=false;
  const page=await desk(t,{status:async()=>({ok,json:async()=>({mode:'setup',market:'KRX'})})});
  assert.equal(page.text('mode'),'연결 오류');
  ok=true;await page.minute();
  assert.equal(page.text('mode'),'기록 없음');
});

test('a slow desk stays quiet at first, then explains, then offers a reload without giving up',async()=>{
  const timers=[],mode={textContent:'연결 확인'},error={hidden:true};
  const doc={getElementById:id=>({mode,'desk-runtime-error':error})[id]??null},win={localStorage:memory()};
  let finish;
  const runtime=createDeskRuntime(doc,win,()=>new Promise(resolve=>{finish=resolve;}),
    {later:(fn,ms)=>timers.push([fn,ms,true]),cancel:id=>{timers[id-1][2]=false;}});
  const pending=runtime('overview');await settle();
  assert.equal(mode.textContent,'');
  timers[0][0]();assert.equal(mode.textContent,'불러오는 중');assert.equal(error.hidden,true);
  timers[1][0]();assert.equal(error.hidden,false);
  assert.equal(runtime('guide'),null);assert.equal(error.hidden,true);
  runtime('portfolio');assert.equal(error.hidden,false);
  finish();assert.equal(await pending,true);
  assert.equal(error.hidden,true);
  assert.deepEqual(timers.map(timer=>timer[2]),[false,false]);
});

test('a guide that failed to load is fetched again on the next visit',async()=>{
  const {startDeskNavigation}=await import('../public/navigation.js');
  const status={textContent:''},panels=['overview','guide'].map(name=>({dataset:{deskView:name},hidden:false,
    querySelector:selector=>selector==='#guide-state'?status:{focus(){}}}));
  const links=['overview','guide'].map(name=>({dataset:{deskRoute:name},textContent:name,setAttribute(){},removeAttribute(){},hasAttribute:()=>false,closest(){return this;}}));
  const events={},doc={title:'desk',querySelectorAll:s=>s==='[data-desk-view]'?panels:s==='.desk-nav a[data-desk-route]'?links:[],
    getElementById:()=>null,addEventListener(type,fn){events[type]=fn;}};
  const win={location:{href:'https://market-desk.test/?view=overview'},scrollTo(){},addEventListener(){},
    history:{state:null,pushState(state,_,url){this.replaceState(state,_,url);},replaceState(state,_,url){this.state=state;win.location.href=url.href;}}};
  let loads=0;
  startDeskNavigation(doc,win,async()=>{if(++loads===1)throw Error('offline');});
  const go=async i=>{events.click({button:0,target:links[i],preventDefault(){}});await settle();};
  await go(1);assert.equal(loads,1);assert.match(status.textContent,/불러오지 못했습니다/);
  await go(0);await go(1);assert.equal(loads,2);
  await go(0);await go(1);assert.equal(loads,2);
});

// 글자색을 바꾸면 가장 밝은 카드 위 작은 글씨도 WCAG AA(4.5:1)를 지키는지 함께 본다.
test('muted, up and down text keep AA contrast on every dark surface',async()=>{
  const css=await read('ds.css'),color=name=>css.match(new RegExp('--ds-'+name+':(#[0-9a-f]{6})'))[1];
  const light=hex=>[1,3,5].map(i=>parseInt(hex.slice(i,i+2),16)/255).map(v=>v<=.03928?v/12.92:((v+.055)/1.055)**2.4)
    .reduce((sum,v,i)=>sum+v*[.2126,.7152,.0722][i],0);
  for(const text of ['text','text-2','muted','accent','up','down','warn'])for(const surface of ['bg','surface','surface-2','surface-3']){
    const [hi,lo]=[light(color(text)),light(color(surface))].sort((a,b)=>b-a);
    assert.ok((hi+.05)/(lo+.05)>=4.5,text+' on '+surface);
  }
});

test('legacy desk follows shared device changes in another tab but leaves a local picked file alone',async t=>{
  const page=await desk(t,{local:memory({[storageKey]:JSON.stringify(record())})});
  const storage=key=>page.win.events.storage.forEach(fn=>fn({key,storageArea:page.local}));
  assert.equal(page.at('performance').dataset.empty,'false');assert.equal(page.text('mode'),'터미널 기록');
  const updated=record();updated.rows=updated.rows.map(r=>({...r,name:'새 가상 '+r.name}));
  page.local.map.set(storageKey,JSON.stringify(updated));storage(storageKey);
  assert.match(page.text('holdings'),/새 가상 삼성전자/);
  page.local.map.delete(storageKey);storage(storageKey);
  assert.equal(page.at('performance').dataset.empty,'true');
  assert.equal(page.at('portfolio').dataset.empty,'true');assert.equal(page.at('latest-decision').dataset.empty,'true');
  await page.minute();assert.equal(page.at('performance').dataset.empty,'true');
  page.local.map.set(storageKey,JSON.stringify(record()));storage(storageKey);
  assert.equal(page.text('mode'),'터미널 기록');
  await page.choose(updated);assert.match(page.text('desktop-file-scope'),/새로고침하거나 닫으면/);
  page.local.map.clear();storage(null);assert.match(page.text('holdings'),/새 가상 삼성전자/);
  assert.equal(page.at('performance').dataset.empty,'false');
});
