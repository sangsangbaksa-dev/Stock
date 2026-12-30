import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {choseong,normalize,requiredCatalogDay,readUniverse,pruneFutureUniverse,mergeUniverse,searchStocks,startStocks,watchKey,watchStore} from '../public/stocks.js';
import {demoInput,storageKey} from '../public/site-data.js';

const day='2026-12-24';
// 목록 날짜(12/24)와 같은 시점의 시계. 실제 시계를 쓰면 다음 거래일부터 모두 '이전 목록'이 된다.
const clock=()=>Date.parse('2026-12-26T02:00:00Z');
const kinds=['보통주','우선주','스팩','리츠·인프라','외국주식·DR','투자회사'];
const risks=[['거래정지','stop'],['관리종목','stop'],['시장경보','warn']];
const payload=(over={})=>({version:1,exchangeStatus:'complete',dates:{KOSPI:day,KOSDAQ:day,KONEX:day},kinds,risks,
  rows:{
    KOSPI:[['005935','삼성전자우',1],['005930','삼성전자'],['006400','삼성SDI'],['009150','삼성전기'],['005380','현대차'],['035420','NAVER'],['005490','POSCO홀딩스'],
      ['003670','포스코퓨처엠'],['033780','KT&G'],['088980','맥쿼리인프라',3]],
    KOSDAQ:[['018260','삼성에스디에스'],['0061P0','영문코드',0,2],['123450','가나정지',0,0],['450050','하나스팩25호',2]],
    KONEX:[['000440','코넥스기업']],
  },reference:{status:'source-required',asOf:null,rows:[]},...over});
const stocks=readUniverse(payload(),{now:clock()}).stocks;
const names=query=>searchStocks(stocks,query).map(row=>row.name);

test('초성, 섞어 쓴 초성, 한 글자로 묶인 초성과 풀어 쓴 한글이 같은 종목을 찾는다',()=>{
  assert.equal(choseong('삼성 전자'),'ㅅㅅㅈㅈ');
  assert.equal(names('ㅅㅅㅈㅈ')[0],'삼성전자');
  assert.deepEqual(names('ㅅㅅㅈㅈ'),['삼성전자','삼성전자우']);
  assert.deepEqual(names('삼성ㅈㄱ'),['삼성전기']);
  assert.deepEqual(names('ㅎㄷㅊ'),['현대차']);
  // 윈도우 입력기는 ㄱ 다음 ㄴ 같은 겹받침 조합을 한 글자로 묶는다.
  assert.equal(normalize('ㅄㄳ'),'ㅂㅅㄱㅅ');
  assert.equal(names('현대차'.normalize('NFD'))[0],'현대차');
});

test('대소문자·공백·전각·기호를 무시하고 코드 앞자리 0과 영문 코드를 지킨다',()=>{
  for(const query of ['삼성sdi','삼성 SDI','ＳＤＩ','삼성에스디아이'])assert.equal(names(query)[0],'삼성SDI',query);
  for(const query of ['005930','5930','００５９３０','A005930','a005930','KR7005930003'])assert.equal(names(query)[0],'삼성전자',query);
  assert.equal(searchStocks(stocks,'5930')[0].symbol,'005930');
  assert.deepEqual(names('0061p0'),['영문코드']);
  assert.deepEqual(names('kt&g'),['KT&G']);
});

test('정확히 맞는 것, 앞부분, 포함 순서이고 같은 순위에서는 보통주가 먼저다',()=>{
  assert.deepEqual(names('삼성전자'),['삼성전자','삼성전자우']);
  assert.equal(names('00593')[0],'삼성전자');
  assert.deepEqual(names('전자'),['삼성전자','삼성전자우']);
  const order=searchStocks(readUniverse(payload({rows:{KOSPI:[['100010','대한가나'],['100020','가나'],['100030','가나다'],['100035','가나우',1]],KOSDAQ:[],KONEX:[]}})).stocks,'가나');
  assert.deepEqual(order.map(row=>row.name),['가나','가나다','가나우','대한가나']);
});

test('한글과 영문 표기가 다른 이름을 함께 찾고, 입력 중인 글자에도 결과가 이어진다',()=>{
  assert.deepEqual(names('네이버'),['NAVER']);
  assert.deepEqual(names('포스코').sort(),['POSCO홀딩스','포스코퓨처엠'].sort());
  assert.deepEqual(names('삼성SDS'),['삼성에스디에스']);
  assert.ok(names('삼서').includes('삼성전자'));
  assert.deepEqual(names('현댗'),['현대차']);
  assert.deepEqual(names('없는회사'),[]);
  assert.equal(names('   ').length,stocks.length);
});

test('목록은 실제로 온 종류와 위험만 쓰고, 빠진 시장과 깨진 행을 0종목으로 꾸미지 않는다',()=>{
  const full=readUniverse(payload(),{now:clock()});
  assert.equal(full.state,'complete');
  assert.deepEqual(full.kinds,['보통주','우선주','스팩','리츠·인프라']);
  assert.deepEqual(full.stocks.find(row=>row.symbol==='123450').risk,{label:'거래정지',level:'stop'});
  assert.equal(full.stocks.find(row=>row.symbol==='005930').risk,null);
  const partial=readUniverse(payload({dates:{KOSPI:day},rows:{KOSPI:[['005930','삼성전자'],['5930','짧은 코드'],['005930','중복'],['005380',''],null]}}));
  assert.equal(partial.state,'unavailable');
  assert.equal(partial.listed,0);
  assert.deepEqual(partial.conflicts,[{symbol:'005930',markets:['KOSPI']}]);
  assert.equal(partial.boards.find(board=>board.market==='KOSDAQ').count,null);
  assert.throws(()=>readUniverse({error:'x'}));
  assert.throws(()=>readUniverse(null));
});

