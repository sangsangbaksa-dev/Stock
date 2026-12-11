// 엔진 화면 아래쪽 도구: 검토 흐름, 판단 기억, 출고 전 점검, 전략 명세서.
// 예전 /agents.html(관제)와 /agent-workbench.html(작업대)에서 실제로 쓰던 부분만 옮겼다.
// 3D 궤도·가짜 재생은 옮기지 않는다. 숫자는 불러온 파일이나 '예시'라고 밝힌 데이터에서만 나온다.
import {STATIONS,stationById,STATUS_TEXT,stateAt} from './agents-state.js';
import {readOfficeReplay} from './office-state.js';
import {demoAudit,demoResult,preflight,specVerdict} from './agent-workbench-core.js';
import {decisionEdge} from './krx-quant-stats.js';
import {decisionMemory,threeStrike} from './krx-three-strike.js';
import {el} from './site-shell.js';

export const auditKey='market-desk:engine-audit';
export const replayKind='market-desk-office-replay';
export const replayKey='market-desk:engine-replay';

// ── 검토 흐름 ───────────────────────────────────────────────
// 일반 경로는 선별→찬반 토론→배심 3명→최종→검산, 긴급은 독립 위험 하나→최종→검산.
export const FLOW=Object.freeze([
  {stage:'입력',ids:['session','scheduled-normal','scheduled-urgent']},
  {stage:'총괄',ids:['krx-review-coordinator']},
  {stage:'선별',ids:['debate-triage','krx-midterm-analyst']},
  {stage:'토론',ids:['krx-debate-pro','krx-debate-con']},
  {stage:'배심',ids:['evidence-juror','risk-juror','countercase-juror']},
  {stage:'긴급',ids:['krx-urgent-risk']},
  {stage:'판정',ids:['final-judge']},
  {stage:'검산',ids:['kr:validate']},
]);
const modelText=s=>s.model==='local'?'로컬 검산':s.model==='CLI'?'터미널':s.model;

// plan: readEnginePlan 결과, live: 역할별 마지막 상태(Map) 또는 null
export function flowColumns(plan,live=null){
  const used=new Set((plan?.stages||[]).map(s=>s.name));
  if(used.size){used.add('session');used.add('krx-review-coordinator');}
  return FLOW.map(col=>({stage:col.stage,nodes:col.ids.map(id=>{
    const s=stationById.get(id);
    const status=live?.get(id)?.status;
    return {id,short:s.short,label:s.label,model:modelText(s),task:s.task,team:s.team,
      planned:!plan?null:used.has(id),live:status&&status!=='idle'?status:null};
  })}));
}

// 3D 사무실에서 저장한 관측 기록(역할·종류·시각만). 대화 내용은 들어 있지 않다.
export function replaySummary(raw){
  const data=readOfficeReplay(raw);
  if(!data)return null;
  const first=Date.parse(data.events[0].at);
  const events=data.events.map(e=>({...e,t:(Date.parse(e.at)-first)/1000,note:''}));
  const state=stateAt(events,events.at(-1).t+1);
  const kind={start:'시작',work:'작업',idle:'대기',handoff:'인계',end:'종료',error:'오류'};
  const recent=events.slice(-8).reverse().map(e=>({at:e.at,who:stationById.get(e.role)?.short||e.role,
    what:(kind[e.kind]||e.kind)+(e.kind==='handoff'&&stationById.get(e.target)?' → '+stationById.get(e.target).short:'')}));
  return {count:events.length,first:data.events[0].at,last:data.events.at(-1).at,status:state.status,recent};
}

// ── 판단 기억 ───────────────────────────────────────────────
export function isAudit(raw){return !!raw&&typeof raw==='object'&&Array.isArray(raw.rounds)&&!Array.isArray(raw.rows);}
export function auditStrike(raw){
  if(!isAudit(raw))return null;
  const s=threeStrike(raw.rounds);
  return {state:s.state,streak:s.streak,scored:s.scored,limit:s.limit};
}

// ── 화면 조각 ───────────────────────────────────────────────
const bp=v=>v==null||!Number.isFinite(v)?'—':`${v>0?'+':''}${Number(v).toLocaleString('ko-KR',{maximumFractionDigits:1})}bp`;
const hm=iso=>new Intl.DateTimeFormat('ko-KR',{timeZone:'Asia/Seoul',hour:'2-digit',minute:'2-digit',hour12:false}).format(new Date(iso));
const store=(storage,key,raw)=>{try{storage?.setItem(key,JSON.stringify(raw));return true;}catch{return false;}};
const load=(storage,key)=>{try{const t=storage?.getItem(key);return t?JSON.parse(t):null;}catch{return null;}};
const drop=(storage,key)=>{try{storage?.removeItem(key);}catch{}};

