// 엔진 화면 아래쪽 도구: 검토 흐름, 판단 기억, 출고 전 점검, 전략 명세서.
// 예전 /agents.html(관제)와 /agent-workbench.html(작업대)에서 실제로 쓰던 부분만 옮겼다.
// 3D 궤도·가짜 재생은 옮기지 않는다. 숫자는 불러온 파일이나 '예시'라고 밝힌 데이터에서만 나온다.
import {STATIONS,stationById,STATUS_TEXT,stateAt,liveStationStatus} from './agents-state.js';
import {readOfficeReplay} from './office-state.js';
import {demoAudit,demoResult,preflight,specVerdict} from './agent-workbench-core.js';
import {decisionEdge} from './krx-quant-stats.js';
import {decisionMemory,threeStrike} from './krx-three-strike.js';
import {koDay} from './krx-event-guard.js';
import {el} from './site-shell.js';

export const auditKey='market-desk:engine-audit';
export const replayKind='market-desk-office-replay';
export const replayKey='market-desk:engine-replay';

// ── 검토 흐름 ───────────────────────────────────────────────
// 일반 경로는 선별→상시 배심 3명→최종→검산(의견이 갈리면 토론 기록만 남기고 유지), 긴급은 독립 위험 하나→최종→검산.
export const FLOW=Object.freeze([
  {stage:'입력',ids:['session','scheduled-normal','scheduled-urgent']},
  {stage:'총괄',ids:['krx-review-coordinator']},
  {stage:'선별',ids:['debate-triage']},
  {stage:'배심',ids:['evidence-juror','risk-juror','countercase-juror']},
  {stage:'토론',ids:['krx-midterm-analyst','krx-debate-pro','krx-debate-con']},
  {stage:'긴급',ids:['krx-urgent-risk']},
  {stage:'판정',ids:['final-judge']},
  {stage:'검산',ids:['kr:validate']},
]);
const modelText=s=>s.model==='local'?'로컬 검산':s.model==='CLI'?'터미널':s.model;

// plan: readEnginePlan 결과, live: 역할별 마지막 상태(Map) 또는 null
export function flowColumns(plan,live=null){
  const stages=new Map((plan?.stages||[]).map(s=>[s.name,s])),used=new Set(stages.keys());
  if(used.size){used.add('session');used.add('krx-review-coordinator');}
  return FLOW.map(col=>({stage:col.stage,nodes:col.ids.map(id=>{
    const s=stationById.get(id);
    const status=live?.get(id)?.status,planned=!plan?null:used.has(id),stage=stages.get(id);
    const local=s.model==='local'||s.model==='CLI';
    const model=local?modelText(s):plan?(stage?.model||'모델 미확인'):modelText(s);
    const modelSource=local?'local':plan?(stage?.model?'plan':'unknown'):'default';
    return {id,short:s.short,label:s.label,model,modelSource,task:s.task,team:s.team,
      planned,live:status&&status!=='idle'?status:null};
  })}));
}

// 사장실 관제에서 저장한 관측 기록(역할·종류·시각만). 대화 내용은 들어 있지 않다.
export function replaySummary(raw,{now=Date.now()}={}){
  const data=readOfficeReplay(raw);
  if(!data||!Number.isFinite(now))return null;
  if(Date.parse(data.recordedAt)>now)return {future:true,recordedAt:data.recordedAt,count:data.events.length,status:null,recent:[]};
  const first=Date.parse(data.events[0].at);
  const events=data.events.map(e=>({...e,t:(Date.parse(e.at)-first)/1000,note:''}));
  const state=stateAt(events,events.at(-1).t+1,liveStationStatus(data.events,Date.parse(data.recordedAt)));
  const kind={start:'시작',work:'작업',idle:'대기',handoff:'인계',end:'종료',error:'오류'};
  const recent=events.slice(-8).reverse().map(e=>({at:e.at,who:stationById.get(e.role)?.short||e.role,
    what:(kind[e.kind]||e.kind)+(e.kind==='handoff'&&stationById.get(e.target)?' → '+stationById.get(e.target).short:'')}));
  return {future:false,recordedAt:data.recordedAt,count:events.length,first:data.events[0].at,last:data.events.at(-1).at,status:state.status,recent};
}

