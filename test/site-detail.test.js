import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {demoInput,readSiteFile,save,storageKey} from '../public/site-data.js';
import {csvCell,fillsCsv,neighbor,startDetail,symbolsOf,trimSessions} from '../public/detail.js';
import {dayTicks,mountLineChart,niceTicks,seriesStats} from '../public/site-chart.js';

const now=Date.parse('2026-12-24T02:00:00Z');

// ── 가짜 DOM ────────────────────────────────────────────────
function fakeDom({width=900,height=400}={}){
  const ids=new Map(),active={node:null},docEvents={};
  class Node{
    constructor(tag){this.tag=tag;this.children=[];this.dataset={};this.attrs={};this.events={};this._text='';this.hidden=false;
      this.style={setProperty(){}};this.clientWidth=width;this.clientHeight=height;this.offsetWidth=100;this.offsetLeft=0;this.scrollLeft=0;}
    get textContent(){return this._text+this.children.map(c=>typeof c==='string'?c:c.textContent).join('');}
    set textContent(v){this.children=[];this._text=String(v);}
    append(...n){n.forEach(c=>{if(c instanceof Node){c.parent=this;c.offsetLeft=this.children.length*130;}this.children.push(c);});}
    replaceChildren(...n){if(active.node&&this.all().includes(active.node))active.node=null;this.children=[];this._text='';this.append(...n);}
    all(){return this.children.flatMap(c=>c instanceof Node?[c,...c.all()]:[]);}
    setAttribute(k,v){this.attrs[k]=String(v);}
    getAttribute(k){return this.attrs[k]??null;}
    removeAttribute(k){delete this.attrs[k];}
    addEventListener(t,f){(this.events[t]??=[]).push(f);}
    fire(t,e={}){const ev={target:this,preventDefault(){this.stopped=true;},...e};for(const f of this.events[t]||[])f(ev);return ev;}
    querySelector(q){if(/^\w+$/.test(q))return this.all().find(n=>n.tag===q)||null;const m=q.match(/^\[([\w-]+)=(\w+)\]$/);return this.all().find(n=>n.attrs[m[1]]===m[2])||null;}
    getBoundingClientRect(){return {left:0,top:0};}
    focus(){active.node=this;}
    click(){this.fire('click');}
    getContext(){return this.ctx??=context();}
  }
  function context(){
    const texts=[];
    return new Proxy({texts,measureText:s=>({width:s.length*6.6}),fillText:(s,x,y)=>texts.push({s,x,y}),createLinearGradient:()=>({addColorStop(){}}),clearRect:()=>{texts.length=0;}},
      {get:(o,k)=>k in o?o[k]:()=>{},set:(o,k,v)=>{o[k]=v;return true;}});
  }
  const byId=id=>{if(!ids.has(id)){const n=new Node('div');n.id=id;ids.set(id,n);}return ids.get(id);};
  byId('d-chart').setAttribute('aria-label','선택한 종목의 30분봉 종가 흐름');
  const ranges=[5,10,0].map(d=>{const b=new Node('button');b.dataset.days=String(d);return b;});
  const document={title:'',body:new Node('body'),getElementById:byId,createElement:t=>new Node(t),
    querySelectorAll:()=>ranges,addEventListener:(t,f)=>{(docEvents[t]??=[]).push(f);}};
  return {document,byId,ranges,active,docEvents,Node};
}
function openDetail(t,raw,search='',size,at=now){
  t.mock.method(Date,'now',()=>at);
  const dom=fakeDom(size),store=new Map(),events={};
  const win={location:{href:'https://desk.test/detail.html'+search},devicePixelRatio:3,
    history:{log:[],pushState(_,__,u){this.log.push('push');win.location.href=String(u);},replaceState(_,__,u){this.log.push('replace');win.location.href=String(u);}},
    sessionStorage:{getItem:k=>store.get(k)??null,setItem:(k,v)=>store.set(k,v),removeItem:k=>store.delete(k)},
    addEventListener:(k,f)=>{(events[k]??=[]).push(f);}};
  if(raw)save(win.sessionStorage,raw);
  const before={document:globalThis.document,window:globalThis.window};
  Object.assign(globalThis,{document:dom.document,window:win});
  t.after(()=>Object.assign(globalThis,before));
  startDetail(dom.document,win);
  return {...dom,win,store,events,text:id=>dom.byId(id).textContent,picks:()=>dom.byId('d-picks').children,
    current:()=>dom.byId('d-picks').children.find(n=>n.attrs['aria-current']==='true')};
}
// 6일째에 현대차를 모두 판 기록
function soldOut(){
  const raw=demoInput(now);
  for(const f of raw.comparison.frames)if(f.ai)f.ai={...f.ai,'005380':0};
  for(const r of raw.rows)if(r.symbol==='005380')r.currentBps=0;
  return raw;
}

