import {importedFreshness,noFlowRecords,recordedTime} from './flow-observation.js';
import {krxReadinessLabel} from './krx-auto-readiness.js';
import {sourceUrl} from './desktop.js';

const routes={debate:'일반 토론 배정',urgent:'긴급 경로 배정',skip:'토론 생략'};
const triggerLabels={price:'가격',news:'뉴스'};
const holdingUnverified='보유 자료 미확인';
const localUrgent='로컬 규칙이 확인한 긴급 신호';
const ledgerScopes={
  decision:'파일상 수동 판정 행',
  'claimed-reference':'검토권 범위 안 · 별도 수동 판정 없음',
  'outside-claim':'검토권 범위 밖 · 원장에 함께 저장된 목록 행',
};
const responseSummary=row=>row.response?'응답 기록 있음':row.requestStatus==='requested'?'요청했으나 응답 없음':
  row.requestStatus==='not-requested'?'요청 대상 아님':'응답 기록 없음';
const responseDetail=row=>row.response?'응답이 파일에 기록됨':row.requestStatus==='requested'?'파일상 요청 대상이지만 응답 기록 없음':
  row.requestStatus==='not-requested'?'파일상 요청 대상 아님':'확인할 수 있는 응답 기록 없음';
export function flowPlaybackBadge(entry,row,freshness) {
  if(!entry)return {label:'한국장 · 실행 구조',detail:'불러온 회차 기록 없음',freshness:'none'};
  const age=freshness?.status??'unknown';
  const kind=({historical:'과거 파일',today:'오늘 파일',future:'시각 확인 필요'})[age]??'불러온 파일';
  const scope=row?'선택 종목 '+row.symbol:'회차 기록 · 종목 연결 근거 없음';
  return {label:kind+' · '+entry.label,detail:(freshness?recordedTime(entry.at):'시각 확인 불가')+' · '+scope,
    freshness:age};
}

