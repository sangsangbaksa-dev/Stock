// 종목 검색: 상장 목록을 한 번 받아 이 화면 안에서 이름·초성·코드로 찾는다.
// 현재가는 한국투자증권 연결이 있을 때만 보이는 줄에 덧붙이고, 없으면 목록만 그대로 둔다.
import {currentView,recordStore,storageKey} from './site-data.js';
import {exchangeBoards} from './market-scope.js';
import {krxKnown,krxOpenAt,isKrxSession,lastCompletedKrxSession} from './krx-sessions.js';
import {loadMarket,marketQuery,marketTime,futureMarketTime,maxCodes,quoteOf,marketOrderConflict,marketOrderNote,quoteEvidence} from './market-live.js';

export const watchKey='market-desk:watchlist';
const listUrl='/api/universe?format=compact';
// 한 쪽이 시세 한 번에 받을 수 있는 묶음과 같아서, 보이는 줄에 가격이 반만 붙는 일이 없다.
const pageSize=maxCodes, maxWatch=300;
const quoteWait=600, quoteFresh=60000;
const boardNames={KOSPI:'코스피',KOSDAQ:'코스닥',KONEX:'코넥스'};
const collator=new Intl.Collator('ko',{numeric:true});
const number=new Intl.NumberFormat('ko-KR');
const isSymbol=value=>typeof value==='string'&&/^[0-9A-Z]{6}$/.test(value);

// ── 한글 처리 ───────────────────────────────────────────────
const initials=[...'ㄱㄲㄴㄷㄸㄹㅁㅂㅃㅅㅆㅇㅈㅉㅊㅋㅌㅍㅎ'];
const finals=['','ㄱ','ㄲ','ㄱㅅ','ㄴ','ㄴㅈ','ㄴㅎ','ㄷ','ㄹ','ㄹㄱ','ㄹㅁ','ㄹㅂ','ㄹㅅ','ㄹㅌ','ㄹㅍ','ㄹㅎ','ㅁ','ㅂ','ㅂㅅ','ㅅ','ㅆ','ㅇ','ㅈ','ㅊ','ㅋ','ㅌ','ㅍ','ㅎ'];
// 초성만 이어 치면 윈도우 입력기는 ㄱㅅ을 ㄳ 한 글자로 묶는다.
const clusters={ㄳ:'ㄱㅅ',ㄵ:'ㄴㅈ',ㄶ:'ㄴㅎ',ㄺ:'ㄹㄱ',ㄻ:'ㄹㅁ',ㄼ:'ㄹㅂ',ㄽ:'ㄹㅅ',ㄾ:'ㄹㅌ',ㄿ:'ㄹㅍ',ㅀ:'ㄹㅎ',ㅄ:'ㅂㅅ'};
const syllable=ch=>{const n=ch.charCodeAt(0)-0xAC00;return n>=0&&n<11172?n:-1;};
const initialOf=ch=>{const n=syllable(ch);return n<0?'':initials[Math.floor(n/588)];};
const openForm=ch=>{const n=syllable(ch);return n<0?ch:String.fromCharCode(0xAC00+n-n%28);};

