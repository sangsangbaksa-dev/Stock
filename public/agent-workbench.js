// 에이전트 작업대: 전략 명세서, 출고 전 점검, 판단 기억.
// 이 탭에서만 계산한다. 파일을 서버로 보내지 않고, Claude나 증권사를 부르지 않는다.
import {AGENT_UPGRADE_REPOS,AGENT_TRADING_REPOS} from './agent-upgrade-data.js';
import {demoAudit,demoResult,preflight,specVerdict} from './agent-workbench-core.js';
import {decisionEdge} from './krx-quant-stats.js';
import {decisionMemory,threeStrike} from './krx-three-strike.js';

const $=id=>document.getElementById(id);
function el(tag,cls,...children) {
  const node=document.createElement(tag);
  if (cls) node.className=cls;
  for (const c of children) if (c!=null) node.append(c instanceof Node?c:String(c));
  return node;
}
const bp=v=>v==null||!Number.isFinite(v)?'—':`${v>0?'+':''}${Number(v).toLocaleString('ko-KR',{maximumFractionDigits:1})}bp`;
function say(node,text,error=false) {
  node.textContent=text;
  if (error) node.dataset.error=''; else delete node.dataset.error;
}
function download(name,text,type) {
  const url=URL.createObjectURL(new Blob([text],{type}));
  const a=document.createElement('a');
  a.href=url; a.download=name;
  document.body.append(a); a.click(); a.remove();
  setTimeout(()=>URL.revokeObjectURL(url),1000);
}
async function readJson(file,maxBytes) {
  if (file.size>maxBytes) throw Error(`${Math.round(maxBytes/1048576)} MB 이하 JSON만 읽습니다.`);
  let text;
  try {text=new TextDecoder('utf-8',{fatal:true}).decode(await file.arrayBuffer());}
  catch {throw Error('UTF-8 JSON을 읽을 수 없습니다.');}
  try {return JSON.parse(text);} catch {throw Error('JSON 형식이 올바르지 않습니다.');}
}

/* ───────── 01 전략 명세서 ───────── */
const specForm=$('spec-form');
let spec=null;
function readSpec() {
  const data=Object.fromEntries(new FormData(specForm));
  const verdict=specVerdict(data),box=$('spec-verdict');
  box.replaceChildren();
  box.dataset.stage=verdict.stage;
  if (verdict.stage==='incomplete') {
    box.append(el('b',null,'아직 판정 전'),el('span',null,verdict.problems.join(' · ')));
  } else {
    box.append(el('b',null,verdict.ok?'비용 문턱 통과 · 실험해 볼 가치 있음':'비용 문턱 미달 · 여기서 탈락'),
      el('span',null,`예상 이점 ${bp(verdict.edge)} vs 문턱 ${verdict.threshold}bp (비용 ${verdict.cost} + 여유 ${verdict.buffer}) → 차이 ${bp(verdict.margin)}`),
      el('span',null,`변형 ${verdict.variants}개를 함께 보면 평가 구간 t 문턱 ${verdict.tHurdle}. 통과해도 매매 승인이 아니라 엣지 랩·배심 대상입니다.`));
  }
  spec=verdict.stage==='incomplete'?null:{version:1,kind:'krx-strategy-spec',writtenAt:new Date().toISOString(),
    name:data.name.trim(),hypothesis:data.hypothesis.trim(),universe:data.universe.trim(),entry:data.entry.trim(),
    horizonSessions:verdict.horizon,roundTripCostBps:verdict.cost,grossEdgeBps:verdict.edge,variants:verdict.variants,
    basis:data.basis.trim(),killRule:data.kill.trim(),
    check:{thresholdBps:verdict.threshold,marginBps:verdict.margin,clearsCost:verdict.ok,tHurdle:verdict.tHurdle},
    note:'결과를 본 뒤 이 명세를 고치면 그 회차는 탐색용입니다.'};
  $('spec-download').disabled=!spec;
}
specForm.addEventListener('input',readSpec);
specForm.addEventListener('submit',e=>e.preventDefault());
$('spec-demo').addEventListener('click',()=>{
  const demo={name:'거래량 급증 다음 날 기관 순매수',hypothesis:'거래량 5배 이상 급증일에 기관이 강하게 순매수한 종목은 다음 5거래일 동안 비용을 넘는 초과수익을 낸다.',
    universe:'연결된 국내 상장주 중 부적격 제외',entry:'확정 수급 공개 뒤 다음 거래일 시가',horizon:5,cost:35,edge:60,variants:27,
    basis:'가상 예시. 탐색 구간 평균 초과수익을 절반으로 깎은 값. 비용은 수수료·매도세·호가 차이 합.',kill:'평가 구간 비용 차감 후 평균 0 이하 또는 t 문턱 미달'};
  for (const [k,v] of Object.entries(demo)) specForm.elements[k].value=v;
  readSpec();
});
$('spec-download').addEventListener('click',()=>spec&&download(`strategy-spec-${spec.writtenAt.slice(0,10)}.json`,JSON.stringify(spec,null,2),'application/json'));
readSpec();

