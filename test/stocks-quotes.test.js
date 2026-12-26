import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {startStocks,watchKey} from '../public/stocks.js';

const fetchedAt='2026-12-24T05:05:00.000Z';
const code=i=>String(100000+i*10);
const universe=(count,reference=[])=>({version:1,dates:{KOSPI:'2026-12-24',KOSDAQ:'2026-12-24',KONEX:'2026-12-24'},kinds:['보통주'],risks:[],
  rows:{KOSPI:Array.from({length:count},(_,i)=>[code(i),'종목'+i]),KOSDAQ:[['200000','하나']],KONEX:[['300000','흙']]},
  reference:{status:'ready',asOf:'2026-12-24',rows:reference}});
const quote=(price,change=0,rate=0)=>({price,change,rate,prevClose:price-change,open:price,high:price,low:price,volume:1});
const market=(codes,over={})=>({state:'ok',source:'한국투자증권',fetchedAt,session:'open',missing:[],
  quotes:Object.fromEntries(codes.map(symbol=>[symbol,quote(Number(symbol),Math.round(Number(symbol)*.015/1.015),1.5)])),...over});
const settle=async()=>{for(let i=0;i<5;i++)await new Promise(resolve=>setImmediate(resolve));};

// 가짜 DOM과 시계. 시세 요청은 answer()로 답할 때까지 멈춰 둔다.
async function open({count=50,reference,local=new Map(),href='https://desk.test/stocks.html'}={}){
  const makeNode=tag=>{
    const handlers={};
    return {tag,children:[],dataset:{},attributes:{},value:'',hidden:false,textContent:'',focused:0,
      append(...xs){this.children.push(...xs);},replaceChildren(...xs){this.children=xs;},
      setAttribute(name,value){this.attributes[name]=value;},
      addEventListener(name,fn){(handlers[name]??=[]).push(fn);},
      fire(name,event={}){for(const fn of handlers[name]??[])fn({preventDefault(){},...event});},
      focus(){this.focused++;},blur(){}};
  };
  const nodes=new Map(),timers=new Map(),asked=[],waiting=[],events={};
  let clock=Date.parse('2026-12-24T05:10:00Z'),nextTimer=1,busy=0,peak=0;
  const doc={createElement:makeNode,getElementById:id=>{if(!nodes.has(id))nodes.set(id,makeNode(id));return nodes.get(id);}};
  const area=map=>({getItem:key=>map.get(key)??null,setItem:(key,value)=>map.set(key,String(value))});
  const win={location:{href},navigator:{onLine:true},matchMedia:()=>({matches:false}),
    history:{replaceState:(_state,_title,url)=>{win.location.href=String(url);}},
    setTimeout:(fn,ms)=>{timers.set(nextTimer,{fn,at:clock+ms});return nextTimer++;},clearTimeout:id=>timers.delete(id),
    addEventListener:(name,fn)=>{events[name]=fn;},sessionStorage:area(new Map()),localStorage:area(local)};
  const get=path=>{
    if(!path.startsWith('/api/market'))return Promise.resolve(Response.json(universe(count,reference)));
    asked.push(new URL(path,'https://desk.test').searchParams.get('codes').split(','));
    peak=Math.max(peak,++busy);
    return new Promise((resolve,reject)=>waiting.push({resolve,reject}));
  };
  const $=id=>doc.getElementById(id);
  for(const id of ['s-source','s-quote-note'])$(id).hidden=true;
  await startStocks(doc,win,get,{now:()=>clock});
  const rows=()=>$('s-list').children,slotOf=row=>row.children.find(child=>child.className==='s-quote');
  return {$,asked,rows,events,peak:()=>peak,setClock:at=>{clock=Date.parse(at);},
    async tick(ms){
      const end=clock+ms;
      for(;;){
        const [id,next]=[...timers].filter(([,timer])=>timer.at<=end).sort((a,b)=>a[1].at-b[1].at)[0]??[];
        if(!id)break;
        timers.delete(id);clock=next.at;next.fn();
      }
      clock=end;await settle();
    },
    async answer(body){
      busy--;const {resolve,reject}=waiting.shift();
      if(body===null)reject(TypeError('offline'));else resolve(Response.json(body??market(asked[asked.length-waiting.length-1])));
      await settle();
    },
    type(text){$('s-q').value=text;$('s-q').fire('input');},
    quoted:symbol=>slotOf(rows().find(row=>row.dataset.symbol===symbol)).children.map(part=>part.textContent),
    tone:symbol=>slotOf(rows().find(row=>row.dataset.symbol===symbol)).children[1].dataset.tone};
}

