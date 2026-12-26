import {isKrxSession} from '../public/krx-sessions.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {demoInput,readSiteFile,save} from '../public/site-data.js';
import {dailyCloses,recordGap,startDetail,unsettledNote} from '../public/detail.js';

const now=Date.parse('2026-12-24T02:00:00Z'); // 11:00 KST, 장중

// ── 가짜 DOM ────────────────────────────────────────────────
function fakeDom(){
  const ids=new Map(),docEvents={};
  class Node{
    constructor(tag){this.tag=tag;this.children=[];this.dataset={};this.attrs={};this.events={};this._text='';this.hidden=false;
      this.style={setProperty(){}};this.clientWidth=340;this.clientHeight=200;this.offsetWidth=100;this.offsetLeft=0;this.scrollLeft=0;}
    get textContent(){return this._text+this.children.map(c=>typeof c==='string'?c:c.textContent).join('');}
    set textContent(v){this.children=[];this._text=String(v);}
    append(...n){this.children.push(...n);}
    replaceChildren(...n){this.children=[];this._text='';this.append(...n);}
    all(){return this.children.flatMap(c=>c instanceof Node?[c,...c.all()]:[]);}
    setAttribute(k,v){this.attrs[k]=String(v);}
    getAttribute(k){return this.attrs[k]??null;}
    removeAttribute(k){delete this.attrs[k];}
    addEventListener(t,f){(this.events[t]??=[]).push(f);}
    fire(t,e={}){for(const f of this.events[t]||[])f({target:this,preventDefault(){},...e});}
    querySelector(){return null;}
    getBoundingClientRect(){return {left:0,top:0};}
    focus(){}
    click(){this.fire('click');}
    getContext(){return this.ctx??=context();}
  }
  function context(){
    const o={texts:[],sets:0,measureText:s=>({width:s.length*6.6}),createLinearGradient:()=>({addColorStop(){}})};
    o.fillText=s=>o.texts.push(s);o.clearRect=()=>{o.texts.length=0;o.sets++;};
    return new Proxy(o,{get:(p,k)=>k in p?p[k]:()=>{},set:(p,k,v)=>{p[k]=v;return true;}});
  }
  const byId=id=>{if(!ids.has(id)){const n=new Node('div');n.id=id;ids.set(id,n);}return ids.get(id);};
  byId('d-daily').setAttribute('aria-label','종가 일봉 흐름');byId('d-market').hidden=true;
  const document={title:'',hidden:false,body:new Node('body'),getElementById:byId,createElement:t=>new Node(t),
    querySelectorAll:()=>[],addEventListener:(t,f)=>{(docEvents[t]??=[]).push(f);}};
  return {document,byId,docEvents};
}
const flush=async()=>{for(let i=0;i<12;i++)await new Promise(r=>setImmediate(r));};
const weekdays=n=>{const out=[];for(let d=Date.parse('2026-12-24');out.length<n;d-=86400000)if(isKrxSession(new Date(d).toISOString().slice(0,10)))out.unshift(new Date(d).toISOString().slice(0,10));return out;};
const quoteBody=(code,price=70000,extra={})=>({state:'ok',source:'한국투자증권',fetchedAt:new Date(Date.now()).toISOString(),session:'open',missing:[],
  quotes:{[code]:{price,change:-1200,rate:Math.round(-1200/(price+1200)*10000)/100,prevClose:price+1200,open:71000,high:71500,low:69800,volume:1234567}},...extra});
const chartBody=(code,extra={})=>({state:'ok',source:'한국투자증권',fetchedAt:new Date(Date.now()).toISOString(),session:'open',code,
  days:weekdays(100).map((day,i)=>({day,open:1,high:1,low:1,close:60000+i*100,volume:1})),...extra});
const codeOf=url=>url.match(/=(\w+)$/)[1];
const normal=url=>url.includes('chart=')?chartBody(codeOf(url)):quoteBody(codeOf(url));

