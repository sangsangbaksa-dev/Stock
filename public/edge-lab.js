import {edgeLabReport,runEdgeLab,crashEvidenceLabel} from './krx-edge-lab.js';
import {readJsonText} from './file-json-text.js';

const $=id=>document.getElementById(id);
const ROUNDS=['표본','탐색 비용','처음 보는 구간','비용 스트레스','대박 의존','폭락 주간','회전율'];
const TYPE={institution:'기관',foreign:'외국인',retail:'개인'};
const MAX_BYTES=48*1024*1024;
let last=null;

function el(tag,props={},...children) {
  const node=document.createElement(tag);
  for (const [k,v] of Object.entries(props)) {
    if (k==='class') node.className=v; else if (k==='style') node.style.cssText=v; else node.setAttribute(k,v);
  }
  for (const c of children) node.append(c instanceof Node?c:String(c));
  return node;
}
const bp=v=>v===null||v===undefined?'—':`${v>0?'+':''}${Number(v).toLocaleString('ko-KR',{maximumFractionDigits:1}).replace('-','−')}bp`;
const num=v=>v===null||v===undefined?'—':String(v).replace('-','−');
const label=r=>`${TYPE[r.type]} 순매수 · 거래량 ${r.volumeRatio}배 · ${r.horizon}일`;

function status(text,error=false) {
  const node=$('lab-status');
  node.textContent=text;
  if (error) node.dataset.error=''; else delete node.dataset.error;
}

function busy(on) {
  for (const id of ['lab-demo','lab-file']) $(id).disabled=on;
}

function render(lab,sourceText) {
  last=lab;
  $('lab-summary').textContent=`변형 ${lab.variantsTested}개 중 ${lab.survived}개가 다음 모의 검증 후보입니다. 폭락 관측 통과 ${lab.fullyTested}개, 폭락 미검증 조건부 ${lab.conditional}개. 평가 기간은 ${lab.holdoutStart}~${lab.holdoutEnd}(${lab.holdoutSessions}${lab.calendarBasis==='input-sequence'||!lab.calendarBasis?'개 입력 행':'거래일'})이고 비용은 빼고 배당은 넣지 않았습니다. 변형 수로 높인 t 문턱은 ${lab.tHurdle}부터이며 겹치지 않는 평가 기간이 적으면 더 높습니다. 평가 구간 폭락 표본은 ${lab.crashSessionsInHoldout}개입니다.`;
  $('lab-source').textContent=[lab.provenanceNotice,lab.calendarNotice,lab.inputSource?'입력자가 표시한 출처(미검증): '+lab.inputSource:'',sourceText].filter(Boolean).join(' ');
  // 관문별 깔때기: 들어온 수와 떨어진 수
  const funnel=$('lab-funnel');
  funnel.replaceChildren();
  let alive=lab.variantsTested;
  const desc=[];
  ROUNDS.forEach((name,round)=>{
    const dropped=lab.killedByRound[round]||0;
    const after=alive-dropped,unobserved=round===5?(lab.crashCoverage?.unobserved??0):0;
    const row=el('div',{class:'funnel-row'},
      el('span',{class:'funnel-name'},`${round} ${name}`),
      el('span',{class:'funnel-track'},
        el('span',{class:'funnel-pass',style:`width:${lab.variantsTested?(after-unobserved)/lab.variantsTested*100:0}%`}),
        el('span',{class:'funnel-unobserved',style:`width:${lab.variantsTested?unobserved/lab.variantsTested*100:0}%`}),
        el('span',{class:'funnel-drop',style:`width:${lab.variantsTested?dropped/lab.variantsTested*100:0}%`})),
      el('span',{class:'funnel-num'},dropped?`−${dropped}`:'0'));
    if(unobserved)row.append(el('small',{class:'funnel-coverage'},`폭락 미검증 ${unobserved}개 · 조건부, 관측 통과와 다름`));
    funnel.append(row);
    desc.push(`${name}에서 ${dropped}개 폐기`+(unobserved?`, ${unobserved}개 미검증`:''));
    alive=after;
  });
  funnel.setAttribute('aria-label',`관문별 폐기: ${desc.join(', ')}. 최종 ${alive}개 생존.`);
  const survivors=$('lab-survivors');
  survivors.replaceChildren();
  const kept=lab.results.filter(r=>r.state==='survived');
  if (!kept.length) survivors.append(el('p',{class:'empty'},'없습니다. 이 판정에서 추가 모의 검증을 통과한 후보가 없습니다.'));
  for (const r of kept) {
    const metric=(k,v)=>el('div',{class:'metric'},el('dt',{},k),el('dd',{},v));
    survivors.append(el('article',{class:'variant survivor'},
      el('h3',{},label(r)),
      el('p',{},r.crashStatus==='unobserved'?'폭락 위기 검증이 없는 조건부 후보입니다. 추가 모의 회차에서 확인해야 합니다. 매매 승인이 아닙니다.':'다음 모의 회차에서 따로 확인할 후보입니다. 매매 승인이 아닙니다.'),
      el('dl',{},
        metric('평가 사건 평균(비용 차감)',bp(r.holdoutMeanBps)),
        metric('겹치지 않는 기간 평균',bp(r.holdoutWindowMeanBps)),
        metric('t값 / 문턱',`${num(r.holdoutT)} / ${num(r.hurdleT)}`),
        metric('표본',`${r.holdoutN}건 · 사건일 ${r.holdoutDays}일 · 기간 ${r.holdoutWindows}개 · 대기 ${r.coverage?.holdout.pending??0}건`),
        metric(`비용 ${lab.rules.costStress}배`,bp(r.stressedMeanBps)),
        metric(`상위 ${Math.round(lab.rules.trimTop*10000)/100}% 제외`,bp(r.trimmedMeanBps)),
        metric('폭락 주간 검증',crashEvidenceLabel(r)),
        metric('진입월 최대 사건 수',`${r.maxMonthEvents}건 (${r.maxMonth??'없음'})`),
        metric('21거래일 환산 평균',`${r.averageEventsPer21Sessions}건`))));
  }
  const killed=lab.results.filter(r=>r.state==='killed');
  const table=el('table',{},el('caption',{},`${killed.length}개 폐기`),
    el('thead',{},el('tr',{},el('th',{scope:'col'},'변형'),el('th',{scope:'col'},'탈락 관문'),el('th',{scope:'col'},'이유'))));
  const tbody=el('tbody');
  for (const r of killed) tbody.append(el('tr',{},el('td',{},label(r)),el('td',{},`${r.round} ${ROUNDS[r.round]}`),el('td',{},r.reason)));
  table.append(tbody);
  $('lab-killed').replaceChildren(table);
  $('lab-output').hidden=false;
}

