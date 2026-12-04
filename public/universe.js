import {exchangeBoards,marketNames,marketLinks} from './market-scope.js';

const statusNames={
  available:'목록 제공', unavailable:'목록 조회 불가', 'source-required':'연결된 목록 없음',
  invalid:'목록 검증 실패', stale:'예전 목록이라 보류', 'link-only':'공식 자료 링크만 제공',
  'no-verified-catalog':'검증된 전체 목록·시세 없음',
};
const scopeOrder=[...exchangeBoards,'K-OTC','K-OTCBB','NXT','PRIVATE'];

export function startUniverse(doc,get=globalThis.fetch) {
  const el=id=>doc.getElementById(id);
  const marketSelect=el('stock-market'), search=el('stock-search'), result=el('stock-matches');
  const more=el('more-stocks'), status=el('universe-status'), count=el('stock-count');
  if (!marketSelect||!search||!result||!more||!status||!count) return;
  // The desk shell can be cached separately. Keep the new filter available on legacy pages as well.
  let otcOption=marketSelect.querySelector('option[value="K-OTC"]');
  if (!otcOption) {
    otcOption=doc.createElement('option');
    otcOption.value='K-OTC';
    otcOption.textContent='K-OTC (참고)';
    marketSelect.append(otcOption);
  }
  const title=el('universe-title');
  if (title) title.textContent='한국 주식 시장 검색';
  const coverage=doc.createElement('details'), coverageTitle=doc.createElement('summary'), breakdown=doc.createElement('ul');
  coverage.className='universe-scope';
  if(doc.head&&!doc.getElementById('universe-style')){
    const style=doc.createElement('link');
    style.id='universe-style';
    style.rel='stylesheet';
    style.href='/universe.css';
    doc.head.append(style);
  }
  coverageTitle.textContent='시장별 제공 범위와 공식 목록';
  coverage.append(coverageTitle,breakdown);
  const body=doc.querySelector?.('#universe .universe-body');
  if(body) body.prepend(coverage); else status.after(coverage);
  let stocks=[],limit=6,read=false,scope=new Map();
  const number=new Intl.NumberFormat('ko-KR');

  function drawScope() {
    breakdown.replaceChildren(...scopeOrder.map(market=>{
      const item=scope.get(market);
      const row=doc.createElement('li');
      const label=marketNames[market]??'그 외 비상장 주식';
      const isExchange=exchangeBoards.includes(market);
      const state=item?.status??(isExchange?'unavailable':market==='K-OTC'?'source-required':
        market==='K-OTCBB'||market==='NXT'?'link-only':'no-verified-catalog');
      row.append(label+' · '+(statusNames[state]??'상태 확인 불가'));
      if(Number.isSafeInteger(item?.count)&&item.count>=0) row.append(' '+number.format(item.count)+'개');
      if(item?.asOf) row.append(' ('+item.asOf+')');
      row.append(isExchange?' · 자료를 검증한 종목만 분석':market==='PRIVATE'?' · 검색·자동 분석 제외':
        market==='NXT'?' · KRX 상장주를 거래하는 별도 거래처, 종목 수에 중복 집계 안 함':' · 참고만, 자동 분석 제외');
      const url=marketLinks[isExchange?'exchange':market];
      if(url){
        const link=doc.createElement('a');
        link.href=url;
        link.target='_blank';
        link.rel='noopener noreferrer';
        link.textContent='공식 자료';
        row.append(' · ',link);
      }
      return row;
    }));
  }
  function show() {
    const query=search.value.trim().toUpperCase(), market=marketSelect.value;
    const matches=stocks.filter(s=>(!market||s.market===market) &&
      (!query||s.name.toUpperCase().includes(query)||s.symbol.includes(query)));
    const otcState=scope.get('K-OTC')?.status;
    count.textContent=matches.length?'검색 결과 '+number.format(matches.length)+'종목':
      !read?'종목 목록을 확인하는 중입니다.':
      market==='K-OTC'&&otcState!=='available'?'K-OTC 종목은 현재 검색할 수 없습니다. 위의 시장별 제공 범위에서 상태와 공식 자료를 확인하세요.':
      '일치하는 종목이 없습니다.';
    more.hidden=matches.length<=limit;
    result.replaceChildren(...matches.slice(0,limit).map(s=>{
      const row=doc.createElement('li'),meta=doc.createElement('small');
      meta.textContent=s.symbol+' · '+marketNames[s.market]+(s.market==='K-OTC'?' · 참고만 · 시세 연결 안 됨':'');
      row.append(s.name,meta);
      return row;
    }));
  }
  for(const field of [marketSelect,search]) field.addEventListener('input',()=>{limit=6;show();});
  more.onclick=()=>{limit+=30;show();};
  drawScope();

  async function load() {
    try {
      const r=await get('/api/universe');
      const {dates,counts,listings,referenceListings,scope:coverage}=await r.json();
      if (!Array.isArray(listings)) throw Error('universe schema');
      scope=new Map(Array.isArray(coverage)?coverage.map(row=>[row.market,row]):[]);
      const hasExchange=!!dates&&!!counts;
      if (hasExchange) for (const m of exchangeBoards)
        if (!scope.has(m)) scope.set(m,{status:'available',asOf:dates[m],count:counts[m]});
      // The API separates OTC references from KRX lists, including when a provider is unavailable.
      stocks=[...listings.filter(row=>exchangeBoards.includes(row.market)),
        ...(Array.isArray(referenceListings)?referenceListings.filter(row=>row.market==='K-OTC'&&row.eligibility==='reference-only'):[])]
        .sort((a,b)=>a.name.localeCompare(b.name,'ko'));
      status.textContent=hasExchange?'코스피·코스닥·코넥스 목록 제공 · 장외 시장은 별도 참고':
        'KRX 목록 조회 실패 · 장외 목록 및 공식 자료는 아래 ‘시장별 제공 범위’에서 별도 확인';
    } catch { status.textContent='종목 목록 조회 실패. 아래의 시장별 공식 자료를 확인하세요.'; }
    read=true;
    drawScope();
    show();
  }
  return load();
}

if (typeof document!=='undefined') startUniverse(document);
