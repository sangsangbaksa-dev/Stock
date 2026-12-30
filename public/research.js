import {makeKrxResearchDemo} from './krx-research-demo.js';
import {krxResearchFileLimit} from './krx-research-format.js';
import {renderTickerWindows,mountDisclosureStudyReport,mountPortfolioBenchmark} from './research-evidence.js';
import {renderResearchQuant} from './research-quant.js';

const e=id=>document.getElementById(id);
const demo=e('research-demo'), file=e('research-file'), cancel=e('research-cancel'), status=e('research-status');
const output=e('research-output'), results=e('research-results');
const labels={fixed:'첫 바스켓 보유',momentum:'모멘텀',matched:'편입 수 맞춘 모멘텀',filtered:'위험 필터 추가'};
const pairedReason={
  'incomplete-common-closes':'공통 종가 누락',
  'incomplete-selection':'미평가 선별 회차',
  'execution-unverified':'체결·평가 미확인',
  'no-observed-fills':'대조군 또는 위험 필터의 체결 없음',
  'comparison-value-missing':'비교값 미확인',
};
const pairedAgreement={
  insufficient:'두 비용 가정을 모두 비교할 수 없습니다.',
  'both-near-zero':'두 비용 모두 표시 기준에서 수익률 차이가 거의 없습니다.',
  'one-near-zero':'한 비용 가정의 수익률 차이는 표시 기준에서 거의 없습니다.',
  'same-direction':'두 비용 가정에서 차이의 방향이 같습니다. 성과 우위 검정은 아닙니다.',
  'direction-changes':'비용 가정을 바꾸면 차이의 방향이 뒤집힙니다.',
};
const number=new Intl.NumberFormat('ko-KR');
const money=new Intl.NumberFormat('ko-KR',{maximumFractionDigits:0});
const minus=text=>text.replace('-','−');
const points=n=>minus(Math.abs(n)<0.005?'0.00':(n>0?'+':'')+n.toFixed(2))+'%p';
const pct=n=>n===null?'평가 불가':minus(Math.abs(n)<0.005?'0.00':n.toFixed(2))+'%';
let active=null,currentReport=null;