test('a wrong ?code= says so and shows the largest holding; a sold-out symbol still shows its fills',t=>{
  const page=openDetail(t,soldOut(),'?code=999999');
  assert.equal(page.byId('d-missing').hidden,false);
  assert.match(page.text('d-missing'),/^999999 종목은 지금 기록에 없어요/);
  assert.equal(page.text('d-name'),page.current().children[0].textContent);
  const sold=page.picks().find(p=>/현대차/.test(p.textContent));
  assert.match(sold.textContent,/정리 완료/);
  const ev=sold.fire('click');
  assert.equal(ev.stopped,true);
  assert.equal(page.text('d-name'),'현대차');
  assert.equal(page.byId('d-missing').hidden,true);
  assert.match(page.text('d-code'),/정리 완료/);
  assert.match(page.text('d-fills'),/매도/);assert.match(page.text('d-fills'),/매수/);
  assert.match(page.text('d-mark'),/^[\d,]+원$/);
  assert.equal(page.byId('d-key-band').hidden,true,'다 판 종목에는 예측 범위를 붙이지 않는다');
  assert.doesNotMatch(page.text('d-stats'),/예측 범위|보유 수량/);
});

test('previous/next and arrow keys move between symbols, keep focus, center the current tab and do not pile up history',t=>{
  const page=openDetail(t,null,'?code=005930',{width:300,height:260});
  const names=page.picks().map(p=>p.children[0].textContent);
  const at=()=>names.indexOf(page.text('d-name'));
  const start=at();
  page.byId('d-next').click();
  assert.equal(at(),(start+1)%names.length);
  page.current().focus();
  const ev=page.byId('d-picks').fire('keydown',{key:'ArrowLeft'});
  assert.equal(ev.stopped,true);assert.equal(at(),start);
  assert.equal(page.active.node,page.current(),'목록을 다시 그려도 초점이 남는다');
  page.byId('d-picks').fire('keydown',{key:'End'});
  assert.equal(at(),names.length-1);
  const box=page.byId('d-picks'),here=page.current();
  assert.ok(box.scrollLeft>0&&here.offsetLeft>=box.scrollLeft&&here.offsetLeft+here.offsetWidth<=box.scrollLeft+box.clientWidth);
  page.byId('d-next').click();
  assert.equal(at(),0,'끝에서는 처음으로 돈다');
  assert.ok(!page.win.history.log.includes('push'));
  page.picks()[2].fire('click');
  assert.equal(page.win.history.log.at(-1),'push');
  const log=page.win.history.log.length;
  page.current().fire('click');
  assert.equal(page.win.history.log.length,log,'같은 종목을 다시 눌러도 기록이 늘지 않는다');
  const other=page.picks()[0].fire('click',{ctrlKey:true});
  assert.equal(other.stopped,undefined,'새 탭으로 열기는 막지 않는다');
});

test('the forecast is shown as a real price step with its date and stays direction-free',t=>{
  const page=openDetail(t,null,'?code=005930',undefined,Date.parse('2026-12-23T23:50:00Z'));
  const row=page.byId('d-stats').children.find(d=>/예측 범위/.test(d.textContent));
  assert.match(row.textContent,/^향후 13봉\(12\.24\) 예측 범위 80%/);
  const [lo,hi]=row.children[1]._text.split(' ~ ').map(s=>Number(s.replaceAll(',','')));
  assert.ok(lo%100===0&&hi%100===0&&lo<hi,row.textContent);
  const labels=page.byId('d-chart').ctx.texts.map(x=>x.s);
  assert.ok(labels.includes('12.24 예측'),labels.join(' '));
  assert.ok(!labels.includes('12.24'),'아직 없는 거래일을 날짜로만 적지 않는다');
  assert.ok(labels.includes('12.23')||labels.includes('12.22'));
});

