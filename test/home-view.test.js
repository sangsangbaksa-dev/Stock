import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {dayLabel,periodText,prefKey,readPrefs,startHome} from '../public/home.js';
import {demoInput,pct,readSiteFile,save,signedWon,won} from '../public/site-data.js';
import {dayChange,holdingRows,periodReturn} from '../public/site-risk.js';

const html=await readFile(new URL('../public/home.html',import.meta.url),'utf8');
const css=await readFile(new URL('../public/home.css',import.meta.url),'utf8');
const now=Date.parse('2026-12-24T03:00:00Z');
const memory=(init={})=>{const m=new Map(Object.entries(init));return {getItem:k=>m.get(k)??null,setItem:(k,v)=>m.set(k,String(v)),removeItem:k=>m.delete(k)};};

class Node{
  constructor(tag){Object.assign(this,{tag,children:[],dataset:{},attrs:{},on:{},hidden:false,style:{setProperty(k,v){this[k]=v;}}});}
  set textContent(v){this.children=[String(v)];}
  get textContent(){return this.children.map(c=>typeof c==='string'?c:c.textContent).join('');}
  append(...n){this.children.push(...n.map(x=>x instanceof Node?x:String(x)));}
  replaceChildren(...n){this.children=[];this.append(...n);}
  setAttribute(k,v){this.attrs[k]=String(v);}
  getAttribute(k){return this.attrs[k]??null;}
  removeAttribute(k){delete this.attrs[k];}
  addEventListener(k,f){(this.on[k]??=[]).push(f);}
  fire(k,e={}){for(const f of this.on[k]||[])f(e);}
  getContext(){return this.tag==='canvas'?{scale(){},beginPath(){},moveTo(){},lineTo(){},stroke(){},arc(){},fill(){},clearRect(){},drawImage(){}}:null;}
  find(cls){for(const c of this.children)if(c instanceof Node){if((c.className||'').split(' ').includes(cls))return c;const hit=c.find(cls);if(hit)return hit;}return null;}
}
// home.html에 실제로 있는 id와 data-* 단추만 만든다. 화면 코드가 없는 id를 찾으면 바로 실패한다.
function open({raw=null,local=memory(),reduce=false,at=now}={}){
  const ids=new Map([...html.matchAll(/<(\w+)[^>]*\sid="([^"]+)"/g)].map(m=>[m[2],new Node(m[1])]));
  const data=attr=>[...html.matchAll(new RegExp(`<\\w+[^>]*\\sdata-${attr}="([^"]*)"`,'g'))].map(m=>{const n=new Node('x');n.dataset[attr]=m[1];return n;});
  const groups={days:data('days'),sort:data('sort'),col:data('col')};
  const doc=Object.assign(new Node('document'),{body:new Node('body'),createElement:t=>new Node(t),getElementById:id=>ids.get(id)??null,
    querySelectorAll:q=>groups[q.match(/^\[data-(\w+)\]$/)[1]]});
  const session=memory();if(raw)save(session,raw);
  const timers=new Map(),images=[],observers=[];let id=0;
  const win=Object.assign(new Node('window'),{location:{href:'https://desk.test/'},sessionStorage:session,localStorage:local,
    matchMedia:()=>({matches:reduce,addEventListener(){}}),Image:class{constructor(){images.push(this);}},
    setInterval:(f,ms)=>{timers.set(++id,ms);return id;},clearInterval:i=>timers.delete(i),
    IntersectionObserver:class{constructor(f){this.f=f;}observe(n){this.node=n;observers.push(this);}},getSelection:()=>''});
  const real={document:globalThis.document,window:globalThis.window,now:Date.now};globalThis.document=doc;globalThis.window=win;Date.now=()=>at;
  try{startHome(doc,win);}finally{Date.now=real.now;}
  const close=()=>{globalThis.document=real.document;globalThis.window=real.window;};
  return {doc,win,groups,timers,images,observers,local,close,$:i=>ids.get(i),text:i=>ids.get(i).textContent,
    press:(g,v)=>groups[g].find(n=>n.dataset[g]===v).fire('click')};
}

test('hero numbers match their titles: open profit is labeled as open profit and adds up with the realized part',t=>{
  const view=readSiteFile(demoInput(now),{now}),p=open();t.after(p.close);
  assert.match(html,/<dt>보유 중인 종목 손익<\/dt><dd id="k-split">/);
  assert.equal(p.text('k-split'),signedWon(view.unrealized));
  assert.equal(p.text('k-split-sub'),`팔아서 확정 ${signedWon(view.realized)} · 더하면 ${signedWon(view.pnl)}`);
  assert.ok(Math.abs(view.unrealized+view.realized-view.pnl)<1);
  assert.equal(p.text('k-equity-sub'),`주식 ${won(view.equity-view.cash)} + 현금 ${won(view.cash)}`);
  assert.equal(p.text('k-cost'),signedWon(-view.costs.total));assert.match(p.text('k-cost'),/^−/);
  assert.equal(p.text('h-limit'),'마지막 평가 기준 · 한도 4개를 모두 지켰어요');assert.equal(p.$('h-status').dataset.state,'ok');
  assert.equal(p.text('k-dd'),pct(-view.drawdown));assert.match(p.text('k-dd-sub'),/고점 대비 −\d|가장 높은 평가액/);
});

test('the day line names its date and base day, and says 오늘 only on the same Korean date',t=>{
  const view=readSiteFile(demoInput(now),{now}),day=dayChange(view),p=open();t.after(p.close);
  assert.equal(day.day,'2026-12-23');
  assert.equal(p.text('h-day-label'),'12. 23.(수) 하루');
  assert.equal(p.text('h-day'),`${signedWon(day.pnl)} (${pct(day.pct)})`);
  assert.equal(p.text('h-day-note'),'12. 22.(화) 마감 평가 대비 · 15:30까지');
  assert.equal(dayLabel('2027-01-04'),'1. 4.(월)');
  const same=open({raw:demoInput(now),at:Date.parse('2026-12-23T07:00:00Z')});t.after(same.close);
  assert.equal(same.text('h-day-label'),'오늘 하루');
});

test('period buttons show that period return, and the choice survives a reload',t=>{
  const view=readSiteFile(demoInput(now),{now}),p=open();
  assert.match(p.text('h-period'),/^전체 18거래일/);assert.ok(p.text('h-period').includes(pct(view.returnPct)));
  p.press('days','5');
  const five=periodReturn(view,5);
  assert.equal(p.text('h-period'),`최근 5거래일${signedWon(five.pnl)} (${pct(five.pct)})단순 보유 ${pct(five.baselinePct)} · ${dayLabel(five.fromDay)} 마지막 평가 대비`);
  assert.ok(p.$('h-equity-chart').getAttribute('aria-label').includes(pct(five.pct)));
  p.press('sort','pl');p.close();
  const again=open({local:p.local});t.after(again.close);
  assert.match(again.text('h-period'),/^최근 5거래일/);
  assert.deepEqual(again.groups.days.map(b=>b.getAttribute('aria-pressed')),['true','false','false']);
  assert.deepEqual(again.groups.sort.map(b=>b.getAttribute('aria-pressed')),['false','true','false']);
  assert.deepEqual(again.$('h-rows').children.map(r=>r.dataset.symbol),holdingRows(view,'pl').map(r=>r.h.symbol));
  assert.equal(again.groups.col.find(c=>c.dataset.col==='pl').getAttribute('aria-sort'),'descending');
  assert.equal(again.groups.col.find(c=>c.dataset.col==='weight').getAttribute('aria-sort'),null);
  assert.match(periodText({sessions:3,whole:true,short:true,pnl:0,pct:0,baselinePct:null}).head,/아직 3거래일/);
});

test('stored view choices are checked and hold no account data; blocked storage still opens the page',t=>{
  const fallback={days:0,sort:'weight',still:false};
  for(const bad of ['{broken','null','{"days":7,"sort":"constructor","still":"yes"}','[]'])assert.deepEqual(readPrefs(memory({[prefKey]:bad})),fallback);
  assert.deepEqual(readPrefs(null),fallback);
  const thrower={getItem(){throw Error('blocked');},setItem(){throw Error('blocked');},removeItem(){}};
  const p=open({local:thrower});t.after(p.close);p.press('days','10');
  assert.match(p.text('h-period'),/^최근 10거래일/);
  const q=open();t.after(q.close);q.press('sort','day');
  assert.deepEqual(Object.keys(JSON.parse(q.local.getItem(prefKey))).sort(),['days','sort','still']);
});

test('each holding row carries day change, labels for the phone card, and a link to the detail page',t=>{
  const view=readSiteFile(demoInput(now),{now}),p=open();t.after(p.close);
  const rows=p.$('h-rows').children,list=holdingRows(view);
  const heads=[...html.match(/<thead[^>]*>(.*?)<\/thead>/s)[1].matchAll(/<th /g)].length;
  assert.equal(rows.length,view.holdings.length);
  rows.forEach((tr,i)=>{
    const {h,day}=list[i];
    assert.equal(tr.children.length,heads,'same number of cells as the header');
    assert.equal(tr.find('c-day').textContent,pct(day.pct)+signedWon(day.pnl));
    for(const [cls,label] of [['c-day','하루'],['c-value','평가액'],['c-weight','비중']])assert.equal(tr.find(cls).dataset.label,label);
    assert.equal(tr.find('h-name').href,'/detail.html?code='+h.symbol);
  });
  const row=rows[0],go=e=>row.fire('click',{target:{closest:()=>null},...e});
  p.win.getSelection=()=>'000660';go({});assert.equal(p.win.location.href,'https://desk.test/','selecting text does not navigate');
  p.win.getSelection=()=>'';go({ctrlKey:true});assert.equal(p.win.location.href,'https://desk.test/');
  go({});assert.match(p.win.location.href,/^\/detail\.html\?code=/);
});

test('cost burden is given in percent with bp beside it, and no float dust or hyphen minus reaches the screen',t=>{
  const view=readSiteFile(demoInput(now),{now}),p=open();t.after(p.close);
  const cell=p.$('h-risk').children.find(d=>d.children[0].textContent==='비용 부담');
  const share=view.costs.total/view.capital;
  assert.equal(cell.children[1].textContent,(share*100).toFixed(2)+'%');
  assert.ok(cell.children[2].textContent.includes(Math.round(share*1e4)+'bp'));
  for(const id of ['h-total','h-day','h-period','k-split','k-split-sub','k-cost','k-dd','k-dd-sub','h-risk','h-rows','h-ticker'])
    assert.doesNotMatch(p.text(id),/-\d|\d\.\d{6}|NaN|undefined|null|Infinity/,id);
});

test('a file without a shared valuation shows blanks instead of numbers',t=>{
  const checked='2026-12-04T00:30:00.000Z',symbol='005930';
  const raw={version:1,market:'KRX',state:'complete',checkedAt:checked,rows:[{symbol,name:'삼성전자',route:'skip',currentBps:800,quoteAt:checked,reason:'유지',invalidate:'근거 변경'}],
    comparison:{symbols:[symbol],initialWeights:{[symbol]:800},initialKrw:50000000,feeBps:8,slippageBps:15,sellTaxBps:{[symbol]:15},participationBps:100,
      frames:[{at:'2026-12-04T00:00:00.000Z',quotes:{[symbol]:{open:13000,close:13100,openVolume:0,halted:true,corporateAction:false}}}]}};
  assert.equal(readSiteFile(raw,{now}).valued,false);
  const p=open({raw});t.after(p.close);
  for(const id of ['h-total','h-day','k-split','k-dd','k-equity'])assert.equal(p.text(id),'—',id);
  assert.equal(p.text('h-period'),'기간 수익 —');assert.equal(p.text('h-day-note'),'평가 기록 없음');
  assert.equal(p.$('h-risk-alert').hidden,true);
  assert.equal(p.$('h-status').dataset.state,'unknown');assert.doesNotMatch(p.text('h-limit'),/모두/);
});

test('loading a file whose worst drop is unknown clears the falling color the example left behind',t=>{
  const p=open();t.after(p.close);assert.equal(p.$('k-dd').dataset.tone,'down');
  const raw=demoInput(now);delete raw.demo;delete raw.comparison;save(p.win.sessionStorage,raw);p.win.fire('storage');
  assert.equal(p.text('k-dd'),'—');assert.equal(p.$('k-dd').dataset.tone,'flat');
});

test('a file without a paper account leaves costs and limits blank instead of passing them at zero',t=>{
  const raw=demoInput(now);delete raw.demo;delete raw.comparison;
  assert.equal(readSiteFile(raw,{now}).capital,null);
  const p=open({raw});t.after(p.close);
  for(const id of ['h-total','k-equity','k-cash','k-cost','k-split'])assert.equal(p.text(id),'—',id);
  assert.doesNotMatch(p.text('k-cost-sub'),/\d/);
  assert.equal(p.$('h-status').dataset.state,'unknown');
  assert.doesNotMatch(p.text('h-limit'),/지키는/);assert.match(p.text('h-limit'),/확인 못 한 한도 4개/);
  assert.doesNotMatch(p.text('h-risk'),/보유 없음|NaN/);
});

test('three losing days in a row bring up the pause notice from the shared circuit rule',t=>{
  const raw=demoInput(now),c=raw.comparison;
  // 마지막 3거래일을 매일 1%씩 낮춘 가공 기록
  c.frames.forEach((f,i)=>{const d=Math.floor(i/13)-14;if(d>0)for(const q of Object.values(f.quotes)){q.open=Math.round(q.open*(1-.02*d)/1000)*1000;q.close=q.open;}});
  const p=open({raw});t.after(p.close);
  assert.equal(p.$('h-risk-alert').hidden,false);
  assert.match(p.text('h-risk-alert'),/^쉬어 가기 · .*연속 하락/);assert.doesNotMatch(p.text('h-risk-alert'),/-\d/);
});

test('the ticker can be stopped, stops out of view or in a hidden tab, and its loop has two equal halves',t=>{
  const p=open(),band=p.$('h-ticker-bar'),items=p.$('h-ticker').children;t.after(p.close);
  assert.equal(band.dataset.paused,'false');
  assert.ok(items.length>=24&&items.length%2===0);
  assert.deepEqual(items.slice(0,items.length/2).map(n=>n.textContent),items.slice(items.length/2).map(n=>n.textContent));
  assert.equal(items.filter(n=>!n.dataset.copy).length,5,'reduced motion keeps one set');
  p.$('h-ticker-stop').fire('click');
  assert.equal(band.dataset.paused,'true');assert.equal(p.text('h-ticker-stop'),'흐르기');
  assert.equal(readPrefs(p.local).still,true);
  p.$('h-ticker-stop').fire('click');assert.equal(band.dataset.paused,'false');
  p.observers.find(o=>o.node===band).f([{isIntersecting:false}]);assert.equal(band.dataset.paused,'true');
  p.observers.find(o=>o.node===band).f([{isIntersecting:true}]);
  p.doc.hidden=true;p.doc.fire('visibilitychange');assert.equal(band.dataset.paused,'true');
  // 단추가 읽기 제외 구역 안에 들어가지 않고, 간격은 칸 안쪽에 있어 이음매가 어긋나지 않는다.
  assert.match(html,/<div class="h-ticker" id="h-ticker-bar">/);
  assert.doesNotMatch(css.match(/\.h-ticker-run\{[^}]*\}/)[0],/gap/);
  assert.match(css,/prefers-reduced-motion:reduce\)\{\.h-ticker-run\{animation:none\}/);
});