export function renderFlow(doc,{plan,storage}){
  const $=id=>doc.getElementById(id);
  const replay=replaySummary(load(storage,replayKey));
  const cols=flowColumns(plan,replay?.status||null),host=$('up-flow');
  host.replaceChildren();
  for(const c of cols){
    const col=el('li','up-flow-col');col.append(el('p','up-flow-stage',c.stage));
    for(const n of c.nodes){
      const b=el('button','up-flow-node');b.type='button';b.dataset.team=n.team;b.dataset.id=n.id;
      if(n.planned!==null)b.dataset.planned=n.planned?'on':'off';
      if(n.live)b.dataset.live=n.live;
      b.append(el('b',null,n.short),el('small',null,n.live?STATUS_TEXT[n.live]:n.model));
      b.title=n.label+' · '+n.model;
      b.addEventListener('click',()=>{
        for(const x of host.querySelectorAll('[aria-pressed=true]'))x.setAttribute('aria-pressed','false');
        b.setAttribute('aria-pressed','true');
        $('up-flow-detail').textContent=`${n.label} · ${n.model}${n.planned===false?' · 이번 회차엔 안 거침':''} — ${n.task}`;
      });
      b.setAttribute('aria-pressed','false');
      col.append(b);
    }
    host.append(col);
  }
  $('up-flow-detail').textContent=!plan?'검토 계획을 불러오면 이번 회차에 거칠 역할이 진하게 표시돼요. 역할을 누르면 맡은 일이 나와요.'
    :!plan.stages.length?'이번 회차는 모델 검토를 열지 않아요. 모든 역할이 쉬고 로컬 규칙 관찰만 남아요.'
    :'진한 칸이 이번 회차에 거칠 역할이에요. 눌러 보면 맡은 일이 나와요.';
  const live=$('up-live');live.replaceChildren();
  $('up-live-forget').hidden=!replay;
  if(replay){
    live.append(el('p','up-live-head',`관측 기록 · 신호 ${replay.count}건 · ${hm(replay.first)}–${hm(replay.last)} KST`));
    const ol=el('ol','up-live-feed');
    for(const r of replay.recent)ol.append(el('li',null,`${hm(r.at)} ${r.who} ${r.what}`));
    live.append(ol,el('p','up-live-note','올린 파일 기준의 마지막 상태예요. 실시간이 아니고 대화 내용은 없어요.'));
  }else live.append(el('p','up-live-note','실제로 누가 일했는지는 내 PC에서 npm run kr:office로 연 사장실 관제의 "관측 기록 저장" 파일을 올리면 칸마다 표시돼요. 공개 사이트는 PC 기록을 직접 읽지 않아요.'));
}