test('처음 화면의 앞 30종목을 한 번에 받아 줄은 그대로 두고 가격 자리만 채운다',async()=>{
  const p=await open(),before=[...p.rows()];
  assert.equal(before.length,30);
  await p.tick(599);
  assert.equal(p.asked.length,0);
  await p.tick(1);
  assert.deepEqual(p.asked,[Array.from({length:30},(_,i)=>code(i))]);
  assert.equal(p.$('s-list').dataset.quotes,undefined);
  assert.equal(p.$('s-source').hidden,true);
  before[3].children.at(-1).fire('click');
  await p.answer(market(p.asked[0],{quotes:{[code(0)]:quote(71000,900,1.284),[code(1)]:quote(1234000,-5000,-0.4),[code(2)]:quote(500)},missing:[code(3)],state:'partial'}));
  assert.equal(p.$('s-list').dataset.quotes,'on');
  assert.deepEqual(p.quoted(code(0)),['71,000','+1.28%']);
  assert.deepEqual(p.quoted(code(1)),['1,234,000','−0.40%']);
  assert.deepEqual(p.quoted(code(2)),['500','0.00%']);
  assert.deepEqual([0,1,2].map(i=>p.tone(code(i))),['up','down','flat']);
  assert.deepEqual(p.quoted(code(3)),['—']);
  assert.ok(p.rows().every((row,i)=>row===before[i]));
  assert.equal(before[3].children.at(-1).attributes['aria-pressed'],'true');
  assert.equal(p.$('s-source').textContent,'한국투자증권 · 12/24 14:05 조회 · 장중, 실시간은 아니에요');
  assert.equal(p.$('s-source').hidden,false);
  assert.equal(p.$('s-quote-note').hidden,false);
  await p.tick(600000);
  assert.equal(p.asked.length,1);
});

test('입력이 멈춘 뒤 한 번만 부르고, 60초 안에 받은 종목은 다시 부르지 않는다',async()=>{
  const p=await open();
  await p.tick(600);await p.answer();
  for(const text of ['하','하나','하나']){p.type(text);await p.tick(300);}
  assert.equal(p.asked.length,1);
  await p.tick(600);
  assert.deepEqual(p.asked[1],['200000']);
  await p.answer();
  p.type('종목1');await p.tick(120);
  // 새로 그린 줄도 받아 둔 값은 바로 보인다.
  assert.deepEqual(p.quoted(code(1)),['100,010','+1.50%']);
  p.type('종목12');await p.tick(1000);
  assert.equal(p.asked.length,2);
  await p.tick(60000);
  p.type('종목12');await p.tick(1000);
  assert.deepEqual(p.asked[2],[code(12)]);
});

test('동시에 한 요청만 보내고, 늦게 온 옛 응답은 새 목록을 바꾸지 않는다',async()=>{
  const p=await open();
  await p.tick(600);
  p.type('하나');await p.tick(1000);
  assert.equal(p.asked.length,1);
  const list=[...p.rows()];
  await p.answer();
  assert.deepEqual(p.rows().map(row=>row.dataset.symbol),['200000']);
  assert.equal(p.rows()[0],list[0]);
  assert.deepEqual(p.quoted('200000'),[]);
  assert.deepEqual(p.asked[1],['200000']);
  await p.answer();
  assert.deepEqual(p.quoted('200000'),['200,000','+1.50%']);
  assert.equal(p.peak(),1);
});

test('더 보기로 나온 줄은 다음 묶음으로 받고, 조회 시각은 보이는 값 중 가장 오래된 것이다',async()=>{
  const p=await open({count:80});
  await p.tick(600);await p.answer();
  p.$('s-more').fire('click');p.$('s-more').fire('click');
  assert.equal(p.rows()[60].focused,1);
  await p.tick(600);
  assert.deepEqual(p.asked[1],Array.from({length:30},(_,i)=>code(30+i)));
  await p.answer(market(p.asked[1],{fetchedAt:'2026-12-24T05:09:00.000Z'}));
  assert.equal(p.asked[2].length,22);
  await p.answer();
  assert.match(p.$('s-source').textContent,/14:05 조회/);
  assert.equal(p.asked.length,3);
  assert.equal(p.peak(),1);
});

test('키가 없거나 받지 못하면 지금 화면 그대로 두고 계속 두드리지 않는다',async()=>{
  for(const [body,again] of [[{state:'off',reason:'keys',fetchedAt,session:'unknown'},1],[{state:'error',reason:'limit',fetchedAt,session:'open'},2],[null,2],
    [market([code(0)],{fetchedAt:'언젠가'}),2]]){
    const p=await open();
    await p.tick(600);await p.answer(body);
    assert.equal(p.$('s-list').dataset.quotes,undefined);
    assert.equal(p.$('s-source').hidden,true);
    assert.equal(p.$('s-quote-note').hidden,true);
    assert.deepEqual(p.quoted(code(0)),[]);
    p.type('하나');await p.tick(1000);
    assert.equal(p.asked.length,1);
    await p.tick(60000);
    p.type('흙');await p.tick(1000);
    assert.equal(p.asked.length,again);
  }
});

test('연결된 뒤 끊기면 받아 둔 값은 그 조회 시각과 함께 남고, 모르는 목록에는 빈 가격 칸을 만들지 않는다',async()=>{
  const p=await open();
  await p.tick(600);await p.answer();
  p.type('하나');await p.tick(720);
  assert.equal(p.$('s-list').dataset.quotes,'on');
  await p.answer(null);
  assert.equal(p.$('s-list').dataset.quotes,undefined);
  assert.equal(p.$('s-source').hidden,true);
  p.type('');await p.tick(1000);
  assert.deepEqual(p.quoted(code(0)),['100,000','+1.50%']);
  assert.match(p.$('s-source').textContent,/14:05 조회/);
});