/* ───────── 02 출고 전 점검 ───────── */
function renderPreflight(report,source) {
  $('pf-output').hidden=false;
  const overall=$('pf-overall');
  overall.dataset.ok=report.ok?'yes':'no';
  overall.textContent=report.ok?'출고 가능 · 대시보드에서 열어도 됩니다 (kr:validate는 그대로 거칩니다)':'보류 · 아래 실패 항목을 고치기 전에는 끝난 것이 아닙니다';
  $('pf-checks').replaceChildren(...report.checks.map(c=>{
    const li=el('li',c.ok?'ok':'bad',el('b',null,c.ok?'통과':'실패'),el('span',null,c.name),el('small',null,c.detail));
    return li;
  }));
  const box=$('pf-hurdles');
  box.replaceChildren();
  if (!report.hurdles.length) box.append(el('p','wb-empty','비중을 바꾸는 행이 없습니다.'));
  for (const h of report.hurdles) {
    const card=el('article','wb-hurdle');
    card.dataset.ok=h.hurdle?.clears&&!h.reason?'yes':'no';
    card.append(el('h4',null,`${h.symbol} ${h.name}`.trim(),el('small',null,` ${h.from}→${h.to}bp · ${h.route==='urgent'?'긴급':'일반'}`)));
    if (h.hurdle) {
      const bar=el('div','wb-bar');
      const cost=el('i','cost'),buffer=el('i','buffer'),gross=el('i','gross');
      cost.style.width=h.hurdle.costPct+'%'; buffer.style.width=h.hurdle.bufferPct+'%'; gross.style.width=h.hurdle.grossPct+'%';
      bar.append(el('span','need',cost,buffer),el('span','have',gross));
      card.append(bar,el('p',null,`예상 이점 ${bp(h.hurdle.gross)} · 문턱 ${h.hurdle.threshold}bp · 차이 ${bp(h.hurdle.margin)} (${h.hurdle.horizon}거래일)`));
    } else card.append(el('p',null,'tradeCase(평가 기간·비용·예상 이점·근거)가 없습니다.'));
    if (h.reason) card.append(el('p','wb-reason',h.reason));
    box.append(card);
  }
  say($('pf-status'),source);
}

$('pf-demo-pass').addEventListener('click',()=>renderPreflight(preflight(demoResult('pass')),'가상 결과입니다. 실제 종목·시세가 아닙니다.'));
$('pf-demo-fail').addEventListener('click',()=>renderPreflight(preflight(demoResult('fail')),'가상 결과입니다. 예상 이점을 문턱보다 낮게, 주문 수량 필드를 일부러 넣었습니다.'));
$('pf-file').addEventListener('change',async event=>{
  const file=event.target.files?.[0];
  if (!file) return;
  try {renderPreflight(preflight(await readJson(file,8*1048576)),'불러온 파일을 이 탭에서만 점검했습니다. 점검 파일과의 대조(kr:validate)는 로컬 터미널에서 따로 해야 합니다.');}
  catch (error) {$('pf-output').hidden=true;say($('pf-status'),error.message,true);}
});