test('관심 종목은 깨진 저장값을 버리고, 저장이 막히면 화면 안에서만 유지한다',()=>{
  const saved=new Map([[watchKey,'{broken']]);
  const area={getItem:key=>saved.get(key)??null,setItem:(key,value)=>saved.set(key,value)};
  const store=watchStore(()=>area);
  assert.deepEqual(store.read(),[]);
  assert.equal(store.toggle('005930','삼성전자').on,true);
  assert.equal(store.toggle('0061P0','영문코드').on,true);
  assert.deepEqual(watchStore(()=>area).read().map(row=>row.symbol),['0061P0','005930']);
  assert.equal(store.toggle('005930','삼성전자').on,false);
  assert.deepEqual(JSON.parse(saved.get(watchKey)).items,[{symbol:'0061P0',name:'영문코드'}]);
  saved.set(watchKey,JSON.stringify({items:[{symbol:'<b>'},{symbol:'005930'},{symbol:'005930',name:'중복'}]}));
  assert.deepEqual(store.read(),[{symbol:'005930',name:'005930'}]);
  const blocked=watchStore(()=>{throw Error('SecurityError');});
  assert.equal(blocked.toggle('005930','삼성전자').on,true);
  assert.equal(blocked.isBlocked(),true);
  assert.equal(blocked.read().length,1);
});

// ── 가짜 DOM ────────────────────────────────────────────────
function page({href='https://desk.test/stocks.html',session={},local=new Map(),blocked=false,online=true}={}){
  const makeNode=tag=>{
    const handlers={};
    return {tag,children:[],dataset:{},attributes:{},value:'',hidden:false,textContent:'',focused:0,
      append(...xs){this.children.push(...xs);},replaceChildren(...xs){this.children=xs;},
      setAttribute(name,value){this.attributes[name]=value;},
      addEventListener(name,fn){(handlers[name]??=[]).push(fn);},
      fire(name,event={}){for(const fn of handlers[name]??[])fn({preventDefault(){},...event});},
      focus(){this.focused++;},blur(){}};
  };
  const nodes=new Map();
  const doc={createElement:makeNode,getElementById:id=>{if(!nodes.has(id))nodes.set(id,makeNode(id));return nodes.get(id);}};
  const timers=new Map(),handlers={};let nextTimer=1;
  const area=map=>({getItem:key=>map.get(key)??null,setItem:(key,value)=>map.set(key,String(value)),removeItem:key=>map.delete(key)});
  const win={
    location:{href},navigator:{onLine:online},matchMedia:()=>({matches:false}),
    history:{replaceState:(_state,_title,url)=>{win.location.href=String(url);}},
    setTimeout:(fn,ms)=>{timers.set(nextTimer,{fn,ms});return nextTimer++;},clearTimeout:id=>timers.delete(id),
    addEventListener:(name,fn)=>{handlers[name]=fn;},
    sessionStorage:area(new Map(Object.entries(session))),
  };
  Object.defineProperty(win,'localStorage',{get(){if(blocked)throw Error('SecurityError');return area(local);}});
  const get=id=>doc.getElementById(id);
  return {doc,win,get,local,emit:(name,event={})=>handlers[name]?.(event),
    flush(){for(const [id,{fn}] of [...timers]){timers.delete(id);fn();}},
    rows:()=>get('s-list').children.map(row=>row.children[0].children[0].textContent),
    chip:label=>get('s-filters').children.find(button=>button.children[0]===label),
    parts:(row,cls)=>row.children.find(child=>child.className===cls)};
}
const reply=(body,status=200)=>async()=>Response.json(body,{status});

test('검색어를 주소에 남기고, 한글 조합 중에는 결과만 바꾸고 주소는 그대로 둔다',async()=>{
  const p=page();
  await startStocks(p.doc,p.win,reply(payload()),{now:clock});
  assert.equal(p.get('s-count').textContent,'15종목');
  p.get('s-q').value='삼서';p.get('s-q').fire('input',{isComposing:true});p.flush();
  assert.ok(p.rows().includes('삼성전자'));
  assert.equal(p.win.location.href,'https://desk.test/stocks.html');
  p.get('s-q').value='삼성전자';p.get('s-q').fire('compositionend');p.flush();
  assert.equal(new URL(p.win.location.href).searchParams.get('q'),'삼성전자');
  assert.equal(p.get('s-count').textContent,'검색 결과 2종목');
  p.get('s-clear').fire('click');
  assert.equal(p.win.location.href,'https://desk.test/stocks.html');
  assert.equal(p.rows().length,15);
});

test('주소의 검색어와 종류로 바로 열리고, 없는 종류는 전체로 돌아온다',async()=>{
  const p=page({href:'https://desk.test/stocks.html?q=%E3%85%85%E3%85%85%E3%85%88%E3%85%88&show=%EC%9A%B0%EC%84%A0%EC%A3%BC'});
  await startStocks(p.doc,p.win,reply(payload()),{now:clock});
  assert.equal(p.get('s-q').value,'ㅅㅅㅈㅈ');
  assert.deepEqual(p.rows(),['삼성전자우']);
  assert.equal(p.chip('우선주').attributes['aria-pressed'],'true');
  p.chip('전체').fire('click');
  assert.deepEqual(p.rows(),['삼성전자','삼성전자우']);
  const other=page({href:'https://desk.test/stocks.html?show=nope'});
  await startStocks(other.doc,other.win,reply(payload()),{now:clock});
  assert.equal(other.chip('전체').attributes['aria-pressed'],'true');
  assert.equal(other.rows().length,15);
});