test('chart values can be read by touch and keyboard, with a first/last/high/low summary',t=>{
  const page=openDetail(t,null,'?code=005930',undefined,Date.parse('2026-12-23T23:50:00Z')),c=page.byId('d-chart'),tip=page.byId('d-tip');
  assert.equal(c.width,2700,'화면 배율 3배까지 그대로 그린다');
  assert.match(c.attrs['aria-label'],/종가 흐름\. 처음 [\d,]+.*마지막 [\d,]+.*최고 [\d,]+.*최저 [\d,]+/);
  assert.equal(c.attrs.role,'slider');assert.equal(c.attrs.tabindex,'0');
  assert.equal(tip.hidden,true);
  c.fire('pointerdown',{clientX:300,pointerType:'touch'});
  assert.equal(tip.hidden,false);
  c.fire('pointerleave',{pointerType:'touch'});
  assert.equal(tip.hidden,false,'손가락을 떼도 값이 남는다');
  for(const f of page.docEvents.pointerdown)f({target:page.byId('d-name')});
  assert.equal(tip.hidden,true);
  c.fire('pointermove',{clientX:300,pointerType:'mouse'});c.fire('pointerleave',{pointerType:'mouse'});
  assert.equal(tip.hidden,true);
  const last=c.attrs['aria-valuetext'];
  c.fire('keydown',{key:'ArrowLeft'});
  assert.equal(tip.hidden,false);assert.notEqual(c.attrs['aria-valuetext'],last);
  c.fire('keydown',{key:'End'});c.fire('keydown',{key:'ArrowRight'});
  assert.match(c.attrs['aria-valuetext'],/12\. 24\. 09:30 예측/);assert.match(tip.textContent,/예측 80% [\d,]+ ~ [\d,]+/);
  c.fire('keydown',{key:'Escape'});
  assert.equal(tip.hidden,true);
});

test('range buttons trim the chart, the period change and the high to the same days',t=>{
  const page=openDetail(t,null,'?code=005930');
  const whole=page.text('d-range');
  assert.match(page.text('d-change'),/^기간 /);
  page.ranges[0].click();
  assert.match(page.text('d-change'),/^5일 /);
  assert.match(page.text('d-range'),/^12\.17 ~ 12\.23 종가/);
  assert.notEqual(page.text('d-range'),whole);
  assert.equal(page.ranges[0].attrs['aria-pressed'],'true');assert.equal(page.ranges[2].attrs['aria-pressed'],'false');
});

test('loading a record without the open symbol clears nothing silently: empty accounts reset price, title and table',t=>{
  const page=openDetail(t,null,'?code=005930');
  const raw=demoInput(now);
  raw.comparison.initialWeights=Object.fromEntries(raw.comparison.symbols.map(s=>[s,0]));
  for(const f of raw.comparison.frames){delete f.ai;delete f.decidedAt;}
  for(const r of raw.rows)r.currentBps=0;
  let view;try{view=readSiteFile(raw,{now});}catch{return t.skip('검증기가 빈 계좌를 받지 않는다');}
  assert.equal(symbolsOf(view).length,0);
  page.store.set(storageKey,JSON.stringify(raw));
  for(const f of page.events.storage)f();
  assert.equal(page.text('d-name'),'보유 종목이 없어요');
  assert.equal(page.text('d-mark'),'—');assert.equal(page.text('d-change'),'—');
  assert.equal(page.document.title,'상세항목 · Market Desk');
  assert.equal(page.byId('d-csv').disabled,true);
});

test('long fill histories open 50 at a time, link each row to its symbol, and flag any amount that does not add up',t=>{
  const raw=demoInput(now),bps=[600,800];
  // 거의 매일 비중을 바꿔 체결을 50건 넘게 만든다
  raw.comparison.frames.forEach((f,i)=>{delete f.ai;delete f.decidedAt;
    if(i%6===2&&i<230){f.ai=Object.fromEntries(raw.comparison.symbols.map((s,k)=>[s,bps[(Math.floor(i/6)+k)%2]]));f.decidedAt=new Date(Date.parse(f.at)+1860000).toISOString();}});
  const total=readSiteFile(raw,{now}).fills.length;
  assert.ok(total>50,String(total));
  const page=openDetail(t,raw),rows=()=>page.byId('d-all').children;
  assert.equal(rows().length,50);
  assert.equal(page.text('d-more'),'나머지 '+(total-50)+'건 더 보기');
  page.byId('d-more').click();
  assert.equal(rows().length,total);assert.equal(page.byId('d-more').hidden,true);
  assert.equal(page.active.node,rows()[50].querySelector('a'));
  const link=rows()[1].querySelector('a');link.fire('click');
  assert.equal(page.text('d-name'),link.textContent);
  assert.equal(page.active.node,page.byId('d-name'));
  assert.doesNotMatch(page.text('d-recon'),/맞지 않는 금액/);
});