// ── 판단 기억 ───────────────────────────────────────────────
export function isAudit(raw){return !!raw&&typeof raw==='object'&&Array.isArray(raw.rounds)&&!Array.isArray(raw.rows);}
export function auditStrike(raw,{now=Date.now()}={}){
  if(!isAudit(raw))return null;
  const s=threeStrike(raw.rounds,{evidenceAsOf:raw.evidenceAsOf,now});
  return {state:s.state,streak:s.streak,scored:s.scored,limit:s.limit,unresolvedOutcomes:s.unresolvedOutcomes??0};
}

// ── 화면 조각 ───────────────────────────────────────────────
export const bp=v=>v==null||!Number.isFinite(v)?'—':`${v>0?'+':v<0?'−':''}${Math.abs(v).toLocaleString('ko-KR',{maximumFractionDigits:1})}bp`;
const observationStamp=iso=>new Date(Date.parse(iso)+9*3600000).toISOString().slice(0,19).replace('T',' ');
const store=(storage,key,raw)=>{try{storage?.setItem(key,JSON.stringify(raw));return true;}catch{return false;}};
const load=(storage,key)=>{try{const t=storage?.getItem(key);return t?JSON.parse(t):null;}catch{return null;}};
const drop=(storage,key)=>{try{storage?.removeItem(key);}catch{}};

// 터미널 명령 한 줄과 복사 버튼. 클립보드가 막히면 명령을 선택해 두고 직접 복사하게 한다.
export function commandRow(cmd,{clipboard=globalThis.navigator?.clipboard,win=globalThis}={}){
  const row=el('div','up-cmd'),code=el('code',null,cmd),b=el('button','up-copy','복사'),note=el('small','up-cmd-note');
  b.type='button';b.setAttribute('aria-label','복사: '+cmd);note.setAttribute('role','status');
  b.addEventListener('click',async()=>{
    try{await clipboard.writeText(cmd);note.textContent='복사했어요.';}
    catch{
      try{win.getSelection().selectAllChildren(code);note.textContent='자동 복사가 막혀 명령을 선택해 뒀어요. 직접 복사해 주세요.';}
      catch{note.textContent='자동 복사가 막혔어요. 위 명령을 직접 선택해 복사해 주세요.';}
    }
  });
  row.append(code,b,note);
  return row;
}