test('the engine picture wakes twice a second only while visible, and never with reduced motion',t=>{
  const p=open(),img=p.images[0],eye=p.observers.find(o=>o.node===p.$('h-engine'));t.after(p.close);
  assert.equal(p.timers.size,0,'nothing runs before the picture loads');
  img.naturalWidth=1440;img.onload();assert.equal(p.timers.size,1);assert.ok([...p.timers.values()][0]>=400);
  eye.f([{isIntersecting:false}]);assert.equal(p.timers.size,0);
  eye.f([{isIntersecting:true}]);assert.equal(p.timers.size,1);
  p.doc.hidden=true;p.doc.fire('visibilitychange');assert.equal(p.timers.size,0);
  const q=open({reduce:true});t.after(q.close);q.images[0].naturalWidth=1440;q.images[0].onload();assert.equal(q.timers.size,0);
});

test('the phone layout keeps name, profit, day change, value and weight, and sends the rest to the detail page',()=>{
  assert.equal([...css.matchAll(/\{/g)].length,[...css.matchAll(/\}/g)].length,'balanced braces');
  const phone=css.slice(css.lastIndexOf('@media (max-width:720px)'));
  assert.match(phone,/\.h-holdings \.h-table td\{display:none/);
  for(const cls of ['c-pl','c-day','c-value','c-weight'])assert.match(phone,new RegExp(`\\.h-holdings \\.h-table (?:tbody )?td\\.${cls}\\{display:(?:block|flex)`),cls);
  for(const cls of ['c-units','c-avg','c-mark'])assert.doesNotMatch(phone.split('/* 721~900px')[0],new RegExp('td\\.'+cls),cls);
  assert.match(phone,/content:attr\(data-label\)/);
  assert.match(html,/수량·평단·체결 기록까지 볼 수 있어요/);
  assert.match(phone,/\.h-range button\{min-height:44px\}/);
});
test('자산 추이 눈금은 원금이 작거나 커도 서로 다른 글자로 보인다',async()=>{
  const {manwon}=await import('../public/home.js');
  const {niceTicks}=await import('../public/site-chart.js');
  for(const capital of [1e6,3e6,1e7,5e7,1e8,3e8]){
    const labels=niceTicks(capital*.995,capital*1.02,4).map(manwon);
    assert.equal(new Set(labels).size,labels.length,capital+': '+labels.join(' '));
  }
  assert.equal(manwon(5e7),'5,000만');assert.equal(manwon(1015000),'101.5만');assert.equal(manwon(3.025e8),'3.025억');assert.equal(manwon(NaN),'—');
});

function intrabarFixture(){
 const symbol='900001',checkedAt='2026-12-04T01:00:00.000Z',quote={open:10000,close:10000,openVolume:100000,halted:false,corporateAction:false};
 return {version:1,market:'KRX',state:'complete',checkedAt,rows:[{symbol,name:'가상 A',route:'skip',currentBps:3000,quoteAt:checkedAt,reason:'유지',invalidate:'근거 변경'}],
  comparison:{symbols:[symbol],initialWeights:{[symbol]:3000},initialKrw:1000000,feeBps:0,slippageBps:0,sellTaxBps:{[symbol]:0},participationBps:100,
   frames:['00:00','00:30'].map(t=>({at:'2026-12-04T'+t+':00.000Z',quotes:{[symbol]:quote}})),
   intrabar:{source:'synthetic',intervalMinutes:15,samples:[{at:'2026-12-04T00:15:00.000Z',close:{[symbol]:5000}},{at:'2026-12-04T00:45:00.000Z',close:{[symbol]:10000}}]}}};
}
test('modern home labels closing-bar drawdown and shows separate observed intrabar evidence',t=>{
 const raw=intrabarFixture(),view=readSiteFile(raw,{now}),p=open({raw});t.after(p.close);
 assert.equal(view.drawdown,0);assert.ok(Math.abs(view.intrabarDrawdown-.15)<1e-10);assert.equal(view.intrabarEvidence.status,'observed');
 assert.match(html,/최대 낙폭 · 30분봉 종가 기준/);assert.equal(p.text('k-dd'),pct(0));assert.match(p.text('k-dd-intrabar'),/장중 공통 관측 낙폭 −15\.00% · 15분 표본/);
 const incomplete=structuredClone(raw);incomplete.comparison.intrabar.samples.pop();const other=readSiteFile(incomplete,{now});assert.equal(other.intrabarDrawdown,null);assert.equal(other.intrabarEvidence.status,'incomplete');
 save(p.win.sessionStorage,incomplete);p.win.fire('storage');assert.equal(p.text('k-dd-intrabar'),'장중 공통 관측 미확인');assert.equal(p.text('k-dd'),pct(0));
});
const driver=process.env.MARKET_DESK_PLAYWRIGHT_MODULE;
test('actual home mobile and desktop show intrabar drop without presenting it as continuous worst',{skip:!driver,timeout:45000},async t=>{
 const {chromium}=await import(driver),b=await chromium.launch({executablePath:process.env.MARKET_DESK_CHROMIUM});t.after(()=>b.close());
 for(const width of [320,1280]){
  const p=await b.newPage({viewport:{width,height:800},isMobile:width===320,hasTouch:width===320});const errors=[];p.on('pageerror',e=>errors.push(e.message));
  try{
   await p.route('**/*',async r=>{const u=new URL(r.request().url());if(u.origin!=='https://stock.test')return r.abort();const name=u.pathname==='/'?'home.html':u.pathname.slice(1);if(!/^[a-z0-9-]+\.(html|css|js)$/.test(name))return r.fulfill({status:404,body:''});const body=await readFile(new URL('../public/'+name,import.meta.url)).catch(()=>null);return body?r.fulfill({contentType:({html:'text/html',css:'text/css',js:'text/javascript'})[name.split('.').at(-1)],body}):r.fulfill({status:404,body:''});});
   await p.clock.setFixedTime(new Date(now));await p.goto('https://stock.test/home.html');
   const raw=intrabarFixture();await p.locator('#site-file').setInputFiles({name:'synthetic.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(raw))});await p.locator('#k-dd-intrabar').filter({hasText:'15.00%'}).waitFor();
   assert.match(await p.locator('#k-dd-intrabar').innerText(),/장중 공통 관측 낙폭 −15\.00% · 15분 표본/);assert.equal(await p.locator('#k-dd').innerText(),pct(0));assert.match(await p.locator('#k-dd').locator('..').locator('dt').innerText(),/30분봉 종가 기준/);
   assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
   raw.comparison.intrabar.samples.pop();await p.locator('#site-file').setInputFiles({name:'synthetic-gap.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(raw))});await p.locator('#k-dd-intrabar').filter({hasText:'미확인'}).waitFor();
   await p.locator('#site-file').setInputFiles({name:'synthetic-limit.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(exactWeightFixture()))});
   const position=p.locator('[data-symbol="900001"] .c-weight');await position.filter({hasText:'한도 밖'}).waitFor();assert.match(await position.innerText(),/30% 초과\(반올림 표시\)/);
   assert.equal(await position.locator('.h-bar').getAttribute('data-over'),'true');assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
   await p.locator('[data-symbol="900001"] a.h-name').click();await p.locator('#d-stats').filter({hasText:'한도 밖'}).waitFor();assert.match(await p.locator('#d-stats').innerText(),/30% 초과\(반올림 표시\) · 한도 밖/);
   assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));assert.deepEqual(errors,[]);
  }finally{await p.close();}
 }
});

function exactWeightFixture(close=99997000){
 const a='900001',b='900002',checkedAt='2026-12-24T00:30:00.000Z',q=c=>({open:100000000,close:c,openVolume:1000000,halted:false,corporateAction:false});
 return {version:1,market:'KRX',state:'complete',checkedAt,rows:[{symbol:a,name:'가상 A',sector:'업종 A',route:'skip',currentBps:3000,quoteAt:checkedAt,reason:'유지',invalidate:'근거 변경'},{symbol:b,name:'가상 B',sector:'업종 B',route:'skip',currentBps:1,quoteAt:checkedAt,reason:'유지',invalidate:'근거 변경'}],
  comparison:{symbols:[a,b],initialWeights:{[a]:3000,[b]:1},initialKrw:1e12,feeBps:0,slippageBps:0,sellTaxBps:{[a]:0,[b]:0},participationBps:100,frames:[{at:'2026-12-24T00:00:00.000Z',quotes:{[a]:q(100000000),[b]:q(close)}}]}};
}
test('holding row uses exact won limit just like risk summary, including rounding-hidden excess',async t=>{
 const {holdingWeightStatus}=await import('../public/site-risk.js'),view=readSiteFile(exactWeightFixture(),{now});
 const h=view.holdings.find(h=>h.symbol==='900001');assert.equal(h.value,300000000000);assert.equal(view.equity,999999997000);
 assert.equal(holdingWeightStatus(view,h).state,'over');assert.equal(holdingWeightStatus({valued:true,equity:1e12}, {weight:.300000000001,value:300000000001}).state,'over');assert.equal(holdingWeightStatus({valued:true,equity:1e12},{weight:.3,value:300000000000}).state,'ok');assert.equal(holdingWeightStatus({valued:true,equity:1e12,valuationGap:true},{weight:null,value:300000000001}).state,'unknown');
 const p=open({raw:exactWeightFixture()});t.after(p.close);
 const row=p.$('h-rows').children.find(r=>r.dataset.symbol==='900001'),weight=row.find('c-weight');assert.match(p.text('h-limit'),/가장 큰 종목 30% 초과/);
 assert.match(weight.textContent,/30% 초과\(반올림 표시\) · 한도 밖/);assert.equal(weight.find('h-bar').dataset.over,'true');
 const equal=open({raw:exactWeightFixture(100000000)});t.after(equal.close);const e=equal.$('h-rows').children.find(r=>r.dataset.symbol==='900001').find('c-weight');assert.equal(e.textContent,'30.0%');assert.equal(e.find('h-bar').dataset.over,undefined);
});

function futureValuationFixture(){
 const symbol='900001',checkedAt='2026-12-28T06:30:00.000Z',start=Date.parse('2026-12-28T00:00:00.000Z');
 return {version:1,market:'KRX',state:'complete',checkedAt,rows:[{symbol,name:'가상 A',sector:'가상',route:'skip',currentBps:800,quoteAt:checkedAt,reason:'유지',invalidate:'근거 변경'}],
 comparison:{symbols:[symbol],initialWeights:{[symbol]:800},initialKrw:1000000,feeBps:0,slippageBps:0,sellTaxBps:{[symbol]:0},participationBps:100,frames:Array.from({length:13},(_,i)=>({at:new Date(start+i*1800000).toISOString(),quotes:{[symbol]:{open:10000,close:10000+i*100+(i%2?100:0),openVolume:100000,halted:false,corporateAction:false}}}))}};
}
test('future replay does not leak holdings valuation into modern home or price series',t=>{
 const raw=futureValuationFixture(),view=readSiteFile(raw,{now});
 assert.equal(view.valued,false);assert.equal(view.fileFuture,true);assert.equal(view.equity,null);assert.equal(view.unrealized,null);
 assert.equal(view.holdings[0].mark,null);assert.equal(view.holdings[0].value,null);assert.equal(view.holdings[0].unrealized,null);assert.deepEqual(view.holdings[0].series,[]);assert.ok(view.holdings[0].fills.length);
 const p=open({raw});t.after(p.close);const row=p.$('h-rows').children[0];assert.equal(row.find('c-mark').textContent,'—');assert.equal(row.find('c-value').textContent,'—');assert.doesNotMatch(row.find('c-pl').textContent,/9,600|12\.00%/);assert.match(p.text('k-cash-sub'),/미래 시각/);
 const after=Date.parse('2026-12-28T06:31:00.000Z'),valid=readSiteFile(raw,{now:after});assert.equal(valid.valued,true);assert.equal(valid.fileFuture,false);assert.equal(valid.holdings[0].mark,11200);assert.equal(valid.holdings[0].value,89600);assert.equal(valid.unrealized,9600);
 const next=open({raw,at:after});t.after(next.close);assert.equal(next.$('h-rows').children[0].find('c-mark').textContent,'11,200원');
});
test('actual future file import hides holding value and forecast, then becomes valid at recorded time',{skip:!driver,timeout:45000},async t=>{
 const {chromium}=await import(driver),b=await chromium.launch({executablePath:process.env.MARKET_DESK_CHROMIUM});t.after(()=>b.close());
 const p=await b.newPage({viewport:{width:390,height:844},isMobile:true,hasTouch:true});const errors=[];p.on('pageerror',e=>errors.push(e.message));
 await p.route('**/*',async r=>{const u=new URL(r.request().url());if(u.origin!=='https://stock.test')return r.abort();const name=u.pathname==='/'?'home.html':u.pathname.slice(1);if(!/^[a-z0-9-]+\.(html|css|js)$/.test(name))return r.fulfill({status:404,body:''});const body=await readFile(new URL('../public/'+name,import.meta.url)).catch(()=>null);return body?r.fulfill({contentType:({html:'text/html',css:'text/css',js:'text/javascript'})[name.split('.').at(-1)],body}):r.fulfill({status:404,body:''});});
 await p.clock.setFixedTime(new Date(now));await p.goto('https://stock.test/home.html');
 await p.locator('#site-file').setInputFiles({name:'future.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(futureValuationFixture()))});
 const row=p.locator('[data-symbol="900001"]');await row.waitFor();assert.equal(await row.locator('.c-mark').innerText(),'—');assert.equal(await row.locator('.c-value').innerText(),'—');assert.doesNotMatch(await row.locator('.c-pl').innerText(),/9,600|12\.00%/);
 await row.locator('a.h-name').click();await p.locator('#d-stats').filter({hasText:'파일 원장 수량'}).waitFor();assert.equal(await p.locator('#d-mark').innerText(),'—');assert.ok(!(await p.locator('#d-key-band').isVisible()));assert.doesNotMatch(await p.locator('#d-stats').innerText(),/9,600원|11,200원|89,600원/);
 await p.clock.setFixedTime(new Date('2026-12-28T06:31:00.000Z'));await p.reload();await p.locator('#d-mark').filter({hasText:'11,200원'}).waitFor();await p.locator('#d-key-band').waitFor({state:'visible'});assert.ok(await p.locator('#d-key-band').isVisible());assert.match(await p.locator('#d-stats').innerText(),/89,600원/);assert.deepEqual(errors,[]);
});

test('home shows accumulated profit but not a daily return when the first trading close is missing',t=>{
 const symbol='005930',checkedAt='2026-12-22T06:30:00.000Z',frame=(at,close,open=10000)=>({at,quotes:{[symbol]:{open,close,openVolume:100000,halted:false,corporateAction:false}}});
 const raw={version:1,market:'KRX',state:'complete',checkedAt,rows:[{symbol,route:'skip',currentBps:3000,quoteAt:checkedAt}],comparison:{market:'KRX',symbols:[symbol],initialKrw:1000000,initialWeights:{[symbol]:3000},feeBps:0,slippageBps:0,sellTaxBps:{[symbol]:0},participationBps:100,frames:[frame('2026-12-21T00:00:00.000Z',null),frame('2026-12-22T06:00:00.000Z',15000,15000)]}};
 const p=open({raw,at:Date.parse('2026-12-22T07:00:00Z')});t.after(p.close);assert.equal(p.text('h-total'),'+150,000원');assert.equal(p.text('h-day'),'—');assert.match(p.text('h-day-note'),/직전 거래일 마감 평가 기록 없음/);assert.match(p.text('h-period'),/거래일 또는 마감 평가 누락/);assert.match(p.text('h-risk'),/직전 마감 평가 누락/);assert.doesNotMatch(p.$('h-rows').children[0].find('c-day').textContent,/150,000/);
});

test('open mobile result refreshes at evidence arrival and the 30 minute historical boundary without reload',{skip:!driver,timeout:45000},async t=>{
 const {chromium}=await import(driver),b=await chromium.launch({executablePath:process.env.MARKET_DESK_CHROMIUM});t.after(()=>b.close());
 const p=await b.newPage({viewport:{width:390,height:844},isMobile:true,hasTouch:true}),errors=[];p.on('pageerror',e=>errors.push(e.message));
 await p.route('**/*',async r=>{const u=new URL(r.request().url());if(u.origin!=='https://stock.test')return r.abort();const name=u.pathname==='/'?'home.html':u.pathname.slice(1);if(!/^[a-z0-9-]+\.(html|css|js)$/.test(name))return r.fulfill({status:404,body:''});const body=await readFile(new URL('../public/'+name,import.meta.url)).catch(()=>null);return body?r.fulfill({contentType:({html:'text/html',css:'text/css',js:'text/javascript'})[name.split('.').at(-1)],body}):r.fulfill({status:404,body:''});});
 const symbol='900001',checkedAt='2026-12-24T00:30:00.000Z';
 const raw={version:1,market:'KRX',state:'complete',checkedAt,rows:[{symbol,name:'가상 A',route:'skip',currentBps:800,quoteAt:checkedAt}],comparison:{market:'KRX',symbols:[symbol],initialWeights:{[symbol]:800},initialKrw:1000000,feeBps:0,slippageBps:0,sellTaxBps:{[symbol]:0},participationBps:100,frames:[{at:'2026-12-24T00:00:00.000Z',quotes:{[symbol]:{open:10000,close:11000,openVolume:100000,halted:false,corporateAction:false}}}]}};
 await p.clock.install({time:new Date('2026-12-24T00:29:00Z')});await p.goto('https://stock.test/home.html');
 await p.locator('#site-file').setInputFiles({name:'synthetic.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(raw))});
 await p.locator('#site-note').filter({hasText:'미래 시각'}).waitFor();assert.equal(await p.locator('#h-total').innerText(),'—');
 await p.clock.fastForward(120000);await p.locator('#h-total').filter({hasText:'+8,000원'}).waitFor();assert.doesNotMatch(await p.locator('#site-note').innerText(),/미래 시각|마지막 평가/);assert.match(await p.locator('#k-dd-sub').innerText(),/지금이 가장 높은 평가액/);
 await p.clock.fastForward(30*60000);await p.locator('#site-note').filter({hasText:'마지막 평가'}).waitFor();assert.match(await p.locator('#site-note').innerText(),/09:30 KST/);assert.match(await p.locator('#k-dd-sub').innerText(),/마지막 평가가 가장 높은 평가액/);assert.equal(await p.locator('#h-total').innerText(),'+8,000원');
 await p.clock.setSystemTime(new Date('2026-12-24T00:29:00Z'));await p.evaluate(()=>document.dispatchEvent(new Event('visibilitychange')));await p.locator('#site-note').filter({hasText:'미래 시각'}).waitFor();assert.equal(await p.locator('#h-total').innerText(),'—');assert.deepEqual(errors,[]);
});

test('actual phone removes forecasts at the first elapsed projected mark, without reimporting the record',{skip:!driver,timeout:45000},async t=>{
 const {chromium}=await import(driver),b=await chromium.launch({executablePath:process.env.MARKET_DESK_CHROMIUM});t.after(()=>b.close());
 const p=await b.newPage({viewport:{width:390,height:844}}),errors=[];p.on('pageerror',e=>errors.push(e.message));
 await p.route('**/*',async r=>{const u=new URL(r.request().url());if(u.origin!=='https://stock.test')return r.abort();const name=u.pathname==='/'?'home.html':u.pathname.slice(1);if(!/^[a-z0-9-]+\.(html|css|js)$/.test(name))return r.fulfill({status:404,body:''});const body=await readFile(new URL('../public/'+name,import.meta.url)).catch(()=>null);return body?r.fulfill({contentType:({html:'text/html',css:'text/css',js:'text/javascript'})[name.split('.').at(-1)],body}):r.fulfill({status:404,body:''});});
 const raw=futureValuationFixture(),fresh=Date.parse('2026-12-28T06:31:00Z'),first=Date.parse('2026-12-29T00:30:00Z');
 await p.clock.install({time:new Date(fresh)});await p.goto('https://stock.test/home.html');
 await p.locator('#site-file').setInputFiles({name:'forecast.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(raw))});
 await p.locator('#h-key-band').waitFor({state:'visible'});
 await p.locator('[data-symbol="900001"] a.h-name').click();await p.locator('#d-key-band').waitFor({state:'visible'});
 await p.clock.fastForward(first-fresh+1000);
 await p.locator('#d-key-band').waitFor({state:'hidden'});assert.doesNotMatch(await p.locator('#d-stats').innerText(),/향후 13봉/);assert.match(await p.locator('#d-stats').innerText(),/현재 이후의 확인 가능한 예측 구간 없음/);
 await p.goto('https://stock.test/home.html');await p.locator('#h-rows').waitFor();assert.equal(await p.locator('#h-key-band').isVisible(),false);assert.match(await p.locator('#h-limit').innerText(),/마지막 평가 기준/);
 await p.clock.setSystemTime(new Date('2026-12-30T07:00:00Z'));await p.reload();await p.locator('#h-rows').waitFor();assert.equal(await p.locator('#h-key-band').isVisible(),false);assert.deepEqual(errors,[]);
});