test('처음에는 30종목만 그리고 더 보기는 이어 붙이며 새로 나온 첫 줄로 초점을 옮긴다',async()=>{
  const p=page(),many=Array.from({length:95},(_,i)=>[String(100000+i*10),'종목'+i]);
  await startStocks(p.doc,p.win,reply(payload({rows:{KOSPI:many,KOSDAQ:[['200000','하나']],KONEX:[['300000','둘']]}})),{now:clock});
  assert.equal(p.rows().length,30);
  assert.equal(p.get('s-count').textContent,'97종목 중 30종목 표시');
  const first=p.get('s-list').children[0];
  p.get('s-more').fire('click');
  assert.equal(p.rows().length,60);
  assert.equal(p.get('s-list').children[0],first);
  assert.equal(p.get('s-list').children[30].focused,1);
  p.get('s-more').fire('click');
  assert.equal(p.rows().length,90);
  assert.equal(p.get('s-more').textContent,'7종목 더 보기');
  p.get('s-more').fire('click');
  assert.equal(p.rows().length,97);
  assert.equal(p.get('s-more').hidden,true);
});

test('별표는 다시 열어도 남고, 저장이 막힌 브라우저에서도 검색과 별표가 동작한다고 솔직히 알린다',async()=>{
  const local=new Map(),p=page({local});
  await startStocks(p.doc,p.win,reply(payload()),{now:clock});
  const row=p.get('s-list').children.find(item=>item.dataset.symbol==='005380');
  p.parts(row,'s-star').fire('click');
  assert.equal(p.parts(row,'s-star').attributes['aria-pressed'],'true');
  assert.equal(p.chip('관심').children[1].textContent,'1');
  const again=page({local});
  await startStocks(again.doc,again.win,reply(payload()),{now:clock});
  assert.equal(again.rows()[0],'현대차');
  again.chip('관심').fire('click');
  assert.deepEqual(again.rows(),['현대차']);
  const blocked=page({blocked:true});
  await startStocks(blocked.doc,blocked.win,reply(payload()),{now:clock});
  assert.equal(blocked.rows().length,15);
  blocked.parts(blocked.get('s-list').children[0],'s-star').fire('click');
  assert.equal(blocked.chip('관심').children[1].textContent,'1');
  assert.match(blocked.get('s-watch-note').textContent,/저장을 막아서/);
});

test('내 결과 파일의 종목만 보유와 상세항목 링크가 붙고, 예시 데이터는 보유로 보이지 않는다',async()=>{
  const demo=page();
  await startStocks(demo.doc,demo.win,reply(payload()),{now:clock});
  assert.equal(demo.chip('보유'),undefined);
  assert.ok(demo.get('s-list').children.every(row=>!demo.parts(row,'s-link')));
  for(const file of [demoInput(clock()),{...demoInput(clock()+10*86400000),demo:false}]){
    const imported=page({session:{[storageKey]:JSON.stringify(file)}});
    await startStocks(imported.doc,imported.win,reply(payload()),{now:clock});
    assert.equal(imported.chip('보유'),undefined);
  }
  const p=page({session:{[storageKey]:JSON.stringify({...demoInput(clock()),demo:false})}});
  await startStocks(p.doc,p.win,reply(payload()),{now:clock});
  const row=p.get('s-list').children.find(item=>item.dataset.symbol==='005930');
  assert.equal(p.parts(row,'s-link').href,'/detail.html?code=005930');
  assert.deepEqual(p.parts(row,'s-tags').children.map(tag=>tag.textContent),['보유']);
  assert.ok(p.chip('보유'));
});

test('대시보드에서 이 기기에 계속 보관을 켜면 기록이 탭에서 옮겨 가도 보유 표시가 남고, 다른 탭에서 지우면 함께 사라진다',async()=>{
  const p=page({local:new Map([[storageKey,JSON.stringify({...demoInput(clock()),demo:false})]])});
  await startStocks(p.doc,p.win,reply(payload()),{now:clock});
  const held=()=>p.get('s-list').children.find(item=>item.dataset.symbol==='005930');
  assert.ok(p.chip('보유'));
  assert.equal(p.parts(held(),'s-link').href,'/detail.html?code=005930');
  p.chip('보유').fire('click');
  p.local.delete(storageKey);p.emit('storage',{key:storageKey});
  assert.equal(p.chip('보유'),undefined);
  assert.equal(p.parts(held(),'s-link'),undefined);
  assert.equal(p.chip('전체').attributes['aria-pressed'],'true');
  assert.match(await readFile(new URL('../public/stocks.html',import.meta.url),'utf8'),/보유 표시는[^<]*계속 보관/);
});

test('실패, 오프라인, 일부 시장 누락을 구분해 알리고 다시 시도하면 회복한다',async()=>{
  const p=page({online:false});let calls=0;
  const get=async()=>{calls++;if(calls===1)throw TypeError('offline');
    return Response.json(calls===2?payload({dates:{KOSPI:day,KONEX:day},rows:{KOSPI:[['005930','삼성전자']],KONEX:[['000440','코넥스기업']]}}):payload());};
  await startStocks(p.doc,p.win,get,{now:clock});
  assert.match(p.get('s-state-text').textContent,/연결이 끊겨/);
  assert.equal(p.get('s-count').textContent,'목록이 없어 검색할 수 없어요.');
  assert.equal(p.get('s-state').hidden,false);
  p.win.navigator.onLine=true;p.emit('online');
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(calls,2);
  assert.match(p.get('s-state-text').textContent,/^코스닥 목록을 받지 못했어요/);
  p.get('s-q').value='하나스팩';p.get('s-q').fire('input');p.flush();
  assert.match(p.get('s-hint').textContent,/받지 못한 시장/);
  p.get('s-retry').fire('click');
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(p.get('s-state').hidden,true);
  assert.deepEqual(p.rows(),['하나스팩25호']);
});