export function renderFlow(doc,{plan,storage}){
  const $=id=>doc.getElementById(id);
  const replay=replaySummary(load(storage,replayKey));
  const cols=flowColumns(plan,replay?.status||null),host=$('up-flow');
  host.replaceChildren();
  const detail=$('up-flow-detail');
  const intro=!plan?'검토 계획을 불러오면 이번 회차에 거칠 역할이 표시돼요. 역할을 누르면 맡은 일이 나와요.'
    :!plan.stages.length?'이번 회차는 모델 검토를 열지 않아요. 모든 역할이 쉬고 로컬 규칙 관찰만 남아요.'
    :'‘이번에 거침 · 계획’은 계획 파일에 포함된 역할입니다. 실제 실행 여부나 실제 모델 사용을 확인한 뜻이 아닙니다.';
  const buttons=[];
  for(const c of cols){
    const col=el('li','up-flow-col'),nodes=el('div','up-flow-nodes');
    for(const n of c.nodes){
      const b=el('button','up-flow-node');b.type='button';b.dataset.team=n.team;b.dataset.id=n.id;
      if(n.planned!==null)b.dataset.planned=n.planned?'on':'off';
      if(n.live)b.dataset.live=n.live;
      const modelLabel=n.modelSource==='plan'?'계획 모델: '+n.model:n.modelSource==='default'?'기본 역할 모델: '+n.model:n.model;
      b.append(el('b',null,n.short),el('small','up-flow-model',modelLabel));
      if(n.live)b.append(el('small','up-flow-live','별도 관측 '+observationStamp(replay.recordedAt).slice(0,10)+': '+STATUS_TEXT[n.live]));
      // 거치는지 여부는 색만이 아니라 글자로도 알린다.
      if(n.planned!==null)b.append(el('small','up-flow-mark',n.planned?'이번에 거침 · 계획':'안 거침 · 계획'));
      b.setAttribute('aria-pressed','false');b.setAttribute('aria-controls','up-flow-detail');
      b.addEventListener('click',()=>{
        const on=b.getAttribute('aria-pressed')!=='true';
        for(const x of buttons)x.setAttribute('aria-pressed','false');
        b.setAttribute('aria-pressed',String(on));
        detail.textContent=on?`${n.label} · ${modelLabel}${n.planned===false?' · 계획에서 제외':n.planned?' · 계획에 포함':''}${n.live?' · 별도 관측 '+observationStamp(replay.recordedAt)+' KST: '+STATUS_TEXT[n.live]+' (계획 회차 연관 미확인)':''}. ${n.task}`:intro;
      });
      buttons.push(b);nodes.append(b);
    }
    col.append(el('p','up-flow-stage',c.stage),nodes);
    host.append(col);
  }
  detail.textContent=intro;
  const live=$('up-live');live.replaceChildren();
  $('up-live-forget').hidden=!replay;
  if(replay?.future){
    live.append(el('p','up-live-note','기기 현재 시각보다 뒤인 관측 기록입니다. 기록 시각 '+observationStamp(replay.recordedAt)+' KST · 역할 상태 표시를 보류합니다. 기기 시각과 파일을 확인해 주세요.'));
  }else if(replay){
    live.append(el('p','up-live-head',`관측 기록 · 신호 ${replay.count}건 · ${observationStamp(replay.first)}–${observationStamp(replay.last)} KST`));
    const ol=el('ol','up-live-feed');
    for(const r of replay.recent)ol.append(el('li',null,`${observationStamp(r.at)} ${r.who} ${r.what}`));
    live.append(ol,el('p','up-live-note','저장 시각 '+observationStamp(replay.recordedAt)+' KST · 별도 관측 기록입니다. 현재 검토 계획과 동일 회차인지 확인되지 않았으며 실시간 상태나 모델 실행 증거가 아닙니다.'));
  }else live.append(el('p','up-live-note','실제로 누가 일했는지는 내 PC 사장실 관제의 "관측 기록 저장"으로 받은 파일을 올리면 칸마다 표시돼요. 공개 사이트는 PC 기록을 직접 읽지 않아요.'),commandRow('npm run kr:office'));
}