export function normalize(value){
  return String(value??'').replace(/[ㄳㄵㄶㄺㄻㄼㄽㄾㄿㅀㅄ]/gu,ch=>clusters[ch]).normalize('NFKC')
    .replace(/[\u1100-\u1112]/gu,ch=>initials[ch.charCodeAt(0)-0x1100])
    .toUpperCase().replace(/[\s\-·.,&()_/']+/gu,'');
}
export const choseong=value=>[...normalize(value)].map(ch=>initialOf(ch)||ch).join('');

// 상장 이름은 한글과 영문 표기가 섞여 있다(NAVER, 삼성에스디에스, POSCO홀딩스와 포스코퓨처엠).
const spellings=[['네이버','NAVER'],['케이티앤지','KTG'],['포스코','POSCO'],['POSCO','포스코'],['에스디에스','SDS'],['SDS','에스디에스'],['에스디아이','SDI'],
  ['에스케이','SK'],['엘지','LG'],['케이티','KT'],['지에스','GS'],['씨제이','CJ'],['엘에스','LS'],['에이치디','HD'],['케이비','KB'],['디비','DB'],
  ['현대자동차','현대차'],['기아차','기아']];
function spellingForms(query){
  const forms=[query];
  for(const [from,to] of spellings)for(const form of [...forms]){
    const next=form.includes(from)?form.replace(from,to):null;
    if(next&&!forms.includes(next)&&forms.length<6)forms.push(next);
  }
  return forms;
}

function matchesAt(name,query,start,loose){
  for(let i=0;i<query.length;i++){
    const want=query[i],have=name[start+i];
    if(want===have||initialOf(have)===want)continue;
    // 입력 중인 마지막 글자는 받침이 아직 없을 수 있다: 삼서 → 삼성.
    if(loose&&i===query.length-1&&syllable(want)>=0&&openForm(have)===want)continue;
    return false;
  }
  return true;
}
function nameRank(name,query,loose){
  for(let i=0;i+query.length<=name.length;i++)if(matchesAt(name,query,i,loose))return i?2:name.length===query.length?0:1;
  return 9;
}
// 엑셀·증권사 표기(A005930)와 표준코드(KR7005930003)도 여섯 자리로 읽는다. 앞자리 0이 빠진 숫자는 채운다.
function codeForms(query){
  const forms=[query];
  const wrapped=query.match(/^A([0-9A-Z]{6})$/)?.[1]??query.match(/^KR7([0-9A-Z]{6})\d{3}$/)?.[1];
  if(wrapped)forms.push(wrapped);
  if(/^\d{1,5}$/.test(query))forms.push(query.padStart(6,'0'));
  return forms;
}
function codeRank(symbol,query,forms){
  if(forms.includes(symbol))return 0;
  if(symbol.startsWith(query))return 1;
  return query.length>=3&&symbol.includes(query)?3:9;
}

// 정확히 맞는 것 → 앞부분 일치 → 이름에 포함 → 코드에 포함. 같은 순위에서는 목록 순서(보통주 먼저, 가나다)를 지킨다.
export function searchStocks(stocks,input){
  const query=normalize(input);
  if(!query)return stocks;
  const run=(forms,loose)=>{
    const ranks=[[],[],[],[]],codes=codeForms(query);
    for(const row of stocks){
      let rank=codeRank(row.symbol,query,codes);
      for(const form of forms)if(rank)rank=Math.min(rank,nameRank(row.key,form,loose));
      ranks[rank]?.push(row);
    }
    return ranks.flat();
  };
  const found=run(spellingForms(query),false);
  if(found.length)return found;
  const loose=run([query],true);
  if(loose.length)return loose;
  // 다음 글자의 초성이 받침으로 붙은 순간: 현댗 → 현대ㅊ.
  const tail=finals[Math.max(0,syllable(query.at(-1)))%28];
  return tail?run([query.slice(0,-1)+openForm(query.at(-1))+tail],false):[];
}

// ── 목록 읽기 ───────────────────────────────────────────────
const stockRow=(symbol,name,extra)=>({symbol,name,key:normalize(name),market:null,kind:null,kindOrder:0,risk:null,reference:false,missing:false,...extra});
const validDay=value=>typeof value==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(value)&&Number.isFinite(Date.parse(value+'T00:00:00Z'))&&new Date(value+'T00:00:00Z').toISOString().slice(0,10)===value;
const orderStocks=(a,b)=>a.reference-b.reference||a.kindOrder-b.kindOrder||collator.compare(a.name,b.name)||a.symbol.localeCompare(b.symbol);
function assembleUniverse(stocks,boards,reference,conflicts=[]){
  stocks.sort(orderStocks);
  const listed=stocks.filter(row=>!row.reference).length;
  const kinds=[...new Set(stocks.filter(row=>!row.reference&&row.kind).sort((a,b)=>a.kindOrder-b.kindOrder).map(row=>row.kind))];
  return {stocks,boards,listed,kinds,reference:{...reference,count:stocks.length-listed},...(conflicts.length?{conflicts}:{}),
    state:!listed?'unavailable':boards.every(board=>board.complete&&!board.stale)?'complete':'partial'};
}
const seoulDayAt=now=>new Date(now+9*3600000).toISOString().slice(0,10);
// A complete response may still be a previous session's risk catalogue.
// On holidays or before the actual (possibly delayed) open, the last
// completed session is the latest necessary evidence.
export function requiredCatalogDay(now=Date.now()){
  if(!Number.isFinite(now)||Math.abs(now)>8640000000000000-9*3600000)return null;
  const day=seoulDayAt(now);
  if(day<krxKnown.from||day>krxKnown.to)return null;
  const expected=isKrxSession(day)&&now>=Date.parse(day+'T'+krxOpenAt(day)+':00+09:00')?day:lastCompletedKrxSession(now);
  return expected>=krxKnown.from?expected:null;
}
export function readUniverse(data,{now=Date.now()}={}){
  if(data?.version!==1||!data.rows||typeof data.rows!=='object'||!Array.isArray(data.kinds)||!Array.isArray(data.risks))throw Error('universe schema');
  const seen=new Set(),stocks=[],today=seoulDayAt(now),required=requiredCatalogDay(now);
  // A compact reply may itself be contradictory. Index all valid, nonfuture
  // listing identities before accepting any rows; the first board must not
  // hide a halted/managed row later in the same reply.
  const identity=new Map(),conflicted=new Map(),invalidBoards=new Set();
  for(const market of exchangeBoards){
    const reported=data.dates?.[market];
    if(validDay(reported)&&reported>today||!Array.isArray(data.rows[market]))continue;
    for(const item of data.rows[market])if(Array.isArray(item)&&isSymbol(item[0])){
      const symbol=item[0],prior=identity.get(symbol);
      if(prior!==undefined){
        const markets=conflicted.get(symbol)??new Set([prior]);markets.add(market);conflicted.set(symbol,markets);
        invalidBoards.add(prior);invalidBoards.add(market);
      }else identity.set(symbol,market);
    }
  }
  const conflicts=[...conflicted].map(([symbol,markets])=>({symbol,markets:[...markets]}));
  const add=(item,extra)=>{
    if(!Array.isArray(item)||!isSymbol(item[0])||typeof item[1]!=='string'||!item[1].trim()||seen.has(item[0])||conflicted.has(item[0]))return false;
    seen.add(item[0]);stocks.push(stockRow(item[0],item[1].trim(),extra(item)));return true;
  };
  const boards=exchangeBoards.map(market=>{
    const reported=data.dates?.[market],future=validDay(reported)&&reported>today;
    const rows=!future&&Array.isArray(data.rows[market])?data.rows[market]:null,before=stocks.length;
    let valid=!invalidBoards.has(market);
    for(const item of rows??[]){
      if(!add(item,([,,kind=0,risk])=>{
        const knownKind=Number.isInteger(kind)&&typeof data.kinds[kind]==='string';
        const [label,level]=Array.isArray(data.risks[risk])?data.risks[risk]:[];
        if(!knownKind||risk!=null&&(!label||!['stop','warn','note'].includes(level)))valid=false;
        return {market,kind:knownKind?data.kinds[kind]:null,kindOrder:knownKind?kind:99,risk:label?{label,level}:risk!=null?{label:'상태 미확인',level:'note'}:null};
      }))valid=false;
    }
    const asOf=validDay(reported)&&!future?reported:null;
    const complete=!!rows&&!!asOf&&valid,stale=!!asOf&&!!required&&asOf<required;
    for(const s of stocks.slice(before))s.catalogStale=!complete||stale;
    return {market,name:boardNames[market],count:rows&&(complete||stocks.length>before)?stocks.length-before:null,asOf,complete,stale,...(future?{future:true}:{})};
  });
  const refDate=data.reference?.asOf,refFuture=validDay(refDate)&&refDate>today;
  const refRows=!refFuture&&Array.isArray(data.reference?.rows)?data.reference.rows:[],before=stocks.length;
  let refValid=true;
  for(const item of refRows)if(!add(item,()=>({reference:true,kind:'장외 참고'})))refValid=false;
  const asOf=validDay(refDate)&&!refFuture?refDate:null;
  const reference={status:refFuture?null:data.reference?.status??null,asOf,complete:refValid&&!!asOf&&['available','ready'].includes(data.reference?.status),stale:false,count:stocks.length-before,...(refFuture?{future:true}:{})};
  for(const row of stocks.slice(before))row.catalogStale=!reference.complete;
  return assembleUniverse(stocks,boards,reference,conflicts);
}
// A once-valid catalog can become future-dated after a device clock
// correction. Remove its rows and its monotonic merge anchor together.
export function pruneFutureUniverse(universe,now=Date.now()){
  if(!universe)return universe;
  const today=seoulDayAt(now),required=requiredCatalogDay(now),future=universe.boards.filter(b=>b.asOf&&b.asOf>today).map(b=>b.market);
  const aged=universe.boards.filter(b=>!b.stale&&b.asOf&&required&&b.asOf<required).map(b=>b.market);
  const refFuture=!!universe.reference.asOf&&universe.reference.asOf>today;
  if(!future.length&&!refFuture&&!aged.length)return universe;
  const missing={asOf:null,complete:false,stale:false,future:true};
  return assembleUniverse(universe.stocks.filter(row=>row.reference?!refFuture:!future.includes(row.market)).map(row=>aged.includes(row.market)?{...row,catalogStale:true}:row),
    universe.boards.map(b=>future.includes(b.market)?{...b,...missing,count:null}:aged.includes(b.market)?{...b,stale:true}:b),
    refFuture?{...universe.reference,...missing,count:0,status:null}:universe.reference,universe.conflicts);
}
// Each market has its own dated source. A smaller successful successor may
// reflect delistings, while a missing/older market must remain visibly stale.
export function mergeUniverse(previous,next,{now=Date.now()}={}){
  previous=pruneFutureUniverse(previous,now);next=pruneFutureUniverse(next,now);
  if(!previous)return next;
  const stocks=[],boards=[],unresolved=new Map((next.conflicts||[]).map(c=>[c.symbol,new Set(c.markets)]));
  // A later independent response can legitimately move a listing market.
  // For a known simultaneous ambiguity, however, all involved source boards
  // must be checked anew before old cached rows can identify the symbol.
  for(const c of previous.conflicts||[]){
    const resolved=!unresolved.has(c.symbol)&&c.markets.every(market=>{
      const fresh=next.boards.find(b=>b.market===market),old=previous.boards.find(b=>b.market===market);
      return fresh?.complete&&!fresh.stale&&(!old?.asOf||fresh.asOf>=old.asOf);
    });
    if(!resolved){const set=unresolved.get(c.symbol)??new Set();c.markets.forEach(m=>set.add(m));unresolved.set(c.symbol,set);}
  }
  const conflicts=[...unresolved].map(([symbol,markets])=>({symbol,markets:[...markets]})),ambiguousBoards=new Set(conflicts.flatMap(c=>c.markets));
  for(const board of next.boards){
    const old=previous.boards.find(x=>x.market===board.market);
    const useNext=board.complete&&(!old?.asOf||board.asOf>=old.asOf);
    const useOld=!useNext&&old?.count!=null;
    const selected=useOld?{...old,stale:true,...(board.future?{future:true}:{})}:board;
    const chosen=ambiguousBoards.has(board.market)?{...selected,complete:false}:selected;
    boards.push(chosen);
    stocks.push(...(useOld?previous:next).stocks.filter(x=>x.market===board.market).map(x=>({...x,catalogStale:chosen.stale||!chosen.complete})));
  }
  const r=next.reference,o=previous.reference,useR=r.complete&&(!o.asOf||r.asOf>=o.asOf),keepOld=!useR&&o.count>0;
  const reference=keepOld?{...o,stale:true,...(r.future?{future:true}:{})}:r;
  stocks.push(...(keepOld?previous:next).stocks.filter(x=>x.reference).map(x=>({...x,catalogStale:reference.stale||!reference.complete})));
  // A symbol can move market. Keep the newest available market evidence,
  // preferring a freshly fetched row over a retained row on the same date.
  const by=new Map();
  const stamp=row=>row.reference?reference.asOf??'':boards.find(b=>b.market===row.market)?.asOf??'';
  for(const row of stocks){
    if(unresolved.has(row.symbol))continue;
    const prior=by.get(row.symbol);
    if(!prior||stamp(row)>stamp(prior)||stamp(row)===stamp(prior)&&prior.catalogStale&&!row.catalogStale)by.set(row.symbol,row);
  }
  const dedup=[...by.values()];
  return assembleUniverse(dedup,boards.map(b=>({...b,count:b.count==null?null:dedup.filter(r=>r.market===b.market).length})),reference,conflicts);
}
function staleUniverse(universe){
  if(!universe)return universe;
  return assembleUniverse(universe.stocks.map(row=>({...row,catalogStale:true})),universe.boards.map(b=>({...b,stale:b.count!=null})),{...universe.reference,stale:universe.reference.count>0},universe.conflicts);
}

// ── 관심 종목(이 기기에만) ──────────────────────────────────
export function watchStore(getStorage){
  let memory=[],blocked=false;
  const clean=list=>{
    const seen=new Set();
    return (Array.isArray(list)?list:[]).flatMap(item=>{
      if(!isSymbol(item?.symbol)||seen.has(item.symbol))return [];
      seen.add(item.symbol);
      return [{symbol:item.symbol,name:typeof item.name==='string'&&item.name.trim()?item.name.trim().slice(0,60):item.symbol}];
    }).slice(0,maxWatch);
  };
  function read(){
    if(blocked)return memory;
    let text;
    try{text=getStorage().getItem(watchKey);}catch{blocked=true;return memory;}
    try{memory=clean(JSON.parse(text)?.items);}catch{memory=[];}
    return memory;
  }
  function toggle(symbol,name){
    const items=read(),on=!items.some(item=>item.symbol===symbol);
    if(on&&items.length>=maxWatch)return {on:false,full:true};
    memory=on?clean([{symbol,name},...items]):items.filter(item=>item.symbol!==symbol);
    if(!blocked)try{getStorage().setItem(watchKey,JSON.stringify({version:1,items:memory}));}catch{blocked=true;}
    return {on,full:false};
  }
  return {read,toggle,isBlocked:()=>blocked};
}

// 대시보드와 같은 기록(이 탭, 또는 이 기기에 계속 보관한 것)이 있을 때만 보유로 표시한다. 예시 데이터의 종목은 보유가 아니다.
export function heldStocks(win,{now=Date.now()}={}){
  const area=name=>{try{return win[name];}catch{return null;}};
  try{
    const {view,source}=currentView(recordStore(area('sessionStorage'),area('localStorage')),{now});
    return source==='file'&&!view.demo&&!view.fileFuture?view.holdings.map(({symbol,name})=>({symbol,name})):[];
  }catch{return [];}
}

// ── 화면 ────────────────────────────────────────────────────
export function startStocks(doc,win,get=win.fetch.bind(win),{now=Date.now}={}){
  const $=id=>doc.getElementById(id);
  const node=(tag,cls,text)=>{const n=doc.createElement(tag);if(cls)n.className=cls;if(text!=null)n.textContent=text;return n;};
  const input=$('s-q'),clear=$('s-clear'),filters=$('s-filters'),count=$('s-count'),list=$('s-list'),more=$('s-more');
  const stateBox=$('s-state'),stateText=$('s-state-text'),retry=$('s-retry'),hint=$('s-hint'),source=$('s-source');
  const watch=watchStore(()=>win.localStorage);
  let held=[],heldSet=new Set();
  const readHeld=()=>{held=heldStocks(win,{now:now()});heldSet=new Set(held.map(row=>row.symbol));};
  readHeld();
  let universe=null,phase='loading',filter='all',limit=pageSize,matches=[],drawTimer=0,urlTimer=0,chips=new Map(),busy=false;
  let slots=new Map(),quoteTimer=0,asking=false,connected=false,noKeys=false,restUntil=0,quoteTimeProblem=false,quoteOrderProblem=false;
  const quotes=new Map(),identityEpoch=new Map();
  let quoteClock=now(),clockQuarantine=false,clockWatch=0;

  const params=()=>new URL(win.location.href).searchParams;
  function readUrl(){input.value=(params().get('q')??'').slice(0,40);filter=params().get('show')||'all';}
  function writeUrl(){
    win.clearTimeout(urlTimer);
    const url=new URL(win.location.href),q=input.value.trim();
    if(q)url.searchParams.set('q',q);else url.searchParams.delete('q');
    if(filter!=='all')url.searchParams.set('show',filter);else url.searchParams.delete('show');
    // 짧은 시간에 주소를 너무 자주 바꾸면 막는 브라우저가 있다. 주소가 안 바뀌어도 검색은 된다.
    if(url.href!==win.location.href)try{win.history.replaceState(null,'',url);}catch{}
  }

  const withMissing=saved=>saved.map(({symbol,name})=>universe?.stocks.find(row=>row.symbol===symbol)
    ??stockRow(symbol,name,{missing:true,identityConflict:universe?.conflicts?.some(c=>c.symbol===symbol)===true}));
  const views=()=>{
    const saved=watch.read(),kinds=universe?.kinds??[];
    return [
      {key:'all',label:'전체',count:universe?.stocks.length??0},
      {key:'watch',label:'관심',count:saved.length},
      ...(held.length?[{key:'held',label:'보유',count:held.length}]:[]),
      ...kinds.map(kind=>({key:kind,label:kind,count:universe.stocks.filter(row=>row.kind===kind).length})),
      ...(universe?.reference.count?[{key:'장외 참고',label:'장외 참고',count:universe.reference.count}]:[]),
    ];
  };
  function pool(){
    if(filter==='watch')return withMissing(watch.read());
    if(filter==='held')return withMissing(held);
    const stocks=universe?.stocks??[];
    if(filter!=='all')return stocks.filter(row=>row.kind===filter);
    if(normalize(input.value))return stocks;
    // 검색어가 없으면 보유와 관심 종목을 맨 위에 둔다.
    const saved=new Set(watch.read().map(row=>row.symbol));
    const order=row=>heldSet.has(row.symbol)?0:saved.has(row.symbol)?1:2;
    return saved.size||heldSet.size?[...stocks].sort((a,b)=>order(a)-order(b)):stocks;
  }

  function drawFilters(){
    const items=views();
    if(phase==='ready'&&!items.some(item=>item.key===filter))filter='all';
    const keys=items.map(item=>item.key).join('|');
    if(keys!==[...chips.keys()].join('|')){
      chips=new Map(items.map(item=>{
        const button=node('button'),total=node('span');
        button.type='button';button.append(item.label,total);
        button.addEventListener('click',()=>{filter=item.key;limit=pageSize;draw();writeUrl();});
        return [item.key,{button,total}];
      }));
      filters.replaceChildren(...[...chips.values()].map(chip=>chip.button));
    }
    for(const item of items){
      const chip=chips.get(item.key);
      chip.button.setAttribute('aria-pressed',String(item.key===filter));
      chip.total.textContent=item.key!=='watch'&&item.key!=='held'&&!universe?'':number.format(item.count);
      chip.button.setAttribute('aria-label',item.label+(chip.total.textContent?' '+chip.total.textContent+'종목':''));
    }
  }

  function stockItem(row,starred){
    const item=node('li','s-row'),name=node('div','s-name'),tags=node('div','s-tags');
    item.tabIndex=-1;item.dataset.symbol=row.symbol;
    name.append(node('b',null,row.name),node('small',null,row.symbol+(row.market?' · '+boardNames[row.market]:'')));
    const tag=(label,level)=>{const t=node('span',null,label);if(level)t.dataset.level=level;tags.append(t);};
    if(heldSet.has(row.symbol))tag('보유','held');
    if(row.risk)tag(row.risk.label+(row.catalogStale?' (이전)':''),row.risk.level);
    if(row.catalogStale)tag('이전 목록','note');
    if(row.kind&&row.kind!=='보통주')tag(row.kind);
    if(row.identityConflict)tag('상장 시장·위험 상태 미확인','warn');
    else if(row.missing&&phase==='ready')tag('지금 목록에 없음','note');
    item.append(name,tags);
    if(heldSet.has(row.symbol)){
      const link=node('a','s-link','상세항목');
      link.href='/detail.html?code='+encodeURIComponent(row.symbol);
      link.setAttribute('aria-label',row.name+' 상세항목');
      item.append(link);
    }
    // 상세항목 링크가 있는 줄도 가격 세로줄이 맞도록 별 바로 앞에 둔다.
    const slot=node('div','s-quote');
    slots.set(row.symbol,slot);item.append(slot);
    const star=node('button','s-star'),paint=on=>{star.textContent=on?'★':'☆';star.setAttribute('aria-pressed',String(on));};
    star.type='button';star.setAttribute('aria-label',row.name+' 관심 종목');
    paint(starred.has(row.symbol));
    star.addEventListener('click',()=>{
      const index=Array.from(list.children).indexOf(item);
      const result=watch.toggle(row.symbol,row.name);
      if(filter==='watch'&&!result.on&&!result.full){
        draw();
        const next=list.children[Math.min(Math.max(index,0),list.children.length-1)];
        if(next)next.children[next.children.length-1]?.focus({preventScroll:true});
        else chips.get('watch')?.button.focus({preventScroll:true});
        return;
      }
      paint(result.on);
      if(result.full)count.textContent='관심 종목은 '+maxWatch+'개까지 담을 수 있어요.';
      drawFilters();drawWatchNote();
    });
    item.append(star);
    return item;
  }

  // ── 현재가: 줄은 다시 그리지 않고 가격 자리만 채운다 ──
  const shownRows=()=>matches.slice(0,limit);
  const resting=()=>noKeys||now()<restUntil;
  const canQuote=row=>!row.reference&&!row.missing&&marketQuery({codes:[row.symbol]})!==null;
  // Recheck stored observations against the current wall clock, including
  // the anchor used to reject older responses. A device clock correction is
  // not proof that future observations have already happened.
  function validateQuoteClock(at=now()){
    const backward=at<quoteClock;quoteClock=at;
    if(backward)restUntil=0;
    let quarantined=false;
    for(const [code,known] of quotes){
      const future=futureMarketTime(known.data,at),anchorFuture=futureMarketTime(known.accepted,at);
      if(future||anchorFuture){
        const accepted=marketTime(known.accepted,at)?known.accepted:null;
        if(accepted)quotes.set(code,{quote:quoteOf(accepted,code),data:accepted,accepted,at:-Infinity});
        else quotes.delete(code);
        quarantined=true;
      }else if(backward||known.at>at)known.at=-Infinity;
    }
    if(quarantined){clockQuarantine=true;quoteTimeProblem=true;restUntil=0;}
    return backward||quarantined;
  }
  // Local-only check for a clock correction while the search remains open.
  // Ordinary passage of time never requests fresh network data.
  function watchQuoteClock(){
    if(clockWatch||!connected&&!universe)return;
    clockWatch=win.setTimeout(()=>{
      clockWatch=0;
      const previous=universe;universe=pruneFutureUniverse(universe,now());
      if(validateQuoteClock()||universe!==previous){readHeld();drawState();drawInfo();draw();}
      watchQuoteClock();
    },15000);
  }
  function fillQuote(row){
    const slot=slots.get(row.symbol),known=quotes.get(row.symbol);
    if(!slot)return;
    if(!canQuote(row)||(known?!known.quote:resting())){slot.replaceChildren(node('span','s-quote-none','—'));return;}
    if(!known){slot.replaceChildren();return;}
    const {price,change,rate}=known.quote,moved=node('span','s-quote-rate',(change>0?'+':change<0?'−':'')+Math.abs(rate).toFixed(2)+'%');
    moved.dataset.tone=change>0?'up':change<0?'down':'flat';
    slot.replaceChildren(node('span','s-quote-price',number.format(price)),moved);
  }
  function drawQuotes(){
    validateQuoteClock();watchQuoteClock();
    const rows=shownRows(),on=connected&&rows.some(row=>canQuote(row)&&(quotes.has(row.symbol)||!resting()));
    if(on)list.dataset.quotes='on';else delete list.dataset.quotes;
    if(on)rows.forEach(fillQuote);
    // 묶음마다 받은 때가 다르면 가장 오래된 시각을 적는다.
    const taken=on?rows.filter(canQuote).map(row=>quotes.get(row.symbol)).filter(known=>known?.quote).map(known=>known.data):[];
    const oldest=taken.reduce((a,b)=>a&&Date.parse(a.fetchedAt)<=Date.parse(b.fetchedAt)?a:b,null);
    source.textContent=oldest?'한국투자증권 · '+marketTime(oldest,now()):'';
    source.hidden=!oldest;
    const note=$('s-quote-note');note.hidden=!connected&&!quoteTimeProblem&&!clockQuarantine&&!quoteOrderProblem;
    note.textContent='현재가와 등락률은 한국투자증권에서 조회한 때의 값이고 실시간이 아니에요. 장외 종목이나 받지 못한 종목은 —로 나와요.'+(quoteTimeProblem||clockQuarantine?' 조회 시각이 현재보다 뒤여서 새 시세를 표시하지 않았어요.':'')+(quoteOrderProblem?' '+marketOrderNote:'');
  }
  function planQuotes(){
    win.clearTimeout(quoteTimer);
    quoteTimer=noKeys?0:win.setTimeout(askQuotes,quoteWait);
  }
  async function askQuotes(){
    win.clearTimeout(quoteTimer);quoteTimer=0;
    const changed=validateQuoteClock();if(changed)drawQuotes();
    if(asking||resting())return;
    const start=now(),need=shownRows().filter(row=>{const age=start-quotes.get(row.symbol)?.at;return canQuote(row)&&!(age>=0&&age<quoteFresh);});
    // 아직 가격이 없는 줄을 먼저, 오래된 값은 그다음에 받는다.
    const codes=need.sort((a,b)=>quotes.has(a.symbol)-quotes.has(b.symbol)).slice(0,maxCodes).map(row=>row.symbol);
    if(!codes.length)return;
    asking=true;const epochs=new Map(codes.map(code=>[code,identityEpoch.get(code)??0]));
    const data=await loadMarket({codes},{fetcher:get});
    asking=false;validateQuoteClock();quoteTimeProblem=futureMarketTime(data,now());quoteOrderProblem=false;
    if(!['ok','partial'].includes(data?.state)||!marketTime(data,now())){
      noKeys=data?.state==='off';restUntil=now()+quoteFresh;
      drawQuotes();return;
    }
    for(const code of codes){
      if((identityEpoch.get(code)??0)!==epochs.get(code)||universe?.conflicts?.some(c=>c.symbol===code))continue;
      const previous=quotes.get(code),accepted=previous?.accepted,conflict=marketOrderConflict(accepted,data,d=>quoteEvidence(d,code));
      if(conflict){quoteOrderProblem=true;quotes.set(code,{quote:quoteOf(accepted,code),data:accepted,accepted,at:now()});continue;}
      const quote=quoteOf(data,code);
      quotes.set(code,{quote,data,accepted:quote?data:accepted,at:now()});
      if(quote){connected=true;clockQuarantine=false;}
    }
    drawQuotes();
    // 그사이 목록이 바뀌었거나 다음 묶음이 남았으면 이어서 한 번 더. 입력 중이면 멈출 때까지 기다린다.
    if(!quoteTimer)askQuotes();
  }
  function drawWatchNote(){
    $('s-watch-note').textContent=watch.isBlocked()
      ?'이 브라우저가 저장을 막아서 관심 종목은 이 화면을 닫으면 사라져요.'
      :'관심 종목은 이 기기의 이 브라우저에만 저장돼요. 서버로 보내지 않아요.';
  }
  function drawCount(){
    const q=input.value.trim(),shown=Math.min(limit,matches.length);
    const saved=filter==='watch'||filter==='held';
    more.hidden=matches.length<=limit;
    if(!more.hidden)more.textContent=number.format(Math.min(pageSize,matches.length-limit))+'종목 더 보기';
    hint.hidden=true;
    if(phase==='loading'&&!saved){count.textContent='종목 목록을 불러오는 중이에요.';return;}
    if(phase==='failed'&&!saved){count.textContent='목록이 없어 검색할 수 없어요.';return;}
    if(matches.length){
      count.textContent=(q?'검색 결과 ':'')+number.format(matches.length)+'종목'+(shown<matches.length?' 중 '+number.format(shown)+'종목 표시':'');
      return;
    }
    count.textContent=q?'맞는 종목이 없어요.':'0종목';
    hint.textContent=q
      ?(universe?.state==='partial'&&!saved?'받지 못한 시장의 종목일 수 있어요. ':'')
        +(filter!=='all'?'‘전체’로 바꿔서 다시 찾아보세요.':'이름 일부나 초성, 종목코드 여섯 자리로 찾아보세요. ETF·ETN은 이 목록에 없어요.')
      :filter==='watch'?'아직 관심 종목이 없어요. 종목 오른쪽 별을 누르면 여기에 모여요.':'보여 줄 종목이 없어요.';
    hint.hidden=false;
  }
  function draw(){
    const previous=universe;universe=pruneFutureUniverse(universe,now());
    if(universe!==previous){drawInfo();drawState();}
    win.clearTimeout(drawTimer);
    clear.hidden=!input.value;
    drawFilters();
    matches=searchStocks(pool(),input.value);
    const starred=new Set(watch.read().map(row=>row.symbol));
    slots=new Map();
    list.replaceChildren(...shownRows().map(row=>stockItem(row,starred)));
    drawCount();drawWatchNote();drawQuotes();planQuotes();
  }
  more.addEventListener('click',()=>{
    const from=limit,starred=new Set(watch.read().map(row=>row.symbol));
    limit+=pageSize;
    const added=matches.slice(from,limit).map(row=>stockItem(row,starred));
    list.append(...added);drawCount();drawQuotes();planQuotes();
    added[0]?.focus({preventScroll:true});
  });

  // 한글을 조합하는 동안에도 결과는 따라가고, 주소는 글자가 정해진 뒤에만 바꾼다.
  const typed=composing=>{
    limit=pageSize;clear.hidden=!input.value;
    win.clearTimeout(drawTimer);drawTimer=win.setTimeout(draw,120);planQuotes();
    win.clearTimeout(urlTimer);if(!composing)urlTimer=win.setTimeout(writeUrl,500);
  };
  input.addEventListener('input',event=>typed(event.isComposing===true));
  input.addEventListener('compositionend',()=>typed(false));
  input.addEventListener('change',writeUrl);
  $('s-form').addEventListener('submit',event=>{event.preventDefault();limit=pageSize;draw();writeUrl();
    // 휴대폰에서는 자판을 내려 결과를 보여 준다. 자판이 따로 있으면 초점을 지킨다.
    if(win.matchMedia?.('(pointer: coarse)').matches)input.blur();});
  clear.addEventListener('click',()=>{input.value='';limit=pageSize;draw();writeUrl();input.focus();});
  win.addEventListener('popstate',()=>{readUrl();limit=pageSize;draw();});
  win.addEventListener('storage',event=>{
    if(event.key===storageKey||event.key===storageKey+':local-override'||event.key===null)readHeld();else if(event.key!==watchKey)return;
    draw();
  });

  function drawInfo(){
    const box=$('s-info');box.replaceChildren();
    const line=(label,value,state)=>{const row=node('div');if(state)row.dataset.state=state;row.append(node('dt',null,label),node('dd',null,value));box.append(row);};
    if(!universe){line('목록',phase==='loading'?'불러오는 중':'받지 못함',phase==='loading'?'':'missing');return;}
    line('검색할 수 있는 상장 종목',number.format(universe.listed)+'종목');
    for(const board of universe.boards)
      line(board.name,board.count!=null?number.format(board.count)+'종목 · '+(board.asOf??'기준일 미확인')+' 기준'+(board.stale?' · 이전 목록':!board.complete?' · 일부만 확인':'' ):'받지 못함',board.count==null?'missing':board.stale||!board.complete?'missing':'');
    const otc=universe.reference;
    line('장외(K-OTC)',otc.count?number.format(otc.count)+'종목 · '+(otc.asOf??'기준일 미확인')+' 기준 · 참고용'+(otc.stale?' · 이전 목록':''):'연결 안 됨');
  }
  function drawState(){
    const lost=universe?.boards.filter(board=>board.count==null).map(board=>board.name)??[];
    const stale=universe?.boards.filter(board=>board.count!=null&&(board.stale||!board.complete)).map(board=>board.name)??[];
    const offline=win.navigator?.onLine===false;
    const future=universe?.boards.some(b=>b.future)||universe?.reference.future;
    const conflicts=universe?.conflicts?.length??0;
    stateText.textContent=phase==='loading'?'':phase==='failed'
      ?(offline?'인터넷 연결이 끊겨 있어요. 연결되면 다시 불러올게요.':'종목 목록을 받지 못했어요. 잠시 뒤 다시 시도해 주세요.')
      :(offline?'인터넷 연결이 끊겨 받아 둔 목록을 표시해요. ':'')+(lost.length?lost.join('·')+' 목록을 받지 못했어요. 그 시장의 종목은 지금 검색되지 않아요. ':'')+(stale.length?stale.join('·')+' 최신 목록을 확인하지 못해 이전 또는 일부 목록을 표시해요. 위험 상태도 최신 확인이 필요합니다.':'')+(future?' 기기 날짜보다 뒤인 목록은 표시하지 않았어요.':'')+(conflicts?' 종목코드 중복 '+conflicts+'개는 상장 시장·위험 상태를 확인할 수 없어 검색과 시세에서 제외했어요.':'');
    stateBox.hidden=!stateText.textContent;
  }
  async function load(){
    if(busy)return;
    readHeld();universe=pruneFutureUniverse(universe,now());busy=true;retry.disabled=true;$('s-refresh').disabled=true;
    if(!universe)phase='loading';
    drawState();drawInfo();draw();
    try{
      const response=await get(listUrl,{signal:AbortSignal.timeout(20000)});
      if(!response.ok&&response.status!==503)throw Error('universe status');
      const next=readUniverse(await response.json(),{now:now()});
      if(!next.stocks.length&&!universe&&!next.boards.some(b=>b.future)&&!next.reference.future&&!next.conflicts?.length)throw Error('universe empty');
      universe=mergeUniverse(universe,next,{now:now()});
      for(const c of universe.conflicts||[]){quotes.delete(c.symbol);identityEpoch.set(c.symbol,(identityEpoch.get(c.symbol)??0)+1);}
      phase='ready';
    }catch{universe=staleUniverse(universe);phase=universe?'ready':'failed';}
    busy=false;retry.disabled=false;$('s-refresh').disabled=false;
    drawState();drawInfo();draw();
  }
  retry.addEventListener('click',load);
  $('s-refresh').addEventListener('click',load);
  win.addEventListener('online',()=>{restUntil=0;planQuotes();load();});
  win.addEventListener('offline',()=>drawState());
  win.addEventListener('focus',()=>{readHeld();draw();});
  doc.addEventListener?.('visibilitychange',()=>{if(!doc.hidden){readHeld();draw();}});

  readUrl();
  if(!input.value&&win.matchMedia?.('(pointer: fine)').matches)input.focus({preventScroll:true});
  return load();
}

if(typeof document!=='undefined'&&typeof window!=='undefined'&&document.getElementById('s-list'))startStocks(document,window);