export function createFlowRecordsPanel(doc,highlight,{clock=Date.now}={}) {
  const el=(tag,text,cls)=>{
    const node=doc.createElement(tag);
    if(text) node.textContent=text;
    if(cls) node.className=cls;
    return node;
  };
  const panel=el('details',null,'krx-records');
  const intro=el('p','이 탭에서 가져온 최대 12개 파일 기록입니다. 직접 관측하거나 서명 검증한 실행 이력은 아닙니다.','krx-records-meta');
  const empty=el('p','최근 판단에서 결과 JSON, 수동 판정 원장 또는 자동 점검·요청 기록 JSON을 불러오세요.','krx-records-meta');
  const selectors=el('div',null,'krx-records-selectors');
  const round=el('select'),symbol=el('select');
  const roundLabel=el('label','회차'),symbolLabel=el('label','종목');
  roundLabel.append(round);
  symbolLabel.append(symbol);
  selectors.append(roundLabel,symbolLabel);
  const age=el('p',null,'krx-records-meta'), body=el('dl',null,'krx-records-body');
  const view=el('div',null,'krx-records-content');
  view.hidden=true;
  view.append(selectors,age,body);
  panel.append(el('summary','불러온 실행 기록'),intro,empty,view);
  let records=noFlowRecords, lastDay, index=0;
  const option=(label,value)=>{const node=el('option',label);node.value=String(value);return node;};
  function fillSymbols(preferred) {
    const entry=records[index];
    const rows=entry?.rows||[];
    symbolLabel.hidden=!rows.length;
    symbol.replaceChildren(...rows.map(row=>{
      const name=row.name?row.name+' ('+row.symbol+')':row.symbol;
      const missing=entry.holdingSweep?.unverified.some(item=>item.symbol===row.symbol);
      const confirmed=entry.holdingSweep?.verifiedUrgent.some(item=>item.symbol===row.symbol);
      const evidence=entry.kind==='watch'?responseSummary(row):row.ledgerScope?ledgerScopes[row.ledgerScope]:
        missing?holdingUnverified:confirmed?localUrgent:'';
      return option(name+(evidence?' · '+evidence:''),row.symbol);
    }));
    symbol.value=(rows.find(row=>row.symbol===preferred)||rows.find(row=>row.response||row.ledgerScope==='decision')||rows[0])?.symbol||'';
  }
  function field(label,value) {
    const entry=el('div');
    const description=el('dd',typeof value==='string'?value:null);
    if(value==null)description.textContent='확인 가능한 기록 없음';
    else if(typeof value!=='string') description.append(value);
    entry.append(el('dt',label),description);
    body.append(entry);
  }
  function draw(now=clock()) {
    const entry=records[index];
    const row=entry?.rows.find(item=>item.symbol===symbol.value);
    empty.hidden=!!entry;
    view.hidden=!entry;
    body.replaceChildren();
    const freshness=entry?importedFreshness(entry.at,now):null;
    highlight(row?.nodes||entry?.nodes||[],flowPlaybackBadge(entry,row,freshness));
    if(!entry) return;
    age.textContent=recordedTime(entry.at)+' · '+(freshness?.text||'시각 확인 불가');
    age.dataset.freshness=freshness?.status||'unknown';
    field('파일에 기록된 결과',entry.status);
    if(entry.model) field('회차 전체 자동 검토 수',entry.model.requested+'종목 요청 · '+entry.model.responded+'종목 응답 기록');
    if(entry.startedAt) field(entry.healthSource==='provided'?'지정 파일 점검 소요':'자동 점검 전체 소요',
      entry.cycleSeconds+'초 · '+recordedTime(entry.startedAt)+' 시작');
    if(entry.readiness)field('시세원·한도 조건 (기록 당시)',krxReadinessLabel(entry.readiness,Date.parse(entry.finishedAt)));
    if(entry.generatedAt) field('규칙 기록 생성',recordedTime(entry.generatedAt));
    if(entry.ruleScope==='unanswered') field('규칙 확인 범위',entry.rows.length+'종목 · 이 파일의 미응답 보완 범위만 표시합니다. 보유 전체 점검이나 원래 요청과의 연결을 증명하지 않습니다.');
    const sweep=entry.holdingSweep;
    const missing=sweep?.unverified.find(item=>item.symbol===row?.symbol);
    const confirmed=sweep?.verifiedUrgent.find(item=>item.symbol===row?.symbol);
    if(sweep) {
      const source=sweep.source==='configured'?'설정 보유':'참고 바스켓';
      const state=sweep.allCash?'전액 현금 설정 · 보유 자료 점검 통과':sweep.complete?'전수 확인 · 모델 실행이나 검토권 증명 아님':
        '전수 확인 미완료 · 모델 검토 보류';
      field('보유 점검 (가져온 로컬 규칙 파일)',source+' · '+sweep.verified+'/'+sweep.expected+'종목 확인 · '+state);
      const grouped=(items,detail,empty)=>{
        if(!items.length) return empty;
        const list=el('ul',null,'krx-records-sources');
        for(const item of items) list.append(el('li',item.symbol+' · '+detail(item)));
        return list;
      };
      field('로컬 규칙에서 확인한 긴급 신호',grouped(sweep.verifiedUrgent,item=>triggerLabels[item.trigger],'파일에 기록 없음'));
      field('보유 미확인 종목',grouped(sweep.unverified,item=>item.reason,'파일에 기록 없음'));
      if(sweep.unknownWeights?.length)field('전체 비중 미확인 종목',grouped(sweep.unknownWeights.map(symbol=>({symbol})),()=> '보유 여부 확인 전 검토 보류',''));
    }
    if(entry.ledgerAt) field('원장 저장 시각',recordedTime(entry.ledgerAt));
    if(entry.dispatch) {
      const trace=entry.dispatch;
      field('기록된 CLI 요청 모델',trace.requestedModel+' · 로컬 파일 기록, 서비스 확인 아님');
      field('로컬 CLI 요청~응답',trace.elapsedMs.toLocaleString('ko-KR')+'ms · '+trace.responseCount+'개 응답 항목 기록');
      field('CLI 요청 시작 / 응답 시각',recordedTime(trace.startedAt)+' / '+recordedTime(trace.finishedAt));
      field('공개 가능 입력 해시 (SHA-256)',trace.promptSha256);
      field('정제 응답 해시 (SHA-256)',trace.replySha256);
    }
    if(row) {
      if(entry.dispatch) field('회차와 종목의 구분',row.requestStatus?'요청 모델과 시간은 회차 전체 기록입니다.':
        '요청 모델과 시간은 회차 전체 기록입니다. 이 종목이 요청에 포함됐는지는 확인할 수 없습니다.');
      const unconfirmedUrgent=!!sweep&&row.route==='urgent'&&!confirmed;
      const routeLabel=missing?holdingUnverified:confirmed?localUrgent:
        unconfirmedUrgent?'긴급 후보 · 보유 긴급 확인 없음':routes[row.route];
      field('종목 경로',routeLabel+(confirmed?' · 모델 실행과 별개':' · 배정만으로는 실행을 증명하지 않음'));
      if(row.ledgerScope) field('원장 내 종목 범위',ledgerScopes[row.ledgerScope]);
      if(entry.kind==='watch') field('종목의 자동 응답',responseDetail(row));
      field(missing?'파일상 시세 시각 (보유 자료 미확인)':'시세 시각',recordedTime(row.quoteAt));
      if(row.newsAt&&!unconfirmedUrgent) field('뉴스 시각',recordedTime(row.newsAt));
      if(missing) field('정지·보류 이유',missing.reason);
      else if(row.stop) field('정지·보류 이유',row.stop);
      else if(entry.kind==='watch'&&!row.response) field('정지·보류 이유','파일에 기록되지 않음');
      if(row.notes&&!unconfirmedUrgent) field('결과 메모',row.notes);
      if(row.conditions) field('판단을 뒤집을 조건',row.conditions);
      if(row.sources.length) {
        const list=el('ul',null,'krx-records-sources');
        for(const source of row.sources) {
          const li=el('li');
          const label=(source.source||'기록 출처')+(source.at?' · '+recordedTime(source.at):'');
          // Imported files are untrusted: only plain https links become clickable.
          const url=sourceUrl(source.url);
          if(url) {
            const link=el('a',label);
            link.href=url;
            link.target='_blank';
            link.rel='noopener noreferrer';
            li.append(link);
          } else li.textContent=label;
          list.append(li);
        }
        field('파일에 적힌 근거',list);
      } else field('파일에 적힌 근거','출처 기록 없음');
    }
    field('실행 확인 범위',entry.dispatch
      ? '요청한 이름만 기록합니다. 실제 제공 모델이나 Fable·배심 등 별도 단계의 실행·소요는 확인할 수 없습니다.'
      : '요청 모델이나 단계별 실행·소요는 확인할 수 없습니다. Fable·배심 등은 배정이나 메모만으로 실행 표시하지 않습니다.');
  }
  round.addEventListener('change',()=>{
    index=Number(round.value);
    fillSymbols();
    draw();
  });
  symbol.addEventListener('change',()=>draw());
  return {panel,update(next=noFlowRecords,now=clock()){
    const today=importedFreshness(new Date(now).toISOString(),now)?.day;
    const activeAge=importedFreshness(records[index]?.at,now)?.status||'unknown';
    if(records===next&&today===lastDay&&activeAge===(age.dataset.freshness||'unknown')) return;
    lastDay=today;
    if(records!==next) {
      if(!records.length&&next.length) panel.open=true;
      const prior=records[index], priorSymbol=symbol.value;
      records=next;
      const sameObject=records.indexOf(prior);
      const identity=prior&&sameObject<0?JSON.stringify(prior):null;
      const retained=identity?records.findIndex(record=>JSON.stringify(record)===identity):sameObject;
      index=Math.max(0,retained);
      round.replaceChildren(...records.map((entry,i)=>option((i+1)+'. '+recordedTime(entry.at)+' · '+entry.label,i)));
      round.value=String(index);
      fillSymbols(retained>=0?priorSymbol:undefined);
    }
    draw(now);
  }};
}