export function renderMemory(doc,{storage,example=false,offerExample=true,names=new Map(),auditCommand='npm run --silent kr:audit -- 감사근거.json > 감사.json'}){
  const $=id=>doc.getElementById(id);
  const saved=load(storage,auditKey);
  const audit=isAudit(saved)?saved:example?demoAudit():null;
  const out=$('mem-out');out.replaceChildren();
  $('mem-forget').hidden=!isAudit(saved);$('mem-demo').hidden=!!audit||!offerExample;
  const chip=$('mem-chip');chip.dataset.source=isAudit(saved)?'file':audit?'demo':'none';
  chip.textContent=isAudit(saved)?'감사 파일':audit?'예시 기록':'감사 파일 없음';
  if(!audit){out.append(el('p','up-empty-note','감사 파일을 만들어 위 ‘파일 불러오기’로 넣으면 지난 판단을 비용 뺀 성적으로 보여 줘요.'),commandRow(auditCommand));return;}
  const options={evidenceAsOf:audit.evidenceAsOf};
  const strike=threeStrike(audit.rounds,options);
  if(strike.state==='unreadable'){
    const warning=el('div','up-mem-strike');warning.dataset.state='stop';
    warning.append(el('b',null,'감사 근거 확인 필요'),el('p',null,strike.advice));out.append(warning,commandRow(auditCommand));return;
  }
  const memory=decisionMemory(audit.rounds,options);
  // Use the identical, identity-deduplicated evidence for the statistics;
  // overlapping distinct windows may still be excluded for inference.
  const edge=decisionEdge(audit.rounds,options);
  const card=el('div','up-mem-strike');card.dataset.state={safety:'stop',watch:'pause',normal:'ok','no-data':'unknown'}[strike.state];
  const pips=el('span','up-pips');
  for(let i=0;i<strike.limit;i++){const p=el('i');if(i<Math.min(strike.streak,strike.limit))p.className='on';pips.append(p);}
  pips.setAttribute('role','img');pips.setAttribute('aria-label',`연속 손실 ${strike.streak}건 / 기준 ${strike.limit}건`);
  const head=el('div','up-mem-head');head.append(el('b',null,{safety:'안전 모드',watch:'한 건 더 지면 닫힘',normal:'정상','no-data':'채점 전'}[strike.state]),pips);
  card.append(head,el('p',null,{
    safety:`비용 빼고 ${strike.streak}건 연속 손실이에요. 확대를 닫고 유지를 먼저 봐요. 더 늦게 확정된 묶음의 손익이 모두 0bp 이상이면 풀려요.`,
    watch:`비용 빼고 ${strike.streak}건 연속 손실이에요. 다음 채점도 손실이면 안전 모드로 들어가요.`,
    normal:`마지막 연속 손실은 ${strike.streak}건이에요. ${strike.limit}건이 되면 확대를 닫아요.`,
    'no-data':'평가 기간이 끝난 판단이 아직 없어요. 감사 근거에 시세를 넣으면 계산돼요.'}[strike.state]));
  const all=edge.all;
  const summary=all.n?`채점 ${all.n}건 · 건당 평균 ${bp(all.meanBps)} · 적중 ${Math.round(all.hitRate*100)}%. `+
    (edge.verdict==='insufficient-sample'?`독립 기간 ${all.blockCount}개라 아직 표본 부족(기준 ${edge.minSample}개).`
      :edge.verdict==='incomplete-evidence'?'결과 근거 누락으로 우위 판정을 보류해요.':edge.verdict==='edge-observed'?'비용 뺀 우위가 보이지만 수익성 증명은 아니에요.':'비용 뺀 우위는 아직 안 보여요.')
    :'채점된 판단이 없어요.';
  out.append(card,el('p','up-mem-edge',summary));
  if(strike.mixedCohorts)out.append(el('p','up-empty-note','동시 확정된 손익은 순서를 만들지 않고 손실을 보수적으로 집계해요.'));
  if(edge.unresolvedOutcomes)out.append(el('p','up-empty-note',`저장된 판단 ${edge.unresolvedOutcomes}건의 결과 근거가 누락됐어요. 연속 손실과 평균은 채점된 판단만의 참고값이며 우위 추론은 보류해요.`));
  if(edge.unverifiedEconomics)out.append(el('p','up-empty-note',`과거 형식 ${edge.unverifiedEconomics}건은 가격·비용 검산이 불가능한 참고용 결과예요. 새 감사 파일에서 다시 확인하세요.`));
  if(memory.length){
    const wrap=el('div','up-table-wrap'),t=el('table','up-table up-mem-table');
    const hr=el('tr');for(const h of ['종목','채점','합계','마지막']){const c=el('th',null,h);c.scope='col';hr.append(c);}
    const th=el('thead');th.append(hr);const tb=el('tbody');
    const D={change:'변경',hold:'유지',skip:'보류'};
    for(const m of memory.slice(0,8)){
      const tr=el('tr');const sum=el('td',null,bp(m.sumBps));sum.dataset.tone=m.sumBps>0?'up':m.sumBps<0?'down':'flat';
      const who=names.get(m.symbol),name=el('th',null,who||m.symbol);name.scope='row';if(who)name.append(el('small',null,m.symbol));
      tr.append(name,el('td',null,`${m.n}건 ${m.wins}승 ${m.losses}패`),sum,el('td',null,`${koDay(m.last.exitDay)} ${D[m.last.decision]||''} ${bp(m.last.netBps)}`));
      tb.append(tr);
    }
    t.append(th,tb);wrap.append(t);out.append(wrap);
  }
  if(!isAudit(saved))out.append(el('p','up-live-note','가상 기록이에요. 실제 종목·성과가 아니고, 마지막 3건을 일부러 손실로 넣었어요.'));
}