test('관심 종목 필터도 가격을 받고, 장외 참고 종목은 묻지 않고 비었다고 적는다',async()=>{
  const local=new Map([[watchKey,JSON.stringify({items:[{symbol:'200000',name:'하나'},{symbol:'900010',name:'장외하나'}]})]]);
  const p=await open({local,reference:[['900010','장외하나']],href:'https://desk.test/stocks.html?show=watch'});
  await p.tick(600);
  assert.deepEqual(p.asked,[['200000']]);
  await p.answer();
  assert.deepEqual(p.quoted('200000'),['200,000','+1.50%']);
  assert.deepEqual(p.quoted('900010'),['—']);
});

test('화면 문구는 시세가 있을 때나 없을 때나 맞고, 가격 칸은 연결됐을 때만 자리를 잡는다',async()=>{
  const html=await readFile(new URL('../public/stocks.html',import.meta.url),'utf8');
  assert.doesNotMatch(html,/시세는 보여 주지 않아요/);
  assert.match(html,/<p class="s-source" id="s-source" hidden>/);
  assert.match(html,/<li id="s-quote-note" hidden>[^<]*실시간이 아니에요/);
  const css=await readFile(new URL('../public/stocks.css',import.meta.url),'utf8');
  assert.match(css,/^\.s-quote\{display:none\}/m);
  assert.match(css,/\.s-list\[data-quotes\] \.s-quote\{display:block;flex:0 0 \d+px/);
  // 360px에서 보유·거래정지·리츠·인프라처럼 표시가 셋이면, 둘째 칸이 0까지 줄어 상세항목 링크가 가격 위로 넘쳤다.
  const narrow=css.match(/@media \(max-width:480px\)\{[\s\S]*?\n\}/)[0];
  assert.match(narrow,/\.s-link\{grid-area:2\/2\/3\/3/);
  assert.match(narrow,/grid-template-columns:auto minmax\(min-content,1fr\) \d+px 48px/);
});

test('미래 시각 시세는 기존 값을 바꾸지 않고 시각 경고를 표시한다',async()=>{
 const p=await open({count:50});await p.tick(600);
 await p.answer(market(p.asked[0],{fetchedAt:'2026-12-28T02:00:00.000Z'}));
 assert.deepEqual(p.quoted(code(0)),[]);assert.match(p.$('s-quote-note').textContent,/조회 시각이 현재보다 뒤/);
});

test('older or conflicting same-time stock quotes preserve the last accepted quote by symbol',async()=>{
 const p=await open({count:1});await p.tick(600);
 const symbol=code(0);
 const answer=(price,at=fetchedAt)=>p.answer(market([symbol],{fetchedAt:at,quotes:{[symbol]:quote(price)}}));
 await answer(71000);assert.deepEqual(p.quoted(symbol),['71,000','0.00%']);
 for(const at of ['2026-12-23T05:05:00Z',fetchedAt]){
   await p.tick(60000);p.type('종목0');await p.tick(1000);await answer(40000,at);
   assert.deepEqual(p.quoted(symbol),['71,000','0.00%']);assert.match(p.$('s-quote-note').textContent,/이전 조회 시각/);
 }
 await p.tick(60000);p.type('종목0');await p.tick(1000);await answer(71000);
 assert.doesNotMatch(p.$('s-quote-note').textContent,/이전 조회 시각/);
 await p.tick(60000);p.type('종목0');await p.tick(1000);await answer(72000,'2026-12-24T05:06:00Z');
 assert.deepEqual(p.quoted(symbol),['72,000','0.00%']);
});

test('clock correction clears a now-future cache and lets the current response replace the discarded anchor',async()=>{
 const p=await open({count:1,href:'https://desk.test/stocks.html?q=종목0'});await p.tick(600);
 const symbol=code(0);await p.answer(market([symbol],{quotes:{[symbol]:quote(12000,2000,20)}}));
 assert.deepEqual(p.quoted(symbol),['12,000','+20.00%']);
 p.setClock('2026-12-24T04:10:00Z');p.events.focus();
 assert.deepEqual(p.quoted(symbol),[]);assert.equal(p.$('s-source').hidden,true);assert.match(p.$('s-quote-note').textContent,/조회 시각이 현재보다 뒤/);
 await p.tick(600);assert.equal(p.asked.length,2);
 await p.answer(market([symbol],{fetchedAt:'2026-12-24T04:10:00Z',quotes:{[symbol]:quote(10000)}}));
 assert.deepEqual(p.quoted(symbol),['10,000','0.00%']);assert.match(p.$('s-source').textContent,/13:10 조회/);assert.doesNotMatch(p.$('s-quote-note').textContent,/현재보다 뒤|이전 조회 시각/);
});