/* ───────── 03 판단 기억 ───────── */
const DECISION={change:'변경',hold:'유지',skip:'보류'};
function renderMemory(audit,source) {
  if (!audit||!Array.isArray(audit.rounds)) throw Error('kr:audit 결과(rounds 포함)가 아닙니다.');
  const strike=threeStrike(audit.rounds),memory=decisionMemory(audit.rounds),edge=decisionEdge(audit.rounds);
  $('mem-output').hidden=false;
  const card=$('mem-strike');
  card.dataset.state=strike.state;
  const title={safety:'안전 모드',watch:'주의',normal:'정상','no-data':'채점 전'}[strike.state];
  const pips=el('span','pips');
  for (let i=0;i<strike.limit;i++) pips.append(el('i',i<Math.min(strike.streak,strike.limit)?'on':''));
  pips.setAttribute('aria-label',`연속 손실 ${strike.streak}건 / 기준 ${strike.limit}건`);
  card.replaceChildren(el('div','head',el('b',null,title),pips),el('p',null,strike.advice));
  if (strike.recent.length) {
    const list=el('ol','recent');
    for (const d of strike.recent) list.append(el('li',d.netBps<0?'loss':'gain',`${d.exitDay} ${d.symbol} ${DECISION[d.decision]} ${bp(d.netBps)}`));
    card.append(list);
  }
  const all=edge.all;
  $('mem-edge').textContent=all.n?`채점 ${all.n}건, 건당 평균 ${bp(all.meanBps)}, 적중률 ${Math.round(all.hitRate*100)}%. ${edge.verdict==='insufficient-sample'?`독립 기간 ${all.blockCount}개라 아직 표본 부족(기준 ${edge.minSample}개).`:edge.verdict==='edge-observed'?'비용 차감 후 우위가 관찰됐지만 수익성의 증명은 아닙니다.':'비용 차감 후 우위는 아직 안 보입니다.'}`:'채점된 판단이 없습니다.';
  const table=el('table');
  table.append(el('caption',null,'손익 합이 나쁜 종목부터. 다음 검토 전에 이 줄부터 봅니다.'));
  const head=el('tr');
  for (const h of ['종목','채점','변경','합계','마지막','메모']) head.append(el('th',null,h));
  table.append(el('thead',null,head));
  const body=el('tbody');
  for (const m of memory) {
    const tr=el('tr');
    tr.append(el('td',null,m.symbol),el('td',null,`${m.n}건 (${m.wins}승 ${m.losses}패)`),el('td',null,`${m.changes}건`),
      el('td',m.sumBps<0?'neg':m.sumBps>0?'pos':'',bp(m.sumBps)),
      el('td',null,`${m.last.exitDay} ${DECISION[m.last.decision]} ${bp(m.last.netBps)}`),el('td',null,m.lesson||'—'));
    body.append(tr);
  }
  table.append(body);
  $('mem-table').replaceChildren(memory.length?table:el('p','wb-empty','채점된 종목이 없습니다.'));
  say($('mem-status'),source);
}

$('mem-demo').addEventListener('click',()=>{
  try {renderMemory(demoAudit(),'가상 기록입니다. 실제 종목·성과가 아니며, 마지막 3건을 일부러 손실로 넣었습니다.');}
  catch (error) {say($('mem-status'),error.message,true);}
});
$('mem-file').addEventListener('change',async event=>{
  const file=event.target.files?.[0];
  if (!file) return;
  try {renderMemory(await readJson(file,16*1048576),'불러온 kr:audit 결과를 이 탭에서만 요약했습니다.');}
  catch (error) {$('mem-output').hidden=true;say($('mem-status'),error.message,true);}
});

/* ───────── 리포 목록 ───────── */
const stars=n=>n==null?'':` · ★${n>=1000?Math.round(n/100)/10+'K':n}`;
function repoList(title,repos) {
  const wrap=el('div','wb-repo-group',el('h3',null,title));
  const list=el('ul');
  for (const r of repos) {
    const li=el('li');
    li.dataset.status=r.status;
    const link=el('a',null,r.slug);
    link.href=r.url; link.rel='noopener noreferrer';
    const desk=r.tool?el('a','tool','화면 열기'):null;
    if (desk) desk.href=r.tool;
    li.append(el('div','top',link,el('small',null,`${r.license}${stars(r.starsPosted)}`),el('em',null,r.status)),
      el('p',null,r.desk),...(r.why?[el('p','why',r.why)]:[]),...(desk?[desk]:[]));
    list.append(li);
  }
  wrap.append(list);
  return wrap;
}
$('stack-list').replaceChildren(repoList('Claude Code 리포 12개',AGENT_UPGRADE_REPOS),repoList('AI 트레이딩 리포 10개',AGENT_TRADING_REPOS));