// 결과 파일을 대시보드에 올리기 전에 kr:validate와 같은 함수로 먼저 본다.
export function renderPreflight(doc,{raw,source,example=null,exampleFile=false}){
  const $=id=>doc.getElementById(id);
  const out=$('pf-out');out.replaceChildren();
  const body=raw&&Object.hasOwn(raw,'recordedAt')&&Object.hasOwn(raw,'result')?raw.result:raw;
  const target=source==='file'&&Array.isArray(body?.rows)?body:example?demoResult(example):null;
  for(const b of doc.querySelectorAll('[data-pf-demo]'))b.hidden=source==='file'&&!!target&&!example;
  if(!target){out.append(el('p','up-empty-note',source==='file'?'불러온 파일에 비중 행이 없어 점검할 게 없어요.'
    :'결과 파일(market-desk-result.json)을 불러오면 여기서 먼저 검산해요. 예시 버튼으로 통과·막힘을 미리 볼 수 있어요.'));return;}
  const report=preflight(target);
  const fresh=report.checks.find(c=>c.name==='점검 신선도');
  const onlyStale=!report.ok&&report.checks.every(c=>c.ok||c===fresh);
  const head=el('p','up-pf-overall');head.dataset.state=report.ok?'ok':onlyStale?'pause':'stop';
  head.textContent=report.ok?'점검 통과 · 터미널 검산은 그대로 거쳐요'
    :onlyStale?'규칙은 통과 · 점검 30분이 지나 새 판정으로는 기록 못 해요'
    :'보류 · 실패 항목을 고치기 전엔 끝난 게 아니에요';
  const ol=el('ol','up-pf-checks');
  for(const c of report.checks){const li=el('li');li.dataset.state=c.ok?'ok':'stop';li.append(el('b',null,c.ok?'통과':'실패'),el('span',null,c.name),el('small',null,c.detail));ol.append(li);}
  if(exampleFile)head.textContent='예시 파일 검산 · '+head.textContent;
  out.append(head,ol);
  if(report.hurdles.length){
    const grid=el('div','up-hurdles');
    for(const h of report.hurdles){
      const card=el('article','up-hurdle');card.dataset.state=h.hurdle?.clears&&!h.reason?'ok':'stop';
      card.append(el('h3',null,`${h.name||h.symbol} · 비중 ${h.from/100}% → ${h.to/100}%`));
      if(h.hurdle){
        const bar=el('div','up-bar'),need=el('span','need'),have=el('span','have');
        const c=el('i','cost'),f=el('i','buffer'),g=el('i','gross');
        c.style.width=h.hurdle.costPct+'%';f.style.width=h.hurdle.bufferPct+'%';g.style.width=h.hurdle.grossPct+'%';
        need.append(c,f);have.append(g);bar.append(need,have);
        card.append(bar,el('p',null,`예상 이점 ${bp(h.hurdle.gross)} · 문턱 ${h.hurdle.threshold}bp · 차이 ${bp(h.hurdle.margin)} (${h.hurdle.horizon}거래일)`));
      }else card.append(el('p',null,'평가 기간·비용·예상 이점·근거(tradeCase)가 없어요.'));
      if(h.reason)card.append(el('p','up-hurdle-why',h.reason));
      grid.append(card);
    }
    out.append(grid);
  }
  if(exampleFile)out.append(el('p','up-live-note','예시 파일의 점검 결과입니다. 실제 계좌나 검토 승인 근거가 아닙니다.'));
  if(example)out.append(el('p','up-live-note',example==='pass'?'가상 결과예요. 실제 종목·시세가 아니에요.':'가상 결과예요. 예상 이점을 문턱보다 낮게, 주문 수량 필드를 일부러 넣었어요.'));
}