test('화면 파일은 같은 메뉴를 쓰고 외부 주소와 인라인 스크립트가 없다',async()=>{
  const html=await readFile(new URL('../public/stocks.html',import.meta.url),'utf8');
  const menu=html.match(/<nav class="site-nav"[^>]*>(.*?)<\/nav>/s)[1];
  assert.deepEqual([...menu.matchAll(/href="([^"]+)"/g)].map(match=>match[1]),['/','/detail.html','/stocks.html','/upgrade.html']);
  assert.match(menu,/href="\/stocks\.html" aria-current="page"/);
  assert.doesNotMatch(html,/(?:src|href)="https?:/);
  assert.doesNotMatch(html,/<script(?![^>]*\bsrc=)[^>]*>/);
  const script=await readFile(new URL('../public/stocks.js',import.meta.url),'utf8');
  assert.doesNotMatch(script,/innerHTML|insertAdjacentHTML/);
  const ids=[...script.matchAll(/\$\('([^']+)'\)/g)].map(match=>match[1]);
  for(const id of new Set(ids))assert.ok(html.includes(`id="${id}"`),id);
});

test('new smaller complete board removes delisted names and refreshes risk; failed/older boards are visibly stale',async()=>{
 const old=payload({dates:{KOSPI:'2026-12-23',KOSDAQ:'2026-12-23',KONEX:'2026-12-23'},rows:{KOSPI:[['900001','합성 폐지'],['900002','합성 유지']],KOSDAQ:[['900003','합성 코스닥']],KONEX:[['900004','합성 코넥스']]}});
 const newer=payload({rows:{KOSPI:[['900002','합성 유지',0,0]],KOSDAQ:old.rows.KOSDAQ,KONEX:old.rows.KONEX}});
 const partial=payload({dates:{KOSPI:'2026-12-28',KONEX:'2026-12-28'},rows:{KOSPI:[['900002','합성 유지',0,1]],KONEX:old.rows.KONEX}});
 const responses=[old,newer,partial,old];const p=page();
 await startStocks(p.doc,p.win,async()=>Response.json(responses.shift()),{now:()=>Date.parse("2026-12-28T02:00:00Z")});
 const retry=async()=>{p.get('s-retry').fire('click');await new Promise(r=>setImmediate(r));};
 const row=code=>p.get('s-list').children.find(item=>item.dataset.symbol===code);
 const tags=code=>p.parts(row(code),'s-tags').children.map(x=>x.textContent);
 assert.ok(row('900001'));assert.ok(!tags('900002').includes('거래정지'));
 await retry();assert.equal(row('900001'),undefined);assert.ok(tags('900002').includes('거래정지 (이전)'));assert.equal(p.get('s-count').textContent,'3종목');
 await retry();assert.equal(row('900001'),undefined);assert.ok(tags('900002').includes('관리종목'));assert.ok(!tags('900002').includes('거래정지'));
 assert.ok(tags('900003').includes('이전 목록'));assert.match(p.get('s-state-text').textContent,/코스닥 최신 목록을 확인하지 못해/);
 await retry();assert.ok(!row('900001'));assert.ok(tags('900002').includes('관리종목 (이전)'));
 assert.match(p.get('s-state-text').textContent,/코스피.*최신 목록/);
});
test('removing the only starred stock in the watch filter redraws rows, count and focus immediately',async()=>{
 const local=new Map([[watchKey,JSON.stringify({version:1,items:[{symbol:'005930',name:'삼성전자'}]})]]);
 const p=page({local,href:'https://desk.test/stocks.html?show=watch'});
 await startStocks(p.doc,p.win,reply(payload()),{now:clock});
 assert.deepEqual(p.rows(),['삼성전자']);assert.equal(p.get('s-count').textContent,'1종목');
 p.parts(p.get('s-list').children[0],'s-star').fire('click');
 assert.deepEqual(p.rows(),[]);assert.equal(p.get('s-count').textContent,'0종목');
 assert.equal(p.chip('관심').children[1].textContent,'0');assert.equal(p.chip('관심').focused,1);
 assert.match(p.get('s-hint').textContent,/아직 관심 종목이 없어요/);
});
test('remove a paginated watch row and focus the next actionable star',async()=>{
 const names=Array.from({length:31},(_,i)=>[String(910000+i),'합성 '+i]);
 const local=new Map([[watchKey,JSON.stringify({version:1,items:names.map(([symbol,name])=>({symbol,name}))})]]);
 const p=page({local,href:'https://desk.test/stocks.html?show=watch'});
 await startStocks(p.doc,p.win,reply(payload({rows:{KOSPI:names,KOSDAQ:[['920001','다른']],KONEX:[['920002','또 다른']]}})),{now:clock});
 p.get('s-more').fire('click');assert.equal(p.rows().length,31);
 const removed=p.get('s-list').children[29],code=removed.dataset.symbol;
 p.parts(removed,'s-star').fire('click');
 assert.equal(p.rows().length,30);assert.ok(!p.get('s-list').children.some(r=>r.dataset.symbol===code));
 assert.equal(p.get('s-count').textContent,'30종목');assert.equal(p.get('s-more').hidden,true);
 assert.equal(p.parts(p.get('s-list').children[29],'s-star').focused,1);
});

const driver=process.env.MARKET_DESK_PLAYWRIGHT_MODULE;
test('actual mobile catalogue refresh and watch removal preserve accurate count and keyboard focus',{skip:!driver,timeout:60000},async t=>{
 const {chromium}=await import(driver),browser=await chromium.launch({...process.env.MARKET_DESK_CHROMIUM&&{executablePath:process.env.MARKET_DESK_CHROMIUM}});
 t.after(()=>browser.close());const ctx=await browser.newContext({viewport:{width:320,height:700},reducedMotion:'reduce'}),p=await ctx.newPage(),errors=[];
 p.on('pageerror',e=>errors.push(e.message));
 const original=payload({dates:{KOSPI:'2026-12-23',KOSDAQ:'2026-12-23',KONEX:'2026-12-23'},rows:{KOSPI:[['900001','합성 폐지'],['900002','합성 유지']],KOSDAQ:[['900003','합성 코스닥']],KONEX:[['900004','합성 코넥스']]}});
 const newer=payload({rows:{KOSPI:[['900002','합성 유지',0,0]],KOSDAQ:original.rows.KOSDAQ,KONEX:original.rows.KONEX}});
 let n=0;await ctx.route('**/*',async route=>{
  const u=new URL(route.request().url());if(u.origin!=='https://desk.test')return route.abort();
  if(u.pathname==='/api/universe')return route.fulfill({contentType:'application/json',body:JSON.stringify(n++?newer:original)});
  if(u.pathname==='/api/market')return route.fulfill({contentType:'application/json',body:JSON.stringify({state:'unavailable'})});
  const types={'.html':'text/html','.js':'text/javascript','.css':'text/css','.svg':'image/svg+xml','.woff2':'font/woff2','.webp':'image/webp','.png':'image/png'};
  const ext=u.pathname.slice(u.pathname.lastIndexOf('.')),body=await readFile(new URL('../public'+u.pathname,import.meta.url)).catch(()=>null);
  return body?route.fulfill({body,contentType:types[ext]||'application/octet-stream'}):route.fulfill({status:404,body:'missing'});
 });
 await p.goto('https://desk.test/stocks.html');await p.locator('[data-symbol="900001"]').waitFor();
 await p.locator('#s-refresh').click();await p.locator('[data-symbol="900001"]').waitFor({state:'detached'});
 const kept=p.locator('[data-symbol="900002"]');assert.match(await kept.locator('.s-tags').innerText(),/거래정지/);
 await kept.locator('.s-star').click();await p.getByRole('button',{name:'관심 1종목'}).click();
 assert.equal(await p.locator('#s-count').innerText(),'1종목');await kept.locator('.s-star').focus();await kept.locator('.s-star').press('Enter');
 assert.equal(await p.locator('#s-list .s-row').count(),0);assert.equal(await p.locator('#s-count').innerText(),'0종목');
 assert.equal(await p.evaluate(()=>document.activeElement.getAttribute('aria-label')),'관심 0종목');
 assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));assert.deepEqual(errors,[]);await ctx.close();
});

test('미래 거래일 목록은 위험 상태를 가리지 않고 오늘의 응답으로 회복한다',async()=>{
 const now=()=>Date.parse('2026-12-28T02:00:00Z'),p=page();
 const future=payload({dates:{KOSPI:'2026-12-29',KOSDAQ:day,KONEX:day}});
 const actual=payload({dates:{KOSPI:'2026-12-28',KOSDAQ:day,KONEX:day},rows:{...payload().rows,KOSPI:[['005930','삼성전자',0,0]]}});
 const replies=[future,actual,future];await startStocks(p.doc,p.win,async()=>Response.json(replies.shift()),{now});
 assert.ok(!p.rows().includes('삼성전자'));assert.match(p.get('s-state-text').textContent,/코스피 목록을 받지 못/);
 const refresh=async()=>{p.get('s-refresh').fire('click');await new Promise(resolve=>setImmediate(resolve));};
 await refresh();let row=p.get('s-list').children.find(i=>i.dataset.symbol==='005930');assert.ok(row);assert.ok(p.parts(row,'s-tags').children.some(v=>v.textContent==='거래정지'));
 await refresh();row=p.get('s-list').children.find(i=>i.dataset.symbol==='005930');assert.ok(p.parts(row,'s-tags').children.some(v=>v.textContent==='거래정지 (이전)'));assert.match(p.get('s-state-text').textContent,/코스피.*최신 목록/);
});

test('actual phone quarantines future catalog and demo/future paper holdings',{skip:!driver,timeout:60000},async t=>{
 const {chromium}=await import(driver),browser=await chromium.launch({...process.env.MARKET_DESK_CHROMIUM&&{executablePath:process.env.MARKET_DESK_CHROMIUM}});
 t.after(()=>browser.close());
 const ctx=await browser.newContext({viewport:{width:390,height:844},timezoneId:'Asia/Seoul'}),p=await ctx.newPage(),errors=[];
 p.on('pageerror',e=>errors.push(e.message));await p.clock.setFixedTime(new Date('2026-12-28T02:00:00Z'));
 const old=payload({dates:{KOSPI:'2026-12-29',KOSDAQ:day,KONEX:day}});
 const actual=payload({dates:{KOSPI:'2026-12-28',KOSDAQ:day,KONEX:day},rows:{...payload().rows,KOSPI:[['005930','삼성전자',0,0]]}});
 let n=0;await ctx.route('**/*',async r=>{
  const u=new URL(r.request().url());if(u.origin!=='https://desk.test')return r.abort();
  if(u.pathname==='/api/universe')return r.fulfill({contentType:'application/json',body:JSON.stringify(n++===0?old:actual)});
  if(u.pathname==='/api/market')return r.fulfill({contentType:'application/json',body:JSON.stringify({state:'off'})});
  const types={'.html':'text/html','.js':'text/javascript','.css':'text/css','.svg':'image/svg+xml','.woff2':'font/woff2','.webp':'image/webp','.png':'image/png'};
  const f=await readFile(new URL('../public'+u.pathname,import.meta.url)).catch(()=>null);return f?r.fulfill({body:f,contentType:types[u.pathname.slice(u.pathname.lastIndexOf('.'))]||'application/octet-stream'}):r.fulfill({status:404,body:'missing'});
 });
 const past=demoInput(Date.parse('2026-12-28T02:00:00Z')),future={...demoInput(Date.parse('2027-01-06T02:00:00Z')),demo:false};
 await p.addInitScript(({key,file})=>sessionStorage.setItem(key,JSON.stringify(file)),{key:storageKey,file:past});
 await p.goto('https://desk.test/stocks.html');await p.locator('[data-symbol="123450"]').waitFor();
 assert.equal(await p.locator('[data-symbol="005930"]').count(),0);
 assert.match(await p.locator('#s-state-text').innerText(),/코스피 목록을 받지 못/);
 await p.locator('#s-refresh').click();const row=p.locator('[data-symbol="005930"]');await row.waitFor();
 assert.match(await row.locator('.s-tags').innerText(),/거래정지/);
 assert.doesNotMatch(await row.locator('.s-tags').innerText(),/보유/);
 for(const [file,held] of [[future,false],[{...past,demo:false},true]]){
  await p.evaluate(({key,file})=>{sessionStorage.setItem(key,JSON.stringify(file));dispatchEvent(new Event('focus'));},{key:storageKey,file});
  assert.equal((await row.locator('.s-tags').innerText()).includes('보유'),held);
 }
 assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));assert.deepEqual(errors,[]);await ctx.close();
});