async function open(t,{answer=normal,raw=null,search='?code=005930'}={}){
  t.mock.timers.enable({apis:['setTimeout','Date'],now});
  const calls=[],page={answer},before={document:globalThis.document,window:globalThis.window};
  t.mock.method(globalThis,'fetch',async url=>{calls.push(url);const body=await page.answer(url);
    if(body===null)throw Error('끊김');return {ok:true,json:async()=>body};});
  const dom=fakeDom(),store=new Map(),events={};
  const go=(_,__,u)=>{win.location.href=String(u);};
  const win={location:{href:'https://desk.test/detail.html'+search},devicePixelRatio:1,history:{pushState:go,replaceState:go},
    sessionStorage:{getItem:k=>store.get(k)??null,setItem:(k,v)=>store.set(k,v),removeItem:k=>store.delete(k)},
    addEventListener:(k,f)=>{(events[k]??=[]).push(f);}};
  if(raw)save(win.sessionStorage,raw);
  Object.assign(globalThis,{document:dom.document,window:win});t.after(()=>Object.assign(globalThis,before));
  startDetail(dom.document,win);
  const tick=async ms=>{t.mock.timers.tick(ms);await flush();};
  await tick(1);
  return Object.assign(page,dom,{win,calls,tick,text:id=>dom.byId(id).textContent,shown:()=>!dom.byId('d-market').hidden,
    fireDoc:k=>{for(const f of dom.docEvents[k]||[])f({});},fireWin:k=>{for(const f of events[k]||[])f({});},
    code:()=>new URL(win.location.href).searchParams.get('code')});
}
const myRecord=()=>{const raw=demoInput(now);delete raw.demo;return raw;};

test('a loaded record shows the quote, its time and how far it is from the recorded price, and leaves the record alone',async t=>{
  const raw=myRecord(),h=readSiteFile(raw,{now}).holdings.find(x=>x.symbol==='005930');
  const p=await open(t,{raw});
  assert.equal(p.shown(),true);
  assert.deepEqual(p.calls,['/api/market?codes=005930','/api/market?chart=005930']);
  assert.equal(p.text('d-market-price'),'70,000원');
  assert.equal(p.text('d-market-change'),'전일 대비 −1,200원 (−1.69%)');
  assert.equal(p.byId('d-market-change').dataset.tone,'down');
  assert.match(p.text('d-quote'),/시가71,000원고가71,500원저가69,800원거래량1,234,567주/);
  const gap=recordGap(70000,h.mark);
  assert.match(gap.text,/^기록보다 [+−]\d+\.\d%$/);
  assert.ok(p.text('d-quote').includes(gap.text)&&p.text('d-quote').includes('기록 '+h.mark.toLocaleString('ko-KR')+'원'));
  assert.equal(p.text('d-market-source'),'한국투자증권 · 12/24 11:00 조회 · 장중, 실시간은 아니에요');
  assert.equal(p.text('d-mark'),h.mark.toLocaleString('ko-KR')+'원','기록 속 가격은 시세로 덮지 않는다');
  assert.doesNotMatch(p.text('d-stats'),/70,000/);
});

