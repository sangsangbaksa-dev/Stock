const el=id=>document.getElementById(id);
const marketNames={KOSPI:'코스피',KOSDAQ:'코스닥',KONEX:'코넥스'};
let stocks=[],limit=6;
function show() {
  const query=el('stock-search').value.trim().toUpperCase();
  const market=el('stock-market').value;
  const matches=stocks.filter(s=>(!market||s.market===market) &&
    (!query||s.name.toUpperCase().includes(query)||s.symbol.includes(query)));
  el('stock-count').textContent=matches.length?'검색 결과 '+matches.length.toLocaleString('ko-KR')+'종목':'일치하는 종목이 없습니다.';
  el('more-stocks').hidden=matches.length<=limit;
  el('stock-matches').replaceChildren(...matches.slice(0,limit).map(s=>{
    const row=document.createElement('li'),meta=document.createElement('small');
    meta.textContent=s.symbol+' · '+marketNames[s.market];
    row.append(s.name,meta); return row;
  }));
}
for(const id of ['stock-market','stock-search']) el(id).addEventListener('input',()=>{limit=6;show();});
el('more-stocks').onclick=()=>{limit+=30;show();};
async function load() {
  const retry=el('retry-universe');
  retry.hidden=true;
  el('universe-status').textContent='세 시장의 종목 목록을 확인하는 중';
  try {
    const r=await fetch('/api/universe',{signal:AbortSignal.timeout(20000)});
    if (!r.ok) throw Error();
    const {dates,counts,listings}=await r.json();
    const labels=Object.keys(marketNames).map(m=>marketNames[m]+' '+counts[m].toLocaleString('ko-KR')+'개 ('+dates[m]+')');
    el('universe-status').textContent='한국투자증권 종목 마스터 · '+labels.join(' / ');
    stocks=listings.sort((a,b)=>a.name.localeCompare(b.name,'ko'));
    for (const id of ['stock-market','stock-search']) el(id).disabled=false;
    show();
  } catch {
    el('universe-status').textContent='종목 목록을 불러오지 못했습니다.';
    retry.hidden=false;
  }
}
el('retry-universe').onclick=load;
load();