test('actual phone hides now-future accepted quote after a clock correction and recovers',{skip:!driver,timeout:60000},async t=>{
 const {chromium}=await import(driver),browser=await chromium.launch({...process.env.MARKET_DESK_CHROMIUM&&{executablePath:process.env.MARKET_DESK_CHROMIUM}});
 t.after(()=>browser.close());const ctx=await browser.newContext({viewport:{width:390,height:844},timezoneId:'Asia/Seoul'}),p=await ctx.newPage(),errors=[];
 p.on('pageerror',e=>errors.push(e.message));await p.clock.install({time:new Date('2026-12-28T02:00:00Z')});
 let n=0;await ctx.route('**/*',async r=>{
  const u=new URL(r.request().url());if(u.origin!=='https://desk.test')return r.abort();
  if(u.pathname==='/api/universe')return r.fulfill({json:payload({dates:{KOSPI:'2026-12-28',KOSDAQ:day,KONEX:day}})});
  if(u.pathname==='/api/market'){
   const first=n++===0,price=first?12000:10000,change=first?2000:0,rate=first?20:0;
   if(!first)await new Promise(resolve=>setTimeout(resolve,500));
   return r.fulfill({json:{state:'ok',session:'open',fetchedAt:first?'2026-12-28T02:00:00Z':'2026-12-28T01:00:00Z',quotes:{'005930':{price,change,rate}}}});
  }
  const types={'.html':'text/html','.js':'text/javascript','.css':'text/css','.svg':'image/svg+xml','.woff2':'font/woff2','.webp':'image/webp','.png':'image/png'};
  const f=await readFile(new URL('../public'+u.pathname,import.meta.url)).catch(()=>null);return f?r.fulfill({body:f,contentType:types[u.pathname.slice(u.pathname.lastIndexOf('.'))]||'application/octet-stream'}):r.fulfill({status:404,body:'missing'});
 });
 await p.goto('https://desk.test/stocks.html?q=005930');const row=p.locator('[data-symbol="005930"]');await row.waitFor();await row.getByText('12,000',{exact:true}).waitFor();
 await p.clock.setSystemTime(new Date('2026-12-28T01:00:00Z'));await p.locator('#s-refresh').click();
 assert.doesNotMatch(await row.innerText(),/12,000/);assert.equal(await p.locator('#s-source').isVisible(),false);assert.match(await p.locator('#s-quote-note').innerText(),/현재보다 뒤/);
 await row.getByText('10,000',{exact:true}).waitFor();assert.match(await p.locator('#s-source').innerText(),/10:00 조회/);assert.doesNotMatch(await p.locator('#s-quote-note').innerText(),/현재보다 뒤|이전 조회 시각/);
 assert.equal(n,2);assert.deepEqual(errors,[]);await ctx.close();
});