function download(name,text,type) {
  const url=URL.createObjectURL(new Blob([text],{type}));
  const a=el('a',{href:url,download:name});
  document.body.append(a); a.click(); a.remove();
  setTimeout(()=>URL.revokeObjectURL(url),1000);
}

async function run(getInput,sourceText) {
  busy(true);
  // 새 판정이 실패했을 때 앞 결과가 새 결과처럼 남지 않게 먼저 비운다.
  last=null;$('lab-output').hidden=true;
  status('판정 중입니다…');
  await new Promise(r=>setTimeout(r,30));
  try {
    const input=await getInput();
    const lab=runEdgeLab(input);
    render(lab,sourceText);
    status(`판정을 마쳤습니다. 생존 ${lab.survived}개, 폐기 ${lab.variantsTested-lab.survived}개.`);
    $('lab-result-heading').focus?.();
  } catch(error) {
    status(error.message||'판정하지 못했습니다.',true);
  } finally {busy(false);}
}

$('lab-demo').addEventListener('click',()=>run(async()=>{
  const {edgeLabDemoInput}=await import('./krx-edge-lab-demo.js');
  return edgeLabDemoInput();
},'가상 자료입니다. 실제 종목·시세가 아니며, 기관 강한 순매수 뒤에만 작은 우위를 일부러 심었습니다.'));

$('lab-file').addEventListener('change',event=>{
  const file=event.target.files?.[0];
  event.target.value=''; // 고친 파일을 같은 이름으로 다시 골라도 바로 판정한다.
  if (!file) return;
  if (!file.size||file.size>MAX_BYTES) {last=null;$('lab-output').hidden=true;status('내용이 있는 48 MB 이하 JSON만 판정합니다.',true);return;}
  run(async()=>{
    let text;
    try {text=await readJsonText(file,{fatal:true});}
    catch {throw Error('JSON 파일 인코딩을 읽을 수 없습니다. UTF-8 또는 UTF-16 BOM 파일인지 확인해 주세요.');}
    try {return JSON.parse(text);} catch {throw Error('JSON 형식이 올바르지 않습니다.');}
  },'불러온 파일로 이 탭에서만 계산했습니다. 자료의 출처·시점·이용 권한은 이 도구가 확인하지 않습니다.');
});

$('lab-report').addEventListener('click',()=>last&&download(`edge-lab-${last.reportDay}.md`,edgeLabReport(last),'text/markdown'));
$('lab-json').addEventListener('click',()=>last&&download(`edge-lab-${last.reportDay}.json`,JSON.stringify(last,null,2),'application/json'));