export function renderMemory(doc,{storage,example=false}){
  const $=id=>doc.getElementById(id);
  const saved=load(storage,auditKey);
  const audit=isAudit(saved)?saved:example?demoAudit():null;
  const out=$('mem-out');out.replaceChildren();
  $('mem-forget').hidden=!isAudit(saved);$('mem-demo').hidden=!!audit;
  const chip=$('mem-chip');chip.dataset.source=isAudit(saved)?'file':audit?'demo':'none';
  chip.textContent=isAudit(saved)?'kr:audit 파일':audit?'예시 기록':'감사 파일 없음';
  if(!audit){out.append(el('p','up-empty-note','터미널에서 npm run kr:audit > 감사.json 으로 만든 파일을 위 버튼으로 불러오면 지난 판단을 비용 뺀 성적으로 줄여 보여 줘요.'));return;}
  const strike=threeStrike(audit.rounds),memory=decisionMemory(audit.rounds),edge=decisionEdge(audit.rounds);
  const card=el('div','up-mem-strike');card.dataset.state={safety:'stop',watch:'pause',normal:'ok','no-data':'unknown'}[strike.state];
  const pips=el('span','up-pips');
  for(let i=0;i<strike.limit;i++){const p=el('i');if(i<Math.min(strike.streak,strike.limit))p.className='on';pips.append(p);}
  pips.setAttribute('aria-label',`연속 손실 ${strike.streak}건 / 기준 ${strike.limit}건`);
  const head=el('div','up-mem-head');head.append(el('b',null,{safety:'안전 모드',watch:'한 건 남음',normal:'정상','no-data':'채점 전'}[strike.state]),pips);
  card.append(head,el('p',null,strike.advice));
  const all=edge.all;
  const summary=all.n?`채점 ${all.n}건 · 건당 평균 ${bp(all.meanBps)} · 적중 ${Math.round(all.hitRate*100)}%. `+
    (edge.verdict==='insufficient-sample'?`독립 기간 ${all.blockCount}개라 아직 표본 부족(기준 ${edge.minSample}개).`
      :edge.verdict==='edge-observed'?'비용 뺀 우위가 보이지만 수익성 증명은 아니에요.':'비용 뺀 우위는 아직 안 보여요.')
    :'채점된 판단이 없어요.';
  out.append(card,el('p','up-mem-edge',summary));
  if(memory.length){
    const wrap=el('div','up-table-wrap'),t=el('table','up-table up-mem-table');
    const hr=el('tr');for(const h of ['종목','채점','합계','마지막'])hr.append(el('th',null,h));
    const th=el('thead');th.append(hr);const tb=el('tbody');
    const D={change:'변경',hold:'유지',skip:'보류'};
    for(const m of memory.slice(0,8)){
      const tr=el('tr');const sum=el('td',null,bp(m.sumBps));sum.dataset.tone=m.sumBps>0?'up':m.sumBps<0?'down':'flat';
      tr.append(el('th',null,m.symbol),el('td',null,`${m.n}건 ${m.wins}승 ${m.losses}패`),sum,el('td',null,`${m.last.exitDay} ${D[m.last.decision]||''} ${bp(m.last.netBps)}`));
      tb.append(tr);
    }
    t.append(th,tb);wrap.append(t);out.append(wrap);
  }
  if(!isAudit(saved))out.append(el('p','up-live-note','가상 기록이에요. 실제 종목·성과가 아니고, 마지막 3건을 일부러 손실로 넣었어요.'));
}

// 결과 파일을 대시보드에 올리기 전에 kr:validate와 같은 함수로 먼저 본다.
export function renderPreflight(doc,{raw,source,example=null}){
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
  head.textContent=report.ok?'출고 가능 · kr:validate는 그대로 거쳐요'
    :onlyStale?'규칙은 통과 · 점검 30분이 지나 새 판정으로는 기록 못 해요'
    :'보류 · 실패 항목을 고치기 전엔 끝난 게 아니에요';
  const ol=el('ol','up-pf-checks');
  for(const c of report.checks){const li=el('li');li.dataset.state=c.ok?'ok':'stop';li.append(el('b',null,c.ok?'통과':'실패'),el('span',null,c.name),el('small',null,c.detail));ol.append(li);}
  out.append(head,ol);
  if(report.hurdles.length){
    const grid=el('div','up-hurdles');
    for(const h of report.hurdles){
      const card=el('article','up-hurdle');card.dataset.state=h.hurdle?.clears&&!h.reason?'ok':'stop';
      card.append(el('h3',null,`${h.symbol} ${h.name} · ${h.from}→${h.to}bp`));
      if(h.hurdle){
        const bar=el('div','up-bar'),need=el('span','need'),have=el('span','have');
        const c=el('i','cost'),f=el('i','buffer'),g=el('i','gross');
        c.style.width=h.hurdle.costPct+'%';f.style.width=h.hurdle.bufferPct+'%';g.style.width=h.hurdle.grossPct+'%';
        need.append(c,f);have.append(g);bar.append(need,have);
        card.append(bar,el('p',null,`예상 이점 ${bp(h.hurdle.gross)} · 문턱 ${h.hurdle.threshold}bp · 차이 ${bp(h.hurdle.margin)} (${h.hurdle.horizon}거래일)`));
      }else card.append(el('p',null,'tradeCase(평가 기간·비용·예상 이점·근거)가 없어요.'));
      if(h.reason)card.append(el('p','up-hurdle-why',h.reason));
      grid.append(card);
    }
    out.append(grid);
  }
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
      el('span',null,`예상 이점 ${bp(v.edge)} vs 문턱 ${v.threshold}bp (비용 ${v.cost} + 여유 ${v.buffer}) → 차이 ${bp(v.margin)}`),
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