test('a catalog accepted yesterday is quarantined if the device clock is corrected backward',()=>{
 const current=Date.parse('2026-12-28T02:00:00Z'),corrected=Date.parse('2026-12-27T02:00:00Z');
 const later=readUniverse(payload({dates:{KOSPI:'2026-12-28',KOSDAQ:day,KONEX:day}}),{now:current});
 const stripped=pruneFutureUniverse(later,corrected);
 assert.equal(stripped.boards[0].count,null);assert.equal(stripped.boards[0].asOf,null);assert.equal(stripped.boards[0].future,true);
 assert.ok(!stripped.stocks.some(x=>x.market==='KOSPI'));assert.ok(stripped.stocks.some(x=>x.market==='KOSDAQ'));
 const newDay=readUniverse(payload({dates:{KOSPI:'2026-12-27',KOSDAQ:day,KONEX:day},rows:{...payload().rows,KOSPI:[['005930','삼성전자',0,0]]}}),{now:corrected});
 const merged=mergeUniverse(later,newDay,{now:corrected});
 assert.equal(merged.boards[0].asOf,'2026-12-27');assert.equal(merged.stocks.find(x=>x.symbol==='005930').risk.label,'거래정지');
});
test('actual phone clears a now-future catalog and accepts verified corrected-day halt status',{skip:!driver,timeout:60000},async t=>{
 const {chromium}=await import(driver),browser=await chromium.launch({...process.env.MARKET_DESK_CHROMIUM&&{executablePath:process.env.MARKET_DESK_CHROMIUM}});t.after(()=>browser.close());
 const ctx=await browser.newContext({viewport:{width:390,height:844},timezoneId:'Asia/Seoul'}),p=await ctx.newPage(),errors=[];p.on('pageerror',e=>errors.push(e.message));
 await p.clock.install({time:new Date('2026-12-28T02:00:00Z')});
 let n=0;await ctx.route('**/*',async r=>{
  const u=new URL(r.request().url());if(u.origin!=='https://desk.test')return r.abort();
  if(u.pathname==='/api/universe'){
    const first=n++===0;if(!first)await new Promise(resolve=>setTimeout(resolve,500));
    return r.fulfill({json:first?payload({dates:{KOSPI:'2026-12-28',KOSDAQ:day,KONEX:day}}):payload({dates:{KOSPI:'2026-12-27',KOSDAQ:day,KONEX:day},rows:{...payload().rows,KOSPI:[['005930','삼성전자',0,0]]}})});
  }
  if(u.pathname==='/api/market')return r.fulfill({json:{state:'off'}});
  const types={'.html':'text/html','.js':'text/javascript','.css':'text/css','.svg':'image/svg+xml','.woff2':'font/woff2','.webp':'image/webp','.png':'image/png'};
  const f=await readFile(new URL('../public'+u.pathname,import.meta.url)).catch(()=>null);return f?r.fulfill({body:f,contentType:types[u.pathname.slice(u.pathname.lastIndexOf('.'))]||'application/octet-stream'}):r.fulfill({status:404,body:'missing'});
 });
 await p.goto('https://desk.test/stocks.html?q=005930');const row=p.locator('[data-symbol="005930"]');await row.waitFor();
 await p.clock.setSystemTime(new Date('2026-12-27T02:00:00Z'));await p.locator('#s-refresh').click();
 assert.equal(await row.count(),0);assert.match(await p.locator('#s-state-text').innerText(),/기기 날짜보다 뒤/);
 await row.locator('.s-tags').filter({hasText:'거래정지'}).waitFor();assert.equal(await p.locator('#s-state').isVisible(),false);
 assert.deepEqual(errors,[]);await ctx.close();
});

