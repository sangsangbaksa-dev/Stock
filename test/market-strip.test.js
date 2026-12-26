import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {indexRows,marketEveryMs,startMarketStrip} from '../public/home.js';
import {marketReason,marketTime} from '../public/market-live.js';

const read=f=>readFile(new URL('../public/'+f,import.meta.url),'utf8');
const [html,css,js]=await Promise.all(['home.html','home.css','home.js'].map(read));
const strip=html.match(/<section class="h-market"[\s\S]*?<\/section>/)[0];

class Node{
  constructor(tag){Object.assign(this,{tag,children:[],dataset:{},attrs:{},on:{},hidden:false});}
  set textContent(v){this.children=[String(v)];}
  get textContent(){return this.children.map(c=>typeof c==='string'?c:c.textContent).join('');}
  append(...n){this.children.push(...n.map(x=>x instanceof Node?x:String(x)));}
  replaceChildren(...n){this.children=[];this.append(...n);}
  setAttribute(k,v){this.attrs[k]=String(v);}
  addEventListener(k,f){(this.on[k]??=[]).push(f);}
  fire(k){for(const f of this.on[k]||[])f({});}
  get nodes(){return this.children.filter(c=>c instanceof Node);}
}
const flush=()=>new Promise(r=>setImmediate(r));
const at=iso=>Date.parse(iso);
const indices=[{code:'2001',name:'KOSPI200',price:580.1,change:0,rate:0,up:null,down:null,flat:null},
  {code:'0001',name:'<b>',price:4108.624,change:12.3,rate:0.3,up:512,down:1380,flat:40},
  {code:'1001',name:'코스닥',price:912.05,change:-4.5,rate:-0.49,up:600,down:900,flat:80}];
const ok=(more={})=>({state:'ok',source:'한국투자증권',fetchedAt:'2026-12-24T01:00:00Z',session:'open',indices,...more});