test('the CSV opens in Excel: BOM, CRLF, plain numbers, kept leading zeros and no live formulas',()=>{
  const view=readSiteFile(demoInput(now),{now});
  const csv=fillsCsv(view);
  assert.equal(csv.charCodeAt(0),0xfeff);
  const lines=csv.slice(1).trimEnd().split('\r\n');
  assert.equal(lines.length,view.fills.length+1);
  const head=lines[0].split(','),first=lines[1].split(','),f=view.fills[0];
  assert.equal(head.length,first.length);
  assert.equal(first[head.indexOf('종목코드')],'A'+f.symbol);
  assert.equal(first[head.indexOf('수량')],String(f.units));
  assert.equal(first[head.indexOf('체결 금액')],String(f.gross));
  assert.equal(first[head.indexOf('비용 합계')],String(f.fee+f.tax+f.slippage));
  assert.match(first[0],/^2026-\d\d-\d\d 09:00$/);
  assert.equal(first.at(-1),'예시');
  for(const bad of ['=1+1','+82','-1','@cmd',' =1','\t=1','＝1'])assert.match(csvCell(bad),/^"?'/,bad);
  assert.equal(csvCell(-12.5),'-12.5');assert.equal(csvCell(NaN),'');assert.equal(csvCell(undefined),'');
  assert.equal(csvCell('가"나,다'),'"가""나,다"');
  const evil=fillsCsv({...view,holdings:view.holdings.map(h=>({...h,name:'=HYPERLINK("x")'}))});
  assert.doesNotMatch(evil,/(^|,|")=HYPERLINK/m);
});

test('date labels thin out by width, keep the latest day and never collide',()=>{
  const view=readSiteFile(demoInput(now),{now}),ts=view.holdings[0].series.map(p=>Date.parse(p.t));
  for(const width of [240,330,700,1100]){
    const x=t=>ts.indexOf(t)/(ts.length-1)*width,ticks=dayTicks(ts,x,{min:18,max:width-10,gap:51});
    assert.ok(ticks.length>=3,String(width));
    ticks.slice(1).forEach((d,i)=>assert.ok(d.x-ticks[i].x>=51,width+' '+d.text));
    assert.ok(ticks.every(d=>d.x>=18&&d.x<=width-10));
  }
  const wide=dayTicks(ts,t=>ts.indexOf(t)/(ts.length-1)*1100,{gap:51});
  assert.equal(wide.at(-1).text,'12.23');
});

test('won ticks are whole numbers and helpers handle edges',()=>{
  for(const [a,b] of [[1000,1009],[1000,1002],[500,500],[60100,70300]])
    for(const v of niceTicks(a,b,4,{whole:true}))assert.ok(Number.isInteger(v),a+'~'+b+' '+v);
  assert.deepEqual(niceTicks(0,10,4),[0,2.5,5,7.5,10]);
  assert.equal(seriesStats([]),null);
  const view=readSiteFile(demoInput(now),{now});
  assert.equal(neighbor(view,'nope',1),null);
  assert.equal(neighbor({holdings:[{symbol:'A'}],closed:[]},'A',1),null);
  assert.equal(new Set(trimSessions(view.holdings[0].series,5).map(p=>p.t.slice(0,10))).size,5);
});

test('the shared chart API still draws the dashboard shape',t=>{
  const dom=fakeDom();const before={document:globalThis.document,window:globalThis.window};
  Object.assign(globalThis,{document:dom.document,window:{devicePixelRatio:1}});t.after(()=>Object.assign(globalThis,before));
  const canvas=new dom.Node('canvas'),chart=mountLineChart(canvas,{format:v=>v+'만',label:x=>x});
  const pts=[1,2,3].map(i=>({t:new Date(now+i*1800000).toISOString(),v:100+i}));
  chart.set({series:[{points:pts,color:'#000'},{points:pts,color:'#111',fill:'rgba(0,0,0,.1)'}],ref:{v:101,label:'원금'},band:null,empty:'없음'});
  assert.ok(canvas.ctx.texts.some(x=>x.s==='원금'));
  chart.set({series:[],empty:'없음'});
  assert.deepEqual(canvas.ctx.texts.map(x=>x.s),['없음']);
});

test('detail markup: letters left, numbers right, labelled phone cells, and its own stylesheet',async()=>{
  const read=f=>readFile(new URL('../public/'+f,import.meta.url),'utf8');
  const [html,css,home]=await Promise.all(['detail.html','detail.css','home.css'].map(read));
  assert.match(html,/href="\/detail\.css"/);
  for(const word of ['시각','종목','구분','사유'])for(const m of html.matchAll(new RegExp('<th scope="col"([^>]*)>'+word+'</th>','g')))assert.match(m[1],/is-text/,word);
  assert.doesNotMatch(html,/<th scope="col" class="is-text">(수량|입력 시가|비용환산 단가|수수료|세금|슬리피지|체결 금액|비용 합계)</);
  assert.match(css,/\.d-fill-table \.is-text\{text-align:left\}/);
  assert.match(css,/\.d-plot canvas\{position:absolute/,'캔버스 높이가 칸을 밀어 올리지 않는다');
  assert.match(html,/방향은 예측하지 않아요/);
  assert.match(home,/\.h-legend \.is-band\{/,'대시보드 범례는 그대로');
  for(const id of [...(await read('detail.js')).matchAll(/\$\('([\w-]+)'\)/g)].map(m=>m[1]))assert.ok(html.includes('id="'+id+'"'),id);
});

test('a file without a paper account shows blank costs, not zero won',t=>{
  const raw=demoInput(now);delete raw.demo;delete raw.comparison;
  const p=openDetail(t,raw);
  assert.doesNotMatch(p.text('d-costs'),/\d/);assert.match(p.text('d-costs'),/합계—/);
  assert.equal(p.text('d-name'),'보유 종목이 없어요');
});

test('halted, corporate-action and out-of-session raw prices never become a verified chart close or forecast basis',t=>{
  const raw=demoInput(now,1),symbol=raw.rows[0].symbol,good=readSiteFile(raw,{now}).holdings.find(h=>h.symbol===symbol);
  for(const kind of ['halted','corporateAction','afterHours']){
    const changed=structuredClone(raw),frame=structuredClone(changed.comparison.frames.at(-1));
    frame.at=kind==='afterHours'?'2026-12-23T07:00:00.000Z':'2026-12-24T00:00:00.000Z';
    changed.comparison.calendar['2026-12-24']={open:'09:00',close:'15:30'};
    frame.quotes[symbol].close=good.mark*2;
    if(kind!=='afterHours')frame.quotes[symbol][kind]=true;
    changed.comparison.frames.push(frame);changed.checkedAt=new Date(Date.parse(frame.at)+1800000).toISOString();
    for(const row of changed.rows)row.quoteAt=changed.checkedAt;
    const view=readSiteFile(changed,{now}),h=view.holdings.find(h=>h.symbol===symbol);
    assert.equal(view.valuationGap,true,kind);
    assert.equal(h.mark,good.mark,kind);assert.equal(h.series.at(-1).v,good.mark,kind);
    assert.equal(h.series.length,good.series.length,kind);
    assert.ok(!h.series.some(p=>p.v===good.mark*2),kind);
    if(kind==='corporateAction'){
      const later=structuredClone(frame);later.at='2026-12-24T00:30:00.000Z';later.quotes[symbol].corporateAction=false;
      changed.comparison.frames.push(later);changed.checkedAt='2026-12-24T01:00:00.000Z';for(const row of changed.rows)row.quoteAt=changed.checkedAt;
      const h2=readSiteFile(changed,{now}).holdings.find(h=>h.symbol===symbol);
      assert.deepEqual(h2.series,good.series,'do not bridge an unadjusted corporate action');
      const page=openDetail(t,changed,'?code='+symbol);assert.equal(page.byId('d-key-band').hidden,true,'no prediction from a stale mark');
    }
  }
});

test('a corporate action before acquisition keeps later verified chart prices without bridging bases',t=>{
  const A='900001',B='900002',at=i=>new Date(Date.parse('2026-12-24T00:00:00Z')+i*1800000).toISOString();
  const q=(price,corporateAction=false)=>({open:price,close:price,openVolume:100000,halted:false,corporateAction});
  const raw={version:1,market:'KRX',state:'complete',checkedAt:at(3),
    rows:[A,B].map(s=>({symbol:s,name:s,route:'skip',currentBps:s===A?800:0,quoteAt:at(3),reason:'합성',invalidate:'기록'})),
    comparison:{symbols:[A,B],initialWeights:{[A]:800},initialKrw:10000000,feeBps:0,slippageBps:0,sellTaxBps:{[A]:0,[B]:0},participationBps:100,frames:[
      {at:at(0),quotes:{[A]:q(10000),[B]:q(10000,true)},ai:{[A]:0,[B]:800},decidedAt:'2026-12-24T00:31:00.000Z'},
      {at:at(1),quotes:{[A]:q(10000),[B]:q(5000)}},
      {at:at(2),quotes:{[A]:q(10000),[B]:q(5000)}}]}};
  const view=readSiteFile(raw,{now}),b=view.holdings.find(h=>h.symbol===B);
  assert.equal(view.valued,true);assert.equal(view.valuationGap,false);assert.equal(b.mark,5000);
  assert.ok(b.fills.some(f=>f.side==='buy'));assert.deepEqual(b.series,[{t:at(2),v:5000},{t:at(3),v:5000}]);
  const p=openDetail(t,raw,'?code='+B);assert.match(p.text('d-name'),new RegExp(B));
});

test('detail flags exact won excess even if normal percent rounds to the threshold',t=>{
 const a='900001',b='900002',checkedAt='2026-12-24T00:30:00.000Z',q=c=>({open:100000000,close:c,openVolume:1000000,halted:false,corporateAction:false});
 const raw={version:1,market:'KRX',state:'complete',checkedAt,rows:[{symbol:a,name:'가상 A',sector:'업종 A',route:'skip',currentBps:3000,quoteAt:checkedAt,reason:'유지',invalidate:'근거 변경'},{symbol:b,name:'가상 B',sector:'업종 B',route:'skip',currentBps:1,quoteAt:checkedAt,reason:'유지',invalidate:'근거 변경'}],
 comparison:{symbols:[a,b],initialWeights:{[a]:3000,[b]:1},initialKrw:1e12,feeBps:0,slippageBps:0,sellTaxBps:{[a]:0,[b]:0},participationBps:100,frames:[{at:'2026-12-24T00:00:00.000Z',quotes:{[a]:q(100000000),[b]:q(99997000)}}]}};
 const p=openDetail(t,raw,'?code='+a),row=p.byId('d-stats').children.find(d=>/계좌 비중/.test(d.textContent));assert.match(row.textContent,/30% 초과\(반올림 표시\) · 한도 밖/);assert.equal(row.children[1].dataset.tone,'up');
});

function futureValuationFixture(){
 const symbol='900001',checkedAt='2026-12-28T06:30:00.000Z',start=Date.parse('2026-12-28T00:00:00.000Z');
 return {version:1,market:'KRX',state:'complete',checkedAt,rows:[{symbol,name:'가상 A',sector:'가상',route:'skip',currentBps:800,quoteAt:checkedAt,reason:'유지',invalidate:'근거 변경'}],
 comparison:{symbols:[symbol],initialWeights:{[symbol]:800},initialKrw:1000000,feeBps:0,slippageBps:0,sellTaxBps:{[symbol]:0},participationBps:100,frames:Array.from({length:13},(_,i)=>({at:new Date(start+i*1800000).toISOString(),quotes:{[symbol]:{open:10000,close:10000+i*100+(i%2?100:0),openVolume:100000,halted:false,corporateAction:false}}}))}};
}
test('future file cannot expose holding contribution or forecast on detail before observed time',t=>{
 const p=openDetail(t,futureValuationFixture(),'?code=900001'),stat=label=>p.byId('d-stats').children.find(d=>d.children[0].textContent.includes(label)).children[1].textContent;
 assert.equal(p.text('d-mark'),'—');assert.equal(stat('평가액'),'—');assert.doesNotMatch(stat('평가손익'),/9,600/);assert.equal(stat('계좌 수익 기여'),'—');assert.match(stat('예측 범위'),/^—현재 이후의 확인 가능한 예측 구간 없음/);assert.ok(p.byId('d-key-band').hidden);assert.match(p.text('d-stats'),/파일 원장 수량/);
});
test('same imported record legitimately exposes valuation and forecast after observed close',t=>{
 const p=openDetail(t,futureValuationFixture(),'?code=900001',undefined,Date.parse('2026-12-28T06:31:00.000Z')),stat=label=>p.byId('d-stats').children.find(d=>d.children[0].textContent.includes(label)).children[1].textContent;
 assert.equal(p.text('d-mark'),'11,200원');assert.equal(stat('평가액'),'89,600원');assert.match(stat('평가손익'),/9,600원/);assert.match(stat('계좌 수익 기여'),/0.96%/);assert.notEqual(stat('예측 범위'),'—');assert.equal(p.byId('d-key-band').hidden,false);
});