test('simultaneous duplicate identities quarantine both market evidence and cached listing until both boards recheck',()=>{
 const now=Date.parse(day+'T02:00:00Z'),dupe='900001';
 const good=payload({rows:{KOSPI:[[dupe,'가상 A'],['900002','가상 B']],KOSDAQ:[['900003','가상 C']],KONEX:[['900004','가상 D']]}});
 const bad=payload({rows:{...good.rows,KOSDAQ:[[dupe,'가상 A',0,0],['900003','가상 C']]}});
 const first=readUniverse(good,{now}),second=readUniverse(bad,{now});
 assert.deepEqual(second.conflicts,[{symbol:dupe,markets:['KOSPI','KOSDAQ']}]);assert.ok(!second.stocks.some(r=>r.symbol===dupe));assert.equal(second.boards[0].complete,false);assert.equal(second.boards[1].complete,false);assert.equal(second.boards[2].complete,true);
 const merged=mergeUniverse(first,second,{now});assert.ok(!merged.stocks.some(r=>r.symbol===dupe));assert.equal(merged.boards[0].complete,false);
 const half=readUniverse(payload({rows:{KOSPI:good.rows.KOSPI,KONEX:good.rows.KONEX},dates:{KOSPI:day,KONEX:day}}),{now});
 const pending=mergeUniverse(merged,half,{now});assert.ok(!pending.stocks.some(r=>r.symbol===dupe));assert.equal(pending.boards[0].complete,false);
 const corrected=readUniverse(payload({rows:{KOSPI:[['900002','가상 B']],KOSDAQ:[[dupe,'가상 A',0,0],['900003','가상 C']],KONEX:good.rows.KONEX}}),{now});
 const restored=mergeUniverse(pending,corrected,{now});assert.equal(restored.conflicts,undefined);assert.equal(restored.stocks.find(r=>r.symbol===dupe).risk.label,'거래정지');assert.equal(restored.stocks.find(r=>r.symbol===dupe).market,'KOSDAQ');
 const within=readUniverse(payload({rows:{...good.rows,KOSPI:[[dupe,'가상 A'],[dupe,'가상 A',0,0],['900002','가상 B']]}}),{now});assert.ok(!within.stocks.find(r=>r.symbol===dupe));assert.equal(within.boards[0].complete,false);
});
test('actual phone omits ambiguous listing and never presents the prior unflagged status or quote',{skip:!driver,timeout:40000},async t=>{
 const {chromium}=await import(driver),browser=await chromium.launch({executablePath:process.env.MARKET_DESK_CHROMIUM});t.after(()=>browser.close());
 const p=await browser.newPage({viewport:{width:390,height:844}}),errors=[];p.on('pageerror',e=>errors.push(e.message));await p.clock.setFixedTime(new Date(day+'T02:00:00Z'));
 const symbol='900001',good=payload({rows:{KOSPI:[[symbol,'가상 A'],['900002','가상 B']],KOSDAQ:[['900003','가상 C']],KONEX:[['900004','가상 D']]}});
 const bad=payload({rows:{...good.rows,KOSDAQ:[[symbol,'가상 A',0,0],['900003','가상 C']]}});
 let n=0;await p.route('**/*',async r=>{const u=new URL(r.request().url());if(u.origin!=='https://desk.test')return r.abort();if(u.pathname==='/api/universe')return r.fulfill({json:n++===0?good:bad});if(u.pathname==='/api/market')return r.fulfill({json:{state:'off'}});
 const f=await readFile(new URL('../public'+u.pathname,import.meta.url)).catch(()=>null),types={html:'text/html',js:'text/javascript',css:'text/css',svg:'image/svg+xml',webp:'image/webp'};return f?r.fulfill({body:f,contentType:types[u.pathname.split('.').at(-1)]??'application/octet-stream'}):r.fulfill({status:404});});
 await p.goto('https://desk.test/stocks.html?q='+symbol);const row=p.locator('[data-symbol="'+symbol+'"]');await row.waitFor();
 await row.getByRole('button').click();await p.locator('#s-refresh').click();await row.waitFor({state:'detached'});
 assert.match(await p.locator('#s-state-text').innerText(),/종목코드 중복 1개.*상장 시장·위험 상태/);assert.match(await p.locator('#s-info').innerText(),/코스피.*이전 목록/s);
 // The user's existing watch entry remains, but it cannot turn into an eligible quote or a known market.
 await p.getByRole('button',{name:/관심/}).first().click();await row.waitFor();assert.match(await row.innerText(),/상장 시장·위험 상태 미확인/);assert.doesNotMatch(await row.innerText(),/코스피|코스닥/);assert.deepEqual(errors,[]);
});