function append(parent,tag,text,cls){
  const node=document.createElement(tag);
  if(text!==undefined) node.textContent=text;
  if(cls) node.className=cls;
  parent.append(node);
  return node;
}
function announce(text,failed=false){
  status.textContent=text;
  status.toggleAttribute('data-error',failed);
}
function render(result){
  const {status:state,returnBasis,holdout,variants,rounds,paired,monthly,weeklyRankIC,weeklyRankSummary,limitations,initialKrw,targetBps,dailyMarks}=result;
  // Export evaluation metrics and daily marks. Do not include the operator-provided source or file metadata.
  currentReport={format:'market-desk-research-summary-v1',status:state,returnBasis,holdout,variants,rounds,paired,monthly,weeklyRankIC,weeklyRankSummary,limitations,initialKrw,targetBps,dailyMarks,
    tearSheets:result.tearSheets,robustness:result.robustness,factorCheck:result.factorCheck,tickerWindowCoverage:result.tickerWindowCoverage};
  const label=state==='synthetic-only'?'가상 자료 · 실적 아님':state==='incomplete'?'비교 자료 불완전 · 실제 성과 판단 불가':'과거 입력 · 원본/성과 독립 미검증';
  e('research-sample').textContent=label+' | '+holdout.start+' ~ '+holdout.end+' · 종목당 목표 '+(targetBps/100)+'%';
  e('research-input-source').textContent=result.source||'출처 미기재';
  e('research-coverage').textContent='공통 종가 '+holdout.commonFrames+' / '+holdout.sessions+
    '거래일 · 선별 '+rounds.evaluated+'회 · 자료 부족으로 건너뜀 '+rounds.skipped+'회';
  const quality=e('research-quality'), flags=[];
  const reports=Object.values(variants);
  if(!holdout.commonFrames)flags.push('모든 전략을 함께 평가할 수 있는 종가가 없습니다.');
  else if(holdout.commonFrames<holdout.sessions)flags.push('수익률·낙폭은 빠진 날을 제외한 공통 종가만 반영합니다. 해당 날짜의 보유 종목 목록과 가격이 모두 확인되어야 합니다.');
  if(rounds.skipped)flags.push('자료가 부족한 선별 회차가 있습니다.');
  if(reports.some(v=>v.paused))flags.push('보유 종목의 기업행사로 일부 비교가 중단됐습니다.');
  if(reports.some(v=>v.blockedRounds||v.partialRounds))flags.push('미체결·부분체결 회차가 있습니다.');
  if(!rounds.evaluated)flags.push('평가 가능한 선별 회차가 없습니다.');
  else if(!variants['fixed-1'].fills||!variants['fixed-2'].fills)flags.push('첫 바스켓이 체결되지 않아 매수 후 보유 성과로 볼 수 없습니다.');
  quality.hidden=!flags.length;
  quality.textContent=flags.join(' ');
  const pair=e('research-pair');pair.replaceChildren();
  for(const row of paired.rows){
    const block=append(pair,'div',undefined,'pair-row');
    append(block,'strong',row.multiplier===1?'기본 비용':'비용 2배');
    if(!row.values){append(block,'span','비교 보류 · '+row.reasons.map(reason=>pairedReason[reason]).join(' · '));continue;}
    append(block,'span','비용 차감 가격 수익률 차이 '+points(row.values.netGapPp));
    append(block,'span','평균 주식 비중 차이 '+points(row.values.stockExposureGapPp));
    append(block,'span','거래비용 차이 '+minus(money.format(row.values.costGapKrw))+'원');
  }
  e('research-pair-note').textContent=pairedAgreement[paired.costAgreement];
  results.replaceChildren();
  for(const key of Object.keys(labels)){
    for(const cost of [1,2]){
      const variant=variants[key+'-'+cost];
      const card=append(results,'article',undefined,'variant');
      append(card,'h3',labels[key]);
      append(card,'p',(cost===1?'기본 비용':'비용 2배')+' 차감 · 평가 '+holdout.commonFrames+'거래일 · 배당 제외');
      const list=append(card,'dl');
      const detail=append(card,'details',undefined,'metric-extra');
      append(detail,'summary','체결·비용 세부 지표');
      const extra=append(detail,'dl');
      for(const [i,[name,value]] of [
        ['비용 차감 가격 수익률',pct(variant.returnPct)],['최대 낙폭',pct(variant.maxDrawdownPct)],
        ['연율 샤프 (무위험 0%)',variant.annualSharpe===null?'평가 불가':minus(variant.annualSharpe.toFixed(2))],
        ['누적 거래비용',money.format(variant.costKrw)+'원'],['거래대금 / 원금',pct(variant.turnoverPct)],
        ['평균 주식 비중',pct(variant.meanStockWeightPct)],['전액 현금인 공통 종가',variant.zeroStockCloses+'일'],
        ['체결 기록',number.format(variant.fills)+'건'],['미체결 / 부분체결',variant.blockedRounds+' / '+variant.partialRounds+'회'],
        ['마지막 공통 평가일',variant.markedAt??'없음'],
      ].entries()){
        const row=append(i<3?list:extra,'div',undefined,'metric');
        append(row,'dt',name);append(row,'dd',value);
      }
    }
  }
  const tableParent=e('research-months');tableParent.replaceChildren();
  const scroll=append(tableParent,'div',null,'research-month-scroll');
  scroll.tabIndex=0;
  scroll.setAttribute('role','region');
  scroll.setAttribute('aria-label','월별 수익률 표');
  const table=append(scroll,'table');
  append(table,'caption','월별 비용 차감 가격 수익률');
  const title=append(append(table,'thead'),'tr');
  for(const text of ['평가 구간','공통 종가',...Object.values(labels)]){
    append(title,'th',text).scope='col';
  }
  const tbody=append(table,'tbody');
  for(const period of monthly){
    const tr=append(tbody,'tr');
    append(tr,'th',period.firstDate+' ~ '+period.lastDate).scope='row';
    append(tr,'td',period.commonFrames+' / '+period.sessions+'일');
    for(const key of Object.keys(labels)) append(tr,'td',pct(period.returnPct[key+'-1']));
  }
  const detail=append(tableParent,'details');
  const {scheduled,observed,omitted,positive,negative,neutral,median}=weeklyRankSummary;
  append(detail,'summary','주간 신호 순위 검산 · '+observed+' / '+scheduled+'회 계산');
  append(detail,'p','중앙값 '+(median===null?'없음':minus(median.toFixed(3)))+' · 양 '+positive+'회 · 음 '+negative+'회 · 0 '+neutral+'회 · 보류 '+omitted+'회. 같은 비중으로 회차를 비교하며 통계적 유의성 검정은 아닙니다.');
  append(detail,'p','매주 첫 평가일의 직전 거래일에 정한 모멘텀 순위와 평가일 시가에서 종가까지의 가격 변화 순위를 비교합니다. +1은 같은 순서, −1은 반대 순서입니다. 계좌 수익률이나 매수 신호가 아닙니다.');
  append(detail,'p','적격 → 신호 계산 → 가격 확인은 종목 수입니다. 신호가 적격 종목의 90% 미만이거나 3종목 미만이면 보류합니다. 신호 종목 중 하나라도 다음 장의 가격·종목 기록이 빠지거나 거래정지·기업행사가 있으면 그 회차를 계산하지 않습니다. 비용·배당·체결 가능 수량은 이 가격 지표에 포함하지 않습니다.');
  const why={'small-cohort':'3종목 미만','signal-coverage':'신호 자료 부족','outcome-coverage':'평가일 자료 불완전','constant-ranks':'순위 차이 없음'};
  const list=append(detail,'ul');
  for(const {signalDate,outcomeDate,eligible,scorable,observed,ic,reasons} of weeklyRankIC){
    append(list,'li',signalDate+' 신호 → '+outcomeDate+' 평가 · '+eligible+' → '+scorable+' → '+observed+'종목 · '+
      (ic===null?'보류: '+reasons.map(r=>why[r]).join(', '):'순위 상관 '+minus(ic.toFixed(3))));
  }
  renderResearchQuant(result,output);
  renderTickerWindows(e('research-ticker-window'),result.tickerWindowCoverage);
  output.hidden=false;
}
function stop(){
  active?.terminate();active=null;demo.disabled=false;file.disabled=false;cancel.hidden=true;
}
function begin(data){
  stop();output.hidden=true;currentReport=null;results.replaceChildren();
  let worker;
  try {worker=new Worker(new URL('./krx-research-worker.js',import.meta.url),{type:'module'});}
  catch {announce('이 브라우저에서 백그라운드 계산을 시작할 수 없습니다.',true);return;}
  active=worker;demo.disabled=true;file.disabled=true;cancel.hidden=false;
  announce('이 기기에서 자료를 검증하고 있습니다…');
  worker.onmessage=({data:reply})=>{
    if(active!==worker) return;
    stop();
    if(reply.error) announce(reply.error,true);
    else {render(reply.result);announce('모의 비교를 마쳤습니다.');}
  };
  worker.onerror=()=>{
    if(active!==worker) return;
    stop();announce('계산을 마치지 못했습니다. 파일 형식과 크기를 확인하고 다시 시도하세요.',true);
  };
  worker.postMessage({...data,targetBps:Number(e('research-size').value)});
}
demo.addEventListener('click',()=>begin({demo:true}));
file.addEventListener('change',()=>{
  const value=file.files?.[0]; file.value='';
  if(!value) return;
  if(value.size>krxResearchFileLimit||!value.size){
    output.hidden=true; currentReport=null; results.replaceChildren();
    announce('내용이 있는 48 MB 이하 JSON 파일을 선택하세요.',true); return;
  }
  begin({file:value});
});
cancel.addEventListener('click',()=>{stop();announce('계산을 취소했습니다.');demo.focus();});
function downloadJson(value,filename){
  const url=URL.createObjectURL(new Blob([JSON.stringify(value,null,2)],{type:'application/json'}));
  const link=append(document.body,'a');link.href=url;link.download=filename;
  link.click();link.remove();setTimeout(()=>URL.revokeObjectURL(url),2000);
}
e('research-template').addEventListener('click',()=>downloadJson(makeKrxResearchDemo(),'market-desk-research-synthetic.json'));
e('research-download').addEventListener('click',()=>{
  if(currentReport&&!output.hidden) downloadJson(currentReport,'market-desk-research-summary.json');
});

mountDisclosureStudyReport(e('research-disclosure-report'),e('research-disclosure-status'),e('research-disclosure-result'));

mountPortfolioBenchmark(e('research-benchmark-file'),e('research-benchmark-status'),e('research-benchmark-result'));

// Fragment links open their target in one tap, even on a repeated click after manual closure.
const revealShelf=hash=>{
  const shelf=['#news-study','#portfolio-benchmark','#source-notes'].includes(hash)&&document.getElementById(hash.slice(1));
  if(shelf)shelf.open=true;
};
document.querySelector('.lab-index').addEventListener('click',event=>{
  const anchor=event.target.closest('a[href^="#"]');
  if(anchor)revealShelf(anchor.hash);
});
window.addEventListener('hashchange',()=>revealShelf(location.hash));
revealShelf(location.hash);