// home.html의 띠에 실제로 있는 id와 hidden만 쓴다. 시계와 타이머는 손으로 돌린다.
function open(t,replies,{state='visible',hold=false}={}){
  const ids=new Map([...strip.matchAll(/<(\w+)([^>]*)>/g)].map(m=>[m[2].match(/\sid="([^"]+)"/)?.[1],m]).filter(([id])=>id)
    .map(([id,m])=>[id,Object.assign(new Node(m[1]),{hidden:/\shidden\b/.test(m[2])})]));
  const doc=Object.assign(new Node('document'),{visibilityState:state,createElement:x=>new Node(x),getElementById:id=>ids.get(id)??null});
  const p={now:at('2026-12-24T01:00:00Z'),calls:0,flying:0,peak:0,timers:new Map(),doc,gates:[],$:id=>ids.get(id),text:id=>ids.get(id).textContent};
  let id=0;
  const win={setTimeout:(f,ms)=>{p.timers.set(++id,{f,at:p.now+ms});return id;},clearTimeout:i=>p.timers.delete(i)};
  const load=async()=>{
    const r=replies[Math.min(p.calls++,replies.length-1)];p.peak=Math.max(p.peak,++p.flying);
    if(hold)await new Promise(go=>p.gates.push(go));
    p.flying--;return r;
  };
  const real=globalThis.document;globalThis.document=doc;t.after(()=>{globalThis.document=real;});
  p.tick=async ms=>{p.now+=ms;for(const [i,x] of [...p.timers])if(x.at<=p.now){p.timers.delete(i);x.f();}await flush();};
  p.see=async v=>{doc.visibilityState=v;doc.fire('visibilitychange');await flush();};
  p.start=async()=>{startMarketStrip(doc,win,{load,clock:()=>p.now});await flush();return p;};
  return p;
}

test('three indices show price, change and rate with signs and tones, under the source and fetch time',async t=>{
  const p=await open(t,[ok()]).start(),items=p.$('h-market-list').nodes;
  assert.equal(p.$('h-market').hidden,false);assert.equal(p.$('h-market-list').hidden,false);
  assert.deepEqual(items.map(i=>i.textContent),['코스피 4,108.62 +12.30 +0.30% 상승 512 하락 1,380','코스닥 912.05 −4.50 −0.49% 상승 600 하락 900','코스피200 580.10 0.00 0.00%']);
  assert.deepEqual(items.map(i=>i.nodes.slice(2,4).map(n=>n.dataset.tone)),[['up','up'],['down','down'],['flat','flat']]);
  assert.equal(p.text('h-market-note'),'한국투자증권 · '+marketTime(ok()));
  assert.match(p.text('h-market-note'),/12\/24 10:00 조회 · 장중, 실시간은 아니에요$/);
});

test('no answer keeps the strip hidden; off and error give one quiet line without numbers',async t=>{
  const none=await open(t,[null]).start();
  assert.equal(none.$('h-market').hidden,true);assert.equal(none.timers.size,0);
  for(const reply of [{state:'off',reason:'keys',session:'open'},{state:'error',reason:'limit',session:'closed'}]){
    const p=await open(t,[reply]).start();
    assert.equal(p.$('h-market').hidden,false);assert.equal(p.$('h-market-list').hidden,true);
    assert.equal(p.text('h-market-note'),marketReason(reply));assert.equal(p.$('h-market-list').children.length,0);
    assert.equal(p.timers.size,0,'no polling without keys or outside the session');
  }
  const hollow=await open(t,[ok({indices:[]})]).start();
  assert.equal(hollow.text('h-market-note'),marketReason({state:'error'}));assert.equal(hollow.$('h-market-list').hidden,true);
});

test('partial shows only what arrived and says so; broken rows are dropped, not shown as zero',async t=>{
  const reply=ok({state:'partial',indices:[indices[1],{code:'1001',name:'코스닥',price:912,change:null,rate:null}]});
  const p=await open(t,[reply]).start();
  assert.equal(p.$('h-market-list').nodes.length,1);
  assert.equal(p.text('h-market-note'),'한국투자증권 · '+marketTime(reply)+' · 일부 시세를 받지 못했어요.');
  for(const bad of [null,{},{indices:'x'},{indices:[null,{code:'0001',price:0,change:0,rate:0},{code:'0001',price:'4108',change:1,rate:1}]}])assert.deepEqual(indexRows(bad),[]);
});

test('polls every 60 seconds only while the session is open and the tab is visible',async t=>{
  const p=await open(t,[ok(),ok(),ok(),ok({session:'after',fetchedAt:'2026-12-24T06:30:00Z'})]).start();
  assert.equal(marketEveryMs,60_000);assert.equal(p.calls,1);
  await p.tick(59_000);assert.equal(p.calls,1);await p.tick(1_000);assert.equal(p.calls,2);assert.equal(p.timers.size,1);
  await p.see('hidden');assert.equal(p.timers.size,0);await p.tick(30_000);assert.equal(p.calls,2);
  await p.see('visible');assert.equal(p.calls,2,'fetched 30 seconds ago');
  await p.tick(29_000);assert.equal(p.calls,2);await p.tick(1_000);assert.equal(p.calls,3,'keeps the original 60 second beat');
  await p.see('hidden');await p.tick(at('2026-12-24T06:31:00Z')-p.now);await p.see('visible');assert.equal(p.calls,4,'catches up at once');
  assert.equal(p.timers.size,0,'the session ended');await p.tick(600_000);assert.equal(p.calls,4);
  await p.see('hidden');await p.see('visible');assert.equal(p.calls,5,'coming back later still checks once');
});

test('a tab opened before the market fetches once right after 09:00 and then keeps the one-minute beat',async t=>{
  const early=ok({session:'before',fetchedAt:'2026-12-23T23:20:00Z'});
  const opened=ok({fetchedAt:'2026-12-24T00:00:00Z'});const p=open(t,[early,opened,opened,{...opened,session:'after',fetchedAt:'2026-12-24T00:02:00Z'},{...opened,session:'after',fetchedAt:'2026-12-24T06:30:00Z'}]);p.now=at('2026-12-23T23:20:00Z');await p.start(); // 08:20 KST
  assert.equal(p.calls,1);assert.equal(p.timers.size,1);
  await p.tick(39*60_000+59_000);assert.equal(p.calls,1,'08:59:59까지는 다시 받지 않는다');
  await p.tick(11_000);assert.equal(p.calls,2,'09:00 직후 한 번');assert.match(p.text('h-market-note'),/장중/);
  await p.tick(60_000);assert.equal(p.calls,3);await p.tick(60_000);assert.equal(p.calls,4);
  assert.equal(p.timers.size,1,'an after label at 09:02 cannot stop polling');assert.match(p.text('h-market-note'),/장 상태 미확인/);
  await p.tick(at('2026-12-24T06:31:00Z')-p.now);assert.equal(p.calls,5);assert.equal(p.timers.size,0,'the actual session ended');
});

test('before the market: a hidden tab holds no timer, a failed or early opening answer is retried each minute, and no key stays quiet',async t=>{
  const early=ok({session:'before',fetchedAt:'2026-12-23T23:59:40Z'}),opened=ok({fetchedAt:'2026-12-24T00:00:00Z'}),start=at('2026-12-23T23:59:40Z'); // 08:59:40 KST
  const p=open(t,[early,early,null,early,opened]);p.now=start;await p.start();
  await p.see('hidden');assert.equal(p.timers.size,0);await p.see('visible');assert.equal(p.calls,1);assert.equal(p.timers.size,1);
  await p.tick(30_000);assert.equal(p.calls,2,'기기 시계가 조금 빨라 아직 시작 전이라는 답');
  await p.tick(59_000);assert.equal(p.calls,2);await p.tick(1_000);assert.equal(p.calls,3,'끊김');
  await p.tick(60_000);assert.equal(p.calls,4);await p.tick(60_000);assert.equal(p.calls,5);assert.match(p.text('h-market-note'),/장중/);
  const slept=open(t,[early,opened]);slept.now=start;await slept.start();
  await slept.see('hidden');await slept.tick(3_600_000);await slept.see('visible');assert.equal(slept.calls,2,'탭으로 돌아오면 바로 받는다');
  const off=open(t,[{state:'off',reason:'keys',session:'before'}]);off.now=start;await off.start();assert.equal(off.timers.size,0);
});

test('a tab opened in the background waits, and requests never overlap',async t=>{
  const p=open(t,[ok()],{state:'hidden',hold:true});await p.start();assert.equal(p.calls,0);
  await p.see('visible');assert.equal(p.calls,1);
  p.now+=120_000;await p.see('hidden');await p.see('visible');await p.tick(120_000);
  assert.equal(p.calls,1);assert.equal(p.timers.size,0);
  p.gates.shift()();await flush();assert.equal(p.timers.size,1);
  await p.tick(0);assert.equal(p.calls,2,'the answer took over a minute, so the next one is due');assert.equal(p.peak,1);
});

test('a failed refresh keeps the numbers and the old fetch time, and tries again',async t=>{
  const next=ok({fetchedAt:'2026-12-24T01:03:00Z',indices:[{...indices[1],price:4200}]});
  const p=await open(t,[ok(),null,{state:'error',reason:'provider',session:'open',fetchedAt:'2026-12-24T01:02:00Z'},next]).start();
  const before=p.text('h-market-list'),line=p.text('h-market-note');
  for(let i=0;i<2;i++){
    await p.tick(60_000);assert.equal(p.text('h-market-list'),before);assert.equal(p.$('h-market-list').hidden,false);
    assert.equal(p.text('h-market-note'),line+' · 새로 받지 못해 앞서 받은 값이에요');
  }
  await p.tick(60_000);assert.match(p.text('h-market-list'),/^코스피 4,200\.00/);assert.match(p.text('h-market-note'),/10:03 조회 · 장중, 실시간은 아니에요$/);
});

test('the strip is silent markup before the first card, takes no space before data, and only asks for indices',()=>{
  assert.match(strip,/id="h-market"[^>]*\shidden>/);
  assert.doesNotMatch(strip,/role="status"|aria-live/);
  assert.ok(html.indexOf('id="h-market"')>html.indexOf('<main')&&html.indexOf('id="h-market"')<html.indexOf('class="h-hero"'));
  assert.match(css,/@media \(max-width:860px\)\{\s*\.h-market-list\{display:grid;grid-template-columns:repeat\(3,minmax\(0,1fr\)\)/);
  assert.match(js,/load=loadMarket/);assert.match(js,/await load\(\)/);
  assert.doesNotMatch(js,/quoteOf|codes:/);
});

test('market index strip excludes conflicting duplicate rows, impossible arithmetic and negative breadth counts',()=>{
  const base={code:'0001',name:'코스피',price:100,change:2,rate:2.04,up:10,down:12};
  assert.deepEqual(indexRows({indices:[base,base]}).map(r=>r.code),['0001']);
  assert.deepEqual(indexRows({indices:[base,{...base,price:200}]}),[]);
  assert.deepEqual(indexRows({indices:[{...base,rate:-2.04}]}),[]);
  const clean=indexRows({indices:[{...base,up:-1,down:12}]})[0];assert.equal(clean.up,null);
});

test('a malformed fetched-at value cannot replace a verified index or show a quote without its date',async t=>{
  const bad=ok({fetchedAt:'2026-02-30T01:00:00Z',indices:[{...indices[1],price:4200,change:12.3,rate:.29}]});
  const blank=await open(t,[bad]).start();assert.equal(blank.$('h-market-list').hidden,true);
  const p=await open(t,[ok(),bad]).start();const before=p.text('h-market-list');
  await p.tick(60_000);assert.equal(p.text('h-market-list'),before);assert.match(p.text('h-market-note'),/앞서 받은 값/);
});

test('future index response cannot overwrite a verified quote or change the refresh session',async t=>{
 const future=ok({fetchedAt:'2026-12-28T01:00:00Z',session:'closed',indices:[{...indices[1],price:4200,change:0,rate:0}]});
 const blank=await open(t,[future,ok({fetchedAt:'2026-12-24T01:01:00Z'})]).start();assert.equal(blank.$('h-market-list').hidden,true);assert.match(blank.text('h-market-note'),/현재보다 뒤/);assert.equal(blank.timers.size,1);
 await blank.tick(60000);assert.equal(blank.$('h-market-list').hidden,false);
 const p=await open(t,[ok(),future,ok({fetchedAt:'2026-12-24T01:02:00Z'})]).start(),before=p.text('h-market-list');
 await p.tick(60000);assert.equal(p.text('h-market-list'),before);assert.match(p.text('h-market-note'),/현재보다 뒤.*앞서 받은 값/);assert.equal(p.timers.size,1);
 await p.tick(60000);assert.doesNotMatch(p.text('h-market-note'),/현재보다 뒤/);
 assert.equal(marketTime(future,at('2026-12-24T01:00:00Z')),'');assert.match(marketReason(future,at('2026-12-24T01:00:00Z')),/현재보다 뒤/);
});
const driver=process.env.MARKET_DESK_PLAYWRIGHT_MODULE;
test('actual market pages reject future timestamps and retain only validated observations',{skip:!driver,timeout:45000},async t=>{
 const {chromium}=await import(driver),b=await chromium.launch({executablePath:process.env.MARKET_DESK_CHROMIUM});t.after(()=>b.close());
 const p=await b.newPage({viewport:{width:390,height:844},isMobile:true,hasTouch:true});const future='2026-12-28T01:00:00Z',current='2026-12-24T01:00:00Z';let indexFuture=true,quoteFuture=true;
 await p.clock.install({time:new Date(current)});
 await p.route('**/*',async route=>{
   const u=new URL(route.request().url());if(u.origin!=='https://stock.test')return route.abort();
   if(u.pathname==='/api/market'){
     if(u.searchParams.has('chart'))return route.fulfill({json:{state:'ok',source:'한국투자증권',fetchedAt:future,session:'open',code:u.searchParams.get('chart'),days:[{day:'2026-12-24',close:10000},{day:'2026-12-28',close:20000}]}});
     if(u.searchParams.has('codes')){const code=u.searchParams.get('codes');return route.fulfill({json:{state:'ok',source:'한국투자증권',fetchedAt:quoteFuture?future:current,session:'open',quotes:{[code]:{price:70000,change:0,rate:0,prevClose:70000}}}});}
     return route.fulfill({json:ok({fetchedAt:indexFuture?future:current})});
   }
   const name=u.pathname==='/'?'home.html':u.pathname.slice(1);if(!/^[a-z0-9-]+\.(html|css|js)$/.test(name))return route.fulfill({status:404,body:''});const body=await read(name).catch(()=>null);return body?route.fulfill({contentType:({html:'text/html',css:'text/css',js:'text/javascript'})[name.split('.').at(-1)],body}):route.fulfill({status:404,body:''});
 });
 await p.goto('https://stock.test/home.html');await p.locator('#h-market-note').filter({hasText:'현재보다 뒤'}).waitFor();assert.equal(await p.locator('#h-market-list').isVisible(),false);
 indexFuture=false;await p.clock.fastForward(61000);await p.locator('#h-market-list').filter({hasText:'코스피'}).waitFor();assert.doesNotMatch(await p.locator('#h-market-note').innerText(),/현재보다 뒤/);
 await p.goto('https://stock.test/detail.html?code=005930');await p.clock.fastForward(1000);await p.locator('#d-market-source').filter({hasText:'현재보다 뒤'}).waitFor();assert.equal(await p.locator('#d-market-price').innerText(),'—');
 quoteFuture=false;await p.clock.fastForward(61000);await p.locator('#d-market-price').filter({hasText:'70,000원'}).waitFor();await p.locator('#d-market-source').filter({hasText:'일봉 조회 시각이 현재보다 뒤'}).waitFor();assert.equal(await p.locator('#d-daily-box').isVisible(),false);
});

test('older or equal conflicting index evidence cannot replace a confirmed observation, exact repeat and newer evidence work',async t=>{
 const changed={...indices[1],price:1000,change:0,rate:0};
 const p=await open(t,[ok(),ok({fetchedAt:'2026-12-23T01:00:00Z',session:'closed',indices:[changed]}),ok({indices:[changed]}),ok(),ok({fetchedAt:'2026-12-24T01:04:00Z',indices:[changed]})]).start(),before=p.text('h-market-list');
 for(let i=0;i<2;i++){await p.tick(60000);assert.equal(p.text('h-market-list'),before);assert.match(p.text('h-market-note'),/이전 조회 시각.*앞서 받은 값/);assert.equal(p.timers.size,1);}
 await p.tick(60000);assert.equal(p.text('h-market-list'),before);assert.doesNotMatch(p.text('h-market-note'),/이전 조회 시각/);
 await p.tick(60000);assert.match(p.text('h-market-list'),/코스피 1,000.00/);
});
test('actual detail retains verified prices through older and equal conflicting responses',{skip:!driver,timeout:45000},async t=>{
 const {chromium}=await import(driver),b=await chromium.launch({executablePath:process.env.MARKET_DESK_CHROMIUM});t.after(()=>b.close());
 const p=await b.newPage({viewport:{width:390,height:844},isMobile:true,hasTouch:true}),current='2026-12-24T01:00:00Z';let n=0;
 await p.clock.install({time:new Date(current)});
 await p.route('**/*',async route=>{
   const u=new URL(route.request().url());if(u.origin!=='https://stock.test')return route.abort();
   if(u.pathname==='/api/market'){
     if(u.searchParams.has('chart'))return route.fulfill({json:{state:'ok',fetchedAt:current,session:'open',code:u.searchParams.get('chart'),days:[{day:'2026-12-23',close:68000},{day:'2026-12-24',close:70000}]}});
     const code=u.searchParams.get('codes'),i=n++,price=i===0||i===3?70000:i===4?72000:40000,fetchedAt=i===1?'2026-12-23T01:00:00Z':i===4?'2026-12-24T01:04:00Z':current;
     return route.fulfill({json:{state:'ok',fetchedAt,session:'open',quotes:{[code]:{price,change:0,rate:0,prevClose:price}}}});
   }
   const name=u.pathname==='/'?'home.html':u.pathname.slice(1);if(!/^[a-z0-9-]+\.(html|css|js)$/.test(name))return route.fulfill({status:404,body:''});const body=await read(name).catch(()=>null);return body?route.fulfill({contentType:({html:'text/html',css:'text/css',js:'text/javascript'})[name.split('.').at(-1)],body}):route.fulfill({status:404,body:''});
 });
 await p.goto('https://stock.test/detail.html?code=005930');await p.clock.fastForward(1000);await p.locator('#d-market-price').filter({hasText:'70,000원'}).waitFor();
 for(let i=0;i<2;i++){await p.clock.fastForward(61000);await p.locator('#d-market-source').filter({hasText:'이전 조회 시각'}).waitFor();assert.equal(await p.locator('#d-market-price').innerText(),'70,000원');}
 await p.clock.fastForward(61000);await p.waitForFunction(()=>!document.querySelector('#d-market-source').textContent.includes('이전 조회 시각'));assert.equal(await p.locator('#d-market-price').innerText(),'70,000원');
 await p.clock.fastForward(61000);await p.locator('#d-market-price').filter({hasText:'72,000원'}).waitFor();
});

test('home index rollback accepts the first current observation and still rejects truly older evidence',async t=>{
 const before=ok({fetchedAt:'2026-12-24T02:00:00Z',indices:[{...indices[1],price:4200,change:0,rate:0}]}),
 corrected=ok({fetchedAt:'2026-12-24T01:00:00Z',indices:[{...indices[1],price:4050,change:0,rate:0}]}),
 newer=ok({fetchedAt:'2026-12-24T01:01:00Z',indices:[{...indices[1],price:4060,change:0,rate:0}]});
 const p=open(t,[before,corrected,newer,corrected]);p.now=at('2026-12-24T02:00:01Z');await p.start();assert.match(p.text('h-market-list'),/4,200/);
 p.now=at('2026-12-24T01:00:01Z');await p.see('hidden');await p.see('visible');
 assert.equal(p.calls,2);assert.equal(p.$('h-market-list').hidden,false);assert.match(p.text('h-market-list'),/4,050/);assert.match(p.text('h-market-note'),/10:00/);
 await p.tick(60000);assert.match(p.text('h-market-list'),/4,060/);await p.tick(60000);assert.match(p.text('h-market-list'),/4,060/);assert.match(p.text('h-market-note'),/이전 조회 시각/);
});

test('actual mobile home index recovers on the first poll after wall-clock rollback',{skip:!driver,timeout:30000},async t=>{
 const {chromium}=await import(driver),b=await chromium.launch({executablePath:process.env.MARKET_DESK_CHROMIUM});t.after(()=>b.close());
 const p=await b.newPage({viewport:{width:390,height:844},isMobile:true,hasTouch:true}),errors=[];p.on('pageerror',e=>errors.push(e.message));let fetched='2026-12-24T02:00:00Z',price=4200;
 await p.clock.install({time:new Date('2026-12-24T02:00:01Z')});
 await p.route('**/*',async route=>{
   const u=new URL(route.request().url());if(u.origin!=='https://stock.test')return route.abort();
   if(u.pathname==='/api/market')return route.fulfill({json:ok({fetchedAt:fetched,indices:[{...indices[1],price,change:0,rate:0}]})});
   const name=u.pathname==='/'?'home.html':u.pathname.slice(1);if(!/^[a-z0-9-]+\.(html|css|js)$/.test(name))return route.fulfill({status:404,body:''});const body=await read(name).catch(()=>null);return body?route.fulfill({contentType:({html:'text/html',css:'text/css',js:'text/javascript'})[name.split('.').at(-1)],body}):route.fulfill({status:404,body:''});
 });
 await p.goto('https://stock.test/home.html');await p.locator('#h-market-list').filter({hasText:'4,200.00'}).waitFor();
 price=4050;fetched='2026-12-24T01:01:00Z';await p.clock.setSystemTime(new Date('2026-12-24T01:00:01Z'));await p.clock.runFor(60000);
 await p.locator('#h-market-list').filter({hasText:'4,050.00'}).waitFor();assert.match(await p.locator('#h-market-note').innerText(),/10:01/);
 price=4060;fetched='2026-12-24T01:02:00Z';await p.clock.runFor(60000);await p.locator('#h-market-list').filter({hasText:'4,060.00'}).waitFor();
 assert.deepEqual(errors,[]);
});