test('old but structurally complete board becomes stale at known session open, not holiday or delayed pre-open',()=>{
 const at=s=>Date.parse(s+'+09:00'),old=payload(),before=at('2026-12-28T08:59:59'),open=at('2026-12-28T09:00:00');
 assert.equal(requiredCatalogDay(before),day);assert.equal(requiredCatalogDay(open),'2026-12-28');
 assert.equal(requiredCatalogDay(at('2026-12-25T11:00:00')),day);
 assert.equal(requiredCatalogDay(at('2027-01-04T09:00:00')),'2026-12-30');assert.equal(requiredCatalogDay(at('2027-01-04T10:00:00')),'2027-01-04');
 assert.equal(requiredCatalogDay(at('2029-01-04T11:00:00')),null);
 const current=readUniverse(old,{now:before});assert.equal(current.state,'complete');
 const aged=pruneFutureUniverse(current,open),first=readUniverse(old,{now:open});assert.equal(first.state,'partial');assert.ok(first.boards.every(b=>b.complete&&b.stale));assert.ok(first.stocks.filter(r=>!r.reference).every(r=>r.catalogStale));
 assert.deepEqual(aged,first);
 const fresh=readUniverse(payload({dates:{KOSPI:'2026-12-28',KOSDAQ:'2026-12-28',KONEX:'2026-12-28'}}),{now:open});
 const merged=mergeUniverse(aged,fresh,{now:open});assert.equal(merged.state,'complete');assert.ok(merged.stocks.filter(r=>!r.reference).every(r=>!r.catalogStale));
});

test('actual phone flags old risk at first load and after opening while a fresh catalogue clears it',{skip:!driver,timeout:45000},async t=>{
 const {chromium}=await import(driver),browser=await chromium.launch({executablePath:process.env.MARKET_DESK_CHROMIUM});t.after(()=>browser.close());
 const p=await browser.newPage({viewport:{width:390,height:844}}),errors=[];p.on('pageerror',e=>errors.push(e.message));
 const symbol='900001',old=payload({rows:{KOSPI:[[symbol,'가상 주식',0,0]],KOSDAQ:[['900003','가상 C']],KONEX:[['900004','가상 D']]}}),fresh=payload({...old,dates:{KOSPI:'2026-12-28',KOSDAQ:'2026-12-28',KONEX:'2026-12-28'}});let current=false;
 await p.route('**/*',async r=>{const u=new URL(r.request().url());if(u.origin!=='https://desk.test')return r.abort();if(u.pathname==='/api/universe')return r.fulfill({json:current?fresh:old});if(u.pathname==='/api/market'){
  const fetchedAt='2026-12-28T02:00:00Z';return r.fulfill({json:{state:'ok',session:'open',fetchedAt,quotes:{[symbol]:{price:11000,change:1000,rate:10,prevClose:10000}},missing:[]}});
 }const f=await readFile(new URL('../public'+u.pathname,import.meta.url)).catch(()=>null),types={html:'text/html',js:'text/javascript',css:'text/css',svg:'image/svg+xml',webp:'image/webp'};return f?r.fulfill({body:f,contentType:types[u.pathname.split('.').at(-1)]??'application/octet-stream'}):r.fulfill({status:404});});
 await p.clock.install({time:new Date('2026-12-28T01:59:45+09:00')});await p.goto('https://desk.test/stocks.html?q='+symbol);const row=p.locator('[data-symbol="'+symbol+'"]');await row.waitFor();assert.equal(await p.locator('#s-state').isVisible(),false);
 await p.clock.setSystemTime(new Date('2026-12-28T11:00:00+09:00'));await p.clock.runFor(16000);await row.filter({hasText:'거래정지 (이전)'}).waitFor();assert.match(await p.locator('#s-state-text').innerText(),/위험 상태도 최신 확인/);
 await p.reload();await row.filter({hasText:'거래정지 (이전)'}).waitFor();assert.match(await p.locator('#s-state-text').innerText(),/최신 목록/);
 current=true;await p.locator('#s-refresh').click();await p.waitForFunction(()=>!document.querySelector('#s-state-text')?.textContent);assert.doesNotMatch(await row.innerText(),/거래정지 \(이전\)/);assert.match(await row.innerText(),/거래정지/);assert.deepEqual(errors,[]);
});
