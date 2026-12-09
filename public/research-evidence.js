const el=(doc,tag,text)=>{const n=doc.createElement(tag);if(text!=null)n.textContent=text;return n;};
const integer=x=>Number.isSafeInteger(x)&&x>=0;
const finite=x=>typeof x==='number'&&Number.isFinite(x);
const day=x=>typeof x==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(x);
const bp=x=>finite(x)?(x>0?'+':'')+x.toFixed(1)+'bp':'—';

export function renderTickerWindows(host,result){
  if(!host||result?.kind!=='paper-ticker-window-coverage')return;
  const doc=host.ownerDocument;
  const label=el(doc,'label','종목코드 검색 '),input=el(doc,'input');
  input.type='search';input.inputMode='numeric';input.placeholder='예: 005930';input.maxLength=6;label.append(input);
  const view=el(doc,'div');view.className='research-month-scroll';view.tabIndex=0;view.setAttribute('role','region');view.setAttribute('aria-label','종목별 검증 결과 표');
  const report=el(doc,'p');
  const heading=el(doc,'summary','종목당 100회 목표 · '+result.scheduled+' / 100거래일 확보');
  host.replaceChildren(heading,
    el(doc,'p','평가 구간에서 가장 최근 최대 100거래일을 먼저 고정합니다. 다음 거래일 시가→당일 종가의 가격 변동을 같은 날짜로 확인하고, 누락을 다른 거래일로 대체하지 않습니다.'),
    el(doc,'p','100회 충족 '+result.reachedTarget+' / '+result.tickerCount+'종목 · 평가 기간 자체가 부족한 회차 '+result.shortfall+'일. 숫자는 전략 성과나 체결 기록이 아닙니다.'),
    el(doc,'p','기본·2배 비용은 세금·수수료·슬리피지 값이 알려진 날짜에만 적용한 가정입니다. 시장 충격과 배당은 포함하지 않습니다.'),
    label,report,view);
  function render(){
    const search=input.value.trim();
    const rows=result.rows.filter(value=>value.symbol.includes(search));
    report.textContent=rows.length?rows.length+'종목 중 최대 25종목 표시':'해당 종목이 없습니다.';
    view.replaceChildren();
    if(!rows.length)return;
    const table=el(doc,'table'),thead=el(doc,'thead'),tr=el(doc,'tr');
    table.append(thead);thead.append(tr);
    for(const title of ['종목','확인 / 목표','미확인·부적격','비용 확인','가격 변동 평균','기본 비용 후','2배 비용 후']){
      const th=el(doc,'th',title);th.scope='col';tr.append(th);
    }
    const tbody=el(doc,'tbody');table.append(tbody);
    for(const row of rows.slice(0,25)){
      const line=el(doc,'tr');tbody.append(line);
      for(const value of [row.symbol,row.measured+' / '+result.target,row.missing,row.costKnown??'—',bp(row.meanGrossBps),bp(row.meanNetBps),bp(row.meanNet2xBps)])
        line.append(el(doc,'td',String(value)));
    }
    view.append(table);
  }
  input.addEventListener('input',render);render();
}

export function disclosureStudySummary(report){
  if(report?.kind!=='krx-disclosure-study-v1'||!day(report.observationDay)||
    !Array.isArray(report.events)||report.events.length>10000||!report.counts||!report.coverage)return null;
  const fields=['input','exactDuplicates','quarantined','events'];
  if(!fields.every(x=>integer(report.counts[x]))||report.counts.events!==report.events.length||report.counts.input<report.counts.events)return null;
  const coverage=[1,5,20].map(h=>{
    const c=report.coverage[h];
    if(!c||!['events','scored','pending','unavailable','excluded'].every(k=>integer(c[k]))||
      c.events!==report.events.length||c.events!==c.scored+c.pending+c.unavailable+c.excluded)return null;
    return {h,scored:c.scored,pending:c.pending,unavailable:c.unavailable,excluded:c.excluded};
  });
  if(coverage.some(x=>!x))return null;
  const events=[];
  for(const item of report.events.slice(0,25)){
    if(!item||typeof item.symbol!=='string'||!/^\d{6}$/.test(item.symbol)||typeof item.category!=='string'||typeof item.title!=='string')continue;
    const v=item.outcomes?.['1'];
    events.push({symbol:item.symbol,category:item.category.slice(0,45),title:item.title.slice(0,120),
      entryDay:day(v?.entryDay)?v.entryDay:null,grossBps:v?.status==='scored'&&finite(v.grossBps)?v.grossBps:null});
  }
  const categories=Object.entries(report.byCategory??{}).slice(0,20).flatMap(([name,counts])=>{
    const day=counts?.['1'];
    if(!day||!integer(day.events)||!integer(day.scored)||day.scored>day.events||day.events>report.events.length)return [];
    return [{name:name.slice(0,60),events:day.events,scored:day.scored}];
  });
  return {observationDay:report.observationDay,counts:report.counts,coverage,categories,events,synthetic:report.inputKind==='synthetic'};
}

export function mountDisclosureStudyReport(input,status,host){
  if(!input||!status||!host)return;
  const d=host.ownerDocument;
  let version=0;
  input.addEventListener('change',async()=>{
    const serial=++version,file=input.files?.[0];host.replaceChildren();
    status.textContent='가져온 공시 검증 결과가 없습니다.';
    if(!file)return;
    try{
      if(file.size>4*1024*1024)throw Error('size');
      const view=disclosureStudySummary(JSON.parse(await file.text()));
      if(serial!==version)return;
      if(!view)throw Error('shape');
      status.textContent=(view.synthetic?'가상 가격 자료 · 실적 아님':'로컬 보고서 · 원본 독립 미검증')+' · 관측일 '+view.observationDay;
      host.append(el(d,'p','확인된 사건 '+view.counts.events+'건 · 중복 '+view.counts.exactDuplicates+'건 · 충돌 격리 '+view.counts.quarantined+'건.'));
      const outcomes=el(d,'ul');
      for(const x of view.coverage)outcomes.append(el(d,'li',x.h+'거래일: 평가 '+x.scored+'건 · 대기 '+x.pending+'건 · 자료 부족 '+x.unavailable+'건 · 제외 '+x.excluded+'건'));
      host.append(outcomes,el(d,'p','가격 변동은 거래비용 전이며, 사건의 인과 효과나 매수 신호가 아닙니다.'));
      if(view.categories.length){
        const types=el(d,'ul');
        for(const x of view.categories)types.append(el(d,'li',x.name+' · '+x.scored+' / '+x.events+'건'));
        host.append(el(d,'p','공시 유형별 1거래일 검증 범위'),types);
      }
      const examples=el(d,'ul');
      for(const x of view.events)examples.append(el(d,'li',x.symbol+' · '+x.category+' · '+x.title+' · '+(x.entryDay??'평가일 미확인')+' · '+bp(x.grossBps)));
      if(view.events.length)host.append(el(d,'p','사건 일부 · 1거래일 참고 변동'),examples);
    }catch{if(serial===version)status.textContent='지원하는 공시 분석 JSON(최대 4 MB)을 확인하세요.';}
  });
}
