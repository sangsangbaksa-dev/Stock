import {exchangeBoards,marketLinks} from './market-scope.js';

const collator=new Intl.Collator('ko',{numeric:true});
const number=new Intl.NumberFormat('ko-KR');
const pageSize=30;
const normalize=value=>value.normalize('NFKC').toUpperCase().replace(/[\s\-·]+/gu,'');
const scopeNames={
  'K-OTC':'장외 종목 목록 (K-OTC)', 'K-OTCBB':'장외 게시판 (K-OTCBB)',
  NXT:'별도 거래처 (NXT)', PRIVATE:'기타 비상장 주식',
};
const scopeStates={
  'source-required':'목록 미연결',invalid:'목록 검증 실패',stale:'기준일이 지나 목록 숨김',
  'link-only':'공식 자료 링크만 제공','no-verified-catalog':'검증된 전체 목록·시세 없음',
};

export function indexStocks(listings,referenceListings=[]) {
  const stocks=new Map();
  const add=(rows,reference)=>{
    for(const row of rows) {
      if(!row||typeof row.name!=='string'||!row.name.trim()||!(/^[0-9A-Z]{6}$/).test(row.symbol)
        ||stocks.has(row.symbol)) continue;
      if(reference?row.market!=='K-OTC'||row.eligibility!=='reference-only':!exchangeBoards.includes(row.market)) continue;
      stocks.set(row.symbol,{name:row.name,symbol:row.symbol,reference,searchName:normalize(row.name)});
    }
  };
  add(listings,false);
  add(referenceListings,true);
  return [...stocks.values()].sort((a,b)=>Number(a.reference)-Number(b.reference)||collator.compare(a.name,b.name)||a.symbol.localeCompare(b.symbol));
}

export function findStocks(stocks,input) {
  const query=normalize(input);
  if(!query) return stocks;
  const shortNumber=/^\d{1,5}$/.test(query)?query.padStart(6,'0'):null;
  const ranks=[[],[],[]];
  for(const row of stocks) {
    if(row.symbol===query||row.symbol===shortNumber||row.searchName===query) ranks[0].push(row);
    else if(row.symbol.startsWith(query)||row.searchName.startsWith(query)) ranks[1].push(row);
    else if(row.symbol.includes(query)||row.searchName.includes(query)) ranks[2].push(row);
  }
  return ranks.flat();
}

export function startUniverse(doc,get=globalThis.fetch) {
  const el=id=>doc.getElementById(id);
  const search=el('stock-search'), result=el('stock-matches');
  const more=el('more-stocks'), status=el('universe-status'), count=el('stock-count');
  const retry=el('retry-stocks'), breakdown=el('universe-coverage-list');
  if(!search||!result||!more||!status||!count||!retry||!breakdown) return;
  let stocks=[],limit=pageSize,state='loading',scope=new Map();
  const link=url=>{
    const node=doc.createElement('a');
    node.href=url;
    node.target='_blank';
    node.rel='noopener noreferrer';
    node.textContent='공식 자료';
    return node;
  };
  function drawScope() {
    const listed=doc.createElement('li');
    const sources=exchangeBoards.map(name=>scope.get(name)).filter(Boolean);
    const dates=[...new Set(sources.filter(row=>row.status==='available'&&row.asOf).map(row=>row.asOf))].sort();
    const total=stocks.filter(row=>!row.reference).length;
    listed.append('국내 상장 주식 · '+(total?number.format(total)+'종목 검색 가능':state==='loading'?'목록 확인 중':'목록 조회 불가'));
    if(dates.length) listed.append(' · 목록 기준 '+dates.join(' ~ '));
    listed.append(' · ',link(marketLinks.exchange));
    breakdown.replaceChildren(listed,...Object.entries(scopeNames).map(([key,label])=>{
      const row=doc.createElement('li'), item=scope.get(key);
      const fallback=key==='K-OTC'?'source-required':key==='PRIVATE'?'no-verified-catalog':'link-only';
      const description=item?.status==='available'&&Number.isSafeInteger(item.count)
        ?number.format(item.count)+'종목 참고 검색'+(item.asOf?' ('+item.asOf+')':'')+' · 자동 분석 제외'
        :scopeStates[item?.status??fallback]??'상태 확인 불가';
      row.append(label+' · '+description);
      if(key==='NXT') row.append(' · 이미 검색 가능한 상장주를 거래하므로 종목 수에 합산하지 않음');
      if(marketLinks[key]) row.append(' · ',link(marketLinks[key]));
      return row;
    }));
  }
  function show() {
    const matches=findStocks(stocks,search.value);
    count.textContent=state==='loading'?'종목 목록을 확인하는 중이에요.':
      state==='unavailable'?'목록을 받지 못해 검색할 수 없어요. 다시 불러오세요.':
      matches.length?'검색 결과 '+number.format(matches.length)+'종목':
      state==='partial'?'연결된 목록에서 일치하는 종목이 없어요.':'일치하는 종목이 없어요.';
    more.hidden=matches.length<=limit;
    result.replaceChildren(...matches.slice(0,limit).map(s=>{
      const row=doc.createElement('li'),meta=doc.createElement('small');
      meta.textContent=s.symbol+(s.reference?' · 장외 참고 · 시세 미연결':'');
      row.append(s.name,meta);
      return row;
    }));
  }
  search.addEventListener('input',()=>{limit=pageSize;show();});
  for(const chip of doc.querySelectorAll?.('[data-quick-search]')??[]) chip.addEventListener('click',()=>{
    search.value=chip.dataset.quickSearch;limit=pageSize;show();search.focus();
  });
  more.onclick=()=>{limit+=pageSize;show();};

  async function load() {
    state='loading'; limit=pageSize; retry.hidden=true;
    status.textContent='한국 주식 목록을 확인하는 중이에요.';
    drawScope();show();
    try {
      const r=await get('/api/universe',{signal:AbortSignal.timeout(20000)});
      const data=await r.json();
      if(!Array.isArray(data.listings)||(!r.ok&&r.status!==503)) throw Error('universe schema');
      scope=new Map(Array.isArray(data.scope)?data.scope.map(row=>[row.market,row]):[]);
      if(data.dates&&data.counts) for(const name of exchangeBoards)
        if(!scope.has(name)&&data.dates[name]) scope.set(name,{status:'available',asOf:data.dates[name],count:data.counts[name]});
      stocks=indexStocks(data.listings,Array.isArray(data.referenceListings)?data.referenceListings:[]);
      const listedCount=stocks.filter(row=>!row.reference).length;
      const listedComplete=listedCount>0&&exchangeBoards.every(name=>scope.get(name)?.status==='available');
      state=listedComplete?'ready':stocks.length?'partial':'unavailable';
    } catch {
      stocks=[];scope=new Map();state='unavailable';
    }
    const connected=stocks.filter(row=>!row.reference).length;
    status.textContent=state==='ready'
      ?'국내 상장 주식 '+number.format(connected)+'종목을 검색할 수 있어요. 장외·비상장 연결 상태는 아래에서 확인하세요.'
      :state==='partial'?'일부 목록만 연결됐어요. 연결된 종목만 검색 결과에 표시해요.'
      :'종목 목록에 연결하지 못했어요. 공식 자료는 아래에서 확인할 수 있어요.';
    retry.hidden=state==='ready';
    drawScope();show();
  }
  retry.onclick=()=>load();
  return load();
}