test('the daily chart is close-based, sums itself up in words and says an intraday last point is not final',async t=>{
  const p=await open(t);
  assert.equal(p.byId('d-daily-box').hidden,false);
  assert.equal(p.text('d-daily-count'),'최근 100거래일');
  assert.match(p.text('d-daily-sum'),/^종가와 마지막 잠정값 · 처음 60,000\(.+마지막 69,900\(12\. 24\.\), 최고 69,900.+최저 60,000/);
  assert.equal(p.text('d-daily-open'),'마지막 점(12.24)은 11:00에 받은 값이라 확정 종가가 아니에요.');
  assert.match(p.byId('d-daily').attrs['aria-label'],/^종가 일봉 흐름\. 처음 60,000/);
  const points=dailyCloses(chartBody('005930')),data=x=>({fetchedAt:'2026-12-24T07:00:00Z',session:x});
  assert.equal(unsettledNote(data('after'),points),'');
  assert.equal(unsettledNote({...data('open'),fetchedAt:'2026-12-28T01:00:00Z'},points),'','마지막 점이 오늘이 아니면 확정된 값이다');
  assert.notEqual(unsettledNote(data('unknown'),points),'');
});

test('a contradictory same-day after label cannot finalize a preliminary close or stop polling',async t=>{
 const p=await open(t,{answer:url=>({...normal(url),session:'after'})});
 assert.match(p.text('d-market-source'),/장 상태 미확인/);
 assert.doesNotMatch(p.text('d-market-source'),/정규장이 끝난 뒤/);
 assert.match(p.text('d-daily-sum'),/마지막 잠정값/);assert.match(p.text('d-daily-open'),/확정 종가가 아니에요/);
 const x={...chartBody('005930'),session:'after'};
 assert.equal(dailyCloses(x,'005930').at(-1).t,new Date(Date.parse(x.fetchedAt)).toISOString());
 const before=p.calls.length;await p.tick(60000);assert.equal(p.calls.length,before+1);
 const valid={...x,fetchedAt:'2026-12-24T07:00:00Z'};
 assert.equal(dailyCloses(valid,'005930',Date.parse(valid.fetchedAt)).at(-1).t,'2026-12-24T06:30:00.000Z');
 const early={...x,fetchedAt:'2026-12-23T23:30:00Z',session:'before'};
 assert.equal(dailyCloses(early,'005930',Date.parse(early.fetchedAt)).at(-1).t,'2026-12-23T06:30:00.000Z');
});

test('the example record says it is unrelated to the real quote and skips the comparison',async t=>{
  const p=await open(t);
  assert.equal(p.shown(),true);
  assert.match(p.text('d-market-note'),/예시 기록의 가격과는 상관없는 실제 시세/);
  assert.doesNotMatch(p.text('d-quote'),/기록/);
});

test('no server, no key, an error, or an unknown code keeps the page as it was',async t=>{
  const cases={
    '끊김':()=>null,'키 없음':()=>({state:'off',reason:'keys'}),'오류':()=>({state:'error',reason:'provider',session:'open'}),
    '없는 종목':url=>quoteBody(codeOf(url),1,{quotes:{},missing:[codeOf(url)]}),'0원 응답':url=>quoteBody(codeOf(url),0),
  };
  for(const [name,answer] of Object.entries(cases))await t.test(name,async t=>{
    const p=await open(t,{answer});
    assert.equal(p.shown(),false);
    assert.deepEqual(p.calls,['/api/market?codes=005930'],'시세가 없으면 일봉은 부르지 않는다');
    assert.equal(p.text('d-name'),'삼성전자');assert.match(p.text('d-mark'),/^[\d,]+원$/);
  });
});

test('without a key the page asks once and then stays quiet for every symbol',async t=>{
  const p=await open(t,{answer:()=>({state:'off',reason:'keys'})});
  p.byId('d-next').click();await p.tick(1000);p.byId('d-next').click();await p.tick(120000);
  assert.equal(p.calls.length,1);
});

test('a failed chart hides only the chart; quotes before the open show a dash instead of 0 won',async t=>{
  const p=await open(t,{answer:url=>{if(url.includes('chart='))return {state:'error',reason:'limit'};
    const b=quoteBody(codeOf(url));Object.assign(b.quotes[codeOf(url)],{open:0,high:0,low:0,volume:0});return {...b,session:'before'};}});
  assert.equal(p.shown(),true);assert.equal(p.byId('d-daily-box').hidden,true);
  assert.match(p.text('d-quote'),/시가—고가—저가—거래량0주/);
});

test('mashing next waits 400ms and asks only for the symbol it stopped on',async t=>{
  const p=await open(t);p.calls.length=0;
  for(let i=0;i<3;i++){p.byId('d-next').click();await p.tick(150);}
  const code=p.code();
  assert.equal(p.calls.length,0);
  assert.equal(p.text('d-market-price'),'—','다른 종목 값을 새 이름 아래에 남기지 않는다');
  assert.match(p.text('d-market-source'),/받는 중/);
  await p.tick(400);
  assert.deepEqual(p.calls,['/api/market?codes='+code,'/api/market?chart='+code]);
  assert.equal(p.text('d-market-price'),'70,000원');
});

test('a late answer for the previous symbol never covers the new one',async t=>{
  const p=await open(t);
  const waiting=[];
  p.answer=url=>new Promise(done=>waiting.push({url,done}));
  p.byId('d-next').click();await p.tick(400);const first=p.code();
  p.byId('d-next').click();await p.tick(400);const second=p.code();
  assert.deepEqual(waiting.map(w=>codeOf(w.url)),[first,second]);
  p.answer=normal;
  waiting[1].done(quoteBody(second,222000));await flush();
  assert.equal(p.text('d-market-price'),'222,000원');
  waiting[0].done(quoteBody(first,111000));await flush();
  assert.equal(p.text('d-market-price'),'222,000원');
  assert.equal(p.code(),second);
  // 늦게 온 답도 담아 두었다가 돌아가면 다시 부르지 않고 쓴다.
  p.calls.length=0;p.byId('d-prev').click();await p.tick(500);
  assert.equal(p.text('d-market-price'),'111,000원');assert.deepEqual(p.calls,[]);
});

test('the same symbol is asked again only after 60 seconds, only in market hours and only while visible',async t=>{
  const p=await open(t);p.calls.length=0;
  p.byId('d-next').click();await p.tick(100);p.byId('d-prev').click();await p.tick(1000);
  assert.deepEqual(p.calls,[],'60초 안에 돌아온 종목은 다시 부르지 않는다');
  const drawn=p.byId('d-daily').ctx.sets;
  await p.tick(59000);
  assert.deepEqual(p.calls,['/api/market?codes=005930'],'일봉은 10분에 한 번만');
  assert.equal(p.byId('d-daily').ctx.sets,drawn,'값이 그대로면 그래프를 다시 그리지 않는다');
  p.document.hidden=true;p.fireDoc('visibilitychange');await p.tick(300000);
  assert.equal(p.calls.length,1);
  p.document.hidden=false;p.fireDoc('visibilitychange');await p.tick(1);
  assert.equal(p.calls.length,2);
  p.fireWin('pagehide');await p.tick(120000);assert.equal(p.calls.length,2);
  // 장이 끝나면 일봉을 한 번 더 받아 확정 표시로 바꾸고 멈춘다.
  p.answer=url=>({...normal(url),session:'after'});
  t.mock.timers.setTime(Date.parse('2026-12-24T06:31:00Z'));
  p.fireWin('pageshow');await p.tick(1);
  assert.deepEqual(p.calls.slice(2),['/api/market?codes=005930','/api/market?chart=005930']);
  assert.equal(p.byId('d-daily-open').hidden,true);
  await p.tick(600000);assert.equal(p.calls.length,4);
});

test('a page opened before the market asks again right after 09:00 and then every minute',async t=>{
  const early=url=>({...normal(url),session:'before'}),p=await open(t,{answer:early});
  t.mock.timers.setTime(Date.parse('2026-12-27T23:20:00Z')); // 12/28(월) 08:20 KST
  p.fireWin('pageshow');p.byId('d-next').click();await p.tick(400);p.calls.length=0;
  const code=p.code();
  await p.tick(39*60000);assert.deepEqual(p.calls,[]);
  p.answer=normal;await p.tick(65000);
  assert.deepEqual(p.calls,['/api/market?codes='+code,'/api/market?chart='+code]);assert.match(p.text('d-market-source'),/장중/);
  await p.tick(60000);assert.equal(p.calls.length,3);
});

test('a refresh that fails hides the section and it comes back with the next good answer',async t=>{
  const p=await open(t);
  p.answer=()=>null;await p.tick(60000);assert.equal(p.shown(),false);
  p.answer=normal;await p.tick(60000);assert.equal(p.shown(),true);
});

test('daily rows are checked, sorted and capped; the gap wording handles tiny and missing values',()=>{
  const row=(day,close)=>({day,close});
  assert.deepEqual(dailyCloses({state:'ok',days:[row('2026-12-23',2),row('2026-12-22',1),row('x',3),row('2026-12-21',0),row('2026-12-20','9'),null]}).map(p=>p.v),[1,2]);
  assert.equal(dailyCloses({state:'ok',days:weekdays(130).map(d=>row(d,1))}).length,100);
  assert.deepEqual(dailyCloses({state:'error',days:[row('2026-12-23',2)]}),[]);assert.deepEqual(dailyCloses(null),[]);
  assert.equal(recordGap(101.2,100).text,'기록보다 +1.2%');assert.equal(recordGap(98.8,100).text,'기록보다 −1.2%');
  assert.equal(recordGap(100,100).text,'기록과 같아요');assert.equal(recordGap(100.01,100).text,'기록과 0.1% 안쪽 차이');
  assert.equal(recordGap(100,null),null);assert.equal(recordGap(null,100),null);
});

test('markup: hidden until data arrives, no advice wording, and two columns on a phone',async()=>{
  const read=f=>readFile(new URL('../public/'+f,import.meta.url),'utf8');
  const [html,css]=await Promise.all(['detail.html','detail.css'].map(read));
  const section=html.match(/<section class="h-card d-market"[\s\S]*?<\/section>/)[0];
  assert.match(section,/^<section[^>]* hidden>/);
  assert.doesNotMatch(section,/실시간|추천|매수|매도/);
  assert.match(css.slice(css.indexOf('@media (max-width:720px)')),/\.d-quote\{grid-auto-flow:row;grid-template-columns:repeat\(2,minmax\(0,1fr\)\)\}/);
});

test('a stale no-key response for a previous symbol cannot stop a newer successful quote or future selections',async t=>{
  const p=await open(t),waiting=[];
  p.answer=url=>new Promise(done=>waiting.push({url,done}));
  p.byId('d-next').click();await p.tick(400);const previous=p.code();
  p.byId('d-next').click();await p.tick(400);const current=p.code();
  assert.deepEqual(waiting.map(w=>codeOf(w.url)),[previous,current]);
  p.answer=normal;waiting[1].done(quoteBody(current,222000));await flush();
  waiting[0].done({state:'off',reason:'keys'});await flush();
  assert.equal(p.text('d-market-price'),'222,000원');
  p.calls.length=0;p.byId('d-next').click();const next=p.code();assert.notEqual(next,current);await p.tick(400);
  assert.ok(p.calls.includes('/api/market?codes='+next),'지난 종목의 실패가 새 종목 조회를 막았습니다');
  assert.equal(p.text('d-market-price'),'70,000원');
});

test('daily chart refuses another ticker, impossible dates, future days and conflicting closes',async t=>{
  const valid={state:'ok',code:'005930',fetchedAt:'2026-12-24T03:00:00Z',days:[
    {day:'2026-12-21',close:10},{day:'2026-12-22',close:20},{day:'2026-12-22',close:25},
    {day:'2026-02-30',close:50},{day:'2026-12-25',close:60},{day:'2026-12-23',close:30}]};
  assert.deepEqual(dailyCloses({...valid,code:'000660'},'005930'),[]);
  assert.deepEqual(dailyCloses(valid,'005930').map(p=>p.v),[10,30]);
  const p=await open(t,{answer:url=>url.includes('chart=')?chartBody('000660'):normal(url)});
  assert.equal(p.shown(),true,'valid quote is still available');assert.equal(p.byId('d-daily-box').hidden,true,'do not show another ticker history');
});

test('a malformed quote timestamp hides the quote and malformed history timestamp hides only the chart',async t=>{
  const badTime='2026-02-30T03:00:00Z';
  await t.test('quote',async t=>{
    const a=await open(t,{answer:url=>quoteBody(codeOf(url),70000,{fetchedAt:badTime})});
    assert.equal(a.shown(),false);assert.deepEqual(a.calls,['/api/market?codes=005930']);
  });
  await t.test('history',async t=>{
    const b=await open(t,{answer:url=>url.includes('chart=')?chartBody(codeOf(url),{fetchedAt:badTime}):normal(url)});
    assert.equal(b.shown(),true);assert.equal(b.byId('d-daily-box').hidden,true);
  });
});

test('detail daily series excludes KRX holidays and weekends while retaining valid and current provisional dates',()=>{
 const data={state:'ok',session:'after',code:'900001',fetchedAt:'2026-12-28T07:00:00Z',days:[
   {day:'2026-12-24',close:10000},{day:'2026-12-25',close:11000},{day:'2026-12-26',close:12000},{day:'2026-12-28',close:13000},{day:'2026-12-29',close:14000}]};
 assert.deepEqual(dailyCloses(data,'900001',Date.parse('2026-12-28T07:01:00Z')).map(x=>x.v),[10000,13000]);
});

test('future quote and daily response stay unverified without replacing prior valid data',async t=>{
 const future='2026-12-28T01:00:00.000Z';
 await t.test('first future quote then normal',async t=>{
   const p=await open(t,{answer:url=>quoteBody(codeOf(url),70000,{fetchedAt:future,session:'closed'})});
   assert.ok(p.shown());assert.equal(p.text('d-market-price'),'—');assert.match(p.text('d-market-source'),/현재보다 뒤/);assert.deepEqual(p.calls,['/api/market?codes=005930']);
   p.answer=normal;await p.tick(60000);assert.equal(p.text('d-market-price'),'70,000원');assert.doesNotMatch(p.text('d-market-source'),/현재보다 뒤/);
 });
 await t.test('prior quote held and future chart rejected',async t=>{
   const p=await open(t);
   const normalPrice=p.text('d-market-price');p.answer=url=>quoteBody(codeOf(url),90000,{fetchedAt:future,session:'closed'});
   await p.tick(60000);assert.equal(p.text('d-market-price'),normalPrice);assert.match(p.text('d-market-source'),/현재보다 뒤.*앞서 받은 값/);
   const before=p.calls.length;p.answer=normal;await p.tick(60000);assert.ok(p.calls.length>before);assert.doesNotMatch(p.text('d-market-source'),/현재보다 뒤/);
 });
 await t.test('future chart rejected with otherwise valid quote',async t=>{
   const q=await open(t,{answer:url=>url.includes('chart=')?chartBody(codeOf(url),{fetchedAt:future,days:[{day:'2026-12-24',close:10000},{day:'2026-12-28',close:20000}]}):normal(url)});
   assert.equal(q.text('d-market-price'),'70,000원');assert.ok(q.byId('d-daily-box').hidden);assert.match(q.text('d-market-source'),/일봉 조회 시각이 현재보다 뒤/);
 });
});

test('actual mobile detail marks a contradictory 11:00 daily value provisional and keeps polling',{skip:!process.env.MARKET_DESK_PLAYWRIGHT_MODULE,timeout:30000},async t=>{
 const {chromium}=await import(process.env.MARKET_DESK_PLAYWRIGHT_MODULE),browser=await chromium.launch({headless:true,...(process.env.MARKET_DESK_CHROMIUM?{executablePath:process.env.MARKET_DESK_CHROMIUM}:{})});t.after(()=>browser.close());
 const context=await browser.newContext({viewport:{width:390,height:844},reducedMotion:'reduce'});t.after(()=>context.close());
 const page=await context.newPage(),issues=[],calls=[];page.on('pageerror',e=>issues.push(e.message));
 let fetched='2026-12-24T02:00:00Z';
 await context.route('**/*',async route=>{
   const u=new URL(route.request().url());if(u.origin!=='https://desk.test')return route.abort();
   if(u.pathname==='/api/market'){calls.push(u.search);
     const code=u.searchParams.get('codes')??u.searchParams.get('chart');
     const body=u.searchParams.has('chart')?{state:'ok',code,session:'after',fetchedAt:fetched,days:[{day:'2026-12-23',close:10000},{day:'2026-12-24',close:10600}]}:
       {state:'ok',session:'after',fetchedAt:fetched,quotes:{[code]:{price:10600,change:600,rate:6,prevClose:10000}},missing:[]};
     return route.fulfill({json:body});
   }
   const f=u.pathname;if(!/^\/(?:assets\/)?[\w.-]+\.(html|css|js|svg|webp)$/.test(f))return route.abort();
   const data=await readFile(new URL('../public'+f,import.meta.url)).catch(()=>null);
   return data?route.fulfill({body:data,contentType:{html:'text/html',css:'text/css',js:'text/javascript',svg:'image/svg+xml',webp:'image/webp'}[f.split('.').at(-1)]}):route.fulfill({status:404});
 });
 await page.clock.install({time:new Date('2026-12-24T02:00:01Z')});await page.goto('https://desk.test/detail.html?code=005930');
 await page.getByText(/조회 시각과 장 상태가 달라 장 상태 미확인/).waitFor();assert.equal(await page.locator('#d-market-price').textContent(),'10,600원');
 await page.locator('#d-daily-open').waitFor({state:'visible'});assert.match(await page.locator('#d-daily-open').innerText(),/11:00.*확정 종가가 아니/);
 assert.match(await page.locator('#d-daily-sum').innerText(),/종가와 마지막 잠정값/);
 const count=calls.length;await page.clock.runFor(60000);await page.waitForFunction(()=>document.querySelector('#d-market-source').textContent.includes('미확인'));assert.ok(calls.length>count);
 fetched='2026-12-24T07:00:00Z';await page.clock.setSystemTime(new Date('2026-12-24T07:00:01Z'));await page.clock.runFor(60000);
 await page.getByText(/정규장이 끝난 뒤 값이에요/).waitFor();await page.locator('#d-daily-open').waitFor({state:'hidden'});assert.match(await page.locator('#d-daily-sum').innerText(),/종가 기준/);
 assert.deepEqual(issues,[]);
});

test('actual mobile detail recovers both quote and daily cache after device clock rollback',{skip:!process.env.MARKET_DESK_PLAYWRIGHT_MODULE,timeout:30000},async t=>{
 const {chromium}=await import(process.env.MARKET_DESK_PLAYWRIGHT_MODULE),browser=await chromium.launch({headless:true,...(process.env.MARKET_DESK_CHROMIUM?{executablePath:process.env.MARKET_DESK_CHROMIUM}:{})});t.after(()=>browser.close());
 const context=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true,reducedMotion:'reduce'});t.after(()=>context.close());
 const page=await context.newPage(),issues=[],calls=[];page.on('pageerror',e=>issues.push(e.message));
 let fetched='2026-12-24T02:00:00Z',price=12000;
 await context.route('**/*',async route=>{
  const u=new URL(route.request().url());if(u.origin!=='https://desk.test')return route.abort();
  if(u.pathname==='/api/market'){calls.push(u.search);const code=u.searchParams.get('codes')??u.searchParams.get('chart'),body=u.searchParams.has('chart')?{state:'ok',code,session:'open',fetchedAt:fetched,days:[{day:'2026-12-23',close:10000},{day:'2026-12-24',close:price}]}:{state:'ok',session:'open',fetchedAt:fetched,quotes:{[code]:{price,change:price-10000,rate:(price-10000)/100,prevClose:10000}},missing:[]};return route.fulfill({json:body});}
  const f=u.pathname;if(!/^\/(?:assets\/)?[\w.-]+\.(html|css|js|svg|webp)$/.test(f))return route.abort();const data=await readFile(new URL('../public'+f,import.meta.url)).catch(()=>null);return data?route.fulfill({body:data,contentType:{html:'text/html',css:'text/css',js:'text/javascript',svg:'image/svg+xml',webp:'image/webp'}[f.split('.').at(-1)]}):route.fulfill({status:404});
 });
 await page.clock.install({time:new Date('2026-12-24T02:00:01Z')});await page.goto('https://desk.test/detail.html?code=005930');
 await page.locator('#d-market-price').filter({hasText:'12,000원'}).waitFor();await page.locator('#d-daily-open').filter({hasText:'11:00'}).waitFor();
 fetched='2026-12-24T01:01:00Z';price=10500;await page.clock.setSystemTime(new Date('2026-12-24T01:00:01Z'));await page.clock.runFor(60000);
 await page.locator('#d-market-price').filter({hasText:'10,500원'}).waitFor();await page.locator('#d-daily-open').filter({hasText:'10:01'}).waitFor();
 assert.match(await page.locator('#d-daily-sum').innerText(),/10,500/);assert.equal(calls.filter(x=>x.includes('chart=')).length,2);
 fetched='2026-12-24T01:02:00Z';price=10600;await page.clock.runFor(60000);await page.locator('#d-market-price').filter({hasText:'10,600원'}).waitFor();
 fetched='2026-12-24T01:01:30Z';price=9999;await page.clock.runFor(60000);await page.locator('#d-market-source').filter({hasText:'이전 조회 시각'}).waitFor();
 assert.equal(await page.locator('#d-market-price').textContent(),'10,600원');assert.match(await page.locator('#d-market-source').innerText(),/10:02/);assert.deepEqual(issues,[]);
});