export function startSpec(doc,win){
  const form=doc.getElementById('spec-form');if(!form)return;
  const box=doc.getElementById('spec-verdict'),dl=doc.getElementById('spec-download');
  let spec=null;
  const read=()=>{
    const data=Object.fromEntries(new FormData(form));
    const v=specVerdict(data);box.replaceChildren();box.dataset.state=v.stage==='incomplete'?'unknown':v.ok?'ok':'stop';
    if(v.stage==='incomplete')box.append(el('b',null,'아직 판정 전'),el('span',null,v.problems.join(' · ')));
    else box.append(el('b',null,v.ok?'비용 문턱 통과 · 실험해 볼 만함':'비용 문턱 미달 · 여기서 탈락'),
      el('span',null,`예상 이점 ${bp(v.edge)} · 문턱 ${v.threshold}bp (비용 ${v.cost} + 여유 ${v.buffer}) · 차이 ${bp(v.margin)}`),
      el('span',null,`변형 ${v.variants}개를 함께 보면 t 문턱 ${v.tHurdle}. 통과해도 매매 승인이 아니라 배심 대상이에요.`));
    spec=v.stage==='incomplete'?null:{version:1,kind:'krx-strategy-spec',writtenAt:new Date().toISOString(),
      name:data.name.trim(),hypothesis:data.hypothesis.trim(),universe:data.universe.trim(),entry:data.entry.trim(),
      horizonSessions:v.horizon,roundTripCostBps:v.cost,grossEdgeBps:v.edge,variants:v.variants,
      basis:data.basis.trim(),killRule:data.kill.trim(),
      check:{thresholdBps:v.threshold,marginBps:v.margin,clearsCost:v.ok,tHurdle:v.tHurdle},
      note:'결과를 본 뒤 이 명세를 고치면 그 회차는 탐색용입니다.'};
    dl.disabled=!spec;
  };
  form.addEventListener('input',read);form.addEventListener('submit',e=>e.preventDefault());
  doc.getElementById('spec-demo').addEventListener('click',()=>{
    const demo={name:'거래량 급증 다음 날 기관 순매수',hypothesis:'거래량 5배 이상 급증일에 기관이 강하게 순매수한 종목은 다음 5거래일 동안 비용을 넘는 초과수익을 낸다.',
      universe:'연결된 국내 상장주 중 부적격 제외',entry:'확정 수급 공개 뒤 다음 거래일 시가',horizon:5,cost:35,edge:60,variants:27,
      basis:'가상 예시. 탐색 구간 평균 초과수익을 절반으로 깎은 값. 비용은 수수료·매도세·호가 차이 합.',kill:'평가 구간 비용 차감 후 평균 0 이하 또는 t 문턱 미달'};
    for(const [k,v] of Object.entries(demo))form.elements[k].value=v;
    read();
  });
  dl.addEventListener('click',()=>{
    if(!spec)return;
    const url=URL.createObjectURL(new Blob([JSON.stringify(spec,null,2)],{type:'application/json'}));
    const a=doc.createElement('a');a.href=url;a.download=`strategy-spec-${spec.writtenAt.slice(0,10)}.json`;
    doc.body.append(a);a.click();a.remove();win.setTimeout(()=>URL.revokeObjectURL(url),1000);
  });
  read();
}

export {store,load,drop};
